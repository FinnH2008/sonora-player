import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { EnvConfig } from '@sonora/core';
import {
  createDatabase,
  createRepositories,
  refreshQueryStatistics,
  runMigrations,
  type SonoraRepositories,
  type SqliteDatabase,
} from '@sonora/db';
import {
  BackgroundAnalysisManager,
  BackgroundEnrichmentManager,
  BackgroundScanManager,
} from '@sonora/scanner';
import { triggerLibraryScanPipeline } from './api-v1/shared.js';
import { buildServer } from './app.js';
import {
  discoverAudioMountCandidatesAsync,
  LibrarySyncService,
} from './library-sync.js';
import { createWebhookDispatcher } from './webhooks.js';

export interface StartSonoraOptions {
  /** Built web app; defaults to the one next to this package. */
  staticDir?: string;
  /** SQL migrations, for hosts that bundle the server into one file. */
  migrationsDir?: string;
}

/** A running Sonora with everything a host process needs to steer it. */
export interface SonoraRuntime {
  app: FastifyInstance;
  db: SqliteDatabase;
  repos: SonoraRepositories;
  scanManager: BackgroundScanManager;
  enrichmentManager: BackgroundEnrichmentManager;
  librarySync: LibrarySyncService;
  /** Reads a library, then its covers, then its sound. */
  scanLibrary: (libraryId: string, forceRescan?: boolean) => Promise<void>;
  /** Stops everything and closes the database; false if something failed. */
  close: () => Promise<boolean>;
}

export async function startSonora(
  config: EnvConfig,
  options: StartSonoraOptions = {},
): Promise<SonoraRuntime> {
  const db = createDatabase(config.DATABASE_PATH);
  const appliedMigrations = runMigrations(db, options.migrationsDir);
  const repos = createRepositories(db);
  const abortedScanRuns = repos.scanRuns.markRunningAsAborted(
    'Interrupted by previous server shutdown',
  );
  const webhookDispatcher = createWebhookDispatcher({ db });
  const analysisManager = new BackgroundAnalysisManager(repos, {
    enabled: config.AUDIO_ANALYSIS_ENABLED,
    throttleMs: config.AUDIO_ANALYSIS_THROTTLE_MS,
    essentiaBinaryPath: config.ESSENTIA_BINARY_PATH,
  });
  let appLogger: { warn: (obj: unknown, msg: string) => void } | null = null;
  const refreshStatistics = (): void => {
    try {
      refreshQueryStatistics(db);
    } catch (err) {
      // Queries still work, only slower.
      appLogger?.warn({ err }, 'Refreshing query statistics failed');
    }
  };
  refreshStatistics();
  const enrichmentManager = new BackgroundEnrichmentManager({
    db,
    coverCacheDir: config.COVER_CACHE_DIR,
    onLibraryEnriched: () => {
      refreshStatistics();
      if (
        analysisManager.isEnabled() &&
        repos.audioFeatures.getCounts().pendingTracks > 0
      ) {
        void analysisManager.start().catch((err: unknown) => {
          appLogger?.warn(
            { err },
            'Post-enrichment background audio analysis failed',
          );
        });
      }
    },
  });
  const scanManager = new BackgroundScanManager(repos, {
    coverCacheDir: config.COVER_CACHE_DIR,
    enrichmentManager,
    onScanCompleted: (run) => {
      if (run.tracksAdded + run.tracksUpdated + run.tracksSoftDeleted > 0) {
        refreshStatistics();
      }
      webhookDispatcher.dispatch('scan.completed', { scanRun: run });
    },
  });

  const librarySync = new LibrarySyncService({
    config,
    repos,
    scanManager,
    enrichmentManager,
    analysisManager,
  });

  const app = await buildServer({
    config,
    db,
    scanManager,
    enrichmentManager,
    analysisManager,
    librarySync,
    webhookDispatcher,
    ...(options.staticDir !== undefined
      ? { staticDir: options.staticDir }
      : {}),
  });
  appLogger = app.log;

  if (appliedMigrations.length > 0) {
    app.log.info(
      { appliedMigrations },
      'Applied pending SQLite database migrations',
    );
  }
  if (abortedScanRuns > 0) {
    app.log.warn(
      { abortedScanRuns },
      'Marked stale running scanner jobs from previous process as failed',
    );
  }

  // Create a missing MEDIA_ROOT; nothing inside it is ever changed or removed
  const absMediaRoot = path.resolve(config.MEDIA_ROOT);
  if (!fs.existsSync(absMediaRoot)) {
    try {
      fs.mkdirSync(absMediaRoot, { recursive: true });
    } catch (err) {
      app.log.warn(
        { mediaRoot: absMediaRoot, err },
        'Could not create MEDIA_ROOT directory (continuing with read-only mount check)',
      );
    }
  }

  let shuttingDown = false;
  let startedBackgroundScan = false;
  // Auto-provision primary or mounted audio volume when setup is complete and libraries are still empty
  if (
    config.AUTO_CREATE_DEFAULT_LIBRARY &&
    repos.users.countAdmins() > 0 &&
    repos.libraries.listLibraries().length === 0
  ) {
    const candidates = await discoverAudioMountCandidatesAsync(config, []);
    const unreadable = candidates.filter((c) => c.exists && !c.readable);
    for (const bad of unreadable) {
      app.log.warn(
        { path: bad.path, errorCode: bad.errorCode },
        'Detected mounted media volume that is not readable by the Sonora process user (check PUID/PGID or folder permissions)',
      );
    }

    const bestCandidate =
      candidates.find(
        (c) => c.id === 'media_root' && c.readable && c.audioFileCount > 0,
      ) ?? candidates.find((c) => c.readable && c.audioFileCount > 0);

    if (bestCandidate) {
      const library = repos.libraries.createLibrary({
        name:
          bestCandidate.source === 'media_root'
            ? 'Hauptmediathek'
            : bestCandidate.label,
        rootPath: bestCandidate.path,
        isEnabled: true,
      });
      librarySync.refresh();
      app.log.info(
        {
          libraryId: library.id,
          rootPath: bestCandidate.path,
          detectedAudioCount: bestCandidate.audioFileCount,
        },
        'Auto-registered mounted audio volume and starting initial background scan',
      );
      startedBackgroundScan = true;
      void triggerLibraryScanPipeline({
        libraryId: library.id,
        repos,
        scanManager,
        enrichmentManager,
        analysisManager,
        isShuttingDown: () => shuttingDown,
        logger: app.log,
      }).catch((err: unknown) => {
        app.log.warn({ err }, 'Initial background scan failed');
      });
    }
  }

  let closing: Promise<boolean> | null = null;
  const closeOnce = async (): Promise<boolean> => {
    shuttingDown = true;
    let isClean = true;
    try {
      librarySync.close();
      await app.close();
    } catch (err) {
      isClean = false;
      app.log.error({ err }, 'Error during graceful shutdown');
    } finally {
      await Promise.allSettled([
        scanManager.shutdown(),
        analysisManager.shutdown(),
        enrichmentManager.close(),
        webhookDispatcher.close(),
      ]);
      try {
        db.close();
      } catch (dbErr) {
        isClean = false;
        app.log.error({ err: dbErr }, 'Error closing database during shutdown');
      }
    }
    return isClean;
  };

  await app.listen({
    host: config.HOST,
    port: config.PORT,
  });

  librarySync.start();

  if (!startedBackgroundScan) {
    const startPendingAnalysis = (): void => {
      if (
        !shuttingDown &&
        analysisManager.isEnabled() &&
        repos.audioFeatures.getCounts().pendingTracks > 0
      ) {
        void analysisManager.start().catch((err: unknown) => {
          app.log.warn({ err }, 'Startup background audio analysis failed');
        });
      }
    };
    if (enrichmentManager.getStatus().discoveredCount > 0) {
      enrichmentManager.start();
      void enrichmentManager
        .waitForIdle()
        .then(startPendingAnalysis)
        .catch((err: unknown) => {
          app.log.warn({ err }, 'Startup background enrichment wait failed');
        });
    } else {
      startPendingAnalysis();
    }
  }

  return {
    app,
    db,
    repos,
    scanManager,
    enrichmentManager,
    librarySync,
    scanLibrary: async (libraryId, forceRescan = false) => {
      await triggerLibraryScanPipeline({
        libraryId,
        forceRescan,
        repos,
        scanManager,
        enrichmentManager,
        analysisManager,
        isShuttingDown: () => shuttingDown,
        logger: app.log,
      });
    },
    close: () => {
      closing ??= closeOnce();
      return closing;
    },
  };
}
