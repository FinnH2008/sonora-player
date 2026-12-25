import { AnimatePresence, motion } from 'motion/react';
import type { CSSProperties } from 'react';

export interface StudioAuraProps {
  /** Hauptfarbe (aus Cover und Filterwelt gemischt). */
  colorA: string;
  /** Zweitfarbe. */
  colorB: string;
  /** Stärke 0–1: auf Startseiten zart, im Player kräftig. */
  intensity?: number;
  /** Cover, das stark weichgezeichnet hinter den Farbfeldern liegt (Player). */
  coverSrc?: string | null | undefined;
  /** Deckkraft des Covers; Filterwelten nehmen es zurück, damit ihre Farbe trägt. */
  coverOpacity?: number;
}

function blob(color: string, opacity: number): CSSProperties {
  return {
    background: `radial-gradient(circle at 50% 50%, ${color} 0%, transparent 68%)`,
    opacity,
    transition: 'background 1200ms ease, opacity 900ms ease',
  };
}

/**
 * Hintergrund-Aura: zwei weiche Farbfelder, die langsam driften, bei jedem
 * Titelwechsel überblenden und mit dem Bass atmen (`--st-bass`).
 * Radiale Verläufe statt Weichzeichner, damit es auch auf älteren Handys flüssig bleibt.
 */
export function StudioAura({
  colorA,
  colorB,
  intensity = 0.5,
  coverSrc,
  coverOpacity = 0.6,
}: StudioAuraProps) {
  const k = Math.min(1, Math.max(0, intensity));
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 -z-10 overflow-hidden"
      style={{ background: 'var(--st-bg)' }}
    >
      <AnimatePresence initial={false}>
        {coverSrc ? (
          <motion.img
            key={coverSrc}
            src={coverSrc}
            alt=""
            initial={{ opacity: 0 }}
            animate={{ opacity: coverOpacity }}
            exit={{ opacity: 0 }}
            transition={{ duration: 1.1 }}
            className="absolute -inset-[15%] h-[130%] w-[130%] max-w-none object-cover"
            style={{ filter: 'blur(56px) saturate(170%)' }}
          />
        ) : null}
      </AnimatePresence>
      <div
        className="st-pulse absolute"
        style={{
          left: '-30%',
          top: '-25%',
          width: '110vmax',
          height: '110vmax',
          transform: 'scale(calc(1 + var(--st-bass) * 0.1))',
          transition: 'transform 180ms ease-out',
        }}
      >
        <div
          className="st-aura-blob h-full w-full"
          style={{
            ...blob(colorA, 0.35 + k * 0.4),
            animation: 'st-drift-a 22s ease-in-out infinite',
          }}
        />
      </div>
      <div
        className="st-pulse absolute"
        style={{
          right: '-35%',
          bottom: '-30%',
          width: '100vmax',
          height: '100vmax',
          transform: 'scale(calc(1 + var(--st-level) * 0.08))',
          transition: 'transform 220ms ease-out',
        }}
      >
        <div
          className="st-aura-blob h-full w-full"
          style={{
            ...blob(colorB, 0.25 + k * 0.35),
            animation: 'st-drift-b 28s ease-in-out infinite',
          }}
        />
      </div>
      <div
        className="absolute inset-0"
        style={{
          background:
            'linear-gradient(180deg, color-mix(in srgb, var(--st-bg) 15%, transparent) 0%, color-mix(in srgb, var(--st-bg) 55%, transparent) 55%, color-mix(in srgb, var(--st-bg) 85%, transparent) 100%)',
        }}
      />
    </div>
  );
}
