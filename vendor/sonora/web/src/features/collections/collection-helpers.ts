import type { CollectionDetailItem, Track } from '@sonora/core';
import { sonoraApi } from '../../client.js';
import { trackCoverUrl } from '../playlists/playlist-helpers.js';

export interface CollectionCard {
  id: string;
  title: string;
  subtitle: string;
  src: string | null;
  round: boolean;
}

/** Ein Eintrag der Sammlung als Karte, egal ob Album, Künstler oder Titel. */
export function toCollectionCard(
  entry: CollectionDetailItem,
  size: '128' | '256' = '256',
): CollectionCard | null {
  const { id } = entry.item;
  if (entry.album) {
    return {
      id,
      title: entry.album.title,
      subtitle: 'Album',
      src: entry.album.coverArtPath
        ? sonoraApi.getCoverUrl(entry.album.id, size)
        : null,
      round: false,
    };
  }
  if (entry.artist) {
    return {
      id,
      title: entry.artist.name,
      subtitle: 'Künstler',
      src: sonoraApi.getCoverUrl(entry.artist.id, size),
      round: true,
    };
  }
  if (entry.track) {
    return {
      id,
      title: entry.track.title,
      subtitle: 'Titel',
      src: trackCoverUrl(entry.track, size),
      round: false,
    };
  }
  return null;
}

/** Alle Titel der Sammlung in ihrer Reihenfolge, ohne Dopplungen. */
export function collectPlayableTracks(
  items: readonly CollectionDetailItem[],
  catalog: readonly Track[],
): Track[] {
  const found = new Map<string, Track>();
  for (const { track, album, artist } of items) {
    const matches = track
      ? [track]
      : catalog.filter((candidate) =>
          album
            ? candidate.albumId === album.id
            : candidate.primaryArtistId === artist?.id,
        );
    for (const match of matches) {
      if (!found.has(match.id)) found.set(match.id, match);
    }
  }
  return [...found.values()];
}

/** Neigung einer Karte im Fächer, in Grad und symmetrisch um die Mitte. */
export function fanAngle(index: number, count: number, spread: number): number {
  if (count <= 1) return 0;
  return ((index / (count - 1)) * 2 - 1) * (spread / 2);
}
