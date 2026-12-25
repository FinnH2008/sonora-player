import type {
  JamSession,
  JamSuggestion,
  PartyPermissions,
  Track,
} from '@sonora/core';
import { AnimatePresence, motion } from 'motion/react';
import { type ReactNode, useMemo, useState } from 'react';
import {
  CheckIcon,
  CopyIcon,
  PlusIcon,
  QrCodeIcon,
  SlidersIcon,
} from '../../components/StudioIcons.js';
import {
  Button,
  ConfirmDialog,
  Cover,
  Input,
  Sheet,
  useToast,
} from '../../design-system/components.js';
import { FilterChips } from '../../studio/CatalogToolbar.js';
import { EditableList } from '../../studio/EditableList.js';
import {
  CloseIcon,
  LogoutIcon,
  MoreIcon,
  PartyIcon,
  SyncIcon,
  UserIcon,
} from '../../studio/icons.js';
import { SPRING, staggerDelay } from '../../studio/motion.js';
import { copyTextToClipboard } from '../../utils/clipboard.js';
import { triggerHapticFeedback } from '../../utils/gestures.js';
import { trackCoverUrl } from '../playlists/playlist-helpers.js';
import { SheetAction } from '../../design-system/Sheet.js';
import { TrackPicker } from '../playlists/TrackPicker.js';
import {
  contendersOf,
  describeRules,
  findMove,
  type PartyPerson,
  personColor,
  queueEntries,
  rulesOf,
  wishAuthor,
} from './party-model.js';
import { useParty } from './PartyContext.js';
import {
  NowTitle,
  PartyProgress,
  PartyTransport,
  PeopleRow,
  PersonBadge,
  usePartyClock,
} from './PartyParts.js';
import { ReactionBar } from './PartyReactions.js';
import { VoteButton, VoterBadges } from './PartyVotes.js';
import { PeopleSheet, RulesSheet } from './PartySheets.js';

/** So viele kommende Titel stehen ohne Nachfrage da. */
const QUEUE_PREVIEW = 30;

function artistOf(track: Track): string {
  return track.artistName ?? 'Unbekannter Künstler';
}

/** Rechte Hälfte der Bühne: was läuft, wer da ist, wie man hereinkommt. */
export function RoomPanel({
  session,
  people,
  link,
  showCode,
  onShowCode,
  onOpenScreen,
  onOpenGuestView,
  registerBadge,
}: {
  session: JamSession;
  people: readonly PartyPerson[];
  link: string;
  showCode: boolean;
  onShowCode: (next: boolean) => void;
  onOpenScreen: () => void;
  onOpenGuestView: () => void;
  registerBadge: (key: string, node: HTMLSpanElement | null) => void;
}) {
  const party = useParty();
  const { pushToast } = useToast();
  const { canControl } = party;
  const [sheet, setSheet] = useState<'people' | 'rules' | 'more' | null>(null);
  const [isEnding, setIsEnding] = useState(false);
  const positionMs = usePartyClock(session, party.receivedAtMs);
  const closeSheet = () => {
    setSheet(null);
  };
  const guestsAllowed = rulesOf(session).guestAccessEnabled;

  async function copy(text: string, done: string) {
    const isCopied = await copyTextToClipboard(text);
    pushToast(
      isCopied ? done : `Bitte selbst kopieren: ${text}`,
      isCopied ? 'success' : 'info',
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-[17px] font-semibold">{session.name}</h1>
          <button
            type="button"
            data-testid="jam-invite-code"
            aria-label={`Code ${[...session.inviteCode].join(' ')} kopieren`}
            onClick={() => {
              void copy(session.inviteCode, 'Code kopiert');
            }}
            className="party-code st-focus -ml-1 flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-1 text-[20px] font-bold"
          >
            {session.inviteCode}
            <CopyIcon className="h-4 w-4 opacity-70" />
          </button>
        </div>
        <motion.button
          type="button"
          aria-label="Mehr zur Party"
          onClick={() => {
            setSheet('more');
          }}
          whileTap={{ scale: 0.86 }}
          transition={SPRING.bouncy}
          className="party-round"
        >
          <MoreIcon size={24} />
        </motion.button>
      </div>

      <NowTitle track={session.currentTrack} fallback="Noch keine Musik" />
      {session.currentTrack ? (
        <PartyProgress
          positionMs={positionMs}
          durationMs={session.currentTrack.durationMs}
          onSeek={
            canControl
              ? (next) => {
                  void party.control({ action: 'seek', positionMs: next });
                }
              : undefined
          }
        />
      ) : null}
      {canControl ? (
        <PartyTransport
          isPlaying={session.isPlaying}
          hasTrack={session.currentTrack !== null}
          onToggle={() => {
            void party.control({
              action: session.isPlaying ? 'pause' : 'play',
            });
          }}
          onPrevious={() => {
            void party.control({ action: 'previous' });
          }}
          onNext={() => {
            void party.control({ action: 'next' });
          }}
        />
      ) : (
        <p className="text-[15px] text-[#f4f4f2]/75">
          {session.hostUsername} leitet die Party.
        </p>
      )}

      <AnimatePresence initial={false}>
        {!party.isFollowing ? (
          <StageNotice key="follow">
            <span className="min-w-0 flex-1">
              Dieses Gerät spielt die Party nicht mit.
            </span>
            <button
              type="button"
              onClick={party.follow}
              className="party-pill party-pill--solid"
            >
              Mitspielen
            </button>
          </StageNotice>
        ) : null}
        {!party.isLive ? (
          <StageNotice key="lost">
            <span className="min-w-0 flex-1">Verbindung wird gesucht.</span>
            <button
              type="button"
              onClick={party.reconnect}
              className="party-pill"
            >
              Neu verbinden
            </button>
          </StageNotice>
        ) : null}
      </AnimatePresence>

      <PeopleRow
        people={people}
        registerBadge={registerBadge}
        onOpen={() => {
          setSheet('people');
        }}
      />

      <ReactionBar
        onReact={(reaction) => {
          party.react(reaction);
        }}
      />

      <div className="party-actions flex gap-2.5">
        {guestsAllowed ? (
          <motion.button
            type="button"
            aria-pressed={showCode}
            onClick={() => {
              triggerHapticFeedback(8);
              onShowCode(!showCode);
            }}
            whileTap={{ scale: 0.94 }}
            transition={SPRING.bouncy}
            className={`party-pill ${showCode ? '' : 'party-pill--solid'}`}
          >
            <QrCodeIcon className="h-5 w-5" />
            {showCode ? 'Licht zeigen' : 'Einladen'}
          </motion.button>
        ) : null}
        <motion.button
          type="button"
          onClick={() => {
            setSheet('rules');
          }}
          disabled={!canControl}
          whileTap={{ scale: 0.94 }}
          transition={SPRING.bouncy}
          className="party-pill"
        >
          <SlidersIcon className="h-5 w-5" />
          Regeln
        </motion.button>
        <motion.button
          type="button"
          onClick={onOpenScreen}
          whileTap={{ scale: 0.94 }}
          transition={SPRING.bouncy}
          className="party-pill"
        >
          <PartyIcon size={20} />
          Großbild
        </motion.button>
      </div>
      {canControl ? (
        <p className="max-w-[46ch] text-[14px] text-[#f4f4f2]/75">
          {describeRules(rulesOf(session))}
        </p>
      ) : null}

      <PeopleSheet
        open={sheet === 'people'}
        people={people}
        onClose={closeSheet}
      />
      <RulesSheet
        open={sheet === 'rules'}
        rules={rulesOf(session)}
        onClose={closeSheet}
      />
      <Sheet open={sheet === 'more'} onClose={closeSheet} title={session.name}>
        <SheetAction
          icon={<CopyIcon className="h-5 w-5" />}
          label="Link kopieren"
          hint={link}
          disabled={!guestsAllowed}
          onClick={() => {
            closeSheet();
            void copy(link, 'Link kopiert');
          }}
        />
        <SheetAction
          icon={<UserIcon size={20} />}
          label="Gästeansicht öffnen"
          hint="So sehen Gäste deine Party"
          disabled={!guestsAllowed}
          onClick={() => {
            closeSheet();
            onOpenGuestView();
          }}
        />
        <SheetAction
          icon={<SyncIcon size={20} />}
          label="Ton neu abgleichen"
          hint={
            party.driftMs === null
              ? 'Falls Geräte nicht zusammen spielen'
              : `Dieses Gerät liegt ${String(Math.abs(party.driftMs))} Millisekunden daneben`
          }
          onClick={() => {
            closeSheet();
            party.follow();
          }}
        />
        <SheetAction
          icon={<LogoutIcon size={20} />}
          label="Zur Übersicht"
          hint="Die Party bleibt offen, du kannst zurückkommen"
          onClick={() => {
            closeSheet();
            party.stepOut();
          }}
        />
        {canControl ? (
          <SheetAction
            danger
            icon={<CloseIcon size={20} />}
            label="Party beenden"
            hint="Für alle, die dabei sind"
            onClick={() => {
              closeSheet();
              setIsEnding(true);
            }}
          />
        ) : (
          <SheetAction
            danger
            icon={<CloseIcon size={20} />}
            label="Party verlassen"
            onClick={() => {
              closeSheet();
              void party.leave();
            }}
          />
        )}
      </Sheet>
      <ConfirmDialog
        open={isEnding}
        title={`„${session.name}“ beenden?`}
        description="Die Musik stoppt und alle Gäste sind draußen."
        confirmLabel="Party beenden"
        onConfirm={() => {
          setIsEnding(false);
          void party.close();
        }}
        onCancel={() => {
          setIsEnding(false);
        }}
      />
    </div>
  );
}

function StageNotice({ children }: { children: ReactNode }) {
  return (
    <motion.div
      role="status"
      initial={{ opacity: 0, height: 0 }}
      animate={{ opacity: 1, height: 'auto' }}
      exit={{ opacity: 0, height: 0 }}
      transition={SPRING.soft}
      className="overflow-hidden"
    >
      <div className="flex items-center gap-3 rounded-2xl bg-[#f4f4f2]/10 py-2.5 pl-4 pr-2.5 text-[15px]">
        {children}
      </div>
    </motion.div>
  );
}

/** Unter der Bühne: offene Wünsche und die Warteschlange. */
export function PartyBoard({
  session,
  currentUserId,
}: {
  session: JamSession;
  currentUserId: string;
}) {
  const { canControl } = useParty();
  const [isPicking, setIsPicking] = useState(false);
  const pending = session.suggestions.filter(
    (wish) => wish.status === 'pending',
  );
  const resolved = session.suggestions.filter(
    (wish) =>
      wish.status !== 'pending' &&
      (canControl || wish.userId === currentUserId),
  );
  return (
    <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-12">
      <Wishes
        pending={pending}
        resolved={resolved}
        queueMode={rulesOf(session).queueMode}
      />
      <Queue
        session={session}
        currentUserId={currentUserId}
        onAdd={() => {
          setIsPicking(true);
        }}
      />
      <AddSheet
        open={isPicking}
        session={session}
        onClose={() => {
          setIsPicking(false);
        }}
      />
    </div>
  );
}

function Wishes({
  pending,
  resolved,
  queueMode,
}: {
  pending: readonly JamSuggestion[];
  resolved: readonly JamSuggestion[];
  queueMode: PartyPermissions['queueMode'];
}) {
  return (
    <section aria-labelledby="party-wishes">
      <h2 id="party-wishes" className="st-display text-[24px] font-bold">
        Wünsche
      </h2>
      {pending.length === 0 ? (
        <p className="mt-3 text-[15px] text-[var(--st-text-2)]">
          {queueMode === 'approval'
            ? 'Gerade keine offenen Wünsche.'
            : queueMode === 'vote'
              ? 'Wünsche von Gästen stehen sofort zur Abstimmung.'
              : 'Wünsche von Gästen gehen direkt in die Warteschlange.'}
        </p>
      ) : (
        <ul className="mt-3 space-y-3">
          <AnimatePresence initial={false} mode="popLayout">
            {pending.map((wish) => (
              <WishCard key={wish.id} wish={wish} />
            ))}
          </AnimatePresence>
        </ul>
      )}
      {resolved.length > 0 ? (
        <ul aria-label="Letzte Entscheidungen" className="mt-5">
          {resolved.slice(0, 6).map((wish) => (
            <li
              key={wish.id}
              className="flex min-h-10 items-center gap-3 text-[14px] text-[var(--st-text-2)]"
            >
              <PersonBadge name={wishAuthor(wish).name} size={24} />
              <span className="min-w-0 flex-1 truncate">
                {wish.track.title}
              </span>
              <span>{wish.status === 'accepted' ? 'Dabei' : 'Abgelehnt'}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function WishCard({ wish }: { wish: JamSuggestion }) {
  const party = useParty();
  const [isBusy, setIsBusy] = useState(false);
  const author = wishAuthor(wish);
  const resolve = (decision: 'accept' | 'reject', playNext = false) => {
    setIsBusy(true);
    triggerHapticFeedback(8);
    void party.resolveWish(wish.id, decision, playNext).then(() => {
      setIsBusy(false);
    });
  };
  return (
    <motion.li
      layout
      initial={{ opacity: 0, y: -30, scale: 0.94 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, x: 120, scale: 0.9, transition: { duration: 0.22 } }}
      transition={SPRING.bouncy}
      className="rounded-3xl p-4"
      style={{
        background: `color-mix(in srgb, ${personColor(author.name)} 20%, var(--st-raised))`,
      }}
    >
      <div className="flex items-center gap-3">
        <Cover
          title={wish.track.title}
          src={trackCoverUrl(wish.track, '128')}
          size="sm"
          className="h-16 w-16 rounded-xl"
        />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[17px] font-semibold">
            {wish.track.title}
          </p>
          <p className="truncate text-[14px] text-[var(--st-text-2)]">
            {artistOf(wish.track)}
          </p>
          <p className="mt-1 flex items-center gap-1.5 truncate text-[14px]">
            <PersonBadge name={author.name} size={20} />
            {author.name}
          </p>
        </div>
        {party.canControl ? (
          <motion.button
            type="button"
            aria-label={`„${wish.track.title}“ ablehnen`}
            disabled={isBusy}
            onClick={() => {
              resolve('reject');
            }}
            whileTap={{ scale: 0.84 }}
            transition={SPRING.bouncy}
            className="st-focus flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center self-start rounded-full"
          >
            <CloseIcon size={18} />
          </motion.button>
        ) : null}
      </div>
      {author.note ? <p className="mt-3 text-[15px]">„{author.note}“</p> : null}
      {party.canControl ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button
            disabled={isBusy}
            onClick={() => {
              resolve('accept');
            }}
          >
            Dazunehmen
          </Button>
          <Button
            variant="secondary"
            disabled={isBusy}
            onClick={() => {
              resolve('accept', true);
            }}
          >
            Als Nächstes
          </Button>
        </div>
      ) : null}
    </motion.li>
  );
}

function Queue({
  session,
  currentUserId,
  onAdd,
}: {
  session: JamSession;
  currentUserId: string;
  onAdd: () => void;
}) {
  const party = useParty();
  const [isEditing, setIsEditing] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const entries = useMemo(
    () => queueEntries(session.queueTracks),
    [session.queueTracks],
  );
  const votersByKey = useMemo(
    () =>
      new Map(
        contendersOf(session, session.queueTracks.length).map((item) => [
          item.key,
          item.voters,
        ]),
      ),
    [session],
  );
  const upcoming = entries.slice(session.currentIndex + 1);
  const shown = showAll ? upcoming : upcoming.slice(0, QUEUE_PREVIEW);
  const played = session.currentTrack ? session.currentIndex : 0;
  const offset = session.currentIndex + 1;

  return (
    <section aria-labelledby="party-queue">
      <div className="flex items-center gap-2">
        <h2
          id="party-queue"
          className="st-display min-w-0 flex-1 text-[24px] font-bold"
        >
          Gleich kommt
        </h2>
        {party.canControl && upcoming.length > 0 ? (
          <Button
            variant="secondary"
            onClick={() => {
              setIsEditing((value) => !value);
            }}
          >
            {isEditing ? 'Fertig' : 'Ändern'}
          </Button>
        ) : null}
        <Button onClick={onAdd}>
          <PlusIcon className="h-4 w-4" />
          {party.canControl ? 'Titel' : 'Wünschen'}
        </Button>
      </div>
      {upcoming.length === 0 ? (
        <p className="mt-3 text-[15px] text-[var(--st-text-2)]">
          {session.currentTrack
            ? 'Danach ist Schluss. Leg noch etwas auf.'
            : 'Hier ist es noch still. Leg den ersten Titel auf.'}
        </p>
      ) : isEditing ? (
        <div className="mt-2">
          <EditableList
            label="Warteschlange der Party"
            rows={upcoming.map(({ key, track }) => ({
              id: key,
              title: track.title,
              subtitle: artistOf(track),
              src: trackCoverUrl(track, '128'),
            }))}
            onRemove={(key) => {
              const entry = upcoming.find((item) => item.key === key);
              if (entry) {
                void party.control({
                  action: 'remove_queue_index',
                  index: entry.index,
                });
              }
            }}
            onReorder={(keys) => {
              const move = findMove(
                upcoming.map((item) => item.key),
                keys,
              );
              if (move) {
                void party.control({
                  action: 'move_queue_item',
                  fromIndex: offset + move.from,
                  toIndex: offset + move.to,
                });
              }
            }}
          />
        </div>
      ) : (
        <ol className="mt-2">
          <AnimatePresence initial={false} mode="popLayout">
            {shown.map(({ key, index, track }, position) => (
              <motion.li
                key={key}
                layout
                initial={{ opacity: 0, x: 40 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, y: -40, scale: 0.9 }}
                className="flex items-center gap-2"
                transition={{
                  ...SPRING.soft,
                  delay: staggerDelay(position, 0.02, 0.2),
                }}
              >
                <motion.button
                  type="button"
                  disabled={!party.canControl}
                  aria-label={`${track.title} von ${artistOf(track)} jetzt spielen`}
                  onClick={() => {
                    void party.control({
                      action: 'select_queue_index',
                      index,
                      isPlaying: true,
                    });
                  }}
                  whileTap={{ scale: 0.98 }}
                  transition={SPRING.snappy}
                  className="st-focus flex min-h-[60px] min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-xl px-2 text-left hover:bg-[var(--st-fill)] disabled:cursor-default disabled:hover:bg-transparent"
                >
                  <Cover
                    title={track.title}
                    subtitle={artistOf(track)}
                    src={trackCoverUrl(track, '128')}
                    size="sm"
                    className="h-11 w-11 rounded-lg"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-medium">
                      {track.title}
                    </span>
                    <span className="block truncate text-[13px] text-[var(--st-text-2)]">
                      {artistOf(track)}
                    </span>
                  </span>
                </motion.button>
                <VoteControl
                  voters={votersByKey.get(key)}
                  title={track.title}
                  ownKey={`u-${currentUserId}`}
                  onVote={(isOn) => {
                    void party.vote(track.id, isOn);
                  }}
                />
              </motion.li>
            ))}
          </AnimatePresence>
        </ol>
      )}
      {!isEditing && upcoming.length > shown.length ? (
        <div className="mt-3">
          <Button
            variant="secondary"
            onClick={() => {
              setShowAll(true);
            }}
          >
            {`Alle ${String(upcoming.length)} zeigen`}
          </Button>
        </div>
      ) : null}
      {played > 0 ? (
        <p className="mt-4 px-2 text-[14px] text-[var(--st-text-2)]">
          {played === 1
            ? 'Ein Titel ist schon gelaufen.'
            : `${String(played)} Titel sind schon gelaufen.`}
        </p>
      ) : null}
    </section>
  );
}

/** Stimmen einer Zeile. Ohne Abstimmung gibt es keine Stimmenliste. */
function VoteControl({
  voters,
  title,
  ownKey,
  onVote,
}: {
  voters: readonly { key: string; name: string }[] | undefined;
  title: string;
  ownKey: string;
  onVote: (isOn: boolean) => void;
}) {
  if (!voters) return null;
  const own = voters.find((voter) => voter.key === ownKey);
  return (
    <>
      <VoterBadges voters={voters} />
      <VoteButton
        title={title}
        count={voters.length}
        isMine={own !== undefined}
        color={own ? personColor(own.name) : null}
        onVote={onVote}
      />
    </>
  );
}

function AddSheet({
  open,
  session,
  onClose,
}: {
  open: boolean;
  session: JamSession;
  onClose: () => void;
}) {
  const party = useParty();
  const [place, setPlace] = useState<'end' | 'next'>('end');
  const [wish, setWish] = useState<Track | null>(null);
  const [note, setNote] = useState('');
  const upcomingIds = useMemo(
    () =>
      new Set(
        session.queueTracks.slice(session.currentIndex).map((item) => item.id),
      ),
    [session.queueTracks, session.currentIndex],
  );
  const wishedIds = useMemo(
    () =>
      new Set(
        session.suggestions
          .filter((item) => item.status === 'pending')
          .map((item) => item.trackId),
      ),
    [session.suggestions],
  );
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={party.canControl ? 'Musik auflegen' : 'Titel wünschen'}
    >
      {wish ? (
        <form
          className="space-y-5"
          onSubmit={(event) => {
            event.preventDefault();
            void party.suggest(wish, note).then((isSent) => {
              if (!isSent) return;
              setWish(null);
              setNote('');
              onClose();
            });
          }}
        >
          <div className="flex items-center gap-4">
            <Cover
              title={wish.title}
              src={trackCoverUrl(wish, '256')}
              size="sm"
              className="h-20 w-20 rounded-2xl"
            />
            <p className="min-w-0 text-[17px] font-semibold">
              {wish.title}
              <span className="block text-[14px] font-normal text-[var(--st-text-2)]">
                {artistOf(wish)}
              </span>
            </p>
          </div>
          <Input
            label={`Nachricht an ${session.hostUsername}`}
            placeholder="Muss nicht sein"
            maxLength={240}
            value={note}
            onChange={(event) => {
              setNote(event.target.value);
            }}
          />
          <div className="flex gap-3">
            <Button type="submit">
              <CheckIcon className="h-4 w-4" />
              Wunsch abschicken
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                setWish(null);
              }}
            >
              Anderer Titel
            </Button>
          </div>
        </form>
      ) : (
        <div className="space-y-4">
          {party.canControl ? (
            <FilterChips<'end' | 'next'>
              label="Wohin damit?"
              value={place}
              onChange={setPlace}
              options={[
                { id: 'end', label: 'Ans Ende' },
                { id: 'next', label: 'Als Nächstes' },
              ]}
            />
          ) : null}
          <TrackPicker
            pickedIds={party.canControl ? upcomingIds : wishedIds}
            buildMeta={(tracks) =>
              Object.fromEntries(
                tracks.map((track) => [
                  track.id,
                  { artistCredit: artistOf(track) },
                ]),
              )
            }
            onPick={(track) => {
              if (party.canControl) {
                void party.addTracks([track], place === 'next');
              } else {
                setWish(track);
              }
            }}
          />
        </div>
      )}
    </Sheet>
  );
}
