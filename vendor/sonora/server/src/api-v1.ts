import type { FastifyInstance } from 'fastify';
import {
  BackgroundAnalysisManager,
  BackgroundEnrichmentManager,
  BackgroundScanManager,
} from '@sonora/scanner';
import { registerAdminRoutes } from './api-v1/admin-routes.js';
import { registerAiRoutes } from './api-v1/ai-routes.js';
import { registerLanHttpsRoutes } from './api-v1/lan-https-routes.js';
import { registerCatalogAndCoverRoutes } from './api-v1/catalog-routes.js';
import { registerCollectionsRoutes } from './api-v1/collections-routes.js';
import { registerJamAndPartyRoutes } from './api-v1/jam-routes.js';
import { registerPlaylistsAndDiscoveryRoutes } from './api-v1/playlists-routes.js';
import { registerRadioRoutes } from './api-v1/radio-routes.js';
import {
  type ApiV1RouteContext,
  type RegisterApiV1RoutesOptions,
  resolveCoverVariantPath,
} from './api-v1/shared.js';
import { registerDownloadRoutes } from './api-v1/download-routes.js';
import { registerMetadataToolsRoutes } from './api-v1/metadata-tools-routes.js';
import { createAlarmClock } from './alarm-clock.js';
import { registerAlarmRoutes } from './api-v1/alarm-routes.js';
import {
  buildRendererQueue,
  registerUpnpRemoteRoutes,
} from './api-v1/upnp-remote-routes.js';
import { createUpnpControlPoint } from './upnp-control-point.js';
import { registerUserMediaRoutes } from './api-v1/user-media-routes.js';
import { JamSessionManager } from './jam.js';
import { createRadioRelayManager } from './radio-relay.js';
import { validateAndResolveExternalUrl } from './url-guard.js';
import { createWebhookDispatcher, type WebhookDispatcher } from './webhooks.js';

export { type RegisterApiV1RoutesOptions, resolveCoverVariantPath };

export function registerApiV1Routes(
  app: FastifyInstance,
  options: RegisterApiV1RoutesOptions,
): {
  scanManager: BackgroundScanManager;
  enrichmentManager: BackgroundEnrichmentManager | undefined;
  analysisManager: BackgroundAnalysisManager;
  jamManager: JamSessionManager;
} {
  const { config, repos, authenticateRequest, requireAuth, requireAdmin } =
    options;

  const ownsWebhookDispatcher =
    options.webhookDispatcher === undefined && options.db !== undefined;
  const webhookDispatcher: WebhookDispatcher =
    options.webhookDispatcher ??
    (options.db !== undefined
      ? createWebhookDispatcher({ db: options.db, logger: app.log })
      : {
          dispatch: () => undefined,
          validateTargetUrl: (rawUrl: string) =>
            validateAndResolveExternalUrl(rawUrl, { label: 'Webhook-Adresse' }),
          close: async () => undefined,
        });

  const analysisManagerRef: { current?: BackgroundAnalysisManager } = {};

  const enrichmentManager =
    options.enrichmentManager ??
    (options.db !== undefined
      ? new BackgroundEnrichmentManager({
          db: options.db,
          coverCacheDir: config.COVER_CACHE_DIR,
          onLibraryEnriched: () => {
            const activeAnalyzer = analysisManagerRef.current;
            if (
              activeAnalyzer?.isEnabled() &&
              repos.audioFeatures.getCounts().pendingTracks > 0
            ) {
              void activeAnalyzer.start().catch((err: unknown) => {
                app.log.warn(
                  { err },
                  'Post-enrichment background audio analysis failed',
                );
              });
            }
          },
          logger: app.log,
        })
      : undefined);

  // Auch ohne neues Einlesen: Was früher zerfallen ist, wächst beim Start
  // zusammen, und ein unterbrochener Abgleich mit MusicBrainz geht weiter.
  app.addHook('onListen', async () => {
    enrichmentManager?.mergeSplitAlbums();
    void enrichmentManager?.matchAlbums();
  });

  const scanManager =
    options.scanManager ??
    new BackgroundScanManager(repos, {
      coverCacheDir: config.COVER_CACHE_DIR,
      ...(enrichmentManager !== undefined ? { enrichmentManager } : {}),
      onScanCompleted: (run) => {
        webhookDispatcher.dispatch('scan.completed', { scanRun: run });
      },
    });

  const analysisManager =
    options.analysisManager ??
    new BackgroundAnalysisManager(repos, {
      enabled: config.AUDIO_ANALYSIS_ENABLED,
      throttleMs: config.AUDIO_ANALYSIS_THROTTLE_MS,
      essentiaBinaryPath: config.ESSENTIA_BINARY_PATH,
    });
  analysisManagerRef.current = analysisManager;

  const jamManager = options.jamManager ?? new JamSessionManager({ repos });
  jamManager.startHeartbeat();

  const ownsRadioRelayManager = options.radioRelayManager === undefined;
  const radioRelayManager =
    options.radioRelayManager ?? createRadioRelayManager({ logger: app.log });

  app.addHook('preClose', async () => {
    options.librarySync?.close();
    jamManager.shutdown();
    if (ownsRadioRelayManager) {
      radioRelayManager.close();
    }
  });

  app.addHook('onClose', async () => {
    await Promise.allSettled([
      analysisManager.shutdown(),
      scanManager.shutdown(),
      ...(enrichmentManager !== undefined ? [enrichmentManager.close()] : []),
      ...(ownsWebhookDispatcher ? [webhookDispatcher.close()] : []),
    ]);
  });

  function ensureCatalogAnalyzedIfIdle(): void {
    const counts = repos.audioFeatures.getCounts();
    if (
      counts.analyzedTracks <= 1 &&
      counts.pendingTracks > 0 &&
      analysisManager.isEnabled()
    ) {
      void analysisManager.start().catch((err: unknown) => {
        app.log.warn({ err }, 'Background audio analysis failed');
      });
    }
  }

  const upnpControlPoint =
    options.upnpControlPoint ?? createUpnpControlPoint({ logger: app.log });

  const ctx: ApiV1RouteContext = {
    app,
    config,
    repos,
    authenticateRequest,
    requireAuth,
    requireAdmin,
    scanManager,
    ...(enrichmentManager !== undefined ? { enrichmentManager } : {}),
    analysisManager,
    jamManager,
    ...(options.librarySync !== undefined
      ? { librarySync: options.librarySync }
      : {}),
    webhookDispatcher,
    ...(options.dlnaController !== undefined
      ? { dlnaController: options.dlnaController }
      : {}),
    radioRelayManager,
    upnpControlPoint,
    lanHttps: options.lanHttps,
    onlineMetadataClient: options.onlineMetadataClient,
    ensureCatalogAnalyzedIfIdle,
  };

  registerCatalogAndCoverRoutes(ctx);
  registerCollectionsRoutes(ctx);
  registerPlaylistsAndDiscoveryRoutes(ctx);
  registerAiRoutes(ctx);
  registerUserMediaRoutes(ctx);
  registerJamAndPartyRoutes(ctx);
  registerRadioRoutes(ctx);
  registerUpnpRemoteRoutes(ctx);

  const alarmClock = createAlarmClock({
    repos,
    upnp: upnpControlPoint,
    buildQueue: (user, renderer, trackIds) =>
      buildRendererQueue(ctx, user, renderer, trackIds, true),
    logger: app.log,
  });
  registerAlarmRoutes(ctx, alarmClock);
  app.addHook('onListen', async () => {
    alarmClock.start();
  });
  app.addHook('preClose', async () => {
    alarmClock.close();
  });
  registerMetadataToolsRoutes(ctx);
  registerDownloadRoutes(ctx);
  registerAdminRoutes(ctx);
  registerLanHttpsRoutes(ctx);

  return {
    scanManager,
    enrichmentManager,
    analysisManager,
    jamManager,
  };
}
