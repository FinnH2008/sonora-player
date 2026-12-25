import type { BuiltInAudioPresetId } from '@sonora/core';
import { resolveFilterWorld } from '../studio/filter-worlds.js';

export interface LocalizedAudioPresetMeta {
  name: string;
  shortLabel: string;
  description: string;
  subtitle: string;
  badge: string;
  category: 'atmosphere' | 'energy' | 'vintage';
  approximateLabel?: string | undefined;
}

const PRESET_META_DE: Record<
  BuiltInAudioPresetId,
  Omit<LocalizedAudioPresetMeta, 'name' | 'shortLabel' | 'description'>
> = {
  off: {
    subtitle: 'Bit-Perfect Studio-Signal',
    badge: 'Direkt',
    category: 'atmosphere',
  },
  'slowed-reverb': {
    subtitle: 'Verlangsamt & weiter Hall',
    badge: 'Tape',
    category: 'atmosphere',
  },
  nightcore: {
    subtitle: 'Schneller, höher & klarer',
    badge: 'Speed',
    category: 'energy',
  },
  lofi: {
    subtitle: 'Wärme, Vinyl & Sättigung',
    badge: 'Retro',
    category: 'vintage',
  },
  '8d-audio': {
    subtitle: '360°-Panorama-Rotation',
    badge: '3D',
    category: 'atmosphere',
  },
  'bass-boost': {
    subtitle: 'Tiefbass & Druck',
    badge: 'Bass',
    category: 'energy',
  },
  vaporwave: {
    subtitle: '80s-Tape & Schwebung',
    badge: 'Chill',
    category: 'vintage',
  },
  underwater: {
    subtitle: 'Dumpf-fließende Tiefe',
    badge: 'Welle',
    category: 'atmosphere',
  },
  'telephone-radio': {
    subtitle: 'Schmales Vintage-Band',
    badge: 'Voice',
    category: 'vintage',
  },
  'concert-hall': {
    subtitle: 'Große Raumakustik',
    badge: 'Hall',
    category: 'atmosphere',
  },
  'mono-karaoke': {
    subtitle: 'Mono oder Gesangs-Filter',
    badge: 'Fokus',
    category: 'energy',
    approximateLabel:
      'Wirkt am besten, wenn der Gesang in der Mitte abgemischt ist.',
  },
  'manual-speed-pitch': {
    subtitle: 'Eigene Geschwindigkeit',
    badge: 'Pro',
    category: 'energy',
  },
};

/** Namen und Beschreibung stammen aus den Filterwelten, damit jeder Filter überall gleich heißt. */
export function getLocalizedAudioPresetMeta(
  presetId: BuiltInAudioPresetId,
): LocalizedAudioPresetMeta {
  const world = resolveFilterWorld(presetId);
  return {
    ...PRESET_META_DE[presetId],
    name: world.name,
    shortLabel: world.shortName,
    description: world.description,
  };
}

const PARAMETER_LABELS_DE: Record<string, string> = {
  playbackRate: 'Tempo',
  wetMix: 'Hall',
  reverbDecaySec: 'Nachhallzeit',
  lowpassHz: 'Höhen bis',
  highShelfGainDb: 'Brillanz',
  highpassHz: 'Tiefen ab',
  bitDepth: 'Bittiefe',
  downsampleFactor: 'Körnung',
  wowDepthMs: 'Bandeiern',
  wowRateHz: 'Tempo des Bandeierns',
  drive: 'Verzerrung',
  crackleLevel: 'Knistern',
  stereoWidth: 'Stereobreite',
  rotationHz: 'Umlauf',
  panDepth: 'Räumlichkeit',
  lowShelfHz: 'Bass bis',
  lowShelfGainDb: 'Bass',
  thresholdDb: 'Kompressor ab',
  ratio: 'Kompression',
  chorusRateHz: 'Tempo der Schwebung',
  chorusDepthMs: 'Tiefe der Schwebung',
  chorusMix: 'Schwebung',
  lfoRateHz: 'Wellentempo',
  lfoDepthHz: 'Wellenhöhe',
  dampingHz: 'Helligkeit des Raums',
  preDelayMs: 'Abstand zur Wand',
  vocalReduction: 'Stimme absenken',
  bassAnchorHz: 'Bass schützen bis',
  pitchSemitones: 'Tonhöhe',
  lockPitchToSpeed: 'Tonhöhe folgt dem Tempo',
};

export function getLocalizedPresetParameterLabel(
  key: string,
  fallback: string,
): string {
  return PARAMETER_LABELS_DE[key] ?? fallback;
}

function formatDecimal(value: number, digits: number): string {
  return String(Number(value.toFixed(digits))).replace('.', ',');
}

export function formatPresetParameterValue(
  unit: string,
  value: number,
  key?: string,
): string {
  if (key === 'lockPitchToSpeed') return value >= 0.5 ? 'An' : 'Aus';
  if (key === 'rotationHz' && value > 0) {
    return `${formatDecimal(1 / value, 1)} s pro Runde`;
  }
  switch (unit) {
    case '%':
      return `${String(Math.round(value * 100))} %`;
    case 'Hz':
      if (value >= 1000) return `${formatDecimal(value / 1000, 1)} kHz`;
      return `${formatDecimal(value, value < 10 ? 2 : 0)} Hz`;
    case 'dB':
      return `${value > 0 ? '+' : ''}${formatDecimal(value, 1)} dB`;
    case 'st':
      return `${value > 0 ? '+' : ''}${formatDecimal(value, 2)} ${
        Math.abs(value) === 1 ? 'Halbton' : 'Halbtöne'
      }`;
    case 'x':
      return key === 'downsampleFactor'
        ? `${formatDecimal(value, 0)}×`
        : `${value.toFixed(2).replace('.', ',')}×`;
    case ':1':
      return `${formatDecimal(value, 1)} : 1`;
    case 'bit':
      return `${formatDecimal(value, 0)} Bit`;
    case '':
      return formatDecimal(value, 2);
    default:
      return `${formatDecimal(value, 1)} ${unit}`;
  }
}

export function translateScanStatus(status: string): string {
  switch (status.toLowerCase()) {
    case 'queued':
      return 'In Warteschlange';
    case 'running':
      return 'Läuft';
    case 'completed':
      return 'Abgeschlossen';
    case 'failed':
      return 'Fehlgeschlagen';
    case 'cancelled':
      return 'Abgebrochen';
    default:
      return status;
  }
}

export function translateInviteStatus(status: string): string {
  switch (status.toLowerCase()) {
    case 'pending':
      return 'Offen';
    case 'redeemed':
      return 'Eingelöst';
    case 'revoked':
      return 'Widerrufen';
    case 'expired':
      return 'Abgelaufen';
    default:
      return status;
  }
}

export function translateScrobbleStatus(status: string): string {
  switch (status.toLowerCase()) {
    case 'pending':
      return 'Ausstehend';
    case 'sent':
      return 'Übertragen';
    case 'failed':
      return 'Fehlgeschlagen';
    case 'skipped':
      return 'Übersprungen';
    default:
      return status;
  }
}

export function translateUserRole(role: string): string {
  switch (role.toLowerCase()) {
    case 'admin':
      return 'Administrator';
    case 'user':
      return 'Mitglied';
    default:
      return role;
  }
}

export function translateMusicalKeyDe(
  musicalKey: string | null | undefined,
  musicalScale: string | null | undefined,
): string | null {
  if (!musicalKey) return null;
  if (musicalScale === 'major') return `${musicalKey}-Dur`;
  if (musicalScale === 'minor') return `${musicalKey}-Moll`;
  return musicalKey;
}

export function localizeCatalogLabel(value: string): string {
  const trimmed = value.trim();
  const lower = trimmed.toLowerCase();
  if (lower === 'unknown artist') return 'Unbekannter Künstler';
  if (lower === 'unknown album') return 'Unbekanntes Album';
  if (lower === '[standalone recordings]' || lower === '[non-album tracks]') {
    return 'Titel ohne Album';
  }
  if (lower === 'unknown track') return 'Unbekannter Titel';
  return value;
}
