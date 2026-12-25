import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import type {
  IncomingMessage,
  RequestListener,
  ServerResponse,
} from 'node:http';
import net, { type AddressInfo } from 'node:net';
import path from 'node:path';
import { parseEnvConfig } from '@sonora/core';
import {
  generateSessionToken,
  hashPasswordArgon2id,
} from '../../vendor/sonora/server/src/crypto.js';
import {
  type SonoraRuntime,
  startSonora,
} from '../../vendor/sonora/server/src/runtime.js';
import { addFolder } from './folders.js';
import { Koffer } from './koffer/koffer.js';
import { KOFFER, kofferRoutes } from './koffer/routes.js';
import { HomeNetwork } from './home-network.js';
import { playable } from './playable.js';
import type { FromEngine } from './protocol.js';

/** Dieselbe Nummer bei jedem Start, damit Lautsprecher die App wiederfinden. */
const FIRST_PORT = 47_600;
const PORTS = 20;
const YEAR_MS = 365 * 24 * 60 * 60_000;
const LOOK_EVERY_MS = 1500;
/** Verpackungen, die Chromium nicht öffnet. */
const CONVERTED = new Set([
  'AIFF',
  'ALAC',
  'APE',
  'DFF',
  'DSD',
  'DSF',
  'WAVPACK',
  'WMA',
]);
/** Party, Lautsprecher und Wecker kommen aus dem Heimnetz zurück. */
const NEEDS_HOME = /^\/api\/v1\/(?:jams|upnp|alarms|admin\/dlna)(?:\/|$)/;
const SCAN_ATTEMPTS = 3;

function isFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once('error', () => {
      resolve(false);
    });
    probe.listen(port, '127.0.0.1', () => {
      probe.close(() => {
        resolve(true);
      });
    });
  });
}

async function findPort(): Promise<number> {
  for (let port = FIRST_PORT; port < FIRST_PORT + PORTS; port += 1) {
    if (await isFree(port)) return port;
  }
  return 0;
}

/** Ein Konto gibt es nur, weil Sonora eines erwartet. Niemand meldet sich an. */
function signIn({ db, repos }: SonoraRuntime): {
  token: string;
  ownerId: string;
} {
  const owner =
    repos.users.listUsers().find(({ roleName }) => roleName === 'admin') ??
    repos.users.createUser({
      username: 'Ich',
      passwordHash: hashPasswordArgon2id(randomBytes(32).toString('hex')),
      roleName: 'admin',
    });
  repos.settings.setSetting('setup.locked', true, owner.id);
  const { rawToken, tokenHash } = generateSessionToken();
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(owner.id);
  repos.sessions.createSession({
    userId: owner.id,
    tokenHash,
    expiresAt: new Date(Date.now() + YEAR_MS).toISOString(),
  });
  return { token: rawToken, ownerId: owner.id };
}

export interface EngineOptions {
  /** Hier liegen Datenbank, Cover und umgewandelte Titel. */
  directory: string;
  /** Die gebaute Oberfläche: für die App selbst und für Party-Gäste. */
  page: string;
  migrations: string;
}

export interface Engine {
  origin: string;
  token: string;
  /** Nimmt neue Ordner auf und liest alles neu ein. */
  readMusic: (folders: readonly string[]) => void;
  setCharging: (value: boolean) => Promise<void>;
  koffer: Koffer;
  close: () => Promise<void>;
}

/** Startet Sonora auf dem Handy: derselbe Kern wie auf einem Server. */
export async function startEngine(
  options: EngineOptions,
  send: (message: FromEngine) => void,
): Promise<Engine> {
  const { directory } = options;
  fs.mkdirSync(directory, { recursive: true });
  const inside = (name: string) => path.join(directory, name);
  const runtime = await startSonora(
    {
      ...parseEnvConfig({
        NODE_ENV: 'production',
        HOST: '127.0.0.1',
        LOG_LEVEL: 'warn',
        ALLOW_INSECURE_LAN_COOKIES: 'true',
        AUTO_CREATE_DEFAULT_LIBRARY: 'false',
        // Erst am Ladekabel, siehe setCharging.
        AUDIO_ANALYSIS_ENABLED: 'false',
        DATABASE_PATH: inside('sonora.db'),
        MEDIA_ROOT: directory,
        COVER_CACHE_DIR: inside('covers'),
        TRANSCODE_CACHE_DIR: inside('umgewandelt'),
        RENDER_CACHE_DIR: inside('gefiltert'),
      }),
      PORT: await findPort(),
    },
    { staticDir: options.page, migrationsDir: options.migrations },
  );
  const { app, db, repos } = runtime;
  const { port } = app.server.address() as AddressInfo;
  const { token, ownerId } = signIn(runtime);
  const home = new HomeNetwork(app);

  const scan = async (libraryId: string): Promise<void> => {
    for (let attempt = 1; ; attempt += 1) {
      try {
        await runtime.scanLibrary(libraryId);
        return;
      } catch (error) {
        console.warn('Einlesen fehlgeschlagen:', error);
        if (attempt === SCAN_ATTEMPTS) return;
        await new Promise((resolve) => setTimeout(resolve, 5000 * attempt));
      }
    }
  };

  const koffer = new Koffer({
    runtime,
    ownerId,
    file: inside('koffer.json'),
    scan,
    send,
  });
  const answerKoffer = kofferRoutes(koffer, token);

  // Lautsprecher und Gäste brauchen einen Zugang von außen. Er geht auf, sobald
  // eine Party, ein Wecker oder eine Wiedergabe im Heimnetz ihn verlangt.
  const needsHome = db.prepare<[], { found: number }>(
    `SELECT 1 AS found FROM jam_sessions WHERE status = 'active'
     UNION SELECT 1 FROM alarms WHERE is_enabled = 1
     UNION SELECT 1 FROM settings
     WHERE key = 'dlna.enabled' AND value_json = 'true'`,
  );
  const changes = db.prepare<[], { count: number }>(
    'SELECT total_changes() AS count',
  );
  const music = db.prepare<[], { state: string }>(
    `SELECT (SELECT COUNT(*) || '|' || COALESCE(MAX(updated_at), '')
             FROM tracks WHERE deleted_at IS NULL) || '|' ||
            (SELECT COUNT(*) || '|' || COALESCE(MAX(updated_at), '')
             FROM albums) AS state`,
  );
  const isAnalysisOff = db.prepare<[], { found: number }>(
    `SELECT 1 AS found FROM settings
     WHERE key = 'analysis.enabled' AND value_json = 'false'`,
  );
  const container = db.prepare<[string], { container: string | null }>(
    'SELECT container FROM tracks WHERE id = ?',
  );
  const needsConversion = (trackId: string): boolean =>
    CONVERTED.has(
      container.get(decodeURIComponent(trackId))?.container?.toUpperCase() ??
        '',
    );
  const nextAlarm = db.prepare<[], { at: string | null }>(
    'SELECT MIN(next_run_at) AS at FROM alarms WHERE is_enabled = 1',
  );
  let isCharging = false;
  const analyze = async (isOn: boolean): Promise<void> => {
    // In der Verwaltung ausgeschaltet bleibt ausgeschaltet.
    if (isOn && isAnalysisOff.get()) return;
    const { statusCode, body } = await app.inject({
      method: 'POST',
      url: `/api/v1/admin/analysis/${isOn ? 'start' : 'pause'}`,
      headers: { 'x-sonora-session': token },
      payload: {},
    });
    if (statusCode >= 300) console.warn('Klanganalyse:', statusCode, body);
  };
  let seenChanges = -1;
  let seenMusic = music.get()?.state;
  let seenAlarm: number | null | undefined;
  const look = (): void => {
    const count = changes.get()?.count ?? 0;
    if (count === seenChanges) return;
    seenChanges = count;
    if (needsHome.get()) void home.open();
    const state = music.get()?.state;
    if (state !== seenMusic) {
      send({ type: 'changed' });
      if (isCharging) void analyze(true);
    }
    seenMusic = state;
    const text = nextAlarm.get()?.at;
    const at = text ? Date.parse(text) : null;
    if (at !== seenAlarm) send({ type: 'alarm', at });
    seenAlarm = at;
  };
  look();
  const timer = setInterval(() => {
    try {
      look();
    } catch (error) {
      console.warn('Stand nicht lesbar:', error);
    }
  }, LOOK_EVERY_MS);
  // Nach dem Start nimmt Sonora keine Adressen und Haken mehr an, also davor.
  const answerSonora = app.server.listeners('request') as RequestListener[];
  app.server.removeAllListeners('request');
  app.server.on('request', (request: IncomingMessage, response: ServerResponse) => {
    const { method, url = '' } = request;
    if (url.startsWith(KOFFER)) {
      answerKoffer(request, response);
      return;
    }
    // Lautsprecher holen sich den Titel gleich nach dem Befehl selbst ab.
    if (method !== 'GET' && NEEDS_HOME.test(url)) void home.open();
    const trackId = /^\/api\/stream\/([^/?]+)/.exec(url)?.[1];
    if (trackId && needsConversion(trackId)) request.url = playable(url);
    for (const answer of answerSonora) answer(request, response);
  });

  return {
    origin: `http://127.0.0.1:${String(port)}`,
    token,
    readMusic: (folders) => {
      for (const folder of folders) {
        try {
          addFolder(runtime, folder);
        } catch (error) {
          console.warn('Ordner nicht übernommen:', folder, error);
        }
      }
      runtime.librarySync.refresh();
      for (const { id } of repos.libraries.listEnabledLibraries()) void scan(id);
    },
    setCharging: (value) => {
      isCharging = value;
      return analyze(value);
    },
    koffer,
    close: async () => {
      clearInterval(timer);
      home.close();
      koffer.close();
      await runtime.close();
    },
  };
}
