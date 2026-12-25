import type { ListeningStatsResponse } from '@sonora/core';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { sonoraApi } from '../../client.js';
import { Cover } from '../../design-system/components.js';
import { CountUp } from '../../studio/CountUp.js';
import { CloseIcon, PlayIcon, ShareIcon } from '../../studio/icons.js';
import { SPRING } from '../../studio/motion.js';
import { trackCoverUrl } from '../playlists/playlist-helpers.js';
import {
  formatListeningDurationHuman,
  formatMonthLongDe,
} from './stats-helpers.js';

type YearReview = ListeningStatsResponse['yearInReview'];

const PAGE_SECONDS = 7;

interface StoryPage {
  id: string;
  lights: readonly [string, string];
  /** Kurzfassung für Screenreader. */
  spoken: string;
  body: ReactNode;
}

function Lead({ children }: { children: ReactNode }) {
  return (
    <motion.p
      initial={{ opacity: 0, y: 24 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...SPRING.soft, delay: 0.15 }}
      className="text-balance text-[21px] font-medium leading-snug"
    >
      {children}
    </motion.p>
  );
}

function Big({
  children,
  delay = 0.35,
}: {
  children: ReactNode;
  delay?: number;
}) {
  return (
    <motion.p
      initial={{ opacity: 0, scale: 0.7, y: 40 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      transition={{ ...SPRING.soft, delay }}
      className="st-display text-balance break-words text-[clamp(44px,14vw,104px)] font-extrabold leading-[0.98]"
    >
      {children}
    </motion.p>
  );
}

function buildPages(
  review: YearReview,
  onPlayTop: (() => void) | undefined,
  onShare: () => void,
): StoryPage[] {
  const minutes = Math.max(1, Math.round(review.totalListenMs / 60_000));
  const pages: StoryPage[] = [
    {
      id: 'time',
      lights: ['#c2362b', '#5a1f7a'],
      spoken: `${String(review.year)} hast du ${String(minutes)} Minuten Musik gehört.`,
      body: (
        <>
          <Lead>{review.year} liefen bei dir</Lead>
          <Big>
            <CountUp
              value={minutes}
              duration={1.8}
              format={(value) => Math.round(value).toLocaleString('de-DE')}
            />
            <br />
            Minuten
          </Big>
          <Lead>
            An {review.activeDays} {review.activeDays === 1 ? 'Tag' : 'Tagen'}{' '}
            war Musik dabei.
          </Lead>
        </>
      ),
    },
  ];
  if (review.topArtist) {
    const { artist, playCount, totalListenMs } = review.topArtist;
    pages.push({
      id: 'artist',
      lights: ['#1f5fa8', '#1a8f82'],
      spoken: `Am meisten gehört hast du ${artist.name}, ${String(playCount)} Mal.`,
      body: (
        <>
          <Lead>Niemand lief öfter als</Lead>
          <motion.div
            initial={{ scale: 0, rotate: -40 }}
            animate={{ scale: 1, rotate: 0 }}
            transition={{ ...SPRING.bouncy, delay: 0.25 }}
            className="mx-auto w-[min(58vw,36vh)] overflow-hidden rounded-full"
          >
            <Cover
              title={artist.name}
              src={sonoraApi.getCoverUrl(artist.id, '512')}
              size="fill"
              className="rounded-full"
            />
          </motion.div>
          <Big delay={0.5}>{artist.name}</Big>
          <Lead>
            {playCount} Mal, zusammen{' '}
            {formatListeningDurationHuman(totalListenMs)}
          </Lead>
        </>
      ),
    });
  }
  if (review.topTrack) {
    const { track, artistName, playCount } = review.topTrack;
    pages.push({
      id: 'track',
      lights: ['#a8641f', '#8f1f3f'],
      spoken: `Dein Titel des Jahres: ${track.title} von ${artistName}.`,
      body: (
        <>
          <Lead>Dein Titel des Jahres</Lead>
          <motion.div
            initial={{ x: '80vw', rotate: 200 }}
            animate={{ x: 0, rotate: 0 }}
            transition={{ ...SPRING.glide, delay: 0.15 }}
            className="mx-auto w-[min(64vw,38vh)]"
          >
            <div className="hs-vinyl aspect-square p-[26%]">
              <div className="h-full w-full overflow-hidden rounded-full">
                <Cover
                  title={track.title}
                  src={trackCoverUrl(track, '256')}
                  size="fill"
                  className="rounded-full"
                />
              </div>
            </div>
          </motion.div>
          <Big delay={0.5}>{track.title}</Big>
          <Lead>
            {artistName}, {playCount} Mal gehört
          </Lead>
          {onPlayTop ? (
            <motion.button
              type="button"
              data-story-control="true"
              onClick={onPlayTop}
              whileTap={{ scale: 0.94 }}
              className="st-focus mx-auto flex h-12 cursor-pointer items-center gap-2 rounded-full bg-[#f4f4f2] px-6 text-[16px] font-semibold text-[#0b0b0d]"
            >
              <PlayIcon size={18} />
              Abspielen
            </motion.button>
          ) : null}
        </>
      ),
    });
  }
  if (review.peakMonth) {
    const month = formatMonthLongDe(review.peakMonth);
    pages.push({
      id: 'month',
      lights: ['#6a7a1f', '#1f6a4a'],
      spoken: `Dein stärkster Monat war ${month}.`,
      body: (
        <>
          <Lead>So viel wie im</Lead>
          <Big>{month}</Big>
          <Lead>hast du sonst in keinem Monat gehört.</Lead>
        </>
      ),
    });
  }
  pages.push({
    id: 'sum',
    lights: ['#4a3aa8', '#c23a6a'],
    spoken: `Zusammen ${String(review.uniqueTracks)} Titel von ${String(review.uniqueArtists)} Künstlern.`,
    body: (
      <>
        <Big delay={0.15}>Dein {review.year}</Big>
        <dl className="mx-auto w-full max-w-[420px] text-left text-[19px]">
          {(
            [
              ['Titel', String(review.uniqueTracks)],
              ['Künstler', String(review.uniqueArtists)],
              ['Hörzeit', formatListeningDurationHuman(review.totalListenMs)],
              ['Genre', review.topGenre],
            ] as const
          ).map(([label, value], index) =>
            value ? (
              <motion.div
                key={label}
                initial={{ opacity: 0, x: index % 2 === 0 ? -80 : 80 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ ...SPRING.soft, delay: 0.35 + index * 0.12 }}
                className="flex items-baseline justify-between gap-4 border-b border-[rgba(255,255,255,0.25)] py-3.5"
              >
                <dt className="opacity-80">{label}</dt>
                <dd className="st-display min-w-0 truncate text-[24px] font-bold">
                  {value}
                </dd>
              </motion.div>
            ) : null,
          )}
        </dl>
        <motion.button
          type="button"
          data-story-control="true"
          onClick={onShare}
          initial={{ opacity: 0, scale: 0.6 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ ...SPRING.bouncy, delay: 0.9 }}
          whileTap={{ scale: 0.94 }}
          className="st-focus mx-auto flex h-12 cursor-pointer items-center gap-2 rounded-full bg-[#f4f4f2] px-6 text-[16px] font-semibold text-[#0b0b0d]"
        >
          <ShareIcon size={19} />
          Teilen
        </motion.button>
      </>
    ),
  });
  return pages;
}

/** Rückblick in Vollbild: läuft von selbst, Tippen blättert, Halten pausiert. */
export function YearStory({
  review,
  onPlayTop,
  onShare,
  onClose,
}: {
  review: YearReview;
  onPlayTop: () => void;
  onShare: () => void;
  onClose: () => void;
}) {
  const reduceMotion = useReducedMotion() ?? false;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const pressedAtRef = useRef(0);
  const pages = buildPages(review, onPlayTop, onShare);
  const page = pages[Math.min(index, pages.length - 1)];
  const lastIndex = pages.length - 1;

  function go(step: number) {
    setIndex((prev) => Math.max(0, Math.min(lastIndex, prev + step)));
  }

  useEffect(() => {
    const previousFocus = document.activeElement;
    rootRef.current?.focus();
    return () => {
      if (previousFocus instanceof HTMLElement) previousFocus.focus();
    };
  }, []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        closeRef.current();
      } else if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        event.preventDefault();
        event.stopImmediatePropagation();
        const step = event.key === 'ArrowRight' ? 1 : -1;
        setIndex((prev) => Math.max(0, Math.min(lastIndex, prev + step)));
      } else if (event.key === 'Tab' && rootRef.current) {
        const buttons = [...rootRef.current.querySelectorAll('button')];
        const at = buttons.findIndex((el) => el === document.activeElement);
        const next =
          buttons[
            (at + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length
          ];
        event.preventDefault();
        next?.focus();
      }
    }
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [lastIndex]);

  if (!page) return null;

  return createPortal(
    <motion.div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label={`Rückblick ${String(review.year)}`}
      tabIndex={-1}
      className="hs-story outline-none"
      data-paused={paused}
      style={{ ['--hs-page' as string]: `${String(PAGE_SECONDS)}s` }}
      initial={{ opacity: 0, scale: 0.9 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{
        opacity: 0,
        scale: 0.94,
        transition: { duration: 0.22, ease: 'easeIn' },
      }}
      transition={SPRING.glide}
      onPointerDown={(event) => {
        if (
          event.target instanceof Element &&
          event.target.closest('[data-story-control]')
        ) {
          return;
        }
        pressedAtRef.current = Date.now();
        setPaused(true);
      }}
      onPointerCancel={() => {
        pressedAtRef.current = 0;
        setPaused(false);
      }}
      onPointerUp={(event) => {
        setPaused(false);
        const held = Date.now() - pressedAtRef.current;
        const wasPressed = pressedAtRef.current > 0;
        pressedAtRef.current = 0;
        if (!wasPressed || held > 350) return;
        go(event.clientX < window.innerWidth * 0.3 ? -1 : 1);
      }}
    >
      <AnimatePresence>
        <motion.div
          key={page.id}
          aria-hidden="true"
          className="absolute inset-0"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 1.1 }}
        >
          {page.lights.map((color, light) => (
            <div
              key={color}
              className="hs-story__light"
              style={{
                left: light === 0 ? '-60vmax' : 'auto',
                right: light === 1 ? '-60vmax' : 'auto',
                top: light === 0 ? '-50vmax' : 'auto',
                bottom: light === 1 ? '-60vmax' : 'auto',
                background: `radial-gradient(closest-side, ${color}, transparent)`,
              }}
            />
          ))}
        </motion.div>
      </AnimatePresence>
      <div className="absolute inset-x-4 top-[calc(12px+env(safe-area-inset-top))] z-10">
        <div className="flex gap-1.5" aria-hidden="true">
          {pages.map((entry, at) => (
            <span
              key={entry.id}
              className="h-[3px] flex-1 overflow-hidden rounded-full bg-[rgba(255,255,255,0.28)]"
            >
              {at < index || (at === index && reduceMotion) ? (
                <span className="block h-full bg-[#ffffff]" />
              ) : at === index ? (
                <span
                  className="hs-story__tick block h-full bg-[#ffffff]"
                  onAnimationEnd={() => {
                    if (at < lastIndex) go(1);
                  }}
                />
              ) : null}
            </span>
          ))}
        </div>
        <button
          type="button"
          aria-label="Rückblick schließen"
          data-story-control="true"
          onClick={onClose}
          className="st-focus ml-auto mt-2 flex h-11 w-11 cursor-pointer items-center justify-center rounded-full"
        >
          <CloseIcon size={22} />
        </button>
      </div>
      <p className="sr-only" role="status">
        {page.spoken}
      </p>
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.div
          key={page.id}
          initial={{ opacity: 0, x: 90, rotate: 2 }}
          animate={{ opacity: 1, x: 0, rotate: 0 }}
          exit={{ opacity: 0, x: -90, rotate: -2 }}
          transition={SPRING.glide}
          className="absolute inset-0 flex flex-col justify-center gap-6 px-6 pb-10 pt-24 text-center"
        >
          {page.body}
        </motion.div>
      </AnimatePresence>
    </motion.div>,
    document.body,
  );
}
