import type { Track } from '@sonora/core';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { PlusIcon } from '../../components/StudioIcons.js';
import { Cover } from '../../design-system/components.js';
import { useCoverPalette } from '../../studio/CatalogParts.js';
import { SPRING } from '../../studio/motion.js';
import { trackCoverUrl } from './playlist-helpers.js';

const START = { x: 21, y: 25 };
const TARGET = { x: 79, y: 75 };
/** Steuerpunkte der S-Kurve in Prozent der Bühne. */
const BEND_A = { x: 170, y: 4 };
const BEND_B = { x: -70, y: 96 };

/** Punkt auf dem Weg, `t` von 0 (Start) bis 1 (Ziel). */
export function journeyPoint(t: number): { x: number; y: number } {
  const u = 1 - t;
  const mix = (axis: 'x' | 'y') =>
    u * u * u * START[axis] +
    3 * u * u * t * BEND_A[axis] +
    3 * u * t * t * BEND_B[axis] +
    t * t * t * TARGET[axis];
  return { x: mix('x'), y: mix('y') };
}

const SAMPLES = Array.from({ length: 241 }, (_, index) =>
  journeyPoint(index / 240),
);

/** `count` Punkte in gleichem Abstand, ohne die Strecke unter den großen Covern. */
export function spreadStations(count: number): { x: number; y: number }[] {
  const lengths = [0];
  SAMPLES.forEach((point, index) => {
    const prev = SAMPLES[index - 1];
    if (prev) {
      lengths.push(
        (lengths[index - 1] ?? 0) +
          Math.hypot(point.x - prev.x, point.y - prev.y),
      );
    }
  });
  const total = lengths[lengths.length - 1] ?? 0;
  return Array.from({ length: count }, (_, index) => {
    const share = count === 1 ? 0.5 : 0.16 + (index / (count - 1)) * 0.68;
    const at = lengths.findIndex((length) => length >= share * total);
    return SAMPLES[at] ?? START;
  });
}

const PATH = `M${String(START.x)} ${String(START.y)} C${String(BEND_A.x)} ${String(BEND_A.y)} ${String(BEND_B.x)} ${String(BEND_B.y)} ${String(TARGET.x)} ${String(TARGET.y)}`;

function EndCover({
  label,
  track,
  artist,
  position,
  onClick,
}: {
  label: string;
  track: Track | null;
  artist: string;
  position: { x: number; y: number };
  onClick: () => void;
}) {
  return (
    <motion.button
      type="button"
      onClick={onClick}
      whileTap={{ scale: 0.92 }}
      whileHover={{ scale: 1.04 }}
      transition={SPRING.bouncy}
      aria-label={
        track
          ? `${label}: ${track.title} von ${artist}. Ändern.`
          : `${label} wählen`
      }
      className="st-focus absolute z-10 -ml-[58px] -mt-[72px] w-[116px] cursor-pointer rounded-[18px] text-center"
      style={{ left: `${String(position.x)}%`, top: `${String(position.y)}%` }}
    >
      <span
        className="relative block h-[116px] overflow-hidden rounded-[20px] bg-[#1f2a2d]"
        style={{ boxShadow: '0 24px 44px -16px rgba(0,0,0,0.8)' }}
      >
        <AnimatePresence initial={false}>
          <motion.span
            key={track?.id ?? 'empty'}
            initial={{ opacity: 0, scale: 1.5, filter: 'blur(12px)' }}
            animate={{ opacity: 1, scale: 1, filter: 'blur(0px)' }}
            exit={{ opacity: 0, scale: 0.7 }}
            transition={SPRING.soft}
            className="absolute inset-0 flex items-center justify-center"
          >
            {track ? (
              <Cover
                title={track.title}
                subtitle={artist}
                src={trackCoverUrl(track, '256')}
                size="fill"
                className="rounded-none"
              />
            ) : (
              <PlusIcon className="h-7 w-7" />
            )}
          </motion.span>
        </AnimatePresence>
      </span>
      <span
        className="mt-1.5 block truncate text-[14px] font-semibold"
        style={{ textShadow: '0 1px 8px rgba(0,0,0,0.7)' }}
      >
        {track ? track.title : label}
      </span>
    </motion.button>
  );
}

/**
 * Landschaft der Klangreise: Das Licht des Starts geht in das des Ziels über,
 * ein Komet zeigt die Richtung. Fertige Stationen liegen als Cover auf dem Weg.
 */
export function JourneyStage({
  start,
  target,
  startArtist,
  targetArtist,
  steps,
  stations,
  playingId,
  busy,
  onPickStart,
  onPickTarget,
  onPlayStation,
}: {
  start: Track | null;
  target: Track | null;
  startArtist: string;
  targetArtist: string;
  steps: number;
  /** Titel der berechneten Reise, sonst leer. */
  stations: readonly Track[];
  playingId: string | null;
  busy: boolean;
  onPickStart: () => void;
  onPickTarget: () => void;
  onPlayStation: (index: number) => void;
}) {
  const reduceMotion = useReducedMotion() ?? false;
  const from = useCoverPalette(
    start ? trackCoverUrl(start, '256') : null,
    'Start',
  );
  const to = useCoverPalette(
    target ? trackCoverUrl(target, '256') : null,
    'Ziel',
  );
  const middle = stations.slice(1, -1);
  const count = stations.length > 0 ? middle.length : steps;
  const size = count > 14 ? 26 : count > 9 ? 32 : 38;

  return (
    <section
      aria-label="Reiseweg"
      className={`ps-journey ${busy ? 'ps-journey--busy' : ''}`}
    >
      <motion.div
        aria-hidden="true"
        className="st-pulse ps-journey__light"
        initial={false}
        animate={{ opacity: (start ?? target) ? 1 : 0.25 }}
        style={{
          background: `radial-gradient(52% 58% at 26% 26%, ${start ? from.mesh1Hex : '#1d4a50'}, transparent), radial-gradient(52% 58% at 76% 76%, ${target ? to.mesh1Hex : '#2d6a63'}, transparent)`,
        }}
      />
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        aria-hidden="true"
        className="absolute inset-0 h-full w-full"
        fill="none"
        strokeLinecap="round"
      >
        <path
          d={PATH}
          className="ps-journey__trail"
          stroke="rgba(255,255,255,0.4)"
          strokeWidth="1.5"
          vectorEffect="non-scaling-stroke"
        />
        {start && target ? (
          <path
            d={PATH}
            pathLength={100}
            className="ps-journey__comet"
            stroke="#ffffff"
            strokeWidth="0.9"
          />
        ) : null}
      </svg>
      <AnimatePresence>
        {spreadStations(count).map(({ x, y }, index) => {
          const track = middle[index];
          const isPlaying = track !== undefined && track.id === playingId;
          return (
            <motion.div
              key={index}
              initial={reduceMotion ? false : { scale: 0 }}
              animate={{
                left: `${x.toFixed(2)}%`,
                top: `${y.toFixed(2)}%`,
                scale: 1,
              }}
              exit={{ scale: 0 }}
              transition={{ ...SPRING.soft, delay: index * 0.015 }}
              className={`absolute ${isPlaying ? 'z-[5]' : ''}`}
            >
              {track ? (
                <motion.button
                  type="button"
                  onClick={() => {
                    onPlayStation(index + 1);
                  }}
                  aria-label={`${track.title} abspielen`}
                  initial={reduceMotion ? false : { scale: 0, rotate: -120 }}
                  animate={{ scale: isPlaying ? 1.55 : 1, rotate: 0 }}
                  whileHover={{ scale: 1.5 }}
                  whileTap={{ scale: 0.9 }}
                  transition={{ ...SPRING.bouncy, delay: index * 0.05 }}
                  className="st-focus absolute cursor-pointer overflow-hidden rounded-full border-2 border-[#ffffffcc]"
                  style={{
                    width: size,
                    height: size,
                    left: size / -2,
                    top: size / -2,
                  }}
                >
                  <Cover
                    title={track.title}
                    src={trackCoverUrl(track, '128')}
                    size="fill"
                    className="rounded-none"
                  />
                </motion.button>
              ) : (
                <span className="ps-journey__stop" />
              )}
            </motion.div>
          );
        })}
      </AnimatePresence>
      <EndCover
        label="Start"
        track={start}
        artist={startArtist}
        position={START}
        onClick={onPickStart}
      />
      <EndCover
        label="Ziel"
        track={target}
        artist={targetArtist}
        position={TARGET}
        onClick={onPickTarget}
      />
    </section>
  );
}
