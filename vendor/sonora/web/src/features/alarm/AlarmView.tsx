import './alarm.css';
import {
  type Alarm,
  ALARM_SNOOZE_MINUTES,
  nextAlarmTime,
  type Playlist,
  type SmartPlaylist,
} from '@sonora/core';
import { useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useState } from 'react';
import { sonoraApi } from '../../client.js';
import {
  Button,
  ConfirmDialog,
  Disclosure,
  ErrorState,
  Skeleton,
  Slider,
  Switch,
} from '../../design-system/components.js';
import { type ChoiceOption, Select } from '../../design-system/Sheet.js';
import { SPRING, staggerDelay } from '../../studio/motion.js';
import { triggerHapticFeedback } from '../../utils/gestures.js';
import { AddressForm, ScanNote } from '../remote/SpeakerParts.js';
import { useUpnpCast } from '../remote/UpnpCastContext.js';
import { AlarmSky } from './AlarmSky.js';
import {
  type AlarmDraft,
  clockText,
  countdownText,
  describeDays,
  draftOf,
  outcomeNote,
  parseClock,
  sameDraft,
  skyAt,
  WEEKDAYS,
} from './alarm-model.js';
import { SunriseCurve } from './SunriseCurve.js';
import { useAlarms } from './useAlarms.js';
import { isStandalone } from '../../utils/app-features.js';

const NEW = 'new';

function freshDraft(): AlarmDraft {
  return {
    minuteOfDay: 7 * 60,
    weekdays: [1, 2, 3, 4, 5],
    timeZone:
      Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Berlin',
    source: 'favorites',
    sourceId: null,
    rendererId: '',
    volume: 30,
    fadeMinutes: 10,
  };
}

function useNow(everyMs: number): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, everyMs);
    return () => {
      window.clearInterval(timer);
    };
  }, [everyMs]);
  return now;
}

/** Musik-Wecker: Der Himmel ist die Uhr, der Lautsprecher weckt ohne Handy. */
export function AlarmView({
  isAdmin,
  playlists,
}: {
  isAdmin: boolean;
  playlists: readonly Playlist[];
}) {
  const { alarms, query, act, isBusy } = useAlarms();
  const smartQuery = useQuery({
    queryKey: ['smart-playlists'],
    queryFn: () => sonoraApi.listSmartPlaylists(),
  });
  const [selectedId, setSelectedId] = useState<string | null>(null);

  if (query.isError) {
    return (
      <ErrorState
        title="Der Wecker ist gerade nicht erreichbar"
        onRetry={() => {
          void query.refetch();
        }}
      />
    );
  }
  if (query.isPending) {
    return <Skeleton className="h-[62vh] w-full rounded-[28px]" />;
  }

  const ringing = alarms.find((alarm) => alarm.ring);
  const selected =
    selectedId === NEW
      ? null
      : (alarms.find((alarm) => alarm.id === selectedId) ??
        ringing ??
        alarms.find((alarm) => alarm.isEnabled) ??
        alarms[0] ??
        null);

  return (
    <div className="flex flex-col gap-6">
      <h1 className="sr-only">Wecker</h1>
      {alarms.length > 0 ? (
        <AlarmShelf
          alarms={alarms}
          selectedId={selected?.id ?? NEW}
          onSelect={setSelectedId}
          onToggle={(id, isEnabled) => {
            void act({ kind: 'toggle', id, isEnabled }).catch(() => undefined);
          }}
        />
      ) : null}
      <AlarmEditor
        key={selected?.id ?? NEW}
        alarm={selected}
        savedIds={alarms.map(({ id }) => id)}
        isAdmin={isAdmin}
        isBusy={isBusy}
        playlists={playlists}
        smartPlaylists={smartQuery.data?.smartPlaylists ?? []}
        act={act}
        onSaved={setSelectedId}
      />
    </div>
  );
}

/** Jeder Wecker ist ein Fenster mit dem Himmel seiner Uhrzeit. */
function AlarmShelf({
  alarms,
  selectedId,
  onSelect,
  onToggle,
}: {
  alarms: readonly Alarm[];
  selectedId: string;
  onSelect: (id: string) => void;
  onToggle: (id: string, isEnabled: boolean) => void;
}) {
  return (
    <ul className="alarm-shelf">
      {alarms.map((alarm, index) => {
        const sky = skyAt(alarm.minuteOfDay);
        return (
          <motion.li
            key={alarm.id}
            layout
            initial={{ opacity: 0, y: 24, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ ...SPRING.bouncy, delay: staggerDelay(index, 0.07) }}
            className="alarm-card"
            data-off={alarm.isEnabled ? undefined : ''}
            data-selected={alarm.id === selectedId ? '' : undefined}
          >
            <span
              aria-hidden="true"
              className="alarm-card__sky"
              style={{
                background: `linear-gradient(180deg, ${sky.top}, ${sky.middle} 60%, ${sky.horizon})`,
              }}
            />
            <button
              type="button"
              aria-pressed={alarm.id === selectedId}
              onClick={() => {
                onSelect(alarm.id);
              }}
              className="alarm-card__open"
            >
              <span className="st-display st-tabular block text-[26px] font-bold leading-none">
                {clockText(alarm.minuteOfDay)}
              </span>
              <span className="mt-1.5 block truncate text-[14px]">
                {describeDays(alarm.weekdays)}
              </span>
            </button>
            <Switch
              checked={alarm.isEnabled}
              ariaLabel={`Wecker um ${clockText(alarm.minuteOfDay)} Uhr`}
              onChange={(isEnabled) => {
                triggerHapticFeedback(8);
                onToggle(alarm.id, isEnabled);
              }}
              className="absolute right-3 top-3"
            />
          </motion.li>
        );
      })}
      <li>
        <motion.button
          type="button"
          onClick={() => {
            onSelect(NEW);
          }}
          whileTap={{ scale: 0.94 }}
          transition={SPRING.bouncy}
          className="alarm-card alarm-card--new"
          data-selected={selectedId === NEW ? '' : undefined}
        >
          Neuer Wecker
        </motion.button>
      </li>
    </ul>
  );
}

function AlarmEditor({
  alarm,
  savedIds,
  isAdmin,
  isBusy,
  playlists,
  smartPlaylists,
  act,
  onSaved,
}: {
  alarm: Alarm | null;
  savedIds: readonly string[];
  isAdmin: boolean;
  isBusy: boolean;
  playlists: readonly Playlist[];
  smartPlaylists: readonly SmartPlaylist[];
  act: ReturnType<typeof useAlarms>['act'];
  onSaved: (id: string | null) => void;
}) {
  const [draft, setDraft] = useState<AlarmDraft>(() =>
    alarm ? draftOf(alarm) : freshDraft(),
  );
  const [isRemoving, setIsRemoving] = useState(false);
  const now = useNow(15_000);
  const { renderers, speaker, watch, isScanning, discoverRenderers } =
    useUpnpCast();
  useEffect(() => watch(), [watch]);

  const speakers = renderers.filter((device) => device.supportsVolume);
  const rendererId =
    draft.rendererId ||
    (speakers.find((device) => device.id === speaker?.id) ?? speakers[0])?.id ||
    '';
  const speakerOptions: ChoiceOption<string>[] = speakers.map((device) => ({
    value: device.id,
    label: device.friendlyName,
  }));
  if (alarm && !speakers.some((device) => device.id === alarm.rendererId)) {
    speakerOptions.push({
      value: alarm.rendererId,
      label: `${alarm.rendererName} (gerade nicht erreichbar)`,
    });
  }
  const musicOptions: ChoiceOption<string>[] = [
    { value: 'favorites', label: 'Lieblingslieder' },
    ...playlists.map(({ id, name }) => ({
      value: `playlist:${id}`,
      label: name,
    })),
    ...smartPlaylists.map(({ id, name }) => ({
      value: `smart:${id}`,
      label: name,
    })),
  ];
  const music = draft.sourceId
    ? `${draft.source}:${draft.sourceId}`
    : 'favorites';

  const ring = alarm?.ring ?? null;
  const isDirty = !alarm || !sameDraft(draft, draftOf(alarm));
  const change = (next: Partial<AlarmDraft>) => {
    setDraft((prev) => ({ ...prev, ...next }));
  };

  const save = async () => {
    triggerHapticFeedback(14);
    const known = alarm?.id ?? null;
    try {
      const { alarms } = await act({
        kind: 'save',
        id: known,
        alarm: { ...draft, rendererId, isEnabled: true },
      });
      // Neu ist, was vorher nicht in der Liste stand.
      onSaved(
        known ??
          alarms.find((entry) => !savedIds.includes(entry.id))?.id ??
          null,
      );
    } catch {
      // Die Meldung zeigt schon useAlarms.
    }
  };
  const control = (kind: 'test' | 'snooze' | 'stop') => {
    if (!alarm) return;
    triggerHapticFeedback(14);
    void act({ kind, id: alarm.id }).catch(() => undefined);
  };

  const note = alarm
    ? outcomeNote(alarm.lastOutcome, alarm.rendererName)
    : null;
  const isAwake = ring !== null && ring.phase !== 'snoozed';
  const caption = ring
    ? ring.phase === 'snoozed'
      ? `Schlummert bis ${new Date(ring.resumesAt ?? now).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} Uhr`
      : ring.phase === 'starting'
        ? `${alarm?.rendererName ?? ''} wird geweckt`
        : `${alarm?.rendererName ?? ''} spielt, Lautstärke ${String(ring.volume)}`
    : !isDirty && alarm && !alarm.isEnabled
      ? 'Ausgeschaltet'
      : countdownText(nextAlarmTime(draft, now) - now);

  return (
    <>
      <AlarmSky
        minute={draft.minuteOfDay}
        onChange={(minuteOfDay) => {
          change({ minuteOfDay });
        }}
        dawn={isAwake && alarm ? ring.volume / alarm.volume : null}
        isLit={alarm?.isEnabled === true || ring !== null}
      >
        {isAwake ? (
          <motion.p
            initial={{ opacity: 0, scale: 0.7 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={SPRING.bouncy}
            className="alarm-time st-display"
          >
            Guten Morgen
          </motion.p>
        ) : (
          <label className="alarm-time alarm-time--input st-display st-tabular">
            {clockText(draft.minuteOfDay)}
            <input
              type="time"
              required
              aria-label="Weckzeit eingeben"
              value={clockText(draft.minuteOfDay)}
              onChange={(event) => {
                const minuteOfDay = parseClock(event.target.value);
                if (minuteOfDay !== null) change({ minuteOfDay });
              }}
              onClick={(event) => {
                try {
                  event.currentTarget.showPicker();
                } catch {
                  // Ohne Auswahlrad bleibt die Eingabe per Tastatur.
                }
              }}
            />
          </label>
        )}
        <p className="alarm-caption" aria-live="polite">
          {caption}
        </p>
        {ring ? (
          <div className="alarm-ring-actions">
            {isAwake ? (
              <button
                type="button"
                onClick={() => {
                  control('snooze');
                }}
                className="alarm-pill"
              >
                Noch {ALARM_SNOOZE_MINUTES} Minuten
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => {
                control('stop');
              }}
              className="alarm-pill alarm-pill--main"
            >
              Ich bin wach
            </button>
          </div>
        ) : null}
      </AlarmSky>

      <div className="mx-auto max-w-[720px] space-y-8">
        {note ? (
          <p role="status" className="alarm-note-text">
            {note}
          </p>
        ) : null}

        <div>
          <div role="group" aria-label="Wochentage" className="alarm-days">
            {WEEKDAYS.map(({ day, short, name }) => {
              const isOn = draft.weekdays.includes(day);
              return (
                <motion.button
                  key={day}
                  type="button"
                  aria-label={name}
                  aria-pressed={isOn}
                  whileTap={{ scale: 0.82 }}
                  transition={SPRING.bouncy}
                  onClick={() => {
                    triggerHapticFeedback(6);
                    change({
                      weekdays: isOn
                        ? draft.weekdays.filter((other) => other !== day)
                        : [...draft.weekdays, day].sort((a, b) => a - b),
                    });
                  }}
                  className="alarm-day"
                >
                  <AnimatePresence initial={false}>
                    {isOn ? (
                      <motion.span
                        aria-hidden="true"
                        initial={{ y: '110%' }}
                        animate={{ y: '0%' }}
                        exit={{ y: '110%' }}
                        transition={SPRING.bouncy}
                        className="alarm-day__sun"
                      />
                    ) : null}
                  </AnimatePresence>
                  <span className="relative">{short}</span>
                </motion.button>
              );
            })}
          </div>
          <p className="mt-3 text-center text-[15px] text-[var(--st-text-2)]">
            {draft.weekdays.length === 0
              ? 'Klingelt einmal und schaltet sich dann aus'
              : describeDays(draft.weekdays)}
          </p>
          {isStandalone() ? (
            <p className="mt-1 text-center text-[13px] text-[var(--st-text-2)]">
              Dafür muss der Rechner an sein und Sonora laufen.
            </p>
          ) : null}
        </div>

        <div className="grid gap-5 sm:grid-cols-2">
          <Select
            label="Musik, jeden Morgen neu gemischt"
            value={music}
            options={musicOptions}
            onChange={(next) => {
              const [source, sourceId] = next.split(':');
              change(
                source === 'playlist' || source === 'smart'
                  ? { source, sourceId: sourceId ?? null }
                  : { source: 'favorites', sourceId: null },
              );
            }}
          />
          {speakerOptions.length > 0 ? (
            <Select
              label="Lautsprecher"
              value={rendererId}
              options={speakerOptions}
              onChange={(next) => {
                change({ rendererId: next });
              }}
            />
          ) : (
            <div className="space-y-2">
              <p className="text-[13px] text-[var(--st-text-2)]">
                Lautsprecher
              </p>
              <Button
                variant="secondary"
                disabled={isScanning}
                onClick={() => {
                  void discoverRenderers();
                }}
              >
                {isScanning ? 'Sucht im Heimnetz' : 'Im Heimnetz suchen'}
              </Button>
              <ScanNote className="text-[var(--st-text-2)]" />
            </div>
          )}
        </div>
        {speakerOptions.length === 0 && isAdmin ? (
          <Disclosure title="Lautsprecher per Adresse hinzufügen">
            <AddressForm />
          </Disclosure>
        ) : null}

        <section aria-labelledby="alarm-rise" className="space-y-4">
          <h2 id="alarm-rise" className="st-display text-[22px] font-bold">
            So wird es lauter
          </h2>
          <SunriseCurve volume={draft.volume} fadeMinutes={draft.fadeMinutes} />
          <Slider
            label="Lautstärke am Ende"
            value={draft.volume}
            min={5}
            max={100}
            onChange={(volume) => {
              change({ volume });
            }}
            leadingLabel="Bis"
            trailingLabel={String(draft.volume)}
          />
          <Slider
            label="Dauer bis zur vollen Lautstärke"
            value={draft.fadeMinutes}
            min={0}
            max={30}
            onChange={(fadeMinutes) => {
              change({ fadeMinutes });
            }}
            leadingLabel="In"
            trailingLabel={`${String(draft.fadeMinutes)} Min.`}
            valueText={`${String(draft.fadeMinutes)} Minuten`}
          />
        </section>

        <div className="flex flex-wrap items-center gap-3 pb-4">
          {isDirty ? (
            <Button
              disabled={isBusy || rendererId === ''}
              onClick={() => {
                void save();
              }}
            >
              {alarm ? 'Änderungen sichern' : 'Wecker stellen'}
            </Button>
          ) : ring ? null : (
            <Button
              variant="secondary"
              disabled={isBusy}
              onClick={() => {
                control('test');
              }}
            >
              Jetzt ausprobieren
            </Button>
          )}
          {alarm ? (
            <Button
              variant="ghost"
              disabled={isBusy}
              onClick={() => {
                setIsRemoving(true);
              }}
            >
              Löschen
            </Button>
          ) : null}
          <p className="w-full text-[14px] text-[var(--st-text-2)]">
            Dein Handy darf aus sein. Sonora und der Lautsprecher müssen laufen
            und im selben Netz sein.
          </p>
        </div>
      </div>
      {alarm ? (
        <ConfirmDialog
          open={isRemoving}
          title={`Wecker um ${clockText(alarm.minuteOfDay)} Uhr löschen?`}
          description="Er klingelt dann nicht mehr."
          confirmLabel="Löschen"
          onConfirm={() => {
            setIsRemoving(false);
            void act({ kind: 'remove', id: alarm.id })
              .then(() => {
                onSaved(null);
              })
              .catch(() => undefined);
          }}
          onCancel={() => {
            setIsRemoving(false);
          }}
        />
      ) : null}
    </>
  );
}
