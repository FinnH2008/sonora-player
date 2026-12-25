/** Rechenteil der Lichtwand, ohne Canvas, damit er prüfbar bleibt. */

/** Ruhezone um den Code, von allen Scannern verlangt. */
export const QUIET_ZONE = 4;
/** Größe der Wand, solange noch kein Code feststeht. */
export const DEFAULT_GRID = 37;
export const MORPH_MS = 1150;
const MORPH_CELL_SHARE = 0.42;

export type Rgb = readonly [number, number, number];

/** Code samt Ruhezone als Raster: `true` heißt dunkles Feld. */
export function codeGrid(matrix: readonly (readonly boolean[])[]): {
  size: number;
  dark: Uint8Array;
} {
  const size = matrix.length + QUIET_ZONE * 2;
  const dark = new Uint8Array(size * size);
  matrix.forEach((row, y) => {
    row.forEach((cell, x) => {
      if (cell) dark[(y + QUIET_ZONE) * size + x + QUIET_ZONE] = 1;
    });
  });
  return { size, dark };
}

/** Fester Zufallswert 0–1 je Lichtpunkt. */
export function cellNoise(index: number): number {
  const value = Math.sin(index * 127.1 + 311.7) * 43758.5453;
  return value - Math.floor(value);
}

/**
 * Fortschritt eines Lichtpunkts beim Umbau, 0–1. Der Umbau läuft von der
 * Mitte nach außen; am Ende (`progress` 1) sind alle Punkte fertig.
 */
export function cellProgress(
  progress: number,
  distance: number,
  noise: number,
): number {
  const delay =
    (1 - MORPH_CELL_SHARE) * (0.78 * Math.min(1, distance) + 0.22 * noise);
  const t = Math.min(1, Math.max(0, (progress - delay) / MORPH_CELL_SHARE));
  return t * t * (3 - 2 * t);
}

/** Byte aus den Zellfeldern als Anteil 0–1. */
export function cellShare(value: number | undefined): number {
  return (value ?? 0) / 255;
}

/** Farbverlauf für die Wand, wenn es kein Cover gibt. */
export function gradientGrid(size: number, from: Rgb, to: Rgb): Uint8Array {
  const out = new Uint8Array(size * size * 3);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const t = (x + y) / (2 * (size - 1));
      const at = (y * size + x) * 3;
      for (let c = 0; c < 3; c += 1) {
        const a = from[c] ?? 0;
        const b = to[c] ?? 0;
        out[at + c] = Math.round(a + (b - a) * t);
      }
    }
  }
  return out;
}

/**
 * Hellt ein dunkles Bild so weit auf, dass seine hellsten Stellen leuchten,
 * und kräftigt die Farben. Lichtpunkte auf Schwarz wirken sonst stumpf.
 */
export function lightUp(rgb: Uint8Array): Uint8Array {
  const peaks: number[] = [];
  for (let i = 0; i < rgb.length; i += 3) {
    peaks.push(Math.max(rgb[i] ?? 0, rgb[i + 1] ?? 0, rgb[i + 2] ?? 0));
  }
  peaks.sort((a, b) => a - b);
  const bright = peaks[Math.floor(peaks.length * 0.94)] ?? 255;
  const gain = Math.min(3.2, Math.max(1, 240 / Math.max(1, bright)));
  const out = new Uint8Array(rgb.length);
  for (let i = 0; i < rgb.length; i += 3) {
    const r = rgb[i] ?? 0;
    const g = rgb[i + 1] ?? 0;
    const b = rgb[i + 2] ?? 0;
    const grey = (r + g + b) / 3;
    [r, g, b].forEach((value, c) => {
      const vivid = grey + (value - grey) * 1.35;
      out[i + c] = Math.max(0, Math.min(255, Math.round(vivid * gain)));
    });
  }
  return out;
}

export function hexToRgb(hex: string): Rgb {
  const value = Number.parseInt(hex.replace('#', ''), 16);
  if (!Number.isFinite(value)) return [255, 106, 77];
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

/** Bildpunkte je Code-Feld im fertigen Cover-Code. */
export const ART_SCALE = 14;
const DOT_RADIUS = 0.3;
/** So weit reicht der weiche Lichthof um jeden Punkt. */
const HALO_RADIUS = 0.72;
/** Helligkeiten (0–255), bei denen Kameras hell und dunkel sicher trennen. */
const DARK_INK = 34;
const LIGHT_INK = 236;
const DARK_AROUND = 128;
const LIGHT_AROUND = 118;

/** Abstand zu einem abgerundeten Quadrat um den Ursprung, innen negativ. */
function boxDistance(
  dx: number,
  dy: number,
  half: number,
  radius: number,
): number {
  const x = Math.abs(dx) - half + radius;
  const y = Math.abs(dy) - half + radius;
  return (
    Math.hypot(Math.max(x, 0), Math.max(y, 0)) +
    Math.min(Math.max(x, y), 0) -
    radius
  );
}

/** 1 innerhalb der Form, 0 außerhalb, dazwischen ein weicher Rand. */
function coverage(distance: number): number {
  return Math.min(1, Math.max(0, 0.5 - distance * ART_SCALE));
}

/** Wie dunkel ein Sucher an dieser Stelle ist, gemessen von seiner Mitte. */
function finderInk(dx: number, dy: number): number {
  const ring =
    coverage(boxDistance(dx, dy, 3.5, 1.3)) -
    coverage(boxDistance(dx, dy, 2.5, 0.9));
  return Math.max(ring, coverage(boxDistance(dx, dy, 1.5, 0.7)));
}

function alignmentInk(dx: number, dy: number): number {
  const ring =
    coverage(boxDistance(dx, dy, 2.5, 0.9)) -
    coverage(boxDistance(dx, dy, 1.5, 0.4));
  return Math.max(ring, coverage(boxDistance(dx, dy, 0.5, 0.25)));
}

/**
 * Verwebt Cover und Code: Das Bild füllt die ganze Fläche. Jedes Feld trägt in
 * seiner Mitte einen Punkt in der Farbe des Bildes, dunkel oder hell genug für
 * die Kamera. Sucher und Ruhezone bleiben kräftig, daran findet sie den Code.
 *
 * `cover` und Ergebnis sind RGBA mit `size * ART_SCALE` Punkten Kantenlänge.
 */
export function weaveCode(
  cover: Uint8ClampedArray,
  grid: { size: number; dark: Uint8Array },
): Uint8ClampedArray<ArrayBuffer> {
  const { size, dark } = grid;
  const side = size * ART_SCALE;
  const out = new Uint8ClampedArray(side * side * 4);
  const first = QUIET_ZONE;
  const last = size - QUIET_ZONE;
  const near = first + 3.5;
  const far = last - 3.5;
  const hasAlignment = last - first > 21;
  const alignment = last - 6.5;

  for (let py = 0; py < side; py += 1) {
    const y = (py + 0.5) / ART_SCALE;
    const row = Math.floor(y);
    for (let px = 0; px < side; px += 1) {
      const x = (px + 0.5) / ART_SCALE;
      const column = Math.floor(x);
      const at = (py * side + px) * 4;
      const r = cover[at] ?? 0;
      const g = cover[at + 1] ?? 0;
      const b = cover[at + 2] ?? 0;
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;

      let target: number;
      const isQuiet = x < first || y < first || x >= last || y >= last;
      const finderX = x < first + 8 ? near : x >= last - 8 ? far : null;
      const finderY = y < first + 8 ? near : y >= last - 8 ? far : null;
      if (isQuiet) {
        target = LIGHT_INK;
      } else if (
        finderX !== null &&
        finderY !== null &&
        !(finderX === far && finderY === far)
      ) {
        const ink = finderInk(x - finderX, y - finderY);
        target = LIGHT_INK + (DARK_INK - LIGHT_INK) * ink;
      } else if (
        hasAlignment &&
        Math.abs(x - alignment) < 2.5 &&
        Math.abs(y - alignment) < 2.5
      ) {
        const dx = x - alignment;
        const dy = y - alignment;
        const ink = LIGHT_INK + (DARK_INK - LIGHT_INK) * alignmentInk(dx, dy);
        const inside = coverage(boxDistance(dx, dy, 2.5, 0.9));
        target = luma + (ink - luma) * inside;
      } else {
        const isDark = dark[row * size + column] === 1;
        const distance = Math.hypot(x - column - 0.5, y - row - 0.5);
        const halo = Math.min(
          1,
          Math.max(0, (HALO_RADIUS - distance) / (HALO_RADIUS - DOT_RADIUS)),
        );
        const limit = isDark
          ? Math.min(luma, DARK_AROUND)
          : Math.max(luma, LIGHT_AROUND);
        const around = luma + (limit - luma) * halo;
        const dot = isDark
          ? Math.min(luma, DARK_INK)
          : Math.max(luma, LIGHT_INK);
        target = around + (dot - around) * coverage(distance - DOT_RADIUS);
      }

      // Abdunkeln behält den Farbton, Aufhellen mischt Weiß dazu.
      if (target <= luma) {
        const share = luma > 0 ? target / luma : 0;
        out[at] = r * share;
        out[at + 1] = g * share;
        out[at + 2] = b * share;
      } else {
        const share = (target - luma) / (255 - luma);
        out[at] = r + (255 - r) * share;
        out[at + 1] = g + (255 - g) * share;
        out[at + 2] = b + (255 - b) * share;
      }
      out[at + 3] = 255;
    }
  }
  return out;
}
