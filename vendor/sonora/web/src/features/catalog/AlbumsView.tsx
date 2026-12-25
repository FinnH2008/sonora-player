import { useGrowingList } from '../../utils/useGrowingList.js';
import type {
  Album,
  AlbumReleaseType,
  AudioCodec,
  AudioQualityFilter,
  CatalogSortBy,
  Track,
} from '@sonora/core';
import { Select, SheetAction } from '../../design-system/Sheet.js';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { sonoraApi } from '../../client.js';
import {
  MetadataEditorModal,
  type MetadataEditorTarget,
} from '../../components/MetadataEditorModal.js';
import { CastMenuItem } from '../remote/CastSheet.js';
import {
  peekCoverFlightKey,
  useCoverFlightTarget,
} from '../../components/CoverFlight.js';
import { TabPanelTransition } from '../../components/MotionPrimitives.js';
import {
  CheckCircleIcon,
  DownloadIcon,
  EditIcon,
  HeartIcon,
  MoreHorizontalIcon,
  PlayIcon,
  QueueListIcon,
  RadioIcon,
  SearchIcon,
  ShuffleIcon,
} from '../../components/StudioIcons.js';
import { TrackActionSheet } from '../../components/TrackActionSheet.js';
import {
  Button,
  EmptyState,
  ErrorState,
  List,
  Sheet,
  Skeleton,
  TrackRow,
  useToast,
} from '../../design-system/components.js';
import { formatDurationSeconds } from '../../design-system/theme.js';
import {
  cacheCollectionOffline,
  isOfflineCacheSupported,
} from '../../player/offline-cache.js';
import { usePlayer } from '../../player/PlayerContext.js';
import { loadCatalogSortPrefs, saveCatalogSortPrefs } from '../../prefs.js';
import {
  describeResolution,
  qualityOfTracks,
} from '../../studio/QualitySeal.js';
import {
  CoverTile,
  DetailHero,
  HeroPlayButton,
  HeroRoundButton,
} from '../../studio/CatalogParts.js';
import { CatalogToolbar, FilterChips } from '../../studio/CatalogToolbar.js';
import { localizeCatalogLabel } from '../../utils/i18n.js';
import { fetchAllPaginated } from '../../utils/pagination.js';
import { AlbumCheckNotice, AlbumCheckSheet } from './AlbumCheckSheet.js';
import type { CatalogSharedProps } from './catalogTypes.js';
import { useCatalogLookup } from './useCatalogLookup.js';
import { isStandalone } from '../../utils/app-features.js';

const GENRE_PREVIEW_LIMIT = 14;

const QUALITY_FILTERS: ReadonlyArray<{
  id: '' | AudioQualityFilter;
  label: string;
}> = [
  { id: '', label: 'Alle' },
  { id: 'hires', label: 'Hi-Res' },
  { id: 'lossless', label: 'Lossless' },
  { id: 'lossy', label: 'Komprimiert' },
];

const RELEASE_TYPE_FILTERS: ReadonlyArray<{
  id: '' | AlbumReleaseType;
  label: string;
}> = [
  { id: '', label: 'Alle' },
  { id: 'album', label: 'Album' },
  { id: 'ep', label: 'EP' },
  { id: 'single', label: 'Single' },
  { id: 'live', label: 'Live' },
  { id: 'compilation', label: 'Compilation' },
  { id: 'soundtrack', label: 'Soundtrack' },
];

const COMPILATION_FILTERS: ReadonlyArray<{
  id: 'all' | 'albums' | 'compilations';
  label: string;
}> = [
  { id: 'all', label: 'Alben und Sampler' },
  { id: 'albums', label: 'Nur Alben' },
  { id: 'compilations', label: 'Nur Sampler' },
];

const ALBUM_SORT_OPTIONS: ReadonlyArray<{ id: CatalogSortBy; label: string }> =
  [
    { id: 'alphabetical', label: 'Alphabetisch' },
    { id: 'recent', label: 'Zuletzt hinzugefügt' },
    { id: 'year', label: 'Erscheinungsjahr' },
    { id: 'most_played', label: 'Meistgespielt' },
    { id: 'quality', label: 'Audioqualität' },
  ];

function formatReleaseTypeLabelDe(
  releaseType: AlbumReleaseType | undefined,
  isCompilation: boolean,
): string {
  if (releaseType) {
    switch (releaseType) {
      case 'album':
        return 'Album';
      case 'ep':
        return 'EP';
      case 'single':
        return 'Single';
      case 'live':
        return 'Live';
      case 'compilation':
        return 'Compilation';
      case 'soundtrack':
        return 'Soundtrack';
    }
  }
  return isCompilation ? 'Compilation' : 'Album';
}

function shuffleTracks<T>(items: readonly T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = copy[i];
    const swap = copy[j];
    if (tmp !== undefined && swap !== undefined) {
      copy[i] = swap;
      copy[j] = tmp;
    }
  }
  return copy;
}

export function AlbumsView(
  props: CatalogSharedProps & {
    selectedAlbumId: string | null;
    onClearSelectedAlbum: () => void;
  },
) {
  const player = usePlayer();
  const { pushToast } = useToast();

  const {
    albums,
    genres,
    isLoading: isCatalogLoading,
    isError: isCatalogError,
    error: catalogError,
    refetch: refetchCatalog,
    artistById,
    buildTrackMetaMap,
  } = useCatalogLookup(props.libraryId, { includeTracks: false });

  const [selectedGenre, setSelectedGenre] = useState<string>('');
  const [isAlbumMenuOpen, setIsAlbumMenuOpen] = useState(false);
  const [isCheckOpen, setIsCheckOpen] = useState(false);
  const [albumSearch, setAlbumSearch] = useState('');
  const [debouncedAlbumSearch, setDebouncedAlbumSearch] = useState('');
  const [albumSortBy, setAlbumSortBy] = useState<CatalogSortBy>(
    () => loadCatalogSortPrefs().albumsSort,
  );
  const [selectedYear, setSelectedYear] = useState<string>('');
  const [selectedReleaseType, setSelectedReleaseType] = useState<
    '' | AlbumReleaseType
  >('');
  const [selectedQuality, setSelectedQuality] = useState<
    '' | AudioQualityFilter
  >('');
  const [selectedCodec, setSelectedCodec] = useState<'' | AudioCodec>('');
  const [compilationFilter, setCompilationFilter] = useState<
    'all' | 'albums' | 'compilations'
  >('all');
  const [showAllGenres, setShowAllGenres] = useState(false);
  const [actionTrack, setActionTrack] = useState<Track | null>(null);
  const [isSavingAlbumOffline, setIsSavingAlbumOffline] = useState(false);
  const [metadataTarget, setMetadataTarget] =
    useState<MetadataEditorTarget | null>(null);

  const codecsQuery = useQuery({
    queryKey: ['catalog', 'codecs', props.libraryId ?? 'all'],
    queryFn: () => sonoraApi.listCodecs(props.libraryId),
    staleTime: 60_000,
  });
  const availableCodecs = codecsQuery.data?.codecs ?? [];

  // Debounce albumSearch (250ms)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedAlbumSearch(albumSearch.trim());
    }, 250);
    return () => {
      window.clearTimeout(timer);
    };
  }, [albumSearch]);

  const availableYears = useMemo(() => {
    const years = new Set<number>();
    for (const album of albums) {
      if (album.releaseYear !== null && album.releaseYear !== undefined) {
        years.add(album.releaseYear);
      }
    }
    return Array.from(years).sort((a, b) => b - a);
  }, [albums]);

  async function handleStartAlbumRadio(album: Album) {
    try {
      const radio = await sonoraApi.getAlbumRadio(album.id, 25);
      const radioTracks = radio.items.map((it) => it.track);
      if (radioTracks.length > 0) {
        player.playTrackList(radioTracks, 0, buildTrackMetaMap(radioTracks));
        pushToast(
          `Album-Radio gestartet: „${localizeCatalogLabel(album.title)}“ (${String(radioTracks.length)} Titel)`,
          'success',
        );
      }
    } catch (err) {
      pushToast(
        err instanceof Error
          ? err.message
          : 'Album-Radio konnte nicht gestartet werden',
        'danger',
      );
    }
  }

  async function handleSaveAlbumOffline(album: Album, albumTracks: Track[]) {
    if (!isOfflineCacheSupported()) {
      pushToast(
        'Offline-Speicher wird in dieser Browser-Umgebung nicht unterstützt',
        'info',
      );
      return;
    }
    if (albumTracks.length === 0) return;
    setIsSavingAlbumOffline(true);
    try {
      const coverUrl = album.coverArtPath
        ? sonoraApi.getCoverUrl(album.id, '512')
        : undefined;
      const cachedCount = await cacheCollectionOffline(
        { kind: 'album', id: album.id },
        albumTracks.map((t) => ({
          trackId: t.id,
          streamUrl: sonoraApi.getStreamUrl(t.id, {
            format: player.streamFormat,
          }),
          coverUrl,
        })),
      );
      pushToast(
        cachedCount > 0
          ? `Album „${localizeCatalogLabel(album.title)}“ offline gespeichert (${String(cachedCount)} Titel)`
          : 'Album konnte nicht offline gespeichert werden',
        cachedCount > 0 ? 'success' : 'danger',
      );
    } finally {
      setIsSavingAlbumOffline(false);
    }
  }

  const parsedYear =
    selectedYear.trim().length > 0 ? Number(selectedYear) : undefined;
  const isCompilationParam =
    compilationFilter === 'all'
      ? undefined
      : compilationFilter === 'compilations';

  const isDefaultFilterState =
    !selectedGenre &&
    !debouncedAlbumSearch &&
    albumSortBy === 'alphabetical' &&
    !selectedYear.trim() &&
    !selectedReleaseType &&
    !selectedQuality &&
    !selectedCodec &&
    compilationFilter === 'all';

  const filteredAlbumsQuery = useQuery({
    queryKey: [
      'catalog',
      'albums',
      props.libraryId ?? 'all',
      {
        genreId: selectedGenre,
        q: debouncedAlbumSearch,
        sortBy: albumSortBy,
        year: parsedYear ?? null,
        releaseType: selectedReleaseType || null,
        quality: selectedQuality || null,
        codec: selectedCodec || null,
        compilationFilter,
      },
    ],
    queryFn: () =>
      fetchAllPaginated((cursor) =>
        sonoraApi.listAlbums({
          limit: 100,
          cursor,
          libraryId: props.libraryId,
          genreId: selectedGenre || undefined,
          q: debouncedAlbumSearch || undefined,
          year: Number.isFinite(parsedYear) ? parsedYear : undefined,
          releaseType: selectedReleaseType || undefined,
          quality: selectedQuality || undefined,
          codec: selectedCodec || undefined,
          isCompilation: isCompilationParam,
          sortBy: albumSortBy,
        }),
      ),
    enabled: !isDefaultFilterState,
  });

  const albumDetailQuery = useQuery({
    queryKey: ['catalog', 'album', props.selectedAlbumId],
    queryFn: () =>
      props.selectedAlbumId
        ? sonoraApi.getAlbum(props.selectedAlbumId)
        : Promise.resolve(null),
    enabled: Boolean(props.selectedAlbumId),
  });
  const detailCoverRef = useCoverFlightTarget<HTMLDivElement>(
    props.selectedAlbumId && albumDetailQuery.data
      ? `album-${props.selectedAlbumId}`
      : null,
  );

  const rawDisplayedAlbums = isDefaultFilterState
    ? albums
    : (filteredAlbumsQuery.data?.items ?? []);
  const displayedAlbums = useMemo(() => {
    const mapped = rawDisplayedAlbums.map((al) => ({
      ...al,
      title: localizeCatalogLabel(al.title),
    }));
    if (!selectedReleaseType) return mapped;
    return mapped.filter((al) => {
      const effectiveType =
        al.releaseType ?? (al.isCompilation ? 'compilation' : 'album');
      return effectiveType === selectedReleaseType;
    });
  }, [rawDisplayedAlbums, selectedReleaseType]);

  const { visible: visibleAlbums, endRef: albumsEndRef } = useGrowingList(
    displayedAlbums,
    [
      'albums',
      props.libraryId,
      selectedGenre,
      debouncedAlbumSearch,
      albumSortBy,
      selectedYear,
      selectedReleaseType,
      selectedQuality,
      selectedCodec,
      compilationFilter,
    ].join('|'),
  );

  const activeView = (() => {
    if (props.selectedAlbumId && albumDetailQuery.isLoading) {
      return (
        <div className="space-y-8">
          <div className="flex flex-col sm:flex-row sm:items-end gap-6">
            <Skeleton className="w-48 h-48 sm:w-60 sm:h-60 rounded-2xl shrink-0" />
            <div className="flex-1 space-y-3">
              <Skeleton variant="title" />
              <Skeleton variant="line" count={2} />
            </div>
          </div>
          <Skeleton variant="row" count={6} />
        </div>
      );
    }

    if (props.selectedAlbumId && albumDetailQuery.isError) {
      return (
        <div className="space-y-4">
          <ErrorState
            title="Album konnte nicht geladen werden"
            message={
              albumDetailQuery.error instanceof Error
                ? albumDetailQuery.error.message
                : undefined
            }
            onRetry={() => {
              void albumDetailQuery.refetch();
            }}
          />
        </div>
      );
    }

    if (props.selectedAlbumId && albumDetailQuery.data) {
      const { album, artists, tracks } = albumDetailQuery.data;
      const metaByTrackId = buildTrackMetaMap(tracks);
      const displayAlbumTitle = localizeCatalogLabel(album.title);
      const isFav = props.favoriteAlbumIds.has(album.id);
      const artistNames =
        artists.map((a) => localizeCatalogLabel(a.artistName)).join(', ') ||
        'Unbekannter Künstler';
      const releaseTypeLabel = formatReleaseTypeLabelDe(
        album.releaseType,
        album.isCompilation,
      );
      const totalDurationSec = Math.round(
        tracks.reduce((sum, t) => sum + t.durationMs, 0) / 1000,
      );
      const totalDurationLabel = formatDurationSeconds(totalDurationSec);

      const canCheck = props.isAdmin;

      // Group tracks by discNumber for multi-disc releases
      const discsMap = new Map<number, Track[]>();
      for (const t of tracks) {
        const d = t.discNumber || 1;
        const list = discsMap.get(d) ?? [];
        list.push(t);
        discsMap.set(d, list);
      }
      const discNumbers = Array.from(discsMap.keys()).sort((a, b) => a - b);

      return (
        <div className="space-y-8">
          <DetailHero
            title={displayAlbumTitle}
            coverSubtitle={artistNames}
            coverSrc={
              album.coverArtPath ? sonoraApi.getCoverUrl(album.id, '512') : null
            }
            coverRef={detailCoverRef}
            quality={qualityOfTracks(tracks)}
            resolution={describeResolution(tracks)}
            byline={
              artists.length > 0
                ? artists.map((artistCredit, idx) => (
                    <span key={artistCredit.artistId}>
                      <button
                        type="button"
                        onClick={() => {
                          props.onSelectArtist(artistCredit.artistId);
                        }}
                        className="st-focus cursor-pointer rounded hover:underline"
                      >
                        {localizeCatalogLabel(artistCredit.artistName)}
                      </button>
                      {idx < artists.length - 1 ? ', ' : null}
                    </span>
                  ))
                : artistNames
            }
            meta={[
              releaseTypeLabel,
              album.releaseYear ? String(album.releaseYear) : null,
              `${String(tracks.length)} Titel`,
              totalDurationLabel,
            ]
              .filter(Boolean)
              .join(' · ')}
            actions={
              <>
                <HeroPlayButton
                  label="Abspielen"
                  icon={<PlayIcon className="h-4 w-4 shrink-0" />}
                  disabled={tracks.length === 0}
                  onClick={() => {
                    player.playTrackList(tracks, 0, metaByTrackId);
                  }}
                />
                <HeroPlayButton
                  label="Zufall"
                  tone="soft"
                  icon={<ShuffleIcon className="h-4 w-4 shrink-0" />}
                  disabled={tracks.length === 0}
                  onClick={() => {
                    player.playTrackList(
                      shuffleTracks(tracks),
                      0,
                      metaByTrackId,
                    );
                  }}
                />
                <HeroRoundButton
                  label={isFav ? 'Aus Favoriten entfernen' : 'Zu Favoriten'}
                  active={isFav}
                  onClick={() => {
                    props.onToggleFavorite('album', album.id);
                  }}
                >
                  <HeartIcon
                    filled={isFav}
                    className={`h-5 w-5 ${isFav ? 'sn-heart-pop' : ''}`}
                  />
                </HeroRoundButton>
                <HeroRoundButton
                  label="Weitere Aktionen"
                  onClick={() => {
                    setIsAlbumMenuOpen(true);
                  }}
                >
                  <MoreHorizontalIcon className="h-5 w-5" />
                </HeroRoundButton>
              </>
            }
          />

          <Sheet
            open={isAlbumMenuOpen}
            onClose={() => {
              setIsAlbumMenuOpen(false);
            }}
            title={displayAlbumTitle}
            subtitle={artistNames}
          >
            <SheetAction
              icon={<QueueListIcon className="h-5 w-5" />}
              label="Zur Warteschlange hinzufügen"
              disabled={tracks.length === 0}
              onClick={() => {
                setIsAlbumMenuOpen(false);
                player.enqueueMany(tracks, metaByTrackId);
              }}
            />
            <SheetAction
              icon={<RadioIcon className="h-5 w-5" />}
              label="Radio zu diesem Album"
              disabled={tracks.length === 0}
              onClick={() => {
                setIsAlbumMenuOpen(false);
                void handleStartAlbumRadio(album);
              }}
            />
            {tracks.length > 0 ? (
              <CastMenuItem
                trackIds={tracks.map((t) => t.id)}
                label={album.title}
                onOpened={() => {
                  setIsAlbumMenuOpen(false);
                }}
              />
            ) : null}
            {isStandalone() ? null : (
              <SheetAction
                icon={<CheckCircleIcon className="h-5 w-5" />}
                label={
                  isSavingAlbumOffline
                    ? 'Wird offline gespeichert …'
                    : 'Offline verfügbar machen'
                }
                disabled={tracks.length === 0 || isSavingAlbumOffline}
                onClick={() => {
                  setIsAlbumMenuOpen(false);
                  void handleSaveAlbumOffline(album, tracks);
                }}
              />
            )}
            {tracks.length > 0 && !isStandalone() ? (
              <SheetAction
                icon={<DownloadIcon className="h-5 w-5" />}
                label="Als ZIP herunterladen"
                href={sonoraApi.getAlbumDownloadUrl(album.id)}
                download={`${album.title}.zip`}
                onClick={() => {
                  setIsAlbumMenuOpen(false);
                }}
              />
            ) : null}
            {canCheck ? (
              <SheetAction
                icon={<SearchIcon className="h-5 w-5" />}
                label="Album prüfen"
                hint="Titel bei MusicBrainz nachschlagen"
                disabled={tracks.length === 0}
                onClick={() => {
                  setIsAlbumMenuOpen(false);
                  setIsCheckOpen(true);
                }}
              />
            ) : null}
            {props.isAdmin ? (
              <SheetAction
                icon={<EditIcon className="h-5 w-5" />}
                label="Metadaten bearbeiten"
                onClick={() => {
                  setIsAlbumMenuOpen(false);
                  setMetadataTarget({ kind: 'album', album });
                }}
              />
            ) : null}
          </Sheet>

          {canCheck ? (
            <>
              <AlbumCheckNotice
                albumTitle={album.title}
                tracks={tracks}
                onCheck={() => {
                  setIsCheckOpen(true);
                }}
              />
              <AlbumCheckSheet
                key={album.id}
                open={isCheckOpen}
                albumId={album.id}
                albumTitle={album.title}
                tracks={tracks}
                onClose={() => {
                  setIsCheckOpen(false);
                }}
              />
            </>
          ) : null}

          {discNumbers.map((discNum) => {
            const discTracks = discsMap.get(discNum) ?? [];
            return (
              <section key={discNum} className="space-y-2">
                {discNumbers.length > 1 ? (
                  <h2 className="sn-text-secondary text-sm font-medium px-3">
                    CD {String(discNum)}
                  </h2>
                ) : null}
                <List ariaLabel={`${displayAlbumTitle} CD ${String(discNum)}`}>
                  {discTracks.map((track) => {
                    const overallIdx = tracks.findIndex(
                      (t) => t.id === track.id,
                    );
                    return (
                      <TrackRow
                        key={track.id}
                        variant="album"
                        index={track.trackNumber ?? overallIdx + 1}
                        title={track.title}
                        artist={artistNames}
                        album={displayAlbumTitle}
                        durationSeconds={Math.max(
                          1,
                          Math.round(track.durationMs / 1000),
                        )}
                        coverSrc={
                          track.coverArtPath || album.coverArtPath
                            ? sonoraApi.getCoverUrl(
                                track.albumId ?? track.id,
                                '128',
                              )
                            : null
                        }
                        codec={track.codec}
                        sampleRateHz={track.sampleRateHz}
                        bitsPerSample={track.bitsPerSample}
                        showInlineQualityBadge={false}
                        showFormatChip={false}
                        isPlaying={player.currentItem?.track.id === track.id}
                        isFavorite={props.favoriteTrackIds.has(track.id)}
                        onPlay={() => {
                          player.playTrackList(
                            tracks,
                            Math.max(0, overallIdx),
                            metaByTrackId,
                          );
                        }}
                        onToggleFavorite={() => {
                          props.onToggleFavorite('track', track.id);
                        }}
                        onAddToQueue={() => {
                          player.enqueue(track, metaByTrackId[track.id]);
                        }}
                        onPlayNext={() => {
                          player.playNext(track, metaByTrackId[track.id]);
                        }}
                        onOpenMenu={() => {
                          setActionTrack(track);
                        }}
                      />
                    );
                  })}
                </List>
              </section>
            );
          })}

          <TrackActionSheet
            track={actionTrack}
            artistCredit={artistNames}
            albumTitle={displayAlbumTitle}
            playlists={props.playlists}
            isFavorite={
              actionTrack ? props.favoriteTrackIds.has(actionTrack.id) : false
            }
            isAdmin={props.isAdmin}
            metaByTrackId={metaByTrackId}
            onClose={() => {
              setActionTrack(null);
            }}
            onToggleFavorite={(trackId) => {
              props.onToggleFavorite('track', trackId);
            }}
            onAddTrackToPlaylist={props.onAddTrackToPlaylist}
            onSelectAlbum={props.onSelectAlbum}
            onSelectArtist={props.onSelectArtist}
          />

          <MetadataEditorModal
            open={Boolean(metadataTarget)}
            target={metadataTarget}
            onClose={() => {
              setMetadataTarget(null);
            }}
            onSaved={() => {
              void albumDetailQuery.refetch();
            }}
          />
        </div>
      );
    }

    const activeFilterCount = [
      selectedGenre,
      selectedYear,
      selectedCodec,
      selectedReleaseType,
      selectedQuality,
      compilationFilter !== 'all',
    ].filter(Boolean).length;
    const hasActiveFilters =
      activeFilterCount > 0 || Boolean(debouncedAlbumSearch);
    const resetFilters = () => {
      setSelectedGenre('');
      setAlbumSearch('');
      setDebouncedAlbumSearch('');
      setSelectedYear('');
      setSelectedReleaseType('');
      setSelectedQuality('');
      setSelectedCodec('');
      setCompilationFilter('all');
    };
    const displayedGenres = showAllGenres
      ? genres
      : genres.slice(0, GENRE_PREVIEW_LIMIT);
    const isErrorState = isDefaultFilterState
      ? isCatalogError
      : filteredAlbumsQuery.isError;
    const activeError = isDefaultFilterState
      ? catalogError
      : filteredAlbumsQuery.error;
    const isLoadingState = isDefaultFilterState
      ? isCatalogLoading && albums.length === 0
      : filteredAlbumsQuery.isLoading && displayedAlbums.length === 0;

    return (
      <div className="space-y-6">
        <div className="space-y-4">
          <div>
            <h1 className="sn-title-lg">Alben</h1>
            <p className="st-tabular mt-1 text-[14px] text-[var(--st-text-2)]">
              {displayedAlbums.length === 1
                ? '1 Album'
                : `${String(displayedAlbums.length)} Alben`}
            </p>
          </div>

          <CatalogToolbar
            searchLabel="Alben filtern"
            placeholder="Album oder Künstler"
            query={albumSearch}
            onQueryChange={setAlbumSearch}
            sortLabel="Alben sortieren"
            sortValue={albumSortBy}
            sortOptions={ALBUM_SORT_OPTIONS}
            onSortChange={(next) => {
              setAlbumSortBy(next);
              saveCatalogSortPrefs({ albumsSort: next });
            }}
            activeFilterCount={activeFilterCount}
            onReset={resetFilters}
          >
            <FilterChips
              label="Audioqualität"
              options={QUALITY_FILTERS}
              value={selectedQuality}
              onChange={setSelectedQuality}
            />
            <FilterChips
              label="Veröffentlichung"
              options={RELEASE_TYPE_FILTERS}
              value={selectedReleaseType}
              onChange={setSelectedReleaseType}
            />
            <FilterChips
              label="Sampler"
              options={COMPILATION_FILTERS}
              value={compilationFilter}
              onChange={setCompilationFilter}
            />
            {availableCodecs.length > 1 ? (
              <FilterChips<'' | AudioCodec>
                label="Dateiformat"
                options={[
                  { id: '', label: 'Alle' },
                  ...availableCodecs.map((c) => ({
                    id: c.codec,
                    label: c.label,
                  })),
                ]}
                value={selectedCodec}
                onChange={setSelectedCodec}
              />
            ) : null}
            {genres.length > 0 ? (
              <div>
                <FilterChips
                  label="Genre"
                  options={[
                    { id: '', label: 'Alle' },
                    ...displayedGenres.map((g) => ({
                      id: g.id,
                      label: g.name,
                    })),
                  ]}
                  value={selectedGenre}
                  onChange={setSelectedGenre}
                />
                {genres.length > GENRE_PREVIEW_LIMIT ? (
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setShowAllGenres((prev) => !prev);
                    }}
                  >
                    {showAllGenres
                      ? 'Weniger Genres'
                      : `${String(genres.length - GENRE_PREVIEW_LIMIT)} weitere`}
                  </Button>
                ) : null}
              </div>
            ) : null}
            {availableYears.length > 1 ? (
              <div className="max-w-[14rem]">
                <Select
                  label="Jahr"
                  value={selectedYear}
                  options={[
                    { value: '', label: 'Alle Jahre' },
                    ...availableYears.map((year) => ({
                      value: String(year),
                      label: String(year),
                    })),
                  ]}
                  onChange={setSelectedYear}
                />
              </div>
            ) : null}
          </CatalogToolbar>
        </div>

        {isErrorState ? (
          <ErrorState
            title="Alben konnten nicht geladen werden"
            message={
              activeError instanceof Error ? activeError.message : undefined
            }
            onRetry={() => {
              if (isDefaultFilterState) {
                refetchCatalog();
              } else {
                void filteredAlbumsQuery.refetch();
              }
            }}
          />
        ) : isLoadingState ? (
          <div className="sn-grid-cards">
            <Skeleton className="aspect-square w-full rounded-xl" />
            <Skeleton className="aspect-square w-full rounded-xl" />
            <Skeleton className="aspect-square w-full rounded-xl" />
            <Skeleton className="aspect-square w-full rounded-xl" />
          </div>
        ) : displayedAlbums.length === 0 ? (
          <EmptyState
            title="Keine Alben gefunden"
            description={
              hasActiveFilters
                ? 'Passe die aktiven Filter an oder setze die Auswahl zurück.'
                : 'Scanne deine Mediathek oder binde unter „Verwaltung“ einen Musikordner ein.'
            }
            action={
              hasActiveFilters
                ? {
                    label: 'Alle Filter zurücksetzen',
                    onClick: resetFilters,
                  }
                : props.isAdmin && props.onOpenAdmin
                  ? {
                      label: 'Musikordner einbinden',
                      onClick: props.onOpenAdmin,
                    }
                  : undefined
            }
          />
        ) : (
          <>
            <div className="sn-grid-cards">
              {visibleAlbums.map((album, idx) => {
                const displayTitle = localizeCatalogLabel(album.title);
                const artistName = album.albumArtistId
                  ? artistById.get(album.albumArtistId)?.name
                  : undefined;
                return (
                  <CoverTile
                    key={album.id}
                    index={idx}
                    title={displayTitle}
                    subtitle={
                      artistName
                        ? localizeCatalogLabel(artistName)
                        : album.releaseYear
                          ? String(album.releaseYear)
                          : 'Album'
                    }
                    src={
                      album.coverArtPath
                        ? sonoraApi.getCoverUrl(album.id, '256')
                        : null
                    }
                    isPlaying={player.currentItem?.track.albumId === album.id}
                    quality={album.quality}
                    flightKey={`album-${album.id}`}
                    openLabel={`Album ${displayTitle} öffnen`}
                    onOpen={() => {
                      props.onSelectAlbum(album.id);
                    }}
                    playLabel={`Album ${displayTitle} abspielen`}
                    onPlay={() => {
                      void sonoraApi
                        .getAlbum(album.id)
                        .then((detail) => {
                          if (detail.tracks.length > 0) {
                            player.playTrackList(
                              detail.tracks,
                              0,
                              buildTrackMetaMap(detail.tracks),
                            );
                          } else {
                            props.onSelectAlbum(album.id);
                          }
                        })
                        .catch(() => {
                          props.onSelectAlbum(album.id);
                        });
                    }}
                  />
                );
              })}
            </div>
            <div ref={albumsEndRef} aria-hidden="true" />
          </>
        )}
      </div>
    );
  })();

  return (
    <TabPanelTransition
      activeKey={props.selectedAlbumId ?? 'grid'}
      direction={
        props.selectedAlbumId
          ? peekCoverFlightKey() === `album-${props.selectedAlbumId}`
            ? 'fade'
            : 'forward'
          : 'back'
      }
    >
      {activeView}
    </TabPanelTransition>
  );
}
