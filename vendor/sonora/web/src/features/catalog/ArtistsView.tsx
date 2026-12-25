import { useGrowingList } from '../../utils/useGrowingList.js';
import type {
  Album,
  AudioCodec,
  AudioQualityFilter,
  Track,
} from '@sonora/core';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { sonoraApi } from '../../client.js';
import { useCoverFlightTarget } from '../../components/CoverFlight.js';
import {
  MetadataEditorModal,
  type MetadataEditorTarget,
} from '../../components/MetadataEditorModal.js';
import { TabPanelTransition } from '../../components/MotionPrimitives.js';
import {
  EditIcon,
  HeartIcon,
  PlayIcon,
  RadioIcon,
  ShuffleIcon,
} from '../../components/StudioIcons.js';
import { TrackActionSheet } from '../../components/TrackActionSheet.js';
import {
  EmptyState,
  ErrorState,
  List,
  SectionHeader,
  Skeleton,
  TrackRow,
  useToast,
} from '../../design-system/components.js';
import { usePlayer } from '../../player/PlayerContext.js';
import { loadCatalogSortPrefs, saveCatalogSortPrefs } from '../../prefs.js';
import {
  CoverTile,
  DetailHero,
  HeroPlayButton,
  HeroRoundButton,
  Shelf,
} from '../../studio/CatalogParts.js';
import { CatalogToolbar, FilterChips } from '../../studio/CatalogToolbar.js';
import { localizeCatalogLabel } from '../../utils/i18n.js';
import { fetchAllPaginated } from '../../utils/pagination.js';
import type { CatalogSharedProps } from './catalogTypes.js';
import { useCatalogLookup } from './useCatalogLookup.js';

function shuffleItems<T>(items: readonly T[]): T[] {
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

const ARTIST_QUALITY_FILTERS: ReadonlyArray<{
  id: '' | AudioQualityFilter;
  label: string;
}> = [
  { id: '', label: 'Alle' },
  { id: 'hires', label: 'Hi-Res' },
  { id: 'lossless', label: 'Lossless' },
  { id: 'lossy', label: 'Komprimiert' },
];

const ARTIST_SORT_OPTIONS: ReadonlyArray<{
  id: 'alphabetical' | 'recent';
  label: string;
}> = [
  { id: 'alphabetical', label: 'Alphabetisch' },
  { id: 'recent', label: 'Zuletzt hinzugefügt' },
];

export function ArtistsView(
  props: CatalogSharedProps & {
    selectedArtistId: string | null;
    onClearSelectedArtist: () => void;
  },
) {
  const player = usePlayer();
  const { pushToast } = useToast();
  const {
    artists,
    albums,
    isLoading: isCatalogLoading,
    isError: isCatalogError,
    error: catalogError,
    refetch: refetchCatalog,
    buildTrackMetaMap,
  } = useCatalogLookup(props.libraryId, { includeTracks: false });

  const [artistSearch, setArtistSearch] = useState('');
  const [debouncedArtistSearch, setDebouncedArtistSearch] = useState('');
  const [artistSortBy, setArtistSortBy] = useState<'alphabetical' | 'recent'>(
    () =>
      loadCatalogSortPrefs().artistsSort === 'recent'
        ? 'recent'
        : 'alphabetical',
  );
  const [selectedQuality, setSelectedQuality] = useState<
    '' | AudioQualityFilter
  >('');
  const [selectedCodec, setSelectedCodec] = useState<'' | AudioCodec>('');
  const [actionTrack, setActionTrack] = useState<Track | null>(null);
  const [isLaunchingRadio, setIsLaunchingRadio] = useState(false);
  const [metadataTarget, setMetadataTarget] =
    useState<MetadataEditorTarget | null>(null);

  const codecsQuery = useQuery({
    queryKey: ['catalog', 'codecs', props.libraryId ?? 'all'],
    queryFn: () => sonoraApi.listCodecs(props.libraryId),
    staleTime: 60_000,
  });
  const availableCodecs = codecsQuery.data?.codecs ?? [];

  // Debounce artistSearch (250ms)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedArtistSearch(artistSearch.trim());
    }, 250);
    return () => {
      window.clearTimeout(timer);
    };
  }, [artistSearch]);

  const albumCountByArtistId = useMemo(() => {
    const map = new Map<string, number>();
    for (const { albumArtistId } of albums) {
      if (albumArtistId) {
        map.set(albumArtistId, (map.get(albumArtistId) ?? 0) + 1);
      }
    }
    return map;
  }, [albums]);

  const isDefaultFilterState =
    !debouncedArtistSearch &&
    artistSortBy === 'alphabetical' &&
    !selectedQuality &&
    !selectedCodec;

  const filteredArtistsQuery = useQuery({
    queryKey: [
      'catalog',
      'artists',
      props.libraryId ?? 'all',
      {
        q: debouncedArtistSearch,
        sortBy: artistSortBy,
        quality: selectedQuality || null,
        codec: selectedCodec || null,
      },
    ],
    queryFn: () =>
      fetchAllPaginated((cursor) =>
        sonoraApi.listArtists({
          limit: 100,
          cursor,
          libraryId: props.libraryId,
          q: debouncedArtistSearch || undefined,
          quality: selectedQuality || undefined,
          codec: selectedCodec || undefined,
          sortBy: artistSortBy,
        }),
      ),
    enabled: !isDefaultFilterState,
  });

  const artistDetailQuery = useQuery({
    queryKey: ['catalog', 'artist', props.selectedArtistId],
    queryFn: () =>
      props.selectedArtistId
        ? sonoraApi.getArtist(props.selectedArtistId)
        : Promise.resolve(null),
    enabled: Boolean(props.selectedArtistId),
  });

  const detailCoverRef = useCoverFlightTarget<HTMLDivElement>(
    props.selectedArtistId && artistDetailQuery.data
      ? `artist-${props.selectedArtistId}`
      : null,
  );

  const similarArtistsQuery = useQuery({
    queryKey: ['catalog', 'artist', 'similar', props.selectedArtistId],
    queryFn: () =>
      props.selectedArtistId
        ? sonoraApi.getSimilarArtists(props.selectedArtistId, 8)
        : Promise.resolve(null),
    enabled: Boolean(props.selectedArtistId),
  });

  const rawDisplayedArtists = isDefaultFilterState
    ? artists
    : (filteredArtistsQuery.data?.items ?? []);
  const displayedArtists = useMemo(
    () =>
      rawDisplayedArtists.map((ar) => ({
        ...ar,
        name: localizeCatalogLabel(ar.name),
      })),
    [rawDisplayedArtists],
  );

  async function handleStartArtistRadio(artistId: string, artistName: string) {
    setIsLaunchingRadio(true);
    try {
      const radio = await sonoraApi.getArtistRadio(artistId, 25);
      const radioTracks = radio.items.map((it) => it.track);
      if (radioTracks.length > 0) {
        player.playTrackList(radioTracks, 0, buildTrackMetaMap(radioTracks));
        pushToast(
          `Künstler-Radio gestartet: „${artistName}“ (${String(radioTracks.length)} Titel)`,
          'success',
        );
      } else {
        pushToast('Keine passenden Radio-Titel gefunden', 'info');
      }
    } catch (err) {
      pushToast(
        err instanceof Error
          ? err.message
          : 'Künstler-Radio konnte nicht gestartet werden',
        'danger',
      );
    } finally {
      setIsLaunchingRadio(false);
    }
  }

  const { visible: visibleArtists, endRef: artistsEndRef } = useGrowingList(
    displayedArtists,
    [
      'artists',
      props.libraryId,
      debouncedArtistSearch,
      artistSortBy,
      selectedQuality,
      selectedCodec,
    ].join('|'),
  );

  const activeView = (() => {
    if (props.selectedArtistId && artistDetailQuery.isLoading) {
      return (
        <div className="space-y-8">
          <div className="flex items-center gap-5">
            <Skeleton className="w-28 h-28 sm:w-36 sm:h-36 rounded-full shrink-0" />
            <div className="flex-1 space-y-3">
              <Skeleton variant="title" />
              <Skeleton variant="line" count={2} />
            </div>
          </div>
          <Skeleton variant="row" count={5} />
        </div>
      );
    }

    if (props.selectedArtistId && artistDetailQuery.isError) {
      return (
        <div className="space-y-4">
          <ErrorState
            title="Künstler konnte nicht geladen werden"
            message={
              artistDetailQuery.error instanceof Error
                ? artistDetailQuery.error.message
                : undefined
            }
            onRetry={() => {
              void artistDetailQuery.refetch();
            }}
          />
        </div>
      );
    }

    if (props.selectedArtistId && artistDetailQuery.data) {
      const {
        artist,
        albums: artistAlbums,
        tracks: artistTracks,
      } = artistDetailQuery.data;
      const metaByTrackId = buildTrackMetaMap(artistTracks);
      const displayName = localizeCatalogLabel(artist.name);
      const isFav = props.favoriteArtistIds.has(artist.id);
      const similarItems = similarArtistsQuery.data?.items ?? [];

      // Group discography by releaseType
      const studioAlbums: Album[] = [];
      const epsAndSingles: Album[] = [];
      const liveAndCompilations: Album[] = [];
      for (const al of artistAlbums) {
        const rt =
          al.releaseType ?? (al.isCompilation ? 'compilation' : 'album');
        if (rt === 'ep' || rt === 'single') {
          epsAndSingles.push(al);
        } else if (
          rt === 'live' ||
          rt === 'compilation' ||
          rt === 'soundtrack'
        ) {
          liveAndCompilations.push(al);
        } else {
          studioAlbums.push(al);
        }
      }

      const discographySections: Array<{
        id: string;
        title: string;
        items: Album[];
      }> = [
        { id: 'albums', title: 'Alben', items: studioAlbums },
        { id: 'eps', title: 'EPs & Singles', items: epsAndSingles },
        {
          id: 'live',
          title: 'Live, Soundtracks & Compilations',
          items: liveAndCompilations,
        },
      ].filter((sec) => sec.items.length > 0);

      return (
        <div className="space-y-8">
          <DetailHero
            title={displayName}
            coverSubtitle="Künstler"
            coverSrc={sonoraApi.getCoverUrl(artist.id, '512')}
            coverRef={detailCoverRef}
            round
            meta={`${String(artistAlbums.length)} ${artistAlbums.length === 1 ? 'Album' : 'Alben'} · ${String(artistTracks.length)} Titel`}
            actions={
              <>
                <HeroPlayButton
                  label="Abspielen"
                  icon={<PlayIcon className="h-4 w-4 shrink-0" />}
                  disabled={artistTracks.length === 0}
                  onClick={() => {
                    player.playTrackList(artistTracks, 0, metaByTrackId);
                  }}
                />
                <HeroRoundButton
                  label="Zufällig abspielen"
                  disabled={artistTracks.length === 0}
                  onClick={() => {
                    player.playTrackList(
                      shuffleItems(artistTracks),
                      0,
                      metaByTrackId,
                    );
                  }}
                >
                  <ShuffleIcon className="h-5 w-5" />
                </HeroRoundButton>
                <HeroRoundButton
                  label={
                    isLaunchingRadio
                      ? 'Künstler-Radio startet …'
                      : 'Künstler-Radio starten'
                  }
                  disabled={isLaunchingRadio || artistTracks.length === 0}
                  onClick={() => {
                    void handleStartArtistRadio(artist.id, displayName);
                  }}
                >
                  <RadioIcon className="h-5 w-5" />
                </HeroRoundButton>
                <HeroRoundButton
                  label={isFav ? 'Aus Favoriten entfernen' : 'Zu Favoriten'}
                  active={isFav}
                  onClick={() => {
                    props.onToggleFavorite('artist', artist.id);
                  }}
                >
                  <HeartIcon
                    filled={isFav}
                    className={`h-5 w-5 ${isFav ? 'sn-heart-pop' : ''}`}
                  />
                </HeroRoundButton>
                {props.isAdmin ? (
                  <HeroRoundButton
                    label="Metadaten bearbeiten"
                    onClick={() => {
                      setMetadataTarget({ kind: 'artist', artist });
                    }}
                  >
                    <EditIcon className="h-5 w-5" />
                  </HeroRoundButton>
                ) : null}
              </>
            }
          >
            {artist.bio ? (
              <p className="mx-auto mt-3 line-clamp-4 max-w-2xl text-[14px] leading-relaxed text-[var(--st-text-2)] sm:mx-0">
                {artist.bio}
              </p>
            ) : null}
            {artist.imageAttribution ? (
              <p className="mt-1.5 truncate text-[12px] text-[var(--st-text-3)]">
                Foto: {artist.imageAttribution}
              </p>
            ) : null}
          </DetailHero>

          {/* Top-Titel */}
          {artistTracks.length > 0 ? (
            <section className="space-y-3">
              <SectionHeader title="Top-Titel" />
              <List ariaLabel={`Titel von ${displayName}`}>
                {artistTracks.map((track, idx) => (
                  <TrackRow
                    key={track.id}
                    index={idx + 1}
                    title={track.title}
                    artist={displayName}
                    album={
                      metaByTrackId[track.id]?.albumTitle
                        ? localizeCatalogLabel(
                            metaByTrackId[track.id]?.albumTitle ?? '',
                          )
                        : undefined
                    }
                    coverSrc={
                      track.coverArtPath
                        ? sonoraApi.getCoverUrl(
                            track.albumId ?? track.id,
                            '128',
                          )
                        : null
                    }
                    codec={track.codec}
                    sampleRateHz={track.sampleRateHz}
                    bitsPerSample={track.bitsPerSample}
                    durationSeconds={Math.max(
                      1,
                      Math.round(track.durationMs / 1000),
                    )}
                    showInlineQualityBadge={false}
                    showFormatChip={false}
                    isPlaying={player.currentItem?.track.id === track.id}
                    isFavorite={props.favoriteTrackIds.has(track.id)}
                    onPlay={() => {
                      player.playTrackList(artistTracks, idx, metaByTrackId);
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
                ))}
              </List>
            </section>
          ) : null}

          {discographySections.map((section) => (
            <Shelf key={section.id} title={section.title}>
              {section.items.map((al, idx) => {
                const displayAlbumTitle = localizeCatalogLabel(al.title);
                return (
                  <CoverTile
                    key={al.id}
                    index={idx}
                    glow
                    title={displayAlbumTitle}
                    subtitle={al.releaseYear ? String(al.releaseYear) : 'Album'}
                    src={
                      al.coverArtPath
                        ? sonoraApi.getCoverUrl(al.id, '256')
                        : null
                    }
                    isPlaying={player.currentItem?.track.albumId === al.id}
                    quality={al.quality}
                    flightKey={`album-${al.id}`}
                    openLabel={`Album ${displayAlbumTitle} öffnen`}
                    onOpen={() => {
                      props.onSelectAlbum(al.id);
                    }}
                  />
                );
              })}
            </Shelf>
          ))}

          {similarItems.length > 0 ? (
            <Shelf title="Ähnliche Künstler">
              {similarItems.map((item, idx) => {
                const simName = localizeCatalogLabel(item.artist.name);
                return (
                  <CoverTile
                    key={item.artist.id}
                    index={idx}
                    round
                    title={simName}
                    subtitle={`${String(item.trackCount)} Titel`}
                    src={sonoraApi.getCoverUrl(item.artist.id, '256')}
                    flightKey={`artist-${item.artist.id}`}
                    openLabel={`Künstler ${simName} öffnen`}
                    onOpen={() => {
                      props.onSelectArtist(item.artist.id);
                    }}
                  />
                );
              })}
            </Shelf>
          ) : null}

          <TrackActionSheet
            track={actionTrack}
            artistCredit={displayName}
            albumTitle={
              actionTrack
                ? metaByTrackId[actionTrack.id]?.albumTitle
                : undefined
            }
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
              void artistDetailQuery.refetch();
            }}
          />
        </div>
      );
    }

    const isErrorState = isDefaultFilterState
      ? isCatalogError
      : filteredArtistsQuery.isError;
    const activeError = isDefaultFilterState
      ? catalogError
      : filteredArtistsQuery.error;
    const isLoadingState = isDefaultFilterState
      ? isCatalogLoading && artists.length === 0
      : filteredArtistsQuery.isLoading && displayedArtists.length === 0;

    return (
      <div className="space-y-7">
        <div className="space-y-4">
          <div>
            <h1 className="sn-title-lg">Künstler</h1>
            <p className="st-tabular mt-1 text-[14px] text-[var(--st-text-2)]">
              {String(displayedArtists.length)} Künstler
            </p>
          </div>
          <CatalogToolbar
            searchLabel="Künstler filtern"
            placeholder="Name"
            query={artistSearch}
            onQueryChange={setArtistSearch}
            sortLabel="Künstler sortieren"
            sortValue={artistSortBy}
            sortOptions={ARTIST_SORT_OPTIONS}
            onSortChange={(next) => {
              setArtistSortBy(next);
              saveCatalogSortPrefs({ artistsSort: next });
            }}
            activeFilterCount={
              [selectedQuality, selectedCodec].filter(Boolean).length
            }
            onReset={() => {
              setSelectedQuality('');
              setSelectedCodec('');
              setArtistSearch('');
              setDebouncedArtistSearch('');
            }}
          >
            <FilterChips
              label="Audioqualität"
              options={ARTIST_QUALITY_FILTERS}
              value={selectedQuality}
              onChange={setSelectedQuality}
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
          </CatalogToolbar>
        </div>

        {isErrorState ? (
          <ErrorState
            title="Künstler konnten nicht geladen werden"
            message={
              activeError instanceof Error ? activeError.message : undefined
            }
            onRetry={() => {
              if (isDefaultFilterState) {
                refetchCatalog();
              } else {
                void filteredArtistsQuery.refetch();
              }
            }}
          />
        ) : isLoadingState ? (
          <div className="sn-grid-artists">
            <Skeleton className="aspect-square w-full rounded-full" />
            <Skeleton className="aspect-square w-full rounded-full" />
            <Skeleton className="aspect-square w-full rounded-full" />
            <Skeleton className="aspect-square w-full rounded-full" />
          </div>
        ) : displayedArtists.length === 0 ? (
          <EmptyState
            title={
              debouncedArtistSearch
                ? 'Keine passenden Künstler gefunden'
                : 'Noch keine Künstler in der Mediathek'
            }
            description={
              debouncedArtistSearch
                ? 'Passe den Suchbegriff an oder wechsle die aktive Mediathek.'
                : 'Scanne deine Mediathek oder binde unter „Verwaltung“ einen Musikordner ein.'
            }
            action={
              debouncedArtistSearch
                ? {
                    label: 'Filter zurücksetzen',
                    onClick: () => {
                      setArtistSearch('');
                      setDebouncedArtistSearch('');
                    },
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
            <div className="sn-grid-artists">
              {visibleArtists.map((artist, idx) => {
                const albumCount = albumCountByArtistId.get(artist.id) ?? 0;
                const countsLabel =
                  albumCount === 0
                    ? 'Künstler'
                    : `${String(albumCount)} ${albumCount === 1 ? 'Album' : 'Alben'}`;

                return (
                  <CoverTile
                    key={artist.id}
                    index={idx}
                    round
                    title={artist.name}
                    subtitle={countsLabel}
                    src={sonoraApi.getCoverUrl(artist.id, '256')}
                    flightKey={`artist-${artist.id}`}
                    openLabel={`Künstler ${artist.name} öffnen`}
                    onOpen={() => {
                      props.onSelectArtist(artist.id);
                    }}
                  />
                );
              })}
            </div>
            <div ref={artistsEndRef} aria-hidden="true" />
          </>
        )}
      </div>
    );
  })();

  return (
    <TabPanelTransition
      activeKey={props.selectedArtistId ?? 'grid'}
      direction={props.selectedArtistId ? 'forward' : 'back'}
    >
      {activeView}
    </TabPanelTransition>
  );
}
