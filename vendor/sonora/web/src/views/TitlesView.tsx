import type {
  Album,
  Artist,
  AudioCodec,
  CatalogSortBy,
  FavoriteEntityType,
  Playlist,
  Track,
} from '@sonora/core';
import { useInfiniteQuery } from '@tanstack/react-query';
import {
  lazy,
  Suspense,
  useDeferredValue,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { CatalogToolbar, FilterChips } from '../studio/CatalogToolbar.js';
import { sonoraApi } from '../client.js';
import { TabPanelTransition } from '../components/MotionPrimitives.js';
import { PlayIcon, ShuffleIcon } from '../components/StudioIcons.js';
import { TrackActionSheet } from '../components/TrackActionSheet.js';
import {
  Button,
  EmptyState,
  ErrorState,
  List,
  Skeleton,
  Tabs,
  TrackRow,
} from '../design-system/components.js';
import { listOfflineTrackIds } from '../player/offline-cache.js';
import { usePlayer } from '../player/PlayerContext.js';
import { loadCatalogSortPrefs, saveCatalogSortPrefs } from '../prefs.js';
import {
  filterTracks,
  isTrackHiResQuality,
  isTrackLossless,
  isTrackLossy,
  sortTracks,
  type TrackQualityFilter,
  type TrackSortKey,
} from '../track-library.js';
import { useCatalogLookup } from './CatalogViews.js';

const FavoritesView = lazy(async () => ({
  default: (await import('../features/favorites/FavoritesView.js'))
    .FavoritesView,
}));

type TitlesTab = 'all' | 'favorites';

const PAGE_SIZE = 100;

const CODEC_ORDER: readonly AudioCodec[] = [
  'flac',
  'wav',
  'mp3',
  'aac',
  'opus',
  'vorbis',
];

const CODEC_LABELS: Record<AudioCodec, string> = {
  flac: 'FLAC',
  wav: 'WAV',
  mp3: 'MP3',
  aac: 'AAC',
  opus: 'Opus',
  vorbis: 'Vorbis',
};

const SORT_OPTIONS: ReadonlyArray<{ id: TrackSortKey; label: string }> = [
  { id: 'title', label: 'Titel (A–Z)' },
  { id: 'artist', label: 'Künstler' },
  { id: 'album', label: 'Album' },
  { id: 'duration', label: 'Dauer (längste zuerst)' },
  { id: 'quality', label: 'Qualität (Hi-Res zuerst)' },
];

function shuffled<T>(items: readonly T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const a = copy[i];
    const b = copy[j];
    if (a !== undefined && b !== undefined) {
      copy[i] = b;
      copy[j] = a;
    }
  }
  return copy;
}

export function TitlesView({
  libraryId,
  favoriteTracks,
  favoriteAlbums,
  favoriteArtists,
  favoriteTrackIds,
  playlists = [],
  onToggleFavorite,
  onAddTrackToPlaylist,
  onSelectAlbum,
  onSelectArtist,
}: {
  libraryId?: string | undefined;
  favoriteTracks: Track[];
  favoriteAlbums: Album[];
  favoriteArtists: Artist[];
  favoriteTrackIds: Set<string>;
  playlists?: Playlist[] | undefined;
  onToggleFavorite: (entityType: FavoriteEntityType, entityId: string) => void;
  onAddTrackToPlaylist: (playlistId: string, trackId: string) => void;
  onSelectAlbum: (albumId: string) => void;
  onSelectArtist: (artistId: string) => void;
}) {
  const player = usePlayer();
  const [tab, setTab] = useState<TitlesTab>('all');
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [selectedCodec, setSelectedCodec] = useState<AudioCodec | 'all'>('all');
  const [qualityFilter, setQualityFilter] = useState<TrackQualityFilter>('all');
  const [offlineTrackIds, setOfflineTrackIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [sortKey, setSortKey] = useState<TrackSortKey>(
    () => loadCatalogSortPrefs().tracksSort,
  );
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [actionTrack, setActionTrack] = useState<Track | null>(null);

  const serverSortBy: CatalogSortBy | null =
    sortKey === 'title'
      ? 'alphabetical'
      : sortKey === 'quality'
        ? 'quality'
        : sortKey === 'album'
          ? 'default'
          : null;
  const useServerPaging =
    tab === 'all' && qualityFilter !== 'offline' && serverSortBy !== null;

  const {
    tracks,
    metaByTrackId: catalogMetaByTrackId,
    buildTrackMetaMap,
    isLoading: isCatalogLoading,
    isError: isCatalogError,
    error: catalogError,
    refetch: refetchCatalog,
  } = useCatalogLookup(libraryId, { includeTracks: !useServerPaging });

  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [libraryId, tab, deferredQuery, selectedCodec, qualityFilter, sortKey]);

  useEffect(() => {
    let active = true;
    void listOfflineTrackIds()
      .then((ids) => {
        if (active) setOfflineTrackIds(ids);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [tracks.length, tab]);

  const qualityCounts = useMemo(() => {
    let lossless = 0;
    let hires = 0;
    let lossy = 0;
    for (const track of tracks) {
      if (isTrackLossless(track)) {
        lossless += 1;
      } else {
        lossy += 1;
      }
      if (isTrackHiResQuality(track)) hires += 1;
    }
    return {
      lossless,
      hires,
      lossy,
      favorites: favoriteTrackIds.size,
      offline: offlineTrackIds.size,
    };
  }, [tracks, favoriteTrackIds, offlineTrackIds]);

  const availableCodecs = useMemo(() => {
    if (useServerPaging) {
      return CODEC_ORDER.map((codec) => ({
        codec,
        label: CODEC_LABELS[codec],
        count: 0,
      }));
    }
    const counts = new Map<AudioCodec, number>();
    for (const track of tracks) {
      counts.set(track.codec, (counts.get(track.codec) ?? 0) + 1);
    }
    return CODEC_ORDER.filter((codec) => (counts.get(codec) ?? 0) > 0).map(
      (codec) => ({
        codec,
        label: CODEC_LABELS[codec],
        count: counts.get(codec) ?? 0,
      }),
    );
  }, [tracks, useServerPaging]);

  const hasActiveFilters =
    query.trim().length > 0 ||
    selectedCodec !== 'all' ||
    qualityFilter !== 'all';

  const resetFilters = () => {
    setQuery('');
    setSelectedCodec('all');
    setQualityFilter('all');
    setVisibleCount(PAGE_SIZE);
  };

  const serverTracksQuery = useInfiniteQuery({
    queryKey: [
      'catalog',
      'tracks',
      'sql-paged',
      libraryId ?? 'all',
      selectedCodec,
      qualityFilter,
      deferredQuery.trim(),
      serverSortBy ?? 'default',
    ],
    initialPageParam: undefined as string | undefined,
    enabled: useServerPaging,
    queryFn: ({ pageParam }) =>
      sonoraApi.listTracks({
        libraryId,
        cursor: pageParam,
        limit: PAGE_SIZE,
        codec: selectedCodec === 'all' ? undefined : selectedCodec,
        quality:
          qualityFilter === 'lossless' ||
          qualityFilter === 'hires' ||
          qualityFilter === 'lossy'
            ? qualityFilter
            : undefined,
        favoritesOnly: qualityFilter === 'favorites' ? true : undefined,
        q: deferredQuery.trim() || undefined,
        sortBy: serverSortBy ?? 'default',
      }),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });

  const serverTracks = useMemo(
    () => serverTracksQuery.data?.pages.flatMap((p) => p.items) ?? [],
    [serverTracksQuery.data],
  );
  const serverTotal =
    serverTracksQuery.data?.pages[0]?.total ?? serverTracks.length;

  const metaByTrackId = useMemo(
    () =>
      useServerPaging ? buildTrackMetaMap(serverTracks) : catalogMetaByTrackId,
    [useServerPaging, buildTrackMetaMap, serverTracks, catalogMetaByTrackId],
  );

  const localVisibleTracks = useMemo(() => {
    if (useServerPaging) return [];
    const scoped = tracks.filter((t) => {
      if (selectedCodec !== 'all' && t.codec !== selectedCodec) return false;
      if (qualityFilter === 'lossless') return isTrackLossless(t);
      if (qualityFilter === 'hires') return isTrackHiResQuality(t);
      if (qualityFilter === 'lossy') return isTrackLossy(t);
      if (qualityFilter === 'favorites') return favoriteTrackIds.has(t.id);
      if (qualityFilter === 'offline') return offlineTrackIds.has(t.id);
      return true;
    });
    return sortTracks(
      filterTracks(scoped, deferredQuery, metaByTrackId),
      sortKey,
      metaByTrackId,
    );
  }, [
    useServerPaging,
    tracks,
    selectedCodec,
    qualityFilter,
    favoriteTrackIds,
    offlineTrackIds,
    deferredQuery,
    sortKey,
    metaByTrackId,
  ]);

  const visibleTracks = useServerPaging ? serverTracks : localVisibleTracks;
  const shown = useServerPaging
    ? serverTracks
    : localVisibleTracks.slice(0, visibleCount);
  const totalMatchingCount = useServerPaging
    ? serverTotal
    : localVisibleTracks.length;
  const isError = useServerPaging ? serverTracksQuery.isError : isCatalogError;
  const error = useServerPaging ? serverTracksQuery.error : catalogError;
  const isLoading = useServerPaging
    ? serverTracksQuery.isLoading
    : isCatalogLoading;
  const refetch = () => {
    if (useServerPaging) {
      void serverTracksQuery.refetch();
    } else {
      refetchCatalog();
    }
  };

  return (
    <div className="space-y-6">
      <div className="space-y-3 sm:flex sm:items-end sm:justify-between sm:space-y-0">
        <div>
          <h1 className="sn-title-lg">Titel</h1>
          <p className="st-tabular mt-1 text-[14px] text-[var(--st-text-2)]">
            {tab === 'all'
              ? hasActiveFilters
                ? `${String(totalMatchingCount)} Treffer`
                : `${String(totalMatchingCount || tracks.length)} Titel in der Mediathek`
              : 'Was dir am Herzen liegt'}
          </p>
        </div>
        <Tabs
          ariaLabel="Titelansicht"
          items={[
            { id: 'all', label: 'Alle Titel' },
            { id: 'favorites', label: 'Favoriten' },
          ]}
          activeId={tab}
          onChange={(id) => {
            setTab(id === 'favorites' ? 'favorites' : 'all');
          }}
        />
      </div>

      <TabPanelTransition activeKey={tab}>
        {tab === 'favorites' ? (
          <Suspense fallback={<Skeleton variant="row" count={5} />}>
            <FavoritesView
              libraryId={libraryId}
              tracks={favoriteTracks}
              albums={favoriteAlbums}
              artists={favoriteArtists}
              playlists={playlists}
              onToggleFavorite={onToggleFavorite}
              onAddTrackToPlaylist={onAddTrackToPlaylist}
              onSelectAlbum={onSelectAlbum}
              onSelectArtist={onSelectArtist}
            />
          </Suspense>
        ) : (
          <section className="space-y-4">
            <CatalogToolbar
              searchLabel="Titel filtern"
              placeholder="Titel suchen"
              query={query}
              onQueryChange={(next) => {
                setQuery(next);
                setVisibleCount(PAGE_SIZE);
              }}
              sortLabel="Titel sortieren"
              sortValue={sortKey}
              sortOptions={SORT_OPTIONS}
              onSortChange={(next) => {
                setSortKey(next);
                saveCatalogSortPrefs({ tracksSort: next });
              }}
              activeFilterCount={
                (selectedCodec === 'all' ? 0 : 1) +
                (qualityFilter === 'all' ? 0 : 1)
              }
              onReset={resetFilters}
            >
              <FilterChips<TrackQualityFilter>
                label="Auswahl"
                value={qualityFilter}
                onChange={(next) => {
                  setQualityFilter(next);
                  setVisibleCount(PAGE_SIZE);
                }}
                options={(
                  [
                    {
                      id: 'all',
                      label: 'Alle',
                      count:
                        useServerPaging && !hasActiveFilters
                          ? serverTotal
                          : tracks.length,
                      showCount: !useServerPaging || !hasActiveFilters,
                    },
                    {
                      id: 'hires',
                      label: 'Hi-Res',
                      count: qualityCounts.hires,
                      showCount: !useServerPaging,
                    },
                    {
                      id: 'lossless',
                      label: 'Lossless',
                      count: qualityCounts.lossless,
                      showCount: !useServerPaging,
                    },
                    {
                      id: 'lossy',
                      label: 'Komprimiert',
                      count: qualityCounts.lossy,
                      showCount: !useServerPaging,
                    },
                    {
                      id: 'favorites',
                      label: 'Favoriten',
                      count: qualityCounts.favorites,
                      showCount: true,
                    },
                    {
                      id: 'offline',
                      label: 'Offline verfügbar',
                      count: qualityCounts.offline,
                      showCount: true,
                    },
                  ] as const
                )
                  .filter(
                    (chip) =>
                      chip.id === 'all' ||
                      chip.id === 'hires' ||
                      chip.id === 'lossless' ||
                      chip.id === 'lossy' ||
                      chip.count > 0 ||
                      qualityFilter === chip.id,
                  )
                  .map((chip) => ({
                    id: chip.id,
                    label:
                      chip.showCount && chip.count > 0
                        ? `${chip.label} (${String(chip.count)})`
                        : chip.label,
                  }))}
              />
              {availableCodecs.length > 1 ? (
                <FilterChips<'all' | AudioCodec>
                  label="Dateiformat"
                  value={selectedCodec}
                  onChange={(next) => {
                    setSelectedCodec(next);
                    setVisibleCount(PAGE_SIZE);
                  }}
                  options={[
                    { id: 'all', label: 'Alle' },
                    ...availableCodecs.map((item) => ({
                      id: item.codec,
                      label:
                        item.count > 0
                          ? `${item.label} (${String(item.count)})`
                          : item.label,
                    })),
                  ]}
                />
              ) : null}
            </CatalogToolbar>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="primary"
                disabled={visibleTracks.length === 0}
                onClick={() => {
                  player.playTrackList(visibleTracks, 0, metaByTrackId);
                }}
              >
                <PlayIcon className="w-3.5 h-3.5 shrink-0" />
                <span>Alle abspielen</span>
              </Button>
              <Button
                variant="secondary"
                disabled={visibleTracks.length === 0}
                onClick={() => {
                  player.playTrackList(
                    shuffled(visibleTracks),
                    0,
                    metaByTrackId,
                  );
                }}
              >
                <ShuffleIcon className="w-4 h-4 shrink-0" />
                <span>Zufällig</span>
              </Button>
            </div>

            {isError && visibleTracks.length === 0 ? (
              <ErrorState
                title="Titel konnten nicht geladen werden"
                message={error instanceof Error ? error.message : undefined}
                onRetry={refetch}
              />
            ) : isLoading && visibleTracks.length === 0 ? (
              <Skeleton variant="row" count={8} />
            ) : visibleTracks.length === 0 ? (
              <EmptyState
                title={
                  !hasActiveFilters
                    ? 'Noch keine Titel in dieser Mediathek'
                    : 'Keine passenden Titel gefunden'
                }
                description={
                  !hasActiveFilters
                    ? 'Starte einen Scan unter „Verwaltung“ oder wechsle oben auf eine andere Mediathek.'
                    : 'Passe den Suchfilter an, um weitere Titel anzuzeigen.'
                }
                action={
                  hasActiveFilters
                    ? {
                        label: 'Filter zurücksetzen',
                        onClick: resetFilters,
                      }
                    : undefined
                }
              />
            ) : (
              <>
                <List ariaLabel="Alle Titel">
                  {shown.map((track, idx) => {
                    const meta = metaByTrackId[track.id];
                    return (
                      <TrackRow
                        key={track.id}
                        index={idx + 1}
                        title={track.title}
                        artist={meta?.artistCredit ?? 'Unbekannter Künstler'}
                        album={meta?.albumTitle}
                        coverSrc={
                          track.coverArtPath
                            ? sonoraApi.getCoverUrl(
                                track.albumId ?? track.id,
                                '128',
                              )
                            : null
                        }
                        durationSeconds={Math.max(
                          1,
                          Math.round(track.durationMs / 1000),
                        )}
                        codec={track.codec}
                        sampleRateHz={track.sampleRateHz}
                        bitsPerSample={track.bitsPerSample}
                        showInlineQualityBadge={false}
                        showFormatChip={false}
                        isPlaying={player.currentItem?.track.id === track.id}
                        isFavorite={favoriteTrackIds.has(track.id)}
                        className={idx >= 12 ? 'sn-deferred-row' : undefined}
                        onPlay={() => {
                          player.playTrackList(
                            visibleTracks,
                            idx,
                            metaByTrackId,
                          );
                        }}
                        onToggleFavorite={() => {
                          onToggleFavorite('track', track.id);
                        }}
                        onAddToQueue={() => {
                          player.enqueue(track, meta);
                        }}
                        onPlayNext={() => {
                          player.playNext(track, meta);
                        }}
                        onOpenMenu={() => {
                          setActionTrack(track);
                        }}
                      />
                    );
                  })}
                </List>
                {useServerPaging ? (
                  serverTracksQuery.hasNextPage ? (
                    <div className="flex justify-center">
                      <Button
                        variant="secondary"
                        disabled={serverTracksQuery.isFetchingNextPage}
                        onClick={() => {
                          void serverTracksQuery.fetchNextPage();
                        }}
                      >
                        {serverTracksQuery.isFetchingNextPage
                          ? 'Lade weitere Titel…'
                          : `Mehr laden (${String(Math.max(0, totalMatchingCount - shown.length))} weitere)`}
                      </Button>
                    </div>
                  ) : null
                ) : visibleCount < visibleTracks.length ? (
                  <div className="flex justify-center">
                    <Button
                      variant="secondary"
                      onClick={() => {
                        setVisibleCount((n) => n + PAGE_SIZE);
                      }}
                    >
                      Mehr anzeigen (
                      {String(visibleTracks.length - visibleCount)} weitere)
                    </Button>
                  </div>
                ) : null}
              </>
            )}
          </section>
        )}
      </TabPanelTransition>

      <TrackActionSheet
        track={actionTrack}
        artistCredit={
          actionTrack ? metaByTrackId[actionTrack.id]?.artistCredit : undefined
        }
        albumTitle={
          actionTrack ? metaByTrackId[actionTrack.id]?.albumTitle : undefined
        }
        playlists={playlists}
        isFavorite={actionTrack ? favoriteTrackIds.has(actionTrack.id) : false}
        metaByTrackId={metaByTrackId}
        onClose={() => {
          setActionTrack(null);
        }}
        onToggleFavorite={(trackId) => {
          onToggleFavorite('track', trackId);
        }}
        onAddTrackToPlaylist={(playlistId, trackId) => {
          onAddTrackToPlaylist?.(playlistId, trackId);
        }}
        onSelectAlbum={onSelectAlbum}
        onSelectArtist={onSelectArtist}
      />
    </div>
  );
}
