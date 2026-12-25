import './history.css';
import type { Playlist } from '@sonora/core';
import { useState } from 'react';
import { TabPanelTransition } from '../../components/MotionPrimitives.js';
import { Tabs } from '../../design-system/components.js';
import { useCatalogLookup } from '../catalog/useCatalogLookup.js';
import type { PlaylistUi } from '../playlists/playlist-helpers.js';
import { RecentPage } from './RecentPage.js';
import { ScrobblePage } from './ScrobblePage.js';
import { StatsPage } from './StatsPage.js';

const PAGES = [
  { id: 'recent', label: 'Zuletzt' },
  { id: 'stats', label: 'Rückblick' },
  { id: 'scrobbling', label: 'ListenBrainz' },
] as const;

type PageId = (typeof PAGES)[number]['id'];

export interface HistoryViewProps {
  libraryId?: string | undefined;
  playlists: Playlist[];
  favoriteTrackIds: Set<string>;
  onToggleFavoriteTrack: (trackId: string) => void;
  onAddTrackToPlaylist: (playlistId: string, trackId: string) => void;
  onSelectAlbum: (albumId: string) => void;
  onSelectArtist: (artistId: string) => void;
}

/** Hörverlauf: Zeitmaschine, Rückblick und die Verbindung zu ListenBrainz. */
export function HistoryView({
  libraryId,
  playlists,
  favoriteTrackIds,
  onToggleFavoriteTrack,
  onAddTrackToPlaylist,
  onSelectAlbum,
  onSelectArtist,
}: HistoryViewProps) {
  const catalog = useCatalogLookup(libraryId, { includeTracks: false });
  const [page, setPage] = useState<PageId>('recent');
  const ui: PlaylistUi = {
    playlists,
    favoriteTrackIds,
    buildMeta: catalog.buildTrackMetaMap,
    onToggleFavoriteTrack,
    onAddTrackToPlaylist,
    onSelectAlbum,
    onSelectArtist,
  };

  return (
    <div className="space-y-7">
      <div className="space-y-3 sm:flex sm:items-end sm:justify-between sm:space-y-0">
        <h1 className="st-display text-[32px] font-bold leading-[1.08] sm:text-[44px]">
          Hörverlauf
        </h1>
        <Tabs
          ariaLabel="Bereiche des Hörverlaufs"
          activeId={page}
          onChange={(id) => {
            const next = PAGES.find((entry) => entry.id === id);
            if (next) setPage(next.id);
          }}
          items={PAGES.map(({ id, label }) => ({ id, label }))}
        />
      </div>
      <TabPanelTransition activeKey={page}>
        {page === 'recent' ? (
          <RecentPage ui={ui} />
        ) : page === 'stats' ? (
          <StatsPage ui={ui} />
        ) : (
          <ScrobblePage />
        )}
      </TabPanelTransition>
    </div>
  );
}
