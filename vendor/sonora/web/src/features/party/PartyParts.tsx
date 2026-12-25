import './party.css';
import type { Track } from '@sonora/core';
import { AnimatePresence, motion } from 'motion/react';
import { type ReactNode, type Ref, useEffect, useState } from 'react';
import { PlayPauseIcon } from '../../components/MotionPrimitives.js';
import { NextIcon, PreviousIcon } from '../../studio/icons.js';
import { SPRING } from '../../studio/motion.js';
import { formatDurationSeconds as formatTime } from '../../design-system/theme.js';
import {
  livePositionMs,
  type PartyPerson,
  personColor,
} from './party-model.js';

/** Laufende Position zwischen den Meldungen des Servers. */
export function usePartyClock(
  session: Parameters<typeof livePositionMs>[0] | null,
  receivedAtMs: number,
): number {
  const [now, setNow] = useState(() => Date.now());
  const isPlaying = session?.isPlaying ?? false;
  useEffect(() => {
    setNow(Date.now());
    if (!isPlaying) return undefined;
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, 500);
    return () => {
      window.clearInterval(timer);
    };
  }, [isPlaying, receivedAtMs]);
  return session ? livePositionMs(session, receivedAtMs, now) : 0;
}

/** Runde Marke einer Person, immer in derselben Farbe. */
export function PersonBadge({
  name,
  size = 44,
  dimmed = false,
  ref,
}: {
  name: string;
  size?: number;
  dimmed?: boolean;
  ref?: Ref<HTMLSpanElement>;
}) {
  const initials = [...name.trim()].slice(0, 2).join('').toUpperCase();
  return (
    <span
      ref={ref}
      aria-hidden="true"
      className="inline-flex shrink-0 items-center justify-center rounded-full font-bold transition-opacity duration-300"
      style={{
        width: size,
        height: size,
        fontSize: size * 0.36,
        background: personColor(name),
        color: '#0b0b0e',
        opacity: dimmed ? 0.35 : 1,
      }}
    >
      {initials}
    </span>
  );
}

/** Alle im Raum als Reihe. Wer kommt, springt herein, wer geht, verschwindet. */
export function PeopleRow({
  people,
  registerBadge,
  onOpen,
}: {
  people: readonly PartyPerson[];
  registerBadge?: (key: string, node: HTMLSpanElement | null) => void;
  onOpen?: (() => void) | undefined;
}) {
  const shown = people.slice(0, 7);
  const rest = people.length - shown.length;
  const present = people.filter((person) => person.isPresent).length;
  const label =
    present === 1 ? '1 Person dabei' : `${String(present)} Personen dabei`;
  const row = (
    <>
      <span className="flex items-center">
        <AnimatePresence initial={false} mode="popLayout">
          {shown.map((person, index) => (
            <motion.span
              key={person.key}
              layout
              initial={{ scale: 0, y: 26 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0, opacity: 0 }}
              transition={SPRING.bouncy}
              className="rounded-full border-[3px] border-[#08080a]"
              style={{ marginLeft: index === 0 ? 0 : -12, zIndex: 10 - index }}
            >
              <PersonBadge
                ref={(node) => {
                  registerBadge?.(person.key, node);
                }}
                name={person.name}
                size={40}
                dimmed={!person.isPresent}
              />
            </motion.span>
          ))}
        </AnimatePresence>
        {rest > 0 ? (
          <span className="ml-2 text-[14px] font-semibold">+{rest}</span>
        ) : null}
      </span>
      <span className="text-[15px] text-[#f4f4f2]/75">{label}</span>
    </>
  );
  if (!onOpen) {
    return <div className="flex min-h-12 items-center gap-3">{row}</div>;
  }
  return (
    <motion.button
      type="button"
      onClick={onOpen}
      whileTap={{ scale: 0.97 }}
      transition={SPRING.snappy}
      aria-label={`${label}. Alle ansehen`}
      className="st-focus flex min-h-12 cursor-pointer items-center gap-3 rounded-full pr-4 text-left"
    >
      {row}
    </motion.button>
  );
}

/** Titel und Künstler, die beim Wechsel ineinander gleiten. */
export function NowTitle({
  track,
  fallback,
  size = 'md',
}: {
  track: Pick<Track, 'id' | 'title' | 'artistName'> | null;
  fallback: string;
  size?: 'md' | 'lg';
}) {
  return (
    <div className="min-w-0 overflow-hidden" aria-live="polite">
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={track?.id ?? 'none'}
          initial={{ y: 24, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: -20, opacity: 0, transition: { duration: 0.16 } }}
          transition={SPRING.soft}
        >
          <p
            className={`st-display font-bold leading-[1.1] ${
              size === 'lg'
                ? 'text-[clamp(36px,5vw,76px)]'
                : 'line-clamp-2 text-[26px]'
            }`}
          >
            {track?.title ?? fallback}
          </p>
          {track ? (
            <p
              className={`mt-1 truncate text-[#f4f4f2]/75 ${
                size === 'lg' ? 'text-[clamp(18px,2vw,28px)]' : 'text-[16px]'
              }`}
            >
              {track.artistName ?? 'Unbekannter Künstler'}
            </p>
          ) : null}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

/** Fortschritt, wahlweise zum Spulen. */
export function PartyProgress({
  positionMs,
  durationMs,
  onSeek,
}: {
  positionMs: number;
  durationMs: number;
  onSeek?: ((positionMs: number) => void) | undefined;
}) {
  const [draft, setDraft] = useState<number | null>(null);
  const shown = Math.min(draft ?? positionMs, durationMs);
  const share = durationMs > 0 ? shown / durationMs : 0;
  const commit = () => {
    if (draft === null) return;
    onSeek?.(draft);
    setDraft(null);
  };
  return (
    <div>
      <div className="party-track">
        <div className="party-track__rail">
          <div
            className="party-track__fill"
            style={{
              transform: `scaleX(${share.toFixed(4)})`,
              transition: draft === null ? 'transform 500ms linear' : 'none',
            }}
          />
        </div>
        {onSeek ? (
          <input
            type="range"
            aria-label="Position im Titel"
            aria-valuetext={`${formatTime(shown / 1000)} von ${formatTime(durationMs / 1000)}`}
            min={0}
            max={Math.max(1, durationMs)}
            step={1000}
            value={shown}
            onChange={(event) => {
              setDraft(Number(event.target.value));
            }}
            onPointerUp={commit}
            onKeyUp={commit}
            onBlur={commit}
          />
        ) : null}
      </div>
      <div className="st-tabular flex justify-between text-[13px] text-[#f4f4f2]/70">
        <span>{formatTime(shown / 1000)}</span>
        <span>{formatTime(durationMs / 1000)}</span>
      </div>
    </div>
  );
}

function RoundButton({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean | undefined;
  children: ReactNode;
}) {
  return (
    <motion.button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      whileTap={{ scale: 0.84 }}
      transition={SPRING.bouncy}
      className="party-round"
    >
      {children}
    </motion.button>
  );
}

export function PartyTransport({
  isPlaying,
  hasTrack,
  onToggle,
  onPrevious,
  onNext,
}: {
  isPlaying: boolean;
  hasTrack: boolean;
  onToggle?: (() => void) | undefined;
  onPrevious?: (() => void) | undefined;
  onNext?: (() => void) | undefined;
}) {
  return (
    <div className="flex items-center gap-3">
      {onPrevious ? (
        <RoundButton
          label="Vorheriger Titel"
          disabled={!hasTrack}
          onClick={onPrevious}
        >
          <PreviousIcon size={26} />
        </RoundButton>
      ) : null}
      {onToggle ? (
        <motion.button
          type="button"
          aria-label={isPlaying ? 'Party pausieren' : 'Party abspielen'}
          disabled={!hasTrack}
          onClick={onToggle}
          whileTap={{ scale: 0.9 }}
          animate={{ borderRadius: isPlaying ? 22 : 34 }}
          transition={SPRING.bouncy}
          className="party-pill party-pill--solid !h-[68px] !w-[68px] !p-0"
        >
          <PlayPauseIcon isPlaying={isPlaying} className="h-7 w-7" />
        </motion.button>
      ) : null}
      {onNext ? (
        <RoundButton
          label="Nächster Titel"
          disabled={!hasTrack}
          onClick={onNext}
        >
          <NextIcon size={26} />
        </RoundButton>
      ) : null}
    </div>
  );
}

export interface Flight {
  id: string;
  src: string | null;
  color: string;
  from: { x: number; y: number };
  to: { x: number; y: number };
}

/** Ein gewünschtes Cover fliegt von der Person in die Lichtwand. */
export function WishFlights({
  flights,
  onLand,
}: {
  flights: readonly Flight[];
  onLand: (flight: Flight) => void;
}) {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-[72] overflow-hidden"
    >
      {flights.map((flight) => (
        <motion.span
          key={flight.id}
          initial={{ x: flight.from.x - 28, y: flight.from.y - 28, scale: 0.4 }}
          animate={{
            x: flight.to.x - 28,
            y: [
              flight.from.y - 28,
              Math.min(flight.from.y, flight.to.y) - 90,
              flight.to.y - 28,
            ],
            scale: [0.4, 1.35, 0.5],
            rotate: [0, -10, 6],
            opacity: [1, 1, 0.2],
          }}
          transition={{ duration: 0.85, ease: [0.4, 0, 0.3, 1] }}
          onAnimationComplete={() => {
            onLand(flight);
          }}
          className="absolute left-0 top-0 block h-14 w-14 overflow-hidden rounded-xl"
          style={{
            background: flight.color,
            boxShadow: `0 0 0 3px ${flight.color}`,
          }}
        >
          {flight.src ? (
            <img
              src={flight.src}
              alt=""
              className="h-full w-full object-cover"
            />
          ) : null}
        </motion.span>
      ))}
    </div>
  );
}

export function centerOf(node: Element): { x: number; y: number } {
  const rect = node.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}
