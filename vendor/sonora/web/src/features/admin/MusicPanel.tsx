import type { FsMountRoot, Library, ScanRun } from '@sonora/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { type FormEvent, useEffect, useState } from 'react';
import { type ScanProgressDto, sonoraApi } from '../../client.js';
import {
  MoreHorizontalIcon,
  PlusIcon,
  RefreshIcon,
  SparklesIcon,
  WaveIcon,
} from '../../components/StudioIcons.js';
import {
  Button,
  ConfirmDialog,
  Disclosure,
  ErrorState,
  IconButton,
  Input,
  Sheet,
  Skeleton,
  Switch,
  useToast,
} from '../../design-system/components.js';
import { FilterChips } from '../../studio/CatalogToolbar.js';
import { DiscIcon } from '../../studio/icons.js';
import { SPRING, staggerDelay } from '../../studio/motion.js';
import { isStandalone } from '../../utils/app-features.js';
import { extractAdminSettingsDefaults } from '../../utils/adminSettings.js';
import { translateScanStatus } from '../../utils/i18n.js';
import { describeWhen } from '../account/account-model.js';
import { FolderGuide } from '../setup/FolderGuide.js';
import { AdminBlock } from './AdminBlock.js';
import {
  describeMachine,
  type MachineKey,
  percentOf,
  rootName,
  scanCount,
  titles,
} from './admin-model.js';
import { FolderSheet } from './FolderSheet.js';
import { InspectorBlock } from './InspectorBlock.js';
import { RetagSheet } from './RetagSheet.js';
import { TapeKey, TapeMachine } from './TapeMachine.js';
import { useAdminAction } from './useAdminAction.js';

const INTERVALS = [
  { id: '0', label: 'Aus' },
  { id: '15', label: 'Alle 15 Minuten' },
  { id: '60', label: 'Stündlich' },
  { id: '360', label: 'Alle 6 Stunden' },
  { id: '1440', label: 'Täglich' },
];

function LibraryRow({
  library,
  progress,
  lastRun,
  onScan,
  onOpen,
}: {
  library: Library;
  progress: ScanProgressDto | undefined;
  lastRun: ScanRun | undefined;
  onScan: () => void;
  onOpen: () => void;
}) {
  const isReading =
    progress?.status === 'running' || progress?.status === 'queued';
  const { done, total } = progress
    ? scanCount(progress)
    : { done: 0, total: null };
  const percent = percentOf(done, total ?? 0);
  const problem =
    progress?.status === 'failed'
      ? (progress.errors[0]?.error ?? 'Das Einlesen ist fehlgeschlagen')
      : progress?.status === 'completed' && progress.totalFilesDiscovered === 0
        ? 'In diesem Ordner liegt keine Musik. Prüfe, ob er richtig eingebunden ist.'
        : null;
  return (
    <div className="rounded-3xl bg-[var(--st-raised)] p-5">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="break-words text-[19px] font-bold leading-tight">
            {library.name}
          </p>
          <p className="[overflow-wrap:anywhere] text-[14px] text-[var(--st-text-2)]">
            {library.rootPath}
          </p>
        </div>
        <IconButton label={`${library.name} bearbeiten`} onClick={onOpen}>
          <MoreHorizontalIcon className="h-6 w-6" />
        </IconButton>
      </div>
      <div className="mt-3 flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="min-w-0 flex-1 text-[15px] text-[var(--st-text-2)]">
          {!library.isEnabled
            ? 'Ausgeblendet. Niemand sieht diese Musik.'
            : isReading
              ? total === null
                ? 'Zählt die Dateien'
                : `${done.toLocaleString('de-DE')} von ${total.toLocaleString('de-DE')} Dateien`
              : lastRun
                ? `Eingelesen ${describeWhen(lastRun.finishedAt ?? lastRun.startedAt, Date.now())}`
                : 'Noch nicht eingelesen'}
        </p>
        <Button
          variant="secondary"
          disabled={!library.isEnabled || isReading}
          ariaLabel={`${library.name} jetzt einlesen`}
          onClick={onScan}
        >
          {isReading
            ? percent === null
              ? 'Liest'
              : `${String(percent)} %`
            : 'Einlesen'}
        </Button>
      </div>
      <AnimatePresence initial={false}>
        {isReading ? (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={SPRING.soft}
          >
            <div className="tape-strip mt-3" aria-hidden="true">
              <motion.div
                className="h-full origin-left bg-[var(--st-accent)]"
                initial={false}
                animate={{ scaleX: (percent ?? 0) / 100 }}
                transition={SPRING.glide}
              />
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
      {problem ? (
        <p className="mt-2 text-[15px] text-[var(--sn-danger)]">{problem}</p>
      ) : null}
    </div>
  );
}

function LibrarySheet({
  library,
  onClose,
}: {
  library: Library;
  onClose: () => void;
}) {
  const { busy, run } = useAdminAction();
  const [name, setName] = useState(library.name);
  const [error, setError] = useState<string | undefined>();
  const [isAsking, setIsAsking] = useState(false);
  const refresh = [['admin'], ['catalog']];

  async function rename(event: FormEvent) {
    event.preventDefault();
    const next = name.trim();
    if (!next) {
      setError('Die Mediathek braucht einen Namen.');
      return;
    }
    const ok = await run(
      'rename',
      () => sonoraApi.adminUpdateLibrary(library.id, { name: next }),
      refresh,
      setError,
    );
    if (ok) onClose();
  }

  return (
    <Sheet open onClose={onClose} title={library.name}>
      <div className="space-y-6">
        <form
          noValidate
          className="flex flex-wrap items-end gap-3"
          onSubmit={(event) => {
            void rename(event);
          }}
        >
          <Input
            label="Name"
            value={name}
            error={error}
            wrapperClassName="min-w-[200px] flex-1"
            onChange={(event) => {
              setName(event.target.value);
              setError(undefined);
            }}
          />
          <Button
            type="submit"
            variant="secondary"
            disabled={busy !== null || name.trim() === library.name}
          >
            Umbenennen
          </Button>
        </form>
        <Switch
          checked={library.isEnabled}
          disabled={busy !== null}
          label="In Sonora anzeigen"
          description="Ausgeblendete Musik bleibt gespeichert, taucht aber nirgends auf."
          onChange={(next) => {
            void run(
              'toggle',
              () =>
                sonoraApi.adminUpdateLibrary(library.id, { isEnabled: next }),
              refresh,
            );
          }}
        />
        <div className="space-y-2">
          <Button
            variant="secondary"
            fullWidth
            disabled={busy !== null || !library.isEnabled}
            onClick={() => {
              void run(
                'rescan',
                () => sonoraApi.adminTriggerScan(library.id, false, true),
                refresh,
              ).then((ok) => {
                if (ok) onClose();
              });
            }}
          >
            Alles von vorn einlesen
          </Button>
          <p className="text-[14px] text-[var(--st-text-2)]">
            Liest auch unveränderte Dateien neu, zum Beispiel nachdem du Angaben
            oder Cover außerhalb von Sonora geändert hast.
          </p>
        </div>
        <Button
          variant="danger"
          fullWidth
          onClick={() => {
            setIsAsking(true);
          }}
        >
          Mediathek entfernen
        </Button>
      </div>
      <ConfirmDialog
        open={isAsking}
        title={`„${library.name}“ entfernen?`}
        description="Die Musik verschwindet aus Sonora. Deine Dateien auf der Festplatte bleiben unberührt."
        confirmLabel="Entfernen"
        busy={busy === 'delete'}
        onCancel={() => {
          setIsAsking(false);
        }}
        onConfirm={() => {
          void run(
            'delete',
            () => sonoraApi.adminDeleteLibrary(library.id),
            refresh,
          ).then((ok) => {
            setIsAsking(false);
            if (ok) onClose();
          });
        }}
      />
    </Sheet>
  );
}

function RootHint({
  root,
  isBusy,
  onConnect,
  onBrowse,
}: {
  root: FsMountRoot;
  isBusy: boolean;
  onConnect: () => void;
  onBrowse: () => void;
}) {
  const isUsable = root.exists && root.readable;
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-3xl border-2 border-dashed border-[var(--st-hairline-strong)] p-5">
      <div className="min-w-[180px] flex-1">
        <p className="break-words text-[17px] font-semibold">
          {rootName(root)}
        </p>
        <p className="[overflow-wrap:anywhere] text-[14px] text-[var(--st-text-2)]">
          {!root.exists
            ? `${root.path} gibt es auf dem Server nicht. Prüfe, ob der Ordner eingebunden ist.`
            : !root.readable
              ? `Sonora darf ${root.path} nicht lesen. Prüfe die Rechte (PUID und PGID).`
              : `${root.path}, ${titles(root.audioFileCount)}`}
        </p>
      </div>
      {isUsable ? (
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={onBrowse}>
            Ansehen
          </Button>
          <Button disabled={isBusy} onClick={onConnect}>
            {isBusy ? 'Wird verbunden' : 'Verbinden'}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/** Musik: Bandmaschine, Ordner, Zeitplan, Verlauf und Aufräumen. */
export function MusicPanel() {
  const queryClient = useQueryClient();
  const { busy, run } = useAdminAction();
  const { pushToast } = useToast();
  const [browseFrom, setBrowseFrom] = useState<string | null>(null);
  const [isLooking, setIsLooking] = useState(false);
  useEffect(() => {
    if (!isLooking) return;
    const timer = setTimeout(() => {
      setIsLooking(false);
    }, 2200);
    return () => {
      clearTimeout(timer);
    };
  }, [isLooking]);
  const [isBrowsing, setIsBrowsing] = useState(false);
  const [isRetagOpen, setIsRetagOpen] = useState(false);
  const [openLibraryId, setOpenLibraryId] = useState<string | null>(null);

  const librariesQuery = useQuery({
    queryKey: ['admin', 'libraries'],
    queryFn: () => sonoraApi.adminListLibraries(),
  });
  const rootsQuery = useQuery({
    queryKey: ['admin', 'fs-roots'],
    queryFn: () => sonoraApi.adminDiscoverFsRoots(),
    enabled: !isStandalone(),
  });
  const scansQuery = useQuery({
    queryKey: ['admin', 'scans'],
    queryFn: () => sonoraApi.adminListScans(),
    refetchInterval: (query) => {
      if (query.state.status === 'error') return false;
      const isReading = Object.values(
        query.state.data?.activeProgress ?? {},
      ).some((item) => item.status === 'running' || item.status === 'queued');
      return isReading ? 1500 : 5000;
    },
  });
  const enrichmentQuery = useQuery({
    queryKey: ['admin', 'enrichment'],
    queryFn: () => sonoraApi.getEnrichmentStatus(),
    refetchInterval: (query) => {
      if (query.state.status === 'error') return false;
      const data = query.state.data;
      return data && (data.running || data.progress || data.discoveredCount > 0)
        ? 1500
        : 8000;
    },
  });
  const analysisQuery = useQuery({
    queryKey: ['admin', 'analysis'],
    queryFn: () => sonoraApi.adminGetAnalysisStatus(),
    refetchInterval: (query) => {
      if (query.state.status === 'error') return false;
      return query.state.data?.status.running ? 1500 : 5000;
    },
  });
  const settingsQuery = useQuery({
    queryKey: ['admin', 'settings'],
    queryFn: () => sonoraApi.adminListSettings(),
  });

  const libraries = librariesQuery.data?.libraries ?? [];
  const progress = scansQuery.data?.activeProgress ?? {};
  const runs = scansQuery.data?.scanRuns ?? [];
  const sync = scansQuery.data?.syncStatus;
  const enrichment = enrichmentQuery.data;
  const analysis = analysisQuery.data?.status;
  const settings = settingsQuery.data
    ? extractAdminSettingsDefaults(settingsQuery.data.settings)
    : null;
  const freeRoots = (rootsQuery.data?.roots ?? []).filter(
    (root) =>
      !root.alreadyRegisteredLibraryId &&
      (root.source !== 'system_mount' || root.audioFileCount > 0),
  );
  const openLibrary = libraries.find((library) => library.id === openLibraryId);

  // Neue Titel und Cover sollen schon während der Arbeit überall auftauchen.
  const signature = [
    ...Object.values(progress).map(
      (item) =>
        `${item.libraryId}:${item.status}:${String(Math.floor(item.filesScanned / 50))}`,
    ),
    enrichment
      ? `${String(enrichment.running)}:${String(Math.floor(enrichment.enrichedCount / 25))}`
      : '',
  ].join('|');
  useEffect(() => {
    void queryClient.invalidateQueries({ queryKey: ['catalog'] });
  }, [queryClient, signature]);

  const state = librariesQuery.data
    ? describeMachine({
        libraries,
        progress,
        enrichment,
        analysis,
        isLooking,
        lastLook: runs[0]
          ? describeWhen(runs[0].finishedAt ?? runs[0].startedAt, Date.now())
          : null,
      })
    : {
        job: 'idle' as const,
        headline: librariesQuery.isError
          ? 'Gerade keine Verbindung'
          : 'Schaut nach',
        detail: librariesQuery.isError
          ? 'Tippe unten auf „Erneut versuchen“.'
          : ' ',
        progress: 0.5,
        percent: null,
        key: null,
      };
  const percentFor = (key: MachineKey) =>
    state.key === key ? state.percent : null;
  const scannable = libraries.filter(
    (library) =>
      library.isEnabled &&
      progress[library.id]?.status !== 'running' &&
      progress[library.id]?.status !== 'queued',
  );
  const scan = (ids: readonly string[]) => {
    setIsLooking(true);
    return run(
      'scan',
      () =>
        Promise.all(
          ids.map((id) => sonoraApi.adminTriggerScan(id, false, false)),
        ),
      [['admin', 'scans'], ['admin', 'analysis'], ['catalog']],
    );
  };
  const enrich = (localOnly: boolean) =>
    run(
      localOnly ? 'tags' : 'covers',
      async () => {
        const result = await sonoraApi.adminRunEnrichment({
          missingCoversOnly: !localOnly,
          localOnly,
        });
        if (localOnly) return;
        const searchesOnline = settings?.metadataLookup ?? true;
        if (result.requeuedCount === 0) {
          if (!searchesOnline || !result.requeuedArtistCount) {
            pushToast('Alle Titel haben schon ein Cover', 'success');
          }
        } else if (!searchesOnline) {
          pushToast(
            'Sucht nur in deinen Ordnern. Im Internet sucht Sonora erst, wenn du es unter „Einstellungen“ erlaubst.',
            'info',
          );
        }
      },
      [['admin', 'enrichment'], ['catalog']],
    );
  const saveSync = (key: string, value: unknown) =>
    run(key, () => sonoraApi.adminSetSetting(key, value), [
      ['admin', 'settings'],
      ['admin', 'scans'],
    ]);
  const browse = (rootId: string | null) => {
    setBrowseFrom(rootId);
    setIsBrowsing(true);
  };

  const interval = String(settings?.scanScheduleIntervalMinutes ?? 0);
  const intervals = INTERVALS.some((item) => item.id === interval)
    ? INTERVALS
    : [...INTERVALS, { id: interval, label: `Alle ${interval} Minuten` }];

  return (
    <div className="space-y-14">
      <TapeMachine
        state={state}
        trackCount={enrichment?.totalActiveTracks ?? 0}
      >
        <div className="tape-keys">
          <TapeKey
            label={state.job === 'scan' ? 'Liest ein' : 'Neue Musik suchen'}
            icon={<RefreshIcon className="h-5 w-5" />}
            isDown={state.key === 'scan' || busy === 'scan'}
            percent={percentFor('scan')}
            disabled={scannable.length === 0 || busy !== null}
            onClick={() => {
              void scan(scannable.map((library) => library.id));
            }}
          />
          <TapeKey
            label="Fehlende Cover holen"
            icon={<SparklesIcon className="h-5 w-5" />}
            isDown={state.key === 'covers' || busy === 'covers'}
            percent={percentFor('covers')}
            disabled={libraries.length === 0 || busy !== null}
            onClick={() => {
              void enrich(false);
            }}
          />
          <TapeKey
            label="Alles neu taggen"
            icon={<DiscIcon size={20} />}
            isDown={state.key === 'tags' || busy === 'tags'}
            percent={percentFor('tags')}
            disabled={libraries.length === 0 || busy !== null}
            onClick={() => {
              setIsRetagOpen(true);
            }}
          />
          <TapeKey
            label={analysis?.running ? 'Analyse anhalten' : 'Klang auswerten'}
            icon={<WaveIcon className="h-5 w-5" />}
            isDown={analysis?.running ?? false}
            percent={percentFor('analysis')}
            disabled={
              busy !== null ||
              !analysis?.enabled ||
              (!analysis.running && analysis.pendingTracks === 0)
            }
            onClick={() => {
              void run(
                'analysis',
                () =>
                  analysis?.running
                    ? sonoraApi.adminPauseAnalysis()
                    : sonoraApi.adminStartAnalysis({
                        waitForCompletion: false,
                      }),
                [['admin', 'analysis']],
              );
            }}
          />
        </div>
      </TapeMachine>
      <RetagSheet
        open={isRetagOpen}
        enrichment={enrichment}
        onClose={() => {
          setIsRetagOpen(false);
        }}
        onRetag={() => {
          setIsRetagOpen(false);
          void run(
            'tags',
            () => sonoraApi.adminRunEnrichment({ retag: true }),
            [['admin', 'enrichment'], ['catalog']],
          );
        }}
        onReadFiles={() => {
          setIsRetagOpen(false);
          void enrich(true);
        }}
      />

      <AdminBlock
        id="admin-libraries"
        title="Deine Musikordner"
        hint="Sonora liest nur. An deinen Dateien ändert sich nichts."
      >
        <div className="space-y-3">
          {librariesQuery.isError ? (
            <ErrorState
              title="Die Mediatheken sind gerade nicht erreichbar"
              onRetry={() => {
                void librariesQuery.refetch();
              }}
            />
          ) : librariesQuery.isLoading ? (
            <Skeleton variant="row" count={2} />
          ) : (
            <AnimatePresence initial={false}>
              {libraries.map((library, index) => (
                <motion.div
                  key={library.id}
                  layout
                  initial={{ opacity: 0, x: -50 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 90 }}
                  transition={{ ...SPRING.soft, delay: staggerDelay(index) }}
                >
                  <LibraryRow
                    library={library}
                    progress={progress[library.id]}
                    lastRun={runs.find((item) => item.libraryId === library.id)}
                    onScan={() => {
                      void scan([library.id]);
                    }}
                    onOpen={() => {
                      setOpenLibraryId(library.id);
                    }}
                  />
                </motion.div>
              ))}
            </AnimatePresence>
          )}
          {isStandalone() ? (
            <p className="text-[15px] text-[var(--st-text-2)]">
              Weitere Ordner wählst du oben links unter „Auf diesem Rechner“
              aus.
            </p>
          ) : (
            <>
              {' '}
              {freeRoots.map((root) => (
                <RootHint
                  key={root.id}
                  root={root}
                  isBusy={busy === root.id}
                  onBrowse={() => {
                    browse(root.id);
                  }}
                  onConnect={() => {
                    void run(
                      root.id,
                      () =>
                        sonoraApi.adminCreateLibrary({
                          name: rootName(root),
                          rootPath: root.path,
                          isEnabled: true,
                          autoScan: true,
                        }),
                      [['admin'], ['catalog']],
                    );
                  }}
                />
              ))}
              <div className="flex flex-wrap gap-2.5">
                <Button
                  variant="secondary"
                  onClick={() => {
                    browse(null);
                  }}
                >
                  <PlusIcon className="h-4 w-4" />
                  Anderen Ordner verbinden
                </Button>
                <Button
                  variant="ghost"
                  disabled={rootsQuery.isFetching}
                  onClick={() => {
                    void rootsQuery.refetch();
                  }}
                >
                  {rootsQuery.isFetching
                    ? 'Sucht Speicherorte'
                    : 'Nach neuen Speicherorten sehen'}
                </Button>
              </div>
              <Disclosure
                title="Musik liegt woanders?"
                summary="Speicherort als Umgebungsvariable eintragen"
              >
                <FolderGuide />
              </Disclosure>
            </>
          )}
        </div>
      </AdminBlock>

      <AdminBlock
        id="admin-sync"
        title="Von selbst einlesen"
        hint="Neue Alben tauchen auf, ohne dass du etwas tust."
      >
        <div className="space-y-6">
          <Switch
            checked={settings?.scanWatcherEnabled ?? false}
            disabled={!settings || busy !== null}
            label="Ordner beobachten"
            description={
              sync?.watcherEnabled
                ? `Beobachtet gerade ${sync.watchedDirectoryCount.toLocaleString('de-DE')} Ordner`
                : 'Neue Dateien werden sofort bemerkt'
            }
            onChange={(next) => {
              void saveSync('scan.watcher_enabled', next);
            }}
          />
          <FilterChips
            label="Zusätzlich nach Zeitplan nachsehen"
            value={interval}
            options={intervals}
            onChange={(next) => {
              void saveSync('scan.schedule_interval_minutes', Number(next));
            }}
          />
        </div>
      </AdminBlock>

      <InspectorBlock />

      <AdminBlock
        id="admin-runs"
        title="Verlauf"
        hint="Was beim Einlesen passiert ist."
      >
        {scansQuery.isError ? (
          <ErrorState
            title="Der Verlauf ist gerade nicht erreichbar"
            onRetry={() => {
              void scansQuery.refetch();
            }}
          />
        ) : runs.length === 0 ? (
          <p className="text-[15px] text-[var(--st-text-2)]">
            Hier steht, was dazukommt, sobald du etwas eingelesen hast.
          </p>
        ) : (
          <div className="space-y-2">
            {runs.slice(0, 12).map((item) => (
              <ScanRunRow
                key={item.id}
                scanRun={item}
                libraryName={
                  libraries.find((library) => library.id === item.libraryId)
                    ?.name ?? 'Entfernte Mediathek'
                }
              />
            ))}
          </div>
        )}
      </AdminBlock>

      <FolderSheet
        open={isBrowsing}
        roots={rootsQuery.data?.roots ?? []}
        startRootId={browseFrom}
        onClose={() => {
          setIsBrowsing(false);
        }}
      />
      {openLibrary ? (
        <LibrarySheet
          key={openLibrary.id}
          library={openLibrary}
          onClose={() => {
            setOpenLibraryId(null);
          }}
        />
      ) : null}
    </div>
  );
}

function ScanRunRow({
  scanRun,
  libraryName,
}: {
  scanRun: ScanRun;
  libraryName: string;
}) {
  const changes = [
    scanRun.tracksAdded > 0 ? `${String(scanRun.tracksAdded)} neu` : null,
    scanRun.tracksUpdated > 0
      ? `${String(scanRun.tracksUpdated)} geändert`
      : null,
    scanRun.tracksMoved > 0
      ? `${String(scanRun.tracksMoved)} verschoben`
      : null,
    scanRun.tracksSoftDeleted > 0
      ? `${String(scanRun.tracksSoftDeleted)} entfernt`
      : null,
    scanRun.errorCount > 0
      ? `${String(scanRun.errorCount)} nicht lesbar`
      : null,
  ].filter(Boolean);
  const outcome =
    scanRun.status === 'completed'
      ? changes.join(', ') || 'Nichts Neues'
      : translateScanStatus(scanRun.status);
  return (
    <Disclosure
      title={`${libraryName}: ${outcome}`}
      summary={`${describeWhen(scanRun.startedAt, Date.now())}, ${scanRun.filesScanned.toLocaleString('de-DE')} Dateien geprüft`}
    >
      {scanRun.errors.length === 0 ? (
        <p className="text-[15px] text-[var(--st-text-2)]">
          Alle Dateien ließen sich lesen.
        </p>
      ) : (
        <ul className="space-y-3">
          {scanRun.errors.map((item) => (
            <li key={item.filePath} className="text-[14px]">
              <p className="[overflow-wrap:anywhere] font-semibold">
                {item.filePath}
              </p>
              <p className="text-[var(--sn-danger)]">{item.error}</p>
            </li>
          ))}
        </ul>
      )}
    </Disclosure>
  );
}
