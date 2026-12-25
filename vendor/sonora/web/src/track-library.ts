import { resolveAudioQuality, type Track } from '@sonora/core';

export type TrackSortKey =
  'title' | 'artist' | 'album' | 'duration' | 'quality';

export interface TrackMeta {
  artistCredit?: string | undefined;
  albumTitle?: string | undefined;
}

export type TrackMetaLookup = Record<string, TrackMeta | undefined>;

const collator = new Intl.Collator(undefined, {
  sensitivity: 'base',
  numeric: true,
});

export type TrackQualityFilter =
  'all' | 'hires' | 'lossless' | 'lossy' | 'favorites' | 'offline';

export function normalizeSearchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase()
    .trim();
}

function isTrackDsdContainer(track: Track): boolean {
  const containerUpper = (track.container ?? '').toUpperCase();
  return (
    containerUpper === 'DSF' ||
    containerUpper === 'DFF' ||
    containerUpper === 'DSD'
  );
}

export function isTrackLossless(track: Track): boolean {
  return resolveAudioQuality(track) !== 'lossy';
}

export function isTrackLossy(track: Track): boolean {
  return resolveAudioQuality(track) === 'lossy';
}

export function isTrackHiResQuality(track: Track): boolean {
  return resolveAudioQuality(track) === 'hires';
}

/**
 * Diacritic- and case-insensitive multi-word AND filter across title, artist,
 * album, codec, and quality keywords (e.g. "daft luck", "beyonce flac", "hires").
 */
export function filterTracks(
  tracks: readonly Track[],
  query: string,
  meta: TrackMetaLookup,
): Track[] {
  const tokens = normalizeSearchText(query).split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [...tracks];
  return tracks.filter((track) => {
    const m = meta[track.id];
    const qualityTags: string[] = [];
    if (isTrackLossless(track)) {
      qualityTags.push('lossless');
    } else {
      qualityTags.push('lossy', 'komprimiert');
    }
    if (isTrackHiResQuality(track)) qualityTags.push('hires', 'hi-res');
    if (isTrackDsdContainer(track)) qualityTags.push('dsd', 'dsf', 'dff');
    const haystack = normalizeSearchText(
      [track.title, m?.artistCredit, m?.albumTitle, track.codec, ...qualityTags]
        .filter((part): part is string => typeof part === 'string')
        .join(' '),
    );
    return tokens.every((token) => haystack.includes(token));
  });
}

function qualityScore(track: Track): number {
  return (track.sampleRateHz ?? 0) * (track.bitsPerSample ?? 0);
}

/** Returns a sorted copy; ties fall back to title so the order is stable and predictable. */
export function sortTracks(
  tracks: readonly Track[],
  key: TrackSortKey,
  meta: TrackMetaLookup,
): Track[] {
  const byTitle = (a: Track, b: Track) => collator.compare(a.title, b.title);
  const compare = (a: Track, b: Track): number => {
    switch (key) {
      case 'title':
        return byTitle(a, b);
      case 'artist':
        return (
          collator.compare(
            meta[a.id]?.artistCredit ?? '',
            meta[b.id]?.artistCredit ?? '',
          ) || byTitle(a, b)
        );
      case 'album':
        return (
          collator.compare(
            meta[a.id]?.albumTitle ?? '',
            meta[b.id]?.albumTitle ?? '',
          ) ||
          a.discNumber - b.discNumber ||
          (a.trackNumber ?? 0) - (b.trackNumber ?? 0) ||
          byTitle(a, b)
        );
      case 'duration':
        return b.durationMs - a.durationMs || byTitle(a, b);
      case 'quality':
        return qualityScore(b) - qualityScore(a) || byTitle(a, b);
    }
  };
  return [...tracks].sort(compare);
}
