import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { writeSong } from './audio-fixture.js';
import { startSpeaker } from './fake-speaker.js';
import { Kernel, type Tracks } from './kernel.js';

let root: string;
let music: string;
let kernel: Kernel;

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
  kernel = await new Kernel(root, [{ type: 'music', folders: [music] }]).start();
  await vi.waitFor(
    async () => {
      expect(await kernel.titles()).toEqual(['Eins', 'Zwei']);
    },
    { timeout: 20_000, interval: 200 },
  );
}, 110_000);

afterAll(async () => {
  await kernel.stop();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('Kern', () => {
  it('liefert Oberfläche und Musik nur mit Schlüssel', async () => {
    const page = await fetch(kernel.origin);
    expect(await page.text()).toContain('<div id="root">');
    const { items } = await kernel.call<Tracks>('/api/v1/tracks');
    const stream = `${kernel.origin}/api/stream/${items[0]?.id ?? ''}`;
    expect((await fetch(stream)).status).toBe(401);
    const part = await fetch(stream, {
      headers: { cookie: `sonora_session=${kernel.token}`, range: 'bytes=0-3' },
    });
    expect(part.status).toBe(206);
    expect(await part.text()).toBe('RIFF');
  });

  it('meldet neue Musik, wenn Android sie meldet', async () => {
    const before = kernel.find('changed').length;
    writeSong(path.join(music, 'Drei.wav'), { TIT2: 'Drei' });
    kernel.tell({ type: 'music', folders: [music] });
    await vi.waitFor(
      async () => {
        const { items } = await kernel.call<Tracks>('/api/v1/tracks?limit=100');
        expect(items).toHaveLength(3);
        expect(kernel.find('changed').length).toBeGreaterThan(before);
      },
      { timeout: 15_000, interval: 200 },
    );
  });

  it('hört erst am Ladekabel in die Titel hinein', async () => {
    const read = () =>
      kernel.call<{ status: { analyzedTracks: number } }>(
        '/api/v1/admin/analysis/status',
      );
    expect((await read()).status.analyzedTracks).toBe(0);
    kernel.tell({ type: 'charging', value: true });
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
      const { renderer } = await kernel.call<{ renderer: { id: string } }>(
        '/api/v1/upnp/renderers/register',
        'POST',
        { descriptionUrl: speaker.location },
      );
      const { items } = await kernel.call<Tracks>('/api/v1/tracks');
      await kernel.call(
        `/api/v1/upnp/renderers/${encodeURIComponent(renderer.id)}/cast-queue`,
        'POST',
        { trackIds: items.map(({ id }) => id) },
      );
      await vi.waitFor(() => {
        expect(speaker.played[0]).toMatchObject({ status: 200 });
      });
      expect(speaker.played[0]?.bytes).toBeGreaterThan(1000);

      expect(kernel.find('alarm').at(-1)?.at).toBeNull();
      await kernel.call('/api/v1/alarms', 'POST', {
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
          expect(kernel.find('alarm').at(-1)?.at).toBeGreaterThan(Date.now());
        },
        { timeout: 5000 },
      );
    } finally {
      speaker.close();
    }
  });

  it.runIf(homeAddress)('lässt aus dem Heimnetz nur Party und Lautsprecher herein', async () => {
    // Der gestellte Wecker hat den Zugang geöffnet.
    const outside = `http://${homeAddress}:${new URL(kernel.origin).port}`;
    expect((await fetch(`${outside}/api/v1/tracks`)).status).toBe(403);
    expect((await fetch(outside)).status).toBe(403);
    expect((await fetch(`${outside}/__koffer/state`)).status).toBe(403);
  });
});
