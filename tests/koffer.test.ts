import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { KofferView } from '../src/engine/koffer/view.js';
import { makeSong, PIXEL, writeSong } from './audio-fixture.js';
import { Kernel, type Tracks } from './kernel.js';

/** Zwei Kerne: Einer spielt den Server zu Hause, der andere das Handy. */
const USER = { username: 'finn', password: 'ein-langes-Passwort-7' };
let root: string;
let server: Kernel;
let phone: Kernel;
let place: string;
let card: string;
const ids = new Map<string, string>();
let album = '';
let playlist = '';

const act = (name: string, body: object = {}) =>
  phone.call<KofferView>(`/__koffer/${name}`, 'POST', body);
const look = () => phone.call<KofferView>('/__koffer/state');
const until = (check: () => Promise<void> | void) =>
  vi.waitFor(check, { timeout: 40_000, interval: 250 });
const files = (folder = place) =>
  fs
    .readdirSync(path.join(folder, 'Koffer'), { recursive: true })
    .map(String)
    .filter((name) => /\.\w+$/.test(name) && name !== '.laden')
    .sort();
const startPhone = () =>
  new Kernel(path.join(root, 'h'), [
    {
      type: 'places',
      places: [
        { path: place, name: 'Handyspeicher' },
        { path: card, name: 'SD-Karte' },
      ],
    },
  ]).start();
const id = (title: string) => ids.get(title) ?? '';

/** Der Server kennt nur echte Nutzer, also legt die Probe einen an. */
let asUser: (route: string, method?: string, body?: unknown) => Promise<never>;
const addToPlaylist = (title: string) =>
  asUser(`/api/v1/playlists/${playlist}/tracks`, 'POST', { trackId: id(title) });

beforeAll(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'sonora-koffer-'));
  const music = path.join(root, 'Server');
  for (const [index, title] of ['Straße', 'Übung', 'Finale: Teil 1/2'].entries()) {
    writeSong(path.join(music, 'Album', `${String(index)}.wav`), {
      TIT2: title,
      TPE1: 'Die Übung',
      TALB: 'Großes Album',
      TRCK: String(index + 1),
    });
  }
  fs.writeFileSync(path.join(music, 'Album/cover.png'), PIXEL);
  fs.writeFileSync(path.join(music, 'Album/0.lrc'), '[00:00.10]Erste Zeile\n');
  writeSong(path.join(music, 'Einzeln.wav'), { TIT2: 'Einzeln', TPE1: 'Solo' });
  [place, card] = ['handy', 'karte'].map((name) => path.join(root, name)) as [
    string,
    string,
  ];
  fs.mkdirSync(place);
  fs.mkdirSync(card);
  // Nacheinander, sonst greifen beide nach demselben freien Port.
  server = await new Kernel(path.join(root, 's'), [
    { type: 'music', folders: [music] },
  ]).start();
  phone = await startPhone();
  await until(async () => {
    expect(await server.titles()).toHaveLength(4);
  });
  const { items } = await server.call<Tracks>('/api/v1/tracks?limit=100');
  for (const track of items) ids.set(track.title, track.id);
  const albums = await server.call<Tracks>('/api/v1/albums');
  album = albums.items.find(({ title }) => title === 'Großes Album')?.id ?? '';
  await server.call('/api/admin/users', 'POST', { ...USER, roleName: 'user' });
  const login = await server.call<{ sessionToken: string }>(
    '/api/auth/login',
    'POST',
    USER,
  );
  asUser = async (route, method = 'GET', body) => {
    const response = await fetch(server.origin + route, {
      method,
      headers: {
        'x-sonora-session': login.sessionToken,
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    expect(response.ok, route).toBe(true);
    return (await response.json()) as never;
  };
  const created: { playlist: { id: string } } = await asUser(
    '/api/v1/playlists',
    'POST',
    { name: 'Fürs Rad' },
  );
  playlist = created.playlist.id;
  for (const title of ['Übung', 'Einzeln']) await addToPlaylist(title);
}, 110_000);

afterAll(async () => {
  await Promise.all([server.stop(), phone.stop()]);
  fs.rmSync(root, { recursive: true, force: true });
});

describe('Koffer', () => {
  it('meldet sich am Server an und behält kein Passwort', async () => {
    expect((await look()).status).toBe('signed-out');
    const wrong = await phone.ask('/__koffer/sign-in', 'POST', {
      address: server.origin,
      ...USER,
      password: 'falsch',
    });
    expect(wrong.status).toBe(401);
    expect(await wrong.json()).toEqual({
      message: 'Name oder Passwort stimmt nicht.',
    });

    const view = await act('sign-in', { address: server.origin, ...USER });
    expect(view).toMatchObject({
      status: 'done',
      login: { origin: server.origin, username: 'finn' },
    });
    expect(JSON.stringify(view)).not.toContain('key');
    const file = path.join(root, 'h/daten/koffer.json');
    await until(() => {
      expect(fs.readFileSync(file, 'utf8')).toContain('"finn"');
    });
    expect(fs.readFileSync(file, 'utf8')).not.toContain(USER.password);
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });

  it('antwortet nur der App und zeigt vom Server nur Musik', async () => {
    const state = `${phone.origin}/__koffer/state`;
    expect((await fetch(state)).status).toBe(401);
    const found = await phone.call<{ albums: { id: string }[] }>(
      '/__koffer/server/api/v1/search?q=Gro%C3%9Fes',
    );
    expect(found.albums[0]?.id).toBe(album);
    const cover = await phone.ask(`/__koffer/server/api/v1/cover/${album}`);
    expect(cover.headers.get('content-type')).toMatch(/^image\//);
    const other = await phone.ask('/__koffer/server/api/auth/api-keys');
    expect(other.status).toBe(404);
  });

  it('packt ein Album samt Cover und Songtext ein', async () => {
    await act('pack', { kind: 'album', id: album });
    await until(async () => {
      expect(await phone.titles()).toEqual([
        'Finale: Teil 1/2',
        'Straße',
        'Übung',
      ]);
    });
    expect(files()).toEqual([
      '.nomedia',
      'Die Übung/Großes Album/01 Straße.lrc',
      'Die Übung/Großes Album/01 Straße.wav',
      'Die Übung/Großes Album/02 Übung.wav',
      'Die Übung/Großes Album/03 Finale_ Teil 1_2.wav',
      'Die Übung/Großes Album/cover.png',
    ]);
    // Das Original, Byte für Byte.
    expect(
      fs.readFileSync(path.join(place, 'Koffer/Die Übung/Großes Album/02 Übung.wav')),
    ).toEqual(fs.readFileSync(path.join(root, 'Server/Album/1.wav')));
    const { packs, bytes } = await look();
    expect(packs).toMatchObject([
      { title: 'Großes Album', done: 3, total: 3, failed: 0 },
    ]);
    expect(bytes).toBeGreaterThan(40_000);
    expect(packs[0]?.localCoverId).toBeTruthy();
    expect(phone.find('loading').map(({ left }) => left)).toContain(3);
    expect(phone.find('loading').at(-1)?.left).toBeNull();
  });

  it('legt Playlists und Favoriten an und gleicht sie ab', async () => {
    await asUser('/api/v1/favorites', 'POST', {
      entityType: 'track',
      entityId: id('Straße'),
    });
    await act('pack', { kind: 'playlist', id: playlist });
    await act('pack', { kind: 'favorites', id: 'favorites' });
    const read = async () => {
      const { playlists } = await phone.call<{
        playlists: { id: string; name: string }[];
      }>('/api/v1/playlists');
      expect(playlists).toHaveLength(1);
      const { entries } = await phone.call<{
        entries: { track: { title: string } }[];
      }>(`/api/v1/playlists/${playlists[0]?.id ?? ''}`);
      const { tracks } = await phone.call<{ tracks: { title: string }[] }>(
        '/api/v1/favorites',
      );
      return {
        name: playlists[0]?.name,
        songs: entries.map(({ track }) => track.title),
        stars: tracks.map(({ title }) => title),
      };
    };
    await until(async () => {
      expect(await read()).toEqual({
        name: 'Fürs Rad',
        songs: ['Übung', 'Einzeln'],
        stars: ['Straße'],
      });
    });

    await addToPlaylist('Straße');
    await asUser(`/api/v1/playlists/${playlist}`, 'PATCH', { name: 'Zur Arbeit' });
    await asUser(`/api/v1/favorites/track/${id('Straße')}`, 'DELETE');
    await act('retry');
    await until(async () => {
      expect(await read()).toEqual({
        name: 'Zur Arbeit',
        songs: ['Übung', 'Einzeln', 'Straße'],
        stars: [],
      });
    });
  });

  it('wartet ohne WLAN und spart auf Wunsch Platz, auch auf der SD-Karte', async () => {
    const extra = path.join(root, 'Server/Neu.wav');
    fs.writeFileSync(
      extra,
      makeSong({ TIT2: 'Neu', TPE1: 'Solo', TALB: 'Später' }, { seconds: 4 }),
    );
    server.tell({ type: 'music', folders: [path.join(root, 'Server')] });
    await until(async () => {
      expect(await server.titles()).toContain('Neu');
    });
    const { tracks } = await server.call<{ tracks: { id: string }[] }>(
      '/api/v1/search?q=Neu',
    );
    phone.tell({ type: 'network', isFree: false });
    await act('options', { isCompact: true, place: card });
    await act('pack', { kind: 'track', id: tracks[0]?.id });
    expect(await look()).toMatchObject({ status: 'no-wifi', left: 1 });

    phone.tell({ type: 'network', isFree: true });
    await until(async () => {
      expect(await phone.titles()).toContain('Neu');
    });
    const file = path.join(card, 'Koffer/Solo/Später/Neu.opus');
    const { streams } = JSON.parse(
      execFileSync('ffprobe', [
        ...['-v', 'error', '-show_streams', '-of', 'json'],
        file,
      ]).toString(),
    ) as { streams: { codec_name: string; tags: Record<string, string> }[] };
    expect(streams[0]?.codec_name).toBe('opus');
    expect(streams[0]?.tags).toMatchObject({ title: 'Neu', album: 'Später' });
    expect(fs.statSync(file).size).toBeLessThan(fs.statSync(extra).size * 3);
    await act('options', { isCompact: false, place });
  });

  it('übersteht einen Neustart und spielt ohne Server', async () => {
    await phone.stop();
    const file = path.join(place, 'Koffer/Die Übung/Großes Album/02 Übung.wav');
    fs.rmSync(file);
    phone = await startPhone();
    // Was fehlt, holt er sich wieder.
    await until(() => {
      expect(fs.existsSync(file)).toBe(true);
    });
    await until(async () => {
      expect(await look()).toMatchObject({ status: 'done', left: 0 });
      expect(await phone.titles()).toHaveLength(5);
    });
  });

  it('packt nur aus, was sonst nirgends steckt', async () => {
    await act('unpack', { kind: 'album', id: album });
    // „Straße“ und „Übung“ stehen noch in der Playlist.
    await until(async () => {
      expect(await phone.titles()).toEqual(['Einzeln', 'Neu', 'Straße', 'Übung']);
    });
    await act('unpack', { kind: 'playlist', id: playlist });
    await until(async () => {
      expect(await phone.titles()).toEqual(['Neu']);
    });
    expect(files()).toEqual(['.nomedia']);
    const { playlists } = await phone.call<{ playlists: unknown[] }>(
      '/api/v1/playlists',
    );
    expect(playlists).toEqual([]);
  });

  it('merkt einen widerrufenen Zugang und lässt die Musik da', async () => {
    const { apiKeys }: { apiKeys: { id: string }[] } =
      await asUser('/api/auth/api-keys');
    expect(apiKeys).toHaveLength(1);
    await asUser(`/api/auth/api-keys/${apiKeys[0]?.id ?? ''}`, 'DELETE');
    const refused = await phone.ask('/__koffer/pack', 'POST', {
      kind: 'album',
      id: album,
    });
    expect(refused.status).toBe(401);
    expect((await look()).status).toBe('signed-out');
    expect(await phone.titles()).toEqual(['Neu']);
  });
});
