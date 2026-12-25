import { useEffect, useState } from 'react';
import { type LogoVariant, loadUiPrefs } from '../prefs.js';

export interface LogoVariantOption {
  id: LogoVariant;
  label: string;
  description: string;
}

/** Drei wählbare Logo-Varianten (Profilmenü → Logo). */
export const LOGO_VARIANTS: readonly LogoVariantOption[] = [
  { id: 'rille', label: 'Rille', description: 'Schallplatte mit Etikett' },
  { id: 'welle', label: 'Welle', description: 'Schwingung als S' },
  { id: 'pegel', label: 'Pegel', description: 'Aussteuerungsbalken' },
];

const INK = '#1c1b19';
const PAPER = '#f4f2ee';
const EMBER = '#f26b3a';

/** SVG-Markup einer Logo-Variante (für Favicon und Icon-Export). */
export function renderLogoSvgMarkup(variant: LogoVariant): string {
  if (variant === 'welle') {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="${INK}"/><path d="M13 40c5-15 11-15 16-8s11 7 16-8" fill="none" stroke="${EMBER}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/><circle cx="50" cy="20" r="3.5" fill="${PAPER}"/></svg>`;
  }
  if (variant === 'pegel') {
    const bars = [
      { x: 13, h: 14 },
      { x: 22, h: 26 },
      { x: 31, h: 36 },
      { x: 40, h: 22 },
      { x: 49, h: 12 },
    ];
    const rects = bars
      .map(
        (b, i) =>
          `<rect x="${String(b.x - 1)}" y="${String(32 - b.h / 2)}" width="6" height="${String(b.h)}" rx="3" fill="${i === 2 ? PAPER : EMBER}"/>`,
      )
      .join('');
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="${INK}"/>${rects}</svg>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="${EMBER}"/><circle cx="32" cy="32" r="21" fill="${INK}"/><circle cx="32" cy="32" r="16.5" fill="none" stroke="#ffffff" stroke-opacity="0.13" stroke-width="1.2"/><circle cx="32" cy="32" r="12.5" fill="none" stroke="#ffffff" stroke-opacity="0.13" stroke-width="1.2"/><circle cx="32" cy="32" r="7" fill="${PAPER}"/><circle cx="32" cy="32" r="1.8" fill="${INK}"/></svg>`;
}

export function logoDataUrl(variant: LogoVariant): string {
  return `data:image/svg+xml,${encodeURIComponent(renderLogoSvgMarkup(variant))}`;
}

export function BrandLogo({
  variant,
  className = 'w-8 h-8',
  title,
}: {
  variant: LogoVariant;
  className?: string | undefined;
  title?: string | undefined;
}) {
  return (
    <img
      src={logoDataUrl(variant)}
      alt={title ?? ''}
      aria-hidden={title ? undefined : true}
      draggable={false}
      className={`block shrink-0 select-none ${className}`.trim()}
    />
  );
}

/** Liest die Logo-Wahl und hält Favicon & Komponenten synchron. */
export function useLogoVariant(): LogoVariant {
  const [variant, setVariant] = useState<LogoVariant>(
    () => loadUiPrefs().logoVariant,
  );
  useEffect(() => {
    const sync = () => {
      setVariant(loadUiPrefs().logoVariant);
    };
    window.addEventListener('sonora:ui-prefs-changed', sync);
    return () => {
      window.removeEventListener('sonora:ui-prefs-changed', sync);
    };
  }, []);
  useEffect(() => {
    const href = logoDataUrl(variant);
    let link = document.querySelector<HTMLLinkElement>(
      'link[rel="icon"][data-sonora-logo]',
    );
    if (!link) {
      link = document.createElement('link');
      link.rel = 'icon';
      link.type = 'image/svg+xml';
      link.dataset.sonoraLogo = 'true';
      document.head.appendChild(link);
    }
    link.href = href;
  }, [variant]);
  return variant;
}
