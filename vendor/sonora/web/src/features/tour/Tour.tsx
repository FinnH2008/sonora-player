import './tour.css';
import { useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { sonoraApi } from '../../client.js';
import { Button } from '../../design-system/components.js';
import { getFocusableElements } from '../../design-system/Sheet.js';
import { getBuiltInAudioPresetEntry } from '@sonora/core';
import { usePlayer } from '../../player/PlayerContext.js';
import { SPRING, staggerDelay } from '../../studio/motion.js';
import { triggerHapticFeedback } from '../../utils/gestures.js';
import {
  type Box,
  placeCard,
  placeCardBelowPage,
  type TourPage,
  type TourSituation,
  tourChapters,
  tourSteps,
} from './tour-model.js';

const SPOT_PADDING = 8;

function isSameBox(a: Box | null, b: Box | null): boolean {
  if (!a || !b) return a === b;
  return (
    Math.abs(a.left - b.left) < 0.5 &&
    Math.abs(a.top - b.top) < 0.5 &&
    Math.abs(a.width - b.width) < 0.5 &&
    Math.abs(a.height - b.height) < 0.5
  );
}

/** Folgt dem gezeigten Element, auch während es noch hereinfährt. */
function useTargetBox(target: string | undefined): Box | null {
  const [box, setBox] = useState<Box | null>(null);
  useEffect(() => {
    let current: Box | null = null;
    let frame = 0;
    const measure = () => {
      frame = requestAnimationFrame(measure);
      const element = target
        ? document.querySelector(`[data-tour="${target}"]`)
        : null;
      const rect = element?.getBoundingClientRect();
      const next =
        rect && rect.width > 0 && rect.bottom > 0
          ? {
              left: rect.left - SPOT_PADDING,
              top: rect.top - SPOT_PADDING,
              width: rect.width + SPOT_PADDING * 2,
              height: rect.height + SPOT_PADDING * 2,
            }
          : null;
      if (isSameBox(current, next)) return;
      current = next;
      setBox(next);
    };
    setBox(null);
    measure();
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [target]);
  return box;
}

/**
 * Rundgang durch die echte App: Er öffnet die Seiten selbst und legt Licht
 * auf das, worum es gerade geht.
 */
export function Tour({
  situation,
  onOpenPage,
  onOpenMore,
  onClose,
}: {
  situation: Pick<TourSituation, 'hasMusic' | 'isAdmin' | 'isStandalone'>;
  onOpenPage: (page: TourPage) => void;
  onOpenMore: (open: boolean) => void;
  onClose: () => void;
}) {
  const player = usePlayer();
  const reduceMotion = useReducedMotion() ?? false;
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [stepId, setStepId] = useState('welcome');
  const [isStarting, setIsStarting] = useState(false);
  const [card, setCard] = useState({ width: 340, height: 220 });
  const [view, setView] = useState({
    width: window.innerWidth,
    height: window.innerHeight,
  });
  const hasTrack =
    player.currentItem !== null && player.activeRadioStation === null;
  const [hasKeyboard] = useState(
    () => window.matchMedia('(hover: hover) and (pointer: fine)').matches,
  );
  const trackId = hasTrack ? player.currentItem?.track.id : undefined;
  const lyrics = useQuery({
    queryKey: ['tour', 'lyrics', trackId],
    queryFn: () => sonoraApi.getTrackLyrics(trackId ?? '', false),
    enabled: trackId !== undefined,
    retry: false,
  });
  const scene: TourSituation = {
    ...situation,
    hasTrack,
    isPlaying: player.isPlaying,
    hasKeyboard,
    hasSpeaker: player.speaker !== null,
    hasLyrics: lyrics.data?.lyrics?.isSynced === true,
  };
  const steps = tourSteps(scene);
  const chapters = tourChapters(steps, 0);
  // Zur Auswahl steht auch, was erst mit laufender Musik zu sehen ist.
  const allSteps = tourSteps({
    ...scene,
    hasTrack: situation.hasMusic,
    isPlaying: true,
  });
  // Startet die Musik von selbst, ist die Frage danach erledigt.
  const shownId =
    stepId === 'play' && hasTrack && player.isPlaying ? 'dock' : stepId;
  const index = Math.max(
    0,
    steps.findIndex((step) => step.id === shownId),
  );
  const step = steps[index];
  const chapter = chapters.find(({ id }) => id === step?.chapter);
  const box = useTargetBox(step?.target);

  const actions = useRef({ player, onOpenPage, onOpenMore, onClose });
  actions.current = { player, onOpenPage, onOpenMore, onClose };

  const finish = () => {
    onOpenMore(false);
    player.setPlayerSheetOpen(false);
    onOpenPage('overview');
    onClose();
  };
  const go = (nextIndex: number) => {
    const next = steps[nextIndex];
    triggerHapticFeedback(8);
    if (next) setStepId(next.id);
    else finish();
  };

  // Die Bühne für den Schritt aufbauen.
  const stage = step?.stage ?? 'pages';
  const page = step?.page;
  useEffect(() => {
    const {
      player: live,
      onOpenPage: openPage,
      onOpenMore: more,
    } = actions.current;
    more(stage === 'more');
    if (stage === 'player') live.openFullscreenAtTab('now-playing');
    else if (stage === 'lyrics') live.openFullscreenAtTab('lyrics');
    else if (stage === 'queue') live.openFullscreenAtTab('queue');
    else if (stage === 'lab') live.openFullscreenAtTab('effects');
    else live.setPlayerSheetOpen(false);
    if (page) openPage(page);
  }, [page, stage]);

  // Vorführen, und danach klingt und steht alles wieder wie zuvor.
  const sound = step?.sound;
  useEffect(() => {
    if (!sound) return undefined;
    return actions.current.player.borrowSound(
      getBuiltInAudioPresetEntry(sound).defaultDefinition,
    );
  }, [sound]);
  const showsTurntable = step?.showsTurntable === true;
  useEffect(() => {
    if (!showsTurntable) return undefined;
    const show = (isShown: boolean) => {
      window.dispatchEvent(
        new CustomEvent('sonora:show-turntable', { detail: isShown }),
      );
    };
    // Der Player muss dafür schon offen sein.
    const timer = window.setTimeout(show, 350, true);
    return () => {
      window.clearTimeout(timer);
      show(false);
    };
  }, [showsTurntable]);

  // Geöffnete Blätter holen sich den Fokus, die Karte bekommt ihn danach.
  useEffect(() => {
    const focus = () => {
      cardRef.current
        ?.querySelector<HTMLElement>('[data-tour-next]')
        ?.focus({ preventScroll: true });
    };
    focus();
    const timer = window.setTimeout(focus, 450);
    return () => {
      window.clearTimeout(timer);
    };
  }, [stepId]);

  useLayoutEffect(() => {
    const measure = () => {
      setView({ width: window.innerWidth, height: window.innerHeight });
      const element = cardRef.current;
      if (element) {
        setCard({ width: element.offsetWidth, height: element.offsetHeight });
      }
    };
    measure();
    // Die Karte wächst mit ihrem Text, auch während er noch wechselt.
    const observer = new ResizeObserver(measure);
    if (cardRef.current) observer.observe(cardRef.current);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  const keys = useRef({ go, finish, index });
  keys.current = { go, finish, index };
  useEffect(() => {
    // Vor allen anderen Tastenkürzeln, solange der Rundgang läuft.
    const onKeyDown = (event: KeyboardEvent) => {
      event.stopImmediatePropagation();
      const { go: move, finish: stop, index: at } = keys.current;
      if (event.key === 'Escape') {
        event.preventDefault();
        stop();
      } else if (event.key === 'ArrowRight') move(at + 1);
      else if (event.key === 'ArrowLeft' && at > 0) move(at - 1);
      else if (event.key === 'Tab' && cardRef.current) {
        event.preventDefault();
        const focusable = getFocusableElements(cardRef.current);
        const from = focusable.findIndex((el) => el === document.activeElement);
        const to =
          (from + (event.shiftKey ? -1 : 1) + focusable.length) %
          Math.max(1, focusable.length);
        focusable[to]?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, []);

  if (!step) return null;

  const startMusic = async (nextId = 'dock') => {
    if (hasTrack) {
      if (!player.isPlaying) player.togglePlayPause();
      setStepId(nextId);
      return;
    }
    setIsStarting(true);
    try {
      const { items } = await sonoraApi.listTracks({
        limit: 30,
        sortBy: 'recent',
      });
      if (items.length === 0) {
        setStepId('radio');
        return;
      }
      player.playTrackList(items, 0);
      setStepId(nextId);
    } catch {
      setStepId('radio');
    } finally {
      setIsStarting(false);
    }
  };

  const spot = box ?? {
    left: view.width / 2,
    top: view.height / 2,
    width: 0,
    height: 0,
  };
  const showsPage = step.showsPage === true;
  const at = showsPage
    ? placeCardBelowPage(card, view)
    : placeCard(box, card, view);
  const canTry = step.tryIt !== undefined && box !== null;
  const transition = reduceMotion ? { duration: 0 } : SPRING.glide;
  const isLast = index === steps.length - 1;

  return createPortal(
    <motion.div
      className="tour"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.3 }}
    >
      <div
        aria-hidden="true"
        className="tour__shield"
        style={
          canTry
            ? {
                clipPath: `path(evenodd, 'M0 0H${String(view.width)}V${String(view.height)}H0Z M${String(box.left)} ${String(box.top)}h${String(box.width)}v${String(box.height)}h${String(-box.width)}Z')`,
              }
            : undefined
        }
      />
      <motion.div
        aria-hidden="true"
        className="st-pulse tour__light"
        data-lit={box !== null}
        data-page={showsPage}
        initial={false}
        animate={{
          x: spot.left,
          y: spot.top,
          width: spot.width,
          height: spot.height,
        }}
        transition={transition}
      />
      <motion.div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tour-title"
        aria-describedby="tour-text"
        className="tour__card st-glass"
        initial={false}
        animate={{ x: at.left, y: at.top }}
        transition={transition}
      >
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={step.id}
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, x: 22 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, transition: { duration: 0.1 } }}
            transition={SPRING.soft}
          >
            {index > 0 ? (
              <p className="mb-1 text-[13px] font-semibold text-[var(--st-accent)]">
                {chapter?.title}
              </p>
            ) : null}
            <h2
              id="tour-title"
              className="st-display text-[24px] font-bold leading-tight"
            >
              {step.title}
            </h2>
            <p
              id="tour-text"
              className="mt-2 text-[16px] leading-relaxed text-[var(--st-text-2)]"
            >
              {step.text}
            </p>
            {canTry ? (
              <motion.p
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ ...SPRING.bouncy, delay: 0.5 }}
                className="mt-3 text-[15px] font-semibold text-[var(--st-text)]"
              >
                {step.tryIt}
              </motion.p>
            ) : null}
            {index === 0 ? (
              <ul className="mt-4 grid grid-cols-2 gap-2">
                {tourChapters(allSteps, 0)
                  .slice(1)
                  .map((entry, position) => (
                    <motion.li
                      key={entry.id}
                      initial={{ opacity: 0, y: 14, scale: 0.9 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      transition={{
                        ...SPRING.bouncy,
                        delay: 0.25 + staggerDelay(position, 0.06),
                      }}
                      className="last:odd:col-span-2"
                    >
                      <button
                        type="button"
                        className="tour__chapter st-focus"
                        disabled={isStarting}
                        onClick={() => {
                          const first = allSteps[entry.firstIndex]?.id;
                          triggerHapticFeedback(8);
                          if (
                            situation.hasMusic &&
                            (entry.id === 'player' || entry.id === 'sound')
                          ) {
                            void startMusic(first);
                          } else if (steps.some(({ id }) => id === first)) {
                            setStepId(first ?? 'overview');
                          } else {
                            // Ohne Musik fehlt der erste Schritt, der nächste passt.
                            go(
                              steps.findIndex(
                                ({ chapter: id }) => id === entry.id,
                              ),
                            );
                          }
                        }}
                      >
                        {entry.title}
                      </button>
                    </motion.li>
                  ))}
              </ul>
            ) : null}
          </motion.div>
        </AnimatePresence>
        <div
          className="tour__groove"
          role="img"
          aria-label={`Schritt ${String(index + 1)} von ${String(steps.length)}`}
        >
          {tourChapters(steps, index).map((entry) => (
            <i key={entry.id}>
              <b style={{ transform: `scaleX(${String(entry.filled)})` }} />
            </i>
          ))}
        </div>
        <div className="flex items-center justify-between gap-2">
          {isLast ? (
            <span />
          ) : (
            <Button variant="ghost" onClick={finish}>
              Beenden
            </Button>
          )}
          <span className="flex gap-2">
            {step.playsMusic ? (
              <Button
                variant="secondary"
                onClick={() => {
                  go(index + 1);
                }}
              >
                Ohne Musik
              </Button>
            ) : index > 0 ? (
              <Button
                variant="secondary"
                onClick={() => {
                  go(index - 1);
                }}
              >
                Zurück
              </Button>
            ) : null}
            <button
              type="button"
              data-tour-next="true"
              disabled={isStarting}
              className="sn-btn sn-btn-primary"
              onClick={() => {
                if (step.playsMusic) void startMusic();
                else go(index + 1);
              }}
            >
              {step.playsMusic
                ? 'Etwas anspielen'
                : isLast
                  ? 'Los geht’s'
                  : index === 0
                    ? 'Alles zeigen'
                    : 'Weiter'}
            </button>
          </span>
        </div>
      </motion.div>
    </motion.div>,
    document.body,
  );
}
