import { useQuery } from '@tanstack/react-query';
import { sonoraApi } from '../../client.js';
import {
  EmptyState,
  ErrorState,
  Skeleton,
} from '../../design-system/components.js';
import { usePlayer } from '../../player/PlayerContext.js';
import type { PlaylistUi } from '../playlists/playlist-helpers.js';
import { PlaylistTrackList } from '../playlists/PlaylistParts.js';
import {
  describeTime,
  groupHistoryByDay,
  skipRepeats,
} from './time-machine.js';
import { TimeMachine } from './TimeMachine.js';

const HISTORY_LIMIT = 100;

export function RecentPage({ ui }: { ui: PlaylistUi }) {
  const player = usePlayer();
  const historyQuery = useQuery({
    queryKey: ['history'],
    queryFn: () => sonoraApi.listHistory(HISTORY_LIMIT),
    refetchOnMount: 'always',
  });
  const items = historyQuery.data?.items ?? [];

  if (historyQuery.isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="mx-auto aspect-square w-[min(54vw,236px)] rounded-[18px]" />
        <Skeleton variant="row" count={5} />
      </div>
    );
  }
  if (historyQuery.isError) {
    return (
      <ErrorState
        title="Der Hörverlauf lässt sich gerade nicht laden"
        onRetry={() => {
          void historyQuery.refetch();
        }}
      />
    );
  }
  if (items.length === 0) {
    return (
      <EmptyState
        title="Hier beginnt deine Geschichte"
        description="Sobald du etwas gehört hast, kannst du hier in der Zeit zurückreisen."
      />
    );
  }

  const meta = ui.buildMeta(items.map((item) => item.track));
  return (
    <div className="space-y-12">
      <TimeMachine
        items={skipRepeats(items)}
        artistOf={(item) =>
          meta[item.track.id]?.artistCredit ?? 'Unbekannter Künstler'
        }
        onPlay={(item) => {
          player.playTrack(item.track, meta[item.track.id]);
        }}
      />
      {groupHistoryByDay(items, new Date()).map((day) => (
        <section key={day.label}>
          <h2 className="st-display mb-3 text-[22px] font-bold">{day.label}</h2>
          <PlaylistTrackList
            label={`Gehört: ${day.label}`}
            tracks={day.items.map((item) => item.track)}
            badges={day.items.map((item) =>
              describeTime(new Date(item.entry.playedAt)),
            )}
            ui={ui}
          />
        </section>
      ))}
    </div>
  );
}
