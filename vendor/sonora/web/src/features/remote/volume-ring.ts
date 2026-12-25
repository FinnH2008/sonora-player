/** Rechenteil des Lautstärkerings: ein Bogen mit Lücke unten. */

/** Der Bogen beginnt unten links und endet unten rechts. */
export const RING_START_DEG = 135;
export const RING_SWEEP_DEG = 270;

export interface Point {
  x: number;
  y: number;
}

/** Punkt auf dem Ring für eine Lautstärke von 0 bis 100. */
export function ringPoint(
  volume: number,
  center: number,
  radius: number,
): Point {
  const angle =
    ((RING_START_DEG + (volume / 100) * RING_SWEEP_DEG) * Math.PI) / 180;
  return {
    x: center + Math.cos(angle) * radius,
    y: center + Math.sin(angle) * radius,
  };
}

/** SVG-Pfad des ganzen Bogens. */
export function ringPath(center: number, radius: number): string {
  const from = ringPoint(0, center, radius);
  const to = ringPoint(100, center, radius);
  const r = String(radius);
  return `M ${from.x.toFixed(2)} ${from.y.toFixed(2)} A ${r} ${r} 0 1 1 ${to.x.toFixed(2)} ${to.y.toFixed(2)}`;
}

/** Lautstärke aus der Fingerposition, relativ zur Mitte des Rings. */
export function volumeFromOffset(dx: number, dy: number): number {
  const degrees = (Math.atan2(dy, dx) * 180) / Math.PI;
  const along = (degrees - RING_START_DEG + 720) % 360;
  if (along <= RING_SWEEP_DEG) {
    return Math.round((along / RING_SWEEP_DEG) * 100);
  }
  // In der Lücke zählt das nähere Ende.
  return along < RING_SWEEP_DEG + (360 - RING_SWEEP_DEG) / 2 ? 100 : 0;
}

/**
 * Hält beim Ziehen an den Enden fest: Über die Lücke hinweg springt die
 * Lautstärke nie von leise auf laut.
 */
export function dragVolume(previous: number, next: number): number {
  if (Math.abs(next - previous) <= 50) return next;
  return previous > 50 ? 100 : 0;
}
