import type { UpnpRendererProfile } from '@sonora/core';

export interface SpeakerStyle {
  profile: UpnpRendererProfile;
  /** Neutraler Stilname, in der Oberfläche stehen keine Herstellernamen. */
  name: string;
  /** Farbe von Ring, Anzeige und Klangwellen. */
  light: string;
  /** Wand und Boden des Raums, in dem das Gerät steht. */
  wall: string;
  floor: string;
}

export const SPEAKER_STYLES: Record<UpnpRendererProfile, SpeakerStyle> = {
  'devialet-phantom': {
    profile: 'devialet-phantom',
    name: 'Kugel',
    light: '#e5bf78',
    wall: '#2b2219',
    floor: '#4a3823',
  },
  'teufel-radio': {
    profile: 'teufel-radio',
    name: 'Tischradio',
    light: '#ff5a45',
    wall: '#34190f',
    floor: '#6b3017',
  },
  'yamaha-avr': {
    profile: 'yamaha-avr',
    name: 'Receiver',
    light: '#ffb020',
    wall: '#1d232b',
    floor: '#3a424e',
  },
  'wiim-streamer': {
    profile: 'wiim-streamer',
    name: 'Streamer',
    light: '#3fdcf2',
    wall: '#0d2730',
    floor: '#174b59',
  },
  'denon-heos': {
    profile: 'denon-heos',
    name: 'Graphit',
    light: '#7fb4ff',
    wall: '#17191f',
    floor: '#2c3140',
  },
  'sonos-speaker': {
    profile: 'sonos-speaker',
    name: 'Stein',
    light: '#f1eee4',
    wall: '#35342f',
    floor: '#5d5a51',
  },
  'generic-hifi': {
    profile: 'generic-hifi',
    name: 'Standard',
    light: '#ff7a52',
    wall: '#26171a',
    floor: '#50282a',
  },
};

export const SPEAKER_STYLE_LIST: readonly SpeakerStyle[] =
  Object.values(SPEAKER_STYLES);

const STORAGE_KEY = 'sonora_speaker_styles';

type StyleChoices = Record<string, UpnpRendererProfile>;

/** Selbst gewähltes Aussehen je Gerät. */
export function readStyleChoices(): StyleChoices {
  try {
    const raw: unknown = JSON.parse(
      window.localStorage.getItem(STORAGE_KEY) ?? '{}',
    );
    if (typeof raw !== 'object' || raw === null) return {};
    const choices: StyleChoices = {};
    for (const [id, profile] of Object.entries(raw)) {
      const style = SPEAKER_STYLE_LIST.find((item) => item.profile === profile);
      if (style) choices[id] = style.profile;
    }
    return choices;
  } catch {
    return {};
  }
}

export function writeStyleChoices(choices: StyleChoices): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(choices));
  } catch {
    // Ohne Speicher gilt das Aussehen bis zum Neuladen.
  }
}

export type AdaptiveDeviceTheme =
  'sonora' | 'kugel' | 'receiver' | 'tischradio';

/** Aussehen der ganzen App passend zum Gerät (Einstellung „Geräte-Design“). */
export function resolveAdaptiveDeviceTheme(
  profile: UpnpRendererProfile | null | undefined,
  enabled: boolean,
  manualPreference: 'auto' | AdaptiveDeviceTheme = 'auto',
): AdaptiveDeviceTheme {
  if (manualPreference !== 'auto') return manualPreference;
  if (!enabled || !profile) return 'sonora';
  if (profile === 'devialet-phantom') return 'kugel';
  if (profile === 'yamaha-avr') return 'receiver';
  if (profile === 'teufel-radio') return 'tischradio';
  return 'sonora';
}
