import './party.css';
import { useQuery } from '@tanstack/react-query';
import {
  animate,
  AnimatePresence,
  motion,
  useReducedMotion,
} from 'motion/react';
import {
  type CSSProperties,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { type PublicUserDto, sonoraApi } from '../../client.js';
import { usePlayer } from '../../player/PlayerContext.js';
import { useCoverPalette } from '../../studio/CatalogParts.js';
import { SPRING } from '../../studio/motion.js';
import { trackCoverUrl } from '../playlists/playlist-helpers.js';
import { serverOrigin } from '../../utils/server-origin.js';
import { LightWall, type LightWallHandle } from './LightWall.js';
import { guestsOf, partyPeople, partyUrl, rulesOf } from './party-model.js';
import { useParty } from './PartyContext.js';
import { PartyGuestView } from './PartyGuestView.js';
import { PartyEntrances, StartPanel } from './PartyLobby.js';
import { PartyBoard, RoomPanel } from './PartyRoom.js';
import { WishFlights } from './PartyParts.js';
import {
  ReactionSky,
  type ReactionSkyHandle,
  useReactionSky,
} from './PartyReactions.js';
import { PartyScreen } from './PartyScreen.js';
import { useWishFlights } from './useWishFlights.js';

/**
 * Party-Seite. Die Lichtwand steht durchgehend; Start, Raum und Einladung
 * wechseln nur, was sie zeigt.
 */
export function PartyView({ currentUser }: { currentUser: PublicUserDto }) {
  const party = useParty();
  const player = usePlayer();
  const { session } = party;
  const reduceMotion = useReducedMotion() ?? false;
  const [showCode, setShowCode] = useState(true);
  const [isScreenOpen, setScreenOpen] = useState(false);
  const [guestCode, setGuestCode] = useState<string | null>(null);
  const wallRef = useRef<LightWallHandle | null>(null);
  const skyRef = useRef<ReactionSkyHandle | null>(null);
  useReactionSky(skyRef, wallRef, !isScreenOpen);
  const wallBoxRef = useRef<HTMLDivElement | null>(null);

  const jamsQuery = useQuery({
    queryKey: ['jams', 'list'],
    queryFn: () => sonoraApi.listJamSessions(),
    refetchInterval: session ? false : 5000,
  });
  const track = session
    ? session.currentTrack
    : (player.currentItem?.track ?? null);
  const palette = useCoverPalette(
    track ? trackCoverUrl(track, '512') : null,
    track?.title ?? 'Party',
  );
  const guestsAllowed = session ? rulesOf(session).guestAccessEnabled : false;
  const link = session
    ? partyUrl(jamsQuery.data?.lanBaseUrl ?? serverOrigin(), session.inviteCode)
    : null;
  const people = useMemo(
    () => (session ? partyPeople(session.participants, guestsOf(session)) : []),
    [session],
  );
  const { flights, registerBadge, land } = useWishFlights(
    session,
    wallRef,
    wallBoxRef,
  );
  // Neu im Raum: nach oben, dort baut sich der Code auf. Selbst geführt, weil
  // der Umbau darunter das weiche Scrollen des Browsers abbricht.
  const sessionId = session?.id ?? null;
  const shownIdRef = useRef(sessionId);
  useEffect(() => {
    if (shownIdRef.current === sessionId) return undefined;
    shownIdRef.current = sessionId;
    if (!sessionId || window.scrollY === 0) return undefined;
    const move = animate(window.scrollY, 0, {
      duration: reduceMotion ? 0 : 0.5,
      ease: 'easeInOut',
      onUpdate: (top) => {
        window.scrollTo(0, top);
      },
    });
    return () => {
      move.stop();
    };
  }, [sessionId, reduceMotion]);
  const isCodeShown = showCode && guestsAllowed;

  return (
    <div className="space-y-10">
      <section
        aria-label={session ? session.name : 'Party'}
        className="party-stage"
        style={
          {
            '--party-a': palette.mesh1Hex,
            '--party-b': palette.mesh2Hex,
          } as CSSProperties
        }
      >
        <div aria-hidden="true" className="st-pulse party-stage__light" />
        <div className="grid gap-6 p-5 sm:p-8 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)] lg:items-center lg:gap-12">
          <div ref={wallBoxRef} className="mx-auto w-full max-w-[420px]">
            <LightWall
              ref={wallRef}
              code={link}
              showCode={isCodeShown}
              coverSrc={track ? trackCoverUrl(track, '512') : null}
              colorA={palette.mesh1Hex}
              colorB={palette.mesh2Hex}
              isPlaying={session?.isPlaying ?? player.isPlaying}
              label={
                isCodeShown && session
                  ? `QR-Code zur Party ${session.name}`
                  : 'Lichtwand'
              }
            />
          </div>
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={session ? 'room' : 'start'}
              initial={{ opacity: 0, x: 40 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -30, transition: { duration: 0.18 } }}
              transition={SPRING.glide}
              className="min-w-0"
            >
              {session && link ? (
                <RoomPanel
                  session={session}
                  people={people}
                  link={link}
                  showCode={isCodeShown}
                  onShowCode={setShowCode}
                  onOpenScreen={() => {
                    setScreenOpen(true);
                  }}
                  onOpenGuestView={() => {
                    setGuestCode(session.inviteCode);
                  }}
                  registerBadge={registerBadge}
                />
              ) : (
                <StartPanel
                  onStarted={(guestAccess) => {
                    setShowCode(guestAccess);
                  }}
                />
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </section>

      {session ? (
        <PartyBoard session={session} currentUserId={currentUser.id} />
      ) : (
        <PartyEntrances
          sessions={jamsQuery.data?.items ?? []}
          isLoading={jamsQuery.isLoading}
          isError={jamsQuery.isError}
          onRetry={() => {
            void jamsQuery.refetch();
          }}
          onOpenGuestView={setGuestCode}
        />
      )}

      <WishFlights flights={flights} onLand={land} />
      <ReactionSky ref={skyRef} />
      <AnimatePresence>
        {session && link && isScreenOpen ? (
          <PartyScreen
            key="screen"
            session={session}
            receivedAtMs={party.receivedAtMs}
            people={people}
            link={link}
            palette={palette}
            onClose={() => {
              setScreenOpen(false);
            }}
          />
        ) : null}
      </AnimatePresence>
      {guestCode
        ? createPortal(
            <div className="fixed inset-0 z-[72] overflow-y-auto bg-[var(--st-bg)]">
              <PartyGuestView
                inviteCode={guestCode}
                onExitGuestMode={() => {
                  setGuestCode(null);
                }}
              />
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
