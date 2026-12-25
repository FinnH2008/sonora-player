import './galaxy.css';
import type { Track } from '@sonora/core';
import { useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { sonoraApi } from '../../client.js';
import { Cover, ErrorState, useToast } from '../../design-system/components.js';
import { Sheet } from '../../design-system/Sheet.js';
import { usePlayer } from '../../player/PlayerContext.js';
import {
  CloseIcon,
  HomeIcon,
  PauseIcon,
  PlayIcon,
  RouteIcon,
  SearchIcon,
  TargetIcon,
} from '../../studio/icons.js';
import { SPRING } from '../../studio/motion.js';
import { SaveTracksSheet } from '../playlists/PlaylistParts.js';
import {
  describeRoute,
  neighboursOf,
  type PlacedStar,
  placeStars,
  starCss,
} from './galaxy-camera.js';
import { GalaxyStage, type GalaxyStageHandle } from './GalaxyStage.js';

const NEIGHBOUR_COUNT = 25;
const SEARCH_LIMIT = 30;

function SkyButton({
  label,
  isActive = false,
  onClick,
  children,
}: {
  label: string;
  isActive?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <motion.button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={isActive}
      onClick={onClick}
      whileTap={{ scale: 0.86 }}
      transition={SPRING.snappy}
      className="st-focus relative flex h-11 w-11 cursor-pointer items-center justify-center rounded-full"
    >
      {isActive ? (
        <motion.span
          layoutId="galaxy-tool"
          transition={SPRING.snappy}
          className="absolute inset-0 rounded-full bg-[#f4f4f2]"
        />
      ) : null}
      <span className={`relative ${isActive ? 'text-[#0b0b0d]' : ''}`}>
        {children}
      </span>
    </motion.button>
  );
}

function StarSearch({
  stars,
  onChoose,
}: {
  stars: readonly PlacedStar[];
  onChoose: (index: number) => void;
}) {
  const [query, setQuery] = useState('');
  const needle = query.trim().toLocaleLowerCase('de');
  const matches = useMemo(() => {
    if (!needle) return [];
    const found: number[] = [];
    for (let i = 0; i < stars.length && found.length < SEARCH_LIMIT; i += 1) {
      const star = stars[i];
      if (
        star &&
        `${star.title} ${star.artist ?? ''}`
          .toLocaleLowerCase('de')
          .includes(needle)
      ) {
        found.push(i);
      }
    }
    return found;
  }, [stars, needle]);

  return (
    <div className="space-y-3">
      <div className="relative">
        <SearchIcon
          size={18}
          className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--st-text-2)]"
        />
        <input
          type="search"
          autoFocus
          aria-label="Titel oder Künstler suchen"
          placeholder="Titel oder Künstler"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
          }}
          className="sn-input h-12 rounded-full pl-10 text-[16px]"
        />
      </div>
      <ul aria-label="Gefundene Sterne" className="min-h-[180px]">
        {matches.map((index) => {
          const star = stars[index];
          return star ? (
            <li key={star.id}>
              <motion.button
                type="button"
                whileTap={{ scale: 0.98 }}
                transition={SPRING.snappy}
                onClick={() => {
                  onChoose(index);
                }}
                className="st-focus flex min-h-[56px] w-full cursor-pointer items-center gap-3 rounded-xl px-2 text-left hover:bg-[var(--st-fill)]"
              >
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{
                    background: starCss(star.energy),
                    boxShadow: `0 0 12px 2px ${starCss(star.energy, 0.7)}`,
                  }}
                />
                <span className="min-w-0">
                  <span className="block truncate text-[15px] font-medium">
                    {star.title}
                  </span>
                  <span className="block truncate text-[13px] text-[var(--st-text-2)]">
                    {star.artist ?? 'Unbekannter Künstler'}
                  </span>
                </span>
              </motion.button>
            </li>
          ) : null;
        })}
        {needle && matches.length === 0 ? (
          <li className="py-8 text-center text-[15px] text-[var(--st-text-2)]">
            Diesen Stern gibt es nicht.
          </li>
        ) : null}
      </ul>
    </div>
  );
}

/** Karte am unteren Rand, federt herein und lässt sich schließen. */
function SkyCard({
  cardKey,
  onClose,
  closeLabel,
  children,
}: {
  cardKey: string;
  onClose: () => void;
  closeLabel: string;
  children: ReactNode;
}) {
  return (
    <motion.section
      key={cardKey}
      initial={{ opacity: 0, y: 40, scale: 0.94 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 24, scale: 0.96, transition: { duration: 0.16 } }}
      transition={SPRING.soft}
      className="st-glass relative w-full rounded-[26px] p-3.5"
    >
      {children}
      <button
        type="button"
        aria-label={closeLabel}
        onClick={onClose}
        className="st-focus absolute right-2 top-2 flex h-10 w-10 cursor-pointer items-center justify-center rounded-full text-[var(--st-text-2)]"
      >
        <CloseIcon size={18} />
      </button>
    </motion.section>
  );
}

function CardButton({
  tone,
  disabled = false,
  onClick,
  children,
}: {
  tone: 'solid' | 'soft';
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <motion.button
      type="button"
      disabled={disabled}
      onClick={onClick}
      whileTap={{ scale: 0.95 }}
      transition={SPRING.bouncy}
      className={`st-focus flex h-11 min-w-0 flex-1 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-full px-3 text-[15px] font-semibold disabled:opacity-45 ${
        tone === 'solid'
          ? 'bg-[#f4f4f2] text-[#0b0b0d]'
          : 'bg-[var(--st-fill)] text-[var(--st-text)]'
      }`}
    >
      {children}
    </motion.button>
  );
}

/**
 * Musik-Galaxie: jeder Titel ein Stern. Links ist es ruhig, rechts wild, und
 * was ähnlich klingt, liegt nah beieinander.
 */
export function GalaxyView({
  libraryId,
  onOpenPlaylist,
}: {
  libraryId?: string | undefined;
  onOpenPlaylist: (playlistId: string) => void;
}) {
  const player = usePlayer();
  const { pushToast } = useToast();
  const stageRef = useRef<GalaxyStageHandle | null>(null);
  const [selected, setSelected] = useState(-1);
  const [route, setRoute] = useState<number[]>([]);
  const [isDrawing, setIsDrawing] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isHome, setIsHome] = useState(true);
  const [isBusy, setIsBusy] = useState(false);
  const [saveTracks, setSaveTracks] = useState<Track[] | null>(null);
  const galaxyQuery = useQuery({
    queryKey: ['galaxy', libraryId ?? 'all'],
    queryFn: () => sonoraApi.getGalaxy(libraryId),
    staleTime: 60_000,
    refetchInterval: (query) => {
      const data = query.state.data;
      return data && data.analyzedTracks < data.totalTracks ? 60_000 : false;
    },
  });
  const data = galaxyQuery.data;
  const stars = useMemo(() => placeStars(data?.stars ?? []), [data]);
  const indexById = useMemo(
    () => new Map(stars.map((star, index) => [star.id, index])),
    [stars],
  );
  const [mapVersion, setMapVersion] = useState(stars);
  if (mapVersion !== stars) {
    // Neue Karte: Die alten Nummern der Sterne gelten nicht mehr.
    setMapVersion(stars);
    setSelected(-1);
    setRoute([]);
  }

  const currentId = player.currentItem?.track.id;
  const playingIndex = currentId ? (indexById.get(currentId) ?? -1) : -1;
  const isOnRoute = route.includes(playingIndex);
  useEffect(() => {
    if (isOnRoute) stageRef.current?.followStar(playingIndex);
  }, [isOnRoute, playingIndex]);

  const loadTracks = useCallback(
    async (indices: readonly number[]): Promise<Track[]> => {
      const found = await Promise.all(
        indices.map(async (index) => {
          const star = stars[index];
          if (!star) return null;
          return sonoraApi.getTrack(star.id).then(
            (detail) => detail.track,
            () => null,
          );
        }),
      );
      return found.filter((track) => track !== null);
    },
    [stars],
  );

  async function withTracks(
    indices: readonly number[],
    use: (tracks: Track[]) => void,
  ): Promise<void> {
    setIsBusy(true);
    const tracks = await loadTracks(indices);
    setIsBusy(false);
    if (tracks.length === 0) {
      pushToast('Diese Titel konnten nicht geladen werden', 'danger');
      return;
    }
    use(tracks);
  }

  function play(indices: readonly number[]): void {
    void withTracks(indices, (tracks) => {
      player.playTrackList(
        tracks,
        0,
        Object.fromEntries(
          indices.flatMap((index) => {
            const star = stars[index];
            return star
              ? [
                  [
                    star.id,
                    { artistCredit: star.artist ?? 'Unbekannter Künstler' },
                  ],
                ]
              : [];
          }),
        ),
      );
    });
  }

  const star = stars[selected];
  const routeStars = route.flatMap((index) => stars[index] ?? []);
  const isSelectedPlaying = selected === playingIndex && player.isPlaying;
  const pending = data ? data.totalTracks - data.analyzedTracks : 0;
  const host = document.querySelector('.st-shell');

  const stage = (
    <div className="galaxy-stage" data-theme="dark" data-no-sheet-swipe="true">
      <h1 className="sr-only">Musik-Galaxie</h1>
      {stars.length > 0 ? (
        <GalaxyStage
          ref={stageRef}
          stars={stars}
          regions={data?.regions ?? []}
          playingIndex={playingIndex}
          selectedIndex={selected}
          route={route}
          isDrawing={isDrawing}
          onPick={(index) => {
            setSelected(index);
            if (index >= 0) {
              setRoute((current) => (current.includes(index) ? current : []));
              stageRef.current?.flyToStar(index);
            }
          }}
          onRoute={(next) => {
            setSelected(-1);
            setRoute(next);
            setIsDrawing(false);
          }}
          onAltitude={setIsHome}
        />
      ) : (
        <div className="galaxy-empty">
          {galaxyQuery.isError ? (
            <ErrorState
              title="Die Galaxie konnte nicht geladen werden"
              onRetry={() => {
                void galaxyQuery.refetch();
              }}
            />
          ) : (
            <>
              <span aria-hidden="true" className="galaxy-seed" />
              <p className="st-display text-[24px] font-bold" role="status">
                {galaxyQuery.isLoading
                  ? 'Sterne werden gezündet'
                  : (data?.totalTracks ?? 0) > 0
                    ? 'Deine Galaxie entsteht gerade'
                    : 'Noch kein Stern am Himmel'}
              </p>
              {data ? (
                <p className="max-w-[320px] text-[15px] text-[var(--st-text-2)]">
                  {data.totalTracks > 0
                    ? 'Sonora hört sich deine Musik im Hintergrund an. Jeder fertige Titel wird zu einem Stern.'
                    : 'Sobald Musik in deiner Mediathek liegt, leuchtet sie hier.'}
                </p>
              ) : null}
            </>
          )}
        </div>
      )}

      {stars.length > 0 ? (
        <div className="galaxy-panel">
          <AnimatePresence mode="popLayout" initial={false}>
            {star ? (
              <SkyCard
                key="star"
                cardKey="star"
                closeLabel="Auswahl aufheben"
                onClose={() => {
                  setSelected(-1);
                }}
              >
                <div className="flex items-center gap-3 pr-9">
                  <div className="h-14 w-14 shrink-0">
                    {' '}
                    <Cover
                      title={star.title}
                      subtitle={star.artist ?? undefined}
                      src={
                        star.hasCover
                          ? sonoraApi.getCoverUrl(star.id, '256')
                          : null
                      }
                      size="fill"
                      className="rounded-2xl"
                    />
                  </div>{' '}
                  <div className="min-w-0" aria-live="polite">
                    <p className="truncate text-[17px] font-semibold">
                      {star.title}
                    </p>
                    <p className="truncate text-[14px] text-[var(--st-text-2)]">
                      {star.artist ?? 'Unbekannter Künstler'}
                    </p>
                  </div>
                </div>
                <div className="mt-3 flex gap-2">
                  <CardButton
                    tone="solid"
                    disabled={isBusy}
                    onClick={() => {
                      if (selected === playingIndex) player.togglePlayPause();
                      else play([selected]);
                    }}
                  >
                    {isSelectedPlaying ? (
                      <PauseIcon size={17} />
                    ) : (
                      <PlayIcon size={17} />
                    )}
                    {isSelectedPlaying ? 'Pause' : 'Abspielen'}
                  </CardButton>
                  <CardButton
                    tone="soft"
                    disabled={isBusy}
                    onClick={() => {
                      const next = neighboursOf(
                        stars,
                        selected,
                        NEIGHBOUR_COUNT,
                      );
                      setRoute(next);
                      setSelected(-1);
                      play(next);
                    }}
                  >
                    Nachbarn spielen
                  </CardButton>
                </div>
              </SkyCard>
            ) : routeStars.length > 0 ? (
              <SkyCard
                key="route"
                cardKey="route"
                closeLabel="Sternbild verwerfen"
                onClose={() => {
                  setRoute([]);
                }}
              >
                <p
                  className="st-display pr-10 text-[20px] font-bold leading-tight"
                  aria-live="polite"
                >
                  {describeRoute(routeStars)}
                </p>
                <p className="text-[14px] text-[var(--st-text-2)]">
                  Dein Sternbild aus {routeStars.length} Titeln
                </p>
                <div className="galaxy-strip">
                  {route.map((index, i) => {
                    const item = stars[index];
                    return item ? (
                      <motion.button
                        key={item.id}
                        type="button"
                        aria-label={`${item.title} zeigen`}
                        onClick={() => {
                          stageRef.current?.flyToStar(index);
                        }}
                        initial={{ opacity: 0, scale: 0.4, y: 14 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        transition={{ ...SPRING.bouncy, delay: 0.05 * i }}
                        whileTap={{ scale: 0.88 }}
                        className="st-focus galaxy-strip__item"
                        data-active={index === playingIndex}
                      >
                        <Cover
                          title={item.title}
                          subtitle={item.artist ?? undefined}
                          src={
                            item.hasCover
                              ? sonoraApi.getCoverUrl(item.id, '128')
                              : null
                          }
                          size="fill"
                          className="rounded-xl"
                        />
                      </motion.button>
                    ) : null;
                  })}
                </div>
                <div className="mt-3 flex gap-2">
                  <CardButton
                    tone="solid"
                    disabled={isBusy}
                    onClick={() => {
                      if (isOnRoute) player.togglePlayPause();
                      else play(route);
                    }}
                  >
                    {isOnRoute && player.isPlaying ? (
                      <PauseIcon size={17} />
                    ) : (
                      <PlayIcon size={17} />
                    )}
                    {isOnRoute && player.isPlaying ? 'Pause' : 'Losfliegen'}
                  </CardButton>
                  <CardButton
                    tone="soft"
                    disabled={isBusy}
                    onClick={() => {
                      void withTracks(route, setSaveTracks);
                    }}
                  >
                    Als Playlist sichern
                  </CardButton>
                </div>
              </SkyCard>
            ) : (
              <motion.p
                key={isDrawing ? 'draw' : 'hint'}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, transition: { duration: 0.1 } }}
                className="galaxy-hint"
                role="status"
              >
                {isDrawing
                  ? 'Zieh eine Linie durch die Sterne'
                  : pending > 0
                    ? `Noch ${String(pending)} Titel werden zu Sternen`
                    : `${stars.length.toLocaleString('de-DE')} Titel, tippe einen Stern an`}
              </motion.p>
            )}
          </AnimatePresence>

          <motion.div
            layout="position"
            className="st-glass galaxy-tools"
            data-tour="galaxy-tools"
          >
            <SkyButton
              label="Stern suchen"
              onClick={() => {
                setIsSearchOpen(true);
              }}
            >
              <SearchIcon size={20} />
            </SkyButton>
            <SkyButton
              label={
                isDrawing ? 'Doch keine Linie ziehen' : 'Playlist zeichnen'
              }
              isActive={isDrawing}
              onClick={() => {
                setSelected(-1);
                setRoute([]);
                setIsDrawing((value) => !value);
              }}
            >
              <RouteIcon size={21} />
            </SkyButton>
            {playingIndex >= 0 ? (
              <SkyButton
                label="Zum laufenden Titel fliegen"
                onClick={() => {
                  stageRef.current?.flyToStar(playingIndex);
                }}
              >
                <TargetIcon size={20} />
              </SkyButton>
            ) : null}
            {isHome ? null : (
              <SkyButton
                label="Ganze Galaxie zeigen"
                onClick={() => {
                  setSelected(-1);
                  stageRef.current?.flyHome();
                }}
              >
                <HomeIcon size={20} />
              </SkyButton>
            )}
          </motion.div>
        </div>
      ) : null}
    </div>
  );

  return (
    <>
      {host ? createPortal(stage, host) : stage}
      <Sheet
        open={isSearchOpen}
        title="Stern suchen"
        onClose={() => {
          setIsSearchOpen(false);
        }}
      >
        <StarSearch
          stars={stars}
          onChoose={(index) => {
            setIsSearchOpen(false);
            setIsDrawing(false);
            setRoute([]);
            setSelected(index);
            stageRef.current?.flyToStar(index);
          }}
        />
      </Sheet>
      <SaveTracksSheet
        open={saveTracks !== null}
        suggestedName={`Sternbild: ${describeRoute(routeStars)}`}
        description="In der Musik-Galaxie gezeichnet"
        tracks={saveTracks ?? []}
        onClose={() => {
          setSaveTracks(null);
        }}
        onSaved={(playlistId) => {
          setSaveTracks(null);
          onOpenPlaylist(playlistId);
        }}
      />
    </>
  );
}
