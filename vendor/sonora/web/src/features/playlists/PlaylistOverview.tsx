import type {
  Playlist,
  PlaylistDetailResponse,
  SmartPlaylist,
  SmartPlaylistDetailResponse,
  Track,
} from '@sonora/core';
import { useQueries, useQuery } from '@tanstack/react-query';
import { motion, useInView } from 'motion/react';
import { useRef, useState } from 'react';
import { sonoraApi } from '../../client.js';
import { PlusIcon } from '../../components/StudioIcons.js';
import { ErrorState, Skeleton } from '../../design-system/components.js';
import { usePlayer } from '../../player/PlayerContext.js';
import { CoverTile } from '../../studio/CatalogParts.js';
import { SearchIcon } from '../../studio/icons.js';
import { SPRING } from '../../studio/motion.js';
import { OccasionShelf } from '../occasions/OccasionShelf.js';
import { CreatePlaylistSheet } from './CreatePlaylist.js';
import { CoverFlow } from './CoverFlow.js';
import { describeTracks, type PlaylistUi } from './playlist-helpers.js';
import type { PlaylistRoute } from './playlist-routes.js';
import { PlaylistCollage } from './PlaylistParts.js';

type Entry =
  { kind: 'playlist'; item: Playlist } | { kind: 'auto'; item: SmartPlaylist };

type EntryFilter = 'all' | 'playlist' | 'auto';

const FILTERS: readonly { id: EntryFilter; label: string }[] = [
  { id: 'all', label: 'Alle' },
  { id: 'playlist', label: 'Selbst sortiert' },
  { id: 'auto', label: 'Automatisch' },
];

/** Ab hier lohnt sich ein Suchfeld. */
const SEARCH_THRESHOLD = 8;

/** Titel eines Eintrags, mit denselben Schlüsseln wie auf der Detailseite. */
function entryDetailQuery(entry: Entry) {
  const { id } = entry.item;
  return entry.kind === 'auto'
    ? {
        queryKey: ['smart-playlists', 'detail', id],
        queryFn: () => sonoraApi.getSmartPlaylist(id),
        staleTime: 60_000,
      }
    : {
        queryKey: ['playlists', 'detail', id],
        queryFn: () => sonoraApi.getPlaylist(id),
        staleTime: 60_000,
      };
}

function entryTracks(
  data: PlaylistDetailResponse | SmartPlaylistDetailResponse | undefined,
): Track[] | undefined {
  if (!data) return undefined;
  return 'entries' in data ? data.entries.map((row) => row.track) : data.tracks;
}

/** So viele stehen im Coverregal, der Rest nur im Raster darunter. */
const FLOW_SIZE = 9;
const FLOW_MIN = 3;

function RecentFlow({
  entries,
  onOpen,
}: {
  entries: readonly Entry[];
  onOpen: (entry: Entry) => void;
}) {
  const shown = entries.slice(0, FLOW_SIZE);
  const details = useQueries({
    queries: shown.map((entry) => entryDetailQuery(entry)),
  });
  const items = shown.map((entry, index) => {
    const tracks = entryTracks(details[index]?.data) ?? [];
    return {
      id: entry.item.id,
      name: entry.item.name,
      hint: describeTracks(tracks),
      tracks,
      cover: <PlaylistCollage name={entry.item.name} tracks={tracks} />,
    };
  });
  return (
    <CoverFlow
      items={items}
      onOpen={(item) => {
        const entry = shown.find((candidate) => candidate.item.id === item.id);
        if (entry) onOpen(entry);
      }}
    />
  );
}

/** Kachel: lädt ihre Titel erst in Sichtweite, damit das Cover erscheinen kann. */
function PlaylistTile({
  entry,
  index,
  currentUserId,
  ui,
  onOpen,
}: {
  entry: Entry;
  index: number;
  currentUserId: string;
  ui: PlaylistUi;
  onOpen: () => void;
}) {
  const player = usePlayer();
  const ref = useRef<HTMLDivElement | null>(null);
  const isNear = useInView(ref, { once: true, margin: '300px' });
  const { id, name } = entry.item;
  const isAuto = entry.kind === 'auto';

  const detail = useQuery<PlaylistDetailResponse | SmartPlaylistDetailResponse>(
    { ...entryDetailQuery(entry), enabled: isNear },
  );
  const tracks = entryTracks(detail.data);

  const parts = [
    isAuto ? 'Automatisch' : null,
    entry.item.ownerUserId !== currentUserId ? 'Geteilt' : null,
    tracks ? `${String(tracks.length)} Titel` : null,
  ].filter(Boolean);

  return (
    <div ref={ref} className="min-w-0">
      <CoverTile
        index={index}
        title={name}
        subtitle={parts.join(' · ') || '…'}
        src={null}
        cover={<PlaylistCollage name={name} tracks={tracks ?? []} />}
        flightKey={`playlist-${id}`}
        openLabel={`Playlist ${name} öffnen`}
        onOpen={onOpen}
        playLabel={`Playlist ${name} abspielen`}
        onPlay={
          tracks && tracks.length > 0
            ? () => {
                player.playTrackList(tracks, 0, ui.buildMeta(tracks));
              }
            : undefined
        }
      />
    </div>
  );
}

export function PlaylistOverview({
  libraryId,
  currentUserId,
  ui,
  onNavigate,
}: {
  libraryId?: string | undefined;
  currentUserId: string;
  ui: PlaylistUi;
  onNavigate: (route: PlaylistRoute) => void;
}) {
  const [filter, setFilter] = useState<EntryFilter>('all');
  const [query, setQuery] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const playlistsQuery = useQuery({
    queryKey: ['playlists'],
    queryFn: () => sonoraApi.listPlaylists(),
  });
  const autoQuery = useQuery({
    queryKey: ['smart-playlists'],
    queryFn: () => sonoraApi.listSmartPlaylists(),
  });

  const entries: Entry[] = [
    ...(playlistsQuery.data?.playlists ?? []).map((item) => ({
      kind: 'playlist' as const,
      item,
    })),
    ...(autoQuery.data?.smartPlaylists ?? []).map((item) => ({
      kind: 'auto' as const,
      item,
    })),
  ].sort((a, b) => b.item.updatedAt.localeCompare(a.item.updatedAt));

  const needle = query.trim().toLowerCase();
  const visible = entries.filter(
    (entry) =>
      (filter === 'all' || entry.kind === filter) &&
      (!needle ||
        entry.item.name.toLowerCase().includes(needle) ||
        (entry.item.description ?? '').toLowerCase().includes(needle)),
  );
  const hasBothKinds =
    entries.some((entry) => entry.kind === 'auto') &&
    entries.some((entry) => entry.kind === 'playlist');
  const isLoading = playlistsQuery.isLoading || autoQuery.isLoading;
  const isError = playlistsQuery.isError || autoQuery.isError;

  return (
    <div className="space-y-6">
      <div className="relative z-10 flex items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="sn-title-lg">Playlists</h1>
          {entries.length > 0 ? (
            <p className="st-tabular mt-1 text-[14px] text-[var(--st-text-2)]">
              {String(entries.length)}{' '}
              {entries.length === 1 ? 'Playlist' : 'Playlists'}
            </p>
          ) : null}
        </div>
        <motion.button
          type="button"
          onClick={() => {
            setCreateOpen(true);
          }}
          whileTap={{ scale: 0.93 }}
          transition={SPRING.bouncy}
          className="st-focus flex h-11 shrink-0 cursor-pointer items-center gap-2 rounded-full bg-[var(--st-text)] pl-4 pr-5 text-[15px] font-semibold text-[var(--st-bg)]"
        >
          <PlusIcon className="h-[18px] w-[18px]" />
          Neu
        </motion.button>
      </div>

      {!isLoading && !isError && entries.length >= FLOW_MIN ? (
        <RecentFlow
          entries={entries}
          onOpen={(entry) => {
            onNavigate({ kind: entry.kind, id: entry.item.id });
          }}
        />
      ) : null}

      {entries.length >= SEARCH_THRESHOLD ? (
        <div className="relative">
          <SearchIcon
            size={18}
            className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--st-text-2)]"
          />
          <input
            type="search"
            aria-label="Playlists durchsuchen"
            placeholder="Playlist suchen"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
            }}
            className="sn-input h-12 rounded-full pl-10 text-[16px]"
          />
        </div>
      ) : null}

      {hasBothKinds ? (
        <div
          role="group"
          aria-label="Art der Playlist"
          className="flex flex-wrap gap-2"
        >
          {FILTERS.map((option) => (
            <motion.button
              key={option.id}
              type="button"
              aria-pressed={filter === option.id}
              onClick={() => {
                setFilter(option.id);
              }}
              whileTap={{ scale: 0.92 }}
              transition={SPRING.bouncy}
              className={`sn-filter-pill ${
                filter === option.id ? 'sn-filter-pill--active' : ''
              }`}
            >
              {option.label}
            </motion.button>
          ))}
        </div>
      ) : null}

      {isError ? (
        <ErrorState
          title="Playlists konnten nicht geladen werden"
          onRetry={() => {
            void playlistsQuery.refetch();
            void autoQuery.refetch();
          }}
        />
      ) : isLoading ? (
        <div className="sn-grid-cards">
          {[0, 1, 2, 3].map((key) => (
            <Skeleton key={key} className="aspect-square w-full rounded-xl" />
          ))}
        </div>
      ) : entries.length === 0 ? (
        <div className="py-10 text-center">
          <p className="st-display text-[24px] font-bold">
            Hier ist noch Platz
          </p>
          <p className="mx-auto mt-2 max-w-[38ch] text-[15px] leading-relaxed text-[var(--st-text-2)]">
            Stell dir eine Playlist zusammen oder lass Sonora aus deinen
            Lieblingen einen Mix machen.
          </p>
        </div>
      ) : visible.length === 0 ? (
        <p className="py-8 text-[15px] text-[var(--st-text-2)]">
          Keine Playlist passt dazu.
        </p>
      ) : (
        <div className="sn-grid-cards">
          {visible.map((entry, index) => (
            <PlaylistTile
              key={`${entry.kind}-${entry.item.id}`}
              entry={entry}
              index={index}
              currentUserId={currentUserId}
              ui={ui}
              onOpen={() => {
                onNavigate({ kind: entry.kind, id: entry.item.id });
              }}
            />
          ))}
        </div>
      )}

      <OccasionShelf
        libraryId={libraryId}
        onOpen={(id) => {
          onNavigate({ kind: 'occasion', id });
        }}
      />

      <CreatePlaylistSheet
        open={createOpen}
        onClose={() => {
          setCreateOpen(false);
        }}
        onNavigate={onNavigate}
      />
    </div>
  );
}
