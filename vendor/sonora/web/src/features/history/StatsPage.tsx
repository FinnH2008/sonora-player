import type { StatsRange, Track } from '@sonora/core';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { useState } from 'react';
import { sonoraApi } from '../../client.js';
import { MoreHorizontalIcon, PlusIcon } from '../../components/StudioIcons.js';
import { TrackActionSheet } from '../../components/TrackActionSheet.js';
import {
  Button,
  EmptyState,
  ErrorState,
  IconButton,
  Skeleton,
} from '../../design-system/components.js';
import { usePlayer } from '../../player/PlayerContext.js';
import { FilterChips } from '../../studio/CatalogToolbar.js';
import { CountUp } from '../../studio/CountUp.js';
import { PlayIcon } from '../../studio/icons.js';
import { SPRING } from '../../studio/motion.js';
import {
  type PlaylistUi,
  trackCoverUrl,
} from '../playlists/playlist-helpers.js';
import { SaveTracksSheet } from '../playlists/PlaylistParts.js';
import { DayClock } from './DayClock.js';
import {
  convertUtcHourlyDistributionToLocal,
  formatListeningDurationHuman,
  resolveAvailableReviewYears,
  STATS_RANGE_LABELS,
} from './stats-helpers.js';
import { MonthBars, RankList } from './StatsParts.js';
import { ShareSheet, type ShareSubject } from '../share/ShareSheet.js';
import { YearStory } from './YearStory.js';

const RANGES: readonly StatsRange[] = ['7d', '30d', '90d', '365d', 'all'];
const TOP_TRACKS_TO_SAVE = 25;

export function StatsPage({ ui }: { ui: PlaylistUi }) {
  const player = usePlayer();
  const [range, setRange] = useState<StatsRange>('30d');
  const currentYear = new Date().getFullYear();
  const [year, setYear] = useState(currentYear);
  const [storyOpen, setStoryOpen] = useState(false);
  const [shareSubject, setShareSubject] = useState<ShareSubject | null>(null);
  const [saveOpen, setSaveOpen] = useState(false);
  const [actionTrack, setActionTrack] = useState<Track | null>(null);
  const statsQuery = useQuery({
    queryKey: ['stats', range, year],
    queryFn: () => sonoraApi.getListeningStats({ range, year }),
    // Beim Umschalten sollen die Balken weiterlaufen statt zu verschwinden.
    placeholderData: keepPreviousData,
  });
  const stats = statsQuery.data;

  if (statsQuery.isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-[380px] w-full rounded-[28px]" />
        <Skeleton variant="row" count={5} />
      </div>
    );
  }
  if (!stats) {
    return (
      <ErrorState
        title="Dein Rückblick lässt sich gerade nicht laden"
        onRetry={() => {
          void statsQuery.refetch();
        }}
      />
    );
  }

  const { overview, yearInReview } = stats;
  const years = resolveAvailableReviewYears(
    yearInReview.availableYears,
    currentYear,
  );
  const topTracks = stats.topTracks.map((entry) => entry.track);
  const meta = ui.buildMeta(topTracks);
  const topMeta = Object.fromEntries(
    stats.topTracks.map((entry) => [
      entry.track.id,
      { artistCredit: entry.artistName, albumTitle: entry.albumTitle },
    ]),
  );

  return (
    <div className="space-y-12">
      <div>
        <FilterChips<StatsRange>
          label="Zeitraum"
          value={range}
          onChange={setRange}
          options={RANGES.map((id) => ({ id, label: STATS_RANGE_LABELS[id] }))}
        />
      </div>

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:items-center">
        <DayClock
          hours={convertUtcHourlyDistributionToLocal(
            stats.hourOfDayDistribution,
          )}
          totalMinutes={overview.totalListenMs / 60_000}
          durationText={formatListeningDurationHuman(overview.totalListenMs)}
        />
        <dl className="grid grid-cols-2 gap-x-6 gap-y-7">
          {(
            [
              ['Wiedergaben', overview.totalPlays],
              ['Titel', overview.uniqueTracks],
              ['Künstler', overview.uniqueArtists],
              ['Tage mit Musik', overview.activeDays],
            ] as const
          ).map(([label, value]) => (
            <div key={label}>
              <dd className="st-display text-[44px] font-bold leading-none sm:text-[60px]">
                <CountUp value={value} />
                <span className="sr-only">{value}</span>
              </dd>
              <dt className="mt-1.5 text-[14px] text-[var(--st-text-2)]">
                {label}
              </dt>
            </div>
          ))}
        </dl>
      </div>

      {yearInReview.totalPlays > 0 || years.length > 1 ? (
        <section className="space-y-4">
          <motion.button
            type="button"
            disabled={yearInReview.totalPlays === 0}
            onClick={() => {
              setStoryOpen(true);
            }}
            whileTap={{ scale: 0.97 }}
            transition={SPRING.bouncy}
            className="st-focus relative flex min-h-[190px] w-full cursor-pointer flex-col justify-end overflow-hidden rounded-[28px] bg-[#1a0b14] p-6 text-left text-[#f4f4f2]"
          >
            <span
              aria-hidden="true"
              className="hs-story__light"
              style={{
                left: '-20%',
                top: '-180%',
                width: '90%',
                height: 'auto',
                aspectRatio: 1,
                background:
                  'radial-gradient(closest-side, #c2362b, transparent)',
              }}
            />
            <span
              aria-hidden="true"
              className="hs-story__light"
              style={{
                right: '-10%',
                top: '-60%',
                width: '80%',
                height: 'auto',
                aspectRatio: 1,
                background:
                  'radial-gradient(closest-side, #5a3ac0, transparent)',
              }}
            />
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.span
                key={yearInReview.year}
                initial={{ opacity: 0, y: 40 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -40 }}
                transition={SPRING.soft}
                className="st-display relative block text-[64px] font-extrabold leading-none sm:text-[96px]"
              >
                {yearInReview.year}
              </motion.span>
            </AnimatePresence>
            <span className="relative mt-3 flex items-center gap-2 text-[16px] font-semibold">
              {yearInReview.totalPlays > 0 ? (
                <>
                  <PlayIcon size={17} />
                  Dein Jahr ansehen
                </>
              ) : (
                'In diesem Jahr lief noch nichts'
              )}
            </span>
          </motion.button>
          {years.length > 1 ? (
            <FilterChips<string>
              label="Anderes Jahr"
              value={String(year)}
              onChange={(next) => {
                setYear(Number(next));
              }}
              options={years.map((entry) => ({
                id: String(entry),
                label: String(entry),
              }))}
            />
          ) : null}
        </section>
      ) : null}

      {stats.topTracks.length === 0 ? (
        <EmptyState
          title="In diesem Zeitraum lief noch nichts"
          description="Wähle einen längeren Zeitraum oder mach Musik an."
        />
      ) : (
        <>
          <div className="grid gap-12 lg:grid-cols-2">
            <section>
              <h2 className="st-display mb-4 text-[22px] font-bold">
                Deine Künstler
              </h2>
              <RankList
                label="Meistgehörte Künstler"
                items={stats.topArtists.map((entry) => ({
                  id: entry.artist.id,
                  title: entry.artist.name,
                  hint: formatListeningDurationHuman(entry.totalListenMs),
                  playCount: entry.playCount,
                  cover: {
                    src: sonoraApi.getCoverUrl(entry.artist.id, '128'),
                    round: true,
                  },
                  actionLabel: `${entry.artist.name} öffnen, ${String(entry.playCount)} Mal gehört`,
                  onAction: () => {
                    ui.onSelectArtist(entry.artist.id);
                  },
                }))}
              />
            </section>
            <section>
              <div className="mb-4 flex items-center justify-between gap-3">
                <h2 className="st-display text-[22px] font-bold">
                  Deine Titel
                </h2>
                <Button
                  variant="secondary"
                  onClick={() => {
                    setSaveOpen(true);
                  }}
                >
                  <PlusIcon className="h-4 w-4" />
                  <span>Als Playlist</span>
                </Button>
              </div>
              <RankList
                label="Meistgehörte Titel"
                items={stats.topTracks.map((entry) => ({
                  id: entry.track.id,
                  title: entry.track.title,
                  hint: entry.artistName,
                  playCount: entry.playCount,
                  cover: {
                    src: trackCoverUrl(entry.track, '128'),
                    round: false,
                  },
                  actionLabel: `${entry.track.title} abspielen, ${String(entry.playCount)} Mal gehört`,
                  onAction: () => {
                    player.playTrack(entry.track, topMeta[entry.track.id]);
                  },
                  trailing: (
                    <IconButton
                      label={`Mehr zu ${entry.track.title}`}
                      onClick={() => {
                        setActionTrack(entry.track);
                      }}
                    >
                      <MoreHorizontalIcon className="h-4 w-4" />
                    </IconButton>
                  ),
                }))}
              />
            </section>
          </div>
          <div className="grid gap-12 lg:grid-cols-2">
            {stats.activityByMonth.length > 1 ? (
              <MonthBars months={stats.activityByMonth} />
            ) : null}
            {stats.topGenres.length > 0 ? (
              <section>
                <h2 className="st-display mb-4 text-[22px] font-bold">
                  Deine Genres
                </h2>
                <RankList
                  label="Meistgehörte Genres"
                  items={stats.topGenres.map((genre) => ({
                    id: genre.genreName,
                    title: genre.genreName,
                    hint: formatListeningDurationHuman(genre.totalListenMs),
                    playCount: genre.playCount,
                  }))}
                />
              </section>
            ) : null}
          </div>
        </>
      )}

      <ShareSheet
        subject={shareSubject}
        onClose={() => {
          setShareSubject(null);
        }}
      />
      <AnimatePresence>
        {storyOpen ? (
          <YearStory
            key="story"
            review={yearInReview}
            onShare={() => {
              setStoryOpen(false);
              setShareSubject({ kind: 'year', review: yearInReview });
            }}
            onPlayTop={() => {
              const top = yearInReview.topTrack;
              if (top) {
                player.playTrack(top.track, {
                  artistCredit: top.artistName,
                  albumTitle: top.albumTitle,
                });
              }
            }}
            onClose={() => {
              setStoryOpen(false);
            }}
          />
        ) : null}
      </AnimatePresence>

      <SaveTracksSheet
        key={range}
        open={saveOpen}
        suggestedName={`Meistgehört, ${STATS_RANGE_LABELS[range]}`}
        description="Aus deinem Rückblick"
        tracks={topTracks.slice(0, TOP_TRACKS_TO_SAVE)}
        onClose={() => {
          setSaveOpen(false);
        }}
        onSaved={() => {
          setSaveOpen(false);
        }}
      />
      <TrackActionSheet
        track={actionTrack}
        artistCredit={
          actionTrack ? topMeta[actionTrack.id]?.artistCredit : undefined
        }
        albumTitle={
          actionTrack ? topMeta[actionTrack.id]?.albumTitle : undefined
        }
        playlists={ui.playlists}
        isFavorite={
          actionTrack ? ui.favoriteTrackIds.has(actionTrack.id) : false
        }
        metaByTrackId={meta}
        onClose={() => {
          setActionTrack(null);
        }}
        onToggleFavorite={ui.onToggleFavoriteTrack}
        onAddTrackToPlaylist={ui.onAddTrackToPlaylist}
        onSelectAlbum={ui.onSelectAlbum}
        onSelectArtist={ui.onSelectArtist}
      />
    </div>
  );
}
