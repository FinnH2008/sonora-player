/**
 * Studio-Bewegungssystem.
 *
 * Eine gemeinsame Bewegungssprache für die ganze Oberfläche: Federn statt
 * fester Dauern, damit unterbrochene Bewegungen weich weiterlaufen, und
 * gemeinsame Layout-IDs, damit Elemente (z. B. das Cover) zwischen Ansichten
 * fliegen statt zu springen. Animiert werden nur Transform und Opacity.
 */

export interface SpringSpec {
  type: 'spring';
  stiffness: number;
  damping: number;
  mass: number;
}

function spring(stiffness: number, damping: number, mass = 1): SpringSpec {
  return { type: 'spring', stiffness, damping, mass };
}

export const SPRING = {
  /** Große Flächen: Ansichtswechsel, Player öffnen. */
  glide: spring(170, 26),
  /** Standard für Karten, Listen, Leisten. */
  soft: spring(260, 30),
  /** Kleine Bedienelemente: Pillen, Knöpfe, Indikatoren. */
  snappy: spring(480, 36),
  /** Bestätigungen mit leichtem Nachschwingen. */
  bouncy: spring(380, 19),
} as const;

export const EASE = {
  out: [0.2, 0.9, 0.25, 1] as const,
  inOut: [0.65, 0, 0.35, 1] as const,
};

export const LAYOUT_ID = {
  playerCover: 'st-player-cover',
  playerTab: 'st-player-tab',
  tabIndicator: 'st-tab-indicator',
  segmentIndicator: 'st-segment-indicator',
} as const;

/** Verzögerung für gestaffelte Listen, nach oben begrenzt, damit lange Listen nicht nachhinken. */
export function staggerDelay(index: number, step = 0.035, max = 0.32): number {
  if (!Number.isFinite(index) || index <= 0) return 0;
  return Math.min(max, index * step);
}

export type NavDirection = 'forward' | 'back' | 'lateral';

/**
 * Richtung eines Ansichtswechsels: Tiefer in eine Detailseite ist „forward“,
 * zurück zur Liste „back“, zwischen gleichrangigen Bereichen „lateral“.
 */
export function resolveNavDirection(
  previousDepth: number,
  nextDepth: number,
): NavDirection {
  if (nextDepth > previousDepth) return 'forward';
  if (nextDepth < previousDepth) return 'back';
  return 'lateral';
}

export interface ViewMotionTarget {
  opacity: number;
  x: number;
  y: number;
  scale: number;
}

/** Start- und Endzustände für Ansichtswechsel je Richtung. */
export function viewTransitionFrames(direction: NavDirection): {
  initial: ViewMotionTarget;
  exit: ViewMotionTarget;
} {
  switch (direction) {
    case 'forward':
      return {
        initial: { opacity: 0, x: 36, y: 0, scale: 1 },
        exit: { opacity: 0, x: -24, y: 0, scale: 0.98 },
      };
    case 'back':
      return {
        initial: { opacity: 0, x: -36, y: 0, scale: 1 },
        exit: { opacity: 0, x: 24, y: 0, scale: 0.98 },
      };
    case 'lateral':
      return {
        initial: { opacity: 0, x: 0, y: 14, scale: 0.985 },
        exit: { opacity: 0, x: 0, y: -8, scale: 0.99 },
      };
  }
}
