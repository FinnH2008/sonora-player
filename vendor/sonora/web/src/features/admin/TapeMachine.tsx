import './admin.css';
import {
  AnimatePresence,
  motion,
  useAnimationFrame,
  useReducedMotion,
  useSpring,
} from 'motion/react';
import { type ReactNode, useEffect, useRef } from 'react';
import { usePlayer } from '../../player/PlayerContext.js';
import { SPRING } from '../../studio/motion.js';
import type { MachineJob, MachineState } from './admin-model.js';

const HUB = 26;
const FULL = 70;

/** Wie schnell sich die Spulen drehen (Grad je Sekunde bei halbem Wickel). */
const SPEED: Readonly<Record<MachineJob, number>> = {
  empty: 0,
  scan: 300,
  details: 170,
  analysis: 80,
  idle: 0,
};

function Reel({
  x,
  tapeRef,
  wheelRef,
}: {
  x: number;
  tapeRef: (node: SVGCircleElement | null) => void;
  wheelRef: (node: SVGGElement | null) => void;
}) {
  return (
    <g transform={`translate(${String(x)} 92)`}>
      <circle r="80" fill="#101013" stroke="#3a3b41" strokeWidth="1.5" />
      <circle ref={tapeRef} r={HUB} fill="#4a2f22" />
      <g ref={wheelRef}>
        {[0, 120, 240].map((angle) => (
          <path
            key={angle}
            transform={`rotate(${String(angle)})`}
            d="M-15 -23 A28 28 0 0 1 15 -23 L38 -67 A78 78 0 0 0 -38 -67 Z"
            fill="none"
            stroke="#d9dade"
            strokeWidth="5"
            strokeLinejoin="round"
          />
        ))}
        <circle r="24" fill="#d9dade" />
        {[0, 120, 240].map((angle) => (
          <rect
            key={angle}
            transform={`rotate(${String(angle)})`}
            x="-2.5"
            y="-20"
            width="5"
            height="10"
            rx="2"
            fill="#101013"
          />
        ))}
        <circle r="6" fill="#101013" />
      </g>
    </g>
  );
}

/** Mechanisches Zählwerk: Jede Ziffer rollt einzeln. */
export function TapeCounter({
  value,
  label,
}: {
  value: number;
  label: string;
}) {
  const digits = String(Math.max(0, Math.round(value))).padStart(5, '0');
  return (
    <span className="tape-counter" role="img" aria-label={label}>
      {digits.split('').map((digit, index) => (
        <span key={digits.length - index} className="tape-counter__cell">
          <motion.span
            className="tape-counter__strip"
            initial={false}
            animate={{ y: `${String(Number(digit) * -10)}%` }}
            transition={{
              ...SPRING.glide,
              delay: (digits.length - index) * 0.04,
            }}
          >
            {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((number) => (
              <span key={number}>{number}</span>
            ))}
          </motion.span>
        </span>
      ))}
    </span>
  );
}

/**
 * Der Server als Bandmaschine. Das Band wandert mit dem echten Fortschritt von
 * links nach rechts; im Leerlauf laufen die Spulen mit der Musik mit.
 */
export function TapeMachine({
  state,
  trackCount,
  children,
}: {
  state: MachineState;
  trackCount: number;
  children: ReactNode;
}) {
  const { isPlaying } = usePlayer();
  const reduceMotion = useReducedMotion() ?? false;
  const fill = useSpring(state.progress, { stiffness: 40, damping: 16 });
  const speed = useSpring(0, { stiffness: 30, damping: 14 });
  const leftWheel = useRef<SVGGElement | null>(null);
  const rightWheel = useRef<SVGGElement | null>(null);
  const leftTape = useRef<SVGCircleElement | null>(null);
  const rightTape = useRef<SVGCircleElement | null>(null);
  const angles = useRef({ left: 0, right: 40 });
  const isWorking = state.job !== 'idle' && state.job !== 'empty';

  useEffect(() => {
    fill.set(state.progress);
  }, [fill, state.progress]);
  useEffect(() => {
    speed.set(
      reduceMotion
        ? 0
        : isWorking
          ? SPEED[state.job]
          : isPlaying && state.job === 'idle'
            ? 45
            : 0,
    );
  }, [isPlaying, isWorking, reduceMotion, speed, state.job]);

  useAnimationFrame((_, delta) => {
    const done = Math.min(1, Math.max(0, fill.get()));
    // Der Wickel wächst in der Fläche, nicht im Radius.
    const area = (part: number) =>
      Math.sqrt(HUB * HUB + part * (FULL * FULL - HUB * HUB));
    const isEmpty = state.job === 'empty';
    const left = isEmpty ? HUB : area(1 - done);
    const right = isEmpty ? HUB : area(done);
    leftTape.current?.setAttribute('r', left.toFixed(1));
    rightTape.current?.setAttribute('r', right.toFixed(1));
    const step = (speed.get() * Math.min(delta, 60)) / 1000;
    if (Math.abs(step) < 0.002) return;
    angles.current.left = (angles.current.left - (step * 50) / left) % 360;
    angles.current.right = (angles.current.right - (step * 50) / right) % 360;
    leftWheel.current?.setAttribute(
      'transform',
      `rotate(${angles.current.left.toFixed(2)})`,
    );
    rightWheel.current?.setAttribute(
      'transform',
      `rotate(${angles.current.right.toFixed(2)})`,
    );
  });

  return (
    <section
      aria-label="Was der Server gerade macht"
      className="tape"
      data-working={isWorking}
    >
      <div className="tape__deck">
        <svg viewBox="0 0 400 214" aria-hidden="true" className="tape__svg">
          <Reel
            x={92}
            tapeRef={(node) => {
              leftTape.current = node;
            }}
            wheelRef={(node) => {
              leftWheel.current = node;
            }}
          />
          <Reel
            x={308}
            tapeRef={(node) => {
              rightTape.current = node;
            }}
            wheelRef={(node) => {
              rightWheel.current = node;
            }}
          />
          <path
            d="M34 148 L128 196 H272 L366 148"
            fill="none"
            stroke="#7a4c35"
            strokeWidth="3"
            strokeLinejoin="round"
          />
          <circle cx="128" cy="190" r="8" fill="#c9cace" />
          <circle cx="272" cy="190" r="8" fill="#c9cace" />
          <rect x="164" y="178" width="72" height="30" rx="7" fill="#c9cace" />
          <rect
            x="193"
            y="184"
            width="14"
            height="14"
            rx="7"
            className="tape__lamp"
          />
        </svg>
      </div>
      <div className="tape__panel">
        <div className="tape__say">
          <div role="status" className="min-w-0">
            <AnimatePresence mode="wait" initial={false}>
              <motion.p
                key={state.headline}
                initial={{ opacity: 0, y: 18 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -14, transition: { duration: 0.14 } }}
                transition={SPRING.soft}
                className="st-display text-[28px] font-extrabold leading-[1.1] sm:text-[34px]"
              >
                {state.headline}
              </motion.p>
            </AnimatePresence>
            <p className="mt-2 break-words text-[15px] text-[#b9babf]">
              {state.detail}
            </p>
          </div>
          <AnimatePresence initial={false}>
            {state.percent !== null ? (
              <motion.p
                key="prozent"
                role="progressbar"
                aria-label={state.headline}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={state.percent}
                className="tape__percent st-display st-tabular"
                initial={{ opacity: 0, scale: 0.7 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.7 }}
                transition={SPRING.snappy}
              >
                {state.percent}
                <span aria-hidden="true"> %</span>
              </motion.p>
            ) : null}
          </AnimatePresence>
        </div>
        <div className="tape__track" data-on={isWorking} aria-hidden="true">
          <motion.div
            className="h-full origin-left rounded-full bg-[#ff8a5c]"
            initial={false}
            animate={{ scaleX: isWorking ? state.progress : 0 }}
            transition={SPRING.glide}
          />
        </div>
        <div className="flex items-center gap-3">
          <TapeCounter
            value={trackCount}
            label={`${trackCount.toLocaleString('de-DE')} Titel in der Sammlung`}
          />
          <span aria-hidden="true" className="text-[14px] text-[#b9babf]">
            Titel
          </span>
        </div>
        {children}
      </div>
    </section>
  );
}

/** Taste der Bandmaschine. Sie bleibt unten, solange ihre Arbeit läuft. */
export function TapeKey({
  label,
  icon,
  percent = null,
  isDown = false,
  disabled = false,
  onClick,
}: {
  label: string;
  icon: ReactNode;
  /** Stand der Arbeit dieser Taste. */
  percent?: number | null;
  isDown?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      data-down={isDown}
      onClick={onClick}
      className="tape-key"
    >
      <span aria-hidden="true" className="flex items-center justify-between">
        {icon}
        {percent !== null ? (
          <span className="st-tabular text-[15px] font-bold">{percent} %</span>
        ) : null}
      </span>
      <span>{label}</span>
    </button>
  );
}
