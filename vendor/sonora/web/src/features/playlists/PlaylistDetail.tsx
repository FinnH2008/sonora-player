import type { Track, TrackAudioFeatures } from '@sonora/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { sonoraApi } from '../../client.js';
import { useCoverFlightTarget } from '../../components/CoverFlight.js';
import { TabPanelTransition } from '../../components/MotionPrimitives.js';
import {
  AirPlayAudioIcon,
  CheckCircleIcon,
  CheckIcon,
  DownloadIcon,
  EditIcon,
  EyeIcon,
  EyeOffIcon,
  MoreHorizontalIcon,
  MusicNoteIcon,
  PlusIcon,
  TrashIcon,
  WaveIcon,
} from '../../components/StudioIcons.js';
import {
  ConfirmDialog,
  ErrorState,
  Sheet,
  Skeleton,
  useToast,
} from '../../design-system/components.js';
import {
  cacheCollectionOffline,
  isOfflineCacheSupported,
} from '../../player/offline-cache.js';
import { usePlayer } from '../../player/PlayerContext.js';
import {
  DetailHero,
  HeroPlayButton,
  HeroRoundButton,
} from '../../studio/CatalogParts.js';
import { PlayIcon, ShuffleIcon } from '../../studio/icons.js';
import { useUpnpCast } from '../remote/UpnpCastContext.js';
import {
  buildPlaylistFlowProfile,
  hasVisibleFlow,
  sortPlaylistEntriesHarmonically,
} from './harmonic-sort.js';
import { LiveCollage } from './LiveCollage.js';
import { MoodCurve } from './MoodCurve.js';
import {
  describeTracks,
  pickCollageTracks,
  type PlaylistUi,
  shuffleTracks,
  trackCoverUrl,
} from './playlist-helpers.js';
import {
  PlaylistEditor,
  playlistDetailKey,
  usePlaylistEntryActions,
} from './PlaylistEditor.js';
import { SheetAction } from '../../design-system/Sheet.js';
import { PlaylistTrackList } from './PlaylistParts.js';
import { TrackPickerSheet } from './TrackPicker.js';
import { isStandalone } from '../../utils/app-features.js';

/** Der Server nimmt höchstens so viele Titel je Anfrage an. */
const FEATURE_BATCH_SIZE = 200;

async function loadFeatures(
  trackIds: readonly string[],
): Promise<Record<string, TrackAudioFeatures | undefined>> {
  const record: Record<string, TrackAudioFeatures | undefined> = {};
  for (let i = 0; i < trackIds.length; i += FEATURE_BATCH_SIZE) {
    const res = await sonoraApi.batchGetTrackFeatures(
      trackIds.slice(i, i + FEATURE_BATCH_SIZE),
    );
    for (const [trackId, features] of Object.entries(res.items)) {
      if (features) record[trackId] = features;
    }
  }
  return record;
}

export function PlaylistDetailSkeleton() {
  return (
    <div className="space-y-8">
      <div className="flex flex-col items-center gap-6 sm:flex-row sm:items-end">
        <Skeleton className="aspect-square w-[min(68vw,280px)] shrink-0 rounded-[18px] sm:w-[264px]" />
        <div className="w-full flex-1 space-y-3">
          <Skeleton variant="title" />
          <Skeleton variant="line" count={2} />
        </div>
      </div>
      <Skeleton variant="row" count={6} />
    </div>
  );
}

export function PlaylistDetail({
  playlistId,
  currentUserId,
  libraryId,
  ui,
  onDeleted,
}: {
  playlistId: string;
  currentUserId: string;
  libraryId?: string | undefined;
  ui: PlaylistUi;
  onDeleted: () => void;
}) {
  const player = usePlayer();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const { openCastDrawer } = useUpnpCast();
  const { reorder } = usePlaylistEntryActions(playlistId);
  const [editing, setEditing] = useState(false);
  const [turns, setTurns] = useState(0);
  const [moreOpen, setMoreOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [savingOffline, setSavingOffline] = useState(false);

  const detailQuery = useQuery({
    queryKey: playlistDetailKey(playlistId),
    queryFn: () => sonoraApi.getPlaylist(playlistId),
  });
  const detail = detailQuery.data;
  const coverRef = useCoverFlightTarget<HTMLDivElement>(
    detail ? `playlist-${playlistId}` : null,
  );
  const tracks = useMemo(
    () => detail?.entries.map((row) => row.track) ?? [],
    [detail],
  );
  const trackIds = tracks.map((track) => track.id);
  const uniqueIds = [...new Set(trackIds)].sort();
  const featuresQuery = useQuery({
    queryKey: ['catalog', 'track-features', uniqueIds],
    enabled: uniqueIds.length >= 2,
    staleTime: 60_000,
    queryFn: () => loadFeatures(uniqueIds),
  });

  if (detailQuery.isLoading) return <PlaylistDetailSkeleton />;
  if (!detail) {
    return (
      <ErrorState
        title="Diese Playlist lässt sich nicht öffnen"
        message="Sie wurde gelöscht oder ist nicht für dich freigegeben."
        onRetry={() => {
          void detailQuery.refetch();
        }}
      />
    );
  }

  const { playlist, entries } = detail;
  const isOwner = playlist.ownerUserId === currentUserId;
  const meta = ui.buildMeta(tracks);
  const features = featuresQuery.data ?? {};
  const profile = buildPlaylistFlowProfile(trackIds, features);
  const canSmooth = entries.length >= 3 && profile.analyzedCount >= 2;
  const playingIndex = trackIds.indexOf(player.currentItem?.track.id ?? '');
  const firstCover = pickCollageTracks(tracks)[0];

  async function addTrack(track: Track) {
    try {
      await sonoraApi.addPlaylistTrack(playlistId, track.id);
      await queryClient.invalidateQueries({ queryKey: ['playlists'] });
    } catch {
      pushToast(`„${track.title}“ konnte nicht hinzugefügt werden`, 'danger');
    }
  }

  async function saveOffline() {
    if (!isOfflineCacheSupported()) {
      pushToast('Dieser Browser kann hier nichts offline speichern', 'info');
      return;
    }
    setSavingOffline(true);
    try {
      const unique = [...new Map(tracks.map((t) => [t.id, t])).values()];
      const saved = await cacheCollectionOffline(
        { kind: 'playlist', id: playlistId },
        unique.map((track) => ({
          trackId: track.id,
          streamUrl: sonoraApi.getStreamUrl(track.id, {
            format: player.streamFormat,
          }),
          coverUrl: trackCoverUrl(track, '512') ?? undefined,
        })),
      );
      pushToast(
        saved === unique.length
          ? 'Die Playlist ist jetzt offline verfügbar'
          : `${String(saved)} von ${String(unique.length)} Titeln sind offline verfügbar`,
        saved > 0 ? 'success' : 'danger',
      );
    } finally {
      setSavingOffline(false);
    }
  }

  async function setPublic(isPublic: boolean) {
    setMoreOpen(false);
    try {
      await sonoraApi.updatePlaylist(playlistId, { isPublic });
      await queryClient.invalidateQueries({ queryKey: ['playlists'] });
      pushToast(
        isPublic ? 'Jetzt für alle sichtbar' : 'Jetzt nur für dich sichtbar',
        'success',
      );
    } catch {
      pushToast('Die Sichtbarkeit konnte nicht geändert werden', 'danger');
    }
  }

  async function smoothTransitions() {
    setMoreOpen(false);
    const sorted = sortPlaylistEntriesHarmonically(
      entries.map((row) => ({
        entryId: row.entry.id,
        trackId: row.track.id,
        row,
      })),
      features,
    );
    await reorder(sorted.map((item) => item.row));
  }

  async function deletePlaylist() {
    setDeleting(true);
    try {
      await sonoraApi.deletePlaylist(playlistId);
      onDeleted();
      queryClient.removeQueries({ queryKey: playlistDetailKey(playlistId) });
      await queryClient.invalidateQueries({ queryKey: ['playlists'] });
    } catch {
      pushToast('Die Playlist konnte nicht gelöscht werden', 'danger');
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-8">
      <DetailHero
        title={playlist.name}
        coverSubtitle="Playlist"
        coverSrc={firstCover ? trackCoverUrl(firstCover, '512') : null}
        cover={
          <LiveCollage
            name={playlist.name}
            tracks={tracks}
            currentTrack={player.currentItem?.track ?? null}
            isPlaying={player.isPlaying}
            turns={turns}
          />
        }
        coverRef={coverRef}
        meta={[
          describeTracks(tracks),
          !isOwner
            ? 'Mit dir geteilt'
            : playlist.isPublic
              ? 'Für alle sichtbar'
              : null,
        ]
          .filter(Boolean)
          .join(' · ')}
        actions={
          <>
            <HeroPlayButton
              label="Abspielen"
              icon={<PlayIcon size={19} />}
              disabled={tracks.length === 0}
              onClick={() => {
                player.playTrackList(tracks, 0, meta);
              }}
            />
            <HeroPlayButton
              label="Zufall"
              tone="soft"
              icon={<ShuffleIcon size={19} />}
              disabled={tracks.length === 0}
              onClick={() => {
                setTurns((prev) => prev + 1);
                player.playTrackList(shuffleTracks(tracks), 0, meta);
              }}
            />
            {isOwner ? (
              <HeroRoundButton
                label={editing ? 'Bearbeiten beenden' : 'Playlist bearbeiten'}
                active={editing}
                onClick={() => {
                  setEditing((prev) => !prev);
                }}
              >
                {editing ? (
                  <CheckIcon className="h-5 w-5" />
                ) : (
                  <EditIcon className="h-5 w-5" />
                )}
              </HeroRoundButton>
            ) : null}
            <HeroRoundButton
              label="Weitere Aktionen"
              onClick={() => {
                setMoreOpen(true);
              }}
            >
              <MoreHorizontalIcon className="h-5 w-5" />
            </HeroRoundButton>
          </>
        }
      >
        {playlist.description && !editing ? (
          <p className="mx-auto mt-3 max-w-[56ch] text-[15px] leading-relaxed text-[var(--st-text-2)] sm:mx-0">
            {playlist.description}
          </p>
        ) : null}
      </DetailHero>

      <TabPanelTransition activeKey={editing ? 'edit' : 'listen'}>
        {editing ? (
          <PlaylistEditor detail={detail} meta={meta} />
        ) : (
          <div className="space-y-8">
            {hasVisibleFlow(profile.points) ? (
              <MoodCurve
                points={profile.points}
                titles={tracks.map((track) => track.title)}
                playingIndex={playingIndex}
                caption={
                  profile.minBpm !== null && profile.maxBpm !== null
                    ? profile.minBpm === profile.maxBpm
                      ? `${String(profile.minBpm)} BPM`
                      : `${String(profile.minBpm)} bis ${String(profile.maxBpm)} BPM`
                    : 'Ruhig unten, lebhaft oben'
                }
                onPlay={(index) => {
                  player.playTrackList(tracks, index, meta);
                }}
              />
            ) : null}
            {tracks.length > 0 ? (
              <PlaylistTrackList
                label={`Titel in ${playlist.name}`}
                tracks={tracks}
                ui={ui}
              />
            ) : (
              <p className="text-center text-[15px] text-[var(--st-text-2)] sm:text-left">
                {isOwner
                  ? 'Such dir die ersten Titel aus.'
                  : 'Hier sind noch keine Titel.'}
              </p>
            )}
          </div>
        )}
      </TabPanelTransition>

      {isOwner ? (
        <button
          type="button"
          onClick={() => {
            setPickerOpen(true);
          }}
          className="st-focus flex min-h-[60px] w-full cursor-pointer items-center gap-3 rounded-xl px-2 text-left text-[15px] font-medium hover:bg-[var(--st-fill)]"
        >
          <span className="flex h-11 w-11 items-center justify-center rounded-lg bg-[var(--st-fill)]">
            <PlusIcon className="h-5 w-5" />
          </span>
          Titel hinzufügen
        </button>
      ) : null}

      <TrackPickerSheet
        open={pickerOpen}
        title="Titel hinzufügen"
        libraryId={libraryId}
        pickedIds={new Set(trackIds)}
        buildMeta={ui.buildMeta}
        onPick={(track) => {
          void addTrack(track);
        }}
        onClose={() => {
          setPickerOpen(false);
        }}
      />

      <Sheet
        open={moreOpen}
        onClose={() => {
          setMoreOpen(false);
        }}
        title={playlist.name}
      >
        <SheetAction
          icon={<AirPlayAudioIcon className="h-5 w-5" />}
          label="Auf Lautsprecher spielen"
          disabled={tracks.length === 0}
          onClick={() => {
            setMoreOpen(false);
            openCastDrawer({
              trackIds,
              label: playlist.name,
            });
          }}
        />
        {isOwner ? (
          <>
            <SheetAction
              icon={<WaveIcon className="h-5 w-5" />}
              label="Übergänge glätten"
              hint={
                canSmooth
                  ? 'Sortiert nach Tonart, Tempo und Energie'
                  : 'Braucht drei Titel, von denen zwei schon analysiert sind'
              }
              disabled={!canSmooth}
              onClick={() => {
                void smoothTransitions();
              }}
            />
            {isStandalone() ? null : (
              <SheetAction
                icon={
                  playlist.isPublic ? (
                    <EyeOffIcon className="h-5 w-5" />
                  ) : (
                    <EyeIcon className="h-5 w-5" />
                  )
                }
                label={
                  playlist.isPublic
                    ? 'Nur für mich sichtbar machen'
                    : 'Für alle sichtbar machen'
                }
                onClick={() => {
                  void setPublic(!playlist.isPublic);
                }}
              />
            )}
          </>
        ) : null}
        <SheetAction
          icon={<MusicNoteIcon className="h-5 w-5" />}
          label="Als M3U-Datei sichern"
          hint="Nur die Titelliste, für andere Player"
          disabled={tracks.length === 0}
          onClick={() => {
            setMoreOpen(false);
            window.location.assign(
              sonoraApi.getPlaylistExportM3u8Url(playlistId),
            );
          }}
        />
        {isStandalone() ? null : (
          <>
            <SheetAction
              icon={<CheckCircleIcon className="h-5 w-5" />}
              label={
                savingOffline
                  ? 'Wird offline gespeichert …'
                  : 'Offline verfügbar machen'
              }
              disabled={tracks.length === 0 || savingOffline}
              onClick={() => {
                setMoreOpen(false);
                void saveOffline();
              }}
            />
            <SheetAction
              icon={<DownloadIcon className="h-5 w-5" />}
              label="Musik herunterladen"
              hint="Alle Dateien in einem ZIP"
              disabled={tracks.length === 0}
              onClick={() => {
                setMoreOpen(false);
                window.location.assign(
                  sonoraApi.getPlaylistDownloadUrl(playlistId),
                );
              }}
            />
          </>
        )}
        {isOwner ? (
          <SheetAction
            danger
            icon={<TrashIcon className="h-5 w-5" />}
            label="Playlist löschen"
            onClick={() => {
              setMoreOpen(false);
              setDeleteOpen(true);
            }}
          />
        ) : null}
      </Sheet>

      <ConfirmDialog
        open={deleteOpen}
        title={`„${playlist.name}“ löschen?`}
        description="Die Musik selbst bleibt in deiner Mediathek."
        confirmLabel="Löschen"
        busy={deleting}
        onConfirm={() => {
          void deletePlaylist();
        }}
        onCancel={() => {
          setDeleteOpen(false);
        }}
      />
    </div>
  );
}
