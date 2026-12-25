import type { OccasionId } from '@sonora/core';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { sonoraApi } from '../../client.js';
import { AirPlayAudioIcon, PlusIcon } from '../../components/StudioIcons.js';
import { ErrorState } from '../../design-system/components.js';
import { usePlayer } from '../../player/PlayerContext.js';
import {
  DetailHero,
  HeroPlayButton,
  HeroRoundButton,
} from '../../studio/CatalogParts.js';
import { PlayIcon, ShuffleIcon } from '../../studio/icons.js';
import {
  describeTracks,
  type PlaylistUi,
  shuffleTracks,
  trackCoverUrl,
} from '../playlists/playlist-helpers.js';
import { PlaylistDetailSkeleton } from '../playlists/PlaylistDetail.js';
import {
  PlaylistTrackList,
  SaveTracksSheet,
} from '../playlists/PlaylistParts.js';
import { useUpnpCast } from '../remote/UpnpCastContext.js';
import { OccasionCover } from './OccasionScene.js';

/** Musik für ein Fest, jeden Tag neu gemischt aus der eigenen Mediathek. */
export function OccasionDetail({
  occasionId,
  libraryId,
  ui,
  onSaved,
}: {
  occasionId: OccasionId;
  libraryId?: string | undefined;
  ui: PlaylistUi;
  onSaved: (playlistId: string) => void;
}) {
  const player = usePlayer();
  const { openCastDrawer } = useUpnpCast();
  const [saveOpen, setSaveOpen] = useState(false);
  const detailQuery = useQuery({
    queryKey: ['catalog', 'occasion', occasionId, libraryId ?? 'all'],
    queryFn: () => sonoraApi.getOccasion(occasionId, libraryId),
    staleTime: 5 * 60_000,
  });

  if (detailQuery.isLoading) return <PlaylistDetailSkeleton />;
  if (!detailQuery.data) {
    return (
      <ErrorState
        title="Diese Playlist lässt sich nicht öffnen"
        onRetry={() => {
          void detailQuery.refetch();
        }}
      />
    );
  }

  const { occasion, tracks } = detailQuery.data;
  const meta = ui.buildMeta(tracks);
  const firstCover = tracks.find((track) => track.coverArtPath);
  const isEmpty = tracks.length === 0;

  return (
    <div className="space-y-8">
      <DetailHero
        title={occasion.name}
        coverSubtitle={occasion.description}
        coverSrc={firstCover ? trackCoverUrl(firstCover, '512') : null}
        cover={<OccasionCover id={occasion.id} />}
        meta={isEmpty ? '' : describeTracks(tracks)}
        actions={
          <>
            <HeroPlayButton
              label="Abspielen"
              icon={<PlayIcon size={19} />}
              disabled={isEmpty}
              onClick={() => {
                player.playTrackList(tracks, 0, meta);
              }}
            />
            <HeroPlayButton
              label="Zufall"
              tone="soft"
              icon={<ShuffleIcon size={19} />}
              disabled={isEmpty}
              onClick={() => {
                player.playTrackList(shuffleTracks(tracks), 0, meta);
              }}
            />
            {isEmpty ? null : (
              <>
                <HeroRoundButton
                  label="Als Playlist sichern"
                  onClick={() => {
                    setSaveOpen(true);
                  }}
                >
                  <PlusIcon className="h-5 w-5" />
                </HeroRoundButton>
                <HeroRoundButton
                  label="Auf Lautsprecher spielen"
                  onClick={() => {
                    openCastDrawer({
                      trackIds: tracks.map((track) => track.id),
                      label: occasion.name,
                    });
                  }}
                >
                  <AirPlayAudioIcon className="h-5 w-5" />
                </HeroRoundButton>
              </>
            )}
          </>
        }
      >
        <p className="mx-auto mt-3 max-w-[56ch] text-[15px] leading-relaxed text-[var(--st-text-2)] sm:mx-0">
          {`${occasion.description} Aus deiner Mediathek, jeden Tag neu gemischt.`}
        </p>
      </DetailHero>
      {isEmpty ? (
        <p className="text-center text-[15px] text-[var(--st-text-2)] sm:text-left">
          In deiner Mediathek passt noch kein Titel dazu.
        </p>
      ) : (
        <PlaylistTrackList
          label={`Titel für ${occasion.name}`}
          tracks={tracks}
          ui={ui}
        />
      )}
      <SaveTracksSheet
        open={saveOpen}
        suggestedName={`${occasion.name} ${String(new Date().getFullYear())}`}
        description={occasion.description}
        tracks={tracks}
        onClose={() => {
          setSaveOpen(false);
        }}
        onSaved={onSaved}
      />
    </div>
  );
}
