import {
  AnimatePresence,
  motion,
  type PanInfo,
  useReducedMotion,
} from 'motion/react';
import {
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  HeartIcon,
  StopIcon,
  WaveIcon,
} from '../../../components/StudioIcons.js';
import { Cover } from '../../../design-system/components.js';
import {
  formatDurationAccessible,
  formatDurationSeconds,
} from '../../../design-system/theme.js';
import {
  NextIcon,
  PauseIcon,
  PlayIcon,
  PreviousIcon,
} from '../../../studio/icons.js';
import { SPRING } from '../../../studio/motion.js';
import { triggerHapticFeedback } from '../../../utils/gestures.js';
import { angleDelta, pointAngle, ringRatio } from './look-model.js';
import type { DragValue } from './useDragValue.js';

export interface DeviceLookProps {
  title: string;
  subtitle: string;
  coverUrl: string | null;
  isPlaying: boolean;
  isFavorite: boolean;
  onToggleFavorite: () => void;
  qualityLabel: string;
  onOpenSignalPath: () => void;
  currentTimeSec: number;
  durationSec: number;
  onSeekSeconds: (seconds: number) => void;
  volumePercent: number;
  isMuted: boolean;
  /** Aus, wenn das Gerät die Lautstärke nur über seine Tasten regelt. */
  canSetVolume: boolean;
  onSetVolumePercent: (percent: number) => void;
  onToggleMute: () => void;
  onTogglePlay: () => void;
  onPrevious: () => void;
  onNext: () => void;
  onStop: () => void;
  /** Spielt ein Lautsprecher im Heimnetz, fehlt hier das Klangsignal. */
  isRemote: boolean;
  /** Name und Farbe der aktiven Filterwelt. */
  world: { name: string; tint: string } | null;
}

/** Die Bedienwerte, die alle Geräte teilen. */
export interface LookControls {
  volume: DragValue;
  position: DragValue;
  /** Der große Drehregler: Lautstärke, sonst die Stelle im Titel. */
  dial: DragValue;
  dialLabel: string;
  dialText: string;
  elapsed: string;
  remaining: string;
}

/** Cover, das man wie eine Karte zum nächsten Titel wischt. */
export function SwipeArt({
  title,
  subtitle,
  coverUrl,
  onPrevious,
  onNext,
  className = '',
}: {
  title: string;
  subtitle: string;
  coverUrl: string | null;
  onPrevious: () => void;
  onNext: () => void;
  className?: string;
}) {
  const reduceMotion = useReducedMotion() ?? false;
  const [direction, setDirection] = useState(1);
  const handleEnd = (_: unknown, info: PanInfo) => {
    const push = info.offset.x + info.velocity.x * 0.12;
    if (Math.abs(push) < 70) return;
    triggerHapticFeedback(10);
    setDirection(push < 0 ? 1 : -1);
    if (push < 0) onNext();
    else onPrevious();
  };
  return (
    <div
      className={`relative overflow-hidden ${className}`}
      data-no-sheet-swipe="true"
    >
      <AnimatePresence initial={false} custom={direction} mode="popLayout">
        <motion.div
          key={`${title}:${coverUrl ?? ''}`}
          drag="x"
          dragConstraints={{ left: 0, right: 0 }}
          dragElastic={0.55}
          onDragEnd={handleEnd}
          custom={direction}
          variants={{
            enter: (dir: number) => ({
              x: reduceMotion ? 0 : `${String(dir * 100)}%`,
              opacity: reduceMotion ? 0 : 1,
            }),
            center: { x: 0, opacity: 1 },
            exit: (dir: number) => ({
              x: reduceMotion ? 0 : `${String(dir * -100)}%`,
              opacity: reduceMotion ? 0 : 1,
            }),
          }}
          initial="enter"
          animate="center"
          exit="exit"
          transition={SPRING.soft}
          className="absolute inset-0 cursor-grab touch-pan-y active:cursor-grabbing"
        >
          <Cover
            title={title}
            subtitle={subtitle}
            src={coverUrl}
            size="fill"
            className="pointer-events-none rounded-none border-0"
          />
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

/** Unsichtbarer, vollwertiger Schieberegler über einer gezeichneten Skala. */
export function LookSeek({
  position,
  durationSec,
  children,
  className = '',
}: {
  position: DragValue;
  durationSec: number;
  children: ReactNode;
  className?: string;
}) {
  const duration = Math.max(1, Math.round(durationSec));
  const isPointer = useRef(false);
  return (
    <div className={`lk-seek ${className}`} data-dragging={position.isDragging}>
      {children}
      <input
        type="range"
        min={0}
        max={duration}
        value={Math.round(position.value * duration)}
        aria-label="Wiedergabeposition"
        aria-valuetext={`${formatDurationAccessible(position.value * duration)} von ${formatDurationAccessible(duration)}`}
        onPointerDown={() => {
          isPointer.current = true;
        }}
        onChange={(event) => {
          const next = Number(event.target.value) / duration;
          if (isPointer.current) position.preview(next);
          else position.set(next);
        }}
        onPointerUp={() => {
          isPointer.current = false;
          position.commit();
        }}
        onPointerCancel={() => {
          isPointer.current = false;
          position.cancel();
        }}
      />
    </div>
  );
}

/**
 * Drehregler. Als Ring springt er an die berührte Stelle, als Knopf dreht er
 * sich mit dem Finger mit, egal wo man ihn greift.
 */
export function Dial({
  controls,
  mode,
  startDeg,
  sweepDeg,
  className,
  children,
}: {
  controls: LookControls;
  mode: 'ring' | 'knob';
  startDeg: number;
  sweepDeg: number;
  className: string;
  children: ReactNode;
}) {
  const { dial, dialLabel, dialText } = controls;
  const lastAngle = useRef<number | null>(null);
  const turning = useRef(0);
  const rectRef = useRef<DOMRect | null>(null);
  const lastNotch = useRef(0);

  const apply = (next: number) => {
    dial.preview(next);
    const notch = Math.round(next * 20);
    if (notch !== lastNotch.current) triggerHapticFeedback(4);
    lastNotch.current = notch;
  };
  const move = (event: PointerEvent<HTMLElement>) => {
    const rect = rectRef.current;
    if (!rect || lastAngle.current === null) return;
    const angle = pointAngle(event.clientX, event.clientY, rect);
    if (mode === 'knob') {
      turning.current = Math.min(
        1,
        Math.max(
          0,
          turning.current + angleDelta(lastAngle.current, angle) / sweepDeg,
        ),
      );
      apply(turning.current);
    } else {
      const next = ringRatio(angle, startDeg, sweepDeg);
      // Durch die Lücke hindurch springt der Ring nicht ans andere Ende.
      if (Math.abs(next - turning.current) < 0.6) {
        turning.current = next;
        apply(next);
      }
    }
    lastAngle.current = angle;
  };
  const release = () => {
    if (lastAngle.current === null) return;
    lastAngle.current = null;
    dial.commit();
  };
  const handleKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const step = event.key.startsWith('Page') ? 0.1 : 0.02;
    if (['ArrowRight', 'ArrowUp', 'PageUp'].includes(event.key)) {
      dial.set(dial.value + step);
    } else if (['ArrowLeft', 'ArrowDown', 'PageDown'].includes(event.key)) {
      dial.set(dial.value - step);
    } else if (event.key === 'Home') dial.set(0);
    else if (event.key === 'End') dial.set(1);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <div
      role="slider"
      tabIndex={0}
      data-no-sheet-swipe="true"
      data-dragging={dial.isDragging}
      aria-label={dialLabel}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(dial.value * 100)}
      aria-valuetext={dialText}
      onKeyDown={handleKeyDown}
      onPointerDown={(event) => {
        event.stopPropagation();
        rectRef.current = event.currentTarget.getBoundingClientRect();
        event.currentTarget.setPointerCapture(event.pointerId);
        lastAngle.current = pointAngle(
          event.clientX,
          event.clientY,
          rectRef.current,
        );
        turning.current = dial.value;
        if (mode === 'ring') {
          turning.current = ringRatio(lastAngle.current, startDeg, sweepDeg);
          apply(turning.current);
        }
      }}
      onPointerMove={move}
      onPointerUp={release}
      onPointerCancel={() => {
        lastAngle.current = null;
        dial.cancel();
      }}
      className={className}
    >
      {children}
    </div>
  );
}

/** Text, der nur dann durchläuft, wenn er nicht passt. */
export function Marquee({
  text,
  className = '',
}: {
  text: string;
  className?: string;
}) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [overflow, setOverflow] = useState(0);
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return undefined;
    const measure = () => {
      const inner = box.querySelector<HTMLElement>('[data-marquee]');
      const extra = (inner?.scrollWidth ?? 0) - box.clientWidth;
      setOverflow(extra > 2 ? extra : 0);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => {
      observer.disconnect();
    };
  }, [text]);
  const reduceMotion = useReducedMotion() ?? false;
  return (
    <div ref={boxRef} className={`overflow-hidden ${className}`} title={text}>
      <motion.span
        key={`${text}:${String(overflow)}`}
        data-marquee="true"
        className={
          reduceMotion
            ? 'block truncate'
            : 'inline-block whitespace-nowrap align-top'
        }
        animate={
          overflow > 0 && !reduceMotion
            ? { x: [0, 0, -overflow, -overflow] }
            : {}
        }
        transition={{
          duration: 5 + overflow / 28,
          times: [0, 0.25, 0.75, 1],
          repeat: Infinity,
          repeatType: 'reverse',
          ease: 'easeInOut',
        }}
      >
        {text}
      </motion.span>
    </div>
  );
}

/** Tasten für die Wiedergabe; jedes Gerät kleidet sie selbst ein. */
export function LookTransport({
  look,
  className,
  withStop = false,
}: {
  look: DeviceLookProps;
  className: string;
  withStop?: boolean;
}) {
  const key = (
    label: string,
    icon: ReactNode,
    onClick: () => void,
    extra = '',
    isDown = false,
  ) => (
    <button
      type="button"
      aria-label={label}
      data-down={isDown}
      onClick={() => {
        triggerHapticFeedback(8);
        onClick();
      }}
      className={`lk-key ${extra}`}
    >
      {icon}
    </button>
  );
  return (
    <div className={className}>
      {key('Vorheriger Titel', <PreviousIcon size={26} />, look.onPrevious)}
      {key(
        look.isPlaying ? 'Pause' : 'Abspielen',
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.span
            key={look.isPlaying ? 'pause' : 'play'}
            initial={{ scale: 0.4, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.4, opacity: 0 }}
            transition={SPRING.snappy}
            className="block"
          >
            {look.isPlaying ? <PauseIcon size={30} /> : <PlayIcon size={30} />}
          </motion.span>
        </AnimatePresence>,
        look.onTogglePlay,
        'lk-key--play',
        look.isPlaying,
      )}
      {withStop
        ? key('Stopp', <StopIcon className="h-5 w-5" />, look.onStop)
        : null}
      {key('Nächster Titel', <NextIcon size={26} />, look.onNext)}
      {withStop ? <FavoriteKey look={look} className="lk-key" /> : null}
    </div>
  );
}

export function FavoriteKey({
  look,
  className,
}: {
  look: DeviceLookProps;
  className: string;
}) {
  return (
    <button
      type="button"
      aria-label={
        look.isFavorite ? 'Aus Favoriten entfernen' : 'Zu Favoriten hinzufügen'
      }
      aria-pressed={look.isFavorite}
      onClick={look.onToggleFavorite}
      className={className}
    >
      <motion.span
        key={String(look.isFavorite)}
        initial={{ scale: look.isFavorite ? 0.4 : 1 }}
        animate={{ scale: 1 }}
        transition={SPRING.bouncy}
        className="block"
      >
        <HeartIcon className="h-6 w-6" filled={look.isFavorite} />
      </motion.span>
    </button>
  );
}

export function QualityKey({
  look,
  className,
  withWorld = true,
}: {
  look: DeviceLookProps;
  className: string;
  withWorld?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={look.onOpenSignalPath}
      aria-label={`Klangqualität ${look.qualityLabel}, Signalweg anzeigen`}
      className={className}
    >
      <WaveIcon className="h-3.5 w-3.5" />
      {withWorld && look.world
        ? `${look.world.name}, ${look.qualityLabel}`
        : look.qualityLabel}
    </button>
  );
}

export const clock = formatDurationSeconds;
