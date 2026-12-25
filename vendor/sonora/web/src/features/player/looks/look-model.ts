/** Rechnungen hinter den Player-Ansichten, ohne Oberfläche und testbar. */

export function clampRatio(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/** Winkel eines Punkts um die Mitte: 0° oben, im Uhrzeigersinn bis 360°. */
export function pointAngle(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number },
): number {
  const dx = clientX - (rect.left + rect.width / 2);
  const dy = clientY - (rect.top + rect.height / 2);
  return ((Math.atan2(dy, dx) * 180) / Math.PI + 450) % 360;
}

/** Kürzester Weg zwischen zwei Winkeln, −180 bis 180. */
export function angleDelta(from: number, to: number): number {
  return ((((to - from + 180) % 360) + 360) % 360) - 180;
}

/**
 * Winkel → Wert auf einem Ring mit Lücke. In der Lücke gilt das nähere Ende,
 * damit der Regler nie von laut auf leise springt.
 */
export function ringRatio(
  angle: number,
  startDeg: number,
  sweepDeg: number,
): number {
  const along = (((angle - startDeg) % 360) + 360) % 360;
  if (along <= sweepDeg) return along / sweepDeg;
  return along - sweepDeg < (360 - sweepDeg) / 2 ? 1 : 0;
}

/**
 * Hellt eine Farbe auf, bis sie als Leuchtlinie auf Dunkel trägt. Dunkle
 * Cover ergäben sonst ein unsichtbares Bild.
 */
export function glowColor(hex: string, minimum = 0.55): string {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!match) return hex;
  const channels = match.slice(1).map((part) => parseInt(part, 16) / 255);
  const [red = 0, green = 0, blue = 0] = channels;
  const light = 0.21 * red + 0.72 * green + 0.07 * blue;
  if (light >= minimum) return hex;
  // Erst die Farbe selbst verstärken, dann mit Weiß auffüllen.
  const boost = Math.min(
    minimum / Math.max(light, 0.01),
    1 / Math.max(red, green, blue, 0.01),
  );
  const mix = Math.max(0, (minimum - light * boost) / (1 - light * boost));
  return `#${channels
    .map((value) => {
      const next = value * boost + (1 - value * boost) * mix;
      return Math.round(next * 255)
        .toString(16)
        .padStart(2, '0');
    })
    .join('')}`;
}

/** Maße des Plattenspielers als Anteil der Bühne. */
export const DECK = {
  center: { x: 0.46, y: 0.53 },
  radius: 0.455,
  pivot: { x: 0.93, y: 0.1 },
  armLength: 0.56,
  outerGroove: 0.43,
  innerGroove: 0.2,
} as const;

/** Der Arm liegt neben der Platte. */
export const ARM_REST_DEG = -11;

/** Halbmesser der Rille, die an dieser Stelle des Titels läuft. */
export function grooveRadius(progress: number): number {
  return (
    DECK.outerGroove -
    clampRatio(progress) * (DECK.outerGroove - DECK.innerGroove)
  );
}

/** Drehung des Tonarms, bei der die Nadel genau in ihrer Rille sitzt. */
export function tonearmDeg(progress: number): number {
  const dx = DECK.pivot.x - DECK.center.x;
  const dy = DECK.center.y - DECK.pivot.y;
  const distance = Math.hypot(dx, dy);
  const radius = grooveRadius(progress);
  const cos =
    (distance ** 2 + DECK.armLength ** 2 - radius ** 2) /
    (2 * distance * DECK.armLength);
  return ((Math.atan2(dx, dy) - Math.acos(cos)) * 180) / Math.PI;
}

/** Eine ganze Umdrehung von Hand spult so viele Sekunden. */
export const SECONDS_PER_TURN = 8;

/**
 * Spektrum als Bergkette: Bässe in der Mitte, Höhen an beiden Rändern, zum
 * Rand hin auslaufend.
 */
export function ridgeProfile(
  bars: ArrayLike<number>,
  points: number,
): number[] {
  const last = Math.max(1, bars.length - 1);
  return Array.from({ length: points }, (_, index) => {
    const offset = Math.abs((index / (points - 1)) * 2 - 1);
    const at = offset * last * 0.92;
    const low = Math.floor(at);
    const a = Number(bars[low] ?? 0);
    const b = Number(bars[Math.min(last, low + 1)] ?? 0);
    const value = a + (b - a) * (at - low);
    return clampRatio(value) * Math.cos((offset * Math.PI) / 2) ** 0.7;
  });
}
