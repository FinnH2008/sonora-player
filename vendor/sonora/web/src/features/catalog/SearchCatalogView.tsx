import type { AudioQualityFilter, GenreSummary, Track } from '@sonora/core';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { sonoraApi } from '../../client.js';
import { TabPanelTransition } from '../../components/MotionPrimitives.js';
import { CloseIcon, SearchIcon } from '../../components/StudioIcons.js';
import { TrackActionSheet } from '../../components/TrackActionSheet.js';
import {
  EmptyState,
  ErrorState,
  List,
  Skeleton,
  Tabs,
  TrackRow,
  useToast,
} from '../../design-system/components.js';
import { usePlayer } from '../../player/PlayerContext.js';
import {
  addRecentSearch,
  clearRecentSearches,
  loadRecentSearches,
  removeRecentSearch,
} from '../../prefs.js';
import {
  isTrackHiResQuality,
  isTrackLossless,
  isTrackLossy,
} from '../../track-library.js';
import { CoverTile, ShelfHeading } from '../../studio/CatalogParts.js';
import { MOOD_FIELD_BY_ID, MoodTile } from '../../studio/MoodTile.js';
import { localizeCatalogLabel } from '../../utils/i18n.js';
import type { CatalogSharedProps } from './catalogTypes.js';
import { useCatalogLookup } from './useCatalogLookup.js';

type SearchResultTab = 'all' | 'tracks' | 'albums' | 'artists';

const SEARCH_QUALITY_FILTERS: ReadonlyArray<{
  id: '' | AudioQualityFilter;
  label: string;
}> = [
  { id: '', label: 'Alle Qualitäten' },
  { id: 'hires', label: 'Hi-Res' },
  { id: 'lossless', label: 'Lossless' },
  { id: 'lossy', label: 'Komprimiert' },
];

export function SearchCatalogView(
  props: CatalogSharedProps & {
    externalQuery?: string | undefined;
    onExternalQueryChange?: ((next: string) => void) | undefined;
  },
) {
  const player = usePlayer();
  const { pushToast } = useToast();
  const { genres, buildTrackMetaMap } = useCatalogLookup(props.libraryId, {
    includeTracks: false,
  });
  const [localQuery, setLocalQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [resultTab, setResultTab] = useState<SearchResultTab>('all');
  const [qualityFilter, setQualityFilter] = useState<'' | AudioQualityFilter>(
    '',
  );
  const [recentSearches, setRecentSearches] = useState<string[]>(() =>
    loadRecentSearches(),
  );
  const [actionTrack, setActionTrack] = useState<Track | null>(null);
  const [activeGenreIdLoading, setActiveGenreIdLoading] = useState<
    string | null
  >(null);

  const query = props.externalQuery ?? localQuery;
  const setQuery = (next: string) => {
    setLocalQuery(next);
    props.onExternalQueryChange?.(next);
  };

  // Debounce search query (250ms)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(query.trim());
    }, 250);
    return () => {
      window.clearTimeout(timer);
    };
  }, [query]);

  const trimmed = query.trim();

  const searchQuery = useQuery({
    queryKey: ['catalog', 'search', props.libraryId ?? 'all', debouncedQuery],
    queryFn: () => sonoraApi.search(debouncedQuery, 30, props.libraryId),
    enabled: debouncedQuery.length > 0,
  });

  // Record successful searches in local history
  useEffect(() => {
    const data = searchQuery.data;
    if (
      debouncedQuery.length >= 2 &&
      data &&
      data.tracks.length + data.albums.length + data.artists.length > 0
    ) {
      setRecentSearches(addRecentSearch(debouncedQuery));
    }
  }, [debouncedQuery, searchQuery.data]);

  const discoveryQuery = useQuery({
    queryKey: ['catalog', 'discover', 'hubs', props.libraryId ?? 'all'],
    queryFn: () => sonoraApi.getDiscoveryHubs(props.libraryId),
    enabled: trimmed.length === 0,
  });

  const metaByTrackId = useMemo(() => {
    const combined: Track[] = [...(searchQuery.data?.tracks ?? [])];
    for (const hub of discoveryQuery.data?.moodHubs ?? []) {
      combined.push(...hub.tracks);
    }
    return buildTrackMetaMap(combined);
  }, [
    buildTrackMetaMap,
    searchQuery.data?.tracks,
    discoveryQuery.data?.moodHubs,
  ]);

  async function handleLaunchGenreRadio(genre: GenreSummary) {
    setActiveGenreIdLoading(genre.id);
    try {
      const res = await sonoraApi.getGenreRadio(genre.id, 25);
      const radioTracks = res.items.map((it) => it.track);
      if (radioTracks.length > 0) {
        player.playTrackList(radioTracks, 0, buildTrackMetaMap(radioTracks));
        pushToast(
          `Genre-Radio „${genre.name}“ gestartet (${String(radioTracks.length)} Titel)`,
          'success',
        );
      } else {
        setQuery(genre.name);
      }
    } catch {
      setQuery(genre.name);
    } finally {
      setActiveGenreIdLoading(null);
    }
  }

  const results = searchQuery.data;
  const moodHubs = discoveryQuery.data?.moodHubs ?? [];
  const displayedGenres =
    discoveryQuery.data?.genres && discoveryQuery.data.genres.length > 0
      ? discoveryQuery.data.genres
      : genres;

  return (
    <div className="space-y-6">
      <h1 className="sn-title-lg">Suche</h1>

      <div className="relative">
        <label htmlFor="catalog-search-input" className="sr-only">
          Mediathek durchsuchen
        </label>
        <SearchIcon className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-[var(--st-text-2)]" />
        <input
          id="catalog-search-input"
          type="search"
          placeholder="Titel, Album oder Künstler"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
          }}
          className="sn-input h-[52px] w-full rounded-2xl pl-12 pr-12 text-[17px] [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden"
        />
        {query.length > 0 ? (
          <button
            type="button"
            aria-label="Suchfeld leeren"
            onClick={() => {
              setQuery('');
            }}
            className="absolute right-2 top-1/2 -translate-y-1/2 flex h-9 w-9 items-center justify-center rounded-full sn-text-muted hover:text-[var(--sn-text-primary)] hover:bg-[var(--sn-bg-interactive)] transition cursor-pointer"
          >
            <CloseIcon className="w-4 h-4" />
          </button>
        ) : null}
      </div>

      {trimmed.length === 0 ? (
        <div className="space-y-8">
          {/* Letzte Suchanfragen */}
          {recentSearches.length > 0 ? (
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="st-display text-[22px] font-bold">
                  Letzte Suchen
                </h2>
                <button
                  type="button"
                  onClick={() => {
                    setRecentSearches(clearRecentSearches());
                  }}
                  className="text-xs font-medium sn-text-muted hover:text-[var(--sn-text-primary)] transition cursor-pointer"
                >
                  Verlauf leeren
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {recentSearches.map((term) => (
                  <div
                    key={term}
                    className="inline-flex min-h-11 items-center gap-0.5 rounded-full bg-[var(--st-fill)] pl-3 pr-1 text-[14px] font-medium"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setQuery(term);
                        setResultTab('all');
                      }}
                      className="min-h-8 px-1.5 hover:text-brand transition cursor-pointer"
                    >
                      {term}
                    </button>
                    <button
                      type="button"
                      aria-label={`Suchbegriff „${term}“ aus Verlauf entfernen`}
                      onClick={() => {
                        setRecentSearches(removeRecentSearch(term));
                      }}
                      className="inline-flex h-9 w-9 items-center justify-center rounded-full sn-text-muted hover:text-[var(--sn-text-primary)] hover:bg-[var(--sn-bg-interactive)] transition cursor-pointer"
                    >
                      <CloseIcon className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          {moodHubs.length > 0 ? (
            <section>
              <ShelfHeading title="Nach Stimmung" />
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
                {moodHubs.map((hub, idx) => (
                  <MoodTile
                    key={hub.id}
                    index={MOOD_FIELD_BY_ID[hub.id] ?? idx}
                    label={hub.label}
                    detail={`${String(hub.trackCount)} Titel`}
                    disabled={hub.tracks.length === 0}
                    onClick={() => {
                      player.playTrackList(hub.tracks, 0, metaByTrackId);
                      pushToast(`„${hub.label}“ wird abgespielt`, 'success');
                    }}
                  />
                ))}
              </div>
            </section>
          ) : null}

          {displayedGenres.length > 0 ? (
            <section>
              <ShelfHeading title="Genres" />
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
                {displayedGenres.map((genre, idx) => {
                  const isBusy = activeGenreIdLoading === genre.id;
                  return (
                    <MoodTile
                      key={genre.id}
                      index={idx + 3}
                      label={genre.name}
                      detail={
                        isBusy
                          ? 'Startet …'
                          : `${String(genre.trackCount)} Titel`
                      }
                      disabled={isBusy}
                      onClick={() => {
                        void handleLaunchGenreRadio(genre);
                      }}
                    />
                  );
                })}
              </div>
            </section>
          ) : (
            <EmptyState
              title="Mediathek durchsuchen"
              description="Gib oben einen Suchbegriff ein (z. B. Künstler, Album oder Titel), um deine Mediathek in Echtzeit zu durchsuchen."
            />
          )}
        </div>
      ) : searchQuery.isError ? (
        <ErrorState
          title="Suche fehlgeschlagen"
          message={
            searchQuery.error instanceof Error
              ? searchQuery.error.message
              : undefined
          }
          onRetry={() => {
            void searchQuery.refetch();
          }}
        />
      ) : searchQuery.isLoading || debouncedQuery !== trimmed ? (
        <Skeleton variant="row" count={5} />
      ) : results ? (
        results.tracks.length === 0 &&
        results.albums.length === 0 &&
        results.artists.length === 0 ? (
          <EmptyState
            title={`Keine Treffer für „${trimmed}“`}
            description="Versuche einen anderen Suchbegriff oder wähle „Alle Mediatheken“."
            action={{
              label: 'Suche leeren',
              onClick: () => {
                setQuery('');
                setDebouncedQuery('');
              },
            }}
          />
        ) : (
          <div className="space-y-6">
            <Tabs
              ariaLabel="Suchergebnisse filtern"
              activeId={resultTab}
              onChange={(id) => {
                setResultTab(id as SearchResultTab);
              }}
              items={[
                {
                  id: 'all',
                  label: 'Alle',
                  badge: String(
                    results.tracks.length +
                      results.albums.length +
                      results.artists.length,
                  ),
                },
                {
                  id: 'tracks',
                  label: 'Titel',
                  badge: String(results.tracks.length),
                },
                {
                  id: 'albums',
                  label: 'Alben',
                  badge: String(results.albums.length),
                },
                {
                  id: 'artists',
                  label: 'Künstler',
                  badge: String(results.artists.length),
                },
              ]}
            />

            <TabPanelTransition activeKey={resultTab} className="space-y-6">
              {resultTab === 'all' || resultTab === 'tracks'
                ? (() => {
                    const filteredSearchTracks = results.tracks.filter(
                      (track) => {
                        if (qualityFilter === 'hires')
                          return isTrackHiResQuality(track);
                        if (qualityFilter === 'lossless')
                          return isTrackLossless(track);
                        if (qualityFilter === 'lossy')
                          return isTrackLossy(track);
                        return true;
                      },
                    );
                    return (
                      <section className="space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h2 className="sn-title">Titel</h2>
                          {results.tracks.length > 0 ? (
                            <div
                              className="flex max-w-full items-center gap-1.5 overflow-x-auto no-scrollbar pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0"
                              role="group"
                              aria-label="Suchergebnisse nach Audioqualität filtern"
                            >
                              {SEARCH_QUALITY_FILTERS.map((chip) => {
                                const selected = qualityFilter === chip.id;
                                return (
                                  <button
                                    key={chip.id || 'all-search-quality'}
                                    type="button"
                                    aria-pressed={selected}
                                    onClick={() => {
                                      setQualityFilter(chip.id);
                                    }}
                                    className={`sn-filter-pill shrink-0 ${
                                      selected ? 'sn-filter-pill--active' : ''
                                    }`}
                                  >
                                    {chip.label}
                                  </button>
                                );
                              })}
                            </div>
                          ) : null}
                        </div>
                        {filteredSearchTracks.length === 0 ? (
                          <p className="sn-text-muted text-xs">
                            {qualityFilter
                              ? 'Keine passenden Titel in dieser Audioqualität.'
                              : 'Keine passenden Titel.'}
                          </p>
                        ) : (
                          <List ariaLabel="Gefundene Titel">
                            {filteredSearchTracks.map((track, idx) => (
                              <TrackRow
                                key={track.id}
                                index={idx + 1}
                                title={track.title}
                                artist={localizeCatalogLabel(
                                  metaByTrackId[track.id]?.artistCredit ??
                                    'Unbekannter Künstler',
                                )}
                                album={
                                  metaByTrackId[track.id]?.albumTitle
                                    ? localizeCatalogLabel(
                                        metaByTrackId[track.id]?.albumTitle ??
                                          '',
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
                                durationSeconds={Math.max(
                                  1,
                                  Math.round(track.durationMs / 1000),
                                )}
                                codec={track.codec}
                                sampleRateHz={track.sampleRateHz}
                                bitsPerSample={track.bitsPerSample}
                                isHiRes={isTrackHiResQuality(track)}
                                showInlineQualityBadge={Boolean(qualityFilter)}
                                showFormatChip={Boolean(qualityFilter)}
                                isPlaying={
                                  player.currentItem?.track.id === track.id
                                }
                                isFavorite={props.favoriteTrackIds.has(
                                  track.id,
                                )}
                                onPlay={() => {
                                  player.playTrackList(
                                    filteredSearchTracks,
                                    idx,
                                    metaByTrackId,
                                  );
                                }}
                                onToggleFavorite={() => {
                                  props.onToggleFavorite('track', track.id);
                                }}
                                onAddToQueue={() => {
                                  player.enqueue(
                                    track,
                                    metaByTrackId[track.id],
                                  );
                                }}
                                onPlayNext={() => {
                                  player.playNext(
                                    track,
                                    metaByTrackId[track.id],
                                  );
                                }}
                                onOpenMenu={() => {
                                  setActionTrack(track);
                                }}
                              />
                            ))}
                          </List>
                        )}
                      </section>
                    );
                  })()
                : null}

              {resultTab === 'all' || resultTab === 'albums' ? (
                <section className="space-y-3">
                  <h2 className="sn-title">Alben</h2>
                  {results.albums.length === 0 ? (
                    <p className="sn-text-muted text-xs">
                      Keine passenden Alben.
                    </p>
                  ) : (
                    <div className="sn-grid-cards">
                      {results.albums.map((al, idx) => {
                        const displayTitle = localizeCatalogLabel(al.title);
                        return (
                          <CoverTile
                            key={al.id}
                            index={idx}
                            title={displayTitle}
                            subtitle={
                              al.releaseYear ? String(al.releaseYear) : 'Album'
                            }
                            src={
                              al.coverArtPath
                                ? sonoraApi.getCoverUrl(al.id, '256')
                                : null
                            }
                            quality={al.quality}
                            flightKey={`album-${al.id}`}
                            openLabel={`Album ${displayTitle} öffnen`}
                            onOpen={() => {
                              props.onSelectAlbum(al.id);
                            }}
                          />
                        );
                      })}
                    </div>
                  )}
                </section>
              ) : null}

              {resultTab === 'all' || resultTab === 'artists' ? (
                <section className="space-y-3">
                  <h2 className="sn-title">Künstler</h2>
                  {results.artists.length === 0 ? (
                    <p className="sn-text-muted text-xs">
                      Keine passenden Künstler.
                    </p>
                  ) : (
                    <div className="sn-grid-artists">
                      {results.artists.map((ar, idx) => {
                        const displayName = localizeCatalogLabel(ar.name);
                        return (
                          <CoverTile
                            key={ar.id}
                            index={idx}
                            round
                            title={displayName}
                            src={sonoraApi.getCoverUrl(ar.id, '256')}
                            flightKey={`artist-${ar.id}`}
                            openLabel={`Künstler ${displayName} öffnen`}
                            onOpen={() => {
                              props.onSelectArtist(ar.id);
                            }}
                          />
                        );
                      })}
                    </div>
                  )}
                </section>
              ) : null}
            </TabPanelTransition>
          </div>
        )
      ) : null}

      <TrackActionSheet
        track={actionTrack}
        artistCredit={
          actionTrack ? metaByTrackId[actionTrack.id]?.artistCredit : undefined
        }
        albumTitle={
          actionTrack ? metaByTrackId[actionTrack.id]?.albumTitle : undefined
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
    </div>
  );
}
