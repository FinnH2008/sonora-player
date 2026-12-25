import { useEffect, useState } from 'react';
import { loadUiPrefs, type AccentColorId } from '../prefs.js';

export interface AccentPreset {
  id: AccentColorId;
  label: string;
  hex: string;
}

/** Wählbare Akzentfarben. „Orange“ ist der Standard des Stylesheets. */
export const ACCENT_PRESETS: readonly AccentPreset[] = [
  { id: 'ember', label: 'Orange', hex: '#f26b3a' },
  { id: 'rose', label: 'Rot', hex: '#e5484d' },
  { id: 'amber', label: 'Gelb', hex: '#e2a336' },
  { id: 'emerald', label: 'Grün', hex: '#3fb27f' },
  { id: 'cobalt', label: 'Blau', hex: '#4c8df6' },
  { id: 'violet', label: 'Violett', hex: '#9b7bf0' },
];

const ACCENT_VARIABLES = [
  '--sn-user-accent',
  '--sn-user-accent-hover',
  '--sn-user-accent-soft',
  '--sn-user-accent-border',
  '--sn-user-accent-contrast',
] as const;

function parseHex(hex: string): [number, number, number] | null {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  const digits = match?.[1];
  if (!digits) return null;
  return [
    parseInt(digits.slice(0, 2), 16),
    parseInt(digits.slice(2, 4), 16),
    parseInt(digits.slice(4, 6), 16),
  ];
}

function toHex(rgb: readonly [number, number, number]): string {
  return `#${rgb
    .map((c) =>
      Math.max(0, Math.min(255, Math.round(c)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

/** WCAG relative luminance (0..1) of an sRGB colour. */
export function relativeLuminance(rgb: readonly [number, number, number]) {
  const [r, g, b] = rgb.map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function mix(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  t: number,
): [number, number, number] {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

/**
 * Nudges an accent towards white (dark theme) or black (light theme) until it
 * reaches ≥ 4.5:1 contrast against the theme canvas, so every preset stays
 * readable as text and control colour in both themes.
 */
export function ensureAccentContrast(
  hex: string,
  theme: 'dark' | 'light',
): string {
  const rgb = parseHex(hex);
  if (!rgb) return hex;
  const canvasLum = theme === 'dark' ? 0 : 1;
  const target: [number, number, number] =
    theme === 'dark' ? [255, 255, 255] : [0, 0, 0];
  let current: [number, number, number] = [rgb[0], rgb[1], rgb[2]];
  for (let step = 0; step <= 20; step += 1) {
    const lum = relativeLuminance(current);
    const ratio =
      (Math.max(lum, canvasLum) + 0.05) / (Math.min(lum, canvasLum) + 0.05);
    if (ratio >= 4.5) break;
    current = mix(rgb, target, (step + 1) * 0.05);
  }
  return toHex(current);
}

/**
 * Builds the CSS custom properties for the active accent, or `null` when the
 * stylesheet defaults should apply (no usable colour available).
 */
export function resolveAccentVariables(options: {
  colorId: AccentColorId;
  theme: 'dark' | 'light';
}): Record<(typeof ACCENT_VARIABLES)[number], string> | null {
  const preset =
    ACCENT_PRESETS.find((p) => p.id === options.colorId) ?? ACCENT_PRESETS[0];
  const source = preset?.hex ?? null;
  if (!source) return null;
  const base = ensureAccentContrast(source, options.theme);
  const rgb = parseHex(base);
  if (!rgb) return null;
  const hover = toHex(
    mix(rgb, options.theme === 'dark' ? [255, 255, 255] : [0, 0, 0], 0.14),
  );
  // Schrift auf Akzentflächen: die Variante mit dem höheren Kontrast wählen.
  const lum = relativeLuminance(rgb);
  const onAccent =
    (lum + 0.05) / 0.05 > 1.05 / (lum + 0.05) ? '#16100b' : '#ffffff';
  const rStr = String(Math.round(rgb[0]));
  const gStr = String(Math.round(rgb[1]));
  const bStr = String(Math.round(rgb[2]));
  return {
    '--sn-user-accent': base,
    '--sn-user-accent-hover': hover,
    '--sn-user-accent-soft': `rgba(${rStr}, ${gStr}, ${bStr}, ${options.theme === 'dark' ? '0.16' : '0.11'})`,
    '--sn-user-accent-border': `rgba(${rStr}, ${gStr}, ${bStr}, ${options.theme === 'dark' ? '0.38' : '0.3'})`,
    '--sn-user-accent-contrast': onAccent,
  };
}

/** Wendet die gewählte Akzentfarbe auf `:root` an. */
export function useAccentTheme(theme: 'dark' | 'light'): void {
  const [accentColor, setAccentColor] = useState(
    () => loadUiPrefs().accentColor,
  );
  useEffect(() => {
    const sync = () => {
      setAccentColor(loadUiPrefs().accentColor);
    };
    window.addEventListener('sonora:ui-prefs-changed', sync);
    return () => {
      window.removeEventListener('sonora:ui-prefs-changed', sync);
    };
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    const vars = resolveAccentVariables({ colorId: accentColor, theme });
    // „Orange“ ist der Stylesheet-Standard: Überschreibungen entfernen stellt
    // die abgestimmten Werte für Dunkel (#f26b3a) und Hell (#c2410c) wieder her.
    const useDefaults = vars === null || accentColor === 'ember';
    for (const name of ACCENT_VARIABLES) {
      if (useDefaults || !vars) {
        root.style.removeProperty(name);
      } else {
        root.style.setProperty(name, vars[name]);
      }
    }
  }, [accentColor, theme]);
}
