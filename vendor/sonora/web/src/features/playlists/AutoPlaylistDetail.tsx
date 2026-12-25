import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { sonoraApi } from '../../client.js';
import { useCoverFlightTarget } from '../../components/CoverFlight.js';
import {
  AirPlayAudioIcon,
  EyeIcon,
  EyeOffIcon,
  MoreHorizontalIcon,
  SlidersIcon,
  TrashIcon,
} from '../../components/StudioIcons.js';
import {
  ConfirmDialog,
  ErrorState,
  Sheet,
  useToast,
} from '../../design-system/components.js';
import { usePlayer } from '../../player/PlayerContext.js';
import {
  DetailHero,
  HeroPlayButton,
  HeroRoundButton,
} from '../../studio/CatalogParts.js';
import { PlayIcon, ShuffleIcon } from '../../studio/icons.js';
import { useUpnpCast } from '../remote/UpnpCastContext.js';
import { LiveCollage } from './LiveCollage.js';
import {
  describeTracks,
  pickCollageTracks,
  type PlaylistUi,
  shuffleTracks,
  trackCoverUrl,
} from './playlist-helpers.js';
import { PlaylistDetailSkeleton } from './PlaylistDetail.js';
import { SheetAction } from '../../design-system/Sheet.js';
import { PlaylistTrackList } from './PlaylistParts.js';
import { summarizeSmartConditionDe } from './smart-rule-utils.js';

/** Automatische Playlist: Die Titel kommen bei jedem Öffnen frisch aus den Regeln. */
export function AutoPlaylistDetail({
  playlistId,
  currentUserId,
  ui,
  onEditRules,
  onDeleted,
}: {
  playlistId: string;
  currentUserId: string;
  ui: PlaylistUi;
  onEditRules: () => void;
  onDeleted: () => void;
}) {
  const player = usePlayer();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const { openCastDrawer } = useUpnpCast();
  const [turns, setTurns] = useState(0);
  const [moreOpen, setMoreOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const detailQuery = useQuery({
    queryKey: ['smart-playlists', 'detail', playlistId],
    queryFn: () => sonoraApi.getSmartPlaylist(playlistId),
  });
  const detail = detailQuery.data;
  const coverRef = useCoverFlightTarget<HTMLDivElement>(
    detail ? `playlist-${playlistId}` : null,
  );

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

  const { smartPlaylist, tracks } = detail;
  const { rules } = smartPlaylist;
  const isOwner = smartPlaylist.ownerUserId === currentUserId;
  const meta = ui.buildMeta(tracks);
  const firstCover = pickCollageTracks(tracks)[0];

  async function setPublic(isPublic: boolean) {
    setMoreOpen(false);
    try {
      await sonoraApi.updateSmartPlaylist(playlistId, { isPublic });
      await queryClient.invalidateQueries({ queryKey: ['smart-playlists'] });
      pushToast(
        isPublic ? 'Jetzt für alle sichtbar' : 'Jetzt nur für dich sichtbar',
        'success',
      );
    } catch {
      pushToast('Die Sichtbarkeit konnte nicht geändert werden', 'danger');
    }
  }

  async function deletePlaylist() {
    setDeleting(true);
    try {
      await sonoraApi.deleteSmartPlaylist(playlistId);
      onDeleted();
      queryClient.removeQueries({
        queryKey: ['smart-playlists', 'detail', playlistId],
      });
      await queryClient.invalidateQueries({ queryKey: ['smart-playlists'] });
    } catch {
      pushToast('Die Playlist konnte nicht gelöscht werden', 'danger');
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-8">
      <DetailHero
        title={smartPlaylist.name}
        coverSubtitle="Automatische Playlist"
        coverSrc={firstCover ? trackCoverUrl(firstCover, '512') : null}
        cover={
          <LiveCollage
            name={smartPlaylist.name}
            tracks={tracks}
            currentTrack={player.currentItem?.track ?? null}
            isPlaying={player.isPlaying}
            turns={turns}
          />
        }
        coverRef={coverRef}
        meta={[
          'Automatisch',
          tracks.length > 0 ? describeTracks(tracks) : null,
          !isOwner
            ? 'Mit dir geteilt'
            : smartPlaylist.isPublic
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
              <HeroRoundButton label="Regeln ändern" onClick={onEditRules}>
                <SlidersIcon className="h-5 w-5" />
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
        {smartPlaylist.description ? (
          <p className="mx-auto mt-3 max-w-[56ch] text-[15px] leading-relaxed text-[var(--st-text-2)] sm:mx-0">
            {smartPlaylist.description}
          </p>
        ) : null}
        <p className="mx-auto mt-3 max-w-[56ch] text-[14px] leading-relaxed text-[var(--st-text-2)] sm:mx-0">
          {rules.conditions
            .map(summarizeSmartConditionDe)
            .join(rules.match === 'all' ? ' und ' : ' oder ')}
        </p>
      </DetailHero>

      {tracks.length > 0 ? (
        <PlaylistTrackList
          label={`Titel in ${smartPlaylist.name}`}
          tracks={tracks}
          ui={ui}
        />
      ) : (
        <p className="text-center text-[15px] text-[var(--st-text-2)] sm:text-left">
          Im Moment passt kein Titel zu den Regeln.
        </p>
      )}

      <Sheet
        open={moreOpen}
        onClose={() => {
          setMoreOpen(false);
        }}
        title={smartPlaylist.name}
      >
        <SheetAction
          icon={<AirPlayAudioIcon className="h-5 w-5" />}
          label="Auf Lautsprecher spielen"
          disabled={tracks.length === 0}
          onClick={() => {
            setMoreOpen(false);
            openCastDrawer({
              trackIds: tracks.map((track) => track.id),
              label: smartPlaylist.name,
            });
          }}
        />
        {isOwner ? (
          <>
            <SheetAction
              icon={
                smartPlaylist.isPublic ? (
                  <EyeOffIcon className="h-5 w-5" />
                ) : (
                  <EyeIcon className="h-5 w-5" />
                )
              }
              label={
                smartPlaylist.isPublic
                  ? 'Nur für mich sichtbar machen'
                  : 'Für alle sichtbar machen'
              }
              onClick={() => {
                void setPublic(!smartPlaylist.isPublic);
              }}
            />
            <SheetAction
              danger
              icon={<TrashIcon className="h-5 w-5" />}
              label="Playlist löschen"
              onClick={() => {
                setMoreOpen(false);
                setDeleteOpen(true);
              }}
            />
          </>
        ) : null}
      </Sheet>
      <ConfirmDialog
        open={deleteOpen}
        title={`„${smartPlaylist.name}“ löschen?`}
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
