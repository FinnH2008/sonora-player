/** Sechs Saiten wie auf einer Gitarre, eine für jeden Schritt der Einrichtung. */
export const STRING_COUNT = 6;

const MODES = 6;
const MAX_AMPLITUDE = 1.6;
const REST_LEVEL = 0.004;

export interface VibratingString {
  /** Stärke jeder Teilschwingung. */
  modes: number[];
  phase: number;
}

export interface StringBand {
  /** Höhe der obersten Saite in Pixeln. */
  top: number;
  /** Höhe der untersten Saite in Pixeln. */
  bottom: number;
}

export function createString(): VibratingString {
  return { modes: Array.from({ length: MODES }, () => 0), phase: 0 };
}

/**
 * Zupft die Saite bei `position` (0–1). Wie bei einer echten Saite bestimmt
 * die Stelle, welche Teilschwingungen anklingen.
 */
export function pluckString(
  string: VibratingString,
  position: number,
  strength: number,
): void {
  const x = Math.min(0.97, Math.max(0.03, position));
  string.modes = string.modes.map((value, index) => {
    const n = index + 1;
    const next = value + (strength * Math.sin(n * Math.PI * x)) / n;
    return Math.max(-MAX_AMPLITUDE, Math.min(MAX_AMPLITUDE, next));
  });
}

/** Lässt die Saite `seconds` weiterschwingen; hohe Töne verklingen zuerst. */
export function advanceString(
  string: VibratingString,
  seconds: number,
  frequency: number,
  damping: number,
): void {
  string.phase =
    (string.phase + seconds * frequency * Math.PI * 2) % (Math.PI * 2);
  string.modes = string.modes.map(
    (value, index) => value * Math.exp(-seconds * damping * (1 + index * 0.55)),
  );
}

/** Auslenkung an der Stelle `x` (0–1) in diesem Augenblick. */
export function stringOffset(string: VibratingString, x: number): number {
  return string.modes.reduce(
    (sum, value, index) =>
      sum +
      value *
        Math.sin((index + 1) * Math.PI * x) *
        Math.cos((index + 1) * string.phase),
    0,
  );
}

/** Breite des verwischten Bereichs, den das Auge bei schneller Schwingung sieht. */
export function stringBlur(string: VibratingString, x: number): number {
  return Math.sqrt(
    string.modes.reduce((sum, value, index) => {
      const part = value * Math.sin((index + 1) * Math.PI * x);
      return sum + part * part;
    }, 0),
  );
}

export function isStringAtRest(string: VibratingString): boolean {
  return string.modes.every((value) => Math.abs(value) < REST_LEVEL);
}

export function stringHeight(index: number, band: StringBand): number {
  return band.top + ((band.bottom - band.top) * index) / (STRING_COUNT - 1);
}

/** Saiten, die der Zeiger auf dem Weg von `fromY` nach `toY` überstreicht. */
export function stringsCrossed(
  fromY: number,
  toY: number,
  band: StringBand,
): number[] {
  const low = Math.min(fromY, toY);
  const high = Math.max(fromY, toY);
  return Array.from({ length: STRING_COUNT }, (_, index) => index).filter(
    (index) => {
      const y = stringHeight(index, band);
      return y > low && y <= high;
    },
  );
}
