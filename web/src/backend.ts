import {
  type AudioPresetsListResponse, BUILT_IN_AUDIO_PRESETS, type Collection, type CollectionItem, type CustomAudioPreset,
  type Favorite, type ListeningStatsResponse, type PlayHistoryEntry, type Playlist, type PlaylistTrackEntry,
  type SmartPlaylist, type SmartPlaylistRules, type Track, type TrackAudioFeatures, type TrackPlaybackProgress,
  type UserTrackRating,
} from '@sonora/core';
import { byText, fold, folderOf, isLossless, type Library, LIBRARY_ID, USER_ID } from './library';

/** Alles, was der Mensch angelegt hat. Liegt als eine JSON-Datei im App-Speicher. */
export interface State {
  favorites: Favorite[];
  playlists: (Playlist & { entries: PlaylistTrackEntry[] })[];
  collections: (Collection & { items: CollectionItem[] })[];
  smartPlaylists: SmartPlaylist[];
  ratings: UserTrackRating[];
  history: PlayHistoryEntry[];
  progress: TrackPlaybackProgress[];
  presets: CustomAudioPreset[];
  queue: { currentTrackId: string | null; positionMs: number; ids: string[]; updatedAt: string };
}

export const emptyState = (): State => ({
  favorites: [], playlists: [], collections: [], smartPlaylists: [], ratings: [], history: [], progress: [],
  presets: [], queue: { currentTrackId: null, positionMs: 0, ids: [], updatedAt: new Date(0).toISOString() },
});

export interface Reply { status: number; body: unknown }

/** Hörverlauf begrenzen, damit die Datei auf alten Handys klein bleibt. */
const MAX_HISTORY = 5000;
const MAX_PROGRESS = 200;
const DAY = 86_400_000;

class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
const missing = () => new HttpError(404, 'Nicht gefunden');
const now = () => new Date().toISOString();
const newId = (prefix: string) => `${prefix}-${crypto.randomUUID()}`;
const OK = { status: 'ok' };

function required<T>(value: T | undefined | null): T {
  if (value === undefined || value === null) throw missing();
  return value;
}

function shuffled<T>(list: readonly T[]): T[] {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j] as T, copy[i] as T];
  }
  return copy;
}

/** Beantwortet die Anfragen der Sonora-Oberfläche aus der Mediathek auf dem Gerät. */
export class Backend {
  constructor(
    public library: Library,
    readonly state: State,
    private readonly changed: () => void,
    private readonly lyrics: (trackId: string) => Promise<string | null> = async () => null,
  ) {}

  async handle(method: string, url: URL, body: unknown): Promise<Reply> {
    const path = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    try {
      return { status: 200, body: await this.route(method, path, url.searchParams, (body ?? {}) as any) };
    } catch (error) {
      if (!(error instanceof HttpError)) throw error;
      return { status: error.status, body: { error: { code: 'LOCAL', message: error.message } } };
    }
  }

  private async route(method: string, path: string[], q: URLSearchParams, body: any): Promise<unknown> {
    const lib = this.library;
    if (path[0] === 'healthz') return { status: 'ok', appName: 'Sonora' };
    if (path[0] !== 'api') throw missing();
    if (path[1] === 'auth') {
      if (path[2] === 'session') {
        return { authenticated: true, user: LOCAL_USER, setupRequired: false, setupTokenRequired: false };
      }
      if (path[2] === 'me') return { user: LOCAL_USER };
      if (path[2] === 'api-keys' && method === 'GET') return { apiKeys: [] };
      throw missing();
    }
    if (path[1] !== 'v1') throw missing();
    const [, , area, id, sub, subId] = path;
    const write = method !== 'GET';
    const limit = clamp(Number(q.get('limit')) || 50, 1, 500);

    switch (area) {
      case 'libraries': return { libraries: [this.summary()] };
      case 'library':
        return {
          running: false, scanRunning: false, discoveredCount: 0, enrichedCount: lib.tracks.length, failedCount: 0,
          totalActiveTracks: lib.tracks.length, currentTrackId: null, currentTrackTitle: null,
        };
      case 'folders': return this.folders(q.get('path') ?? '');
      case 'genres':
        if (sub === 'radio') {
          const genre = required(lib.genres.find((g) => g.id === id));
          return { seedGenre: { id: genre.id, name: genre.name }, items: radio(shuffled(genre.tracks).slice(0, limit)) };
        }
        return { genres: this.genres() };
      case 'codecs': {
        const codecs = groupBy(lib.tracks, (t) => t.codec);
        return {
          codecs: [...codecs].map(([codec, list]) => ({
            codec, label: codec.toUpperCase(), trackCount: list.length, albumCount: distinctAlbums(list),
          })),
        };
      }
      case 'artists': return id ? this.artist(id, sub, limit) : this.listArtists(q);
      case 'albums': return id ? this.album(id, sub, limit) : this.listAlbums(q);
      case 'tracks':
        if (id === 'features') return { items: Object.fromEntries((body.trackIds ?? []).map((t: string) => [t, null])) };
        return id ? this.track(method, id, sub, limit, body) : this.listTracks(q);
      case 'search': return this.search(q.get('q') ?? '', limit);
      case 'discover': return this.hubs();
      case 'radio': {
        const decade = Number(id === 'decade' ? sub : NaN);
        if (Number.isNaN(decade)) throw missing();
        const list = lib.tracks.filter((t) => decadeOf(this.yearOf(t)) === decade);
        return { decade, items: radio(shuffled(list).slice(0, limit)) };
      }
      case 'mix': return this.mix(id, body);
      case 'favorites': return this.favorites(method, id, sub, body);
      case 'ratings': return { ratings: this.state.ratings };
      case 'history': return this.history(write, id, limit, body);
      case 'player': return this.queue(write, body);
      case 'stats': return this.stats((q.get('range') ?? 'all') as Range, Number(q.get('year')) || undefined);
      case 'playlists': return this.playlists(method, id, sub, subId, body);
      case 'collections': return this.collections(method, id, sub, subId, body);
      case 'smart-playlists': return this.smart(method, id, body);
      case 'audio-presets': return this.presets(method, id, body);
      // Netzfunktionen des Servers: auf dem Gerät leer.
      case 'galaxy': return { stars: [], regions: [], totalTracks: lib.tracks.length, analyzedTracks: 0 };
      case 'ai-playlists': return { enabled: false, provider: 'openai_compatible', model: '' };
      case 'scrobbling':
        if (id !== 'status') return OK;
        return {
          settings: {
            userId: USER_ID, listenbrainzEnabled: false, hasToken: false,
            listenbrainzBaseUrl: 'https://api.listenbrainz.org', lastScrobbledAt: null, lastError: null, updatedAt: now(),
          },
          counts: { pending: 0, sent: 0, failed: 0 }, recentQueue: [],
        };
      case 'jams': if (!write && !id) return { items: [], lanBaseUrl: null }; break;
      case 'alarms': if (!write) return { alarms: [] }; break;
      case 'upnp': if (id === 'renderers' && !sub) return { renderers: [], lastScanAt: null }; break;
      case 'radio-stations': if (!write && !id) return { items: [], total: 0, genres: [] }; break;
    }
    if (write) throw new HttpError(403, 'Das geht nur mit einem Sonora-Server.');
    throw missing();
  }

  private summary() {
    const latest = this.library.tracks.reduce((max, t) => (t.createdAt > max ? t.createdAt : max), new Date(0).toISOString());
    return {
      id: LIBRARY_ID, name: 'Dieses Gerät', isEnabled: true, lastScannedAt: latest, createdAt: latest, updatedAt: latest,
      trackCount: this.library.tracks.length, albumCount: this.library.albums.length,
    };
  }

  private yearOf = (t: Track) => this.library.albumById.get(t.albumId ?? '')?.releaseYear ?? null;
  private tracksFor = (ids: string[]) => ids.flatMap((id) => this.library.trackById.get(id) ?? []);
  private genres = () =>
    this.library.genres.map((g) => ({
      id: g.id, name: g.name, trackCount: g.tracks.length, albumCount: distinctAlbums(g.tracks),
    }));

  private folders(path: string) {
    const lib = this.library;
    const base = path ? `${lib.root}/${path}` : lib.root;
    const inside = lib.tracks.filter((t) => t.filePath.startsWith(`${base}/`));
    const children = groupBy(
      inside.filter((t) => folderOf(t.filePath) !== base),
      (t) => t.filePath.slice(base.length + 1).split('/')[0] as string,
    );
    return {
      libraries: [this.summary()], selectedLibrary: this.summary(), currentPath: path,
      parentPath: path ? folderOf(path) : null,
      directories: [...children]
        .map(([name, list]) => {
          const prefix = `${base}/${name}/`;
          const subs = new Set(
            list.map((t) => t.filePath.slice(prefix.length).split('/')).filter((p) => p.length > 1).map((p) => p[0]),
          );
          return {
            name, relativePath: path ? `${path}/${name}` : name, trackCount: list.length, subdirectoryCount: subs.size,
            coverIds: [...new Set(list.flatMap((t) => t.albumId ?? []))].slice(0, 3),
          };
        })
        .sort((a, b) => byText(a.name, b.name)),
      tracks: inside.filter((t) => folderOf(t.filePath) === base).sort((a, b) => byText(a.filePath, b.filePath)),
    };
  }

  /** Gemeinsame Filter von Titel-, Alben- und Künstlerlisten, als Prüfung am einzelnen Titel. */
  private trackFilter(q: URLSearchParams): ((t: Track) => boolean) | null {
    const checks: ((t: Track) => boolean)[] = [];
    const codec = q.get('codec');
    if (codec) checks.push((t) => t.codec === codec);
    const quality = q.get('quality');
    if (quality === 'lossless') checks.push((t) => isLossless(t.codec));
    if (quality === 'lossy') checks.push((t) => !isLossless(t.codec));
    if (quality === 'hires') checks.push(() => false);
    const genre = q.get('genreId');
    if (genre) checks.push((t) => this.library.genreByTrack.get(t.id)?.id === genre);
    if (q.get('favoritesOnly') === 'true') {
      const ids = new Set(this.state.favorites.map((f) => f.trackId));
      checks.push((t) => ids.has(t.id));
    }
    return checks.length ? (t) => checks.every((check) => check(t)) : null;
  }

  private listTracks(q: URLSearchParams) {
    const lib = this.library;
    const artistId = q.get('artistId');
    const albumId = q.get('albumId');
    let list = albumId ? (lib.tracksByAlbum.get(albumId) ?? []) : artistId ? (lib.tracksByArtist.get(artistId) ?? []) : lib.tracks;
    const filter = this.trackFilter(q);
    if (filter) list = list.filter(filter);
    const text = fold(q.get('q') ?? '');
    if (text) list = list.filter((t) => matches(text, t.title, t.artistName, t.albumTitle));
    return page(this.sortTracks(list, q.get('sortBy')), q);
  }

  private sortTracks(list: Track[], sort: string | null): Track[] {
    const copy = [...list];
    if (sort === 'recent') copy.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
    if (sort === 'year') copy.sort((a, b) => (this.yearOf(b) ?? 0) - (this.yearOf(a) ?? 0));
    if (sort === 'quality') copy.sort((a, b) => (b.bitrateKbps ?? 0) - (a.bitrateKbps ?? 0));
    if (sort === 'most_played') {
      const plays = this.plays();
      copy.sort((a, b) => (plays.get(b.id)?.count ?? 0) - (plays.get(a.id)?.count ?? 0));
    }
    return copy;
  }

  private listAlbums(q: URLSearchParams) {
    const lib = this.library;
    let list = q.get('artistId') ? lib.albumsOf(q.get('artistId') as string) : [...lib.albums];
    const filter = this.trackFilter(q);
    if (filter) list = list.filter((a) => lib.tracksByAlbum.get(a.id)?.some(filter));
    const text = fold(q.get('q') ?? '');
    if (text) list = list.filter((a) => matches(text, a.title, lib.artistById.get(a.albumArtistId ?? '')?.name));
    if (q.get('year')) list = list.filter((a) => a.releaseYear === Number(q.get('year')));
    if (q.get('releaseType')) list = list.filter((a) => a.releaseType === q.get('releaseType'));
    if (q.get('isCompilation')) list = list.filter((a) => String(a.isCompilation) === q.get('isCompilation'));
    const sort = q.get('sortBy');
    if (sort === 'recent') list.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
    if (sort === 'year') list.sort((a, b) => (b.releaseYear ?? 0) - (a.releaseYear ?? 0));
    if (sort === 'most_played') sortByPlays(list, this.plays(), (a) => lib.tracksByAlbum.get(a.id));
    return page(list, q);
  }

  private listArtists(q: URLSearchParams) {
    const lib = this.library;
    let list = [...lib.artists];
    const filter = this.trackFilter(q);
    if (filter) list = list.filter((a) => lib.tracksByArtist.get(a.id)?.some(filter));
    const text = fold(q.get('q') ?? '');
    if (text) list = list.filter((a) => a.normalizedName.includes(text));
    if (q.get('sortBy') === 'recent') list.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
    if (q.get('sortBy') === 'most_played') sortByPlays(list, this.plays(), (a) => lib.tracksByArtist.get(a.id));
    return page(list, q);
  }

  private artist(id: string, sub: string | undefined, limit: number) {
    const lib = this.library;
    const artist = required(lib.artistById.get(id));
    const tracks = lib.tracksByArtist.get(id) ?? [];
    if (sub === 'radio') return { seedArtist: artist, items: radio(shuffled(tracks).slice(0, limit)) };
    if (sub === 'similar') {
      const genres = new Set(tracks.flatMap((t) => lib.genreByTrack.get(t.id)?.id ?? []));
      const items = lib.artists
        .filter((a) => a.id !== id)
        .map((a) => {
          const own = lib.tracksByArtist.get(a.id) ?? [];
          const shared = new Set(own.flatMap((t) => lib.genreByTrack.get(t.id) ?? []).filter((g) => genres.has(g.id)));
          return {
            artist: a, similarityScore: genres.size ? shared.size / genres.size : 0,
            sharedGenres: [...shared].map((g) => g.name), albumCount: lib.albumsOf(a.id).length, trackCount: own.length,
          };
        })
        .filter((i) => i.similarityScore > 0)
        .sort((a, b) => b.similarityScore - a.similarityScore)
        .slice(0, limit);
      return { seedArtist: artist, items };
    }
    if (sub) throw missing();
    return { artist, albums: lib.albumsOf(id), tracks };
  }

  private album(id: string, sub: string | undefined, limit: number) {
    const lib = this.library;
    const album = required(lib.albumById.get(id));
    const tracks = lib.tracksByAlbum.get(id) ?? [];
    if (sub === 'radio') return { seedAlbum: album, items: radio(tracks[0] ? this.related(tracks[0], limit) : []) };
    if (sub) throw missing();
    const owner = lib.artistById.get(album.albumArtistId ?? '');
    return { album, artists: owner ? [{ artistId: owner.id, artistName: owner.name, position: 0 }] : [], tracks };
  }

  /** Ohne Klanganalyse: gleicher Künstler, gleiches Genre, gleiches Jahrzehnt, dann der Rest. */
  private related(seed: Track, limit: number): Track[] {
    const genre = this.library.genreByTrack.get(seed.id)?.id;
    const decade = decadeOf(this.yearOf(seed));
    const score = (t: Track) =>
      (t.primaryArtistId === seed.primaryArtistId ? 2 : 0) +
      (genre && this.library.genreByTrack.get(t.id)?.id === genre ? 2 : 0) +
      (decade && decadeOf(this.yearOf(t)) === decade ? 1 : 0) + Math.random();
    return this.library.tracks
      .filter((t) => t.id !== seed.id)
      .map((t) => ({ t, s: score(t) }))
      .sort((a, b) => b.s - a.s)
      .slice(0, limit)
      .map((x) => x.t);
  }

  private async track(method: string, id: string, sub: string | undefined, limit: number, body: any) {
    const lib = this.library;
    const track = required(lib.trackById.get(id));
    switch (sub) {
      case undefined: {
        if (method !== 'GET') throw new HttpError(403, 'Dateien lassen sich hier nicht bearbeiten.');
        const genre = lib.genreByTrack.get(id);
        return {
          track,
          artists: track.primaryArtistId
            ? [{ artistId: track.primaryArtistId, artistName: track.artistName, role: 'main', position: 0 }] : [],
          genres: genre ? [{ id: genre.id, name: genre.name }] : [],
        };
      }
      case 'features': return { trackId: id, features: noFeatures(track) };
      case 'similar':
        return {
          seedTrack: track, seedFeatures: noFeatures(track),
          items: this.related(track, limit).map((t) => ({ ...radioItem(t), features: noFeatures(t) })),
        };
      case 'radio': return { seedTrack: track, items: radio([track, ...this.related(track, limit - 1)]) };
      case 'lyrics': return { lyrics: parseLyrics(id, await this.lyrics(id)) };
      case 'rating': {
        this.state.ratings = this.state.ratings.filter((r) => r.trackId !== id);
        const rating = body.rating ? { userId: USER_ID, trackId: id, rating: body.rating as number, updatedAt: now() } : null;
        if (rating) this.state.ratings.push(rating);
        this.changed();
        return { rating };
      }
    }
    throw missing();
  }

  private search(query: string, limit: number) {
    const text = fold(query);
    const lib = this.library;
    if (!text) return { query, artists: [], albums: [], tracks: [] };
    return {
      query,
      artists: lib.artists.filter((a) => matches(text, a.name)).slice(0, limit),
      albums: lib.albums.filter((a) => matches(text, a.title, lib.artistById.get(a.albumArtistId ?? '')?.name)).slice(0, limit),
      tracks: lib.tracks.filter((t) => matches(text, t.title, t.artistName, t.albumTitle)).slice(0, limit),
    };
  }

  private plays() {
    const plays = new Map<string, { count: number; last: string }>();
    for (const h of this.state.history) {
      const p = plays.get(h.trackId);
      if (p) {
        p.count++;
        if (h.playedAt > p.last) p.last = h.playedAt;
      } else plays.set(h.trackId, { count: 1, last: h.playedAt });
    }
    return plays;
  }

  private hubs() {
    const lib = this.library;
    const plays = this.plays();
    const played = [...plays].filter(([id]) => lib.trackById.has(id));
    const mostPlayed = this.tracksFor(played.sort((a, b) => b[1].count - a[1].count).slice(0, 12).map(([id]) => id));
    const stale = new Date(Date.now() - 14 * DAY).toISOString();
    const gems = this.tracksFor(
      played.filter(([, p]) => p.last < stale).sort((a, b) => (a[1].last < b[1].last ? -1 : 1)).map(([id]) => id),
    ).slice(0, 12);
    for (const t of [...lib.tracks].sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1))) {
      if (gems.length >= 12) break;
      if (!plays.has(t.id)) gems.push(t);
    }
    const decades = groupBy(lib.tracks.filter((t) => this.yearOf(t)), (t) => decadeOf(this.yearOf(t)) as number);
    return {
      recentlyAddedAlbums: [...lib.albums].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)).slice(0, 12),
      mostPlayedTracks: mostPlayed, forgottenGems: gems,
      // Stimmungen brauchen die Klanganalyse des Servers.
      moodHubs: [],
      decades: [...decades]
        .map(([decade, list]) => ({
          decade, label: `${decade}er`, albumCount: distinctAlbums(list), trackCount: list.length,
        }))
        .sort((a, b) => b.decade - a.decade),
      genres: this.genres().slice(0, 12), collections: this.state.collections.map(plainCollection),
    };
  }

  private mix(kind: string | undefined, body: any) {
    const lib = this.library;
    if (kind === 'journey') {
      const start = required(lib.trackById.get(body.startTrackId));
      const end = required(lib.trackById.get(body.endTrackId));
      const steps = clamp(body.steps ?? 10, 3, 30) - 2;
      const near = (seed: Track, n: number) => this.related(seed, n + 1).filter((t) => t !== start && t !== end).slice(0, n);
      const first = near(start, Math.ceil(steps / 2));
      const second = near(end, steps).filter((t) => !first.includes(t)).slice(0, Math.floor(steps / 2)).reverse();
      return { startTrack: start, endTrack: end, items: radio([start, ...first, ...second, end]) };
    }
    if (kind !== 'build') throw missing();
    const seeds = lib.tracks.filter(
      (t) => body.artistIds?.includes(t.primaryArtistId) || body.albumIds?.includes(t.albumId),
    );
    const limit = clamp(body.limit ?? 25, 1, 100);
    const ratio = body.discoveryRatio ?? 0.25;
    const fresh = seeds[0] ? this.related(seeds[0], limit * 2).filter((t) => !seeds.includes(t)).slice(0, Math.round(limit * ratio)) : [];
    const items = [
      ...shuffled(seeds).slice(0, limit - fresh.length).map((track) => ({ track, source: 'seed', reason: 'Aus deiner Auswahl' })),
      ...fresh.map((track) => ({ track, source: 'discovery', reason: 'Passt dazu' })),
    ];
    return { orderMode: body.orderMode ?? 'harmonic_flow', discoveryRatio: ratio, items: shuffled(items) };
  }

  private favorites(method: string, type: string | undefined, entityId: string | undefined, body: any) {
    const s = this.state;
    const key = (f: Favorite) => f.trackId ?? f.albumId ?? f.artistId;
    if (method === 'POST') {
      const existing = s.favorites.find((f) => f.entityType === body.entityType && key(f) === body.entityId);
      if (existing) return { favorite: existing };
      const favorite: Favorite = {
        id: newId('fav'), userId: USER_ID, entityType: body.entityType,
        trackId: body.entityType === 'track' ? body.entityId : null,
        albumId: body.entityType === 'album' ? body.entityId : null,
        artistId: body.entityType === 'artist' ? body.entityId : null, createdAt: now(),
      };
      s.favorites.unshift(favorite);
      this.changed();
      return { favorite };
    }
    if (method === 'DELETE') {
      s.favorites = s.favorites.filter((f) => !(f.entityType === type && key(f) === entityId));
      this.changed();
      return OK;
    }
    const lib = this.library;
    // Dateien auf einer entnommenen SD-Karte fehlen nur vorübergehend, also nicht löschen.
    const favorites = s.favorites.filter(
      (f) => lib.trackById.has(f.trackId ?? '') || lib.albumById.has(f.albumId ?? '') || lib.artistById.has(f.artistId ?? ''),
    );
    return {
      favorites,
      tracks: favorites.flatMap((f) => lib.trackById.get(f.trackId ?? '') ?? []),
      albums: favorites.flatMap((f) => lib.albumById.get(f.albumId ?? '') ?? []),
      artists: favorites.flatMap((f) => lib.artistById.get(f.artistId ?? '') ?? []),
    };
  }

  private history(write: boolean, kind: string | undefined, limit: number, body: any) {
    const s = this.state;
    const lib = this.library;
    if (kind === 'progress') {
      const track = required(lib.trackById.get(body.trackId));
      const progress: TrackPlaybackProgress = {
        userId: USER_ID, trackId: track.id, positionMs: body.positionMs, durationMs: body.durationMs ?? track.durationMs,
        updatedAt: now(),
      };
      s.progress = [progress, ...s.progress.filter((p) => p.trackId !== track.id)].slice(0, MAX_PROGRESS);
      this.changed();
      return { progress };
    }
    if (kind === 'continue') {
      return {
        items: s.progress
          .filter((p) => p.positionMs > 0 && p.positionMs < Math.max(1, p.durationMs * 0.96))
          .flatMap((progress) => {
            const track = lib.trackById.get(progress.trackId);
            return track ? [{ progress, track }] : [];
          })
          .slice(0, limit),
      };
    }
    if (kind) throw missing();
    if (write) {
      const entry: PlayHistoryEntry = {
        id: newId('ply'), userId: USER_ID, trackId: required(lib.trackById.get(body.trackId)).id, playedAt: now(),
        completed: body.completed ?? true, positionMs: body.positionMs ?? 0, clientName: null,
      };
      s.history = [entry, ...s.history].slice(0, MAX_HISTORY);
      this.changed();
      return { entry };
    }
    return {
      items: s.history.flatMap((entry) => {
        const track = lib.trackById.get(entry.trackId);
        return track ? [{ entry, track }] : [];
      }).slice(0, limit),
    };
  }

  private queue(write: boolean, body: any) {
    const s = this.state;
    if (write) {
      s.queue = {
        currentTrackId: body.currentTrackId, positionMs: body.positionMs ?? 0, ids: body.queueTrackIds, updatedAt: now(),
      };
      this.changed();
    }
    const tracks = this.tracksFor(s.queue.ids);
    const current = this.library.trackById.get(s.queue.currentTrackId ?? '') ?? null;
    return {
      userId: USER_ID, currentTrackId: current?.id ?? null, currentTrack: current,
      positionMs: current ? s.queue.positionMs : 0, queueTrackIds: tracks.map((t) => t.id), queueTracks: tracks,
      updatedByClient: null, updatedAt: s.queue.updatedAt,
    };
  }

  private playlists(method: string, id: string | undefined, sub: string | undefined, entryId: string | undefined, body: any) {
    const s = this.state;
    if (!id) {
      if (method === 'GET') return { playlists: s.playlists.map(plainPlaylist) };
      return { playlist: plainPlaylist(this.newPlaylist(body)) };
    }
    if (id === 'import-m3u') {
      const lines = String(body.m3uContent).split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
      const byName = new Map(this.library.tracks.map((t) => [fold(t.filePath.split('/').pop() ?? ''), t]));
      const playlist = this.newPlaylist(body);
      const unmatchedLines: string[] = [];
      for (const line of lines) {
        const track = byName.get(fold(line.split(/[\\/]/).pop() ?? ''));
        if (track) this.addEntry(playlist, track.id);
        else unmatchedLines.push(line);
      }
      this.changed();
      return { playlist: plainPlaylist(playlist), matchedCount: playlist.entries.length, unmatchedLines };
    }
    const playlist = required(s.playlists.find((p) => p.id === id));
    if (!sub) {
      if (method === 'DELETE') {
        s.playlists = s.playlists.filter((p) => p !== playlist);
        this.changed();
        return OK;
      }
      if (method === 'PATCH') {
        Object.assign(playlist, pick(body, ['name', 'description', 'isPublic']), { updatedAt: now() });
        this.changed();
        return { playlist: plainPlaylist(playlist) };
      }
    } else if (sub === 'tracks') {
      if (method === 'POST') {
        const track = required(this.library.trackById.get(body.trackId));
        const entry = this.addEntry(playlist, track.id);
        this.changed();
        return { entry, track };
      }
      if (method === 'DELETE') playlist.entries = playlist.entries.filter((e) => e.id !== entryId);
      if (method === 'PUT') playlist.entries = reorder(playlist.entries, body.entryIds);
      renumber(playlist.entries);
      playlist.updatedAt = now();
      this.changed();
      if (method === 'DELETE') return OK;
    } else throw missing();
    return {
      playlist: plainPlaylist(playlist),
      entries: playlist.entries.flatMap((entry) => {
        const track = this.library.trackById.get(entry.trackId);
        return track ? [{ entry, track }] : [];
      }),
    };
  }

  private newPlaylist(body: any) {
    const at = now();
    const playlist = {
      id: newId('pl'), ownerUserId: USER_ID, name: body.name as string, description: (body.description as string) ?? null,
      isPublic: body.isPublic ?? false, createdAt: at, updatedAt: at, entries: [] as PlaylistTrackEntry[],
    };
    this.state.playlists.unshift(playlist);
    this.changed();
    return playlist;
  }

  private addEntry(playlist: State['playlists'][number], trackId: string) {
    const entry = { id: newId('ple'), playlistId: playlist.id, trackId, position: playlist.entries.length, addedAt: now() };
    playlist.entries.push(entry);
    playlist.updatedAt = now();
    return entry;
  }

  private collections(method: string, id: string | undefined, sub: string | undefined, itemId: string | undefined, body: any) {
    const s = this.state;
    const lib = this.library;
    if (!id) {
      if (method === 'GET') return { collections: s.collections.map(plainCollection) };
      const at = now();
      const created = {
        id: newId('col'), ownerUserId: USER_ID, name: body.name, description: body.description ?? null, coverArtPath: null,
        isPublic: body.isPublic ?? true, createdAt: at, updatedAt: at, items: [],
      };
      s.collections.unshift(created);
      this.changed();
      return { collection: plainCollection(created) };
    }
    const collection = required(s.collections.find((c) => c.id === id));
    if (!sub && method === 'DELETE') {
      s.collections = s.collections.filter((c) => c !== collection);
      this.changed();
      return OK;
    }
    if (!sub && method === 'PATCH') {
      Object.assign(collection, pick(body, ['name', 'description', 'isPublic']), { updatedAt: now() });
      this.changed();
      return { collection: plainCollection(collection) };
    }
    if (sub) {
      let added: CollectionItem | undefined;
      if (method === 'POST') {
        added = {
          id: newId('coi'), collectionId: id, entityType: body.entityType,
          albumId: body.entityType === 'album' ? body.entityId : null,
          artistId: body.entityType === 'artist' ? body.entityId : null,
          trackId: body.entityType === 'track' ? body.entityId : null, position: collection.items.length, addedAt: now(),
        };
        collection.items.push(added);
      }
      if (method === 'DELETE') collection.items = collection.items.filter((i) => i.id !== itemId);
      if (method === 'PUT') collection.items = reorder(collection.items, body.itemIds);
      renumber(collection.items);
      collection.updatedAt = now();
      this.changed();
      if (added) return { item: added };
      if (method === 'DELETE') return OK;
    }
    return {
      collection: plainCollection(collection),
      items: collection.items.flatMap((item) => {
        const album = lib.albumById.get(item.albumId ?? '') ?? null;
        const artist = lib.artistById.get(item.artistId ?? '') ?? null;
        const track = lib.trackById.get(item.trackId ?? '') ?? null;
        return album || artist || track ? [{ item, album, artist, track }] : [];
      }),
    };
  }

  private smart(method: string, id: string | undefined, body: any) {
    const s = this.state;
    if (id === 'preview') return { tracks: this.applyRules(body.rules ?? body) };
    if (!id) {
      if (method === 'GET') return { smartPlaylists: s.smartPlaylists };
      const at = now();
      const created: SmartPlaylist = {
        id: newId('spl'), ownerUserId: USER_ID, name: body.name, description: body.description ?? null,
        isPublic: body.isPublic ?? false, rules: body.rules, createdAt: at, updatedAt: at,
      };
      s.smartPlaylists.unshift(created);
      this.changed();
      return { smartPlaylist: created, tracks: this.applyRules(created.rules) };
    }
    const found = required(s.smartPlaylists.find((p) => p.id === id));
    if (method === 'DELETE') {
      s.smartPlaylists = s.smartPlaylists.filter((p) => p !== found);
      this.changed();
      return OK;
    }
    if (method !== 'GET') {
      Object.assign(found, pick(body, ['name', 'description', 'isPublic', 'rules']), { updatedAt: now() });
      this.changed();
    }
    return { smartPlaylist: found, tracks: this.applyRules(found.rules) };
  }

  applyRules(rules: SmartPlaylistRules): Track[] {
    const plays = this.plays();
    const ratings = new Map(this.state.ratings.map((r) => [r.trackId, r.rating]));
    const favorites = new Set(this.state.favorites.map((f) => f.trackId));
    const test = (t: Track, c: SmartPlaylistRules['conditions'][number]): boolean => {
      switch (c.field) {
        case 'genre': {
          const genre = fold(this.library.genreByTrack.get(t.id)?.name ?? '');
          const wanted = fold(c.value);
          if (c.operator === 'contains') return genre.includes(wanted);
          return (c.operator === 'is_not') !== (genre === wanted);
        }
        case 'year': return compare(this.yearOf(t), c);
        case 'rating': return compare(ratings.get(t.id) ?? 0, c);
        case 'playCount': return compare(plays.get(t.id)?.count ?? 0, c);
        case 'recentlyAddedDays':
          return (c.operator === 'within_days') === (Date.parse(t.createdAt) >= Date.now() - c.value * DAY);
        case 'isFavorite': return favorites.has(t.id) === c.value;
        // Tempo, Tonart und Energie misst nur der Server.
        default: return false;
      }
    };
    const list = this.library.tracks.filter((t) =>
      rules.match === 'any' ? rules.conditions.some((c) => test(t, c)) : rules.conditions.every((c) => test(t, c)),
    );
    const by: Record<string, (t: Track) => number> = {
      recently_added: (t) => Date.parse(t.createdAt), play_count_desc: (t) => plays.get(t.id)?.count ?? 0,
      rating_desc: (t) => ratings.get(t.id) ?? 0, year_desc: (t) => this.yearOf(t) ?? 0,
    };
    const rank = by[rules.sortBy ?? 'recently_added'];
    if (rank) list.sort((a, b) => rank(b) - rank(a));
    return list.slice(0, rules.limit ?? 50);
  }

  private presets(method: string, id: string | undefined, body: any): unknown {
    const s = this.state;
    if (!id) {
      if (method === 'GET') {
        return { builtInPresets: BUILT_IN_AUDIO_PRESETS.map((p) => p.defaultDefinition), customPresets: s.presets } satisfies AudioPresetsListResponse;
      }
      const at = now();
      const preset: CustomAudioPreset = {
        id: newId('fx'), userId: USER_ID, name: body.name, basePresetId: body.definition.presetId, definition: body.definition,
        createdAt: at, updatedAt: at,
      };
      s.presets.push(preset);
      this.changed();
      return { preset };
    }
    const preset = required(s.presets.find((p) => p.id === id));
    if (method === 'DELETE') s.presets = s.presets.filter((p) => p !== preset);
    else Object.assign(preset, pick(body, ['name', 'definition']), { updatedAt: now() });
    this.changed();
    return method === 'DELETE' ? OK : { preset };
  }

  private stats(range: Range, year?: number): ListeningStatsResponse {
    const lib = this.library;
    const days = { '7d': 7, '30d': 30, '90d': 90, '365d': 365, all: 0 }[range];
    const since = days ? new Date(Date.now() - days * DAY).toISOString() : '';
    const all = this.state.history.flatMap((h) => {
      const track = lib.trackById.get(h.trackId);
      return track ? [{ track, at: h.playedAt, date: new Date(h.playedAt), completed: h.completed,
        ms: h.completed ? track.durationMs : Math.min(h.positionMs, track.durationMs) }] : [];
    });
    type Play = (typeof all)[number];
    const total = (plays: Play[]) => ({
      totalListenMs: Math.round(plays.reduce((sum, p) => sum + p.ms, 0)), playCount: plays.length,
    });
    const day = (p: Play) => `${p.date.getFullYear()}-${p.date.getMonth()}-${p.date.getDate()}`;
    const count = (plays: Play[], key: (p: Play) => unknown) => new Set(plays.map(key)).size;
    const top = <K, V>(plays: Play[], key: (p: Play) => K | undefined, make: (key: K, own: Play[]) => V, n = 10) =>
      [...groupBy(plays.filter((p) => key(p) !== undefined), (p) => key(p) as K)]
        .sort((a, b) => b[1].length - a[1].length).slice(0, n).map(([k, own]) => make(k, own));
    const topTracks = (plays: Play[], n?: number) => top(plays, (p) => p.track, (track, own) => ({
      track, artistName: track.artistName ?? '', albumTitle: track.albumTitle ?? '', ...total(own), lastPlayedAt: own[0]?.at ?? '',
    }), n);
    const topArtists = (plays: Play[], n?: number) => top(
      plays, (p) => lib.artistById.get(p.track.primaryArtistId ?? ''),
      (artist, own) => ({ artist, ...total(own), uniqueTracksPlayed: count(own, (p) => p.track.id) }), n,
    );
    const topGenres = (plays: Play[], n?: number) => top(
      plays, (p) => lib.genreByTrack.get(p.track.id)?.name, (genreName, own) => ({ genreName, ...total(own) }), n,
    );
    const month = (p: Play) => `${p.date.getFullYear()}-${String(p.date.getMonth() + 1).padStart(2, '0')}`;
    const plays = all.filter((p) => p.at >= since);
    const years = [...new Set(all.map((p) => p.date.getFullYear()))].sort((a, b) => b - a);
    const chosen = year ?? years[0] ?? new Date().getFullYear();
    const inYear = all.filter((p) => p.date.getFullYear() === chosen);
    return {
      range,
      overview: {
        totalPlays: plays.length, completedPlays: plays.filter((p) => p.completed).length,
        totalListenMs: total(plays).totalListenMs, uniqueTracks: count(plays, (p) => p.track.id),
        uniqueArtists: count(plays, (p) => p.track.primaryArtistId), uniqueAlbums: count(plays, (p) => p.track.albumId),
        activeDays: count(plays, day),
      },
      topTracks: topTracks(plays), topArtists: topArtists(plays), topGenres: topGenres(plays),
      activityByMonth: [...groupBy(plays, month)].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([m, own]) => ({ month: m, ...total(own) })),
      hourOfDayDistribution: Array.from({ length: 24 }, (_, hour) => ({
        hour, playCount: plays.filter((p) => p.date.getHours() === hour).length,
      })),
      yearInReview: {
        year: chosen, availableYears: years.length ? years : [chosen], totalPlays: inYear.length,
        totalListenMs: total(inYear).totalListenMs, activeDays: count(inYear, day),
        uniqueTracks: count(inYear, (p) => p.track.id), uniqueArtists: count(inYear, (p) => p.track.primaryArtistId),
        topArtist: topArtists(inYear, 1)[0] ?? null, topTrack: topTracks(inYear, 1)[0] ?? null,
        topGenre: topGenres(inYear, 1)[0]?.genreName ?? null, peakMonth: top(inYear, month, (m) => m, 1)[0] ?? null,
      },
    };
  }
}

type Range = '7d' | '30d' | '90d' | '365d' | 'all';

const LOCAL_USER = {
  id: USER_ID, username: 'Sonora', roleName: 'user', isActive: true, libraryAccessMode: 'all', allowedLibraryIds: [],
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
};

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const decadeOf = (year: number | null) => (year ? Math.floor(year / 10) * 10 : null);
const distinctAlbums = (list: Track[]) => new Set(list.map((t) => t.albumId)).size;
const matches = (text: string, ...fields: (string | null | undefined)[]) => {
  const all = fold(fields.filter(Boolean).join(' '));
  return text.split(/\s+/).every((word) => all.includes(word));
};
const radioItem = (track: Track) => ({ track, similarityScore: 0.5, matchReasons: [] as string[] });
const radio = (tracks: Track[]) => tracks.map(radioItem);

function groupBy<T, K>(list: T[], key: (item: T) => K): Map<K, T[]> {
  const map = new Map<K, T[]>();
  for (const item of list) {
    const k = key(item);
    const group = map.get(k);
    if (group) group.push(item);
    else map.set(k, [item]);
  }
  return map;
}

function sortByPlays<T>(list: T[], plays: Map<string, { count: number }>, tracks: (item: T) => Track[] | undefined) {
  const sum = new Map(list.map((i) => [i, (tracks(i) ?? []).reduce((n, t) => n + (plays.get(t.id)?.count ?? 0), 0)]));
  list.sort((a, b) => (sum.get(b) ?? 0) - (sum.get(a) ?? 0));
}

function page<T>(list: T[], q: URLSearchParams) {
  const start = Number(q.get('cursor')) || 0;
  const end = start + clamp(Number(q.get('limit')) || 50, 1, 500);
  return { items: list.slice(start, end), nextCursor: end < list.length ? String(end) : null, total: list.length };
}

function compare(value: number | null, c: { operator: string; value: number; valueTo?: number | undefined }) {
  if (value === null) return false;
  switch (c.operator) {
    case 'eq': return value === c.value;
    case 'neq': return value !== c.value;
    case 'gt': return value > c.value;
    case 'gte': return value >= c.value;
    case 'lt': return value < c.value;
    case 'lte': return value <= c.value;
    case 'between': return value >= c.value && value <= (c.valueTo ?? c.value);
    default: return false;
  }
}

function pick(source: any, keys: string[]) {
  return Object.fromEntries(keys.filter((k) => source[k] !== undefined).map((k) => [k, source[k]]));
}

/** Nicht genannte Einträge (etwa von einer fehlenden SD-Karte) bleiben am Ende erhalten. */
function reorder<T extends { id: string }>(list: T[], ids: string[]): T[] {
  const byId = new Map(list.map((e) => [e.id, e]));
  return [...ids.flatMap((id) => byId.get(id) ?? []), ...list.filter((e) => !ids.includes(e.id))];
}

function renumber(list: { position: number }[]) {
  list.forEach((e, i) => { e.position = i; });
}

function plainPlaylist({ entries: _, ...playlist }: State['playlists'][number]): Playlist {
  return playlist;
}

function plainCollection({ items, ...collection }: State['collections'][number]): Collection {
  return { ...collection, itemCount: items.length };
}

function noFeatures(track: Track): TrackAudioFeatures {
  return {
    trackId: track.id, fileHashSha256: track.fileHashSha256, status: 'pending', analyzerBackend: 'none', bpm: null,
    musicalKey: null, musicalScale: null, keyStrength: null, loudnessLufs: null, dynamicRangeDb: null, danceability: null,
    energy: null, valence: null, acousticness: null, spectralCentroidHz: null, embedding: [], mix: null, errorMessage: null,
    analyzedAt: null, updatedAt: track.updatedAt,
  };
}

/** Songtext aus einer .lrc-Datei neben dem Titel. */
export function parseLyrics(trackId: string, raw: string | null) {
  const lines: { timeMs: number; text: string }[] = [];
  for (const line of raw?.split(/\r?\n/) ?? []) {
    const text = line.replace(/\[\d+:\d+(?:[.:]\d+)?\]/g, '').trim();
    for (const m of line.matchAll(/\[(\d+):(\d+)(?:[.:](\d+))?\]/g)) {
      const fraction = m[3] ? Number(`0.${m[3]}`) : 0;
      lines.push({ timeMs: Math.round((Number(m[1]) * 60 + Number(m[2]) + fraction) * 1000), text });
    }
  }
  lines.sort((a, b) => a.timeMs - b.timeMs);
  return {
    trackId, source: raw ? 'sidecar' : 'none', isSynced: lines.length > 0, instrumental: false, rawLyrics: raw,
    lines, fetchedAt: now(),
  };
}
