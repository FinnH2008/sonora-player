import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import zlib from 'node:zlib';
import fastifyCookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import {
  DatabaseError,
  type EnvConfig,
  type HealthResponse,
  NotFoundError,
  RangeNotSatisfiableError,
  SonoraError,
} from '@sonora/core';
import {
  checkDatabaseHealth,
  createRepositories,
  type SqliteDatabase,
} from '@sonora/db';
import {
  BackgroundAnalysisManager,
  BackgroundEnrichmentManager,
  BackgroundScanManager,
  type OnlineMetadataClient,
} from '@sonora/scanner';
import { registerApiV1Routes } from './api-v1.js';
import { registerAuthAndSetupRoutes } from './auth.js';
import { type Argon2idParams, generateSetupToken } from './crypto.js';
import {
  type DlnaServerController,
  isAllowedLanClientIp,
  registerDlnaRoutes,
} from './dlna.js';
import {
  createRadioRelayManager,
  type RadioRelayManager,
} from './radio-relay.js';
import { startScrobbleBackgroundRetries } from './scrobbler.js';
import { registerStreamRoutes } from './stream.js';
import { registerSubsonicRoutes } from './subsonic-routes.js';
import { createLanHttps } from './lan-https.js';
import { createWebhookDispatcher, type WebhookDispatcher } from './webhooks.js';
import type {
  BoundedRenderQueue,
  EffectRenderCache,
  EffectRenderManager,
} from './effect-render.js';
import type { AsyncSemaphore, TranscodeCache } from './transcode.js';
import type { LibrarySyncService } from './library-sync.js';

import {
  createUpnpControlPoint,
  isPrivateLanIpv4,
  type UpnpControlPoint,
} from './upnp-control-point.js';
import { applyGermanValidationMessages } from './validation-messages.js';

export interface BuildServerOptions {
  config: EnvConfig;
  db: SqliteDatabase;
  staticDir?: string;
  setupToken?: string | null;
  argon2Params?: Argon2idParams;
  transcodeCache?: TranscodeCache;
  transcodeSemaphore?: AsyncSemaphore;
  effectRenderCache?: EffectRenderCache;
  effectRenderQueue?: BoundedRenderQueue;
  effectRenderManager?: EffectRenderManager;
  ffmpegBinary?: string;
  scanManager?: BackgroundScanManager;
  enrichmentManager?: BackgroundEnrichmentManager;
  analysisManager?: BackgroundAnalysisManager;
  librarySync?: LibrarySyncService;
  webhookDispatcher?: WebhookDispatcher;
  radioRelayManager?: RadioRelayManager;
  upnpControlPoint?: UpnpControlPoint;
  onlineMetadataClient?: OnlineMetadataClient;
}

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const defaultWebDist = path.resolve(currentDir, '../../web/dist');

applyGermanValidationMessages();

const INTERNAL_ERROR_MESSAGE =
  'Auf dem Server ist etwas schiefgegangen. Näheres steht im Protokoll des Servers.';

/** Fastify's own 4xx errors, such as broken JSON or an oversized body. */
function isClientError(
  error: unknown,
): error is Error & { statusCode: number } {
  return (
    error instanceof Error &&
    'statusCode' in error &&
    typeof error.statusCode === 'number' &&
    error.statusCode >= 400 &&
    error.statusCode < 500
  );
}

const SENSITIVE_QUERY_KEYS = new Set([
  'sessiontoken',
  'apikey',
  'p',
  't',
  's',
  'invitationtoken',
  'setuptoken',
]);

export function redactSensitiveUrlQuery(rawUrl: string): string {
  const qIndex = rawUrl.indexOf('?');
  if (qIndex === -1) {
    return rawUrl;
  }
  const pathname = rawUrl.slice(0, qIndex);
  const query = rawUrl.slice(qIndex + 1);
  const redactedParts = query.split('&').map((part) => {
    const eqIndex = part.indexOf('=');
    if (eqIndex === -1) {
      return part;
    }
    const key = part.slice(0, eqIndex);
    if (SENSITIVE_QUERY_KEYS.has(key.toLowerCase())) {
      return `${key}=[REDACTED]`;
    }
    return part;
  });
  return `${pathname}?${redactedParts.join('&')}`;
}

/** What a guest's phone needs to join a party, and nothing else. */
export function isLanPartyGuestUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl, 'http://localhost');
    const { pathname, searchParams } = parsed;
    return (
      pathname.startsWith('/api/v1/party/') ||
      (pathname === '/' && searchParams.has('party')) ||
      pathname.startsWith('/assets/') ||
      pathname === '/manifest.webmanifest' ||
      pathname === '/sw.js' ||
      pathname === '/apple-touch-icon.png' ||
      pathname === '/sonora-logo.png' ||
      pathname.startsWith('/icon-') ||
      pathname.startsWith('/favicon')
    );
  } catch {
    return false;
  }
}

export async function buildServer(
  options: BuildServerOptions,
): Promise<FastifyInstance> {
  const { config, db, staticDir = defaultWebDist } = options;
  const repos = createRepositories(db);

  const app: FastifyInstance = Fastify({
    trustProxy: config.TRUST_PROXY,
    logger: {
      level: config.LOG_LEVEL,
      redact: {
        paths: [
          'req.url',
          'req.headers.authorization',
          'req.headers.cookie',
          'req.headers["x-api-key"]',
          'req.headers["x-sonora-session"]',
          'res.headers["set-cookie"]',
          'res.headers["x-sonora-session"]',
        ],
        censor(value: unknown, pathParts: string[]) {
          if (
            pathParts[0] === 'req' &&
            pathParts[1] === 'url' &&
            typeof value === 'string'
          ) {
            return redactSensitiveUrlQuery(value);
          }
          return '[REDACTED]';
        },
      },
    },
  });

  await app.register(fastifyCookie);

  const lanHttps = createLanHttps({
    config,
    repos,
    handler: (request, response) => {
      app.routing(request, response);
    },
    logger: app.log,
  });

  const httpRequestCounts = new Map<string, number>();
  const gzipAsync = promisify(zlib.gzip);

  let normalizedPublicOrigin: string | null = null;
  if (config.PUBLIC_BASE_URL) {
    try {
      const parsedPublic = new URL(config.PUBLIC_BASE_URL);
      if (parsedPublic.protocol === 'https:') {
        normalizedPublicOrigin = parsedPublic.origin;
      }
    } catch {
      // Ignore malformed PUBLIC_BASE_URL
    }
  }

  const isPrivateLanIpv4Host = (hostname: string | undefined): boolean => {
    if (!hostname) return false;
    const clean = hostname
      .trim()
      .toLowerCase()
      .replace(/^\[|\]$/g, '');
    return isPrivateLanIpv4(clean);
  };

  const isDirectLanPartyRequest = (request: {
    hostname: string | undefined;
    ip: string;
    url: string;
  }): boolean =>
    isPrivateLanIpv4Host(request.hostname) &&
    isAllowedLanClientIp(request.ip) &&
    isLanPartyGuestUrl(request.url);

  if (config.FORCE_HTTPS) {
    app.addHook('onRequest', async (request, reply) => {
      if (
        request.url.startsWith('/dlna/') ||
        request.url === '/healthz' ||
        request.url.startsWith('/healthz?')
      ) {
        return;
      }
      if (request.protocol === 'https') {
        return;
      }
      // Allow direct RFC-1918 LAN IPv4 HTTP requests strictly for Party QR guests & static PWA shell
      if (isDirectLanPartyRequest(request)) {
        return;
      }
      const safePath =
        request.url.startsWith('/') && !request.url.startsWith('//')
          ? request.url
          : '/';
      if (normalizedPublicOrigin) {
        return reply
          .status(308)
          .redirect(`${normalizedPublicOrigin}${safePath}`);
      }
      return reply.status(426).send({
        error: {
          code: 'HTTPS_REQUIRED',
          message:
            'HTTPS ist für diese Sonora-Instanz erforderlich (bitte PUBLIC_BASE_URL setzen oder über HTTPS zugreifen)',
        },
      });
    });
  }

  app.addHook('onSend', async (request, reply, payload) => {
    if (!request.url.startsWith('/dlna/')) {
      const isPlainHttpLanParty =
        request.protocol !== 'https' && isDirectLanPartyRequest(request);
      reply.header('X-Content-Type-Options', 'nosniff');
      if (config.NODE_ENV === 'production') {
        reply.header('X-Frame-Options', 'SAMEORIGIN');
      }
      reply.header('Referrer-Policy', 'strict-origin-when-cross-origin');
      reply.header(
        'Permissions-Policy',
        'camera=(), microphone=(), geolocation=()',
      );
      if (!reply.hasHeader('Content-Security-Policy')) {
        const frameAncestors =
          config.NODE_ENV === 'production' ? "'self'" : '*';
        const upgradeDirective =
          !isPlainHttpLanParty &&
          (config.FORCE_HTTPS || request.protocol === 'https')
            ? '; upgrade-insecure-requests'
            : '';
        reply.header(
          'Content-Security-Policy',
          `default-src 'self'; script-src 'self'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; media-src 'self' blob: data:; connect-src 'self'; font-src 'self' data:; frame-ancestors ${frameAncestors}; base-uri 'self'; form-action 'self'${upgradeDirective}`,
        );
      }
      if (
        !isPlainHttpLanParty &&
        // HSTS would forbid opening a page whose certificate is not trusted
        // yet, and would also move plain HTTP on other ports out of reach.
        !lanHttps.isOwnConnection(request.raw) &&
        (config.FORCE_HTTPS ||
          (config.NODE_ENV === 'production' &&
            !config.ALLOW_INSECURE_LAN_COOKIES))
      ) {
        reply.header(
          'Strict-Transport-Security',
          'max-age=63072000; includeSubDomains',
        );
      }
    }

    const statusClass = `${String(Math.floor(reply.statusCode / 100))}xx`;
    const metricKey = `${request.method}:${statusClass}`;
    httpRequestCounts.set(
      metricKey,
      (httpRequestCounts.get(metricKey) ?? 0) + 1,
    );

    // Zero-dependency gzip compression for HTTP 200 JSON & static web assets (JS/CSS/HTML/SVG)
    const acceptEncoding = String(request.headers['accept-encoding'] ?? '');
    const contentType = String(reply.getHeader('content-type') ?? '');
    const isCompressible =
      /(?:application\/json|application\/javascript|text\/javascript|text\/css|text\/html|image\/svg\+xml)/i.test(
        contentType,
      );
    const acceptsGzip =
      /\bgzip\b/i.test(acceptEncoding) &&
      !/\bgzip\s*;\s*q\s*=\s*0(?:\.0+)?\b/i.test(acceptEncoding);

    if (
      isCompressible &&
      acceptsGzip &&
      !reply.hasHeader('content-encoding') &&
      !reply.hasHeader('content-range') &&
      reply.statusCode === 200 &&
      request.method !== 'HEAD'
    ) {
      const existingEtag = reply.getHeader('etag');
      const weakenEtag = () => {
        if (
          typeof existingEtag === 'string' &&
          !existingEtag.startsWith('W/')
        ) {
          reply.header('ETag', `W/${existingEtag}`);
        }
      };

      if (typeof payload === 'string' || Buffer.isBuffer(payload)) {
        const buf = Buffer.isBuffer(payload)
          ? payload
          : Buffer.from(payload, 'utf8');
        if (buf.byteLength >= 1024) {
          const compressed = await gzipAsync(buf, { level: 6 });
          reply.header('Content-Encoding', 'gzip');
          reply.header('Vary', 'Accept-Encoding');
          reply.removeHeader('Content-Length');
          weakenEtag();
          return compressed;
        }
      } else if (payload instanceof Readable) {
        const gzipStream = zlib.createGzip({ level: 6 });
        payload.on('error', (err) => {
          gzipStream.destroy(err);
        });
        gzipStream.on('close', () => {
          if (!payload.destroyed) {
            payload.destroy();
          }
        });
        reply.header('Content-Encoding', 'gzip');
        reply.header('Vary', 'Accept-Encoding');
        reply.removeHeader('Content-Length');
        weakenEtag();
        return payload.pipe(gzipStream);
      }
    }

    return payload;
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof RangeNotSatisfiableError) {
      reply.header('Content-Range', `bytes */${String(error.totalSizeBytes)}`);
    }

    if (error instanceof SonoraError) {
      request.log.warn(
        { err: error, code: error.code, statusCode: error.statusCode },
        error.message,
      );
      return reply.status(error.statusCode).send({
        error: {
          code: error.code,
          // Internal failures may quote paths, SQL or ffmpeg output.
          message:
            error.code === 'INTERNAL_ERROR' ||
            error.code === 'DATABASE_ERROR' ||
            error.code === 'CONFIG_ERROR'
              ? INTERNAL_ERROR_MESSAGE
              : error.message,
        },
      });
    }

    if (isClientError(error)) {
      request.log.warn({ err: error }, 'Rejected malformed request');
      return reply.status(error.statusCode).send({
        error: {
          code: 'VALIDATION_ERROR',
          message:
            error.statusCode === 413
              ? 'Das ist zu groß.'
              : 'Die Anfrage ist unlesbar.',
        },
      });
    }

    request.log.error({ err: error }, 'Unhandled server error');
    return reply.status(500).send({
      error: {
        code: 'INTERNAL_ERROR',
        message: INTERNAL_ERROR_MESSAGE,
      },
    });
  });

  // Generate or use provided first-run setup token when no admin exists and SETUP_TOKEN_REQUIRED is enabled
  let activeSetupToken: string | null = options.setupToken ?? null;
  if (
    config.SETUP_TOKEN_REQUIRED &&
    !activeSetupToken &&
    repos.users.countAdmins() === 0
  ) {
    activeSetupToken = generateSetupToken();
    app.log.info(
      { setupToken: activeSetupToken },
      'First-run setup token generated (printed once at startup)',
    );
  }

  const authOptions: Parameters<typeof registerAuthAndSetupRoutes>[1] = {
    config,
    db,
    repos,
    setupToken: activeSetupToken,
  };
  if (options.argon2Params !== undefined) {
    authOptions.argon2Params = options.argon2Params;
  }
  const {
    authenticateRequest,
    authenticateApiKey,
    requireAuth,
    requireAdmin,
    assertAuthRateLimitAllowed,
    recordAuthRateLimitFailure,
    verifyPasswordWithLockout,
  } = registerAuthAndSetupRoutes(app, authOptions);

  const webhookDispatcher =
    options.webhookDispatcher ??
    createWebhookDispatcher({ db, logger: app.log });

  const analysisManagerRef: { current?: BackgroundAnalysisManager } = {};

  const enrichmentManager =
    options.enrichmentManager ??
    new BackgroundEnrichmentManager({
      db,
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
    });

  const scanManager =
    options.scanManager ??
    new BackgroundScanManager(repos, {
      coverCacheDir: config.COVER_CACHE_DIR,
      enrichmentManager,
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

  const streamOptions: Parameters<typeof registerStreamRoutes>[1] = {
    config,
    repos,
    requireAuth,
    authenticateRequest,
    enrichmentManager,
  };
  if (options.transcodeCache !== undefined) {
    streamOptions.transcodeCache = options.transcodeCache;
  }
  if (options.transcodeSemaphore !== undefined) {
    streamOptions.transcodeSemaphore = options.transcodeSemaphore;
  }
  if (options.effectRenderCache !== undefined) {
    streamOptions.effectRenderCache = options.effectRenderCache;
  }
  if (options.effectRenderQueue !== undefined) {
    streamOptions.effectRenderQueue = options.effectRenderQueue;
  }
  if (options.effectRenderManager !== undefined) {
    streamOptions.effectRenderManager = options.effectRenderManager;
  }
  if (options.ffmpegBinary !== undefined) {
    streamOptions.ffmpegBinary = options.ffmpegBinary;
  }
  const {
    transcodeCache,
    transcodeSemaphore,
    effectRenderManager,
    activeLiveTranscodes,
  } = registerStreamRoutes(app, streamOptions);

  const radioRelayManager =
    options.radioRelayManager ?? createRadioRelayManager({ logger: app.log });

  const upnpControlPoint =
    options.upnpControlPoint ?? createUpnpControlPoint({ logger: app.log });

  const dlnaOptions: Parameters<typeof registerDlnaRoutes>[1] = {
    config,
    repos,
    transcodeCache,
    transcodeSemaphore,
    activeLiveTranscodes,
    enrichmentManager,
    radioRelayManager,
    logger: app.log,
    onSsdpAliveRenderer: (loc, srv) => {
      void upnpControlPoint
        .registerRendererByLocation(loc, srv)
        .catch(() => undefined);
    },
  };
  if (options.ffmpegBinary !== undefined) {
    dlnaOptions.ffmpegBinary = options.ffmpegBinary;
  }
  const dlnaController: DlnaServerController = registerDlnaRoutes(
    app,
    dlnaOptions,
  );

  const apiV1Options: Parameters<typeof registerApiV1Routes>[1] = {
    config,
    db,
    repos,
    authenticateRequest,
    requireAuth,
    requireAdmin,
    scanManager,
    enrichmentManager,
    analysisManager,
    webhookDispatcher,
    dlnaController,
    radioRelayManager,
    upnpControlPoint,
    lanHttps,
    onlineMetadataClient: options.onlineMetadataClient,
  };
  if (options.librarySync !== undefined) {
    apiV1Options.librarySync = options.librarySync;
  }
  registerApiV1Routes(app, apiV1Options);

  const stopScrobbleRetries = startScrobbleBackgroundRetries({
    config,
    repos,
    webhookDispatcher,
    logger: app.log,
  });

  app.addHook('onListen', async () => {
    await dlnaController.start();
    await lanHttps.startIfEnabled();
  });

  app.addHook('preClose', async () => {
    radioRelayManager.close();
    upnpControlPoint.close();
    await lanHttps.close();
  });

  app.addHook('onClose', async () => {
    stopScrobbleRetries();
    radioRelayManager.close();
    upnpControlPoint.close();
    await Promise.allSettled([
      dlnaController.stop(),
      webhookDispatcher.close(),
    ]);
  });

  const subsonicOptions: Parameters<typeof registerSubsonicRoutes>[1] = {
    config,
    repos,
    authenticateRequest,
    authenticateApiKey,
    assertAuthRateLimitAllowed,
    recordAuthRateLimitFailure,
    verifyPasswordWithLockout,
    transcodeCache,
    transcodeSemaphore,
    activeLiveTranscodes,
    effectRenderManager,
    scanManager,
    enrichmentManager,
    analysisManager,
    webhookDispatcher,
  };
  if (options.ffmpegBinary !== undefined) {
    subsonicOptions.ffmpegBinary = options.ffmpegBinary;
  }
  registerSubsonicRoutes(app, subsonicOptions);

  app.get('/healthz', async (_request, reply) => {
    const healthy = checkDatabaseHealth(db);
    if (!healthy) {
      throw new DatabaseError('Database health probe returned false');
    }

    const payload: HealthResponse = {
      status: 'ok',
      appName: config.APP_NAME,
    };

    return reply.status(200).send(payload);
  });

  app.get('/metrics', async (_request, reply) => {
    if (!config.METRICS_ENABLED) {
      throw new NotFoundError('Die Messwerte sind ausgeschaltet.');
    }

    const summary = repos.stats.getServerMetricsSummary();

    const lines: string[] = [
      '# HELP sonora_info Sonora server metadata',
      '# TYPE sonora_info gauge',
      `sonora_info{app_name="${config.APP_NAME.replace(/"/g, '\\"')}"} 1`,
      '# HELP sonora_users_total Total registered users',
      '# TYPE sonora_users_total gauge',
      `sonora_users_total ${String(summary.usersCount)}`,
      '# HELP sonora_libraries_total Total configured media libraries',
      '# TYPE sonora_libraries_total gauge',
      `sonora_libraries_total ${String(summary.librariesCount)}`,
      '# HELP sonora_tracks_active_total Total active indexed audio tracks',
      '# TYPE sonora_tracks_active_total gauge',
      `sonora_tracks_active_total ${String(summary.activeTracksCount)}`,
      '# HELP sonora_albums_total Total indexed albums',
      '# TYPE sonora_albums_total gauge',
      `sonora_albums_total ${String(summary.albumsCount)}`,
      '# HELP sonora_artists_total Total indexed artists',
      '# TYPE sonora_artists_total gauge',
      `sonora_artists_total ${String(summary.artistsCount)}`,
      '# HELP sonora_scan_runs_total Total recorded scanner runs',
      '# TYPE sonora_scan_runs_total gauge',
      `sonora_scan_runs_total ${String(summary.scanRunsCount)}`,
      '# HELP sonora_http_requests_total Total HTTP requests processed by method and status class',
      '# TYPE sonora_http_requests_total counter',
    ];

    for (const [key, count] of httpRequestCounts.entries()) {
      const [method, statusClass] = key.split(':');
      lines.push(
        `sonora_http_requests_total{method="${String(method)}",status_class="${String(statusClass)}"} ${String(count)}`,
      );
    }

    reply.header('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    return reply.status(200).send(`${lines.join('\n')}\n`);
  });

  if (fs.existsSync(staticDir)) {
    await app.register(fastifyStatic, {
      root: staticDir,
      prefix: '/',
      wildcard: false,
      preCompressed: true,
      setHeaders(reply, filePath) {
        const normalized = filePath.replace(/\\/g, '/');
        if (normalized.includes('/assets/')) {
          reply.header('Cache-Control', 'public, max-age=31536000, immutable');
        } else if (normalized.includes('/fonts/')) {
          reply.header('Cache-Control', 'public, max-age=2592000');
        } else if (
          normalized.endsWith('/index.html') ||
          normalized.endsWith('/sw.js') ||
          normalized.endsWith('/manifest.webmanifest')
        ) {
          reply.header('Cache-Control', 'no-cache, no-store, must-revalidate');
        }
      },
    });

    app.setNotFoundHandler((request, reply) => {
      const pathname = request.url.split('?')[0] ?? request.url;
      const isStaticAssetRequest =
        pathname.startsWith('/assets/') ||
        pathname.startsWith('/icons/') ||
        pathname === '/sw.js' ||
        pathname === '/manifest.webmanifest' ||
        /\.[a-z0-9]{2,8}$/i.test(pathname);
      if (
        request.method === 'GET' &&
        !isStaticAssetRequest &&
        !pathname.startsWith('/api/') &&
        !pathname.startsWith('/rest/') &&
        !pathname.startsWith('/dlna/') &&
        !pathname.startsWith('/healthz') &&
        !pathname.startsWith('/metrics')
      ) {
        reply.header('Cache-Control', 'no-cache, no-store, must-revalidate');
        return reply.sendFile('index.html');
      }
      throw new NotFoundError(
        `${request.method} ${redactSensitiveUrlQuery(request.url)} gibt es nicht.`,
      );
    });
  } else {
    app.setNotFoundHandler((request) => {
      throw new NotFoundError(
        `${request.method} ${redactSensitiveUrlQuery(request.url)} gibt es nicht.`,
      );
    });
  }

  return app;
}
