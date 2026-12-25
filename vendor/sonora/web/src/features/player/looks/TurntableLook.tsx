import './looks.css';
import { motion, useReducedMotion } from 'motion/react';
import {
  type CSSProperties,
  type PointerEvent,
  useEffect,
  useRef,
  useState,
} from 'react';
import { Cover } from '../../../design-system/components.js';
import { SPRING } from '../../../studio/motion.js';
import { triggerHapticFeedback } from '../../../utils/gestures.js';
import {
  angleDelta,
  ARM_REST_DEG,
  DECK,
  grooveRadius,
  pointAngle,
  SECONDS_PER_TURN,
  tonearmDeg,
} from './look-model.js';
import { clock } from './LookParts.js';
import { playRunOut, RUN_OUT_MS } from './run-out.js';

/** 33⅓ Umdrehungen in der Minute. */
const DEG_PER_SEC = 200;
const DISC_PX = 900;

/** Zeichnet die Rillen: Laute Stellen des Titels glänzen stärker. */
function drawGrooves(
  canvas: HTMLCanvasElement,
  peaks: readonly number[] | undefined,
  tint: string,
) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const middle = DISC_PX / 2;
  const scale = middle / DECK.radius;
  ctx.clearRect(0, 0, DISC_PX, DISC_PX);
  ctx.beginPath();
  ctx.arc(middle, middle, middle - 1, 0, Math.PI * 2);
  ctx.fillStyle = '#0d0d0f';
  ctx.fill();
  ctx.globalAlpha = 0.34;
  ctx.fillStyle = tint;
  ctx.fill();
  const rings = 64;
  for (let index = 0; index < rings; index += 1) {
    const progress = index / (rings - 1);
    const loud = peaks?.length
      ? (peaks[
          Math.min(peaks.length - 1, Math.floor(progress * peaks.length))
        ] ?? 0.4)
      : 0.45 + 0.3 * Math.sin(index * 1.7) * Math.sin(index * 0.23);
    ctx.beginPath();
    ctx.arc(middle, middle, grooveRadius(progress) * scale, 0, Math.PI * 2);
    ctx.globalAlpha = 0.05 + Math.min(1, Math.max(0, loud)) * 0.3;
    ctx.strokeStyle = index % 2 === 0 ? '#ffffff' : '#000000';
    ctx.lineWidth = 2.2;
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

/**
 * Plattenspieler: Die Nadel sitzt in der Rille, die gerade läuft. Mit dem
 * Finger auf der Platte dreht man den Titel vor und zurück; die Wellenform
 * darunter bleibt der Weg für Tastatur und Screenreader.
 */
export function TurntableLook({
  title,
  subtitle,
  coverSrc,
  isPlaying,
  positionSec,
  durationSec,
  playbackRate,
  waveformPeaks,
  tint,
  isRunOut,
  runOutVolume,
  onSeekSeconds,
}: {
  title: string;
  subtitle: string;
  coverSrc: string | null;
  isPlaying: boolean;
  positionSec: number;
  durationSec: number;
  playbackRate: number;
  waveformPeaks: readonly number[] | undefined;
  tint: string;
  /** Der letzte Titel ist zu Ende, die Nadel läuft in der Auslaufrille. */
  isRunOut: boolean;
  /** 0–1; 0 lässt die Auslaufrille stumm. */
  runOutVolume: number;
  onSeekSeconds: (seconds: number) => void;
}) {
  const reduceMotion = useReducedMotion() ?? false;
  const discRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const spin = useRef({ angle: 0, speed: 0 });
  const grab = useRef<{ rect: DOMRect; angle: number; sec: number } | null>(
    null,
  );
  const [scrubSec, setScrubSec] = useState<number | null>(null);
  const [heldSec, setHeldSec] = useState<number | null>(null);
  const duration = Math.max(1, durationSec);
  const shownSec = scrubSec ?? heldSec ?? positionSec;
  const progress = Math.min(1, Math.max(0, shownSec / duration));

  useEffect(() => {
    if (canvasRef.current) drawGrooves(canvasRef.current, waveformPeaks, tint);
  }, [tint, waveformPeaks]);

  useEffect(() => {
    if (heldSec === null) return undefined;
    const timer = setTimeout(() => {
      setHeldSec(null);
    }, 900);
    return () => {
      clearTimeout(timer);
    };
  }, [heldSec]);

  const [isInRunOut, setIsInRunOut] = useState(false);
  const runOutVolumeRef = useRef(runOutVolume);
  runOutVolumeRef.current = runOutVolume;
  useEffect(() => {
    if (!isRunOut || reduceMotion) return undefined;
    setIsInRunOut(true);
    const stopSound = playRunOut(runOutVolumeRef.current);
    const timer = setTimeout(() => {
      setIsInRunOut(false);
      triggerHapticFeedback(6);
    }, RUN_OUT_MS);
    return () => {
      stopSound();
      clearTimeout(timer);
      setIsInRunOut(false);
    };
  }, [isRunOut, reduceMotion]);
  const isTurning = isPlaying || isInRunOut;

  useEffect(() => {
    if (reduceMotion) return undefined;
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const seconds = Math.min(0.05, (now - last) / 1000);
      last = now;
      const state = spin.current;
      const target = isTurning ? DEG_PER_SEC * playbackRate : 0;
      // Ein schwerer Teller: läuft träge an und trudelt aus.
      state.speed += (target - state.speed) * Math.min(1, seconds * 2.6);
      if (!grab.current && Math.abs(state.speed) > 0.2) {
        state.angle = (state.angle + state.speed * seconds) % 360;
        discRef.current?.style.setProperty(
          'transform',
          `rotate(${state.angle.toFixed(2)}deg)`,
        );
      }
      if (isTurning || Math.abs(state.speed) > 0.2) {
        frame = requestAnimationFrame(tick);
      }
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [isTurning, playbackRate, reduceMotion]);

  const turn = (event: PointerEvent<HTMLDivElement>) => {
    const held = grab.current;
    if (!held) return;
    const angle = pointAngle(event.clientX, event.clientY, held.rect);
    const delta = angleDelta(held.angle, angle);
    held.angle = angle;
    const before = Math.floor(held.sec);
    held.sec = Math.min(
      duration,
      Math.max(0, held.sec + (delta / 360) * SECONDS_PER_TURN),
    );
    if (Math.floor(held.sec) !== before) triggerHapticFeedback(4);
    spin.current.angle += delta;
    discRef.current?.style.setProperty(
      'transform',
      `rotate(${spin.current.angle.toFixed(2)}deg)`,
    );
    setScrubSec(held.sec);
  };
  const release = () => {
    const held = grab.current;
    grab.current = null;
    setScrubSec(null);
    if (!held || scrubSec === null) return;
    setHeldSec(held.sec);
    onSeekSeconds(held.sec);
  };

  const isDown = isTurning || scrubSec !== null;
  return (
    <div
      role="group"
      aria-label={`Plattenspieler mit ${title}`}
      className="deck"
      data-down={isDown}
      style={
        {
          '--deck-tint': tint,
          '--deck-x': `${String(DECK.center.x * 100)}%`,
          '--deck-y': `${String(DECK.center.y * 100)}%`,
          '--deck-size': `${String(DECK.radius * 200)}%`,
        } as CSSProperties
      }
    >
      <span aria-hidden="true" className="st-pulse deck__platter" />
      <div
        data-no-sheet-swipe="true"
        className="deck__disc"
        onTouchStart={(event) => {
          event.stopPropagation();
        }}
        onPointerDown={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          event.currentTarget.setPointerCapture(event.pointerId);
          grab.current = {
            rect,
            angle: pointAngle(event.clientX, event.clientY, rect),
            sec: positionSec,
          };
        }}
        onPointerMove={turn}
        onPointerUp={release}
        onPointerCancel={() => {
          grab.current = null;
          setScrubSec(null);
        }}
      >
        <div ref={discRef} className="absolute inset-0">
          <canvas
            ref={canvasRef}
            width={DISC_PX}
            height={DISC_PX}
            aria-hidden="true"
            className="h-full w-full"
          />
          <div className="deck__label">
            <Cover
              title={title}
              subtitle={subtitle}
              src={coverSrc}
              size="fill"
              className="rounded-none border-0"
            />
          </div>
        </div>
        <span aria-hidden="true" className="st-pulse deck__sheen" />
        <span
          aria-hidden="true"
          className="deck__groove"
          style={{
            width: `${String((grooveRadius(progress) / DECK.radius) * 100)}%`,
          }}
        />
        <span aria-hidden="true" className="deck__spindle" />
      </div>
      <motion.svg
        aria-hidden="true"
        viewBox="-60 -60 120 680"
        className="deck__arm"
        style={{
          left: `${String((DECK.pivot.x - 0.06) * 100)}%`,
          top: `${String((DECK.pivot.y - 0.06) * 100)}%`,
          transformOrigin: '50% 8.8235%',
        }}
        initial={false}
        animate={{
          rotate: isInRunOut
            ? [0, 0.9, 0].map((sway) => tonearmDeg(1) + sway)
            : isDown
              ? tonearmDeg(progress)
              : ARM_REST_DEG,
        }}
        transition={
          scrubSec !== null
            ? { duration: 0 }
            : isInRunOut
              ? { duration: 1.8, repeat: Infinity, ease: 'easeInOut' }
              : { type: 'spring', stiffness: 46, damping: 13 }
        }
      >
        <rect x="-15" y="-58" width="30" height="40" rx="6" fill="#8d9096" />
        <circle r="38" fill="#2b2c31" />
        <circle r="27" fill="#d6d8dc" />
        <circle r="10" fill="#6f7177" />
        <path
          d="M0 26 V430 Q0 460 12 492 L22 520"
          fill="none"
          stroke="#d6d8dc"
          strokeWidth="11"
          strokeLinecap="round"
        />
        <g transform="translate(22 520) rotate(-20)">
          <rect x="-15" y="-8" width="30" height="56" rx="5" fill="#1b1c20" />
          <rect x="-15" y="38" width="30" height="10" rx="3" fill={tint} />
        </g>
      </motion.svg>
      {scrubSec !== null ? (
        <motion.span
          aria-hidden="true"
          initial={{ opacity: 0, scale: 0.7, x: '-50%', y: '-50%' }}
          animate={{ opacity: 1, scale: 1, x: '-50%', y: '-50%' }}
          transition={SPRING.bouncy}
          className="deck__time st-tabular"
        >
          {clock(scrubSec)}
        </motion.span>
      ) : null}
    </div>
  );
}
