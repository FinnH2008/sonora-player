import type { ScrobbleStatusResponse } from '@sonora/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { motion } from 'motion/react';
import { type FormEvent, useState } from 'react';
import { sonoraApi } from '../../client.js';
import { EyeIcon, EyeOffIcon } from '../../components/StudioIcons.js';
import {
  Button,
  ConfirmDialog,
  ErrorState,
  IconButton,
  Input,
  Skeleton,
  Switch,
  useToast,
} from '../../design-system/components.js';
import { SPRING } from '../../studio/motion.js';
import { translateScrobbleStatus } from '../../utils/i18n.js';

const STATUS_KEY = ['scrobbling', 'status'];
const DEFAULT_BASE_URL = 'https://api.listenbrainz.org';

/** Bühne: Titel wandern als Punkte von Sonora zu ListenBrainz. */
function LinkStage({ status }: { status: ScrobbleStatusResponse }) {
  const isActive =
    status.settings.listenbrainzEnabled && status.settings.hasToken;
  const { sent, pending, failed } = status.counts;
  return (
    <section
      aria-label="Verbindung zu ListenBrainz"
      className="relative overflow-hidden rounded-[28px] bg-[#0f1a2b] p-6 text-[#f4f4f2]"
    >
      <motion.div
        aria-hidden="true"
        initial={false}
        animate={{ opacity: isActive ? 1 : 0.25 }}
        transition={{ duration: 0.8 }}
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(50% 90% at 0% 50%, rgba(255,106,61,0.5), transparent), radial-gradient(50% 90% at 100% 50%, rgba(90,140,255,0.55), transparent)',
        }}
      />
      <div className="relative flex items-center gap-3">
        <span className="text-[16px] font-semibold">Sonora</span>
        <svg
          aria-hidden="true"
          viewBox="0 0 200 40"
          preserveAspectRatio="none"
          className="h-10 min-w-0 flex-1"
          fill="none"
        >
          <motion.path
            d="M4 20 C60 -6 140 46 196 20"
            stroke="#ffffff"
            strokeWidth="3"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
            className={isActive ? 'hs-link' : undefined}
            initial={false}
            animate={{ opacity: isActive ? 0.9 : 0.2 }}
            transition={SPRING.soft}
          />
        </svg>
        <span className="text-[16px] font-semibold">ListenBrainz</span>
      </div>
      <p className="st-display relative mt-5 text-[26px] font-bold leading-tight">
        {isActive ? `${String(sent)} Titel übertragen` : 'Noch nicht verbunden'}
      </p>
      <p className="relative mt-1 text-[14px] text-[#c4cbe0]">
        {isActive
          ? [
              pending > 0 ? `${String(pending)} warten noch` : 'Nichts wartet',
              failed > 0 ? `${String(failed)} fehlgeschlagen` : null,
            ]
              .filter(Boolean)
              .join(', ')
          : 'ListenBrainz ist ein freies Hörtagebuch. Verbunden trägt Sonora dort ein, was du hörst.'}
      </p>
    </section>
  );
}

function ScrobbleForm({ status }: { status: ScrobbleStatusResponse }) {
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const [enabled, setEnabled] = useState(status.settings.listenbrainzEnabled);
  const [token, setToken] = useState('');
  const [tokenVisible, setTokenVisible] = useState(false);
  const [baseUrl, setBaseUrl] = useState(
    status.settings.listenbrainzBaseUrl ?? DEFAULT_BASE_URL,
  );
  const [busy, setBusy] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  async function run(action: () => Promise<unknown>, done: string) {
    setBusy(true);
    try {
      await action();
      await queryClient.invalidateQueries({ queryKey: STATUS_KEY });
      pushToast(done, 'success');
      return true;
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Das hat nicht geklappt',
        'danger',
      );
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    const trimmedToken = token.trim();
    const trimmedUrl = baseUrl.trim();
    const saved = await run(
      () =>
        sonoraApi.updateScrobbleSettings({
          listenbrainzEnabled: enabled,
          ...(trimmedToken ? { listenbrainzToken: trimmedToken } : {}),
          ...(trimmedUrl ? { listenbrainzBaseUrl: trimmedUrl } : {}),
        }),
      'Gesichert',
    );
    if (saved) setToken('');
  }

  async function flush() {
    setBusy(true);
    try {
      const { sent, failed } = await sonoraApi.flushScrobbleQueue();
      await queryClient.invalidateQueries({ queryKey: STATUS_KEY });
      pushToast(
        failed > 0
          ? `${String(sent)} übertragen, ${String(failed)} fehlgeschlagen`
          : `${String(sent)} übertragen`,
        failed > 0 ? 'info' : 'success',
      );
    } catch (err) {
      pushToast(
        err instanceof Error ? err.message : 'Das hat nicht geklappt',
        'danger',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={(event) => {
        void save(event);
      }}
      className="max-w-[640px] space-y-5"
    >
      <Switch
        checked={enabled}
        onChange={setEnabled}
        label="Gehörtes an ListenBrainz senden"
        description="Der laufende Titel und alles, was du zu Ende hörst."
      />
      <Input
        label="Dein ListenBrainz-Token"
        hint={
          status.settings.hasToken
            ? 'Ein Token ist gespeichert. Lass das Feld leer, um es zu behalten.'
            : 'Du findest es in deinen ListenBrainz-Einstellungen.'
        }
        type={tokenVisible ? 'text' : 'password'}
        autoComplete="off"
        value={token}
        onChange={(event) => {
          setToken(event.target.value);
        }}
        rightSlot={
          <IconButton
            label={tokenVisible ? 'Token verbergen' : 'Token anzeigen'}
            onClick={() => {
              setTokenVisible((prev) => !prev);
            }}
          >
            {tokenVisible ? (
              <EyeOffIcon className="h-4 w-4" />
            ) : (
              <EyeIcon className="h-4 w-4" />
            )}
          </IconButton>
        }
      />
      <Input
        label="Server-Adresse"
        hint="Nur ändern, wenn du einen eigenen ListenBrainz-Server nutzt."
        value={baseUrl}
        onChange={(event) => {
          setBaseUrl(event.target.value);
        }}
      />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" disabled={busy}>
          Sichern
        </Button>
        {status.counts.pending + status.counts.failed > 0 ? (
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => {
              void flush();
            }}
          >
            Jetzt übertragen
          </Button>
        ) : null}
        {status.settings.hasToken ? (
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => {
              setConfirmOpen(true);
            }}
          >
            Verbindung trennen
          </Button>
        ) : null}
      </div>
      <ConfirmDialog
        open={confirmOpen}
        title="Verbindung zu ListenBrainz trennen?"
        description="Das Token wird aus deinem Konto gelöscht. Was schon bei ListenBrainz steht, bleibt dort."
        confirmLabel="Trennen"
        cancelLabel="Abbrechen"
        variant="danger"
        busy={busy}
        onCancel={() => {
          setConfirmOpen(false);
        }}
        onConfirm={() => {
          void run(
            () =>
              sonoraApi.updateScrobbleSettings({
                listenbrainzEnabled: false,
                listenbrainzToken: null,
              }),
            'Verbindung getrennt',
          ).then((done) => {
            if (!done) return;
            setEnabled(false);
            setToken('');
            setConfirmOpen(false);
          });
        }}
      />
    </form>
  );
}

export function ScrobblePage() {
  const statusQuery = useQuery({
    queryKey: STATUS_KEY,
    queryFn: () => sonoraApi.getScrobbleStatus(),
  });
  const status = statusQuery.data;
  if (statusQuery.isLoading) {
    return <Skeleton className="h-[180px] w-full rounded-[28px]" />;
  }
  if (!status) {
    return (
      <ErrorState
        title="Die Verbindung zu ListenBrainz lässt sich gerade nicht prüfen"
        onRetry={() => {
          void statusQuery.refetch();
        }}
      />
    );
  }
  return (
    <div className="space-y-10">
      <LinkStage status={status} />
      <ScrobbleForm status={status} />
      {status.recentQueue.length > 0 ? (
        <section>
          <h2 className="st-display mb-2 text-[22px] font-bold">
            Zuletzt gesendet
          </h2>
          <ul className="divide-y divide-[var(--st-hairline)]">
            {status.recentQueue.map((entry) => (
              <li
                key={entry.id}
                className="flex items-center justify-between gap-4 py-3"
              >
                <div className="min-w-0">
                  <p className="truncate text-[15px] font-medium">
                    {entry.trackTitle || 'Unbekannter Titel'}
                  </p>
                  <p className="text-[13px] text-[var(--st-text-2)]">
                    {[
                      entry.artistName,
                      new Date(entry.listenedAtSec * 1000).toLocaleString(
                        'de-DE',
                        { dateStyle: 'medium', timeStyle: 'short' },
                      ),
                      entry.lastError ? `Fehler: ${entry.lastError}` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
                <span className="shrink-0 text-[13px] text-[var(--st-text-2)]">
                  {translateScrobbleStatus(entry.status)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
