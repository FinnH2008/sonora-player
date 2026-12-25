import type { Playlist, Track } from '@sonora/core';
import { sonoraApi } from '../../client.js';

export type TrackMetaMap = Record<
  string,
  { artistCredit?: string; albumTitle?: string }
>;

/** Was jede Playlist-Seite von der App braucht. */
export interface PlaylistUi {
  playlists: Playlist[];
  favoriteTrackIds: Set<string>;
  buildMeta: (tracks: readonly Track[]) => TrackMetaMap;
  onToggleFavoriteTrack: (trackId: string) => void;
  onAddTrackToPlaylist: (playlistId: string, trackId: string) => void;
  onSelectAlbum: (albumId: string) => void;
  onSelectArtist: (artistId: string) => void;
}

/**
 * Bilder für die Collage: vier verschiedene Alben ergeben ein 2×2-Raster,
 * darunter wirkt ein einzelnes großes Cover ruhiger.
 */
export function pickCollageTracks(tracks: readonly Track[]): Track[] {
  const picked: Track[] = [];
  const seen = new Set<string>();
  for (const track of tracks) {
    if (!track.coverArtPath) continue;
    const key = track.albumId ?? track.id;
    if (seen.has(key)) continue;
    seen.add(key);
    picked.push(track);
    if (picked.length === 4) return picked;
  }
  return picked.slice(0, 1);
}

export function trackCoverUrl(
  track: Track,
  size: '128' | '256' | '512',
): string | null {
  return track.coverArtPath
    ? sonoraApi.getCoverUrl(track.albumId ?? track.id, size)
    : null;
}

/** „12 Titel, 48 Min.“ */
export function describeTracks(tracks: readonly Track[]): string {
  const minutes = Math.round(
    tracks.reduce((sum, track) => sum + track.durationMs, 0) / 60_000,
  );
  const count = `${String(tracks.length)} Titel`;
  if (tracks.length === 0) return 'Noch leer';
  if (minutes < 1) return count;
  if (minutes < 60) return `${count}, ${String(minutes)} Min.`;
  const rest = minutes % 60;
  return `${count}, ${String(Math.floor(minutes / 60))} Std.${
    rest > 0 ? ` ${String(rest)} Min.` : ''
  }`;
}

export function shuffleTracks(tracks: readonly Track[]): Track[] {
  const list = [...tracks];
  for (let i = list.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const a = list[i];
    const b = list[j];
    if (a && b) {
      list[i] = b;
      list[j] = a;
    }
  }
  return list;
}

/** Verschiebt einen Eintrag; ungültige Ziele lassen die Liste unverändert. */
export function moveItem<T>(
  items: readonly T[],
  from: number,
  to: number,
): T[] {
  const next = [...items];
  if (from < 0 || from >= next.length || to < 0 || to >= next.length) {
    return next;
  }
  const [moved] = next.splice(from, 1);
  if (moved !== undefined) next.splice(to, 0, moved);
  return next;
}

export async function savePlaylistWithTracks(input: {
  name: string;
  description: string;
  isPublic: boolean;
  tracks: readonly Track[];
}): Promise<Playlist> {
  const { playlist } = await sonoraApi.createPlaylist({
    name: input.name,
    description: input.description,
    isPublic: input.isPublic,
  });
  for (const track of input.tracks) {
    await sonoraApi.addPlaylistTrack(playlist.id, track.id);
  }
  return playlist;
}
