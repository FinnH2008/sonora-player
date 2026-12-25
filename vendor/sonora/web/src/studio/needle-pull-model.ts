/** So weit muss man ziehen, bis die Nadel aufsetzt. */
export const PULL_DROP_PX = 84;

/** Der Weg wird zäher, je weiter man zieht. */
export function pullDistance(fingerPx: number): number {
  if (!Number.isFinite(fingerPx) || fingerPx <= 0) return 0;
  return 130 * (1 - Math.exp(-fingerPx / 150));
}

/** Arm von der Ruhelage (−34°) bis in die Rille (0°). */
export function pullArmDeg(distance: number): number {
  return -34 * (1 - Math.min(1, Math.max(0, distance / PULL_DROP_PX)));
}
