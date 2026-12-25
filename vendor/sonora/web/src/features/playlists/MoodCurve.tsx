import { motion, useReducedMotion } from 'motion/react';
import { type PointerEvent, useId, useState } from 'react';
import { SPRING } from '../../studio/motion.js';
import type { PlaylistFlowPoint } from './harmonic-sort.js';

const WIDTH = 600;
const HEIGHT = 96;
const PAD = 10;

/** Weiche Kurve durch alle analysierten Titel; Lücken werden überbrückt. */
export function buildMoodPath(points: readonly PlaylistFlowPoint[]): {
  line: string;
  /** Lage aller Titel, auch der nicht analysierten. */
  coords: { x: number; y: number }[];
  drawn: { x: number; y: number }[];
} {
  const coords = points.map((point, index) => ({
    x:
      points.length === 1
        ? WIDTH / 2
        : (index / (points.length - 1)) * (WIDTH - 2 * PAD) + PAD,
    y: HEIGHT - PAD - point.energy * (HEIGHT - 2 * PAD),
  }));
  const drawn = coords.filter((_, index) => points[index]?.analyzed);
  let line = '';
  drawn.forEach((point, index) => {
    const prev = drawn[index - 1];
    if (!prev) {
      line = `M${point.x.toFixed(1)} ${point.y.toFixed(1)}`;
      return;
    }
    const mid = ((prev.x + point.x) / 2).toFixed(1);
    line += ` C${mid} ${prev.y.toFixed(1)} ${mid} ${point.y.toFixed(1)} ${point.x.toFixed(1)} ${point.y.toFixed(1)}`;
  });
  return { line, coords, drawn };
}

/**
 * Energieverlauf einer Playlist. Der laufende Titel sitzt als Punkt auf der
 * Kurve; Darüberfahren nennt den Titel, Antippen spielt ihn.
 */
export function MoodCurve({
  points,
  titles,
  playingIndex,
  caption,
  onPlay,
}: {
  points: readonly PlaylistFlowPoint[];
  titles: readonly string[];
  playingIndex: number;
  caption: string;
  onPlay: (index: number) => void;
}) {
  const reduceMotion = useReducedMotion() ?? false;
  const gradientId = useId().replace(/:/g, '');
  const [hovered, setHovered] = useState<number | null>(null);
  const { line, coords, drawn } = buildMoodPath(points);
  const first = drawn[0];
  const last = drawn[drawn.length - 1];
  if (!first || !last) return null;

  const active = hovered ?? (playingIndex >= 0 ? playingIndex : null);
  const activePoint = active === null ? undefined : points[active];
  const marker =
    active === null || !activePoint?.analyzed ? undefined : coords[active];

  function indexAt(event: PointerEvent<HTMLElement>): number {
    const box = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - box.left) / box.width) * WIDTH;
    const ratio = (x - PAD) / (WIDTH - 2 * PAD);
    return Math.min(
      points.length - 1,
      Math.max(0, Math.round(ratio * (points.length - 1))),
    );
  }

  return (
    <section aria-label="Stimmungsverlauf">
      <div className="flex items-baseline justify-between gap-4">
        <h2 className="text-[17px] font-semibold">Verlauf</h2>
        <p className="st-tabular min-w-0 truncate text-[13px] text-[var(--st-text-2)]">
          {active !== null && activePoint
            ? `${titles[active] ?? ''}${
                activePoint.bpm ? `, ${String(activePoint.bpm)} BPM` : ''
              }`
            : caption}
        </p>
      </div>
      <button
        type="button"
        data-no-sheet-swipe="true"
        aria-label={`Energie von Titel zu Titel. ${caption}. Spielt den Titel an der angetippten Stelle.`}
        onPointerMove={(event) => {
          setHovered(indexAt(event));
        }}
        onPointerLeave={() => {
          setHovered(null);
        }}
        onPointerCancel={() => {
          setHovered(null);
        }}
        onClick={(event) => {
          // Per Tastatur gibt es keine Stelle: dann von vorn.
          const box = event.currentTarget.getBoundingClientRect();
          const ratio =
            event.detail === 0 ? 0 : (event.clientX - box.left) / box.width;
          onPlay(
            Math.min(
              points.length - 1,
              Math.max(0, Math.round(ratio * (points.length - 1))),
            ),
          );
        }}
        className="st-focus relative mt-2 block h-24 w-full cursor-pointer touch-pan-y rounded-xl"
      >
        <svg
          viewBox={`0 0 ${String(WIDTH)} ${String(HEIGHT)}`}
          preserveAspectRatio="none"
          aria-hidden="true"
          className="h-full w-full overflow-visible"
        >
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop
                offset="0"
                stopColor="var(--st-accent)"
                stopOpacity="0.32"
              />
              <stop offset="1" stopColor="var(--st-accent)" stopOpacity="0" />
            </linearGradient>
          </defs>
          <motion.path
            d={`${line} L${last.x.toFixed(1)} ${String(HEIGHT)} L${first.x.toFixed(1)} ${String(HEIGHT)} Z`}
            fill={`url(#${gradientId})`}
            initial={reduceMotion ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.6, delay: 0.35 }}
          />
          <motion.path
            d={line}
            fill="none"
            stroke="var(--st-accent)"
            strokeWidth="2"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
            initial={reduceMotion ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.4 }}
          />
        </svg>
        {marker ? (
          <motion.span
            aria-hidden="true"
            initial={false}
            animate={{
              left: `${((marker.x / WIDTH) * 100).toFixed(2)}%`,
              top: `${((marker.y / HEIGHT) * 100).toFixed(2)}%`,
            }}
            transition={reduceMotion ? { duration: 0 } : SPRING.snappy}
            className="absolute -ml-[7px] -mt-[7px] h-3.5 w-3.5 rounded-full border-2 border-[var(--st-bg)] bg-[var(--st-accent)]"
          />
        ) : null}
      </button>
    </section>
  );
}
