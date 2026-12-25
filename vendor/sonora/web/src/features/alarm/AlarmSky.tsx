import {
  animate,
  motion,
  type MotionValue,
  useMotionTemplate,
  useMotionValue,
  useReducedMotion,
  useTransform,
} from 'motion/react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { triggerHapticFeedback } from '../../utils/gestures.js';
import {
  clockText,
  nearestMinute,
  skyAt,
  starLight,
  sunHeight,
  sunPlace,
  wrapMinute,
} from './alarm-model.js';

const STEP = 5;
const MINUTES_PER_PIXEL = 1.25;

/** Feste Sterne, damit der Himmel bei jedem Besuch derselbe ist. */
const STARS = Array.from({ length: 70 }, (_, i) => {
  const chance = (salt: number) => {
    const value = Math.sin(i * 91.7 + salt * 47.3) * 43758.5453;
    return value - Math.floor(value);
  };
  return {
    x: chance(1) * 100,
    y: chance(2) ** 1.3 * 66,
    size: 1 + chance(3) ** 3 * 2.2,
    delay: chance(4) * -6,
  };
});

export interface AlarmSkyProps {
  minute: number;
  onChange: (minute: number) => void;
  /** 0 bis 1, solange geweckt wird: Die Sonne geht mit der Lautstärke auf. */
  dawn: number | null;
  /** Im Haus brennt Licht, wenn der Wecker gestellt ist. */
  isLit: boolean;
  children: ReactNode;
}

/** Himmel zum Anfassen: Ziehen schiebt die Sonne und damit die Weckzeit. */
export function AlarmSky({
  minute,
  onChange,
  dawn,
  isLit,
  children,
}: AlarmSkyProps) {
  const reduceMotion = useReducedMotion() ?? false;
  const [isDragging, setIsDragging] = useState(false);
  const dragRef = useRef<{ x: number; minute: number } | null>(null);
  // Der Himmel startet bei der Uhrzeit von jetzt und läuft bis zum Wecker.
  const now = new Date();
  const time = useMotionValue(now.getHours() * 60 + now.getMinutes());
  const target = dawn === null ? minute : 325 + dawn * 130;

  useEffect(() => {
    const next = nearestMinute(time.get(), target);
    if (reduceMotion) {
      time.set(next);
      return undefined;
    }
    const controls = animate(
      time,
      next,
      isDragging
        ? { type: 'spring', stiffness: 260, damping: 32 }
        : { duration: 1.5, ease: [0.3, 0, 0.1, 1] },
    );
    return () => {
      controls.stop();
    };
  }, [target, time, reduceMotion, isDragging]);

  const top = useTransform(time, (at) => skyAt(at).top);
  const middle = useTransform(time, (at) => skyAt(at).middle);
  const horizon = useTransform(time, (at) => skyAt(at).horizon);
  const background = useMotionTemplate`linear-gradient(180deg, ${top} 0%, ${middle} 42%, ${horizon} 74%)`;
  const stars = useTransform(time, starLight);

  const move = (next: number) => {
    const snapped = wrapMinute(Math.round(next / STEP) * STEP);
    if (snapped === minute) return;
    triggerHapticFeedback(4);
    onChange(snapped);
  };

  return (
    <motion.section
      aria-label="Weckzeit"
      className="alarm-sky"
      style={{ background }}
      data-ringing={dawn === null ? undefined : ''}
    >
      <motion.div
        aria-hidden="true"
        className="alarm-sky__stars"
        style={{ opacity: stars }}
      >
        {STARS.map((star) => (
          <i
            key={star.x}
            style={{
              left: `${star.x.toFixed(2)}%`,
              top: `${star.y.toFixed(2)}%`,
              width: star.size,
              height: star.size,
              animationDelay: `${star.delay.toFixed(2)}s`,
            }}
          />
        ))}
        <b className="alarm-sky__shooting" />
      </motion.div>
      <Orb time={time} kind="moon" />
      <Orb time={time} kind="sun" />
      <Clouds time={time} />
      <Hills time={time} isLit={isLit} isRinging={dawn !== null} />
      {dawn === null ? (
        <div
          role="slider"
          tabIndex={0}
          aria-label="Weckzeit"
          aria-valuemin={0}
          aria-valuemax={1439}
          aria-valuenow={minute}
          aria-valuetext={`${clockText(minute)} Uhr`}
          className="alarm-sky__grip"
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId);
            dragRef.current = { x: event.clientX, minute };
            setIsDragging(true);
          }}
          onPointerMove={(event) => {
            const drag = dragRef.current;
            if (!drag) return;
            move(drag.minute + (event.clientX - drag.x) * MINUTES_PER_PIXEL);
          }}
          onPointerUp={() => {
            dragRef.current = null;
            setIsDragging(false);
          }}
          onPointerCancel={() => {
            dragRef.current = null;
            setIsDragging(false);
          }}
          onKeyDown={(event) => {
            const steps: Record<string, number> = {
              ArrowRight: STEP,
              ArrowUp: STEP,
              ArrowLeft: -STEP,
              ArrowDown: -STEP,
              PageUp: 60,
              PageDown: -60,
            };
            const step = steps[event.key];
            if (step === undefined) return;
            event.preventDefault();
            move(minute + step);
          }}
        />
      ) : null}
      <div className="alarm-sky__front">{children}</div>
    </motion.section>
  );
}

function Orb({
  time,
  kind,
}: {
  time: MotionValue<number>;
  kind: 'sun' | 'moon';
}) {
  const shift = kind === 'sun' ? 0 : 720;
  const left = useTransform(
    time,
    (at) => `${sunPlace(at + shift).x.toFixed(2)}%`,
  );
  const top = useTransform(
    time,
    (at) => `${sunPlace(at + shift).y.toFixed(2)}%`,
  );
  // Tief am Horizont ist die Sonne größer und röter.
  const heat = useTransform(time, (at) =>
    Math.max(0, 1 - Math.abs(sunHeight(at)) * 2.2).toFixed(2),
  );
  // Tief unter dem Horizont leuchtet nichts mehr herüber.
  const glow = useTransform(time, (at) =>
    Math.min(1, Math.max(0, 1 + sunHeight(at) * 2.2)).toFixed(2),
  );
  return (
    <motion.div
      aria-hidden="true"
      className={`alarm-orb alarm-orb--${kind}`}
      style={{
        left,
        top,
        ['--heat' as string]: heat,
        ['--glow' as string]: glow,
      }}
    />
  );
}

function Clouds({ time }: { time: MotionValue<number> }) {
  const opacity = useTransform(time, (at) => 0.14 + (1 - starLight(at)) * 0.5);
  return (
    <motion.div aria-hidden="true" className="alarm-clouds" style={{ opacity }}>
      {['a', 'b', 'c'].map((name) => (
        <svg key={name} viewBox="0 0 200 60" className={`alarm-cloud--${name}`}>
          <path
            fill="#ffffff"
            d="M22 58a18 18 0 0 1 3-36 30 30 0 0 1 56-9 24 24 0 0 1 40 9 20 20 0 0 1 32 6 15 15 0 0 1 21 30z"
          />
        </svg>
      ))}
    </motion.div>
  );
}

const NOTE =
  'M9 3v11.2A3.6 3.6 0 1 0 11 17.500V8l8-2v6.2a3.600 3.600 0 1 0 2 3.300V1z';

function Hills({
  time,
  isLit,
  isRinging,
}: {
  time: MotionValue<number>;
  isLit: boolean;
  isRinging: boolean;
}) {
  // Der hintere Hügel nimmt Farbe vom Horizont an, vorn bleibt es dunkel.
  const haze = useTransform(time, (at) => skyAt(at).horizon);
  return (
    <div aria-hidden="true" className="alarm-hills">
      <svg viewBox="0 0 1200 400" preserveAspectRatio="none">
        <motion.path
          d="M0 150C160 60 330 70 520 130S900 20 1200 120V400H0z"
          style={{ fill: haze }}
        />
        <path
          d="M0 150C160 60 330 70 520 130S900 20 1200 120V400H0z"
          fill="#0b0d1c"
          opacity="0.62"
        />
        <path
          d="M0 220C230 120 420 190 640 190S1010 110 1200 190V400H0z"
          fill="#0b0d1c"
        />
      </svg>
      <div
        className="alarm-house"
        data-lit={isLit ? '' : undefined}
        data-ringing={isRinging ? '' : undefined}
      >
        <svg viewBox="0 0 90 80">
          <path d="M66 12h8v20h-8z" fill="#0b0d1c" />
          <path d="M4 40 45 8l41 32h-9v40H13V40z" fill="#0b0d1c" />
          <g className="alarm-house__window">
            <path d="M36 44h18v18H36z" />
            <path d="M45 44v18M36 53h18" stroke="#0b0d1c" strokeWidth="2" />
          </g>
        </svg>
        {isRinging
          ? [0, 1, 2, 3].map((i) => (
              <svg
                key={i}
                viewBox="0 0 24 24"
                className="alarm-note"
                style={{ animationDelay: `${String(i * -0.9)}s` }}
              >
                <path d={NOTE} fill="currentColor" />
              </svg>
            ))
          : null}
      </div>
    </div>
  );
}
