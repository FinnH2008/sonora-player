import type { JamSession } from '@sonora/core';
import { AnimatePresence, motion } from 'motion/react';
import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CloseIcon } from '../../studio/icons.js';
import { useScreenAwake } from '../../utils/screen-awake.js';
import { SPRING } from '../../studio/motion.js';
import type { ExtractedCoverPalette } from '../player/cover-colors.js';
import { trackCoverUrl } from '../playlists/playlist-helpers.js';
import { LightWall, type LightWallHandle } from './LightWall.js';
import {
  contendersOf,
  type PartyPerson,
  rulesOf,
  wishAuthor,
} from './party-model.js';
import {
  NowTitle,
  PartyProgress,
  PeopleRow,
  PersonBadge,
  usePartyClock,
  WishFlights,
} from './PartyParts.js';
import {
  ReactionSky,
  type ReactionSkyHandle,
  useReactionSky,
} from './PartyReactions.js';
import { VoteRace } from './PartyVotes.js';
import { useWishFlights } from './useWishFlights.js';

/** So lange zeigt die Wand den Code, danach kurz das Licht. */
const CODE_MS = 24_000;
const LIGHT_MS = 6_000;

/** Großbild für Fernseher oder Tablet: Lichtwand, Code, was läuft. */
export function PartyScreen({
  session,
  receivedAtMs,
  people,
  link,
  palette,
  onClose,
}: {
  session: JamSession;
  receivedAtMs: number;
  people: readonly PartyPerson[];
  link: string;
  palette: ExtractedCoverPalette;
  onClose: () => void;
}) {
  const wallRef = useRef<LightWallHandle | null>(null);
  const wallBoxRef = useRef<HTMLDivElement | null>(null);
  const skyRef = useRef<ReactionSkyHandle | null>(null);
  useReactionSky(skyRef, wallRef, true);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [showCode, setShowCode] = useState(false);
  const positionMs = usePartyClock(session, receivedAtMs);
  const { flights, registerBadge, land } = useWishFlights(
    session,
    wallRef,
    wallBoxRef,
  );
  const guestsAllowed = rulesOf(session).guestAccessEnabled;
  const track = session.currentTrack;
  const next = session.queueTracks[session.currentIndex + 1] ?? null;
  const contenders = contendersOf(session, 5);
  const lastWish = session.suggestions[0] ?? null;
  useScreenAwake();

  useEffect(() => {
    if (!guestsAllowed) {
      setShowCode(false);
      return undefined;
    }
    const timer = window.setTimeout(
      () => {
        setShowCode((value) => !value);
      },
      showCode ? CODE_MS : LIGHT_MS,
    );
    return () => {
      window.clearTimeout(timer);
    };
  }, [showCode, guestsAllowed]);

  useEffect(() => {
    const previous = document.activeElement;
    rootRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, [onClose]);

  return createPortal(
    <motion.div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label={`Großbild: ${session.name}`}
      tabIndex={-1}
      initial={{ opacity: 0, scale: 1.06 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 1.04 }}
      transition={SPRING.glide}
      className="party-stage party-screen focus:outline-none"
    >
      <div
        aria-hidden="true"
        className="st-pulse party-stage__light"
        style={
          {
            '--party-a': palette.mesh1Hex,
            '--party-b': palette.mesh2Hex,
          } as CSSProperties
        }
      />
      <div
        className="grid min-h-full content-center items-center gap-8 p-6 sm:p-12 lg:grid-cols-[auto_minmax(0,1fr)] lg:gap-[5vw]"
        style={{ paddingTop: 'max(72px, env(safe-area-inset-top))' }}
      >
        <div
          ref={wallBoxRef}
          className="mx-auto w-[min(86vw,72vh)] lg:w-[min(48vw,80vh)]"
        >
          <LightWall
            ref={wallRef}
            code={link}
            showCode={showCode && guestsAllowed}
            coverSrc={track ? trackCoverUrl(track, '512') : null}
            colorA={palette.mesh1Hex}
            colorB={palette.mesh2Hex}
            isPlaying={session.isPlaying}
            label={
              guestsAllowed ? `QR-Code zur Party ${session.name}` : 'Lichtwand'
            }
          />
        </div>
        <div className="min-w-0 space-y-7">
          <p className="text-[clamp(18px,2vw,30px)] font-semibold">
            {session.name}
          </p>
          <NowTitle track={track} fallback="Gleich geht es los" size="lg" />
          {track ? (
            <PartyProgress
              positionMs={positionMs}
              durationMs={track.durationMs}
            />
          ) : null}
          {contenders.length > 0 ? (
            <VoteRace contenders={contenders} canVote={guestsAllowed} />
          ) : next ? (
            <p className="truncate text-[clamp(16px,1.5vw,22px)] text-[#f4f4f2]/75">
              Danach: {next.title}
            </p>
          ) : null}
          <PeopleRow people={people} registerBadge={registerBadge} />
          <AnimatePresence mode="popLayout" initial={false}>
            {lastWish ? (
              <motion.p
                key={lastWish.id}
                initial={{ opacity: 0, y: 30, scale: 0.9 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -20 }}
                transition={SPRING.bouncy}
                className="flex items-center gap-3 text-[clamp(16px,1.5vw,22px)]"
              >
                <PersonBadge name={wishAuthor(lastWish).name} size={36} />
                <span className="min-w-0 truncate">
                  {wishAuthor(lastWish).name} wünscht sich „
                  {lastWish.track.title}“
                </span>
              </motion.p>
            ) : null}
          </AnimatePresence>
          {guestsAllowed ? (
            <p className="text-[clamp(16px,1.5vw,22px)]">
              Code{' '}
              <span className="party-code text-[1.5em] font-bold">
                {session.inviteCode}
              </span>
            </p>
          ) : null}
        </div>
      </div>
      <button
        type="button"
        aria-label="Großbild schließen"
        onClick={onClose}
        className="party-round fixed right-4 bg-[#08080a]/50"
        style={{ top: 'max(16px, env(safe-area-inset-top))' }}
      >
        <CloseIcon size={22} />
      </button>
      <WishFlights flights={flights} onLand={land} />
      <ReactionSky ref={skyRef} size="lg" />
    </motion.div>,
    document.body,
  );
}
