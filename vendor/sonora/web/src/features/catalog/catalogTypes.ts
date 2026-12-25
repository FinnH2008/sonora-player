import type { Album, OccasionId, Playlist, Track } from '@sonora/core';
import { formatDurationSeconds } from '../../design-system/theme.js';

export interface CatalogSharedProps {
  isAdmin: boolean;
  libraryId?: string | undefined;
  favoriteTrackIds: Set<string>;
  favoriteAlbumIds: Set<string>;
  favoriteArtistIds: Set<string>;
  onToggleFavorite: (
    entityType: 'track' | 'album' | 'artist',
    entityId: string,
  ) => void;
  playlists: Playlist[];
  onAddTrackToPlaylist: (playlistId: string, trackId: string) => void;
  onSelectArtist: (artistId: string) => void;
  onSelectAlbum: (albumId: string) => void;
  onOpenOccasion: (id: OccasionId) => void;
  onOpenAlbums?: (() => void) | undefined;
  onOpenGalaxy?: (() => void) | undefined;
  onOpenTitles?: (() => void) | undefined;
  onOpenFolders?: (() => void) | undefined;
  onOpenAdmin?: (() => void) | undefined;
  onOpenSetup?: (() => void) | undefined;
  onOpenCollections?: ((collectionId?: string) => void) | undefined;
}

export function sortAlbumsByCreatedAtDesc(albums: readonly Album[]): Album[] {
  return [...albums].sort((a, b) => {
    const tsA = Date.parse(a.createdAt);
    const tsB = Date.parse(b.createdAt);
    const normA = Number.isFinite(tsA) ? tsA : 0;
    const normB = Number.isFinite(tsB) ? tsB : 0;
    return normB - normA;
  });
}

export function formatTrackSpecs(track: Track): string {
  const dur = formatDurationSeconds(Math.round(track.durationMs / 1000));
  return `${track.codec.toUpperCase()} · ${dur}`;
}
