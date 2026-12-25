import type { BuiltInAudioPresetId } from '@sonora/core';

/**
 * Filterwelten: Jeder Klangfilter bekommt eine eigene visuelle Sprache, die
 * übersetzt, was er mit dem Klang tut. Die Oberfläche (Aura, Cover, Leiste)
 * liest diese Beschreibung und verwandelt sich entsprechend.
 */
export type FilterMotion =
  | 'still'
  | 'sway'
  | 'streak'
  | 'wobble'
  | 'orbit'
  | 'kick'
  | 'chorus'
  | 'breathe'
  | 'narrow'
  | 'stage'
  | 'lyrics'
  | 'tempo';

export interface FilterWorld {
  presetId: BuiltInAudioPresetId;
  /** Deutscher Anzeigename. */
  name: string;
  /** Kurzname für Kacheln und Signalweg. */
  shortName: string;
  /** Zwei, drei Worte zum Charakter. */
  tagline: string;
  description: string;
  /** Akzentfarbe der Welt (Text, Regler, Ringe). */
  tint: string;
  /** Aura-Farben, die mit der Cover-Palette gemischt werden. */
  auraA: string;
  auraB: string;
  motion: FilterMotion;
  /** Der prägende Regler, der im Klang-Labor direkt unter dem Namen steht. */
  heroParameter: string | null;
  /** Wie stark die Oberfläche auf das Audiosignal reagiert (0–1.5). */
  pulseGain: number;
}

export const FILTER_WORLDS: readonly FilterWorld[] = [
  {
    presetId: 'off',
    name: 'Original',
    shortName: 'Original',
    tagline: 'Ohne Filter',
    description:
      'Kein Filter. Du hörst die Musik so, wie sie aufgenommen wurde.',
    tint: '#F4F4F2',
    auraA: '#1A2436',
    auraB: '#6B4A2A',
    motion: 'still',
    heroParameter: null,
    pulseGain: 0.35,
  },
  {
    presetId: 'slowed-reverb',
    name: 'Slowed + Reverb',
    shortName: 'Slowed',
    tagline: 'Langsam und hallig',
    description:
      'Langsamer, tiefer, mit weitem Hall. Das Cover zieht Nachbilder wie ein Echo.',
    tint: '#C7B8FF',
    auraA: '#1E1838',
    auraB: '#5A3A8C',
    motion: 'sway',
    heroParameter: 'wetMix',
    pulseGain: 0.5,
  },
  {
    presetId: 'nightcore',
    name: 'Nightcore',
    shortName: 'Nightcore',
    tagline: 'Schnell und hell',
    description: 'Schneller und höher. Lichtstreifen jagen über das Cover.',
    tint: '#7FE8FF',
    auraA: '#0E2438',
    auraB: '#C23D9E',
    motion: 'streak',
    heroParameter: 'playbackRate',
    pulseGain: 1.1,
  },
  {
    presetId: 'lofi',
    name: 'Lo-Fi-Kassette',
    shortName: 'Lo-Fi',
    tagline: 'Warm, mit Rauschen',
    description:
      'Bandeiern, Knistern, weiche Höhen. Das Cover rauscht und leiert mit.',
    tint: '#F2C27A',
    auraA: '#2A1E12',
    auraB: '#6B4A22',
    motion: 'wobble',
    heroParameter: 'wowDepthMs',
    pulseGain: 0.6,
  },
  {
    presetId: '8d-audio',
    name: '8D-Raum',
    shortName: '8D',
    tagline: 'Kreisend',
    description:
      'Der Klang kreist um deinen Kopf, das Licht kreist im selben Tempo mit.',
    tint: '#B8CCFF',
    auraA: '#101A36',
    auraB: '#2A4A9C',
    motion: 'orbit',
    heroParameter: 'rotationHz',
    pulseGain: 0.7,
  },
  {
    presetId: 'bass-boost',
    name: 'Bass-Boost',
    shortName: 'Bass',
    tagline: 'Mehr Druck',
    description:
      'Mehr Fundament, kontrolliert durch einen Kompressor. Jeder Schlag stößt das Cover an.',
    tint: '#FF8A62',
    auraA: '#2A1210',
    auraB: '#8C2A1A',
    motion: 'kick',
    heroParameter: 'lowShelfGainDb',
    pulseGain: 1.5,
  },
  {
    presetId: 'vaporwave',
    name: 'Vaporwave',
    shortName: 'Vaporwave',
    tagline: 'Schwebend',
    description:
      'Verlangsamt und schwebend. Der Chorus spaltet das Cover in Farbschichten.',
    tint: '#FF9BE9',
    auraA: '#2A1438',
    auraB: '#1A6A8C',
    motion: 'chorus',
    heroParameter: 'chorusMix',
    pulseGain: 0.6,
  },
  {
    presetId: 'underwater',
    name: 'Unterwasser',
    shortName: 'Wasser',
    tagline: 'Gedämpft',
    description:
      'Alles klingt wie unter der Oberfläche. Licht bricht sich, Blasen steigen auf.',
    tint: '#8FF0FF',
    auraA: '#06242E',
    auraB: '#0E5A6A',
    motion: 'breathe',
    heroParameter: 'lowpassHz',
    pulseGain: 0.45,
  },
  {
    presetId: 'telephone-radio',
    name: 'Telefon & Radio',
    shortName: 'Radio',
    tagline: 'Schmalband',
    description:
      'Nur die Mitten bleiben. Das Bild wird klein, körnig und bernsteinfarben.',
    tint: '#FFB84D',
    auraA: '#1E1608',
    auraB: '#4A3208',
    motion: 'narrow',
    heroParameter: 'drive',
    pulseGain: 0.8,
  },
  {
    presetId: 'concert-hall',
    name: 'Konzerthalle',
    shortName: 'Halle',
    tagline: 'Weit und tief',
    description:
      'Großer Raum mit langem Nachhall. Das Cover rückt auf die Bühne, Licht fällt von oben.',
    tint: '#FFE6B8',
    auraA: '#1A160E',
    auraB: '#5A4A2A',
    motion: 'stage',
    heroParameter: 'reverbDecaySec',
    pulseGain: 0.5,
  },
  {
    presetId: 'mono-karaoke',
    name: 'Karaoke',
    shortName: 'Karaoke',
    tagline: 'Stimme leiser',
    description: 'Die Stimme tritt zurück, der Songtext tritt nach vorn.',
    tint: '#F4F4F2',
    auraA: '#14141E',
    auraB: '#3A2A5A',
    motion: 'lyrics',
    heroParameter: 'vocalReduction',
    pulseGain: 0.6,
  },
  {
    presetId: 'manual-speed-pitch',
    name: 'Tempo & Tonhöhe',
    shortName: 'Tempo',
    tagline: 'Frei einstellbar',
    description:
      'Geschwindigkeit und Tonhöhe frei einstellen. Der Ring zeigt das Tempo.',
    tint: '#FF8A62',
    auraA: '#1A1A22',
    auraB: '#4A2A1A',
    motion: 'tempo',
    heroParameter: 'playbackRate',
    pulseGain: 0.7,
  },
];

const WORLD_BY_ID = new Map<BuiltInAudioPresetId, FilterWorld>(
  FILTER_WORLDS.map((world) => [world.presetId, world]),
);

const DIRECT_WORLD: FilterWorld = FILTER_WORLDS[0] ?? {
  presetId: 'off',
  name: 'Original',
  shortName: 'Original',
  tagline: 'Ohne Filter',
  description: '',
  tint: '#F4F4F2',
  auraA: '#1A2436',
  auraB: '#6B4A2A',
  motion: 'still',
  heroParameter: null,
  pulseGain: 0.35,
};

/** Die aktive Welt; ein überbrückter Filter zeigt die Direkt-Welt. */
export function resolveFilterWorld(
  presetId: BuiltInAudioPresetId,
  isBypassed = false,
): FilterWorld {
  if (isBypassed) return DIRECT_WORLD;
  return WORLD_BY_ID.get(presetId) ?? DIRECT_WORLD;
}

function parseHex(hex: string): [number, number, number] | null {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const body = match?.[1];
  if (!body) return null;
  return [
    Number.parseInt(body.slice(0, 2), 16),
    Number.parseInt(body.slice(2, 4), 16),
    Number.parseInt(body.slice(4, 6), 16),
  ];
}

/** Lineare Mischung zweier Hex-Farben; t = 0 ergibt a, t = 1 ergibt b. */
export function mixHex(a: string, b: string, t: number): string {
  const ca = parseHex(a);
  const cb = parseHex(b);
  if (!ca || !cb) return ca ? a : b;
  const k = Math.min(1, Math.max(0, Number.isFinite(t) ? t : 0));
  const out = ca.map((channel, i) =>
    Math.round(channel + ((cb[i] ?? channel) - channel) * k),
  );
  return `#${out.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}
