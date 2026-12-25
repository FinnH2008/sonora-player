import type { Playlist } from '@sonora/core';
import '../features/playlists/stages.css';
import { useCatalogLookup } from '../features/catalog/useCatalogLookup.js';
import { AutoPlaylistDetail } from '../features/playlists/AutoPlaylistDetail.js';
import { DescribePage } from '../features/playlists/DescribePage.js';
import { OccasionDetail } from '../features/occasions/OccasionDetail.js';
import { JourneyPage } from '../features/playlists/JourneyPage.js';
import { MixPage } from '../features/playlists/MixPage.js';
import type { PlaylistUi } from '../features/playlists/playlist-helpers.js';
import type { PlaylistRoute } from '../features/playlists/playlist-routes.js';
import { PlaylistDetail } from '../features/playlists/PlaylistDetail.js';
import { PlaylistOverview } from '../features/playlists/PlaylistOverview.js';
import { RulesPage } from '../features/playlists/RulesPage.js';

export interface PlaylistsViewProps {
  libraryId?: string | undefined;
  currentUserId: string;
  route: PlaylistRoute;
  playlists: Playlist[];
  favoriteTrackIds: Set<string>;
  onNavigate: (route: PlaylistRoute, options?: { replace: boolean }) => void;
  onToggleFavoriteTrack: (trackId: string) => void;
  onAddTrackToPlaylist: (playlistId: string, trackId: string) => void;
  onSelectAlbum: (albumId: string) => void;
  onSelectArtist: (artistId: string) => void;
}

/** Übersicht, Detailseiten und die Seiten zum Zusammenstellen. */
export function PlaylistsView({
  libraryId,
  currentUserId,
  route,
  playlists,
  favoriteTrackIds,
  onNavigate,
  onToggleFavoriteTrack,
  onAddTrackToPlaylist,
  onSelectAlbum,
  onSelectArtist,
}: PlaylistsViewProps) {
  const catalog = useCatalogLookup(libraryId, { includeTracks: false });
  const ui: PlaylistUi = {
    playlists,
    favoriteTrackIds,
    buildMeta: catalog.buildTrackMetaMap,
    onToggleFavoriteTrack,
    onAddTrackToPlaylist,
    onSelectAlbum,
    onSelectArtist,
  };
  // Nach dem Sichern führt „Zurück“ zur Übersicht statt ins leere Formular.
  const openSaved = (next: PlaylistRoute) => {
    onNavigate(next, { replace: true });
  };
  const openSavedPlaylist = (id: string) => {
    openSaved({ kind: 'playlist', id });
  };
  const openOverview = () => {
    openSaved({ kind: 'overview' });
  };

  switch (route.kind) {
    case 'overview':
      return (
        <PlaylistOverview
          libraryId={libraryId}
          currentUserId={currentUserId}
          ui={ui}
          onNavigate={onNavigate}
        />
      );
    case 'playlist':
      return (
        <PlaylistDetail
          playlistId={route.id}
          currentUserId={currentUserId}
          libraryId={libraryId}
          ui={ui}
          onDeleted={openOverview}
        />
      );
    case 'auto':
      return (
        <AutoPlaylistDetail
          playlistId={route.id}
          currentUserId={currentUserId}
          ui={ui}
          onEditRules={() => {
            onNavigate({ kind: 'rules', id: route.id });
          }}
          onDeleted={openOverview}
        />
      );
    case 'occasion':
      return (
        <OccasionDetail
          key={route.id}
          occasionId={route.id}
          libraryId={libraryId}
          ui={ui}
          onSaved={openSavedPlaylist}
        />
      );
    case 'rules':
      return (
        <RulesPage
          editId={route.id}
          currentUserId={currentUserId}
          genres={catalog.genres}
          ui={ui}
          onSaved={(id) => {
            openSaved({ kind: 'auto', id });
          }}
        />
      );
    case 'mix':
      return (
        <MixPage
          artists={catalog.artists}
          albums={catalog.albums}
          isLoading={catalog.isLoading}
          ui={ui}
          onSaved={openSavedPlaylist}
        />
      );
    case 'journey':
      return (
        <JourneyPage
          libraryId={libraryId}
          ui={ui}
          onSaved={openSavedPlaylist}
        />
      );
    case 'describe':
      return (
        <DescribePage albums={catalog.albums} ui={ui} onSaved={openSaved} />
      );
  }
}
