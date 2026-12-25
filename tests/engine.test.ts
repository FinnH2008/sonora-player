import { type ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FromEngine, ToEngine } from '../src/engine/protocol.js';
import { writeSong } from './audio-fixture.js';
import { startSpeaker } from './fake-speaker.js';

/**
 * Prüft den gebauten Kern so, wie ihn die App startet: gleiche Node-Fassung,
 * gleiche Leitung. Vorher `pnpm build`. Mit SONORA_NODE und SONORA_SQLITE laufen
 * auch die ARM-Dateien, etwa unter qemu-aarch64.
 */
const project = path.resolve(import.meta.dirname, '..');
const messages: FromEngine[] = [];
let root: string;
let music: string;
let server: net.Server;
let line: net.Socket;
let kernel: ChildProcess;
let origin: string;
let token: string;

/** Sonora spielt nur auf Geräten im Heimnetz, also braucht auch die Probe eine solche Adresse. */
const homeAddress =
  Object.values(os.networkInterfaces())
    .flatMap((entries) => entries ?? [])
    .find(
      ({ family, internal, address }) =>
        family === 'IPv4' &&
        !internal &&
        /^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(address),
    )?.address ?? '';

function find<T extends FromEngine['type']>(type: T) {
  return messages.filter(
    (message): message is Extract<FromEngine, { type: T }> =>
      message.type === type,
  );
}

function tell(message: ToEngine): void {
  line.write(`${JSON.stringify(message)}\n`);
}

async function call<T>(route: string, method = 'GET', body?: unknown) {
  const response = await fetch(origin + route, {
    method,
    headers: {
      cookie: `sonora_session=${token}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  expect(response.ok, `${route}: ${String(response.status)}`).toBe(true);
  return (await response.json()) as T;
}

interface Tracks {
  items: { id: string; title: string }[];
}

beforeAll(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'sonora-kern-'));
  music = path.join(root, 'Müsik');
  for (const title of ['Eins', 'Zwei']) {
    writeSong(path.join(music, `${title}.wav`), {
      TIT2: title,
      TPE1: 'Die Übung',
      TALB: 'Erstes Album',
    });
  }
  const socket = path.join(root, 'kern.sock');
  server = net.createServer((connection) => {
    line = connection;
    readline.createInterface({ input: connection }).on('line', (text) => {
      messages.push(JSON.parse(text) as FromEngine);
    });
    tell({ type: 'music', folders: [music] });
  });
  await new Promise<void>((resolve) => server.listen(socket, resolve));
  const engine = path.join(project, 'dist/engine');
  kernel = spawn(
    process.env.SONORA_NODE ??
      path.join(project, 'build/node-host/bin/node'),
    [
      path.join(engine, 'index.mjs'),
      path.join(root, 'daten'),
      path.join(project, 'dist/page'),
      path.join(engine, 'migrations'),
      socket,
    ],
    {
      stdio: 'inherit',
      env: {
        ...process.env,
        SONORA_SQLITE:
          process.env.SONORA_SQLITE ??
          path.join(project, 'build/sqlite/host/better_sqlite3.node'),
      },
    },
  );
  await vi.waitFor(() => expect(find('ready')).toHaveLength(1), {
    timeout: 50_000,
  });
  ({ origin = '', token = '' } = find('ready')[0] ?? {});
  await vi.waitFor(
    async () => {
      const { items } = await call<Tracks>('/api/v1/tracks?limit=100');
      expect(items.map(({ title }) => title).sort()).toEqual(['Eins', 'Zwei']);
    },
    { timeout: 20_000, interval: 200 },
  );
}, 110_000);

afterAll(async () => {
  const ended = new Promise((resolve) => kernel.once('exit', resolve));
  line.destroy();
  // Ohne App beendet sich der Kern von selbst.
  expect(await ended).toBe(0);
  server.close();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('Kern', () => {
  it('liefert Oberfläche und Musik nur mit Schlüssel', async () => {
    const page = await fetch(origin);
    expect(await page.text()).toContain('<div id="root">');
    const { items } = await call<Tracks>('/api/v1/tracks');
    const stream = `${origin}/api/stream/${items[0]?.id ?? ''}`;
    expect((await fetch(stream)).status).toBe(401);
    const part = await fetch(stream, {
      headers: { cookie: `sonora_session=${token}`, range: 'bytes=0-3' },
    });
    expect(part.status).toBe(206);
    expect(await part.text()).toBe('RIFF');
  });

  it('meldet neue Musik, wenn Android sie meldet', async () => {
    const before = find('changed').length;
    writeSong(path.join(music, 'Drei.wav'), { TIT2: 'Drei' });
    tell({ type: 'music', folders: [music] });
    await vi.waitFor(
      async () => {
        const { items } = await call<Tracks>('/api/v1/tracks?limit=100');
        expect(items).toHaveLength(3);
        expect(find('changed').length).toBeGreaterThan(before);
      },
      { timeout: 15_000, interval: 200 },
    );
  });

  it('hört erst am Ladekabel in die Titel hinein', async () => {
    const read = () =>
      call<{ status: { analyzedTracks: number } }>(
        '/api/v1/admin/analysis/status',
      );
    expect((await read()).status.analyzedTracks).toBe(0);
    tell({ type: 'charging', value: true });
    await vi.waitFor(
      async () => {
        expect((await read()).status.analyzedTracks).toBe(3);
      },
      { timeout: 20_000, interval: 200 },
    );
  });

  it.runIf(homeAddress)('spielt auf einem Lautsprecher und weckt damit', async () => {
    const speaker = await startSpeaker(homeAddress);
    try {
      const { renderer } = await call<{ renderer: { id: string } }>(
        '/api/v1/upnp/renderers/register',
        'POST',
        { descriptionUrl: speaker.location },
      );
      const { items } = await call<Tracks>('/api/v1/tracks');
      await call(
        `/api/v1/upnp/renderers/${encodeURIComponent(renderer.id)}/cast-queue`,
        'POST',
        { trackIds: items.map(({ id }) => id) },
      );
      await vi.waitFor(() => {
        expect(speaker.played[0]).toMatchObject({ status: 200 });
      });
      expect(speaker.played[0]?.bytes).toBeGreaterThan(1000);

      expect(find('alarm').at(-1)?.at).toBeNull();
      await call('/api/v1/alarms', 'POST', {
        minuteOfDay: 420,
        weekdays: [1, 2, 3, 4, 5],
        timeZone: 'Europe/Berlin',
        source: 'favorites',
        sourceId: null,
        rendererId: renderer.id,
        volume: 40,
        fadeMinutes: 5,
        isEnabled: true,
      });
      // Erst dann weiß Android, wann das Handy wach sein muss.
      await vi.waitFor(
        () => {
          expect(find('alarm').at(-1)?.at).toBeGreaterThan(Date.now());
        },
        { timeout: 5000 },
      );
    } finally {
      speaker.close();
    }
  });

  it.runIf(homeAddress)('lässt aus dem Heimnetz nur Party und Lautsprecher herein', async () => {
    // Der gestellte Wecker hat den Zugang geöffnet.
    const outside = `http://${homeAddress}:${new URL(origin).port}`;
    expect((await fetch(`${outside}/api/v1/tracks`)).status).toBe(403);
    expect((await fetch(outside)).status).toBe(403);
  });
});
