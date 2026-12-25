import { SheetAction } from '../design-system/Sheet.js';
import type { Playlist, Track } from '@sonora/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { sonoraApi } from '../client.js';
import {
  Button,
  Cover,
  Disclosure,
  Input,
  SegmentedControl,
  Sheet,
  Skeleton,
  useToast,
} from '../design-system/components.js';
import { formatDurationSeconds } from '../design-system/theme.js';
import {
  cacheTrackOffline,
  isOfflineCacheSupported,
  listOfflineTrackIds,
  removeTrackOffline,
} from '../player/offline-cache.js';
import { usePlayer } from '../player/PlayerContext.js';
import { ShareSheet, type ShareSubject } from '../features/share/ShareSheet.js';
import { ShareIcon } from '../studio/icons.js';
import {
  getLocalizedAudioPresetMeta,
  translateMusicalKeyDe,
} from '../utils/i18n.js';
import { MetadataEditorModal } from './MetadataEditorModal.js';
import {
  CheckCircleIcon,
  DiscIcon,
  DownloadIcon,
  EditIcon,
  HeartIcon,
  PlayIcon,
  PlusIcon,
  QueueListIcon,
  RadioIcon,
  SparklesIcon,
  StarIcon,
} from './StudioIcons.js';
import { isStandalone } from '../utils/app-features.js';

export type TrackActionSheetSection =
  'actions' | 'playlist' | 'collection' | 'dna' | 'export';

export interface TrackActionSheetProps {
  track: Track | null;
  artistCredit?: string | undefined;
  albumTitle?: string | undefined;
  playlists: readonly Playlist[];
  isFavorite: boolean;
  isAdmin?: boolean | undefined;
  metaByTrackId?:
    Record<string, { artistCredit?: string; albumTitle?: string }> | undefined;
  initialSection?: TrackActionSheetSection | undefined;
  onClose: () => void;
  onToggleFavorite: (trackId: string) => void;
  onAddTrackToPlaylist: (playlistId: string, trackId: string) => void;
  onSelectAlbum?: ((albumId: string) => void) | undefined;
  onSelectArtist?: ((artistId: string) => void) | undefined;
}

const EXPORT_FORMATS = ['mp3', 'flac', 'wav', 'opus', 'aac'] as const;
type ExportFormat = (typeof EXPORT_FORMATS)[number];

function formatTrackTechnicalSummary(track: Track): string {
  const parts: string[] = [track.codec.toUpperCase()];
  if (track.sampleRateHz && track.sampleRateHz > 0) {
    const khz = Math.round(track.sampleRateHz / 100) / 10;
    parts.push(`${String(khz)} kHz`);
  }
  if (track.bitsPerSample && track.bitsPerSample > 0) {
    parts.push(`${String(track.bitsPerSample)} Bit`);
  }
  if (track.bitrateKbps && track.bitrateKbps > 0) {
    parts.push(`${String(Math.round(track.bitrateKbps))} kbps`);
  }
  parts.push(formatDurationSeconds(Math.round(track.durationMs / 1000)));
  return parts.join(' · ');
}

export function TrackActionSheet({
  track,
  artistCredit = 'Unbekannter Künstler',
  albumTitle = 'Unbekanntes Album',
  playlists,
  isFavorite,
  isAdmin,
  metaByTrackId,
  initialSection = 'actions',
  onClose,
  onToggleFavorite,
  onAddTrackToPlaylist,
  onSelectAlbum,
  onSelectArtist,
}: TrackActionSheetProps) {
  const player = usePlayer();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const cachedBootstrap = queryClient.getQueryData<{
    user?: { roleName?: string } | null;
  }>(['auth', 'bootstrap']);
  const effectiveIsAdmin =
    isAdmin ?? cachedBootstrap?.user?.roleName === 'admin';

  const [playlistOpen, setPlaylistOpen] = useState(
    initialSection === 'playlist',
  );
  const [playlistQuery, setPlaylistQuery] = useState('');
  const [collectionOpen, setCollectionOpen] = useState(
    initialSection === 'collection',
  );
  const [dnaOpen, setDnaOpen] = useState(initialSection === 'dna');
  const [exportOpen, setExportOpen] = useState(initialSection === 'export');
  const [exportFormat, setExportFormat] = useState<ExportFormat>('mp3');
  const [isLaunchingRadio, setIsLaunchingRadio] = useState(false);
  const [savingRating, setSavingRating] = useState(false);
  const [isCachingOffline, setIsCachingOffline] = useState(false);
  const [isOfflineCached, setIsOfflineCached] = useState(false);
  const [addingCollectionId, setAddingCollectionId] = useState<string | null>(
    null,
  );
  const [shareSubject, setShareSubject] = useState<ShareSubject | null>(null);
  const [metadataEditorOpen, setMetadataEditorOpen] = useState(false);

  useEffect(() => {
    setPlaylistOpen(initialSection === 'playlist');
    setCollectionOpen(initialSection === 'collection');
    setDnaOpen(initialSection === 'dna');
    setExportOpen(initialSection === 'export');
    setPlaylistQuery('');
  }, [track?.id, initialSection]);

  useEffect(() => {
    if (!track || !isOfflineCacheSupported()) {
      setIsOfflineCached(false);
      return;
    }
    let cancelled = false;
    void listOfflineTrackIds().then((ids) => {
      if (!cancelled) {
        setIsOfflineCached(ids.has(track.id));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [track]);

  const ratingsQuery = useQuery({
    queryKey: ['ratings'],
    queryFn: () => sonoraApi.listUserRatings(),
    enabled: Boolean(track),
    staleTime: 60_000,
  });

  const collectionsQuery = useQuery({
    queryKey: ['collections'],
    queryFn: () => sonoraApi.listCollections(),
    enabled: Boolean(track) && collectionOpen,
  });

  const similarQuery = useQuery({
    queryKey: ['catalog', 'similar', track?.id],
    queryFn: () =>
      track ? sonoraApi.getSimilarTracks(track.id, 10) : Promise.resolve(null),
    enabled: Boolean(track) && dnaOpen,
  });

  const currentRating = useMemo(() => {
    if (!track || !ratingsQuery.data) return null;
    const match = ratingsQuery.data.ratings.find((r) => r.trackId === track.id);
    return match?.rating ?? null;
  }, [ratingsQuery.data, track]);

  const filteredPlaylists = useMemo(() => {
    const q = playlistQuery.trim().toLowerCase();
    if (!q) return playlists;
    return playlists.filter((pl) => pl.name.toLowerCase().includes(q));
  }, [playlists, playlistQuery]);

  if (!track) {
    // Das Teilen-Blatt löst dieses Menü ab, statt darüber zu liegen.
    return (
      <ShareSheet
        subject={shareSubject}
        onClose={() => {
          setShareSubject(null);
        }}
      />
    );
  }

  const activeTrack = track;
  const trackMeta = { artistCredit, albumTitle };
  const coverUrl = activeTrack.coverArtPath
    ? sonoraApi.getCoverUrl(activeTrack.albumId ?? activeTrack.id, '256')
    : null;
  const similarData = similarQuery.data;
  const seedFeatures = similarData?.seedFeatures ?? null;
  const similarItems = similarData?.items ?? [];
  const collections = collectionsQuery.data?.collections ?? [];

  const activeEffectName = player.activeCustomPresetId
    ? player.activePreset.name
    : getLocalizedAudioPresetMeta(player.activePreset.presetId).name;

  async function handleRateTrack(stars: number | null) {
    setSavingRating(true);
    try {
      await sonoraApi.setTrackRating(activeTrack.id, stars);
      await queryClient.invalidateQueries({ queryKey: ['ratings'] });
      pushToast(
        stars
          ? `„${activeTrack.title}“ mit ${String(stars)} Sternen bewertet`
          : `Bewertung für „${activeTrack.title}“ entfernt`,
        'success',
      );
    } catch (err) {
      pushToast(
        err instanceof Error
          ? err.message
          : 'Bewertung konnte nicht gespeichert werden',
        'danger',
      );
    } finally {
      setSavingRating(false);
    }
  }

  async function handleLaunchRadio() {
    setIsLaunchingRadio(true);
    try {
      const radio = await sonoraApi.getTrackRadio(activeTrack.id, 25);
      const radioTracks = radio.items.map((it) => it.track);
      if (radioTracks.length > 0) {
        player.playTrackList(radioTracks, 0, metaByTrackId);
        pushToast(
          `Titel-Radio gestartet (${String(radioTracks.length)} Titel)`,
          'success',
        );
        onClose();
      } else {
        pushToast('Keine passenden Radio-Titel gefunden', 'info');
      }
    } catch (err) {
      pushToast(
        err instanceof Error
          ? err.message
          : 'Titel-Radio konnte nicht gestartet werden',
        'danger',
      );
    } finally {
      setIsLaunchingRadio(false);
    }
  }

  async function handleToggleOfflineCache() {
    if (!isOfflineCacheSupported()) {
      pushToast(
        'Offline-Speicher wird in dieser Browser-Umgebung nicht unterstützt',
        'info',
      );
      return;
    }
    setIsCachingOffline(true);
    try {
      if (isOfflineCached) {
        await removeTrackOffline(activeTrack.id);
        setIsOfflineCached(false);
        pushToast(
          `„${activeTrack.title}“ aus dem Offline-Speicher entfernt`,
          'info',
        );
      } else {
        const streamUrl = sonoraApi.getStreamUrl(activeTrack.id, {
          format: player.streamFormat,
        });
        const ok = await cacheTrackOffline(
          activeTrack.id,
          streamUrl,
          coverUrl ?? undefined,
        );
        if (ok) {
          setIsOfflineCached(true);
          pushToast(
            `„${activeTrack.title}“ ist jetzt offline verfügbar`,
            'success',
          );
        } else {
          pushToast('Offline-Speicherung fehlgeschlagen', 'danger');
        }
      }
    } finally {
      setIsCachingOffline(false);
    }
  }

  async function handleAddToCollection(
    collectionId: string,
    collectionName: string,
  ) {
    setAddingCollectionId(collectionId);
    try {
      await sonoraApi.addCollectionItem(collectionId, {
        entityType: 'track',
        entityId: activeTrack.id,
      });
      await queryClient.invalidateQueries({ queryKey: ['collections'] });
      pushToast(
        `„${activeTrack.title}“ zu Sammlung „${collectionName}“ hinzugefügt`,
        'success',
      );
    } catch (err) {
      pushToast(
        err instanceof Error
          ? err.message
          : 'Konnte nicht zur Sammlung hinzugefügt werden',
        'danger',
      );
    } finally {
      setAddingCollectionId(null);
    }
  }

  const keyLabel = translateMusicalKeyDe(
    seedFeatures?.musicalKey,
    seedFeatures?.musicalScale,
  );

  return (
    <>
      <Sheet open={Boolean(track)} onClose={onClose} title={activeTrack.title}>
        <div className="space-y-5">
          {/* Frameless Track Header & Technical Specifications */}
          <div className="flex items-center gap-4 pb-1">
            <Cover
              title={albumTitle}
              subtitle={artistCredit}
              src={coverUrl}
              size="md"
            />
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-[var(--sn-text-secondary)]">
                {onSelectArtist && activeTrack.primaryArtistId ? (
                  <button
                    type="button"
                    onClick={() => {
                      if (activeTrack.primaryArtistId) {
                        onSelectArtist(activeTrack.primaryArtistId);
                        onClose();
                      }
                    }}
                    className="font-semibold text-[var(--sn-text-primary)] underline-offset-2 hover:underline cursor-pointer truncate"
                  >
                    {artistCredit}
                  </button>
                ) : (
                  <span className="font-semibold text-[var(--sn-text-primary)] truncate">
                    {artistCredit}
                  </span>
                )}
                <span aria-hidden="true">·</span>
                {onSelectAlbum && activeTrack.albumId ? (
                  <button
                    type="button"
                    onClick={() => {
                      if (activeTrack.albumId) {
                        onSelectAlbum(activeTrack.albumId);
                        onClose();
                      }
                    }}
                    className="inline-flex items-center gap-1 font-medium text-studio-muted hover:text-[var(--sn-text-primary)] underline-offset-2 hover:underline cursor-pointer truncate"
                  >
                    <DiscIcon className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{albumTitle}</span>
                  </button>
                ) : (
                  <span className="truncate text-studio-muted">
                    {albumTitle}
                  </span>
                )}
              </div>
              <p className="sn-tabular text-xs text-studio-muted">
                {formatTrackTechnicalSummary(activeTrack)}
              </p>
            </div>
          </div>

          <div>
            <SheetAction
              icon={<PlayIcon className="h-5 w-5" />}
              label="Als Nächstes abspielen"
              onClick={() => {
                player.playNext(activeTrack, trackMeta);
                onClose();
              }}
            />
            <SheetAction
              icon={<QueueListIcon className="h-5 w-5" />}
              label="Zur Warteschlange hinzufügen"
              onClick={() => {
                player.enqueue(activeTrack, trackMeta);
                onClose();
              }}
            />
            <SheetAction
              icon={<RadioIcon className="h-5 w-5" />}
              label={
                isLaunchingRadio ? 'Radio startet …' : 'Radio zu diesem Titel'
              }
              disabled={isLaunchingRadio}
              onClick={() => {
                void handleLaunchRadio();
              }}
            />
            <SheetAction
              icon={
                <HeartIcon
                  filled={isFavorite}
                  className={`h-5 w-5 ${isFavorite ? 'sn-heart-pop text-[var(--st-accent)]' : ''}`}
                />
              }
              label={isFavorite ? 'Aus Favoriten entfernen' : 'Zu Favoriten'}
              onClick={() => {
                onToggleFavorite(activeTrack.id);
              }}
            />
            {isStandalone() ? null : (
              <SheetAction
                icon={
                  <CheckCircleIcon
                    className={`h-5 w-5 ${
                      isOfflineCached ? 'text-[var(--sn-success)]' : ''
                    }`}
                  />
                }
                label={
                  isCachingOffline
                    ? 'Wird offline gespeichert …'
                    : isOfflineCached
                      ? 'Offline gespeichert'
                      : 'Offline verfügbar machen'
                }
                disabled={isCachingOffline}
                onClick={() => {
                  void handleToggleOfflineCache();
                }}
              />
            )}
            <SheetAction
              icon={<ShareIcon size={20} />}
              label="Als Karte teilen"
              onClick={() => {
                setShareSubject({
                  kind: 'track',
                  track: activeTrack,
                  artist: artistCredit,
                });
                onClose();
              }}
            />
            {isStandalone() ? null : (
              <SheetAction
                icon={<DownloadIcon className="h-5 w-5" />}
                label="Original-Datei herunterladen"
                href={sonoraApi.getDownloadUrl(activeTrack.id)}
                onClick={onClose}
              />
            )}
            {effectiveIsAdmin ? (
              <SheetAction
                icon={<EditIcon className="h-5 w-5" />}
                label="Metadaten bearbeiten"
                onClick={() => {
                  setMetadataEditorOpen(true);
                }}
              />
            ) : null}
          </div>

          {/* Quiet Inline 1-5 Star Rating */}
          <section
            aria-label="Bewertung"
            className="border-t border-[var(--st-hairline)] pt-4"
          >
            <h3 className="px-2 text-[15px] font-medium">Bewertung</h3>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-0.5">
                {[1, 2, 3, 4, 5].map((star) => {
                  const filled = (currentRating ?? 0) >= star;
                  const selected = currentRating === star;
                  return (
                    <button
                      key={star}
                      type="button"
                      disabled={savingRating}
                      aria-label={`${String(star)} von 5 Sternen vergeben`}
                      aria-pressed={selected}
                      onClick={() => {
                        void handleRateTrack(selected ? null : star);
                      }}
                      className={`inline-flex h-11 w-11 items-center justify-center rounded-full transition hover:bg-[var(--sn-bg-interactive)] cursor-pointer disabled:opacity-50 ${
                        filled ? 'text-brand' : 'text-studio-muted'
                      }`}
                    >
                      <StarIcon filled={filled} className="w-5 h-5" />
                    </button>
                  );
                })}
              </div>
              {currentRating !== null ? (
                <Button
                  variant="ghost"
                  disabled={savingRating}
                  onClick={() => {
                    void handleRateTrack(null);
                  }}
                >
                  Zurücksetzen
                </Button>
              ) : (
                <span className="text-xs text-studio-muted pr-1">
                  Ohne Wertung
                </span>
              )}
            </div>
          </section>

          <div>
            {/* Progressive Section 1: Add to Playlist */}
            <Disclosure
              title="Zu Playlist hinzufügen"
              summary={
                playlists.length > 0
                  ? `${String(playlists.length)} eigene Playlists verfügbar`
                  : 'Noch keine Playlist angelegt'
              }
              open={playlistOpen}
              onOpenChange={setPlaylistOpen}
            >
              {playlists.length === 0 ? (
                <p className="text-xs text-studio-muted">
                  Erstelle zuerst eine Playlist im Bereich „Playlists“, um
                  diesen Titel dort abzulegen.
                </p>
              ) : (
                <div className="space-y-3">
                  {playlists.length > 4 ? (
                    <Input
                      label="Playlist filtern"
                      placeholder="Playlist-Name eingeben…"
                      value={playlistQuery}
                      onChange={(e) => {
                        setPlaylistQuery(e.target.value);
                      }}
                    />
                  ) : null}
                  {filteredPlaylists.length === 0 ? (
                    <p className="text-xs text-studio-muted">
                      Keine passende Playlist gefunden.
                    </p>
                  ) : (
                    <div className="max-h-56 overflow-y-auto">
                      {filteredPlaylists.map((pl) => (
                        <SheetAction
                          key={pl.id}
                          icon={<PlusIcon className="h-5 w-5" />}
                          label={pl.name}
                          hint={pl.description ?? undefined}
                          onClick={() => {
                            onAddTrackToPlaylist(pl.id, activeTrack.id);
                            onClose();
                          }}
                        />
                      ))}
                    </div>
                  )}
                </div>
              )}
            </Disclosure>

            {/* Progressive Section 2: Add to Curated Collection */}
            <Disclosure
              title="Zu Sammlung hinzufügen"
              summary="Kuratierte Themen- & Alben-Sammlungen"
              open={collectionOpen}
              onOpenChange={setCollectionOpen}
            >
              {collectionsQuery.isLoading ? (
                <Skeleton className="h-16 w-full" />
              ) : collections.length === 0 ? (
                <p className="text-xs text-studio-muted">
                  Noch keine Sammlung vorhanden. Lege im Bereich „Sammlungen“
                  eine neue kuratierte Sammlung an.
                </p>
              ) : (
                <div className="max-h-56 overflow-y-auto">
                  {collections.map((col) => (
                    <SheetAction
                      key={col.id}
                      icon={<PlusIcon className="h-5 w-5" />}
                      label={col.name}
                      hint={
                        addingCollectionId === col.id
                          ? 'Wird hinzugefügt …'
                          : (col.description ?? undefined)
                      }
                      disabled={addingCollectionId === col.id}
                      onClick={() => {
                        void handleAddToCollection(col.id, col.name);
                      }}
                    />
                  ))}
                </div>
              )}
            </Disclosure>

            {/* Progressive Section 3: Audio-DNA & Similar Tracks */}
            <Disclosure
              title="Audio-DNA & ähnliche Titel"
              summary="Tempo, Tonart, Klangmerkmale & Ähnlichkeits-Mix"
              open={dnaOpen}
              onOpenChange={setDnaOpen}
            >
              {similarQuery.isLoading ? (
                <div className="space-y-2">
                  <Skeleton className="h-20 w-full" />
                  <Skeleton className="h-14 w-full" />
                </div>
              ) : (
                <div className="space-y-4">
                  {seedFeatures ? (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <div className="rounded-xl border border-[var(--sn-border-subtle)] p-2.5">
                        <p className="text-[11px] text-studio-muted">Tempo</p>
                        <p className="sn-tabular text-sm font-bold text-[var(--sn-text-primary)]">
                          {seedFeatures.bpm
                            ? `${String(Math.round(seedFeatures.bpm))} BPM`
                            : '—'}
                        </p>
                      </div>
                      <div className="rounded-xl border border-[var(--sn-border-subtle)] p-2.5">
                        <p className="text-[11px] text-studio-muted">Tonart</p>
                        <p className="sn-tabular text-sm font-bold text-[var(--sn-text-primary)]">
                          {keyLabel ?? '—'}
                        </p>
                      </div>
                      <div className="rounded-xl border border-[var(--sn-border-subtle)] p-2.5">
                        <p className="text-[11px] text-studio-muted">
                          Lautheit
                        </p>
                        <p className="sn-tabular text-sm font-bold text-[var(--sn-text-primary)]">
                          {seedFeatures.loudnessLufs !== null &&
                          seedFeatures.loudnessLufs !== undefined
                            ? `${seedFeatures.loudnessLufs.toFixed(1)} LUFS`
                            : '—'}
                        </p>
                      </div>
                      <div className="rounded-xl border border-[var(--sn-border-subtle)] p-2.5">
                        <p className="text-[11px] text-studio-muted">Energie</p>
                        <p className="sn-tabular text-sm font-bold text-[var(--sn-text-primary)]">
                          {seedFeatures.energy !== null &&
                          seedFeatures.energy !== undefined
                            ? `${String(Math.round(seedFeatures.energy * 100))} %`
                            : '—'}
                        </p>
                      </div>
                    </div>
                  ) : (
                    <p className="text-xs text-studio-muted">
                      Für diesen Titel wurden noch keine Audio-Merkmale
                      analysiert. Starte bei Bedarf die Analyse unter
                      „Verwaltung“.
                    </p>
                  )}

                  {similarItems.length > 0 ? (
                    <div className="space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs font-semibold text-[var(--sn-text-primary)]">
                          Ähnlichste Titel ({String(similarItems.length)})
                        </p>
                        <Button
                          variant="primary"
                          onClick={() => {
                            const mixTracks = [
                              activeTrack,
                              ...similarItems.map((it) => it.track),
                            ];
                            player.playTrackList(mixTracks, 0, metaByTrackId);
                            pushToast(
                              `Ähnlichkeits-Mix gestartet (${String(mixTracks.length)} Titel)`,
                              'success',
                            );
                            onClose();
                          }}
                        >
                          <SparklesIcon className="w-3.5 h-3.5" />
                          <span>Mix abspielen</span>
                        </Button>
                      </div>

                      <ul className="max-h-56 divide-y divide-[var(--sn-border-subtle)] overflow-y-auto rounded-xl border border-[var(--sn-border-subtle)]">
                        {similarItems.map((item) => {
                          const itemMeta = metaByTrackId?.[item.track.id];
                          const pct = Math.round(item.similarityScore * 100);
                          return (
                            <li
                              key={item.track.id}
                              className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2">
                                  <p className="truncate text-xs font-semibold text-[var(--sn-text-primary)]">
                                    {item.track.title}
                                  </p>
                                  <span className="sn-chip sn-chip--accent sn-tabular">
                                    {String(pct)}%
                                  </span>
                                </div>
                                <p className="truncate text-[11px] text-studio-muted">
                                  {itemMeta?.artistCredit ??
                                    'Unbekannter Künstler'}
                                  {item.features.bpm
                                    ? ` · ${String(Math.round(item.features.bpm))} BPM`
                                    : ''}
                                </p>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <Button
                                  variant="secondary"
                                  onClick={() => {
                                    player.playTrack(item.track, itemMeta);
                                  }}
                                >
                                  Abspielen
                                </Button>
                                <Button
                                  variant="ghost"
                                  onClick={() => {
                                    player.enqueue(item.track, itemMeta);
                                  }}
                                >
                                  + Warteschlange
                                </Button>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ) : null}
                </div>
              )}
            </Disclosure>

            {/* Progressive Section 4: Server-side Studio Effect Export */}
            <Disclosure
              title="Mit Studio-Effekt herunterladen"
              summary={`Aktives Profil: ${activeEffectName} (${String(player.effectIntensityPercent)} %)`}
              open={exportOpen}
              onOpenChange={setExportOpen}
            >
              <div className="space-y-3">
                <p className="text-xs text-studio-muted">
                  Rendert diesen Titel serverseitig mit deinem gewählten
                  Klangprofil als herunterladbare Audiodatei.
                </p>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <SegmentedControl
                    ariaLabel="Export-Dateiformat"
                    size="sm"
                    value={exportFormat}
                    onChange={setExportFormat}
                    options={EXPORT_FORMATS.map((fmt) => ({
                      value: fmt,
                      label: fmt.toUpperCase(),
                    }))}
                  />

                  <a
                    href={sonoraApi.getTrackRenderUrl(activeTrack.id, {
                      preset: player.activeCustomPresetId
                        ? `custom:${player.activeCustomPresetId}`
                        : player.activePreset.presetId,
                      format: exportFormat,
                      intensity: Number(
                        (player.effectIntensityPercent / 100).toFixed(2),
                      ),
                      download: true,
                    })}
                    download
                    className="sn-btn sn-btn-primary text-xs"
                  >
                    Herunterladen ({exportFormat.toUpperCase()})
                  </a>
                </div>
              </div>
            </Disclosure>
          </div>
        </div>
      </Sheet>

      <MetadataEditorModal
        open={metadataEditorOpen}
        target={
          track
            ? {
                kind: 'track',
                track: activeTrack,
                artistName: artistCredit,
                albumTitle,
              }
            : null
        }
        onClose={() => {
          setMetadataEditorOpen(false);
        }}
      />
    </>
  );
}
