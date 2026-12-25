import type { PartyPermissions } from '@sonora/core';
import { AnimatePresence, motion } from 'motion/react';
import { useState } from 'react';
import {
  Button,
  ConfirmDialog,
  Input,
  Sheet,
  Switch,
} from '../../design-system/components.js';
import { FilterChips } from '../../studio/CatalogToolbar.js';
import { ChevronDownIcon } from '../../studio/icons.js';
import { SPRING } from '../../studio/motion.js';
import {
  describeRules,
  type PartyPerson,
  wishCountLabel,
} from './party-model.js';
import { useParty } from './PartyContext.js';
import { PersonBadge } from './PartyParts.js';

const WISH_LIMITS = [1, 2, 3, 5, 10, 15, 25, 50] as const;
const PAUSES = [0, 15, 30, 60, 120, 300] as const;
const DURATIONS = [0, 30, 60, 120, 240, 480] as const;

/** Der gespeicherte Wert steht immer mit zur Wahl, auch ein ungewöhnlicher. */
function choices(
  presets: readonly number[],
  value: number,
  label: (value: number) => string,
) {
  return [...new Set([...presets, value])]
    .sort((a, b) => a - b)
    .map((option) => ({ id: String(option), label: label(option) }));
}

function shortPause(seconds: number): string {
  if (seconds === 0) return 'Keine';
  return seconds < 60
    ? `${String(seconds)} Sek.`
    : `${String(Math.round((seconds / 60) * 10) / 10)} Min.`;
}

function shortDuration(minutes: number): string {
  if (minutes === 0) return 'Ohne Ende';
  return minutes < 60
    ? `${String(minutes)} Min.`
    : `${String(minutes / 60).replace('.', ',')} Std.`;
}

/** Regeln der Party. Jede Änderung gilt sofort. */
export function RulesSheet({
  open,
  rules,
  onClose,
}: {
  open: boolean;
  rules: PartyPermissions;
  onClose: () => void;
}) {
  const { setRules } = useParty();
  const set = (patch: Partial<PartyPermissions>) => {
    void setRules(patch);
  };
  return (
    <Sheet open={open} onClose={onClose} title="Regeln">
      <div data-testid="party-permissions-panel" className="space-y-7">
        <motion.p
          key={describeRules(rules)}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={SPRING.soft}
          aria-live="polite"
          className="st-display min-h-[4.6em] text-[22px] font-bold leading-snug sm:min-h-[3em]"
        >
          {describeRules(rules)}
        </motion.p>
        <Switch
          label="Gäste ohne Konto"
          description="Kommen mit dem QR-Code herein"
          checked={rules.guestAccessEnabled}
          onChange={(guestAccessEnabled) => {
            set({ guestAccessEnabled });
          }}
        />
        <AnimatePresence initial={false}>
          {rules.guestAccessEnabled ? (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={SPRING.soft}
              className="overflow-hidden"
            >
              <div className="space-y-7 pb-1">
                <FilterChips<PartyPermissions['queueMode']>
                  label="Was passiert mit einem Wunsch?"
                  value={rules.queueMode}
                  onChange={(queueMode) => {
                    set({ queueMode });
                  }}
                  options={[
                    { id: 'vote', label: 'Alle stimmen ab' },
                    { id: 'direct', label: 'Kommt direkt dran' },
                    { id: 'approval', label: 'Ich entscheide' },
                  ]}
                />
                <FilterChips
                  label="Wünsche pro Gast"
                  value={String(rules.maxTracksPerGuest)}
                  onChange={(value) => {
                    set({ maxTracksPerGuest: Number(value) });
                  }}
                  options={choices(
                    WISH_LIMITS,
                    rules.maxTracksPerGuest,
                    String,
                  )}
                />
                <FilterChips
                  label="Pause zwischen zwei Wünschen"
                  value={String(rules.cooldownSeconds)}
                  onChange={(value) => {
                    set({ cooldownSeconds: Number(value) });
                  }}
                  options={choices(PAUSES, rules.cooldownSeconds, shortPause)}
                />
                <div className="space-y-4">
                  <p className="text-[13px] text-[var(--st-text-2)]">
                    Gäste dürfen außerdem
                  </p>
                  <Switch
                    label="Musik anhalten und starten"
                    checked={rules.allowGuestPlayPause}
                    onChange={(allowGuestPlayPause) => {
                      set({ allowGuestPlayPause });
                    }}
                  />
                  <Switch
                    label="Titel überspringen"
                    checked={rules.allowGuestSkip}
                    onChange={(allowGuestSkip) => {
                      set({ allowGuestSkip });
                    }}
                  />
                  <Switch
                    label="Titel aus der Warteschlange nehmen"
                    checked={rules.allowGuestRemoveTrack}
                    onChange={(allowGuestRemoveTrack) => {
                      set({ allowGuestRemoveTrack });
                    }}
                  />
                </div>
                <FilterChips
                  label="Gäste kommen herein für"
                  value={String(rules.sessionTimeoutMinutes)}
                  onChange={(value) => {
                    set({ sessionTimeoutMinutes: Number(value) });
                  }}
                  options={choices(
                    DURATIONS,
                    rules.sessionTimeoutMinutes,
                    shortDuration,
                  )}
                />
              </div>
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>
    </Sheet>
  );
}

function describePerson(person: PartyPerson): string {
  if (person.kind === 'host') return 'Leitet die Party';
  if (person.kind === 'member') {
    return person.isPresent ? 'Hört mit' : 'Gerade nicht verbunden';
  }
  if (person.isBlocked) return 'Gesperrt';
  return person.wishCount === 0
    ? 'Gast, noch kein Wunsch'
    : `Gast, ${wishCountLabel(person.wishCount)} gewünscht`;
}

/** Wer dabei ist, mit allem, was der Host für die Person tun kann. */
export function PeopleSheet({
  open,
  people,
  onClose,
}: {
  open: boolean;
  people: readonly PartyPerson[];
  onClose: () => void;
}) {
  const party = useParty();
  const [username, setUsername] = useState('');
  const [isInviting, setIsInviting] = useState(false);
  const [nextHost, setNextHost] = useState<PartyPerson | null>(null);

  return (
    <>
      <Sheet open={open} onClose={onClose} title="Wer ist dabei">
        <ul className="space-y-1">
          <AnimatePresence initial={false}>
            {people.map((person) => (
              <motion.li
                key={person.key}
                layout
                exit={{ opacity: 0, x: -60 }}
                transition={SPRING.soft}
              >
                <PersonRow
                  person={person}
                  onMakeHost={() => {
                    setNextHost(person);
                  }}
                />
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
        {party.canControl ? (
          <form
            className="mt-7 space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (!username.trim()) return;
              setIsInviting(true);
              void party.invite(username).then((isSent) => {
                setIsInviting(false);
                if (isSent) setUsername('');
              });
            }}
          >
            <Input
              label="Jemanden mit Konto einladen"
              placeholder="Benutzername"
              autoComplete="off"
              value={username}
              onChange={(event) => {
                setUsername(event.target.value);
              }}
            />
            <Button type="submit" disabled={isInviting || !username.trim()}>
              Einladen
            </Button>
          </form>
        ) : null}
      </Sheet>
      <ConfirmDialog
        open={nextHost !== null}
        title={`${nextHost?.name ?? ''} die Party übergeben?`}
        description="Danach steuert diese Person Musik und Regeln."
        confirmLabel="Übergeben"
        onConfirm={() => {
          if (nextHost?.userId) void party.transferHost(nextHost.userId);
          setNextHost(null);
        }}
        onCancel={() => {
          setNextHost(null);
        }}
      />
    </>
  );
}

function PersonRow({
  person,
  onMakeHost,
}: {
  person: PartyPerson;
  onMakeHost: () => void;
}) {
  const { canControl, manageGuest } = useParty();
  const [isOpen, setIsOpen] = useState(false);
  const { guestId } = person;
  const summary = (
    <span className="flex min-w-0 items-center gap-3 text-left">
      <PersonBadge name={person.name} dimmed={!person.isPresent} />
      <span className="min-w-0">
        <span className="block truncate text-[16px] font-semibold">
          {person.name}
        </span>
        <span className="block truncate text-[13px] font-normal text-[var(--st-text-2)]">
          {describePerson(person)}
        </span>
      </span>
    </span>
  );
  if (!canControl || person.kind === 'host') {
    return <div className="flex min-h-[64px] items-center">{summary}</div>;
  }
  return (
    <div>
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => {
          setIsOpen((value) => !value);
        }}
        className="st-focus flex min-h-[64px] w-full cursor-pointer items-center justify-between gap-3 rounded-xl"
      >
        {summary}
        <motion.span
          aria-hidden="true"
          animate={{ rotate: isOpen ? 180 : 0 }}
          transition={SPRING.snappy}
          className="text-[var(--st-text-2)]"
        >
          <ChevronDownIcon size={20} />
        </motion.span>
      </button>
      <AnimatePresence initial={false}>
        {isOpen ? (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={SPRING.soft}
            className="overflow-hidden"
          >
            <div className="flex flex-wrap gap-2 pb-4 pl-14">
              {guestId ? (
                <>
                  <Button
                    variant="secondary"
                    disabled={person.wishCount === 0}
                    onClick={() => {
                      void manageGuest(guestId, 'reset_quota');
                    }}
                  >
                    Neue Wünsche geben
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() => {
                      void manageGuest(guestId, 'toggle_block');
                    }}
                  >
                    {person.isBlocked ? 'Wieder zulassen' : 'Sperren'}
                  </Button>
                  <Button
                    variant="danger"
                    onClick={() => {
                      void manageGuest(guestId, 'remove');
                    }}
                  >
                    Entfernen
                  </Button>
                </>
              ) : (
                <Button variant="secondary" onClick={onMakeHost}>
                  Party übergeben
                </Button>
              )}
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
