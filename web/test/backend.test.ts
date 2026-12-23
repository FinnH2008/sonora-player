import * as core from '@sonora/core';
import { beforeEach, expect, test } from 'vitest';
import { Backend, emptyState, parseLyrics } from '../src/backend';
import { Library, type NativeTrack } from '../src/library';

const song = (id: number, extra: Partial<NativeTrack> = {}): NativeTrack => ({
  id, title: `Titel ${id}`, artist: 'Die Beispiele', albumArtist: '', album: 'Erste Platte', albumId: '1',
  durationMs: 200_000, number: 1000 + id, year: 1994, path: `/storage/ABCD/Music/Rock/Erste/${id}.mp3`, size: 5_000_000,
  mime: 'audio/mpeg', addedSec: 1_700_000_000 + id, modifiedSec: 1_700_000_000, genre: 'Rock', ...extra,
});
const songs = [
  song(2), song(1),
  song(3, { artist: '', album: '', albumId: '2', year: 0, genre: '', path: '/storage/ABCD/Music/Lose/3.flac', mime: 'audio/flac' }),
  song(4, { artist: 'Ärzte', album: 'Sampler', albumId: '3', year: 2005, path: '/storage/ABCD/Music/Rock/Mix/4.m4a' }),
  song(5, { artist: 'Zebra', album: 'Sampler', albumId: '3', year: 2005, path: '/storage/ABCD/Music/Rock/Mix/5.ogg' }),
];

let backend: Backend;
let saves = 0;
beforeEach(() => { saves = 0; backend = new Backend(new Library(songs), emptyState(), () => { saves++; }); });

async function call(method: string, path: string, body?: unknown): Promise<any> {
  const reply = await backend.handle(method, new URL(path, 'https://sonora.test'), body);
  expect(reply.status, `${method} ${path}: ${JSON.stringify(reply.body)}`).toBe(200);
  return JSON.parse(JSON.stringify(reply.body));
}
const get = (path: string) => call('GET', `/api/v1/${path}`);

const schemas: [string, keyof typeof core][] = [
  ['artists/art-die%20beispiele', 'ArtistDetailResponseSchema'], ['artists/art-die%20beispiele/similar', 'SimilarArtistsResponseSchema'],
  ['artists/art-die%20beispiele/radio', 'ArtistRadioResponseSchema'], ['albums/alb-3', 'AlbumDetailResponseSchema'],
  ['albums/alb-1/radio', 'AlbumRadioResponseSchema'], ['tracks/trk-1', 'TrackDetailResponseSchema'],
  ['tracks/trk-1/similar', 'SimilarTracksResponseSchema'], ['tracks/trk-1/radio', 'TrackRadioResponseSchema'],
  ['tracks/trk-1/lyrics', 'TrackLyricsResponseSchema'], ['genres/gen-rock/radio', 'GenreRadioResponseSchema'],
  ['radio/decade/1990', 'DecadeRadioResponseSchema'], ['search?q=beispiele', 'SearchResponseSchema'],
  ['discover/hubs', 'DiscoveryHubsResponseSchema'], ['favorites', 'FavoritesResponseSchema'], ['ratings', 'UserRatingsResponseSchema'],
  ['history', 'PlayHistoryResponseSchema'], ['player/state', 'UserPlayQueueStateSchema'], ['stats?range=all', 'ListeningStatsResponseSchema'],
  ['folders', 'FolderBrowseResponseSchema'], ['folders?path=Rock', 'FolderBrowseResponseSchema'], ['codecs', 'CodecsListResponseSchema'],
  ['audio-presets', 'AudioPresetsListResponseSchema'], ['galaxy', 'GalaxyResponseSchema'], ['alarms', 'AlarmsResponseSchema'],
  ['jams', 'JamSessionsListResponseSchema'], ['radio-stations', 'InternetRadioStationsListResponseSchema'],
  ['upnp/renderers', 'UpnpRenderersListResponseSchema'], ['scrobbling/status', 'ScrobbleStatusResponseSchema'],
  ['ai-playlists/status', 'AiPlaylistsStatusResponseSchema'], ['library/ingest-status', 'EnrichmentStatusResponseSchema'],
];

test.each(schemas)('%s entspricht %s', async (path, name) => {
  await call('POST', '/api/v1/history', { trackId: 'trk-1' });
  await call('POST', '/api/v1/favorites', { entityType: 'track', entityId: 'trk-1' });
  await call('PUT', '/api/v1/tracks/trk-1/rating', { rating: 4 });
  await call('PUT', '/api/v1/player/state', { currentTrackId: 'trk-1', positionMs: 5, queueTrackIds: ['trk-1', 'trk-4'] });
  (core[name] as unknown as core.z.ZodType).parse(await get(path));
});

test('eine leere Mediathek beantwortet alles ohne Fehler', async () => {
  backend.library = new Library([]);
  for (const path of ['discover/hubs', 'folders', 'stats', 'tracks', 'albums', 'artists', 'genres', 'player/state', 'libraries']) await get(path);
});

test('Alben sind nach Titelnummer sortiert, Sampler werden erkannt', async () => {
  expect((await get('albums/alb-1')).tracks.map((t: core.Track) => t.id)).toEqual(['trk-1', 'trk-2']);
  const sampler = await get('albums/alb-3');
  expect(sampler.album.isCompilation).toBe(true);
  expect(sampler.artists[0].artistName).toBe('Verschiedene Künstler');
});

test('Listen lassen sich blättern, suchen und filtern', async () => {
  const first = await get('tracks?limit=2');
  expect([first.items.length, first.nextCursor, first.total]).toEqual([2, '2', 5]);
  expect((await get('tracks?limit=2&cursor=4')).nextCursor).toBeNull();
  expect((await get('tracks?q=arzte')).items.map((t: core.Track) => t.id)).toEqual(['trk-4']);
  expect((await get('tracks?quality=lossless')).items.map((t: core.Track) => t.id)).toEqual(['trk-3']);
  expect((await get('albums?sortBy=recent')).items[0].id).toBe('alb-3');
});

test('Ordner beginnen am gemeinsamen Musikordner', async () => {
  const root = await get('folders');
  expect(root.directories.map((d: core.FolderBrowseResponse['directories'][number]) => [d.name, d.trackCount])).toEqual([['Lose', 1], ['Rock', 4]]);
  const rock = await get('folders?path=Rock');
  expect([rock.parentPath, rock.directories.length]).toEqual(['', 2]);
  expect((await get('folders?path=Rock%2FMix')).tracks).toHaveLength(2);
});

test('Playlists: anlegen, füllen, sortieren, entfernen', async () => {
  const { playlist } = await call('POST', '/api/v1/playlists', { name: 'Auto' });
  const base = `/api/v1/playlists/${playlist.id}`;
  const a = await call('POST', `${base}/tracks`, { trackId: 'trk-1' });
  const b = await call('POST', `${base}/tracks`, { trackId: 'trk-4' });
  const sorted = await call('PUT', `${base}/tracks/order`, { entryIds: [b.entry.id, a.entry.id] });
  core.PlaylistDetailResponseSchema.parse(sorted);
  expect(sorted.entries.map((e: core.PlaylistDetailEntry) => e.track.id)).toEqual(['trk-4', 'trk-1']);
  await call('DELETE', `${base}/tracks/${b.entry.id}`);
  expect((await call('GET', base)).entries).toHaveLength(1);
  await call('PATCH', base, { name: 'Reise' });
  expect((await get('playlists')).playlists[0].name).toBe('Reise');
  expect(saves).toBeGreaterThan(4);
});

test('fehlt die SD-Karte, bleiben Playlists und Favoriten erhalten', async () => {
  const { playlist } = await call('POST', '/api/v1/playlists', { name: 'Auto' });
  await call('POST', `/api/v1/playlists/${playlist.id}/tracks`, { trackId: 'trk-1' });
  await call('POST', '/api/v1/favorites', { entityType: 'track', entityId: 'trk-1' });
  backend.library = new Library([]);
  expect((await get(`playlists/${playlist.id}`)).entries).toEqual([]);
  expect((await get('favorites')).tracks).toEqual([]);
  backend.library = new Library(songs);
  expect((await get(`playlists/${playlist.id}`)).entries).toHaveLength(1);
  expect((await get('favorites')).tracks).toHaveLength(1);
});

test('Sammlungen und automatische Playlists', async () => {
  const { collection } = await call('POST', '/api/v1/collections', { name: 'Regal' });
  const { item } = await call('POST', `/api/v1/collections/${collection.id}/items`, { entityType: 'album', entityId: 'alb-1' });
  core.CollectionItemSchema.parse(item);
  core.CollectionDetailResponseSchema.parse(await get(`collections/${collection.id}`));
  const rules = { version: 1, match: 'all', sortBy: 'recently_added', limit: 50, conditions: [{ field: 'year', operator: 'between', value: 1990, valueTo: 1999 }] };
  const smart = await call('POST', '/api/v1/smart-playlists', { name: '90er', rules });
  core.SmartPlaylistDetailResponseSchema.parse(smart);
  expect(smart.tracks.map((t: core.Track) => t.id).sort()).toEqual(['trk-1', 'trk-2']);
});

test('Mix, Reise und eigene Klangeinstellung', async () => {
  core.BuildMixResponseSchema.parse(await call('POST', '/api/v1/mix/build', { artistIds: ['art-die beispiele'] }));
  core.SonicJourneyResponseSchema.parse(await call('POST', '/api/v1/mix/journey', { startTrackId: 'trk-1', endTrackId: 'trk-5', steps: 4 }));
  const definition = (await get('audio-presets')).builtInPresets[0];
  core.CustomAudioPresetSchema.parse((await call('POST', '/api/v1/audio-presets', { name: 'Mein Klang', definition })).preset);
});

test('Weiterhören zeigt nur angefangene Titel', async () => {
  await call('POST', '/api/v1/history/progress', { trackId: 'trk-1', positionMs: 50_000 });
  await call('POST', '/api/v1/history/progress', { trackId: 'trk-2', positionMs: 199_000 });
  const { items } = await get('history/continue');
  expect(items).toHaveLength(1);
  core.ContinueListeningItemSchema.parse(items[0]);
});

test('Songtexte aus .lrc-Dateien', () => {
  const lyrics = parseLyrics('trk-1', '[ti:Test]\n[00:12.50]Hallo\n[01:00.00][00:05.00]Refrain');
  expect(lyrics.lines).toEqual([{ timeMs: 5000, text: 'Refrain' }, { timeMs: 12500, text: 'Hallo' }, { timeMs: 60000, text: 'Refrain' }]);
});

test('Serverfunktionen melden sich verständlich ab', async () => {
  const reply = await backend.handle('POST', new URL('https://x/api/v1/jams'), { name: 'x' });
  expect(reply.status).toBe(403);
});
