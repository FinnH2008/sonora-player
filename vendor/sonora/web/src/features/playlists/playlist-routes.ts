import {
  getOccasion,
  type OccasionId,
  OccasionIdSchema,
  type Playlist,
  type SmartPlaylist,
} from '@sonora/core';

/** Unterseiten der Playlists. Jede hat eine eigene Adresse und lässt sich teilen. */
export type PlaylistRoute =
  | { kind: 'overview' }
  | { kind: 'playlist'; id: string }
  /** Automatische Playlist (Regeln). */
  | { kind: 'auto'; id: string }
  /** Regeln anlegen (`id: null`) oder ändern. */
  | { kind: 'rules'; id: string | null }
  /** Fertige Auswahl für ein Fest. */
  | { kind: 'occasion'; id: OccasionId }
  | { kind: 'mix' }
  | { kind: 'journey' }
  | { kind: 'describe' };

export function encodePlaylistRoute(route: PlaylistRoute): string | null {
  switch (route.kind) {
    case 'overview':
      return null;
    case 'playlist':
      return route.id;
    case 'auto':
      return `auto-${route.id}`;
    case 'rules':
      return route.id === null ? 'neu-regeln' : `regeln-${route.id}`;
    case 'occasion':
      return `fest-${route.id}`;
    case 'mix':
      return 'neu-mix';
    case 'journey':
      return 'neu-reise';
    case 'describe':
      return 'neu-beschreiben';
  }
}

export function parsePlaylistRoute(raw: string | null): PlaylistRoute {
  if (!raw) return { kind: 'overview' };
  if (raw === 'neu-regeln') return { kind: 'rules', id: null };
  if (raw === 'neu-mix') return { kind: 'mix' };
  if (raw === 'neu-reise') return { kind: 'journey' };
  if (raw === 'neu-beschreiben') return { kind: 'describe' };
  if (raw.startsWith('fest-')) {
    const id = OccasionIdSchema.safeParse(raw.slice(5));
    return id.success
      ? { kind: 'occasion', id: id.data }
      : { kind: 'overview' };
  }
  if (raw.startsWith('auto-')) return { kind: 'auto', id: raw.slice(5) };
  if (raw.startsWith('regeln-')) return { kind: 'rules', id: raw.slice(7) };
  return { kind: 'playlist', id: raw };
}

/** Titel für die Kopfleiste. */
export function resolvePlaylistPageTitle(
  route: PlaylistRoute,
  playlists: readonly Playlist[],
  smartPlaylists: readonly SmartPlaylist[],
): string | null {
  switch (route.kind) {
    case 'overview':
      return null;
    case 'playlist':
      return playlists.find((item) => item.id === route.id)?.name ?? 'Playlist';
    case 'auto':
      return (
        smartPlaylists.find((item) => item.id === route.id)?.name ??
        'Automatische Playlist'
      );
    case 'rules':
      return route.id === null ? 'Neue Regeln' : 'Regeln ändern';
    case 'occasion':
      return getOccasion(route.id)?.name ?? 'Fest';
    case 'mix':
      return 'Mix';
    case 'journey':
      return 'Klangreise';
    case 'describe':
      return 'Beschreiben';
  }
}
