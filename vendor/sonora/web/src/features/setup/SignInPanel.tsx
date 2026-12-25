import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { SecureAddressHint } from '../connection/SecureAddress.js';
import { type FormEvent, useState } from 'react';
import {
  type PublicUserDto,
  sonoraApi,
  SonoraApiClientError,
} from '../../client.js';
import {
  Button,
  FormAlert,
  Input,
  Tabs,
  useToast,
} from '../../design-system/components.js';
import { SPRING } from '../../studio/motion.js';
import {
  normalizePartyCode,
  PARTY_CODE_LENGTH,
  PartyCodeField,
} from './PartyCodeField.js';
import { PasswordField } from './SetupParts.js';

export type SignInMode = 'login' | 'party' | 'invite';

const MODES: ReadonlyArray<{ id: SignInMode; label: string }> = [
  { id: 'login', label: 'Anmelden' },
  { id: 'party', label: 'Party-Code' },
  { id: 'invite', label: 'Einladung' },
];

export interface SignInPanelProps {
  mode: SignInMode;
  onModeChange: (mode: SignInMode) => void;
  onSignedIn: (user: PublicUserDto) => void;
  onJoinParty: (code: string) => void;
  /** Wird bei jeder Ablehnung gerufen, damit die Bühne mitreagiert. */
  onRejected: () => void;
}

export function SignInPanel({
  mode,
  onModeChange,
  onSignedIn,
  onJoinParty,
  onRejected,
}: SignInPanelProps) {
  const { pushToast } = useToast();
  const reduceMotion = useReducedMotion() ?? false;
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [revealed, setRevealed] = useState(false);
  const [invitationToken, setInvitationToken] = useState('');
  const [partyCode, setPartyCode] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  // Eine späte Antwort darf nicht unter einem anderen Reiter auftauchen.
  const [formError, setFormError] = useState<{
    mode: SignInMode;
    message: string;
  } | null>(null);
  const [rejections, setRejections] = useState(0);

  function reject(message: string) {
    setFormError({ mode, message });
    setRejections((count) => count + 1);
    onRejected();
  }

  async function submit(
    request: () => Promise<{ user: PublicUserDto }>,
    greeting: (name: string) => string,
    fallback: string,
  ) {
    setFormError(null);
    setIsSubmitting(true);
    try {
      const { user } = await request();
      pushToast(greeting(user.username), 'success');
      onSignedIn(user);
    } catch (err) {
      reject(err instanceof SonoraApiClientError ? err.message : fallback);
      setIsSubmitting(false);
    }
  }

  function handleLogin(event: FormEvent) {
    event.preventDefault();
    const name = username.trim();
    if (!name || !password) {
      reject('Bitte gib Benutzername und Passwort ein.');
      return;
    }
    void submit(
      () => sonoraApi.login({ username: name, password }),
      (user) => `Willkommen zurück, ${user}`,
      'Der Server antwortet nicht. Versuch es gleich noch einmal.',
    );
  }

  function handleInvite(event: FormEvent) {
    event.preventDefault();
    const name = username.trim();
    const token = invitationToken.trim();
    if (!token) {
      reject('Bitte gib deinen Einladungs-Code ein.');
      return;
    }
    if (name.length < 3) {
      reject('Der Benutzername braucht mindestens 3 Zeichen.');
      return;
    }
    if (password.length < 8) {
      reject('Das Passwort braucht mindestens 8 Zeichen.');
      return;
    }
    void submit(
      () =>
        sonoraApi.redeemInvitation({
          invitationToken: token,
          username: name,
          password,
        }),
      (user) => `Willkommen, ${user}`,
      'Der Server antwortet nicht. Versuch es gleich noch einmal.',
    );
  }

  function handleParty(event: FormEvent) {
    event.preventDefault();
    const code = normalizePartyCode(partyCode);
    if (code.length < PARTY_CODE_LENGTH) {
      reject(`Der Code hat ${String(PARTY_CODE_LENGTH)} Zeichen.`);
      return;
    }
    onJoinParty(code);
  }

  const alert =
    formError?.mode === mode ? (
      <FormAlert tone="danger" message={formError.message} />
    ) : null;

  return (
    <motion.div
      key={reduceMotion ? 'still' : `shake-${String(rejections)}`}
      initial={false}
      animate={
        rejections > 0 && !reduceMotion
          ? { x: [0, -9, 8, -6, 4, -2, 0] }
          : { x: 0 }
      }
      transition={{ duration: 0.42 }}
      className="space-y-6"
    >
      <Tabs
        ariaLabel="Anmeldung wählen"
        activeId={mode}
        onChange={(id) => {
          const next = MODES.find((entry) => entry.id === id);
          if (!next) return;
          onModeChange(next.id);
        }}
        items={[...MODES]}
      />

      <AnimatePresence mode="popLayout" initial={false}>
        <motion.div
          key={mode}
          initial={reduceMotion ? false : { opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: reduceMotion ? 0 : -8 }}
          transition={reduceMotion ? { duration: 0 } : SPRING.soft}
        >
          {mode === 'login' ? (
            <form onSubmit={handleLogin} className="space-y-4" noValidate>
              <Input
                label="Benutzername"
                name="username"
                autoComplete="username"
                autoCapitalize="none"
                placeholder="Dein Name"
                value={username}
                onChange={(event) => {
                  setUsername(event.target.value);
                }}
              />
              <PasswordField
                label="Passwort"
                value={password}
                onChange={setPassword}
                autoComplete="current-password"
                placeholder="Dein Passwort"
                revealed={revealed}
                onRevealedChange={setRevealed}
              />
              {alert}
              <Button type="submit" fullWidth disabled={isSubmitting}>
                {isSubmitting ? 'Einen Moment…' : 'Anmelden'}
              </Button>
            </form>
          ) : mode === 'party' ? (
            <form onSubmit={handleParty} className="space-y-4" noValidate>
              <PartyCodeField value={partyCode} onChange={setPartyCode} />
              {alert}
              <Button type="submit" fullWidth>
                Zur Party
              </Button>
            </form>
          ) : (
            <form onSubmit={handleInvite} className="space-y-4" noValidate>
              <Input
                label="Einladungs-Code"
                name="invitationToken"
                autoCapitalize="none"
                autoComplete="off"
                placeholder="snr_inv_…"
                value={invitationToken}
                onChange={(event) => {
                  setInvitationToken(event.target.value);
                }}
              />
              <Input
                label="Benutzername"
                name="username"
                autoComplete="username"
                autoCapitalize="none"
                placeholder="Mindestens 3 Zeichen"
                value={username}
                onChange={(event) => {
                  setUsername(event.target.value);
                }}
              />
              <PasswordField
                label="Passwort"
                value={password}
                onChange={setPassword}
                autoComplete="new-password"
                placeholder="Mindestens 8 Zeichen"
                showStrength
                revealed={revealed}
                onRevealedChange={setRevealed}
              />
              {alert}
              <Button type="submit" fullWidth disabled={isSubmitting}>
                {isSubmitting ? 'Einen Moment…' : 'Konto anlegen'}
              </Button>
            </form>
          )}
        </motion.div>
      </AnimatePresence>
      <SecureAddressHint />
    </motion.div>
  );
}
