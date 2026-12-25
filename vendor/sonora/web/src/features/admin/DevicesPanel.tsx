import './admin.css';
import type {
  DlnaStatusResponse,
  UpdateDlnaSettingsRequest,
  WebhookEventType,
  WebhookPublic,
} from '@sonora/core';
import { useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { type FormEvent, useState } from 'react';
import { type AdminApiKeyDto, sonoraApi } from '../../client.js';
import {
  Button,
  ConfirmDialog,
  Disclosure,
  ErrorState,
  FormAlert,
  Input,
  Skeleton,
  Switch,
} from '../../design-system/components.js';
import { FilterChips } from '../../studio/CatalogToolbar.js';
import { RemoteIcon } from '../../studio/icons.js';
import { SPRING, staggerDelay } from '../../studio/motion.js';
import { describeWhen } from '../account/account-model.js';
import { CopyButton, KeyShape } from '../account/SecretParts.js';
import { isStandalone } from '../../utils/app-features.js';
import { AdminBlock } from './AdminBlock.js';
import { titles } from './admin-model.js';
import { useAdminAction } from './useAdminAction.js';

function HomeNetwork({ status }: { status: DlnaStatusResponse }) {
  const { busy, run } = useAdminAction();
  const [name, setName] = useState(status.friendlyName);
  const [host, setHost] = useState(status.advertiseHost);
  const [error, setError] = useState<string | null>(null);
  const save = (change: UpdateDlnaSettingsRequest) => {
    setError(null);
    return run(
      'dlna',
      () => sonoraApi.adminUpdateDlnaSettings(change),
      [
        ['admin', 'dlna'],
        ['admin', 'settings'],
      ],
      setError,
    );
  };
  const isChanged =
    name.trim() !== status.friendlyName || host.trim() !== status.advertiseHost;

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-5">
        <span className="waves" aria-hidden="true">
          {status.enabled ? (
            <>
              <i />
              <i />
              <i />
            </>
          ) : null}
          <span
            className={
              status.enabled
                ? 'text-[var(--st-accent)]'
                : 'text-[var(--st-text-3)]'
            }
          >
            <RemoteIcon size={30} />
          </span>
        </span>
        <Switch
          checked={status.enabled}
          disabled={busy !== null}
          label="Im Heimnetz freigeben"
          description={
            !status.enabled
              ? 'Fernseher und Receiver sehen deine Musik nicht'
              : status.ssdpActive
                ? `Geräte finden dich als „${status.friendlyName}“`
                : 'Läuft, wird aber nicht von selbst gefunden'
          }
          className="flex-1"
          onChange={(enabled) => {
            void save({ enabled });
          }}
        />
      </div>
      {status.enabled && status.ssdpError ? (
        <FormAlert
          tone="warning"
          message={`Sonora kann sich im Netz nicht ankündigen (${status.ssdpError}). Trag die Adresse unten am Gerät von Hand ein.`}
        />
      ) : null}
      <Switch
        checked={status.lanOnly}
        disabled={busy !== null}
        label="Nur aus dem eigenen Netz"
        description="Zugriffe aus dem Internet werden abgelehnt"
        onChange={(lanOnly) => {
          void save({ lanOnly });
        }}
      />
      <Disclosure title="Name und Adresse">
        <form
          noValidate
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (!name.trim()) {
              setError('Sonora braucht im Heimnetz einen Namen.');
              return;
            }
            void save({
              friendlyName: name.trim(),
              advertiseHost: host.trim(),
            });
          }}
        >
          <Input
            label="Name im Heimnetz"
            value={name}
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
          <Input
            label="Adresse des Servers"
            placeholder="192.168.178.20:3000"
            hint="Nur nötig, wenn Geräte Sonora sonst nicht erreichen, zum Beispiel in Docker."
            value={host}
            onChange={(event) => {
              setHost(event.target.value);
            }}
          />
          <Button
            type="submit"
            variant="secondary"
            disabled={busy !== null || !isChanged}
          >
            Sichern
          </Button>
        </form>
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <div className="min-w-0">
            <p className="text-[14px] text-[var(--st-text-2)]">
              Für Geräte, die nach einer Adresse fragen
            </p>
            <p className="[overflow-wrap:anywhere] text-[15px] font-semibold">
              {status.deviceDescriptionUrl}
            </p>
            <p className="[overflow-wrap:anywhere] text-[13px] text-[var(--st-text-2)]">
              {`Kennung ${status.udn}`}
            </p>
          </div>
          <CopyButton
            text={status.deviceDescriptionUrl}
            ariaLabel="Adresse für Geräte kopieren"
          />
        </div>
      </Disclosure>
      {error ? <FormAlert message={error} /> : null}
      {status.codecSummaries.length > 0 ? (
        <div>
          <p className="mb-2 text-[14px] text-[var(--st-text-2)]">
            Am Gerät unter „Nach Dateityp“
          </p>
          <ul className="flex flex-wrap gap-x-7 gap-y-3">
            {status.codecSummaries.map((item) => (
              <li key={item.codec}>
                <span className="block text-[18px] font-bold">
                  {item.label}
                </span>
                <span className="block text-[14px] text-[var(--st-text-2)]">
                  {`${titles(item.trackCount)}, ${item.albumCount === 1 ? '1 Album' : `${String(item.albumCount)} Alben`}`}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function AllKeys() {
  const { busy, run } = useAdminAction();
  const [search, setSearch] = useState('');
  const [person, setPerson] = useState('');
  const [revoking, setRevoking] = useState<AdminApiKeyDto | null>(null);
  const keysQuery = useQuery({
    queryKey: ['admin', 'api-keys'],
    queryFn: () => sonoraApi.adminListAllApiKeys(),
  });
  const all = keysQuery.data?.apiKeys ?? [];
  const people = [...new Set(all.map((key) => key.username))].sort();
  const needle = search.trim().toLowerCase();
  const matching = all.filter(
    (key) =>
      (!person || key.username === person) &&
      (!needle ||
        `${key.label} ${key.username} ${key.keyPrefix}`
          .toLowerCase()
          .includes(needle)),
  );
  const active = matching.filter((key) => !key.revokedAt);
  const revoked = matching.filter((key) => key.revokedAt);

  if (keysQuery.isError) {
    return (
      <ErrorState
        title="Die Schlüssel sind gerade nicht erreichbar"
        onRetry={() => {
          void keysQuery.refetch();
        }}
      />
    );
  }
  if (keysQuery.isLoading) return <Skeleton variant="row" count={2} />;
  if (all.length === 0) {
    return (
      <p className="text-[15px] text-[var(--st-text-2)]">
        Noch niemand hat einen Schlüssel angelegt. Das geht unter „Konto &
        Zugänge“.
      </p>
    );
  }
  return (
    <div className="space-y-5">
      {all.length > 5 ? (
        <Input
          label="Schlüssel suchen"
          hideLabel
          type="search"
          placeholder="Gerät oder Person"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
          }}
        />
      ) : null}
      {people.length > 1 ? (
        <FilterChips
          label="Von wem"
          value={person}
          onChange={setPerson}
          options={[
            { id: '', label: 'Alle' },
            ...people.map((name) => ({ id: name, label: name })),
          ]}
        />
      ) : null}
      {active.length === 0 ? (
        <p className="text-[15px] text-[var(--st-text-2)]">
          Kein aktiver Schlüssel passt dazu.
        </p>
      ) : (
        <ul>
          <AnimatePresence initial={false}>
            {active.map((key, index) => (
              <motion.li
                key={key.id}
                layout
                initial={{ opacity: 0, x: -40 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 80, rotate: 4 }}
                transition={{ ...SPRING.soft, delay: staggerDelay(index) }}
                className="flex items-center gap-4 py-2.5"
              >
                <KeyShape
                  seed={key.keyPrefix}
                  className="w-14 shrink-0 text-[var(--st-accent)]"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[16px] font-semibold">
                    {key.label}
                  </p>
                  <p className="text-[14px] text-[var(--st-text-2)]">
                    {`${key.username}, ${key.lastUsedAt ? `benutzt ${describeWhen(key.lastUsedAt, Date.now())}` : 'noch nicht benutzt'}`}
                  </p>
                </div>
                <Button
                  variant="secondary"
                  ariaLabel={`Schlüssel ${key.label} von ${key.username} sperren`}
                  onClick={() => {
                    setRevoking(key);
                  }}
                >
                  Sperren
                </Button>
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
      )}
      {revoked.length > 0 ? (
        <Disclosure title={`Gesperrte Schlüssel (${String(revoked.length)})`}>
          <ul className="space-y-2 text-[15px]">
            {revoked.map((key) => (
              <li key={key.id}>
                {`${key.label} von ${key.username}`}
                <span className="text-[var(--st-text-2)]">
                  {`, gesperrt ${describeWhen(key.revokedAt ?? key.createdAt, Date.now())}`}
                </span>
              </li>
            ))}
          </ul>
        </Disclosure>
      ) : null}
      <ConfirmDialog
        open={revoking !== null}
        title="Schlüssel sperren?"
        description={
          revoking
            ? `„${revoking.label}“ von ${revoking.username} kommt danach sofort nicht mehr an die Musik.`
            : ''
        }
        confirmLabel="Sperren"
        busy={busy === 'revoke'}
        onCancel={() => {
          setRevoking(null);
        }}
        onConfirm={() => {
          if (!revoking) return;
          void run('revoke', () => sonoraApi.adminRevokeApiKey(revoking.id), [
            ['admin', 'api-keys'],
            ['account', 'api-keys'],
          ]).then((ok) => {
            if (ok) setRevoking(null);
          });
        }}
      />
    </div>
  );
}

const EVENTS: readonly { id: WebhookEventType; label: string }[] = [
  { id: 'scan.completed', label: 'Musik wurde eingelesen' },
  { id: 'track.play', label: 'Ein Titel startet' },
  { id: 'track.scrobble', label: 'Ein Titel wurde gehört' },
];

function HookRow({
  hook,
  onDelete,
}: {
  hook: WebhookPublic;
  onDelete: () => void;
}) {
  const { busy, run } = useAdminAction();
  return (
    <div className="rounded-3xl bg-[var(--st-raised)] p-5">
      <Switch
        checked={hook.isEnabled}
        disabled={busy !== null}
        label={hook.name}
        description={hook.events
          .map((id) => EVENTS.find((event) => event.id === id)?.label ?? id)
          .join(', ')}
        onChange={(isEnabled) => {
          void run(
            'toggle',
            () => sonoraApi.updateWebhook(hook.id, { isEnabled }),
            [['admin', 'webhooks']],
          );
        }}
      />
      <p className="mt-2 [overflow-wrap:anywhere] text-[14px] text-[var(--st-text-2)]">
        {`${hook.url}${hook.hasSecret ? ' (unterschrieben)' : ''}`}
      </p>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
        <p
          className={`min-w-0 flex-1 text-[14px] ${hook.lastError ? 'text-[var(--sn-danger)]' : 'text-[var(--st-text-2)]'}`}
        >
          {hook.lastError
            ? `Kam nicht an: ${hook.lastError}`
            : hook.lastDeliveredAt
              ? `Zuletzt angekommen ${describeWhen(hook.lastDeliveredAt, Date.now())}`
              : 'Noch nichts geschickt'}
        </p>
        <Button
          variant="ghost"
          ariaLabel={`Benachrichtigung ${hook.name} löschen`}
          onClick={onDelete}
        >
          Löschen
        </Button>
      </div>
    </div>
  );
}

function Hooks() {
  const { busy, run } = useAdminAction();
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [secret, setSecret] = useState('');
  const [events, setEvents] = useState<readonly WebhookEventType[]>([
    'scan.completed',
  ]);
  const [isAdding, setIsAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<WebhookPublic | null>(null);
  const hooksQuery = useQuery({
    queryKey: ['admin', 'webhooks'],
    queryFn: () => sonoraApi.listWebhooks(),
  });
  const hooks = hooksQuery.data?.webhooks ?? [];

  async function create(event: FormEvent) {
    event.preventDefault();
    if (!name.trim() || !url.trim()) {
      setError('Name und Adresse fehlen noch.');
      return;
    }
    if (events.length === 0) {
      setError('Wähle mindestens ein Ereignis.');
      return;
    }
    setError(null);
    const ok = await run(
      'create',
      () =>
        sonoraApi.createWebhook({
          name: name.trim(),
          url: url.trim(),
          events: [...events],
          isEnabled: true,
          ...(secret.trim() ? { secret: secret.trim() } : {}),
        }),
      [['admin', 'webhooks']],
      setError,
    );
    if (ok) {
      setName('');
      setUrl('');
      setSecret('');
      setEvents(['scan.completed']);
      setIsAdding(false);
    }
  }

  return (
    <div className="space-y-4">
      {hooksQuery.isError ? (
        <ErrorState
          title="Die Benachrichtigungen sind gerade nicht erreichbar"
          onRetry={() => {
            void hooksQuery.refetch();
          }}
        />
      ) : (
        <AnimatePresence initial={false}>
          {hooks.map((hook) => (
            <motion.div
              key={hook.id}
              layout
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, x: 80 }}
              transition={SPRING.soft}
            >
              <HookRow
                hook={hook}
                onDelete={() => {
                  setDeleting(hook);
                }}
              />
            </motion.div>
          ))}
        </AnimatePresence>
      )}
      <Disclosure
        title="Neue Benachrichtigung"
        open={isAdding}
        onOpenChange={setIsAdding}
      >
        <form
          noValidate
          className="space-y-4"
          onSubmit={(event) => {
            void create(event);
          }}
        >
          <Input
            label="Name"
            placeholder="Home Assistant"
            value={name}
            onChange={(event) => {
              setName(event.target.value);
            }}
          />
          <Input
            label="Adresse"
            type="url"
            placeholder="https://hooks.beispiel.de/sonora"
            value={url}
            onChange={(event) => {
              setUrl(event.target.value);
            }}
          />
          {EVENTS.map((item) => (
            <Switch
              key={item.id}
              checked={events.includes(item.id)}
              label={item.label}
              onChange={(next) => {
                setEvents((previous) =>
                  next
                    ? [...previous, item.id]
                    : previous.filter((id) => id !== item.id),
                );
              }}
            />
          ))}
          <Input
            label="Geheimnis zum Unterschreiben (freiwillig)"
            type="password"
            autoComplete="off"
            hint="Damit prüft der Empfänger die Kopfzeile X-Sonora-Signature. Mindestens 8 Zeichen."
            value={secret}
            onChange={(event) => {
              setSecret(event.target.value);
            }}
          />
          {error ? <FormAlert message={error} /> : null}
          <Button type="submit" variant="secondary" disabled={busy !== null}>
            Anlegen
          </Button>
        </form>
      </Disclosure>
      <ConfirmDialog
        open={deleting !== null}
        title={`„${deleting?.name ?? ''}“ löschen?`}
        description="Es werden keine Nachrichten mehr an diese Adresse geschickt."
        confirmLabel="Löschen"
        busy={busy === 'delete'}
        onCancel={() => {
          setDeleting(null);
        }}
        onConfirm={() => {
          if (!deleting) return;
          void run('delete', () => sonoraApi.deleteWebhook(deleting.id), [
            ['admin', 'webhooks'],
          ]).then((ok) => {
            if (ok) setDeleting(null);
          });
        }}
      />
    </div>
  );
}

/** Geräte & Apps: Heimnetz, Schlüssel aller Personen, Benachrichtigungen. */
export function DevicesPanel() {
  const dlnaQuery = useQuery({
    queryKey: ['admin', 'dlna'],
    queryFn: () => sonoraApi.adminGetDlnaStatus(),
  });
  return (
    <div className="space-y-14">
      <AdminBlock
        id="admin-dlna"
        title="Fernseher und Receiver"
        hint="Geräte im Heimnetz können deine Musik direkt von Sonora abspielen."
      >
        {dlnaQuery.data ? (
          <HomeNetwork status={dlnaQuery.data} />
        ) : dlnaQuery.isError ? (
          <ErrorState
            title="Die Freigabe ist gerade nicht erreichbar"
            onRetry={() => {
              void dlnaQuery.refetch();
            }}
          />
        ) : (
          <Skeleton variant="row" count={2} />
        )}
      </AdminBlock>
      {isStandalone() ? null : (
        <AdminBlock
          id="admin-keys"
          title="Alle Schlüssel"
          hint="Mit welchen Apps und Geräten die Personen auf diesem Server hören."
        >
          <AllKeys />
        </AdminBlock>
      )}
      <AdminBlock
        id="admin-hooks"
        title="Andere Dienste benachrichtigen"
        hint="Sonora ruft eine Adresse auf, sobald etwas passiert, etwa für deine Hausautomation (Webhooks)."
      >
        <Hooks />
      </AdminBlock>
    </div>
  );
}
