import type { ResolvedAudioGraphSpec } from '../player/effects-engine.js';
import type { FilterMotion } from './filter-worlds.js';

/** Die Klangwerte, aus denen das Bild einer Filterwelt entsteht. */
export type WorldSound = Pick<
  ResolvedAudioGraphSpec,
  | 'playbackRate'
  | 'reverbWetMix'
  | 'reverbDecaySec'
  | 'modDelayRateHz'
  | 'modDelayDepthMs'
  | 'modDelayMix'
  | 'filterLfoRateHz'
  | 'lowpassHz'
  | 'panRotationHz'
  | 'panDepth'
  | 'saturationDrive'
  | 'lowShelfGainDb'
  | 'vocalReduction'
>;

export interface WorldVisual {
  /** Sichtbare Stärke der Verwandlung, 0–1. */
  amount: number;
  /** Dauer eines Bewegungszyklus in Sekunden. */
  cycleSec: number;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function period(rateHz: number, min: number, max: number): number {
  return rateHz > 0 ? clamp(1 / rateHz, min, max) : max;
}

/**
 * Übersetzt die tatsächlich wirkenden Klangwerte in Stärke und Tempo des
 * Bildes: Kreist der Klang schneller, kreist auch das Licht schneller; mehr
 * Bass stößt das Cover weiter an. Die Oberfläche zeigt damit, was man hört.
 */
export function resolveWorldVisual(
  motion: FilterMotion,
  sound: WorldSound,
): WorldVisual {
  const rate = clamp(sound.playbackRate, 0.25, 4);
  switch (motion) {
    case 'sway':
      return {
        amount: clamp(sound.reverbWetMix, 0, 1),
        cycleSec: clamp(5.6 / rate, 4, 12),
      };
    case 'streak': {
      const amount = clamp((rate - 1) / 0.35, 0, 1);
      return { amount, cycleSec: 1.7 - amount * 0.9 };
    }
    case 'wobble':
      return {
        amount: clamp(sound.modDelayDepthMs / 6, 0, 1),
        cycleSec: period(sound.modDelayRateHz, 0.6, 5),
      };
    case 'orbit':
      return {
        amount: clamp(sound.panDepth, 0, 1),
        cycleSec: period(sound.panRotationHz, 1, 34),
      };
    case 'kick':
      return { amount: clamp(sound.lowShelfGainDb / 12, 0, 1), cycleSec: 1 };
    case 'chorus':
      return {
        amount: clamp(sound.modDelayMix / 0.7, 0, 1),
        cycleSec: period(sound.modDelayRateHz, 0.6, 5),
      };
    case 'breathe':
      return {
        amount: clamp(1 - (sound.lowpassHz - 200) / 1000, 0, 1),
        cycleSec: period(sound.filterLfoRateHz, 1.5, 14),
      };
    case 'narrow':
      return { amount: clamp(sound.saturationDrive, 0, 1), cycleSec: 1.6 };
    case 'stage':
      return {
        amount: clamp(sound.reverbWetMix / 0.85, 0, 1),
        cycleSec: clamp(2 + sound.reverbDecaySec * 0.7, 3, 9),
      };
    case 'lyrics':
      return { amount: clamp(sound.vocalReduction, 0, 1), cycleSec: 6 };
    case 'tempo':
      return { amount: clamp(rate / 2, 0, 1), cycleSec: 2.4 / rate };
    case 'still':
      return { amount: 0, cycleSec: 1 };
  }
}

/**
 * Zeilen für die Karaoke-Bühne: die aktuelle und die nächsten beiden.
 * Vor dem Einsatz stehen die ersten Zeilen bereit.
 */
export function pickKaraokeLines(
  lines: readonly { text: string }[],
  activeIndex: number,
): { key: number; text: string; isActive: boolean }[] {
  const start = Math.max(0, activeIndex);
  return lines.slice(start, start + 3).map((line, offset) => ({
    key: start + offset,
    text: line.text.trim() || '…',
    isActive: start + offset === activeIndex,
  }));
}
