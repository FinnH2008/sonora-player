export type ThemeMode = 'dark' | 'light';

export type ArtworkTintId = 'amber' | 'cobalt' | 'emerald' | 'rose' | 'slate';
export type ArtworkTintPreset = ArtworkTintId;

export interface ColorTokenSpec {
  variable: string;
  role: string;
  darkValue: string;
  lightValue: string;
  darkContrastRatio: number;
  lightContrastRatio: number;
}

/**
 * Kontrastwerte gegen `--sn-bg-canvas` des jeweiligen Themes (WCAG 2.x).
 * Die Werte müssen mit `index.css` übereinstimmen; ein Test gleicht beides ab.
 */
export const COLOR_TOKENS_SPEC: readonly ColorTokenSpec[] = [
  {
    variable: '--sn-bg-canvas',
    role: 'Seitenhintergrund (warmes Schwarz / warmes Papier)',
    darkValue: '#0b0b0d',
    lightValue: '#f7f6f3',
    darkContrastRatio: 1.0,
    lightContrastRatio: 1.0,
  },
  {
    variable: '--sn-bg-elevated',
    role: 'Menüs, Dialoge und schwebende Flächen',
    darkValue: '#1e1e1c',
    lightValue: '#ffffff',
    darkContrastRatio: 1.16,
    lightContrastRatio: 1.08,
  },
  {
    variable: '--sn-text-primary',
    role: 'Titel, Tracknamen, aktive Bedienelemente',
    darkValue: '#f4f2ee',
    lightValue: '#1c1b19',
    darkContrastRatio: 17.27,
    lightContrastRatio: 15.92,
  },
  {
    variable: '--sn-text-secondary',
    role: 'Künstler, Untertitel, Navigation',
    darkValue: '#b9b5ad',
    lightValue: '#4d4a45',
    darkContrastRatio: 9.45,
    lightContrastRatio: 8.16,
  },
  {
    variable: '--sn-text-muted',
    role: 'Dauer, Metadaten, Hinweise',
    darkValue: '#8e8a82',
    lightValue: '#6b6760',
    darkContrastRatio: 5.62,
    lightContrastRatio: 5.2,
  },
  {
    variable: '--sn-accent',
    role: 'Einzige Akzentfarbe: Wiedergabe, aktiver Zustand, Fokus',
    darkValue: '#f26b3a',
    lightValue: '#c2410c',
    darkContrastRatio: 6.38,
    lightContrastRatio: 4.79,
  },
] as const;

/**
 * Formats a duration in seconds as tabular `MM:SS` or `H:MM:SS`.
 */
export function formatDurationSeconds(rawSeconds: number): string {
  if (!Number.isFinite(rawSeconds) || rawSeconds < 0) {
    return '00:00';
  }
  const totalSeconds = Math.floor(rawSeconds);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const paddedMinutes = String(minutes).padStart(2, '0');
  const paddedSeconds = String(seconds).padStart(2, '0');

  if (hours > 0) {
    return `${String(hours)}:${paddedMinutes}:${paddedSeconds}`;
  }
  return `${paddedMinutes}:${paddedSeconds}`;
}

/**
 * Formatiert Sekunden in gesprochenes Deutsch für Screenreader (`aria-valuetext`).
 */
export function formatDurationAccessible(rawSeconds: number): string {
  if (!Number.isFinite(rawSeconds) || rawSeconds <= 0) {
    return '0 Sekunden';
  }
  const totalSeconds = Math.floor(rawSeconds);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  if (minutes === 0) {
    return `${String(seconds)} ${seconds === 1 ? 'Sekunde' : 'Sekunden'}`;
  }
  return `${String(minutes)} ${minutes === 1 ? 'Minute' : 'Minuten'} ${String(seconds)} ${seconds === 1 ? 'Sekunde' : 'Sekunden'}`;
}

export function clampSliderValue(
  value: number,
  min: number,
  max: number,
): number {
  if (!Number.isFinite(value)) return min;
  if (max <= min) return min;
  return Math.min(Math.max(value, min), max);
}

const ARTWORK_TINTS: readonly ArtworkTintId[] = [
  'amber',
  'cobalt',
  'emerald',
  'rose',
  'slate',
];

/**
 * Deterministically maps an album/track title or ID to a restrained artwork tint preset.
 */
export function resolveArtworkTintFromString(seed: string): ArtworkTintId {
  const clean = seed.trim();
  if (!clean) return 'amber';
  let hash = 0;
  for (let i = 0; i < clean.length; i += 1) {
    hash = (hash * 31 + clean.charCodeAt(i)) >>> 0;
  }
  return ARTWORK_TINTS[hash % ARTWORK_TINTS.length] ?? 'amber';
}
