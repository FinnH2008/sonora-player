import { createPrivateKey, X509Certificate } from 'node:crypto';
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { type EnvConfig, UpstreamError, ValidationError } from '@sonora/core';
import type { SonoraRepositories } from '@sonora/db';
import type { FastifyBaseLogger } from 'fastify';
import { z } from 'zod';
import {
  createHomeAuthority,
  createServerCertificate,
  isHomeHost,
  type IssuedCertificate,
} from './certificate.js';

/** Changing this setting must also start or stop the listener. */
export const LAN_HTTPS_SETTING_KEY = 'network.lan_https';

const LanHttpsSettingSchema = z.object({
  enabled: z.boolean(),
  hosts: z.array(z.string()).default([]),
});
type LanHttpsSetting = z.infer<typeof LanHttpsSettingSchema>;

/** Apple devices reject server certificates that live longer than 825 days. */
const SERVER_CERT_DAYS = 397;
const RENEW_BEFORE_MS = 30 * 86_400_000;
const CHECK_INTERVAL_MS = 6 * 3_600_000;
const MAX_EXTRA_HOSTS = 8;

export interface LanHttpsStatus {
  /** False when LAN_HTTPS_PORT=0 switches the feature off. */
  available: boolean;
  enabled: boolean;
  /** Set while the secure address answers. */
  port: number | null;
  /** Addresses the certificate covers, without localhost. */
  hosts: string[];
}

export interface LanHttpsController {
  getStatus(): LanHttpsStatus;
  /** Port of the running listener; safe to tell anyone who can reach us. */
  getPort(): number | null;
  setEnabled(
    enabled: boolean,
    options: { requestHost?: string | undefined; userId?: string | undefined },
  ): Promise<LanHttpsStatus>;
  /** DER bytes a phone installs to stop warning; null before first use. */
  getAuthorityCertificate(): Buffer | null;
  /** True if the request came in through our own certificate. */
  isOwnConnection(request: IncomingMessage): boolean;
  startIfEnabled(): Promise<void>;
  close(): Promise<void>;
}

function readIfPresent(file: string): string | null {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
}

export function createLanHttps(params: {
  config: EnvConfig;
  repos: SonoraRepositories;
  handler: (request: IncomingMessage, response: ServerResponse) => void;
  logger: Pick<FastifyBaseLogger, 'info' | 'warn'>;
  now?: () => Date;
}): LanHttpsController {
  const { config, repos, handler, logger } = params;
  const now = params.now ?? (() => new Date());
  const directory =
    config.DATABASE_PATH === ':memory:'
      ? null
      : path.join(path.dirname(path.resolve(config.DATABASE_PATH)), 'tls');
  const memory = new Map<string, string>();
  const ownSockets = new WeakSet<object>();
  let server: https.Server | null = null;
  let activeHosts: string[] = [];
  let activeUntil = 0;
  let timer: NodeJS.Timeout | null = null;
  let queue: Promise<unknown> = Promise.resolve();

  const read = (file: string): string | null =>
    directory
      ? readIfPresent(path.join(directory, file))
      : (memory.get(file) ?? null);
  const write = (file: string, content: string): void => {
    if (!directory) {
      memory.set(file, content);
      return;
    }
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const target = path.join(directory, file);
    fs.writeFileSync(`${target}.tmp`, content, { mode: 0o600 });
    fs.renameSync(`${target}.tmp`, target);
  };

  const readSetting = (): LanHttpsSetting => {
    const stored = repos.settings
      .listSettings()
      .find((setting) => setting.key === LAN_HTTPS_SETTING_KEY);
    const parsed = LanHttpsSettingSchema.safeParse(stored?.value);
    return parsed.success ? parsed.data : { enabled: false, hosts: [] };
  };

  const loadPair = (file: string): IssuedCertificate | null => {
    const raw = read(file);
    if (!raw) return null;
    const certificatePem =
      /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----\n?/.exec(
        raw,
      )?.[0];
    const privateKeyPem =
      /-----BEGIN PRIVATE KEY-----[\s\S]+?-----END PRIVATE KEY-----\n?/.exec(
        raw,
      )?.[0];
    try {
      if (!certificatePem || !privateKeyPem) return null;
      const certificate = new X509Certificate(certificatePem);
      if (!certificate.checkPrivateKey(createPrivateKey(privateKeyPem))) {
        return null;
      }
      return { certificatePem, privateKeyPem };
    } catch {
      return null;
    }
  };

  const loadAuthority = (): IssuedCertificate => {
    const known = loadPair('authority.pem');
    if (
      known &&
      new X509Certificate(known.certificatePem).validToDate.getTime() >
        now().getTime() + SERVER_CERT_DAYS * 86_400_000
    ) {
      return known;
    }
    const created = createHomeAuthority(`${config.APP_NAME} Heimnetz`, now());
    write('authority.pem', created.certificatePem + created.privateKeyPem);
    return created;
  };

  const findHosts = (setting: LanHttpsSetting): string[] => {
    const found = new Set<string>();
    for (const addresses of Object.values(os.networkInterfaces())) {
      for (const address of addresses ?? []) {
        if (address.family === 'IPv4' && !address.internal) {
          found.add(address.address);
        }
      }
    }
    if (config.DLNA_ADVERTISE_HOST) found.add(config.DLNA_ADVERTISE_HOST);
    for (const host of setting.hosts) found.add(host);
    const hostname = os.hostname().toLowerCase();
    found.add(hostname.includes('.') ? hostname : `${hostname}.local`);
    return [...found].filter(isHomeHost).sort();
  };

  const loadServerPair = (hosts: readonly string[]): IssuedCertificate => {
    const authority = loadAuthority();
    const authorityCert = new X509Certificate(authority.certificatePem);
    const wanted = ['localhost', '127.0.0.1', ...hosts];
    const known = loadPair('server.pem');
    if (known) {
      const cert = new X509Certificate(known.certificatePem);
      const isFresh =
        cert.validToDate.getTime() > now().getTime() + RENEW_BEFORE_MS;
      const covers = wanted.every((host) =>
        /^[\d.]+$/.test(host) ? cert.checkIP(host) : cert.checkHost(host),
      );
      if (isFresh && covers && cert.verify(authorityCert.publicKey)) {
        return known;
      }
    }
    const created = createServerCertificate({
      commonName: `${config.APP_NAME} Server`,
      hosts: wanted,
      authority: {
        name: authorityCert.subject.replace(/^CN=/, ''),
        key: createPrivateKey(authority.privateKeyPem),
        publicKey: authorityCert.publicKey,
      },
      now: now(),
      validDays: SERVER_CERT_DAYS,
    });
    write('server.pem', created.certificatePem + created.privateKeyPem);
    return created;
  };

  const tlsOptions = (pair: IssuedCertificate) => ({
    key: pair.privateKeyPem,
    cert: pair.certificatePem,
    minVersion: 'TLSv1.2' as const,
  });

  const remember = (hosts: string[], pair: IssuedCertificate): void => {
    activeHosts = hosts;
    activeUntil = new X509Certificate(
      pair.certificatePem,
    ).validToDate.getTime();
  };

  /** New address from the router, or a certificate about to expire. */
  const refresh = (): void => {
    if (!server) return;
    try {
      const hosts = findHosts(readSetting());
      const isCurrent =
        hosts.every((host) => activeHosts.includes(host)) &&
        activeUntil > now().getTime() + RENEW_BEFORE_MS;
      if (isCurrent) return;
      const pair = loadServerPair(hosts);
      server.setSecureContext(tlsOptions(pair));
      remember(hosts, pair);
      logger.info({ hosts }, 'Renewed the home network certificate');
    } catch (err) {
      logger.warn({ err }, 'Could not renew the home network certificate');
    }
  };

  const listen = async (): Promise<void> => {
    if (server || config.LAN_HTTPS_PORT === 0) return;
    const hosts = findHosts(readSetting());
    const pair = loadServerPair(hosts);
    const next = https.createServer(tlsOptions(pair), handler);
    next.on('secureConnection', (socket) => {
      ownSockets.add(socket);
    });
    await new Promise<void>((resolve, reject) => {
      next.once('error', reject);
      next.listen(config.LAN_HTTPS_PORT, config.HOST, () => {
        next.off('error', reject);
        resolve();
      });
    });
    next.on('error', (err) => {
      logger.warn({ err }, 'Home network HTTPS listener failed');
    });
    server = next;
    remember(hosts, pair);
    timer = setInterval(refresh, CHECK_INTERVAL_MS);
    timer.unref();
    logger.info(
      { port: config.LAN_HTTPS_PORT, hosts },
      'Home network HTTPS is listening',
    );
  };

  const stop = async (): Promise<void> => {
    if (timer) clearInterval(timer);
    timer = null;
    const current = server;
    server = null;
    if (!current) return;
    await new Promise<void>((resolve) => {
      current.close(() => {
        resolve();
      });
      // Music and party streams would otherwise hold it open for hours.
      current.closeAllConnections();
    });
  };

  const inOrder = <T>(task: () => Promise<T>): Promise<T> => {
    const next = queue.then(task, task);
    queue = next.catch(() => undefined);
    return next;
  };

  const getPort = (): number | null => {
    const address = server?.address();
    return address && typeof address === 'object' ? address.port : null;
  };

  const getStatus = (): LanHttpsStatus => ({
    available: config.LAN_HTTPS_PORT !== 0,
    enabled: readSetting().enabled,
    port: getPort(),
    hosts: server ? activeHosts : [],
  });

  return {
    getStatus,
    getPort,
    setEnabled: (enabled, { requestHost, userId }) =>
      inOrder(async () => {
        if (config.LAN_HTTPS_PORT === 0) {
          throw new ValidationError(
            'Die sichere Adresse ist auf diesem Server abgeschaltet (LAN_HTTPS_PORT=0).',
          );
        }
        const before = readSetting();
        const host = requestHost?.toLowerCase() ?? '';
        // In Docker's bridge network only the browser knows the real address.
        const hosts =
          enabled && isHomeHost(host) && host !== 'localhost'
            ? [...before.hosts.filter((known) => known !== host), host].slice(
                -MAX_EXTRA_HOSTS,
              )
            : before.hosts;
        const save = (value: LanHttpsSetting) => {
          repos.settings.setSetting(LAN_HTTPS_SETTING_KEY, value, userId);
        };
        save({ enabled, hosts });
        if (!enabled) {
          await stop();
          return getStatus();
        }
        try {
          await listen();
          refresh();
        } catch (err) {
          save(before);
          logger.warn({ err }, 'Could not start home network HTTPS');
          throw new UpstreamError(
            (err as NodeJS.ErrnoException).code === 'EADDRINUSE'
              ? `Port ${String(config.LAN_HTTPS_PORT)} ist auf dem Server schon belegt. Stell mit LAN_HTTPS_PORT einen anderen ein.`
              : 'Die sichere Adresse ließ sich nicht starten. Näheres steht im Protokoll des Servers.',
          );
        }
        return getStatus();
      }),
    getAuthorityCertificate: () => {
      const pair = loadPair('authority.pem');
      return pair ? new X509Certificate(pair.certificatePem).raw : null;
    },
    isOwnConnection: (request) => ownSockets.has(request.socket),
    startIfEnabled: () =>
      inOrder(async () => {
        if (!readSetting().enabled) return;
        try {
          await listen();
        } catch (err) {
          // Plain HTTP keeps working, so the server must not fail over this.
          logger.warn({ err }, 'Could not start home network HTTPS');
        }
      }),
    close: () => inOrder(stop),
  };
}
