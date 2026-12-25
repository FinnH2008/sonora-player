import type { Library, ScanRun } from '@sonora/core';
import { AnimatePresence, motion } from 'motion/react';
import type { ScanProgressDto } from '../../client.js';
import { ChevronRightIcon } from '../../components/StudioIcons.js';
import {
  Button,
  Disclosure,
  FormAlert,
  Switch,
} from '../../design-system/components.js';
import { FilterChips } from '../../studio/CatalogToolbar.js';
import { CountUp } from '../../studio/CountUp.js';
import { SPRING } from '../../studio/motion.js';
import { percentOf, scanCount } from '../admin/admin-model.js';
import { StepFooter } from './SetupParts.js';

export interface ScanProgressStepProps {
  libraries: Library[];
  scanRuns: ScanRun[];
  activeProgress: Record<string, ScanProgressDto>;
  isScanning: boolean;
  scanError: string | null;
  watcherEnabled: boolean;
  scheduleIntervalMinutes: number;
  isSavingSync: boolean;
  onToggleWatcher: () => void;
  onChangeScheduleInterval: (minutes: number) => void;
  onStartScan: () => Promise<void>;
  onBack: () => void;
  onContinue: () => Promise<void>;
}

const SCHEDULE_OPTIONS: ReadonlyArray<{ id: string; label: string }> = [
  { id: '0', label: 'Aus' },
  { id: '15', label: 'Alle 15 Minuten' },
  { id: '60', label: 'Stündlich' },
  { id: '360', label: 'Alle 6 Stunden' },
];

export interface LibraryScanState {
  libraryId: string;
  name: string;
  running: boolean;
  failed: boolean;
  filesScanned: number;
  /** `null`, solange der Server noch zählt. */
  filesTotal: number | null;
  errorCount: number;
}

/** Je Ordner der laufende Abgleich, sonst der letzte abgeschlossene. */
export function summarizeLibraryScans(
  libraries: readonly Library[],
  scanRuns: readonly ScanRun[],
  activeProgress: Readonly<Record<string, ScanProgressDto>>,
): LibraryScanState[] {
  const live = Object.values(activeProgress);
  return libraries.map((library) => {
    const progress = live.find((entry) => entry.libraryId === library.id);
    const running =
      progress?.status === 'running' || progress?.status === 'queued';
    const run = scanRuns.find((entry) => entry.libraryId === library.id);
    const source = progress ?? run;
    const filesScanned = source?.filesScanned ?? 0;
    return {
      libraryId: library.id,
      name: library.name,
      running,
      failed: source?.status === 'failed',
      filesScanned,
      filesTotal: progress ? scanCount(progress).total : filesScanned,
      errorCount: progress?.errors.length ?? run?.errorCount ?? 0,
    };
  });
}

function describeScan(state: LibraryScanState): string {
  if (state.failed) return 'Abgebrochen. Lies den Ordner noch einmal ein.';
  if (state.running) {
    const percent = percentOf(state.filesScanned, state.filesTotal ?? 0);
    return state.filesTotal !== null
      ? `${percent === null ? '' : `${String(percent)} %, `}${state.filesScanned.toLocaleString('de-DE')} von ${state.filesTotal.toLocaleString('de-DE')} Dateien`
      : 'Suche Musik…';
  }
  if (state.filesScanned === 0) return 'Noch nicht eingelesen';
  const errors =
    state.errorCount > 0
      ? `, ${state.errorCount.toLocaleString('de-DE')} nicht lesbar`
      : '';
  return `Fertig${errors}`;
}

export function ScanProgressStep({
  libraries,
  scanRuns,
  activeProgress,
  isScanning,
  scanError,
  watcherEnabled,
  scheduleIntervalMinutes,
  isSavingSync,
  onToggleWatcher,
  onChangeScheduleInterval,
  onStartScan,
  onBack,
  onContinue,
}: ScanProgressStepProps) {
  const states = summarizeLibraryScans(libraries, scanRuns, activeProgress);
  const running = isScanning || states.some((state) => state.running);
  const started = running || states.some((state) => state.filesScanned > 0);
  const tracks = states.reduce(
    (sum, state) => sum + Math.max(0, state.filesScanned - state.errorCount),
    0,
  );
  const scheduleLabel =
    SCHEDULE_OPTIONS.find(
      (option) => option.id === String(scheduleIntervalMinutes),
    )?.label ?? 'Eigener Abstand';

  return (
    <div className="space-y-5">
      {libraries.length === 0 ? (
        <p className="rounded-[18px] bg-[var(--st-fill)] p-4 text-[15px] text-[var(--st-text-2)]">
          Es ist noch kein Ordner verbunden. Das geht auch später in der
          Verwaltung.
        </p>
      ) : (
        <>
          <div>
            <p className="st-display text-[68px] font-bold leading-none sm:text-[84px]">
              <CountUp
                value={tracks}
                format={(current) =>
                  Math.round(current).toLocaleString('de-DE')
                }
              />
              <span className="sr-only">{tracks.toLocaleString('de-DE')}</span>
            </p>
            <p className="mt-1 text-[16px] text-[var(--st-text-2)]">
              Titel gefunden
              {running ? ', es werden noch mehr' : ''}
            </p>
          </div>

          <ul className="space-y-2.5">
            {states.map((state) => {
              const share =
                state.filesTotal !== null && state.filesTotal > 0
                  ? state.filesScanned / state.filesTotal
                  : 0;
              return (
                <li
                  key={state.libraryId}
                  className="rounded-[18px] bg-[var(--st-fill)] p-4"
                >
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0 truncate text-[16px] font-semibold">
                      {state.name}
                    </span>
                    <span className="st-tabular shrink-0 text-[13px] text-[var(--st-text-2)]">
                      {describeScan(state)}
                    </span>
                  </div>
                  <AnimatePresence initial={false}>
                    {state.running ? (
                      <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={SPRING.soft}
                        className="overflow-hidden"
                      >
                        <span className="mt-3 block h-1 overflow-hidden rounded-full bg-[var(--st-fill)]">
                          <motion.span
                            className="block h-full origin-left rounded-full bg-[var(--st-accent)]"
                            initial={false}
                            animate={{ scaleX: share }}
                            transition={SPRING.glide}
                          />
                        </span>
                      </motion.div>
                    ) : null}
                  </AnimatePresence>
                </li>
              );
            })}
          </ul>

          <Button
            variant={started ? 'secondary' : 'primary'}
            disabled={running}
            onClick={() => {
              void onStartScan();
            }}
          >
            {running
              ? 'Liest ein…'
              : started
                ? 'Noch einmal einlesen'
                : 'Jetzt einlesen'}
          </Button>
        </>
      )}

      <Disclosure
        title="Neue Musik automatisch finden"
        summary={
          watcherEnabled
            ? `Ordner werden beobachtet, Abgleich: ${scheduleLabel}`
            : `Abgleich: ${scheduleLabel}`
        }
      >
        <div className="space-y-5">
          <Switch
            checked={watcherEnabled}
            onChange={onToggleWatcher}
            label="Ordner beobachten"
            description="Neue und geänderte Dateien erscheinen von selbst."
          />
          <FilterChips
            label="Zusätzlich nach Zeitplan abgleichen, zum Beispiel bei Netzlaufwerken"
            options={SCHEDULE_OPTIONS}
            value={String(scheduleIntervalMinutes)}
            onChange={(next) => {
              onChangeScheduleInterval(Number(next));
            }}
          />
        </div>
      </Disclosure>

      {scanError ? <FormAlert tone="danger" message={scanError} /> : null}

      <StepFooter onBack={onBack}>
        <Button
          disabled={isSavingSync}
          onClick={() => {
            void onContinue();
          }}
        >
          {isSavingSync ? 'Speichere…' : 'Weiter'}
          <ChevronRightIcon className="h-4 w-4 shrink-0" />
        </Button>
      </StepFooter>
      {running ? (
        <p className="text-[13px] text-[var(--st-text-2)]">
          Du kannst schon weitermachen. Das Einlesen läuft im Hintergrund.
        </p>
      ) : null}
    </div>
  );
}
