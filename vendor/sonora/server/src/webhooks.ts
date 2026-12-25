import crypto from 'node:crypto';
import type { FastifyBaseLogger } from 'fastify';
import type { WebhookEventType } from '@sonora/core';
import { createRepositories, type SqliteDatabase } from '@sonora/db';
import { validateAndResolveExternalUrl } from './url-guard.js';

export interface WebhookDispatcherOptions {
  db: SqliteDatabase;
  allowPrivateNetwork?: boolean | undefined;
  allowHttp?: boolean | undefined;
  skipDnsLookup?: boolean | undefined;
  timeoutMs?: number | undefined;
  maxConcurrentDeliveries?: number | undefined;
  maxQueueSize?: number | undefined;
  logger?:
    Pick<FastifyBaseLogger, 'info' | 'warn' | 'debug' | 'error'> | undefined;
}

export interface WebhookDispatcher {
  dispatch(event: WebhookEventType, data: Record<string, unknown>): void;
  validateTargetUrl(rawUrl: string): Promise<string>;
  close(): Promise<void>;
}

interface QueuedDeliveryJob {
  webhookId: string;
  url: string;
  secret: string | null;
  event: WebhookEventType;
  bodyJson: string;
}

export function createWebhookDispatcher(
  options: WebhookDispatcherOptions,
): WebhookDispatcher {
  const repos = createRepositories(options.db);
  const allowPrivateNetwork = Boolean(options.allowPrivateNetwork);
  const allowHttp = options.allowHttp ?? allowPrivateNetwork;
  const skipDnsLookup = options.skipDnsLookup ?? allowPrivateNetwork;
  const timeoutMs = Math.max(500, options.timeoutMs ?? 5_000);
  const maxConcurrent = Math.max(1, options.maxConcurrentDeliveries ?? 4);
  const maxQueueSize = Math.max(10, options.maxQueueSize ?? 128);
  const logger = options.logger;

  const queue: QueuedDeliveryJob[] = [];
  const inFlight = new Set<Promise<void>>();
  const shutdownController = new AbortController();
  let closed = false;

  async function validateTargetUrl(rawUrl: string): Promise<string> {
    return validateAndResolveExternalUrl(rawUrl, {
      allowHttp,
      allowPrivateNetwork,
      skipDnsLookup,
      label: 'Webhook-Adresse',
    });
  }

  async function deliverJob(job: QueuedDeliveryJob): Promise<void> {
    if (closed) {
      return;
    }

    const timeoutController = new AbortController();
    const timeoutTimer = setTimeout(() => {
      timeoutController.abort();
    }, timeoutMs);
    timeoutTimer.unref();

    const onShutdownAbort = (): void => {
      timeoutController.abort();
    };
    shutdownController.signal.addEventListener('abort', onShutdownAbort, {
      once: true,
    });

    try {
      const safeUrl = await validateTargetUrl(job.url);
      if (closed) {
        return;
      }

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'User-Agent': 'Sonora-Webhook/1.0',
        'X-Sonora-Event': job.event,
        'X-Sonora-Delivery': crypto.randomUUID(),
      };

      if (job.secret) {
        const signature = crypto
          .createHmac('sha256', job.secret)
          .update(job.bodyJson, 'utf8')
          .digest('hex');
        headers['X-Sonora-Signature'] = `sha256=${signature}`;
      }

      const response = await fetch(safeUrl, {
        method: 'POST',
        redirect: 'error',
        headers,
        body: job.bodyJson,
        signal: timeoutController.signal,
      });

      if (!closed) {
        try {
          repos.webhooks.recordDelivery(
            job.webhookId,
            response.status,
            response.ok ? null : `HTTP ${String(response.status)}`,
          );
        } catch {
          // Ignore DB write error if webhook was deleted or DB is closing
        }
      }
    } catch (err) {
      if (!closed) {
        const message =
          err instanceof Error ? err.message : 'Webhook delivery failed';
        try {
          repos.webhooks.recordDelivery(job.webhookId, null, message);
        } catch {
          // Ignore DB write error if webhook was deleted or DB is closing
        }
        logger?.warn(
          { err, webhookId: job.webhookId, event: job.event },
          'Webhook delivery failed',
        );
      }
    } finally {
      clearTimeout(timeoutTimer);
      shutdownController.signal.removeEventListener('abort', onShutdownAbort);
    }
  }

  function pumpQueue(): void {
    while (!closed && inFlight.size < maxConcurrent && queue.length > 0) {
      const nextJob = queue.shift();
      if (!nextJob) {
        break;
      }
      const task = deliverJob(nextJob).finally(() => {
        inFlight.delete(task);
        pumpQueue();
      });
      inFlight.add(task);
    }
  }

  function dispatch(
    event: WebhookEventType,
    data: Record<string, unknown>,
  ): void {
    if (closed) {
      return;
    }

    let targets: Array<{
      webhook: { id: string; url: string };
      secret: string | null;
    }>;
    try {
      targets = repos.webhooks.listEnabledWithSecretsForEvent(event);
    } catch {
      return;
    }

    if (targets.length === 0) {
      return;
    }

    const bodyJson = JSON.stringify({
      event,
      timestamp: new Date().toISOString(),
      data,
    });

    for (const target of targets) {
      if (queue.length >= maxQueueSize) {
        logger?.warn(
          { event, maxQueueSize },
          'Webhook delivery queue full; dropping oldest queued delivery',
        );
        queue.shift();
      }
      queue.push({
        webhookId: target.webhook.id,
        url: target.webhook.url,
        secret: target.secret,
        event,
        bodyJson,
      });
    }

    pumpQueue();
  }

  async function close(): Promise<void> {
    if (closed) {
      return;
    }
    closed = true;
    queue.length = 0;
    shutdownController.abort();
    if (inFlight.size === 0) {
      return;
    }
    await Promise.race([
      Promise.allSettled(Array.from(inFlight)),
      new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 1_000);
        timer.unref();
      }),
    ]);
  }

  return {
    dispatch,
    validateTargetUrl,
    close,
  };
}
