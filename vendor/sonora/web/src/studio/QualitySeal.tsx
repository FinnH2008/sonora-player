import {
  type AudioQuality,
  lowestAudioQuality,
  resolveAudioQuality,
  type Track,
} from '@sonora/core';
import './quality-seal.css';

/**
 * Drei Prägungen wie Feingehaltsstempel: Champagnergold, Silber und Graphit.
 * Das Zeichen daneben zeigt dieselbe Welle, mal fein, mal grob abgetastet.
 */
const SEALS: Readonly<
  Record<AudioQuality, { label: string; meaning: string; wave: string }>
> = {
  hires: {
    label: 'Hi-Res',
    meaning: 'Verlustfrei in Hi-Res',
    wave: 'M1 4.6v.8M3 3v4M5 1.2v7.6M7 .6v8.8M9 1.8v6.4M11 3.4v3.2M13 1.8v6.4M15 3.6v2.8M17 4.6v.8',
  },
  lossless: {
    label: 'Lossless',
    meaning: 'Verlustfrei in CD-Qualität',
    wave: 'M1 4v2M4 1.6v6.8M7 .8v8.4M10 3v4M13 1.8v6.4M16 4v2',
  },
  lossy: {
    label: 'Lossy',
    meaning: 'Komprimiert, mit Verlust',
    wave: 'M2 3.8v2.4M7 1.6v6.8M12 3.2v3.6',
  },
};

/** „24 Bit, 96 kHz“, wenn alle Titel darin übereinstimmen. */
export function describeResolution(tracks: readonly Track[]): string | null {
  const [first] = tracks;
  if (!first || resolveAudioQuality(first) === 'lossy') return null;
  const isUniform = tracks.every(
    (track) =>
      track.bitsPerSample === first.bitsPerSample &&
      track.sampleRateHz === first.sampleRateHz,
  );
  if (!isUniform || !first.sampleRateHz) return null;
  const rate = `${(first.sampleRateHz / 1000).toLocaleString('de-DE', { maximumFractionDigits: 1 })} kHz`;
  return first.bitsPerSample
    ? `${String(first.bitsPerSample)} Bit, ${rate}`
    : rate;
}

export function qualityOfTracks(tracks: readonly Track[]): AudioQuality | null {
  return lowestAudioQuality(tracks.map((track) => resolveAudioQuality(track)));
}

export function QualitySeal({
  quality,
  detail,
  size = 'tile',
}: {
  quality: AudioQuality | null | undefined;
  detail?: string | null | undefined;
  size?: 'tile' | 'hero';
}) {
  if (!quality) return null;
  const { label, meaning, wave } = SEALS[quality];
  return (
    <span
      role="img"
      aria-label={detail ? `${meaning}, ${detail}` : meaning}
      className="q-seal"
      data-quality={quality}
      data-size={size}
    >
      <svg viewBox="0 0 18 10" aria-hidden="true" className="q-seal__wave">
        <path d={wave} />
      </svg>
      <span aria-hidden="true">{label}</span>
      {detail ? (
        <span aria-hidden="true" className="q-seal__detail">
          {detail}
        </span>
      ) : null}
    </span>
  );
}
