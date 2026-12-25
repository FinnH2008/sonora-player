import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { type FormEvent, useState } from 'react';
import {
  type PublicApiKeyDto,
  type PublicUserDto,
  sonoraApi,
} from '../../client.js';
import {
  Button,
  ConfirmDialog,
  Disclosure,
  ErrorState,
  Input,
  Skeleton,
  useToast,
} from '../../design-system/components.js';
import { SPRING, staggerDelay } from '../../studio/motion.js';
import { FilterChips } from '../../studio/CatalogToolbar.js';
import { serverOrigin } from '../../utils/server-origin.js';
import { COMPATIBLE_APPS, describeWhen } from './account-model.js';
import { CopyButton, KeyShape, SecretCode } from './SecretParts.js';

/** Anleitung je App: Adresse, Name und womit man sich dort anmeldet. */
export function AppGuide({ user }: { user: PublicUserDto }) {
  const [appName, setAppName] = useState('Symfonium');
  const app = COMPATIBLE_APPS.find((item) => item.name === appName);
  const address = serverOrigin();
  return (
    <div className="space-y-5">
      <FilterChips
        label="Welche App?"
        value={appName}
        onChange={setAppName}
        options={COMPATIBLE_APPS.map((item) => ({
          id: item.name,
          label: item.name,
        }))}
      />
      <AnimatePresence mode="wait" initial={false}>
        <motion.ol
          key={appName}
          initial={{ opacity: 0, x: 30 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: -24, transition: { duration: 0.14 } }}
          transition={SPRING.soft}
          className="space-y-5"
        >
          <li className="flex flex-wrap items-center justify-between gap-3">
            <span className="min-w-0">
              <span className="block text-[14px] text-[var(--st-text-2)]">
                {`Server in ${appName} (${app?.platform ?? ''})`}
              </span>
              <span className="block break-all text-[18px] font-semibold">
                {address}
              </span>
            </span>
            <CopyButton text={address} ariaLabel="Serveradresse kopieren" />
          </li>
          <li className="flex flex-wrap items-center justify-between gap-3">
            <span className="min-w-0">
              <span className="block text-[14px] text-[var(--st-text-2)]">
                Benutzername
              </span>
              <span className="block break-all text-[18px] font-semibold">
                {user.username}
              </span>
            </span>
            <CopyButton
              text={user.username}
              ariaLabel="Benutzernamen kopieren"
            />
          </li>
          <li>
            <span className="block text-[14px] text-[var(--st-text-2)]">
              Passwort
            </span>
            {app?.access === 'app-password' ? (
              <AppPassword />
            ) : (
              <span className="block max-w-[56ch] text-[16px]">
                Dein normales Passwort. Wenn du es nicht eingeben willst, nimm
                einen Schlüssel von unten.
              </span>
            )}
          </li>
        </motion.ol>
      </AnimatePresence>
      <Disclosure title="Fernseher und Receiver">
        <div className="space-y-3">
          <p className="max-w-[60ch] text-[15px] text-[var(--st-text-2)]">
            Geräte im Heimnetz finden Sonora normalerweise von selbst als
            Medienserver. Fragt eines nach einer Adresse, nimm diese:
          </p>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="break-all text-[16px] font-semibold">
              {`${address}/dlna/device.xml`}
            </span>
            <CopyButton
              text={`${address}/dlna/device.xml`}
              ariaLabel="Adresse für Fernseher und Receiver kopieren"
            />
          </div>
        </div>
      </Disclosure>
    </div>
  );
}

/** Eigenes Passwort für Apps, die nur das ältere Verfahren beherrschen. */
function AppPassword() {
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const [secret, setSecret] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [asking, setAsking] = useState<'renew' | 'revoke' | null>(null);
  const statusQuery = useQuery({
    queryKey: ['account', 'subsonic-app-password'],
    queryFn: () => sonoraApi.getSubsonicAppPasswordStatus(),
  });
  const status = statusQuery.data;

  async function run(kind: 'create' | 'revoke') {
    setIsBusy(true);
    try {
      if (kind === 'create') {
        const { appPassword } = await sonoraApi.generateSubsonicAppPassword();
        setSecret(appPassword);
      } else {
        await sonoraApi.revokeSubsonicAppPassword();
        setSecret(null);
      }
      await queryClient.invalidateQueries({
        queryKey: ['account', 'subsonic-app-password'],
      });
    } catch (error) {
      pushToast(
        error instanceof Error
          ? error.message
          : 'Das App-Passwort wurde nicht geändert',
        'danger',
      );
    } finally {
      setIsBusy(false);
      setAsking(null);
    }
  }

  return (
    <div className="mt-1 space-y-3">
      <p className="max-w-[56ch] text-[16px]">
        Diese App braucht ein eigenes Passwort. Dein normales bleibt davon
        unberührt.
      </p>
      {secret ? (
        <motion.div
          initial={{ opacity: 0, scale: 0.94 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={SPRING.bouncy}
          className="flex flex-wrap items-center justify-between gap-3 rounded-3xl p-5"
          style={{ background: 'var(--st-accent-soft)' }}
        >
          <div className="min-w-0">
            <SecretCode text={secret} />
            <p className="mt-1 text-[14px] text-[var(--st-text-2)]">
              Nur jetzt sichtbar. Trag es gleich in der App ein.
            </p>
          </div>
          <CopyButton text={secret} ariaLabel="App-Passwort kopieren" />
        </motion.div>
      ) : status?.configured ? (
        <p className="text-[15px] text-[var(--st-text-2)]">
          {status.lastUsedAt
            ? `Zuletzt benutzt ${describeWhen(status.lastUsedAt, Date.now())}.`
            : 'Eingerichtet, aber noch nicht benutzt.'}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2.5">
        <Button
          variant={status?.configured ? 'secondary' : 'primary'}
          disabled={isBusy || statusQuery.isLoading}
          onClick={() => {
            if (status?.configured) setAsking('renew');
            else void run('create');
          }}
        >
          {status?.configured ? 'Neues erzeugen' : 'App-Passwort erzeugen'}
        </Button>
        {status?.configured ? (
          <Button
            variant="danger"
            disabled={isBusy}
            onClick={() => {
              setAsking('revoke');
            }}
          >
            Löschen
          </Button>
        ) : null}
      </div>
      <ConfirmDialog
        open={asking !== null}
        title={
          asking === 'renew'
            ? 'Neues App-Passwort erzeugen?'
            : 'App-Passwort löschen?'
        }
        description="Apps, die das alte benutzen, müssen sich danach neu anmelden."
        confirmLabel={asking === 'renew' ? 'Neues erzeugen' : 'Löschen'}
        busy={isBusy}
        onCancel={() => {
          setAsking(null);
        }}
        onConfirm={() => {
          void run(asking === 'renew' ? 'create' : 'revoke');
        }}
      />
    </div>
  );
}

/** Persönliche Schlüssel: einer je Gerät, einzeln sperrbar. */
export function KeyRing() {
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const [label, setLabel] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [isBusy, setIsBusy] = useState(false);
  const [fresh, setFresh] = useState<{ id: string; code: string } | null>(null);
  const [revoking, setRevoking] = useState<PublicApiKeyDto | null>(null);
  const keysQuery = useQuery({
    queryKey: ['account', 'api-keys'],
    queryFn: () => sonoraApi.listApiKeys(),
  });
  const keys = keysQuery.data?.apiKeys ?? [];
  const active = keys.filter((key) => !key.revokedAt);
  const revoked = keys.filter((key) => key.revokedAt);
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['account', 'api-keys'] }),
      queryClient.invalidateQueries({ queryKey: ['admin', 'api-keys'] }),
    ]);

  async function create(event: FormEvent) {
    event.preventDefault();
    const name = label.trim();
    if (!name) {
      setError('Gib dem Schlüssel einen Namen, zum Beispiel den des Geräts.');
      return;
    }
    setError(undefined);
    setIsBusy(true);
    try {
      const created = await sonoraApi.createApiKey(name);
      setFresh({ id: created.record.id, code: created.apiKey });
      setLabel('');
      await refresh();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : 'Der Schlüssel wurde nicht angelegt',
      );
    } finally {
      setIsBusy(false);
    }
  }

  async function revoke() {
    if (!revoking) return;
    setIsBusy(true);
    try {
      await sonoraApi.revokeApiKey(revoking.id);
      if (fresh?.id === revoking.id) setFresh(null);
      await refresh();
      setRevoking(null);
    } catch (caught) {
      pushToast(
        caught instanceof Error
          ? caught.message
          : 'Der Schlüssel wurde nicht gesperrt',
        'danger',
      );
    } finally {
      setIsBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <form
        noValidate
        onSubmit={(event) => {
          void create(event);
        }}
        className="flex flex-wrap items-end gap-3"
      >
        <Input
          label="Für welches Gerät?"
          placeholder="Handy, Auto, Laptop"
          value={label}
          error={error}
          wrapperClassName="min-w-[220px] flex-1"
          onChange={(event) => {
            setLabel(event.target.value);
          }}
        />
        <Button type="submit" variant="primary" disabled={isBusy}>
          Schlüssel anlegen
        </Button>
      </form>

      {keysQuery.isLoading ? (
        <Skeleton variant="row" count={2} />
      ) : keysQuery.isError ? (
        <ErrorState
          title="Deine Schlüssel sind gerade nicht erreichbar"
          onRetry={() => {
            void keysQuery.refetch();
          }}
        />
      ) : (
        <ul className="space-y-3">
          <AnimatePresence initial={false}>
            {active.map((key, index) => {
              const code = fresh?.id === key.id ? fresh.code : null;
              return (
                <motion.li
                  key={key.id}
                  layout
                  initial={{ opacity: 0, x: -60, rotate: -3 }}
                  animate={{ opacity: 1, x: 0, rotate: 0 }}
                  exit={{ opacity: 0, x: 80, rotate: 6 }}
                  transition={{
                    ...SPRING.bouncy,
                    delay: staggerDelay(index),
                  }}
                  className="rounded-3xl p-5"
                  style={{
                    background: code
                      ? 'var(--st-accent-soft)'
                      : 'var(--st-raised)',
                  }}
                >
                  <div className="flex items-center gap-4">
                    <KeyShape
                      seed={key.keyPrefix}
                      className="w-16 shrink-0 text-[var(--st-accent)]"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[17px] font-semibold">
                        {key.label}
                      </p>
                      <p className="text-[14px] text-[var(--st-text-2)]">
                        {key.lastUsedAt
                          ? `Zuletzt benutzt ${describeWhen(key.lastUsedAt, Date.now())}`
                          : 'Noch nicht benutzt'}
                      </p>
                    </div>
                    <Button
                      variant="danger"
                      aria-label={`Schlüssel ${key.label} sperren`}
                      onClick={() => {
                        setRevoking(key);
                      }}
                    >
                      Sperren
                    </Button>
                  </div>
                  {code ? (
                    <div className="mt-4 space-y-3">
                      <SecretCode text={code} />
                      <div className="flex flex-wrap items-center gap-3">
                        <CopyButton
                          text={code}
                          ariaLabel={`Schlüssel ${key.label} kopieren`}
                        />
                        <Button
                          variant="ghost"
                          onClick={() => {
                            setFresh(null);
                          }}
                        >
                          Habe ich
                        </Button>
                        <span className="text-[14px] text-[var(--st-text-2)]">
                          Nur jetzt sichtbar.
                        </span>
                      </div>
                    </div>
                  ) : null}
                </motion.li>
              );
            })}
          </AnimatePresence>
        </ul>
      )}

      {revoked.length > 0 ? (
        <Disclosure title={`Gesperrte Schlüssel (${String(revoked.length)})`}>
          <ul className="space-y-3">
            {revoked.map((key) => (
              <li key={key.id} className="flex items-center gap-4">
                <KeyShape
                  seed={key.keyPrefix}
                  className="w-12 shrink-0 text-[var(--st-text-3)]"
                />
                <span className="min-w-0">
                  <span className="block truncate text-[15px]">
                    {key.label}
                  </span>
                  <span className="block text-[14px] text-[var(--st-text-2)]">
                    {`Gesperrt ${describeWhen(key.revokedAt ?? key.createdAt, Date.now())}`}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </Disclosure>
      ) : null}

      <Disclosure title="Schlüssel in eigenen Programmen">
        <div className="space-y-2 text-[15px] text-[var(--st-text-2)]">
          <p>
            Schick den Schlüssel als Kopfzeile oder als Parameter mit. Er hat
            dieselben Rechte wie dein Konto.
          </p>
          <code className="block break-all text-[var(--st-text)]">
            Authorization: Bearer SCHLÜSSEL
          </code>
          <code className="block break-all text-[var(--st-text)]">
            {`${serverOrigin()}/api/v1/tracks?apiKey=SCHLÜSSEL`}
          </code>
        </div>
      </Disclosure>

      <ConfirmDialog
        open={revoking !== null}
        title="Schlüssel sperren?"
        description={
          revoking
            ? `„${revoking.label}“ kommt danach sofort nicht mehr an deine Musik. Das lässt sich nicht rückgängig machen.`
            : ''
        }
        confirmLabel="Sperren"
        busy={isBusy}
        onCancel={() => {
          setRevoking(null);
        }}
        onConfirm={() => {
          void revoke();
        }}
      />
    </div>
  );
}
