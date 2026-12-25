import {
  type ArtworkTintPreset,
  resolveArtworkTintFromString,
} from '../../design-system/theme.js';

export interface ExtractedCoverPalette {
  tintPreset: ArtworkTintPreset;
  mesh1Hex: string;
  mesh2Hex: string;
  mesh3Hex: string;
  accentHex: string;
  fromCanvas: boolean;
}

const PRESET_DEFAULT_PALETTES: Record<
  ArtworkTintPreset,
  Omit<ExtractedCoverPalette, 'fromCanvas'>
> = {
  amber: {
    tintPreset: 'amber',
    mesh1Hex: '#f59e0b',
    mesh2Hex: '#e11d48',
    mesh3Hex: '#7c2d12',
    accentHex: '#f59e0b',
  },
  cobalt: {
    tintPreset: 'cobalt',
    mesh1Hex: '#2563eb',
    mesh2Hex: '#7c3aed',
    mesh3Hex: '#0f172a',
    accentHex: '#3b82f6',
  },
  emerald: {
    tintPreset: 'emerald',
    mesh1Hex: '#10b981',
    mesh2Hex: '#0284c7',
    mesh3Hex: '#064e3b',
    accentHex: '#10b981',
  },
  rose: {
    tintPreset: 'rose',
    mesh1Hex: '#fa243c',
    mesh2Hex: '#9333ea',
    mesh3Hex: '#4c0519',
    accentHex: '#fa243c',
  },
  slate: {
    tintPreset: 'slate',
    mesh1Hex: '#6366f1',
    mesh2Hex: '#3b82f6',
    mesh3Hex: '#1e1b4b',
    accentHex: '#6366f1',
  },
};

export function getFallbackCoverPalette(seed: string): ExtractedCoverPalette {
  const preset = resolveArtworkTintFromString(seed);
  return {
    ...PRESET_DEFAULT_PALETTES[preset],
    fromCanvas: false,
  };
}

export function rgbToHsl(
  rRaw: number,
  gRaw: number,
  bRaw: number,
): { h: number; s: number; l: number } {
  const r = Math.min(255, Math.max(0, rRaw)) / 255;
  const g = Math.min(255, Math.max(0, gRaw)) / 255;
  const b = Math.min(255, Math.max(0, bRaw)) / 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;

  if (max === min) {
    return { h: 0, s: 0, l };
  }

  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);

  let h: number;
  if (max === r) {
    h = (g - b) / d + (g < b ? 6 : 0);
  } else if (max === g) {
    h = (b - r) / d + 2;
  } else {
    h = (r - g) / d + 4;
  }
  return { h: (h / 6) * 360, s, l };
}

export function mapHueToArtworkTint(h: number, s: number): ArtworkTintPreset {
  if (s < 0.14) {
    return 'slate';
  }
  const hue = ((h % 360) + 360) % 360;
  if (hue >= 18 && hue < 58) {
    return 'amber';
  }
  if (hue >= 58 && hue < 175) {
    return 'emerald';
  }
  if (hue >= 175 && hue < 260) {
    return 'cobalt';
  }
  return 'rose';
}

function rgbToHex(r: number, g: number, b: number): string {
  const clampByte = (v: number) =>
    Math.min(255, Math.max(0, Math.round(v)))
      .toString(16)
      .padStart(2, '0');
  return `#${clampByte(r)}${clampByte(g)}${clampByte(b)}`;
}

function clampRgbByte(v: number): number {
  return Math.min(255, Math.max(0, Math.round(v)));
}

/**
 * Computes dominant vibrant primary & secondary colors from sampled RGBA pixels (e.g. 16x16 cover grid).
 * Falls back cleanly to a deterministic string hash tint on transparent or monochrome frames.
 */
export function extractDominantPaletteFromPixels(
  rgba: Uint8ClampedArray | readonly number[],
  fallbackSeed: string,
): ExtractedCoverPalette {
  const bucketCount = 12;
  const buckets = Array.from({ length: bucketCount }, () => ({
    weightSum: 0,
    rSum: 0,
    gSum: 0,
    bSum: 0,
  }));

  let neutralWeightSum = 0;
  let neutralR = 0;
  let neutralG = 0;
  let neutralB = 0;

  for (let i = 0; i + 3 < rgba.length; i += 4) {
    const r = rgba[i] ?? 0;
    const g = rgba[i + 1] ?? 0;
    const b = rgba[i + 2] ?? 0;
    const a = rgba[i + 3] ?? 0;
    if (a < 128) continue;

    const { h, s, l } = rgbToHsl(r, g, b);
    if (l < 0.08 || l > 0.92) {
      neutralWeightSum += 0.25;
      neutralR += r * 0.25;
      neutralG += g * 0.25;
      neutralB += b * 0.25;
      continue;
    }

    if (s < 0.14) {
      neutralWeightSum += 1;
      neutralR += r;
      neutralG += g;
      neutralB += b;
      continue;
    }

    // Favor mid-lightness, saturated pixels without letting washed-out whites win.
    const lightnessBalance = Math.max(0.15, 1 - Math.abs(l - 0.52) * 1.45);
    const weight = (0.35 + s * 1.65) * lightnessBalance;
    const bucketIdx = Math.floor((((h % 360) + 360) % 360) / 30) % bucketCount;
    const bucket = buckets[bucketIdx];
    if (bucket) {
      bucket.weightSum += weight;
      bucket.rSum += r * weight;
      bucket.gSum += g * weight;
      bucket.bSum += b * weight;
    }
  }

  let primaryIdx = -1;
  let primaryWeight = 0;
  for (let i = 0; i < buckets.length; i += 1) {
    const b = buckets[i];
    if (b && b.weightSum > primaryWeight) {
      primaryWeight = b.weightSum;
      primaryIdx = i;
    }
  }

  if (primaryIdx === -1 || primaryWeight <= 0) {
    if (neutralWeightSum > 0) {
      const avgR = clampRgbByte(neutralR / neutralWeightSum);
      const avgG = clampRgbByte(neutralG / neutralWeightSum);
      const avgB = clampRgbByte(neutralB / neutralWeightSum);
      return {
        tintPreset: 'slate',
        mesh1Hex: rgbToHex(avgR, avgG, avgB),
        mesh2Hex: '#6366f1',
        mesh3Hex: rgbToHex(avgR * 0.35, avgG * 0.35, avgB * 0.45),
        accentHex: rgbToHex(avgR, avgG, avgB),
        fromCanvas: true,
      };
    }
    return getFallbackCoverPalette(fallbackSeed);
  }

  const primaryBucket = buckets[primaryIdx];
  if (!primaryBucket || primaryBucket.weightSum <= 0) {
    return getFallbackCoverPalette(fallbackSeed);
  }

  const pR = clampRgbByte(primaryBucket.rSum / primaryBucket.weightSum);
  const pG = clampRgbByte(primaryBucket.gSum / primaryBucket.weightSum);
  const pB = clampRgbByte(primaryBucket.bSum / primaryBucket.weightSum);
  const pHsl = rgbToHsl(pR, pG, pB);
  const tintPreset = mapHueToArtworkTint(pHsl.h, pHsl.s);

  // Choose secondary bucket separated by at least 60° (2 buckets) on the hue wheel.
  let secondaryIdx = -1;
  let secondaryWeight = 0;
  for (let i = 0; i < buckets.length; i += 1) {
    const diff = Math.abs(i - primaryIdx);
    const circularDiff = Math.min(diff, bucketCount - diff);
    if (circularDiff < 2) continue;
    const b = buckets[i];
    if (b && b.weightSum > secondaryWeight) {
      secondaryWeight = b.weightSum;
      secondaryIdx = i;
    }
  }

  let sR = pB;
  let sG = pR;
  let sB = pG;
  if (secondaryIdx !== -1 && secondaryWeight > primaryWeight * 0.12) {
    const secBucket = buckets[secondaryIdx];
    if (secBucket && secBucket.weightSum > 0) {
      sR = clampRgbByte(secBucket.rSum / secBucket.weightSum);
      sG = clampRgbByte(secBucket.gSum / secBucket.weightSum);
      sB = clampRgbByte(secBucket.bSum / secBucket.weightSum);
    }
  } else {
    // Einfarbiges Cover: eine hellere Abstufung statt einer fremden Farbe.
    const lighten = (v: number) => v + (255 - v) * 0.22;
    const fallbackSecond = rgbToHex(lighten(pR), lighten(pG), lighten(pB));
    const mesh1Hex = rgbToHex(pR, pG, pB);
    return {
      tintPreset,
      mesh1Hex,
      mesh2Hex: fallbackSecond,
      mesh3Hex: rgbToHex(pR * 0.32, pG * 0.32, pB * 0.38),
      accentHex: mesh1Hex,
      fromCanvas: true,
    };
  }

  const mesh1Hex = rgbToHex(pR, pG, pB);
  const mesh2Hex = rgbToHex(sR, sG, sB);
  const mesh3Hex = rgbToHex(
    clampRgbByte((pR + sR) * 0.18),
    clampRgbByte((pG + sG) * 0.18),
    clampRgbByte((pB + sB) * 0.24),
  );

  return {
    tintPreset,
    mesh1Hex,
    mesh2Hex,
    mesh3Hex,
    accentHex: mesh1Hex,
    fromCanvas: true,
  };
}

export class BoundedCoverPaletteCache {
  private readonly maxEntries: number;
  private readonly store = new Map<string, ExtractedCoverPalette>();

  constructor(maxEntries = 48) {
    this.maxEntries = Math.max(1, maxEntries);
  }

  get(key: string): ExtractedCoverPalette | undefined {
    const found = this.store.get(key);
    if (!found) return undefined;
    // Refresh recency
    this.store.delete(key);
    this.store.set(key, found);
    return found;
  }

  set(key: string, value: ExtractedCoverPalette): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(key, value);
  }

  get size(): number {
    return this.store.size;
  }

  clear(): void {
    this.store.clear();
  }
}

export const coverPaletteCache = new BoundedCoverPaletteCache(48);

/**
 * Loads an album cover image into a 16x16 offscreen canvas to extract dominant colors.
 * Always resolves cleanly (falling back deterministically on error, CORS taint, or SSR).
 */
export async function extractPaletteFromImageUrl(
  src: string | null | undefined,
  fallbackSeed: string,
  signal?: AbortSignal,
): Promise<ExtractedCoverPalette> {
  if (!src) {
    return getFallbackCoverPalette(fallbackSeed);
  }

  const cached = coverPaletteCache.get(src);
  if (cached) {
    return cached;
  }

  if (
    typeof document === 'undefined' ||
    typeof Image === 'undefined' ||
    signal?.aborted
  ) {
    return getFallbackCoverPalette(fallbackSeed);
  }

  return new Promise<ExtractedCoverPalette>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    let settled = false;

    const finish = (palette: ExtractedCoverPalette, cacheable = false) => {
      if (settled) return;
      settled = true;
      if (cacheable) {
        coverPaletteCache.set(src, palette);
      }
      signal?.removeEventListener('abort', onAbort);
      resolve(palette);
    };

    const onAbort = () => {
      img.src = '';
      finish(getFallbackCoverPalette(fallbackSeed), false);
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    img.onload = () => {
      try {
        const size = 16;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          finish(getFallbackCoverPalette(fallbackSeed), false);
          return;
        }
        ctx.drawImage(img, 0, 0, size, size);
        const imageData = ctx.getImageData(0, 0, size, size);
        const palette = extractDominantPaletteFromPixels(
          imageData.data,
          fallbackSeed,
        );
        finish(palette, true);
      } catch {
        // SecurityError on tainted cross-origin images falls back deterministically.
        finish(getFallbackCoverPalette(fallbackSeed), false);
      }
    };

    img.onerror = () => {
      finish(getFallbackCoverPalette(fallbackSeed), false);
    };

    img.src = src;
  });
}
