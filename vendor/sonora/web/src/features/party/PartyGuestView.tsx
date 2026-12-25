import './party.css';
import {
  DEFAULT_PARTY_PERMISSIONS,
  type PartyGuestSession,
  type PartyGuestSuggestion,
  type PartyGuestActionRequest,
  type PartyGuestTrack,
  type PartyReaction,
} from '@sonora/core';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from 'react';
import { sonoraApi } from '../../client.js';
import { TabPanelTransition } from '../../components/MotionPrimitives.js';
import { PlusIcon } from '../../components/StudioIcons.js';
import {
  Cover,
  Input,
  SegmentedControl,
  Skeleton,
  useToast,
} from '../../design-system/components.js';
import { loadUiPrefs } from '../../prefs.js';
import { useCoverPalette } from '../../studio/CatalogParts.js';
import { CloseIcon } from '../../studio/icons.js';
import { SPRING, staggerDelay } from '../../studio/motion.js';
import { triggerHapticFeedback } from '../../utils/gestures.js';
import { useDebouncedValue } from '../playlists/TrackPicker.js';
import { LightWall, type LightWallHandle } from './LightWall.js';
import { personColor, queueEntries, wishCountLabel } from './party-model.js';
import {
  ReactionBar,
  ReactionSky,
  type ReactionSkyHandle,
} from './PartyReactions.js';
import { VoteButton } from './PartyVotes.js';
import {
  centerOf,
  type Flight,
  NowTitle,
  PartyProgress,
  PartyTransport,
  PersonBadge,
  usePartyClock,
  WishFlights,
} from './PartyParts.js';

export interface PartyGuestViewProps {
  inviteCode: string;
  onExitGuestMode?: (() => void) | undefined;
}

interface GuestIdentity {
  guestId: string;
  nickname: string;
}

type GuestTab = 'wish' | 'queue' | 'mine';

/** Bis zu so vielen Wünschen steht jeder als eigener Punkt da. */
const MAX_WISH_DOTS = 10;
const QUEUE_PREVIEW = 40;

function storageKey(code: string): string {
  return `sonora_party_guest_${code}`;
}

function readIdentity(code: string): GuestIdentity | null {
  try {
    const raw = window.localStorage.getItem(storageKey(code));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<GuestIdentity>;
    return typeof parsed.guestId === 'string' &&
      parsed.guestId &&
      typeof parsed.nickname === 'string' &&
      parsed.nickname
      ? { guestId: parsed.guestId, nickname: parsed.nickname }
      : null;
  } catch {
    return null;
  }
}

function writeIdentity(code: string, identity: GuestIdentity): void {
  try {
    window.localStorage.setItem(storageKey(code), JSON.stringify(identity));
  } catch {
    // Im privaten Modus fragt die Party beim nächsten Mal eben neu.
  }
}

/** Zählt vom Serverwert sekundenweise herunter. */
function useCountdown(seconds: number, updatedAt: number): number {
  const [left, setLeft] = useState(seconds);
  useEffect(() => {
    setLeft(seconds);
    if (seconds <= 0) return undefined;
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setLeft(
        Math.max(0, seconds - Math.floor((Date.now() - startedAt) / 1000)),
      );
    }, 500);
    return () => {
      window.clearInterval(timer);
    };
  }, [seconds, updatedAt]);
  return left;
}

/**
 * Was Gäste nach dem Scannen sehen. Läuft ohne Konto und ohne Player; die
 * Lichtwand ist dieselbe wie beim Gastgeber.
 */
export function PartyGuestView({
  inviteCode,
  onExitGuestMode,
}: PartyGuestViewProps) {
  const code = inviteCode.trim().toUpperCase();
  const { pushToast } = useToast();
  const reduceMotion = useReducedMotion() ?? false;
  const [identity, setIdentity] = useState(() => readIdentity(code));
  const [nickname, setNickname] = useState('');
  const [isJoining, setIsJoining] = useState(false);
  const [query, setQuery] = useState('');
  const needle = useDebouncedValue(query.trim(), 250);
  const [tab, setTab] = useState<GuestTab>('wish');
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [flights, setFlights] = useState<Flight[]>([]);
  /** Eigene Stimmen, die der Server noch nicht bestätigt hat. */
  const [draftVotes, setDraftVotes] = useState<ReadonlyMap<string, boolean>>(
    new Map(),
  );
  const skyRef = useRef<ReactionSkyHandle | null>(null);
  const wallRef = useRef<LightWallHandle | null>(null);
  const wallBoxRef = useRef<HTMLDivElement | null>(null);

  const stateQuery = useQuery({
    queryKey: ['party-guest', code, identity?.guestId ?? 'anon', needle],
    queryFn: () =>
      sonoraApi.getPartyGuestState(code, {
        ...(identity ? { guestId: identity.guestId } : {}),
        ...(needle ? { q: needle } : {}),
      }),
    refetchInterval: 2500,
    placeholderData: keepPreviousData,
    retry: false,
  });
  const state = stateQuery.data;
  const session = state?.session ?? null;
  const track = session?.currentTrack ?? null;
  const cover = (item: PartyGuestTrack, size: '128' | '256' | '512') =>
    item.hasCover
      ? sonoraApi.getPartyCoverUrl(code, item.albumId ?? item.id, size)
      : null;
  const palette = useCoverPalette(
    track ? cover(track, '256') : null,
    track?.title ?? 'Party',
  );
  const cooldown = useCountdown(
    state?.cooldownRemainingSec ?? 0,
    stateQuery.dataUpdatedAt,
  );
  const positionMs = usePartyClock(session, stateQuery.dataUpdatedAt);

  const rules = session?.partyPermissions ?? DEFAULT_PARTY_PERMISSIONS;
  const guest = state?.guest ?? null;
  const name = guest?.nickname ?? identity?.nickname ?? '';
  const color = personColor(name || code);
  const left = state?.remainingQuota ?? rules.maxTracksPerGuest;
  const isBlocked = guest?.isBlocked ?? false;
  // Hat der Host den Gast entfernt, muss er sich neu vorstellen.
  const isInside = identity !== null && (guest !== null || !state);
  const canWish =
    isInside && !isBlocked && left > 0 && cooldown <= 0 && sendingId === null;
  const mine = session?.suggestions ?? [];

  async function join() {
    const wanted = nickname.trim();
    if (!wanted) return;
    setIsJoining(true);
    try {
      const joined = await sonoraApi.joinPartyGuest(code, {
        nickname: wanted,
        ...(identity ? { guestId: identity.guestId } : {}),
      });
      const next = {
        guestId: joined.guest.guestId,
        nickname: joined.guest.nickname,
      };
      writeIdentity(code, next);
      setIdentity(next);
      triggerHapticFeedback(12);
      wallRef.current?.ripple(personColor(next.nickname), 0.5, 1);
    } catch (error) {
      pushToast(
        error instanceof Error
          ? error.message
          : 'Du bist noch nicht drin, versuch es noch mal',
        'danger',
      );
    } finally {
      setIsJoining(false);
    }
  }

  async function act(request: PartyGuestActionRequest): Promise<boolean> {
    try {
      await sonoraApi.applyPartyGuestAction(code, request);
      await stateQuery.refetch();
      return true;
    } catch (error) {
      pushToast(
        error instanceof Error ? error.message : 'Das geht gerade nicht',
        'danger',
      );
      await stateQuery.refetch();
      return false;
    }
  }

  async function wishFor(item: PartyGuestTrack, source: Element) {
    if (!identity || !canWish) return;
    setSendingId(item.id);
    triggerHapticFeedback(10);
    const from = centerOf(source);
    const isSent = await act({
      action: 'add_track',
      guestId: identity.guestId,
      trackId: item.id,
    });
    setSendingId(null);
    if (!isSent) return;
    const wall = wallBoxRef.current;
    if (wall && !reduceMotion) {
      const to = centerOf(wall);
      setFlights((list) => [
        ...list,
        {
          id: `${item.id}-${String(Date.now())}`,
          src: cover(item, '128'),
          color,
          from,
          to: { x: to.x, y: Math.max(to.y, -80) },
        },
      ]);
    }
  }

  async function vote(trackId: string, isOn: boolean) {
    if (!identity || isBlocked) return;
    triggerHapticFeedback(10);
    setDraftVotes((drafts) => new Map(drafts).set(trackId, isOn));
    await act({ action: 'vote', guestId: identity.guestId, trackId, isOn });
    setDraftVotes((drafts) => {
      const next = new Map(drafts);
      next.delete(trackId);
      return next;
    });
  }

  function react(reaction: PartyReaction, from: { x: number; y: number }) {
    if (!identity) return;
    skyRef.current?.launch(reaction, name, from);
    wallRef.current?.ripple(color, 0.5, 1);
    sonoraApi
      .sendPartyGuestReaction(code, { guestId: identity.guestId, reaction })
      .catch((error: unknown) => {
        pushToast(
          error instanceof Error ? error.message : 'Das kam nicht an',
          'danger',
        );
      });
  }

  const votesOpen = rules.queueMode === 'vote';
  const canReact = isInside && !isBlocked && session !== null;
  const isPartyGone = stateQuery.isError && !state;

  return (
    <div
      data-theme={loadUiPrefs().theme}
      data-testid="party-guest-mobile-view"
      className="min-h-[100dvh] w-full overflow-x-clip bg-[var(--st-bg)] text-[var(--st-text)]"
      style={{
        paddingBottom: `calc(${canReact ? '96px' : '24px'} + env(safe-area-inset-bottom))`,
      }}
    >
      <header
        className="party-stage !rounded-none sm:!rounded-b-[34px]"
        style={
          {
            '--party-a': palette.mesh1Hex,
            '--party-b': palette.mesh2Hex,
          } as CSSProperties
        }
      >
        <div aria-hidden="true" className="st-pulse party-stage__light" />
        <div className="mx-auto max-w-[560px]">
          <div ref={wallBoxRef} className="party-guest__wall">
            <LightWall
              ref={wallRef}
              code={null}
              showCode={false}
              coverSrc={track ? cover(track, '256') : null}
              colorA={palette.mesh1Hex}
              colorB={palette.mesh2Hex}
              isPlaying={session?.isPlaying ?? false}
              label="Lichtwand der Party"
            />
          </div>
          <div className="relative -mt-[26%] space-y-3 px-5 pb-6">
            <p className="flex items-center gap-2 text-[15px] font-semibold">
              {isInside && name ? <PersonBadge name={name} size={28} /> : null}
              <span className="min-w-0 truncate">
                {session?.name ?? 'Party'}
              </span>
            </p>
            {session && isInside ? (
              <>
                <NowTitle
                  track={track}
                  fallback="Noch still. Wünsch dir was!"
                />
                {track ? (
                  <PartyProgress
                    positionMs={positionMs}
                    durationMs={track.durationMs}
                  />
                ) : null}
                {identity &&
                !isBlocked &&
                (rules.allowGuestPlayPause || rules.allowGuestSkip) ? (
                  <PartyTransport
                    isPlaying={session.isPlaying}
                    hasTrack={track !== null}
                    onToggle={
                      rules.allowGuestPlayPause
                        ? () => {
                            void act({
                              action: session.isPlaying ? 'pause' : 'play',
                              guestId: identity.guestId,
                            });
                          }
                        : undefined
                    }
                    onNext={
                      rules.allowGuestSkip
                        ? () => {
                            void act({
                              action: 'next',
                              guestId: identity.guestId,
                            });
                          }
                        : undefined
                    }
                  />
                ) : null}
              </>
            ) : null}
          </div>
        </div>
        {onExitGuestMode ? (
          <button
            type="button"
            aria-label="Gästeansicht schließen"
            onClick={onExitGuestMode}
            className="party-round absolute right-3 bg-[#08080a]/55"
            style={{ top: 'max(12px, env(safe-area-inset-top))' }}
          >
            <CloseIcon size={20} />
          </button>
        ) : null}
      </header>

      <main className="mx-auto max-w-[560px] px-5 pt-6">
        {isPartyGone ? (
          <Notice title="Hier ist keine Party">
            {stateQuery.error instanceof Error
              ? stateQuery.error.message
              : 'Frag nach einem neuen Code.'}
          </Notice>
        ) : !session ? (
          <Skeleton variant="row" count={4} />
        ) : !isInside ? (
          <motion.form
            initial={{ opacity: 0, y: 30 }}
            animate={{ opacity: 1, y: 0 }}
            transition={SPRING.glide}
            className="space-y-5"
            onSubmit={(event) => {
              event.preventDefault();
              void join();
            }}
          >
            <h1 className="st-display text-[38px] font-bold leading-[1.05]">
              Schön, dass du da bist.
            </h1>
            <Input
              label="Wie heißt du?"
              autoComplete="given-name"
              maxLength={40}
              value={nickname}
              onChange={(event) => {
                setNickname(event.target.value);
              }}
            />
            <motion.button
              type="submit"
              disabled={isJoining || !nickname.trim()}
              whileTap={{ scale: 0.95 }}
              animate={{
                backgroundColor: nickname.trim()
                  ? personColor(nickname)
                  : '#8a8a92',
              }}
              transition={SPRING.soft}
              className="party-pill !min-h-[58px] w-full !text-[17px] !text-[#0b0b0e]"
            >
              {isJoining ? 'Tür geht auf' : 'Mitfeiern'}
            </motion.button>
          </motion.form>
        ) : (
          <>
            <WishBudget
              left={left}
              total={rules.maxTracksPerGuest}
              cooldown={cooldown}
              cooldownTotal={rules.cooldownSeconds}
              isBlocked={isBlocked}
              color={color}
            />
            <div className="sticky top-0 z-10 -mx-5 bg-[var(--st-bg)] px-5 py-3">
              <SegmentedControl<GuestTab>
                ariaLabel="Bereich"
                fullWidth
                value={tab}
                onChange={setTab}
                options={[
                  { value: 'wish', label: 'Wünschen' },
                  {
                    value: 'queue',
                    label: votesOpen ? 'Abstimmen' : 'Gleich kommt',
                  },
                  { value: 'mine', label: 'Deine' },
                ]}
              />
            </div>
            <TabPanelTransition activeKey={tab}>
              {tab === 'wish' ? (
                <WishList
                  query={query}
                  onQuery={setQuery}
                  tracks={state?.catalogTracks ?? []}
                  session={session}
                  wishedIds={
                    new Set(
                      mine
                        .filter((wish) => wish.status === 'pending')
                        .map((wish) => wish.track.id),
                    )
                  }
                  sendingId={sendingId}
                  canWish={canWish}
                  coverOf={(item) => cover(item, '128')}
                  onWish={(item, source) => {
                    void wishFor(item, source);
                  }}
                />
              ) : tab === 'queue' ? (
                <GuestQueue
                  session={session}
                  coverOf={(item) => cover(item, '128')}
                  drafts={draftVotes}
                  color={color}
                  onVote={
                    votesOpen && !isBlocked
                      ? (trackId, isOn) => {
                          void vote(trackId, isOn);
                        }
                      : undefined
                  }
                  onRemove={
                    identity && rules.allowGuestRemoveTrack && !isBlocked
                      ? (index) => {
                          void act({
                            action: 'remove_queue_index',
                            guestId: identity.guestId,
                            index,
                          });
                        }
                      : undefined
                  }
                />
              ) : (
                <MyWishes
                  wishes={mine}
                  isDirect={rules.queueMode === 'direct'}
                  sentCount={guest?.tracksAddedCount ?? 0}
                  coverOf={(item) => cover(item, '128')}
                />
              )}
            </TabPanelTransition>
          </>
        )}
      </main>
      {canReact ? (
        <div className="party-dock">
          <ReactionBar onReact={react} />
        </div>
      ) : null}
      <ReactionSky ref={skyRef} />
      <WishFlights
        flights={flights}
        onLand={(flight) => {
          wallRef.current?.ripple(flight.color);
          setFlights((list) => list.filter((item) => item.id !== flight.id));
        }}
      />
    </div>
  );
}

function Notice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div role="alert" className="py-6">
      <h1 className="st-display text-[30px] font-bold">{title}</h1>
      <p className="mt-2 text-[16px] text-[var(--st-text-2)]">{children}</p>
    </div>
  );
}

/** Freie Wünsche als Lichtpunkte in der eigenen Farbe, dazu die Wartezeit. */
function WishBudget({
  left,
  total,
  cooldown,
  cooldownTotal,
  isBlocked,
  color,
}: {
  left: number;
  total: number;
  cooldown: number;
  cooldownTotal: number;
  isBlocked: boolean;
  color: string;
}) {
  const text = isBlocked
    ? 'Du kannst gerade keine Titel wünschen.'
    : left === 0
      ? 'Alle deine Wünsche sind raus.'
      : cooldown > 0
        ? `Nächster Wunsch in ${cooldown < 60 ? `${String(cooldown)} Sekunden` : `${String(Math.floor(cooldown / 60))}:${String(cooldown % 60).padStart(2, '0')}`}`
        : left === 1
          ? 'Du hast noch einen Wunsch.'
          : `Du hast ${String(left)} Wünsche frei.`;
  const share = cooldownTotal > 0 ? 1 - cooldown / cooldownTotal : 1;
  return (
    <div data-testid="party-guest-quota-banner">
      <p
        role="status"
        data-testid={cooldown > 0 ? 'party-guest-cooldown' : undefined}
        className="st-display text-[24px] font-bold leading-tight"
      >
        {text}
      </p>
      {!isBlocked && total <= MAX_WISH_DOTS ? (
        <div aria-hidden="true" className="mt-3 flex gap-2">
          {Array.from({ length: total }, (_, index) => {
            const isFree = index < left;
            const isWaiting = isFree && index === left - 1 && cooldown > 0;
            return (
              <span
                key={index}
                className="h-3 flex-1 overflow-hidden rounded-full bg-[var(--st-fill)]"
              >
                <motion.span
                  className="block h-full origin-left rounded-full"
                  style={{ background: color }}
                  initial={false}
                  animate={{ scaleX: isWaiting ? share : isFree ? 1 : 0 }}
                  transition={SPRING.soft}
                />
              </span>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

function RowText({
  track,
  hint,
}: {
  track: PartyGuestTrack;
  hint?: string | undefined;
}) {
  return (
    <span className="min-w-0 flex-1">
      <span className="block truncate text-[16px] font-medium">
        {track.title}
      </span>
      <span className="block truncate text-[14px] text-[var(--st-text-2)]">
        {hint ?? track.artistName ?? 'Unbekannter Künstler'}
      </span>
    </span>
  );
}

function WishList({
  query,
  onQuery,
  tracks,
  session,
  wishedIds,
  sendingId,
  canWish,
  coverOf,
  onWish,
}: {
  query: string;
  onQuery: (next: string) => void;
  tracks: readonly PartyGuestTrack[];
  session: PartyGuestSession;
  wishedIds: ReadonlySet<string>;
  sendingId: string | null;
  canWish: boolean;
  coverOf: (track: PartyGuestTrack) => string | null;
  onWish: (track: PartyGuestTrack, source: Element) => void;
}) {
  const planned = new Set(
    session.queueTracks.slice(session.currentIndex).map((item) => item.id),
  );
  return (
    <div className="space-y-3 pt-2">
      <Input
        label="Titel oder Künstler suchen"
        hideLabel
        type="search"
        placeholder="Titel oder Künstler suchen"
        value={query}
        onChange={(event) => {
          onQuery(event.target.value);
        }}
      />
      {tracks.length === 0 ? (
        <p className="py-8 text-center text-[16px] text-[var(--st-text-2)]">
          Das gibt es hier leider nicht.
        </p>
      ) : (
        <ul aria-label="Titel zum Wünschen">
          {tracks.map((track, index) => {
            const isWished = wishedIds.has(track.id);
            const isPlanned = isWished || planned.has(track.id);
            return (
              <motion.li
                key={track.id}
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ ...SPRING.soft, delay: staggerDelay(index) }}
              >
                <motion.button
                  type="button"
                  disabled={!canWish || isPlanned}
                  aria-label={
                    isPlanned
                      ? `${track.title}, ${isWished ? 'schon gewünscht' : 'kommt schon'}`
                      : `${track.title} wünschen`
                  }
                  onClick={(event) => {
                    onWish(track, event.currentTarget);
                  }}
                  animate={{ scale: sendingId === track.id ? 0.96 : 1 }}
                  whileTap={{ scale: 0.97 }}
                  transition={SPRING.snappy}
                  className="st-focus flex min-h-[68px] w-full cursor-pointer items-center gap-3.5 rounded-2xl px-1 text-left disabled:cursor-default"
                >
                  <Cover
                    title={track.title}
                    src={coverOf(track)}
                    size="sm"
                    className="h-[52px] w-[52px] rounded-xl"
                  />
                  <RowText
                    track={track}
                    hint={
                      isWished
                        ? 'Gewünscht'
                        : isPlanned
                          ? 'Kommt schon'
                          : undefined
                    }
                  />
                  <span
                    aria-hidden="true"
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--st-fill)] transition-opacity ${
                      canWish && !isPlanned ? '' : 'opacity-35'
                    }`}
                  >
                    <PlusIcon className="h-5 w-5" />
                  </span>
                </motion.button>
              </motion.li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function GuestQueue({
  session,
  coverOf,
  drafts,
  color,
  onVote,
  onRemove,
}: {
  session: PartyGuestSession;
  coverOf: (track: PartyGuestTrack) => string | null;
  drafts: ReadonlyMap<string, boolean>;
  color: string;
  onVote?: ((trackId: string, isOn: boolean) => void) | undefined;
  onRemove?: ((index: number) => void) | undefined;
}) {
  const offset = session.currentIndex + 1;
  const upcoming = queueEntries(session.queueTracks).slice(offset);
  const votes = new Map(session.votes.map((entry) => [entry.trackId, entry]));
  if (upcoming.length === 0) {
    return (
      <p className="py-10 text-center text-[16px] text-[var(--st-text-2)]">
        Danach ist noch nichts geplant.
      </p>
    );
  }
  return (
    <div className="pt-2">
      {onVote ? (
        <p className="pb-2 text-[15px] text-[var(--st-text-2)]">
          Tipp auf den Pfeil. Wer oben steht, läuft als Nächstes.
        </p>
      ) : null}
      <ol>
        <AnimatePresence initial={false} mode="popLayout">
          {upcoming.slice(0, QUEUE_PREVIEW).map(({ key, index, track }) => (
            <motion.li
              key={key}
              layout="position"
              exit={{ opacity: 0, x: -60 }}
              transition={SPRING.soft}
              className="flex min-h-[64px] items-center gap-3.5"
            >
              <Cover
                title={track.title}
                src={coverOf(track)}
                size="sm"
                className="h-12 w-12 rounded-xl"
              />
              <RowText track={track} />
              {onVote ? (
                <GuestVote
                  entry={votes.get(track.id)}
                  draft={drafts.get(track.id)}
                  title={track.title}
                  color={color}
                  onVote={(isOn) => {
                    onVote(track.id, isOn);
                  }}
                />
              ) : null}
              {onRemove ? (
                <button
                  type="button"
                  aria-label={`${track.title} herausnehmen`}
                  onClick={() => {
                    onRemove(index);
                  }}
                  className="st-focus flex h-11 w-11 cursor-pointer items-center justify-center rounded-full text-[var(--st-text-2)]"
                >
                  <CloseIcon size={18} />
                </button>
              ) : null}
            </motion.li>
          ))}
        </AnimatePresence>
      </ol>
      {upcoming.length > QUEUE_PREVIEW ? (
        <p className="py-3 text-center text-[14px] text-[var(--st-text-2)]">
          {`Und ${String(upcoming.length - QUEUE_PREVIEW)} weitere`}
        </p>
      ) : null}
    </div>
  );
}

function GuestVote({
  entry,
  draft,
  title,
  color,
  onVote,
}: {
  entry: PartyGuestSession['votes'][number] | undefined;
  draft: boolean | undefined;
  title: string;
  color: string;
  onVote: (isOn: boolean) => void;
}) {
  const wasMine = entry?.isMine ?? false;
  const isMine = draft ?? wasMine;
  return (
    <VoteButton
      title={title}
      count={(entry?.count ?? 0) + Number(isMine) - Number(wasMine)}
      isMine={isMine}
      color={color}
      onVote={onVote}
    />
  );
}

const WISH_STATUS: Record<PartyGuestSuggestion['status'], string> = {
  pending: 'Wird angeschaut',
  accepted: 'Kommt dran',
  rejected: 'Diesmal nicht',
};

function MyWishes({
  wishes,
  isDirect,
  sentCount,
  coverOf,
}: {
  wishes: readonly PartyGuestSuggestion[];
  isDirect: boolean;
  sentCount: number;
  coverOf: (track: PartyGuestTrack) => string | null;
}) {
  if (wishes.length === 0) {
    return (
      <p className="py-10 text-center text-[16px] text-[var(--st-text-2)]">
        {isDirect && sentCount > 0
          ? `${wishCountLabel(sentCount)} von dir ${sentCount === 1 ? 'ist' : 'sind'} in der Warteschlange gelandet.`
          : 'Du hast dir noch nichts gewünscht.'}
      </p>
    );
  }
  return (
    <ul className="pt-2">
      {wishes.map((wish) => (
        <li key={wish.id} className="flex min-h-[64px] items-center gap-3.5">
          <Cover
            title={wish.track.title}
            src={coverOf(wish.track)}
            size="sm"
            className="h-12 w-12 rounded-xl"
          />
          <RowText track={wish.track} hint={WISH_STATUS[wish.status]} />
        </li>
      ))}
    </ul>
  );
}
