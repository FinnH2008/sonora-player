import type { FastifyBaseLogger } from 'fastify';
import {
  type EnvConfig,
  type ScrobbleFlushResponse,
  type ScrobbleStatusResponse,
} from '@sonora/core';
import type { SonoraRepositories } from '@sonora/db';
import { buildPoliteUserAgent } from './lyrics.js';
import { validateAndResolveExternalUrl } from './url-guard.js';
import type { WebhookDispatcher } from './webhooks.js';

export interface ListenBrainzTrackMetadata {
  artist_name: string;
  track_name: string;
  release_name?: string;
  additional_info: {
    duration_ms: number;
    tracknumber?: number;
    recording_mbid?: string;
    release_mbid?: string;
    submission_client: string;
    submission_client_version: string;
  };
}

export function buildListenBrainzTrackMetadata(
  trackId: string,
  config: EnvConfig,
  repos: SonoraRepositories,
): ListenBrainzTrackMetadata {
  const track = repos.catalog.getTrackById(trackId);
  const artistName = track.primaryArtistId
    ? repos.catalog.getArtistById(track.primaryArtistId).name
    : 'Unknown Artist';
  const album = track.albumId
    ? repos.catalog.getAlbumById(track.albumId)
    : null;

  const additionalInfo: ListenBrainzTrackMetadata['additional_info'] = {
    duration_ms: track.durationMs,
    submission_client: config.APP_NAME,
    submission_client_version: '1.0.0',
  };
  if (track.trackNumber !== null) {
    additionalInfo.tracknumber = track.trackNumber;
  }
  if (track.mbid) {
    additionalInfo.recording_mbid = track.mbid;
  }
  if (album?.mbid) {
    additionalInfo.release_mbid = album.mbid;
  }

  return {
    artist_name: artistName,
    track_name: track.title,
    ...(album ? { release_name: album.title } : {}),
    additional_info: additionalInfo,
  };
}

export function getUserScrobbleStatus(
  userId: string,
  config: EnvConfig,
  repos: SonoraRepositories,
): ScrobbleStatusResponse {
  const { settings } = repos.scrobbling.getSettingsWithSecret(
    userId,
    config.LISTENBRAINZ_BASE_URL,
  );
  const counts = repos.scrobbling.getCountsForUser(userId);
  const recentQueue = repos.scrobbling.listRecentForUser(userId, 20);
  return {
    settings,
    counts,
    recentQueue,
  };
}

export async function submitListenBrainzPlayingNow(options: {
  userId: string;
  trackId: string;
  config: EnvConfig;
  repos: SonoraRepositories;
}): Promise<{ sent: boolean; error?: string }> {
  const { userId, trackId, config, repos } = options;
  const { settings, rawToken } = repos.scrobbling.getSettingsWithSecret(
    userId,
    config.LISTENBRAINZ_BASE_URL,
  );
  if (!settings.listenbrainzEnabled || !rawToken) {
    return { sent: false };
  }

  const trackMetadata = buildListenBrainzTrackMetadata(trackId, config, repos);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);

  try {
    const safeBaseUrl = await validateAndResolveExternalUrl(
      settings.listenbrainzBaseUrl,
      {
        allowHttp: config.NODE_ENV === 'test',
        allowPrivateNetwork: config.NODE_ENV === 'test',
        trustedOrigins: [config.LISTENBRAINZ_BASE_URL],
        skipDnsLookup: config.NODE_ENV === 'test',
        label: 'ListenBrainz-Adresse',
      },
    );
    const endpoint = `${safeBaseUrl}/1/submit-listens`;

    const response = await fetch(endpoint, {
      method: 'POST',
      redirect: 'error',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Token ${rawToken}`,
        'User-Agent': buildPoliteUserAgent(config.APP_NAME),
      },
      body: JSON.stringify({
        listen_type: 'playing_now',
        payload: [
          {
            track_metadata: trackMetadata,
          },
        ],
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      const errMsg = `ListenBrainz playing_now returned HTTP ${String(response.status)}`;
      repos.scrobbling.updateLastScrobbleStatus(userId, {
        lastError: errMsg,
      });
      return { sent: false, error: errMsg };
    }

    return { sent: true };
  } catch (err) {
    const errMsg =
      err instanceof Error
        ? err.message
        : 'ListenBrainz playing_now network error';
    repos.scrobbling.updateLastScrobbleStatus(userId, {
      lastError: errMsg,
    });
    return { sent: false, error: errMsg };
  } finally {
    clearTimeout(timer);
  }
}

export function enqueueListenBrainzScrobbleIfEnabled(options: {
  userId: string;
  trackId: string;
  playedAtIso?: string;
  completed?: boolean;
  config: EnvConfig;
  repos: SonoraRepositories;
}): boolean {
  const {
    userId,
    trackId,
    playedAtIso,
    completed = true,
    config,
    repos,
  } = options;
  if (!completed) {
    return false;
  }

  const { settings, rawToken } = repos.scrobbling.getSettingsWithSecret(
    userId,
    config.LISTENBRAINZ_BASE_URL,
  );
  if (!settings.listenbrainzEnabled || !rawToken) {
    return false;
  }

  const listenedAtMs = playedAtIso ? Date.parse(playedAtIso) : Date.now();
  const listenedAtSec = Math.max(
    1,
    Math.floor(
      (Number.isFinite(listenedAtMs) ? listenedAtMs : Date.now()) / 1000,
    ),
  );
  const trackMetadata = buildListenBrainzTrackMetadata(trackId, config, repos);

  repos.scrobbling.enqueueScrobble({
    userId,
    trackId,
    listenedAtSec,
    payload: trackMetadata as unknown as Record<string, unknown>,
  });

  return true;
}

const inFlightScrobbleJobIds = new Set<string>();

export async function flushScrobbleQueue(options: {
  userId?: string;
  ignoreBackoffDelay?: boolean;
  config: EnvConfig;
  repos: SonoraRepositories;
  webhookDispatcher?: WebhookDispatcher | undefined;
}): Promise<ScrobbleFlushResponse> {
  const {
    userId,
    ignoreBackoffDelay = false,
    config,
    repos,
    webhookDispatcher,
  } = options;

  const dueJobs = repos.scrobbling.listDuePendingJobs(
    userId,
    25,
    ignoreBackoffDelay,
  );
  let processed = 0;
  let sent = 0;
  let failed = 0;

  for (const job of dueJobs) {
    if (inFlightScrobbleJobIds.has(job.id)) {
      continue;
    }
    inFlightScrobbleJobIds.add(job.id);
    processed += 1;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    timer.unref();

    try {
      const { settings, rawToken } = repos.scrobbling.getSettingsWithSecret(
        job.userId,
        config.LISTENBRAINZ_BASE_URL,
      );

      if (!settings.listenbrainzEnabled || !rawToken) {
        const nextIso = new Date(Date.now() + 60_000).toISOString();
        repos.scrobbling.markJobRetryOrFailed(
          job.id,
          'ListenBrainz scrobbling is disabled or token is missing',
          nextIso,
        );
        failed += 1;
        continue;
      }

      const safeBaseUrl = await validateAndResolveExternalUrl(
        settings.listenbrainzBaseUrl,
        {
          allowHttp: config.NODE_ENV === 'test',
          allowPrivateNetwork: config.NODE_ENV === 'test',
          trustedOrigins: [config.LISTENBRAINZ_BASE_URL],
          skipDnsLookup: config.NODE_ENV === 'test',
          label: 'ListenBrainz-Adresse',
        },
      );
      const endpoint = `${safeBaseUrl}/1/submit-listens`;

      const response = await fetch(endpoint, {
        method: 'POST',
        redirect: 'error',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Token ${rawToken}`,
          'User-Agent': buildPoliteUserAgent(config.APP_NAME),
        },
        body: JSON.stringify({
          listen_type: 'single',
          payload: [
            {
              listened_at: job.listenedAtSec,
              track_metadata: job.payload,
            },
          ],
        }),
        signal: controller.signal,
      });

      const rateLimitRemainingHeader = response.headers.get(
        'x-ratelimit-remaining',
      );
      const rateLimitResetInHeader = response.headers.get(
        'x-ratelimit-reset-in',
      );
      const resetInSec = rateLimitResetInHeader
        ? Number.parseInt(rateLimitResetInHeader, 10)
        : Number.NaN;

      if (response.ok) {
        repos.scrobbling.markJobSent(job.id);
        repos.scrobbling.updateLastScrobbleStatus(job.userId, {
          lastScrobbledAt: new Date().toISOString(),
          lastError: null,
        });
        sent += 1;

        webhookDispatcher?.dispatch('track.scrobble', {
          userId: job.userId,
          trackId: job.trackId,
          listenedAtSec: job.listenedAtSec,
          trackMetadata: job.payload,
        });

        // Respect ListenBrainz rate limit headers when remaining quota reaches 0
        if (
          rateLimitRemainingHeader === '0' &&
          Number.isFinite(resetInSec) &&
          resetInSec > 0 &&
          config.NODE_ENV !== 'test'
        ) {
          await new Promise<void>((resolve) => {
            const rlTimer = setTimeout(
              resolve,
              Math.min(resetInSec * 1000, 5000),
            );
            rlTimer.unref();
          });
        }
      } else {
        const backoffSec =
          Number.isFinite(resetInSec) && resetInSec > 0
            ? resetInSec
            : Math.min(3600, Math.pow(2, job.attemptCount) * 5);
        const delayMs =
          ignoreBackoffDelay || config.NODE_ENV === 'test'
            ? 0
            : backoffSec * 1000;
        const nextAttemptIso = new Date(Date.now() + delayMs).toISOString();
        const errMsg = `ListenBrainz HTTP ${String(response.status)}`;
        repos.scrobbling.markJobRetryOrFailed(job.id, errMsg, nextAttemptIso);
        repos.scrobbling.updateLastScrobbleStatus(job.userId, {
          lastError: errMsg,
        });
        failed += 1;
      }
    } catch (err) {
      const backoffSec = Math.min(3600, Math.pow(2, job.attemptCount) * 5);
      const delayMs =
        ignoreBackoffDelay || config.NODE_ENV === 'test'
          ? 0
          : backoffSec * 1000;
      const nextAttemptIso = new Date(Date.now() + delayMs).toISOString();
      const errMsg =
        err instanceof Error ? err.message : 'ListenBrainz network error';
      repos.scrobbling.markJobRetryOrFailed(job.id, errMsg, nextAttemptIso);
      repos.scrobbling.updateLastScrobbleStatus(job.userId, {
        lastError: errMsg,
      });
      failed += 1;
    } finally {
      clearTimeout(timer);
      inFlightScrobbleJobIds.delete(job.id);
    }
  }

  const targetUserId = userId ?? dueJobs[0]?.userId ?? '';
  const status: ScrobbleStatusResponse = targetUserId
    ? getUserScrobbleStatus(targetUserId, config, repos)
    : {
        settings: {
          userId: '',
          listenbrainzEnabled: false,
          hasToken: false,
          listenbrainzBaseUrl: config.LISTENBRAINZ_BASE_URL,
          lastScrobbledAt: null,
          lastError: null,
          updatedAt: new Date().toISOString(),
        },
        counts: { pending: 0, sent: 0, failed: 0 },
        recentQueue: [],
      };

  return {
    processed,
    sent,
    failed,
    status,
  };
}

export function startScrobbleBackgroundRetries(options: {
  config: EnvConfig;
  repos: SonoraRepositories;
  webhookDispatcher?: WebhookDispatcher | undefined;
  logger?: Pick<FastifyBaseLogger, 'warn'> | undefined;
  intervalMs?: number | undefined;
}): () => void {
  const intervalMs = Math.max(5_000, options.intervalMs ?? 60_000);
  let closed = false;
  let running = false;

  const timer = setInterval(() => {
    if (closed || running) {
      return;
    }
    running = true;
    void flushScrobbleQueue({
      config: options.config,
      repos: options.repos,
      webhookDispatcher: options.webhookDispatcher,
    })
      .catch((err: unknown) => {
        if (!closed) {
          options.logger?.warn(
            { err },
            'Background scrobble retry tick failed',
          );
        }
      })
      .finally(() => {
        running = false;
      });
  }, intervalMs);
  timer.unref();

  return () => {
    closed = true;
    clearInterval(timer);
  };
}
