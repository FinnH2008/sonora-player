import type { Setting } from '@sonora/core';
import { useQuery } from '@tanstack/react-query';
import { motion } from 'motion/react';
import { type FormEvent, useState } from 'react';
import { sonoraApi } from '../../client.js';
import {
  Button,
  Disclosure,
  ErrorState,
  FormAlert,
  Input,
  Skeleton,
  Switch,
} from '../../design-system/components.js';
import { SPRING } from '../../studio/motion.js';
import {
  type AdminSettingsFormValues,
  extractAdminSettingsDefaults,
} from '../../utils/adminSettings.js';
import { isStandalone } from '../../utils/app-features.js';
import { SecureAddress } from '../connection/SecureAddress.js';
import { describeWhen } from '../account/account-model.js';
import { AdminBlock } from './AdminBlock.js';
import {
  parseSettingValue,
  QUALITY_CHOICES,
  qualityId,
} from './admin-model.js';
import { useAdminAction } from './useAdminAction.js';

const REFRESH = [['admin', 'settings']];

function QualityPicker({ values }: { values: AdminSettingsFormValues }) {
  const { busy, run } = useAdminAction();
  const saved = qualityId(values.transcodeFormat, values.transcodeBitrate);
  const [pending, setPending] = useState<string | null>(null);
  const current = pending ?? saved;
  const isKnown = QUALITY_CHOICES.some((choice) => choice.id === saved);
  return (
    <div>
      <div
        role="radiogroup"
        aria-labelledby="admin-quality"
        className="grid gap-1 sm:grid-cols-2"
      >
        {QUALITY_CHOICES.map((choice, index) => {
          const isChosen = choice.id === current;
          return (
            <button
              key={choice.id}
              type="button"
              role="radio"
              aria-checked={isChosen}
              disabled={busy !== null}
              onClick={() => {
                setPending(choice.id);
                void run(
                  'quality',
                  () =>
                    Promise.all([
                      sonoraApi.adminSetSetting(
                        'transcode.default_format',
                        choice.format,
                      ),
                      sonoraApi.adminSetSetting(
                        'transcode.default_bitrate_kbps',
                        choice.kbps,
                      ),
                    ]),
                  REFRESH,
                ).then(() => {
                  setPending(null);
                });
              }}
              className="st-focus relative flex min-h-[68px] cursor-pointer items-center gap-4 rounded-3xl px-4 py-3 text-left"
            >
              {isChosen ? (
                <motion.span
                  layoutId="quality-chosen"
                  aria-hidden="true"
                  transition={SPRING.snappy}
                  className="absolute inset-0 rounded-3xl bg-[var(--st-accent-soft)]"
                />
              ) : null}
              <span
                aria-hidden="true"
                className="relative flex h-8 w-9 items-center gap-[3px]"
              >
                {[0.4, 0.8, 1, 0.7, 0.5, 0.3].map((height, bar) => (
                  <motion.span
                    key={bar}
                    className="w-1 rounded-full"
                    initial={false}
                    animate={{
                      height: `${String(height * 100)}%`,
                      opacity: bar < 6 - index ? 1 : 0.2,
                      scaleY: isChosen ? 1 : 0.6,
                    }}
                    transition={SPRING.bouncy}
                    style={{
                      background: isChosen
                        ? 'var(--st-accent)'
                        : 'var(--st-text-3)',
                    }}
                  />
                ))}
              </span>
              <span className="relative">
                <span className="block text-[16px] font-semibold">
                  {choice.label}
                </span>
                <span className="block text-[14px] text-[var(--st-text-2)]">
                  {choice.hint}
                </span>
              </span>
            </button>
          );
        })}
      </div>
      {!isKnown && !pending ? (
        <p className="mt-3 text-[14px] text-[var(--st-text-2)]">
          {`Eingestellt ist gerade ${values.transcodeFormat.toUpperCase()} mit ${String(values.transcodeBitrate)} kbit/s.`}
        </p>
      ) : null}
    </div>
  );
}

function RawSettings({ settings }: { settings: readonly Setting[] }) {
  const { busy, run } = useAdminAction();
  const [key, setKey] = useState('');
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);

  async function save(event: FormEvent) {
    event.preventDefault();
    const name = key.trim();
    if (!name) {
      setError('Der Name der Einstellung fehlt.');
      return;
    }
    if (name === 'setup.locked') {
      setError('Diese Einstellung ist geschützt.');
      return;
    }
    setError(null);
    const ok = await run(
      'raw',
      () => sonoraApi.adminSetSetting(name, parseSettingValue(value)),
      REFRESH,
      setError,
    );
    if (ok) {
      setKey('');
      setValue('');
    }
  }

  return (
    <Disclosure
      title="Alle Einstellungen im Rohformat"
      summary={`${String(settings.length)} gespeichert`}
    >
      <div className="space-y-5">
        <p className="text-[15px] text-[var(--st-text-2)]">
          Änderungen hier wirken sofort und werden nicht geprüft.
        </p>
        <form
          noValidate
          className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_auto]"
          onSubmit={(event) => {
            void save(event);
          }}
        >
          <Input
            label="Name"
            placeholder="scan.schedule_interval_minutes"
            value={key}
            onChange={(event) => {
              setKey(event.target.value);
            }}
          />
          <Input
            label="Wert"
            placeholder="60"
            value={value}
            onChange={(event) => {
              setValue(event.target.value);
            }}
          />
          <Button type="submit" variant="secondary" disabled={busy !== null}>
            Sichern
          </Button>
        </form>
        {error ? <FormAlert message={error} /> : null}
        <ul>
          {settings.map((setting) => (
            <li
              key={setting.key}
              className="flex flex-wrap justify-between gap-x-4 gap-y-1 border-b border-[var(--st-hairline)] py-2.5 text-[14px]"
            >
              <span className="min-w-0">
                <span className="block [overflow-wrap:anywhere] font-semibold">
                  {setting.key}
                </span>
                <span className="block text-[var(--st-text-2)]">
                  {`Geändert ${describeWhen(setting.updatedAt, Date.now())}`}
                </span>
              </span>
              <code className="[overflow-wrap:anywhere]">
                {JSON.stringify(setting.value)}
              </code>
            </li>
          ))}
        </ul>
      </div>
    </Disclosure>
  );
}

/** Einstellungen des Servers. Jeder Schalter sichert sofort. */
export function SettingsPanel() {
  const { busy, run } = useAdminAction();
  const query = useQuery({
    queryKey: ['admin', 'settings'],
    queryFn: () => sonoraApi.adminListSettings(),
  });
  if (query.isError) {
    return (
      <ErrorState
        title="Die Einstellungen sind gerade nicht erreichbar"
        onRetry={() => {
          void query.refetch();
        }}
      />
    );
  }
  if (!query.data) return <Skeleton variant="row" count={4} />;
  const values = extractAdminSettingsDefaults(query.data.settings);
  const toggle = (key: string, next: boolean) => {
    void run(key, () => sonoraApi.adminSetSetting(key, next), [
      ...REFRESH,
      ['admin', 'enrichment'],
    ]);
  };
  return (
    <div className="space-y-14">
      <AdminBlock
        id="admin-quality"
        title="Übertragung"
        hint="So schickt der Server Musik, wenn ein Gerät nichts anderes verlangt."
      >
        <QualityPicker values={values} />
      </AdminBlock>
      <AdminBlock
        id="admin-covers"
        title="Cover und Angaben"
        hint="Woher Sonora Bilder und fehlende Angaben nimmt."
      >
        <div className="space-y-6">
          <Switch
            checked={values.preferEmbeddedArt}
            disabled={busy !== null}
            label="Cover aus der Datei bevorzugen"
            description="Sonst gewinnt das Bild im Albumordner"
            onChange={(next) => {
              toggle('metadata.prefer_embedded_art', next);
            }}
          />
          <Switch
            checked={values.metadataLookup}
            disabled={busy !== null}
            label="Fehlendes im Internet suchen"
            description="Fragt MusicBrainz, das Cover Art Archive und Wikimedia Commons"
            onChange={(next) => {
              toggle('metadata.lookup_enabled', next);
            }}
          />
        </div>
      </AdminBlock>
      {isStandalone() ? null : (
        <AdminBlock
          id="admin-secure"
          title="Sichere Verbindung"
          hint="Verschlüsselt im Heimnetz, mit einem Zertifikat, das dein Server selbst ausstellt."
        >
          <SecureAddress />
        </AdminBlock>
      )}
      <AdminBlock
        id="admin-raw"
        title="Für Fortgeschrittene"
        hint="Hier findest du auch Werte, für die es keinen Schalter gibt."
      >
        <RawSettings settings={query.data.settings} />
      </AdminBlock>
    </div>
  );
}
