import { AnimatePresence, motion } from 'motion/react';
import type { CSSProperties, ReactNode } from 'react';
import type { FilterMotion, FilterWorld } from './filter-worlds.js';
import { EASE } from './motion.js';
import { resolveWorldVisual, type WorldSound } from './world-visual.js';

const BUBBLES = [
  { left: 8, size: 14, duration: 13, delay: 0 },
  { left: 22, size: 7, duration: 9, delay: -4 },
  { left: 41, size: 10, duration: 11, delay: -7 },
  { left: 63, size: 18, duration: 16, delay: -2 },
  { left: 78, size: 8, duration: 10, delay: -6 },
  { left: 91, size: 12, duration: 14, delay: -11 },
] as const;

function repeat(count: number, className: string): ReactNode {
  return Array.from({ length: count }, (_, i) => (
    <span
      key={i}
      className={className}
      style={{ '--i': String(i) } as CSSProperties}
    />
  ));
}

function atmosphere(kind: FilterMotion): ReactNode {
  switch (kind) {
    case 'sway':
      return repeat(3, 'wa-veil');
    case 'streak':
      return repeat(7, 'wa-streak');
    case 'wobble':
      return <span className="wa-dust" />;
    case 'orbit':
      return <span className="wa-lamp" />;
    case 'kick':
      return <span className="st-pulse wa-pressure" />;
    case 'chorus':
      return <span className="wa-horizon" />;
    case 'breathe':
      return (
        <>
          <span className="wa-surface" />
          {BUBBLES.map((bubble) => (
            <span
              key={bubble.left}
              className="wa-bubble"
              style={{
                left: `${String(bubble.left)}%`,
                width: bubble.size,
                height: bubble.size,
                animationDuration: `${String(bubble.duration)}s`,
                animationDelay: `${String(bubble.delay)}s`,
              }}
            />
          ))}
        </>
      );
    case 'narrow':
      return <span className="wa-scan" />;
    case 'stage':
      return repeat(3, 'wa-beam');
    case 'lyrics':
      return <span className="st-pulse wa-spot" />;
    case 'tempo':
      return repeat(3, 'wa-ring');
    case 'still':
      return null;
  }
}

/**
 * Raum um das Cover: Die Filterwelt breitet sich über den ganzen Player aus
 * (Blasen, Scheinwerfer, Bandstaub …). Es bewegen sich nur Transform und
 * Deckkraft, damit es auch auf älteren Handys flüssig bleibt.
 */
export function WorldAtmosphere({
  world,
  sound,
  isPlaying,
}: {
  world: FilterWorld;
  sound: WorldSound;
  isPlaying: boolean;
}) {
  const visual = resolveWorldVisual(world.motion, sound);
  return (
    <div
      aria-hidden="true"
      className="wa"
      data-running={isPlaying ? 'true' : 'false'}
      style={
        {
          '--wc-amount': visual.amount.toFixed(3),
          '--wc-cycle': `${visual.cycleSec.toFixed(2)}s`,
          '--wc-tint': world.tint,
        } as CSSProperties
      }
    >
      <AnimatePresence initial={false}>
        <motion.div
          key={world.presetId}
          initial={{ opacity: 0, scale: 1.12 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.96 }}
          transition={{ duration: 0.9, ease: EASE.out }}
          className="absolute inset-0"
        >
          {atmosphere(world.motion)}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
