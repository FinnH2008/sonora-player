import { AnimatePresence, motion } from 'motion/react';
import type { CSSProperties, ReactNode } from 'react';
import type { FilterWorld } from './filter-worlds.js';
import { EASE, SPRING } from './motion.js';
import {
  pickKaraokeLines,
  resolveWorldVisual,
  type WorldSound,
} from './world-visual.js';

export interface WorldLyrics {
  lines: readonly { text: string }[];
  activeIndex: number;
  isLoading: boolean;
}

function Ghost({ src, className }: { src: string | null; className: string }) {
  return src ? (
    <img src={src} alt="" className={`wc-ghost ${className}`} />
  ) : (
    <span className={`wc-ghost wc-ghost--plain ${className}`} />
  );
}

/** Ebenen hinter dem Cover: Nachbilder, Druckwellen, Licht, Spiegelung. */
function LayersBehind({
  world,
  coverSrc,
}: {
  world: FilterWorld;
  coverSrc: string | null;
}) {
  switch (world.motion) {
    case 'sway':
      return (
        <>
          <Ghost src={coverSrc} className="wc-echo wc-echo--a" />
          <Ghost src={coverSrc} className="wc-echo wc-echo--b" />
        </>
      );
    case 'chorus':
      return (
        <>
          <span className="wc-split wc-split--a" />
          <span className="wc-split wc-split--b" />
        </>
      );
    case 'kick':
      return (
        <>
          <span className="st-pulse wc-shock" />
          <span className="st-pulse wc-shock wc-shock--late" />
        </>
      );
    case 'stage':
      return (
        <>
          <span className="wc-limelight" />
          <Ghost src={coverSrc} className="wc-mirror" />
        </>
      );
    default:
      return null;
  }
}

/** Ebenen auf dem Cover, an seinen Rändern beschnitten. */
function LayersInside({
  world,
  lyrics,
}: {
  world: FilterWorld;
  lyrics: WorldLyrics | undefined;
}) {
  switch (world.motion) {
    case 'streak':
      return (
        <>
          <span className="wc-streak wc-streak--a" />
          <span className="wc-streak wc-streak--b" />
          <span className="wc-streak wc-streak--c" />
          <span className="wc-streak wc-streak--d" />
        </>
      );
    case 'wobble':
      return (
        <>
          <span className="wc-grain" />
          <span className="wc-vignette" />
        </>
      );
    case 'breathe':
      return (
        <>
          <span className="wc-caustic" />
          <span className="wc-bubble wc-bubble--a" />
          <span className="wc-bubble wc-bubble--b" />
          <span className="wc-bubble wc-bubble--c" />
        </>
      );
    case 'narrow':
      return <span className="wc-scanlines" />;
    case 'lyrics': {
      const lines = lyrics
        ? pickKaraokeLines(lyrics.lines, lyrics.activeIndex)
        : [];
      return (
        <span className="wc-karaoke">
          <AnimatePresence mode="popLayout" initial={false}>
            {lines.map((line) => (
              <motion.span
                key={line.key}
                layout="position"
                initial={{ opacity: 0, y: 36 }}
                animate={{ opacity: line.isActive ? 1 : 0.38, y: 0 }}
                exit={{ opacity: 0, y: -28 }}
                transition={SPRING.soft}
                className={line.isActive ? 'st-pulse st-lyric-now' : ''}
              >
                {line.text}
              </motion.span>
            ))}
          </AnimatePresence>
          {lines.length === 0 && !lyrics?.isLoading ? (
            <span className="text-[14px] font-medium leading-snug tracking-normal opacity-70">
              Zu diesem Titel gibt es keinen mitlaufenden Songtext.
            </span>
          ) : null}
        </span>
      );
    }
    default:
      return null;
  }
}

/** Ebenen vor dem Cover: Umlaufbahn und Tempo-Ring. */
function LayersFront({ world }: { world: FilterWorld }) {
  if (world.motion === 'orbit') {
    return (
      <span className="wc-orbit">
        <span className="wc-orbit-light" />
      </span>
    );
  }
  if (world.motion === 'tempo') return <span className="wc-tempo" />;
  return null;
}

/**
 * Verwandelt das Cover in die Sprache des aktiven Filters. Stärke und Tempo
 * kommen aus den wirkenden Klangwerten, Schläge aus dem Audiosignal
 * (`--st-beat`). Ohne Filter bleibt das Cover unberührt.
 */
export function WorldCover({
  world,
  sound,
  isPlaying,
  coverSrc,
  lyrics,
  children,
}: {
  world: FilterWorld;
  sound: WorldSound;
  isPlaying: boolean;
  coverSrc: string | null;
  lyrics?: WorldLyrics | undefined;
  children: ReactNode;
}) {
  const visual = resolveWorldVisual(world.motion, sound);
  const layer = (name: string, content: ReactNode, className = '') => (
    <AnimatePresence initial={false}>
      <motion.span
        key={`${name}-${world.presetId}`}
        aria-hidden="true"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.6, ease: EASE.out }}
        className={`pointer-events-none absolute inset-0 ${className}`}
      >
        {content}
      </motion.span>
    </AnimatePresence>
  );

  return (
    <div
      className="wc"
      data-world={world.motion}
      data-running={isPlaying ? 'true' : 'false'}
      style={
        {
          '--wc-amount': visual.amount.toFixed(3),
          '--wc-cycle': `${visual.cycleSec.toFixed(2)}s`,
          '--wc-tint': world.tint,
        } as CSSProperties
      }
    >
      {layer('behind', <LayersBehind world={world} coverSrc={coverSrc} />)}
      <div className="wc-pose">
        <div className="st-pulse wc-move">
          {children}
          {layer(
            'inside',
            <LayersInside world={world} lyrics={lyrics} />,
            'overflow-hidden rounded-2xl',
          )}
        </div>
      </div>
      {layer('front', <LayersFront world={world} />)}
    </div>
  );
}
