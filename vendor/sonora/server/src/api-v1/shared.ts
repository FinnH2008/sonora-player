import type {
  FastifyBaseLogger,
  FastifyInstance,
  FastifyRequest,
} from 'fastify';
import {
  type EnvConfig,
  ForbiddenError,
  type ScanRun,
  type User,
} from '@sonora/core';
import type { SonoraRepositories, SqliteDatabase } from '@sonora/db';
import type {
  BackgroundAnalysisManager,
  BackgroundEnrichmentManager,
  BackgroundScanManager,
  OnlineMetadataClient,
} from '@sonora/scanner';
import type { AuthContext } from '../auth.js';
import { resolveCoverVariantPath } from '../cover-http.js';
import type { DlnaServerController } from '../dlna.js';
import type { JamSessionManager } from '../jam.js';
import type { LanHttpsController } from '../lan-https.js';
import type { LibrarySyncService } from '../library-sync.js';
import type { RadioRelayManager } from '../radio-relay.js';
import type { UpnpControlPoint } from '../upnp-control-point.js';
import type { WebhookDispatcher } from '../webhooks.js';

export { resolveCoverVariantPath };

export interface RegisterApiV1RoutesOptions {
  config: EnvConfig;
  db?: SqliteDatabase;
  repos: SonoraRepositories;
  authenticateRequest: (request: FastifyRequest) => AuthContext;
  requireAuth: (request: FastifyRequest) => Promise<void>;
  requireAdmin: (request: FastifyRequest) => Promise<void>;
  scanManager?: BackgroundScanManager;
  enrichmentManager?: BackgroundEnrichmentManager;
  analysisManager?: BackgroundAnalysisManager;
  jamManager?: JamSessionManager;
  librarySync?: LibrarySyncService;
  webhookDispatcher?: WebhookDispatcher;
  dlnaController?: DlnaServerController;
  radioRelayManager?: RadioRelayManager;
  upnpControlPoint?: UpnpControlPoint;
  lanHttps: LanHttpsController;
  onlineMetadataClient?: OnlineMetadataClient | undefined;
}

export interface ApiV1RouteContext {
  app: FastifyInstance;
  config: EnvConfig;
  repos: SonoraRepositories;
  authenticateRequest: (request: FastifyRequest) => AuthContext;
  requireAuth: (request: FastifyRequest) => Promise<void>;
  requireAdmin: (request: FastifyRequest) => Promise<void>;
  scanManager: BackgroundScanManager;
  enrichmentManager?: BackgroundEnrichmentManager | undefined;
  analysisManager: BackgroundAnalysisManager;
  jamManager: JamSessionManager;
  librarySync?: LibrarySyncService | undefined;
  webhookDispatcher: WebhookDispatcher;
  dlnaController?: DlnaServerController | undefined;
  radioRelayManager: RadioRelayManager;
  upnpControlPoint: UpnpControlPoint;
  lanHttps: LanHttpsController;
  onlineMetadataClient?: OnlineMetadataClient | undefined;
  ensureCatalogAnalyzedIfIdle: () => void;
}

export interface TriggerLibraryScanPipelineParams {
  libraryId: string;
  triggeredByUserId?: string | null | undefined;
  forceRescan?: boolean | undefined;
  waitForCompletion?: boolean | undefined;
  repos: SonoraRepositories;
  scanManager: BackgroundScanManager;
  enrichmentManager?: BackgroundEnrichmentManager | undefined;
  analysisManager?: BackgroundAnalysisManager | undefined;
  isShuttingDown?: (() => boolean) | undefined;
  logger?: Pick<FastifyBaseLogger, 'warn'> | undefined;
}

/**
 * Triggers a library Phase-1 scan and chains Phase-2 enrichment followed by
 * audio feature analysis once the scan completes.
 */
export function triggerLibraryScanPipeline(
  params: TriggerLibraryScanPipelineParams,
): Promise<ScanRun> {
  const triggerOptions: { forceRescan?: boolean; waitForCompletion?: boolean } =
    {};
  if (params.forceRescan) {
    triggerOptions.forceRescan = true;
  }
  if (params.waitForCompletion) {
    triggerOptions.waitForCompletion = true;
  }

  if (params.analysisManager?.getStatus().running) {
    params.analysisManager.pause();
  }

  const scanPromise = params.scanManager.triggerScan(
    params.libraryId,
    params.triggeredByUserId ?? null,
    Object.keys(triggerOptions).length > 0 ? triggerOptions : undefined,
  );

  void scanPromise
    .then(async (run) => {
      if (params.isShuttingDown?.() || run.status !== 'completed') {
        return;
      }
      if (!params.waitForCompletion && params.enrichmentManager) {
        params.enrichmentManager.start(params.libraryId);
        await params.enrichmentManager.waitForIdle();
      }
      if (
        !params.isShuttingDown?.() &&
        params.analysisManager?.isEnabled() &&
        params.repos.audioFeatures.getCounts().pendingTracks > 0
      ) {
        await params.analysisManager.start();
      }
    })
    .catch((err: unknown) => {
      params.logger?.warn(
        { err, libraryId: params.libraryId },
        'Post-scan enrichment and analysis pipeline failed',
      );
    });

  return scanPromise;
}

export function resolveAllowedLibraries(
  repos: SonoraRepositories,
  user: User,
  requestedLibraryId?: string,
): string[] | null {
  const allowedLibraryIds = repos.users.getEffectiveAllowedLibraryIds(user);
  if (
    requestedLibraryId !== undefined &&
    allowedLibraryIds !== null &&
    !allowedLibraryIds.includes(requestedLibraryId)
  ) {
    throw new ForbiddenError('Für diese Bibliothek hast du keinen Zugriff.');
  }
  return allowedLibraryIds;
}

export function assertTrackLibraryAccess(
  allowedLibraryIds: readonly string[] | null,
  trackLibraryId: string,
): void {
  if (
    allowedLibraryIds !== null &&
    !allowedLibraryIds.includes(trackLibraryId)
  ) {
    throw new ForbiddenError('Für diese Bibliothek hast du keinen Zugriff.');
  }
}
