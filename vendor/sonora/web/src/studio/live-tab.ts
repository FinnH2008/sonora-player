import { useReducedMotion } from 'motion/react';
import { useEffect } from 'react';
import { sonoraApi } from '../client.js';
import { logoDataUrl } from '../components/BrandLogo.js';
import { loadUiPrefs } from '../prefs.js';
import { usePlayer } from '../player/PlayerContext.js';

/** Eine Umdrehung bei 33⅓ in der Minute. */
const TURN_MS = 1800;
const FRAME_MS = 225;
const LABEL_PX = 48;

/** Kleine Platte für den Tab; das Cover ist ihr Etikett. */
export function recordIconUrl(
  coverDataUrl: string | null,
  angleDeg: number,
  tint: string,
): string {
  const label = coverDataUrl
    ? `<image href="${coverDataUrl}" x="13" y="13" width="38" height="38" clip-path="url(#c)" preserveAspectRatio="xMidYMid slice"/>`
    : `<circle cx="32" cy="32" r="19" fill="${tint}"/><circle cx="32" cy="19" r="3" fill="#fff"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><clipPath id="c"><circle cx="32" cy="32" r="19"/></clipPath><circle cx="32" cy="32" r="31" fill="#111113"/><g transform="rotate(${angleDeg.toFixed(0)} 32 32)"><path d="M32 5a27 27 0 0 1 27 27M32 59a27 27 0 0 1-27-27" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width="3" stroke-linecap="round"/>${label}</g><circle cx="32" cy="32" r="3.4" fill="#111113"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** Was oben im Tab steht. */
export function tabTitle(
  playing: { title: string; artist: string | null } | null,
  appName: string,
): string {
  if (!playing) return appName;
  return playing.artist
    ? `${playing.title} · ${playing.artist}`
    : playing.title;
}

/** Verkleinert das Cover, damit das Symbol nur wenige Kilobyte wiegt. */
async function loadLabel(src: string): Promise<string | null> {
  const image = new Image();
  image.src = src;
  try {
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = LABEL_PX;
    canvas.height = LABEL_PX;
    canvas.getContext('2d')?.drawImage(image, 0, 0, LABEL_PX, LABEL_PX);
    return canvas.toDataURL('image/jpeg', 0.8);
  } catch {
    return null;
  }
}

/** Solange Musik läuft, dreht sich im Browser-Tab die Platte mit dem Cover. */
export function useLiveTab(appName: string): void {
  const { currentItem, activeRadioStation, isPlaying } = usePlayer();
  const reduceMotion = useReducedMotion() ?? false;
  const title = activeRadioStation?.name ?? currentItem?.track.title ?? null;
  const artist = activeRadioStation
    ? null
    : (currentItem?.artistCredit ?? null);
  const coverSrc =
    !activeRadioStation && currentItem?.track.coverArtPath
      ? sonoraApi.getCoverUrl(currentItem.track.id, '128')
      : null;

  useEffect(() => {
    if (!isPlaying || title === null) return undefined;
    document.title = tabTitle({ title, artist }, appName);
    return () => {
      document.title = appName;
    };
  }, [appName, artist, isPlaying, title]);

  useEffect(() => {
    if (!isPlaying || title === null) return undefined;
    const link = document.querySelector<HTMLLinkElement>(
      'link[data-sonora-logo]',
    );
    if (!link) return undefined;
    const tint = getComputedStyle(document.documentElement)
      .getPropertyValue('--st-accent')
      .trim();
    let label: string | null = null;
    let isStopped = false;
    const startedAt = performance.now();
    // Im Hintergrund drosselt der Browser den Takt; der Winkel folgt der Uhr.
    const draw = () => {
      const angle = reduceMotion
        ? 0
        : (((performance.now() - startedAt) / TURN_MS) * 360) % 360;
      link.href = recordIconUrl(label, angle, tint || '#f26b3a');
    };
    draw();
    if (coverSrc) {
      void loadLabel(coverSrc).then((next) => {
        if (isStopped) return;
        label = next;
        draw();
      });
    }
    const timer = reduceMotion ? null : window.setInterval(draw, FRAME_MS);
    return () => {
      isStopped = true;
      if (timer !== null) window.clearInterval(timer);
      link.href = logoDataUrl(loadUiPrefs().logoVariant);
    };
  }, [coverSrc, isPlaying, reduceMotion, title]);
}
