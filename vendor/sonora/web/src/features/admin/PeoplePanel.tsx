import './admin.css';
import type { Library, RoleName } from '@sonora/core';
import { useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { type CSSProperties, type FormEvent, useState } from 'react';
import { type PublicUserDto, sonoraApi } from '../../client.js';
import { EyeIcon, EyeOffIcon } from '../../components/StudioIcons.js';
import {
  Button,
  ConfirmDialog,
  Disclosure,
  ErrorState,
  FormAlert,
  IconButton,
  Input,
  Sheet,
  Skeleton,
  Switch,
} from '../../design-system/components.js';
import { FilterChips } from '../../studio/CatalogToolbar.js';
import { SPRING, staggerDelay } from '../../studio/motion.js';
import { translateInviteStatus, translateUserRole } from '../../utils/i18n.js';
import { evaluatePasswordStrength } from '../../utils/passwordStrength.js';
import { CopyButton, SecretCode } from '../account/SecretParts.js';
import { personColor } from '../party/party-model.js';
import { AdminBlock } from './AdminBlock.js';
import { useAdminAction } from './useAdminAction.js';

const ROLES: readonly { id: RoleName; label: string }[] = [
  { id: 'user', label: 'Mitglied' },
  { id: 'admin', label: 'Administrator' },
];

const INVITE_HOURS = 72;

function accessLabel(user: PublicUserDto): string {
  if (!user.isActive) return 'Gesperrt';
  if (user.roleName === 'admin') return translateUserRole(user.roleName);
  if (user.libraryAccessMode !== 'restricted') return 'Hört alles';
  const amount = user.allowedLibraryIds?.length ?? 0;
  if (amount === 0) return 'Hört noch nichts';
  return amount === 1
    ? 'Hört 1 Mediathek'
    : `Hört ${String(amount)} Mediatheken`;
}

function PersonSheet({
  person,
  isSelf,
  libraries,
  onClose,
}: {
  person: PublicUserDto;
  isSelf: boolean;
  libraries: readonly Library[];
  onClose: () => void;
}) {
  const { busy, run } = useAdminAction();
  const [isRestricted, setIsRestricted] = useState(
    person.libraryAccessMode === 'restricted',
  );
  const [allowed, setAllowed] = useState<readonly string[]>(
    person.allowedLibraryIds ?? [],
  );
  const [isAsking, setIsAsking] = useState(false);
  const setActive = (isActive: boolean) =>
    run('active', () => sonoraApi.adminUpdateUser(person.id, { isActive }), [
      ['admin', 'users'],
    ]);

  return (
    <Sheet
      open
      onClose={onClose}
      title={person.username}
      subtitle={translateUserRole(person.roleName)}
    >
      <div className="space-y-6">
        {person.roleName === 'admin' ? (
          <p className="text-[15px] text-[var(--st-text-2)]">
            Administratoren hören immer alles und dürfen die Verwaltung öffnen.
          </p>
        ) : (
          <div className="space-y-4">
            <Switch
              checked={!isRestricted}
              label="Darf alles hören"
              onChange={(next) => {
                setIsRestricted(!next);
              }}
            />
            <AnimatePresence initial={false}>
              {isRestricted ? (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={SPRING.soft}
                  className="space-y-4 overflow-hidden"
                >
                  {libraries.length === 0 ? (
                    <p className="text-[15px] text-[var(--st-text-2)]">
                      Es gibt noch keine Mediathek.
                    </p>
                  ) : (
                    libraries.map((library) => (
                      <Switch
                        key={library.id}
                        checked={allowed.includes(library.id)}
                        label={library.name}
                        {...(library.isEnabled
                          ? {}
                          : { description: 'Zurzeit ausgeblendet' })}
                        onChange={(next) => {
                          setAllowed((previous) =>
                            next
                              ? [...previous, library.id]
                              : previous.filter((id) => id !== library.id),
                          );
                        }}
                      />
                    ))
                  )}
                </motion.div>
              ) : null}
            </AnimatePresence>
            <Button
              fullWidth
              disabled={busy !== null}
              onClick={() => {
                void run(
                  'access',
                  () =>
                    sonoraApi.adminUpdateUserLibraries(person.id, {
                      mode: isRestricted ? 'restricted' : 'all',
                      libraryIds: isRestricted ? [...allowed] : [],
                    }),
                  [['admin', 'users'], ['catalog']],
                ).then((ok) => {
                  if (ok) onClose();
                });
              }}
            >
              {busy === 'access' ? 'Wird gesichert' : 'Sichern'}
            </Button>
          </div>
        )}
        {isSelf ? null : person.isActive ? (
          <Button
            variant="danger"
            fullWidth
            onClick={() => {
              setIsAsking(true);
            }}
          >
            {`${person.username} sperren`}
          </Button>
        ) : (
          <Button
            variant="secondary"
            fullWidth
            disabled={busy !== null}
            onClick={() => {
              void setActive(true).then((ok) => {
                if (ok) onClose();
              });
            }}
          >
            {`${person.username} wieder freigeben`}
          </Button>
        )}
      </div>
      <ConfirmDialog
        open={isAsking}
        title={`${person.username} sperren?`}
        description="Die Person wird sofort überall abgemeldet. Playlists und Favoriten bleiben erhalten, du kannst sie jederzeit wieder freigeben."
        confirmLabel="Sperren"
        busy={busy === 'active'}
        onCancel={() => {
          setIsAsking(false);
        }}
        onConfirm={() => {
          void setActive(false).then((ok) => {
            setIsAsking(false);
            if (ok) onClose();
          });
        }}
      />
    </Sheet>
  );
}

function InviteBlock() {
  const { busy, run } = useAdminAction();
  const [role, setRole] = useState<RoleName>('user');
  const [ticket, setTicket] = useState<{
    token: string;
    role: RoleName;
    expiresAt: string;
  } | null>(null);
  const invitationsQuery = useQuery({
    queryKey: ['admin', 'invitations'],
    queryFn: () => sonoraApi.adminListInvitations(),
  });
  const invitations = invitationsQuery.data?.invitations ?? [];

  return (
    <div className="space-y-5">
      <FilterChips
        label="Einladen als"
        value={role}
        options={ROLES}
        onChange={setRole}
      />
      <Button
        disabled={busy !== null}
        onClick={() => {
          void run(
            'invite',
            async () => {
              const created = await sonoraApi.adminCreateInvitation({
                roleName: role,
                expiresInHours: INVITE_HOURS,
              });
              setTicket({
                token: created.invitationToken,
                role: created.invitation.roleName,
                expiresAt: created.invitation.expiresAt,
              });
            },
            [['admin', 'invitations']],
          );
        }}
      >
        Einladung ausstellen
      </Button>
      <AnimatePresence mode="popLayout">
        {ticket ? (
          <motion.div
            key={ticket.token}
            initial={{ y: -46, rotate: -5, opacity: 0 }}
            animate={{ y: 0, rotate: -1, opacity: 1 }}
            exit={{ x: 260, rotate: 14, opacity: 0 }}
            transition={SPRING.bouncy}
            className="ticket max-w-[560px]"
          >
            <p className="st-display text-[24px] font-extrabold leading-none">
              {`Einlass für eine Person${ticket.role === 'admin' ? ' (Administrator)' : ''}`}
            </p>
            <SecretCode text={ticket.token} />
            <div className="flex flex-wrap items-center gap-3">
              <CopyButton
                text={ticket.token}
                label="Code kopieren"
                ariaLabel="Einladungscode kopieren"
              />
              <span className="text-[14px]">
                {`Gilt bis ${new Date(ticket.expiresAt).toLocaleString('de-DE', { weekday: 'long', hour: '2-digit', minute: '2-digit' })} Uhr. Nur jetzt sichtbar.`}
              </span>
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
      <p className="max-w-[60ch] text-[15px] text-[var(--st-text-2)]">
        Die Person öffnet diese Seite, tippt auf „Einladung“ und gibt den Code
        ein. Name und Passwort sucht sie sich selbst aus.
      </p>
      {invitations.length > 0 ? (
        <Disclosure
          title={`Bisherige Einladungen (${String(invitations.length)})`}
        >
          <ul className="space-y-2 text-[15px]">
            {invitations.map((item) => (
              <li key={item.id} className="flex justify-between gap-3">
                <span>{translateUserRole(item.roleName)}</span>
                <span className="text-[var(--st-text-2)]">
                  {item.status === 'pending'
                    ? `Offen bis ${new Date(item.expiresAt).toLocaleDateString('de-DE')}`
                    : translateInviteStatus(item.status)}
                </span>
              </li>
            ))}
          </ul>
        </Disclosure>
      ) : null}
    </div>
  );
}

function NewPersonForm() {
  const { busy, run } = useAdminAction();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [isShown, setIsShown] = useState(false);
  const [role, setRole] = useState<RoleName>('user');
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setCreated(null);
    const name = username.trim();
    if (name.length < 3 || password.length < 8) {
      setError(
        'Der Name braucht mindestens 3 Zeichen, das Passwort mindestens 8.',
      );
      return;
    }
    const ok = await run(
      'create',
      () =>
        sonoraApi.adminCreateUser({
          username: name,
          password,
          roleName: role,
        }),
      [['admin', 'users']],
      setError,
    );
    if (ok) {
      setCreated(name);
      setUsername('');
      setPassword('');
      setIsShown(false);
    }
  }

  return (
    <form
      noValidate
      className="max-w-[560px] space-y-4"
      onSubmit={(event) => {
        void submit(event);
      }}
    >
      <Input
        label="Name"
        autoComplete="off"
        value={username}
        onChange={(event) => {
          setUsername(event.target.value);
        }}
      />
      <Input
        label="Erstes Passwort"
        type={isShown ? 'text' : 'password'}
        autoComplete="new-password"
        value={password}
        hint={
          password
            ? evaluatePasswordStrength(password).label
            : 'Mindestens 8 Zeichen'
        }
        onChange={(event) => {
          setPassword(event.target.value);
        }}
        rightSlot={
          <IconButton
            label={isShown ? 'Passwort verbergen' : 'Passwort anzeigen'}
            onClick={() => {
              setIsShown((previous) => !previous);
            }}
          >
            {isShown ? (
              <EyeOffIcon className="h-5 w-5" />
            ) : (
              <EyeIcon className="h-5 w-5" />
            )}
          </IconButton>
        }
      />
      <FilterChips
        label="Rolle"
        value={role}
        options={ROLES}
        onChange={setRole}
      />
      {error ? <FormAlert message={error} /> : null}
      {created ? (
        <FormAlert tone="success" message={`${created} ist dabei.`} />
      ) : null}
      <Button type="submit" variant="secondary" disabled={busy !== null}>
        Konto anlegen
      </Button>
    </form>
  );
}

/** Personen: Pässe an der Garderobe, Einladungen, neue Konten. */
export function PeoplePanel({ selfId }: { selfId: string }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const usersQuery = useQuery({
    queryKey: ['admin', 'users'],
    queryFn: () => sonoraApi.adminListUsers(),
  });
  const librariesQuery = useQuery({
    queryKey: ['admin', 'libraries'],
    queryFn: () => sonoraApi.adminListLibraries(),
  });
  const users = usersQuery.data?.users ?? [];
  const openUser = users.find((user) => user.id === openId);

  return (
    <div className="space-y-14">
      <section aria-labelledby="admin-people">
        <h2
          id="admin-people"
          className="st-display mb-5 text-[24px] font-bold leading-tight"
        >
          Wer mithört
        </h2>
        {usersQuery.isError ? (
          <ErrorState
            title="Die Personen sind gerade nicht erreichbar"
            onRetry={() => {
              void usersQuery.refetch();
            }}
          />
        ) : usersQuery.isLoading ? (
          <Skeleton variant="row" count={2} />
        ) : (
          <div className="pass-rail">
            {users.map((user, index) => (
              <motion.div
                key={user.id}
                initial={{ y: -80, opacity: 0 }}
                animate={{ y: 0, opacity: 1 }}
                transition={{
                  ...SPRING.bouncy,
                  delay: staggerDelay(index, 0.07),
                }}
              >
                <button
                  type="button"
                  aria-label={`${user.username}, ${accessLabel(user)}, bearbeiten`}
                  data-locked={!user.isActive}
                  onClick={() => {
                    setOpenId(user.id);
                  }}
                  className="mini-pass"
                  style={
                    {
                      '--pass-color': personColor(user.username),
                      '--pass-delay': `${String(index * -1.7)}s`,
                    } as CSSProperties
                  }
                >
                  <span className="mini-pass__swing">
                    <span className="mini-pass__card">
                      <span className="mini-pass__face">
                        {user.username.slice(0, 2).toUpperCase()}
                      </span>
                      <span className="block px-3.5 pb-4 pt-3">
                        <span className="block truncate text-[17px] font-bold">
                          {user.username}
                        </span>
                        <span className="block text-[13px] leading-tight opacity-75">
                          {accessLabel(user)}
                        </span>
                      </span>
                    </span>
                  </span>
                </button>
              </motion.div>
            ))}
          </div>
        )}
      </section>

      <AdminBlock
        id="admin-invite"
        title="Jemanden einladen"
        hint="Eine Einladung gilt drei Tage und nur für eine Person."
      >
        <InviteBlock />
      </AdminBlock>

      <AdminBlock
        id="admin-new-person"
        title="Konto selbst anlegen"
        hint="Zum Beispiel für ein Gerät, das alle benutzen."
      >
        <NewPersonForm />
      </AdminBlock>

      {openUser ? (
        <PersonSheet
          key={openUser.id}
          person={openUser}
          isSelf={openUser.id === selfId}
          libraries={librariesQuery.data?.libraries ?? []}
          onClose={() => {
            setOpenId(null);
          }}
        />
      ) : null}
    </div>
  );
}
