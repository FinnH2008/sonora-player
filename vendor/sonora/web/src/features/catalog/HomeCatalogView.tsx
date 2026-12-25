import {
  type AudioQuality,
  resolveAudioQuality,
  type Track,
} from '@sonora/core';
import { useQuery } from '@tanstack/react-query';
import {
  motion,
  useReducedMotion,
  useScroll,
  useTransform,
  type MotionStyle,
} from 'motion/react';
import { useMemo, useState } from 'react';
import { sonoraApi } from '../../client.js';
import { launchCoverFlight } from '../../components/CoverFlight.js';
import { PlayPauseIcon } from '../../components/MotionPrimitives.js';
import { TrackActionSheet } from '../../components/TrackActionSheet.js';
import {
  Button,
  Cover,
  ErrorState,
  List,
  SectionHeader,
  Skeleton,
  TrackRow,
  useToast,
} from '../../design-system/components.js';
import { usePlayer, usePlayerTime } from '../../player/PlayerContext.js';
import { buildResumeEntries } from '../../resume.js';
import { QualitySeal } from '../../studio/QualitySeal.js';
import { CoverTile, Shelf, ShelfHeading } from '../../studio/CatalogParts.js';
import { MOOD_FIELD_BY_ID, MoodTile } from '../../studio/MoodTile.js';
import { SPRING } from '../../studio/motion.js';
import { getTimeOfDayGreeting } from '../../utils/greeting.js';
import { localizeCatalogLabel } from '../../utils/i18n.js';
import {
  type CatalogSharedProps,
  sortAlbumsByCreatedAtDesc,
} from './catalogTypes.js';
import { GalaxyDoor } from '../galaxy/GalaxyDoor.js';
import { CollectionTile } from '../collections/CollectionTile.js';
import { OccasionBanner } from '../occasions/OccasionShelf.js';
import { useCatalogLookup } from './useCatalogLookup.js';

function ResumeProgressBar({
  isActiveTrack,
  storedPct,
}: {
  isActiveTrack: boolean;
  storedPct: number;
}) {
  const { positionSec, durationSec } = usePlayerTime();
  const livePct =
    isActiveTrack && durationSec > 0
      ? Math.min(100, Math.round((positionSec / durationSec) * 100))
      : null;
  const pct = livePct ?? storedPct;

  return (
    <span className="block h-1 w-full overflow-hidden rounded-full bg-white/30">
      <span
        className="block h-full rounded-full bg-white transition-all duration-500 ease-out"
        style={{ width: `${String(pct)}%` }}
      />
    </span>
  );
}

interface ResumeCardModel {
  track: Track;
  subtitle: string;
  isActiveTrack: boolean;
  isPlayingNow: boolean;
  storedPct: number;
  remainingLabel: string | null;
}

/** Weiterspielen: breites Cover, der Fortschritt läuft am unteren Rand mit. */
function ResumeTile({
  card,
  coverSrc,
  onActivate,
}: {
  card: ResumeCardModel;
  coverSrc: string | null;
  onActivate: () => void;
}) {
  return (
    <motion.button
      type="button"
      aria-label={
        card.isPlayingNow
          ? `${card.track.title} pausieren`
          : `${card.track.title} weiterspielen`
      }
      onClick={onActivate}
      whileTap={{ scale: 0.965 }}
      transition={SPRING.snappy}
      className="st-focus group min-w-0 cursor-pointer rounded-[var(--st-radius-card)] text-left"
    >
      <span
        className="relative block aspect-square w-full overflow-hidden rounded-[var(--st-radius-card)]"
        style={{ boxShadow: 'var(--st-shadow-cover)' }}
      >
        <Cover
          title={card.track.title}
          subtitle={card.subtitle}
          src={coverSrc}
          size="fill"
          className="rounded-none"
        />
        <span
          data-theme="dark"
          className="absolute inset-x-0 bottom-0 flex items-center gap-2.5 bg-gradient-to-t from-black/75 to-transparent px-3 pb-3 pt-10 text-white"
        >
          <PlayPauseIcon
            isPlaying={card.isPlayingNow}
            className="h-4 w-4"
            playOffsetClassName=""
          />
          <ResumeProgressBar
            isActiveTrack={card.isActiveTrack}
            storedPct={card.storedPct}
          />
        </span>
      </span>
      <span
        className={`mt-2.5 block truncate text-[15px] font-medium leading-tight ${
          card.isActiveTrack ? 'text-[var(--st-accent)]' : ''
        }`}
      >
        {card.track.title}
      </span>
      <span className="mt-1 block truncate text-[13px] leading-tight text-[var(--st-text-2)]">
        {card.remainingLabel ?? card.subtitle}
      </span>
    </motion.button>
  );
}

/** Aufmacher: Das Cover füllt die Karte, sein Licht fällt auf den Hintergrund. */
function HomeHero({
  title,
  artist,
  coverSrc,
  quality,
  flightKey,
  isPlaying,
  onOpen,
  onPlay,
}: {
  title: string;
  artist: string;
  coverSrc: string | null;
  quality?: AudioQuality | null | undefined;
  flightKey?: string | undefined;
  isPlaying: boolean;
  onOpen?: (() => void) | undefined;
  onPlay: () => void;
}) {
  const reduceMotion = useReducedMotion() ?? false;
  const { scrollY } = useScroll();
  const drift = useTransform(scrollY, [0, 420], ['0px', '46px']);

  return (
    <motion.section
      aria-label="Neu in deiner Mediathek"
      data-theme="dark"
      initial={{ opacity: 0, y: 24, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={SPRING.soft}
      className="relative text-[var(--st-text)]"
    >
      {coverSrc ? (
        <img
          src={coverSrc}
          alt=""
          aria-hidden="true"
          className="absolute inset-x-[4%] bottom-[-7%] top-[12%] h-[95%] w-[92%] max-w-none rounded-[var(--st-radius-hero)] object-cover opacity-55"
          style={{ filter: 'blur(34px) saturate(170%)' }}
        />
      ) : null}
      <motion.div
        whileTap={{ scale: 0.985 }}
        transition={SPRING.snappy}
        className="relative h-[336px] overflow-hidden rounded-[var(--st-radius-hero)] sm:h-[400px] md:h-[360px] md:bg-[#141416]"
        style={{ boxShadow: 'var(--st-shadow-cover)' }}
      >
        {/* Breite Bühne: weiches Farbfeld, davor das unbeschnittene Cover */}
        {coverSrc ? (
          <img
            src={coverSrc}
            alt=""
            aria-hidden="true"
            className="absolute inset-0 hidden h-full w-full scale-125 object-cover opacity-60 md:block"
            style={{ filter: 'blur(60px) saturate(150%)' }}
          />
        ) : null}
        <motion.button
          type="button"
          disabled={!onOpen}
          aria-label={`Album ${title} öffnen`}
          onClick={(event) => {
            if (flightKey) launchCoverFlight(flightKey, event.currentTarget);
            onOpen?.();
          }}
          className="st-focus absolute inset-x-0 -top-12 bottom-0 translate-y-[var(--hero-drift,0px)] cursor-pointer md:inset-x-auto md:bottom-8 md:left-8 md:top-8 md:aspect-square md:translate-y-0 md:overflow-hidden md:rounded-[18px] md:shadow-[var(--st-shadow-hero)]"
          style={reduceMotion ? {} : ({ '--hero-drift': drift } as MotionStyle)}
        >
          <Cover
            title={title}
            subtitle={artist}
            src={coverSrc}
            size="fill"
            className="rounded-none"
          />
          <span className="hidden md:block">
            <QualitySeal quality={quality} size="hero" />
          </span>
        </motion.button>
        <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end gap-4 bg-gradient-to-t from-black/85 via-black/45 to-transparent p-5 pt-28 sm:p-7 sm:pt-36 md:bottom-8 md:left-[360px] md:right-8 md:bg-none md:p-0">
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-medium text-white/80">
              Neu in deiner Mediathek
            </p>
            <h2 className="st-display mt-1 line-clamp-2 text-[28px] font-bold leading-[1.06] sm:text-[40px] md:text-[52px]">
              {title}
            </h2>
            <p className="mt-1 truncate text-[16px] text-white/80">{artist}</p>
          </div>
          <motion.button
            type="button"
            aria-label={isPlaying ? `${title} pausieren` : `${title} abspielen`}
            onClick={onPlay}
            whileTap={{ scale: 0.86 }}
            transition={SPRING.bouncy}
            className="st-pulse st-focus pointer-events-auto flex h-14 w-14 shrink-0 cursor-pointer items-center justify-center rounded-full bg-[#f4f4f2] text-[#0b0b0d]"
            style={{
              transform: isPlaying
                ? 'scale(calc(1 + var(--st-beat) * 0.05))'
                : undefined,
            }}
          >
            <PlayPauseIcon isPlaying={isPlaying} className="h-6 w-6" />
          </motion.button>
        </div>
      </motion.div>
    </motion.section>
  );
}

export function HomeCatalogView(props: CatalogSharedProps) {
  const { pushToast } = useToast();
  const player = usePlayer();
  const {
    albums,
    isLoading: isCatalogLoading,
    isError,
    error,
    refetch,
    artistById,
    buildTrackMetaMap,
  } = useCatalogLookup(props.libraryId, { includeTracks: false });

  const recentTracksQuery = useQuery({
    queryKey: ['catalog', 'home-recent-tracks', props.libraryId ?? 'all'],
    staleTime: 60_000,
    queryFn: () =>
      sonoraApi.listTracks({
        limit: 30,
        sortBy: 'recent',
        libraryId: props.libraryId,
      }),
  });

  const tracks = useMemo(
    () => recentTracksQuery.data?.items ?? [],
    [recentTracksQuery.data],
  );
  const isLoading = isCatalogLoading && albums.length === 0;

  const [showAllTracks, setShowAllTracks] = useState(false);
  const [actionTrack, setActionTrack] = useState<Track | null>(null);
  const [activeDecadeLoading, setActiveDecadeLoading] = useState<number | null>(
    null,
  );

  // "Weiterspielen": exact persisted track playback positions + fallback to recent history.
  const continueListeningQuery = useQuery({
    queryKey: ['catalog', 'continue-listening', props.libraryId ?? 'all'],
    queryFn: () => sonoraApi.listContinueListening(8),
  });
  const historyQuery = useQuery({
    queryKey: ['history', 'resume'],
    queryFn: () => sonoraApi.listHistory(30),
  });

  // Discovery Hubs: Stimmungs-Stationen, Dekaden-Zeitreise, Vergessene Schätze & Sammlungen
  const discoveryQuery = useQuery({
    queryKey: ['catalog', 'discover', 'hubs', props.libraryId ?? 'all'],
    queryFn: () => sonoraApi.getDiscoveryHubs(props.libraryId),
    enabled: tracks.length > 0 || albums.length > 0,
  });

  const scopedContinueItems = useMemo(() => {
    const items = continueListeningQuery.data?.items ?? [];
    if (!props.libraryId) return items.slice(0, 4);
    return items
      .filter((item) => item.track.libraryId === props.libraryId)
      .slice(0, 4);
  }, [continueListeningQuery.data, props.libraryId]);

  const metaByTrackId = useMemo(() => {
    const allKnownTracks: Track[] = [...tracks];
    if (player.currentItem?.track) {
      allKnownTracks.push(player.currentItem.track);
    }
    for (const item of scopedContinueItems) {
      allKnownTracks.push(item.track);
    }
    if (discoveryQuery.data) {
      for (const hub of discoveryQuery.data.moodHubs) {
        for (const t of hub.tracks) {
          allKnownTracks.push(t);
        }
      }
      for (const gem of discoveryQuery.data.forgottenGems) {
        allKnownTracks.push(gem);
      }
    }
    return buildTrackMetaMap(allKnownTracks);
  }, [
    tracks,
    player.currentItem?.track,
    scopedContinueItems,
    discoveryQuery.data,
    buildTrackMetaMap,
  ]);

  const resume = useMemo(
    () => buildResumeEntries(historyQuery.data?.items ?? [], tracks, 4),
    [historyQuery.data, tracks],
  );
  const resumeTracks = useMemo(
    () =>
      scopedContinueItems.length > 0
        ? scopedContinueItems.map((item) => item.track)
        : resume.entries.map((entry) => entry.track),
    [resume, scopedContinueItems],
  );
  const hasResumeActivity =
    scopedContinueItems.length > 0 || resume.fromHistory;

  const resumeCards = useMemo(() => {
    if (!hasResumeActivity) {
      return [];
    }
    if (scopedContinueItems.length > 0) {
      return scopedContinueItems.map((item, idx) => {
        const { track, progress } = item;
        const meta = metaByTrackId[track.id];
        const isActiveTrack = player.currentItem?.track.id === track.id;
        const isPlayingNow = isActiveTrack && player.isPlaying;
        const totalMs =
          progress.durationMs > 0 ? progress.durationMs : track.durationMs;
        const storedPct =
          totalMs > 0
            ? Math.min(
                100,
                Math.max(0, Math.round((progress.positionMs / totalMs) * 100)),
              )
            : 0;
        const remainingSec = Math.max(
          0,
          Math.round((totalMs - progress.positionMs) / 1000),
        );
        const remainingLabel =
          remainingSec >= 60
            ? `Noch ${String(Math.ceil(remainingSec / 60))} Min.`
            : remainingSec > 0
              ? `Noch ${String(remainingSec)} Sek.`
              : null;

        return {
          track,
          idx,
          subtitle: localizeCatalogLabel(
            meta?.artistCredit ?? track.artistName ?? 'Unbekannter Künstler',
          ),
          isActiveTrack,
          isPlayingNow,
          storedPct,
          resumePositionMs: progress.positionMs,
          remainingLabel,
        };
      });
    }

    return resume.entries.map((entry, idx) => {
      const { track } = entry;
      const meta = metaByTrackId[track.id];
      const isActiveTrack = player.currentItem?.track.id === track.id;
      const isPlayingNow = isActiveTrack && player.isPlaying;

      return {
        track,
        idx,
        subtitle: localizeCatalogLabel(
          meta?.artistCredit ?? track.artistName ?? 'Unbekannter Künstler',
        ),
        isActiveTrack,
        isPlayingNow,
        storedPct: entry.storedProgressPct ?? 0,
        resumePositionMs: 0,
        remainingLabel: null,
      };
    });
  }, [
    hasResumeActivity,
    metaByTrackId,
    player.currentItem?.track.id,
    player.isPlaying,
    resume,
    scopedContinueItems,
  ]);

  async function handleQuickPlayAlbum(albumId: string) {
    const localAlbumTracks = tracks.filter((t) => t.albumId === albumId);
    try {
      const detail = await sonoraApi.getAlbum(albumId);
      if (detail.tracks.length > 0) {
        player.playTrackList(
          detail.tracks,
          0,
          buildTrackMetaMap(detail.tracks),
        );
        return;
      }
    } catch {
      if (localAlbumTracks.length > 0) {
        player.playTrackList(
          localAlbumTracks,
          0,
          buildTrackMetaMap(localAlbumTracks),
        );
        return;
      }
    }
    if (localAlbumTracks.length > 0) {
      player.playTrackList(
        localAlbumTracks,
        0,
        buildTrackMetaMap(localAlbumTracks),
      );
      return;
    }
    props.onSelectAlbum(albumId);
  }

  async function handleStartDecadeRadio(decade: number) {
    setActiveDecadeLoading(decade);
    try {
      const res = await sonoraApi.getDecadeRadio(decade, 25);
      const radioTracks = res.items.map((it) => it.track);
      if (radioTracks.length > 0) {
        player.playTrackList(radioTracks, 0, buildTrackMetaMap(radioTracks));
        pushToast(
          `Dekaden-Radio ${String(decade)}er gestartet (${String(radioTracks.length)} Titel)`,
          'success',
        );
      } else {
        pushToast(
          `Keine Radio-Titel für die ${String(decade)}er gefunden`,
          'info',
        );
      }
    } catch (err) {
      pushToast(
        err instanceof Error
          ? err.message
          : 'Dekaden-Radio konnte nicht gestartet werden',
        'danger',
      );
    } finally {
      setActiveDecadeLoading(null);
    }
  }

  const recentAlbums = useMemo(
    () => sortAlbumsByCreatedAtDesc(albums).slice(0, 12),
    [albums],
  );
  const displayedTracks = showAllTracks
    ? tracks.slice(0, 24)
    : tracks.slice(0, 8);

  // Featured Spotlight Hero: showcase newest featured album/track without restarting active playback
  const featuredAlbum = recentAlbums[0] ?? null;
  const heroTrack = useMemo(() => {
    if (featuredAlbum) {
      const albumTrack = tracks.find((t) => t.albumId === featuredAlbum.id);
      if (albumTrack) return albumTrack;
    }
    return tracks[0] ?? player.currentItem?.track ?? null;
  }, [featuredAlbum, player.currentItem?.track, tracks]);

  const heroMeta = heroTrack ? metaByTrackId[heroTrack.id] : undefined;
  const isHeroTrackCurrent =
    Boolean(heroTrack) && player.currentItem?.track.id === heroTrack?.id;

  const discovery = discoveryQuery.data;
  const moodHubs = discovery?.moodHubs ?? [];
  const decades = discovery?.decades ?? [];
  const forgottenGems = discovery?.forgottenGems ?? [];
  const curatedCollections = discovery?.collections ?? [];

  const heroTitle = featuredAlbum
    ? localizeCatalogLabel(featuredAlbum.title)
    : heroTrack
      ? localizeCatalogLabel(heroMeta?.albumTitle ?? heroTrack.title)
      : '';
  const heroArtist = localizeCatalogLabel(
    heroMeta?.artistCredit ?? 'Unbekannter Künstler',
  );
  const heroAlbumId = featuredAlbum?.id ?? heroTrack?.albumId ?? null;
  const isHeroAlbumCurrent =
    heroAlbumId !== null && player.currentItem?.track.albumId === heroAlbumId;

  return (
    <div className="space-y-9">
      <h1 className="st-display !mb-5 text-[34px] font-bold leading-[1.08] sm:text-[42px]">
        {getTimeOfDayGreeting()}
      </h1>

      {/* Error State if catalog query fails */}
      {isError && albums.length === 0 && tracks.length === 0 ? (
        <ErrorState
          title="Startseite konnte nicht geladen werden"
          message={error instanceof Error ? error.message : undefined}
          onRetry={refetch}
        />
      ) : null}

      {heroTrack ? (
        <HomeHero
          title={heroTitle}
          artist={heroArtist}
          coverSrc={
            (featuredAlbum?.coverArtPath ?? heroTrack.coverArtPath)
              ? sonoraApi.getCoverUrl(heroAlbumId ?? heroTrack.id, '512')
              : null
          }
          quality={
            featuredAlbum
              ? featuredAlbum.quality
              : resolveAudioQuality(heroTrack)
          }
          flightKey={heroAlbumId ? `album-${heroAlbumId}` : undefined}
          isPlaying={
            (isHeroAlbumCurrent || isHeroTrackCurrent) && player.isPlaying
          }
          onOpen={
            heroAlbumId
              ? () => {
                  props.onSelectAlbum(heroAlbumId);
                }
              : undefined
          }
          onPlay={() => {
            if (isHeroAlbumCurrent || isHeroTrackCurrent) {
              player.togglePlayPause();
            } else if (heroAlbumId) {
              void handleQuickPlayAlbum(heroAlbumId);
            } else {
              player.playTrack(heroTrack, heroMeta);
            }
          }}
        />
      ) : null}

      {tracks.length > 0 ? (
        <OccasionBanner
          libraryId={props.libraryId}
          onOpen={props.onOpenOccasion}
        />
      ) : null}

      {/* Empty Library Onboarding Callout when 0 tracks */}
      {!isLoading && !isError && tracks.length === 0 ? (
        <section className="sn-surface rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-5">
          <div className="space-y-1.5">
            <h2 className="sn-text-primary text-xl font-bold tracking-tight">
              Deine Musikmediathek ist noch leer
            </h2>
            <p className="sn-text-secondary text-sm max-w-2xl">
              Lege deine eigenen Lieder (FLAC, MP3, WAV, M4A, Opus) in{' '}
              <code className="sn-text-primary font-mono">/music</code> ab oder
              binde weitere Ordner unter „Verwaltung“ ein.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {props.isAdmin ? (
              <>
                {props.onOpenSetup ? (
                  <Button variant="primary" onClick={props.onOpenSetup}>
                    Einrichtungs-Assistent starten
                  </Button>
                ) : null}
                {props.onOpenAdmin ? (
                  <Button
                    variant={props.onOpenSetup ? 'secondary' : 'primary'}
                    onClick={props.onOpenAdmin}
                  >
                    Ordner verwalten
                  </Button>
                ) : null}
              </>
            ) : null}
          </div>
        </section>
      ) : null}

      {isLoading && tracks.length === 0 && albums.length === 0 ? (
        <div className="space-y-6">
          <div className="sn-grid-cards">
            <Skeleton className="aspect-square w-full rounded-xl" />
            <Skeleton className="aspect-square w-full rounded-xl" />
            <Skeleton className="aspect-square w-full rounded-xl" />
            <Skeleton className="aspect-square w-full rounded-xl" />
          </div>
          <Skeleton variant="row" count={4} />
        </div>
      ) : null}

      {resumeCards.length > 0 ? (
        <Shelf title="Weiterspielen">
          {resumeCards.map((card) => (
            <ResumeTile
              key={card.track.id}
              card={card}
              coverSrc={
                card.track.coverArtPath
                  ? sonoraApi.getCoverUrl(
                      card.track.albumId ?? card.track.id,
                      '256',
                    )
                  : null
              }
              onActivate={() => {
                if (card.isActiveTrack) {
                  player.togglePlayPause();
                } else if (card.resumePositionMs > 0) {
                  player.playTrackAtPosition(
                    card.track,
                    card.resumePositionMs,
                    metaByTrackId[card.track.id],
                  );
                } else {
                  player.playTrackList(resumeTracks, card.idx, metaByTrackId);
                }
              }}
            />
          ))}
        </Shelf>
      ) : null}

      {recentAlbums.length > 0 ? (
        <Shelf
          title="Zuletzt hinzugefügt"
          actionLabel="Alle"
          onAction={props.onOpenAlbums}
        >
          {recentAlbums.map((album, idx) => {
            const title = localizeCatalogLabel(album.title);
            return (
              <CoverTile
                key={album.id}
                index={idx}
                glow
                title={title}
                subtitle={localizeCatalogLabel(
                  (album.albumArtistId
                    ? artistById.get(album.albumArtistId)?.name
                    : undefined) ?? 'Unbekannter Künstler',
                )}
                src={
                  album.coverArtPath
                    ? sonoraApi.getCoverUrl(album.id, '256')
                    : null
                }
                isPlaying={player.currentItem?.track.albumId === album.id}
                quality={album.quality}
                flightKey={`album-${album.id}`}
                openLabel={`Album ${title} öffnen`}
                onOpen={() => {
                  props.onSelectAlbum(album.id);
                }}
                playLabel={`Album ${title} abspielen`}
                onPlay={() => {
                  void handleQuickPlayAlbum(album.id);
                }}
              />
            );
          })}
        </Shelf>
      ) : null}

      {tracks.length > 0 && props.onOpenGalaxy ? (
        <GalaxyDoor onOpen={props.onOpenGalaxy} />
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

      {decades.length > 0 ? (
        <section>
          <ShelfHeading title="Nach Jahrzehnt" />
          <div className="st-shelf [--st-shelf-size:max-content]">
            {decades.map((dec) => {
              const isBusy = activeDecadeLoading === dec.decade;
              return (
                <motion.button
                  key={dec.decade}
                  type="button"
                  disabled={isBusy}
                  whileTap={{ scale: 0.95 }}
                  transition={SPRING.bouncy}
                  onClick={() => {
                    void handleStartDecadeRadio(dec.decade);
                  }}
                  className="st-focus cursor-pointer rounded-[20px] bg-[var(--st-fill)] px-5 py-3.5 text-left disabled:opacity-50"
                >
                  <span className="st-display st-tabular block text-[28px] font-bold leading-none">
                    {dec.label || `${String(dec.decade)}er`}
                  </span>
                  <span className="st-tabular mt-1.5 block whitespace-nowrap text-[13px] text-[var(--st-text-2)]">
                    {isBusy
                      ? 'Startet …'
                      : `${String(dec.albumCount)} ${dec.albumCount === 1 ? 'Album' : 'Alben'}, ${String(dec.trackCount)} Titel`}
                  </span>
                </motion.button>
              );
            })}
          </div>
        </section>
      ) : null}

      {forgottenGems.length > 0 ? (
        <Shelf
          title="Vergessene Schätze"
          actionLabel="Abspielen"
          onAction={() => {
            player.playTrackList(forgottenGems, 0, metaByTrackId);
            pushToast('Mix „Vergessene Schätze“ gestartet', 'success');
          }}
        >
          {forgottenGems.slice(0, 12).map((gem, idx) => (
            <CoverTile
              key={gem.id}
              index={idx}
              glow
              title={gem.title}
              subtitle={localizeCatalogLabel(
                metaByTrackId[gem.id]?.artistCredit ?? 'Unbekannter Künstler',
              )}
              src={
                gem.coverArtPath
                  ? sonoraApi.getCoverUrl(gem.albumId ?? gem.id, '256')
                  : null
              }
              quality={resolveAudioQuality(gem)}
              isPlaying={player.currentItem?.track.id === gem.id}
              openLabel={`${gem.title} abspielen`}
              onOpen={() => {
                player.playTrackList(forgottenGems, idx, metaByTrackId);
              }}
            />
          ))}
        </Shelf>
      ) : null}

      {curatedCollections.length > 0 && props.onOpenCollections ? (
        <section>
          <ShelfHeading
            title="Sammlungen"
            actionLabel="Alle"
            onAction={() => {
              props.onOpenCollections?.();
            }}
          />
          <div className="cl-grid">
            {curatedCollections.slice(0, 6).map((collection, index) => (
              <CollectionTile
                key={collection.id}
                collection={collection}
                index={index}
                onOpen={() => {
                  props.onOpenCollections?.(collection.id);
                }}
              />
            ))}
          </div>
        </section>
      ) : null}

      {tracks.length > 0 ? (
        <section className="space-y-3">
          <SectionHeader
            title="Titel"
            actionLabel={
              tracks.length > 24 && props.onOpenTitles
                ? `Alle ${String(tracks.length)} Titel`
                : showAllTracks
                  ? 'Weniger anzeigen'
                  : `Mehr anzeigen (${String(tracks.length)})`
            }
            onAction={
              tracks.length > 24 && props.onOpenTitles
                ? props.onOpenTitles
                : tracks.length > 8
                  ? () => {
                      setShowAllTracks((prev) => !prev);
                    }
                  : undefined
            }
          />

          <List ariaLabel="Titel auf der Startseite">
            {displayedTracks.map((track, idx) => {
              const meta = metaByTrackId[track.id];
              return (
                <TrackRow
                  key={track.id}
                  index={idx + 1}
                  title={track.title}
                  artist={localizeCatalogLabel(
                    meta?.artistCredit ?? 'Unbekannter Künstler',
                  )}
                  album={
                    meta?.albumTitle
                      ? localizeCatalogLabel(meta.albumTitle)
                      : undefined
                  }
                  coverSrc={
                    track.coverArtPath
                      ? sonoraApi.getCoverUrl(track.albumId ?? track.id, '128')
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
                    player.playTrackList(tracks, idx, metaByTrackId);
                  }}
                  onToggleFavorite={() => {
                    props.onToggleFavorite('track', track.id);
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
        </section>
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
