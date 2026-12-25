import type { JamSessionSummary } from '@sonora/core';
import { AnimatePresence, motion } from 'motion/react';
import { useState } from 'react';
import {
  Button,
  ErrorState,
  Input,
  Switch,
} from '../../design-system/components.js';
import { usePlayer } from '../../player/PlayerContext.js';
import { ForwardIcon, PartyIcon } from '../../studio/icons.js';
import { SPRING, staggerDelay } from '../../studio/motion.js';
import { useParty } from './PartyContext.js';
import { PersonBadge } from './PartyParts.js';

const CODE_LENGTH = 8;

function musicHint(currentTitle: string | null, count: number): string {
  if (!currentTitle) return 'Startet mit acht Titeln aus deiner Mediathek';
  if (count <= 1) return `Startet mit „${currentTitle}“`;
  return `„${currentTitle}“ und ${String(count - 1)} weitere`;
}

/** Eine Party beginnen: Name, Musik, Türe auf oder zu. */
export function StartPanel({
  onStarted,
}: {
  onStarted: (guestAccess: boolean) => void;
}) {
  const party = useParty();
  const player = usePlayer();
  const [name, setName] = useState('');
  const [takeQueue, setTakeQueue] = useState(true);
  const [guestAccess, setGuestAccess] = useState(true);
  const [isStarting, setIsStarting] = useState(false);

  async function start() {
    setIsStarting(true);
    onStarted(guestAccess);
    await party.start({ name, takeQueue, guestAccess });
    setIsStarting(false);
  }

  return (
    <div>
      <h1 className="st-display text-[40px] font-bold leading-[1.02] sm:text-[60px]">
        Party
      </h1>
      <p className="mt-2 max-w-[34ch] text-[17px] text-[#f4f4f2]/80">
        Alle wünschen sich Musik vom eigenen Handy. Du hast das letzte Wort.
      </p>
      <form
        data-theme="dark"
        className="mt-6 max-w-[440px] space-y-5"
        onSubmit={(event) => {
          event.preventDefault();
          void start();
        }}
      >
        <Input
          label="Name der Party"
          placeholder="Zum Beispiel Küchenparty"
          maxLength={60}
          value={name}
          onChange={(event) => {
            setName(event.target.value);
          }}
        />
        <Switch
          label="Meine Musik mitnehmen"
          description={musicHint(
            player.currentItem?.track.title ?? null,
            player.queue.items.length,
          )}
          checked={takeQueue}
          onChange={setTakeQueue}
        />
        <Switch
          label="Gäste ohne Konto"
          description="Kommen mit dem QR-Code herein"
          checked={guestAccess}
          onChange={setGuestAccess}
        />
        <motion.button
          type="submit"
          disabled={isStarting || party.isRestoring}
          whileTap={{ scale: 0.95 }}
          transition={SPRING.bouncy}
          className="party-pill party-pill--solid !min-h-[58px] w-full !text-[17px] sm:w-auto sm:!px-9"
        >
          <PartyIcon size={22} />
          {party.isRestoring
            ? 'Deine Party wird geladen'
            : isStarting
              ? 'Licht geht an'
              : 'Party starten'}
        </motion.button>
      </form>
    </div>
  );
}

function describeSession(session: JamSessionSummary): string {
  const count =
    session.participantCount === 1
      ? '1 Person'
      : `${String(session.participantCount)} Personen`;
  if (session.isInvited && !session.myRole) {
    return `${session.hostUsername} lädt dich ein`;
  }
  return session.myRole === 'host'
    ? `Deine Party, ${count}`
    : `Von ${session.hostUsername}, ${count}`;
}

/** Andere Wege hinein: laufende Partys und der Code. */
export function PartyEntrances({
  sessions,
  isLoading,
  isError,
  onRetry,
  onOpenGuestView,
}: {
  sessions: readonly JamSessionSummary[];
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
  onOpenGuestView: (code: string) => void;
}) {
  const party = useParty();
  const [code, setCode] = useState('');
  const [isJoining, setIsJoining] = useState(false);
  const isComplete = code.length === CODE_LENGTH;

  async function join() {
    setIsJoining(true);
    await party.joinByCode(code);
    setIsJoining(false);
  }

  return (
    <div className="grid gap-10 lg:grid-cols-2 lg:gap-12">
      <section aria-labelledby="party-running">
        <h2 id="party-running" className="st-display text-[24px] font-bold">
          Läuft gerade
        </h2>
        {isError ? (
          <ErrorState
            title="Partys konnten nicht geladen werden"
            onRetry={onRetry}
          />
        ) : sessions.length === 0 ? (
          <p className="mt-3 text-[15px] text-[var(--st-text-2)]">
            {isLoading ? 'Wird geladen' : 'Noch nichts los. Fang du an.'}
          </p>
        ) : (
          <ul className="mt-2">
            <AnimatePresence initial={false}>
              {sessions.map((session, index) => (
                <motion.li
                  key={session.id}
                  layout
                  initial={{ opacity: 0, y: 18 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.94 }}
                  transition={{ ...SPRING.soft, delay: staggerDelay(index) }}
                >
                  <motion.button
                    type="button"
                    onClick={() => {
                      void party.enter(session.id, session.myRole !== null);
                    }}
                    whileTap={{ scale: 0.98 }}
                    transition={SPRING.snappy}
                    className="st-focus flex min-h-[72px] w-full cursor-pointer items-center gap-4 rounded-2xl px-2 text-left hover:bg-[var(--st-fill)]"
                  >
                    <PersonBadge name={session.hostUsername} size={48} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[17px] font-semibold">
                        {session.name}
                      </span>
                      <span className="block truncate text-[14px] text-[var(--st-text-2)]">
                        {describeSession(session)}
                        {session.isPlaying && session.currentTrack
                          ? `. Es läuft „${session.currentTrack.title}“`
                          : ''}
                      </span>
                    </span>
                    <ForwardIcon size={20} />
                  </motion.button>
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
        )}
      </section>

      <section aria-labelledby="party-code">
        <h2 id="party-code" className="st-display text-[24px] font-bold">
          Du hast einen Code?
        </h2>
        <form
          className="mt-3 space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (isComplete) void join();
          }}
        >
          <Input
            label="Code der Party"
            hideLabel
            placeholder="8 Zeichen"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={CODE_LENGTH}
            wrapperClassName="party-code"
            value={code}
            onChange={(event) => {
              setCode(
                event.target.value.replace(/[^a-z0-9]/gi, '').toUpperCase(),
              );
            }}
          />
          <div className="flex flex-wrap gap-3">
            <Button type="submit" disabled={!isComplete || isJoining}>
              Mitmachen
            </Button>
            <Button
              variant="secondary"
              disabled={!isComplete}
              onClick={() => {
                onOpenGuestView(code);
              }}
            >
              Als Gast ansehen
            </Button>
          </div>
        </form>
      </section>
    </div>
  );
}
