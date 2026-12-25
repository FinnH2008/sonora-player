import fs from 'node:fs';
import path from 'node:path';
import type {
  Album,
  AlbumDetailResponse,
  FavoritesResponse,
  PlaylistDetailResponse,
  Track,
  TrackDetailResponse,
  TrackLyricsResponse,
} from '@sonora/core';
import type { SonoraRuntime } from '../../../vendor/sonora/server/src/runtime.js';
import { addFolder, isInside } from '../folders.js';
import type { FromEngine, Place } from '../protocol.js';
import {
  endingOf,
  isLossless,
  opusLength,
  removeSong,
  safeName,
  writeTags,
} from './files.js';
import {
  download,
  KofferError,
  type Login,
  request,
  signIn,
  signOut,
} from './server.js';
import type { KofferView, PackKind } from './view.js';

const FOLDER = 'Koffer';
const LOADING = '.laden';
const PARALLEL = 2;
const MAX_ATTEMPTS = 3;
const RETRY_MS = 60_000;
const REFRESH_MS = 30 * 60_000;
/** So oft kommen neue Titel während eines langen Packens in die Mediathek. */
const SCAN_GAP_MS = 15_000;
/** Datenbank, Cover und Updates brauchen auch noch Platz. */
const RESERVE_BYTES = 300 * 1024 * 1024;
const COMPACT_KBPS = 192;

interface Song {
  title: string;
  artist: string;
  albumId: string | null;
  no: number | null;
  disc: number;
  ms: number;
  codec: string;
  container: string;
  ending: string;
  size: number;
  /** Liegt auf dem Handy. */
  path?: string;
  problem?: string;
}

interface Pack {
  kind: PackKind;
  id: string;
  title: string;
  subtitle: string;
  coverId: string | null;
  /** Titel auf dem Server, in ihrer Reihenfolge. */
  songs: string[];
  /** Gegenstück auf dem Handy: was zuletzt eingetragen wurde. */
  playlistId?: string;
  applied?: string[];
  problem?: string;
}

interface State {
  login: Login | null;
  place: string | null;
  isCompact: boolean;
  isPaused: boolean;
  packs: Pack[];
  songs: Record<string, Song>;
}

/** Warum gerade nichts lädt, obwohl etwas fehlt. */
type Halt = 'offline' | 'full' | 'signed-out';

const EMPTY: State = {
  login: null,
  place: null,
  isCompact: false,
  isPaused: false,
  packs: [],
  songs: {},
};

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Der Koffer: Musik vom eigenen Sonora-Server, die auf dem Handy bleibt. Sie
 * liegt als gewöhnliche Dateien in einem Ordner, den der Kern wie jeden anderen
 * einliest. Cover, Songtexte, Klang und Suche gehen deshalb ohne Server.
 */
export class Koffer {
  private readonly state: State;
  private readonly active = new Map<
    string,
    { abort: AbortController; bytes: number }
  >();
  private readonly attempts = new Map<string, number>();
  private readonly albums = new Map<string, Promise<Album & { by: string }>>();
  private readonly covers = new Map<string, Promise<void>>();
  private readonly findSong;
  private readonly refreshTimer: NodeJS.Timeout;
  private retryTimer: NodeJS.Timeout | null = null;
  private saveTimer: NodeJS.Timeout | null = null;
  private places: Place[] = [];
  private isNetworkFree = true;
  private halt: Halt | null = null;
  private isScanDue = false;
  private scanning: Promise<void> | null = null;
  private refreshing: Promise<void> | null = null;
  private isClosed = false;
  private lastReport = 'null';

  constructor(
    private readonly options: {
      runtime: SonoraRuntime;
      ownerId: string;
      file: string;
      scan: (libraryId: string) => Promise<void>;
      send: (message: FromEngine) => void;
    },
  ) {
    this.state = this.read();
    this.findSong = options.runtime.db.prepare<
      [string, string],
      { id: string }
    >(
      `SELECT id FROM tracks
       WHERE library_id = ? AND file_path = ? AND deleted_at IS NULL`,
    );
    this.refreshTimer = setInterval(() => {
      void this.refresh();
    }, REFRESH_MS);
  }

  get login(): Login | null {
    return this.halt === 'signed-out' ? null : this.state.login;
  }

  /** Speicher, auf die der Koffer passt. Der erste ist der im Handy. */
  setPlaces(places: readonly Place[]): void {
    const isFirst = this.places.length === 0;
    this.places = places.flatMap((place) => {
      try {
        return [{ ...place, path: fs.realpathSync(place.path) }];
      } catch {
        return [];
      }
    });
    for (const { path: place } of this.places) {
      const folder = path.join(place, FOLDER);
      if (!fs.existsSync(folder)) continue;
      fs.rmSync(path.join(folder, LOADING), { recursive: true, force: true });
      addFolder(this.options.runtime, folder);
    }
    if (isFirst && this.state.packs.length > 0) this.rescan();
    void this.refresh();
  }

  setNetwork(isFree: boolean): void {
    if (isFree === this.isNetworkFree) return;
    this.isNetworkFree = isFree;
    if (isFree) {
      this.resume();
      void this.refresh();
    } else {
      this.stopAll();
      this.pump();
    }
  }

  async signIn(
    address: string,
    username: string,
    password: string,
  ): Promise<void> {
    const old = this.state.login;
    this.state.login = await signIn(address, username, password);
    if (old) void signOut(old).catch(() => undefined);
    this.albums.clear();
    this.write();
    this.resume();
    void this.refresh();
  }

  /** Was im Koffer liegt, bleibt. */
  async signOut(): Promise<void> {
    const { login } = this.state;
    this.stopAll();
    this.state.login = null;
    this.halt = null;
    this.write();
    this.pump();
    if (login) await signOut(login).catch(() => undefined);
  }

  setOptions(options: {
    isPaused?: boolean;
    isCompact?: boolean;
    place?: string;
  }): void {
    if (options.isCompact !== undefined) {
      this.state.isCompact = options.isCompact;
    }
    if (this.places.some(({ path: place }) => place === options.place)) {
      this.state.place = options.place ?? null;
    }
    if (options.isPaused !== undefined) this.state.isPaused = options.isPaused;
    if (this.state.isPaused) this.stopAll();
    this.write();
    this.resume();
  }

  /** Neuer Anlauf, auch für Titel, die nicht geklappt haben. */
  retry(): Promise<void> {
    this.attempts.clear();
    for (const song of Object.values(this.state.songs)) delete song.problem;
    this.resume();
    return this.refresh();
  }

  async pack(kind: PackKind, id: string): Promise<void> {
    const { pack, tracks } = await this.describe(kind, id);
    if (tracks.length === 0) throw new KofferError('Da ist keine Musik drin.');
    this.put(pack, tracks);
    if (this.halt === 'full') this.halt = null;
    // Vielleicht liegt schon alles da, dann fehlt nur noch die Playlist.
    this.rescan();
    this.pump();
  }

  async unpack(kind: PackKind, id: string): Promise<void> {
    const pack = this.find(kind, id);
    if (!pack) return;
    this.state.packs.splice(this.state.packs.indexOf(pack), 1);
    const { playlists, favorites } = this.options.runtime.repos;
    if (pack.playlistId) {
      try {
        playlists.deletePlaylist(pack.playlistId);
      } catch {
        // Schon von Hand gelöscht.
      }
    }
    if (kind === 'favorites') {
      for (const track of pack.applied ?? []) {
        favorites.unstar(this.options.ownerId, 'track', track);
      }
    }
    await this.sweep();
    if (this.halt === 'full') this.halt = null;
    this.rescan();
    this.pump();
  }

  /** Gleicht Playlists, Favoriten und Alben mit dem Server ab. */
  refresh(): Promise<void> {
    this.refreshing ??= this.compare().finally(() => {
      this.refreshing = null;
      this.pump();
    });
    return this.refreshing;
  }

  async view(): Promise<KofferView> {
    const { login, packs, songs, isCompact, isPaused } = this.state;
    const place = this.place();
    const room = place ? await this.room(place.path) : null;
    const status = this.status();
    return {
      login: login && {
        origin: login.origin,
        name: login.name,
        username: login.username,
      },
      status,
      left: this.missing().length,
      bytes: Object.values(songs).reduce(
        (sum, { path: file, size }) => sum + (file ? size : 0),
        0,
      ),
      free: room === null ? null : Math.max(0, room - RESERVE_BYTES),
      isCompact,
      isPaused,
      place: place?.path ?? null,
      places: this.places,
      packs: packs.map((pack) => {
        const own = pack.songs.flatMap((id) => songs[id] ?? []);
        const first = own.find(({ path: file }) => file)?.path;
        const failed = own.filter((song) => song.problem && !song.path);
        const running = pack.songs.reduce((sum, id) => {
          const size = songs[id]?.size ?? 0;
          const { bytes = 0 } = this.active.get(id) ?? {};
          return sum + (size > 0 ? Math.min(1, bytes / size) : 0);
        }, 0);
        return {
          kind: pack.kind,
          id: pack.id,
          title: pack.title,
          subtitle: pack.subtitle,
          coverId: pack.coverId,
          localCoverId: first ? this.localId(first) : null,
          total: own.length,
          done: own.filter(({ path: file }) => file).length,
          running,
          failed: failed.length,
          problem: pack.problem ?? failed[0]?.problem ?? null,
        };
      }),
    };
  }

  close(): void {
    this.isClosed = true;
    clearInterval(this.refreshTimer);
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.stopAll();
    this.write();
  }

  private status(): KofferView['status'] {
    if (this.halt === 'signed-out' || !this.state.login) return 'signed-out';
    if (this.missing().length === 0) return 'done';
    if (this.state.isPaused) return 'paused';
    if (!this.isNetworkFree) return 'no-wifi';
    if (!this.place()) return 'no-place';
    return this.halt ?? 'loading';
  }

  private place(): Place | undefined {
    const { place } = this.state;
    return place
      ? this.places.find((entry) => entry.path === place)
      : this.places[0];
  }

  private async room(place: string): Promise<number> {
    const { bavail, bsize } = await fs.promises.statfs(place);
    return bavail * bsize;
  }

  private find(kind: PackKind, id: string): Pack | undefined {
    return this.state.packs.find(
      (pack) => pack.kind === kind && pack.id === id,
    );
  }

  private async ask<T>(route: string, signal?: AbortSignal): Promise<T> {
    const { login } = this;
    if (!login) throw new KofferError('Melde dich zuerst an deinem Server an.', 401);
    try {
      const init = signal ? { signal } : {};
      const response = await request(login.origin, route, init, login.key);
      return (await response.json()) as T;
    } catch (error) {
      this.notice(error);
      throw error;
    }
  }

  private async describe(
    kind: PackKind,
    id: string,
  ): Promise<{ pack: Pack; tracks: Track[] }> {
    const at = encodeURIComponent(id);
    switch (kind) {
      case 'album': {
        const { album, artists, tracks } =
          await this.ask<AlbumDetailResponse>(`/api/v1/albums/${at}`);
        const by = artists.map(({ artistName }) => artistName).join(', ');
        return {
          pack: { kind, id, title: album.title, subtitle: by, coverId: id, songs: [] },
          tracks,
        };
      }
      case 'playlist': {
        const { playlist, entries } = await this.ask<PlaylistDetailResponse>(
          `/api/v1/playlists/${at}`,
        );
        const tracks = entries.map(({ track }) => track);
        return {
          pack: {
            kind,
            id,
            title: playlist.name,
            subtitle: 'Playlist',
            coverId: tracks[0]?.albumId ?? null,
            songs: [],
          },
          tracks,
        };
      }
      case 'favorites': {
        const { tracks } =
          await this.ask<FavoritesResponse>('/api/v1/favorites');
        return {
          pack: {
            kind,
            id,
            title: 'Favoriten',
            subtitle: 'Deine Lieblingstitel',
            coverId: tracks[0]?.albumId ?? null,
            songs: [],
          },
          tracks,
        };
      }
      case 'track': {
        const { track } = await this.ask<TrackDetailResponse>(
          `/api/v1/tracks/${at}`,
        );
        return {
          pack: {
            kind,
            id,
            title: track.title,
            subtitle: track.artistName ?? 'Unbekannt',
            coverId: track.albumId,
            songs: [],
          },
          tracks: [track],
        };
      }
    }
  }

  private put(pack: Pack, tracks: readonly Track[]): void {
    const old = this.find(pack.kind, pack.id);
    pack.songs = tracks.map(({ id }) => id);
    if (old) {
      delete old.problem;
      Object.assign(old, pack);
    } else {
      this.state.packs.push(pack);
    }
    for (const track of tracks) {
      // Fertige Titel bleiben, wie sie sind.
      this.state.songs[track.id] ??= {
        title: track.title,
        artist: track.artistName ?? 'Unbekannt',
        albumId: track.albumId,
        no: track.trackNumber,
        disc: track.discNumber,
        ms: track.durationMs,
        codec: track.codec,
        container: track.container,
        ending: endingOf(track.filePath, track.codec),
        size: track.fileSizeBytes,
      };
    }
    this.save();
  }

  private async compare(): Promise<void> {
    await this.lookForFiles();
    if (this.login && this.isNetworkFree) {
      for (const { kind, id } of [...this.state.packs]) {
        if (kind === 'track') continue;
        try {
          const { pack, tracks } = await this.describe(kind, id);
          // Währenddessen kann ihn jemand ausgepackt haben.
          if (this.isClosed || !this.find(kind, id)) continue;
          this.put(pack, tracks);
        } catch (error) {
          const status = error instanceof KofferError ? error.status : -1;
          if (status === 0 || status === 401) break;
          const pack = this.find(kind, id);
          if (pack && status === 404) {
            pack.problem = 'Auf dem Server gelöscht. Hier bleibt es.';
          }
        }
      }
    }
    if (this.isClosed) return;
    await this.sweep();
    if (this.state.packs.length > 0) this.rescan();
  }

  /** Was jemand von Hand gelöscht hat, kommt noch einmal. Eine fehlende SD-Karte zählt nicht. */
  private async lookForFiles(): Promise<void> {
    for (const song of Object.values(this.state.songs)) {
      const file = song.path;
      if (!file || !this.placeOf(file)) continue;
      await fs.promises.access(file).catch(() => {
        delete song.path;
      });
    }
  }

  private placeOf(file: string): Place | undefined {
    return this.places.find(({ path: place }) => isInside(place, file));
  }

  /** Löscht, was in keinem gepackten Stück mehr vorkommt. */
  private async sweep(): Promise<void> {
    const needed = new Set(this.state.packs.flatMap(({ songs }) => songs));
    for (const [id, song] of Object.entries(this.state.songs)) {
      if (needed.has(id)) continue;
      const place = song.path && this.placeOf(song.path);
      // Ohne ihre SD-Karte ist die Datei gerade nicht zu löschen.
      if (song.path && !place) continue;
      delete this.state.songs[id];
      this.active.get(id)?.abort.abort();
      if (song.path && place) {
        await removeSong(song.path, path.join(place.path, FOLDER));
      }
    }
    this.save();
  }

  private missing(): string[] {
    const { packs, songs } = this.state;
    return [...new Set(packs.flatMap((pack) => pack.songs))].filter((id) => {
      const song = songs[id];
      return song && !song.path && !song.problem;
    });
  }

  private stopAll(): void {
    for (const { abort } of this.active.values()) abort.abort();
  }

  private resume(): void {
    this.halt = null;
    this.pump();
  }

  private pump(): void {
    if (this.isClosed) return;
    const place = this.place();
    if (place && this.status() === 'loading') {
      for (const id of this.missing()) {
        if (this.active.size >= PARALLEL) break;
        if (!this.active.has(id)) void this.load(id, place.path);
      }
    }
    const isLoading = this.active.size > 0;
    const message = {
      type: 'loading',
      left: isLoading ? this.missing().length : null,
    } as const;
    const text = JSON.stringify(message.left);
    if (text !== this.lastReport) this.options.send(message);
    this.lastReport = text;
  }

  private notice(error: unknown): void {
    if (error instanceof KofferError && error.status === 401) {
      this.halt = 'signed-out';
    } else if (error instanceof KofferError && error.status === 0) {
      this.halt = 'offline';
      this.retryTimer ??= setTimeout(() => {
        this.retryTimer = null;
        if (this.halt === 'offline') this.resume();
      }, RETRY_MS);
    }
  }

  private async load(id: string, place: string): Promise<void> {
    const song = this.state.songs[id];
    const { login } = this;
    if (!song || !login) return;
    const job = { abort: new AbortController(), bytes: 0 };
    this.active.set(id, job);
    try {
      const file = await this.fetchSong(id, song, login, place, job);
      if (this.state.songs[id] === song) {
        song.path = file;
        this.attempts.delete(id);
        this.rescan();
      } else {
        await removeSong(file, path.join(place, FOLDER));
      }
    } catch (error) {
      const reason: unknown = job.abort.signal.reason;
      this.fail(id, song, reason instanceof KofferError ? reason : error, job);
    } finally {
      this.active.delete(id);
      this.save();
      this.pump();
    }
  }

  private fail(
    id: string,
    song: Song,
    error: unknown,
    { abort }: { abort: AbortController },
  ): void {
    if (abort.signal.aborted && !(error instanceof KofferError)) return;
    if (error instanceof Error && 'code' in error && error.code === 'ENOSPC') {
      this.halt = 'full';
      return;
    }
    this.notice(error);
    const status = error instanceof KofferError ? error.status : -1;
    if (status === 0 || status === 401) return;
    console.warn('Titel nicht geladen:', id, error);
    const attempts = (this.attempts.get(id) ?? 0) + 1;
    this.attempts.set(id, attempts);
    if (status === 404) song.problem = 'Gibt es auf dem Server nicht mehr.';
    else if (attempts >= MAX_ATTEMPTS) {
      song.problem =
        status > 0 && error instanceof Error
          ? error.message
          : 'Der Titel ließ sich nicht laden.';
    }
  }

  private async fetchSong(
    id: string,
    song: Song,
    login: Login,
    place: string,
    job: { abort: AbortController; bytes: number },
  ): Promise<string> {
    const { signal } = job.abort;
    if ((await this.room(place)) < RESERVE_BYTES + song.size) {
      throw Object.assign(new Error('Kein Platz'), { code: 'ENOSPC' });
    }
    const root = path.join(place, FOLDER);
    const isNew = !fs.existsSync(root);
    const loading = path.join(root, LOADING);
    await fs.promises.mkdir(loading, { recursive: true });
    if (isNew) {
      // Sonst zeigten Galerie und andere Player die Cover und Titel doppelt.
      await fs.promises.writeFile(path.join(root, '.nomedia'), '');
      addFolder(this.options.runtime, root);
    }

    const album = song.albumId ? await this.album(song.albumId) : null;
    const isCompact =
      this.state.isCompact && isLossless(song.codec, song.container);
    const partial = path.join(loading, `${safeName(id, 'titel')}.teil`);
    const tagged = `${partial}.fertig`;
    try {
      const query = isCompact
        ? `format=opus&maxBitrate=${String(COMPACT_KBPS)}`
        : 'format=raw&maxBitrate=9216';
      let size = await download(
        login,
        `/api/stream/${encodeURIComponent(id)}?${query}`,
        partial,
        job.abort,
        (bytes) => {
          job.bytes = bytes;
        },
      );
      if (isCompact) {
        if ((await opusLength(partial)) < song.ms * 0.98 - 500) {
          throw new KofferError('Der Titel kam nur halb an.', 502);
        }
        await writeTags(partial, tagged, {
          title: song.title,
          artist: song.artist,
          album: album?.title,
          album_artist: album?.by,
          track: song.no,
          disc: song.disc,
          date: album?.releaseYear,
        });
        ({ size } = await fs.promises.stat(tagged));
      }
      signal.throwIfAborted();

      const folder = path.join(
        root,
        safeName(album?.by ?? song.artist, 'Unbekannt'),
        safeName(album?.title ?? 'Einzelne Titel', 'Album'),
      );
      await fs.promises.mkdir(folder, { recursive: true });
      const number = song.no === null ? '' : String(song.no).padStart(2, '0');
      const disc = song.disc > 1 ? `${String(song.disc)}-` : '';
      const stem = safeName(
        `${number && `${disc}${number} `}${song.title}`,
        'Titel',
      );
      const file = this.freePath(folder, stem, isCompact ? 'opus' : song.ending);
      await Promise.all([
        this.saveLyrics(id, file, signal),
        song.albumId && this.saveCover(song.albumId, folder),
      ]);
      await fs.promises.rename(isCompact ? tagged : partial, file);
      song.size = size;
      return file;
    } finally {
      await Promise.all(
        [partial, tagged].map((name) => fs.promises.rm(name, { force: true })),
      );
    }
  }

  private freePath(folder: string, stem: string, ending: string): string {
    // SD-Karten unterscheiden nicht zwischen großen und kleinen Buchstaben.
    const taken = new Set(
      Object.values(this.state.songs).flatMap(
        ({ path: file }) => file?.toLowerCase() ?? [],
      ),
    );
    for (let n = 1; ; n += 1) {
      const name = n === 1 ? stem : `${stem} (${String(n)})`;
      const file = path.join(folder, `${name}.${ending}`);
      if (!taken.has(file.toLowerCase()) && !fs.existsSync(file)) return file;
    }
  }

  private album(id: string): Promise<Album & { by: string }> {
    let found = this.albums.get(id);
    if (!found) {
      found = this.ask<AlbumDetailResponse>(
        `/api/v1/albums/${encodeURIComponent(id)}`,
      ).then(({ album, artists }) => ({
        ...album,
        by: artists[0]?.artistName ?? 'Verschiedene',
      }));
      this.albums.set(id, found);
      found.catch(() => this.albums.delete(id));
    }
    return found;
  }

  /** Viele Sammlungen haben ihr Cover nur als Bild im Ordner. Fehlt es, spielt die Musik trotzdem. */
  private saveCover(albumId: string, folder: string): Promise<void> {
    let saved = this.covers.get(folder);
    if (!saved) {
      saved = this.fetchCover(albumId, folder).catch(() => {
        this.covers.delete(folder);
      });
      this.covers.set(folder, saved);
    }
    return saved;
  }

  private async fetchCover(albumId: string, folder: string): Promise<void> {
    const { login } = this;
    const names = await fs.promises.readdir(folder);
    if (!login || names.some((name) => name.startsWith('cover.'))) return;
    const response = await request(
      login.origin,
      `/api/v1/cover/${encodeURIComponent(albumId)}?size=original`,
      {},
      login.key,
    );
    const type = response.headers.get('content-type') ?? '';
    const ending = /^image\/(jpeg|png|webp)/.exec(type)?.[1];
    const image = Buffer.from(await response.arrayBuffer());
    if (!ending) return;
    const name = `cover.${ending === 'jpeg' ? 'jpg' : ending}`;
    await fs.promises.writeFile(path.join(folder, name), image);
  }

  private async saveLyrics(
    id: string,
    file: string,
    signal: AbortSignal,
  ): Promise<void> {
    try {
      const { lyrics } = await this.ask<TrackLyricsResponse>(
        `/api/v1/tracks/${encodeURIComponent(id)}/lyrics`,
        AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
      );
      const { rawLyrics, isSynced, source } = lyrics;
      if (!rawLyrics || (source === 'embedded' && !this.state.isCompact)) return;
      const stem = file.slice(0, -path.extname(file).length);
      await fs.promises.writeFile(
        `${stem}.${isSynced ? 'lrc' : 'txt'}`,
        rawLyrics,
      );
    } catch {
      // Ohne Songtext spielt das Lied genauso.
    }
  }

  private localId(file: string): string | null {
    for (const { id, rootPath } of this.options.runtime.repos.libraries.listLibraries()) {
      if (!isInside(rootPath, file)) continue;
      const name = path.relative(rootPath, file).split(path.sep).join('/');
      const found = this.findSong.get(id, name);
      if (found) return found.id;
    }
    return null;
  }

  /** Liest neue Dateien ein, während eines langen Packens in Schüben. */
  private rescan(): void {
    this.isScanDue = true;
    this.scanning ??= this.scanAll().finally(() => {
      this.scanning = null;
    });
  }

  private async scanAll(): Promise<void> {
    while (this.isScanDue && !this.isClosed) {
      const start = Date.now();
      do {
        await wait(300);
      } while (this.active.size > 0 && Date.now() - start < SCAN_GAP_MS);
      if (this.isClosed) return;
      this.isScanDue = false;
      try {
        const folders = this.places
          .map(({ path: place }) => path.join(place, FOLDER))
          .filter((folder) => fs.existsSync(folder));
        for (const folder of folders) {
          await this.options.scan(addFolder(this.options.runtime, folder));
        }
        if (!this.isClosed) this.applyPacks();
      } catch (error) {
        console.warn('Koffer nicht eingelesen:', error);
      }
    }
  }

  /** Überträgt Playlists und Favoriten in die Mediathek auf dem Handy. */
  private applyPacks(): void {
    const { songs, packs } = this.state;
    let hasChanged = false;
    for (const pack of packs) {
      if (pack.kind !== 'playlist' && pack.kind !== 'favorites') continue;
      const tracks = pack.songs.flatMap((id) => {
        const file = songs[id]?.path;
        return (file && this.localId(file)) ?? [];
      }).filter((id) => id !== '');
      const { applied = [] } = pack;
      // Eigene Änderungen auf dem Handy bleiben, bis sich auf dem Server etwas tut.
      if (tracks.join() === applied.join()) continue;
      hasChanged = true;
      if (pack.kind === 'favorites') this.star(applied, tracks);
      else pack.playlistId = this.fillPlaylist(pack, tracks);
      pack.applied = tracks;
    }
    this.save();
    if (hasChanged) this.options.send({ type: 'changed' });
  }

  private star(before: readonly string[], now: readonly string[]): void {
    const { favorites } = this.options.runtime.repos;
    const { ownerId } = this.options;
    for (const id of now) {
      if (!before.includes(id)) {
        favorites.star({ userId: ownerId, entityType: 'track', targetId: id });
      }
    }
    for (const id of before) {
      if (!now.includes(id)) favorites.unstar(ownerId, 'track', id);
    }
  }

  private fillPlaylist(
    { playlistId, title }: Pack,
    tracks: readonly string[],
  ): string {
    const { db, repos } = this.options.runtime;
    const { playlists } = repos;
    return db.transaction(() => {
      let id = playlistId;
      try {
        if (id) playlists.updatePlaylist(id, { name: title });
      } catch {
        id = undefined;
      }
      id ??= playlists.createPlaylist({
        ownerUserId: this.options.ownerId,
        name: title,
      }).id;
      playlists.removeEntriesBatch(
        id,
        playlists.listEntries(id).map((entry) => entry.id),
      );
      playlists.addTracksBatch(id, [...tracks]);
      return id;
    })();
  }

  private read(): State {
    try {
      return {
        ...structuredClone(EMPTY),
        ...(JSON.parse(fs.readFileSync(this.options.file, 'utf8')) as State),
      };
    } catch {
      return structuredClone(EMPTY);
    }
  }

  private save(): void {
    if (this.isClosed) return;
    this.saveTimer ??= setTimeout(() => {
      this.write();
    }, 500);
  }

  /** Darin steht der Zugang zum Server, deshalb liest die Datei nur die App. */
  private write(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    const { file } = this.options;
    try {
      fs.writeFileSync(`${file}.neu`, JSON.stringify(this.state), {
        mode: 0o600,
      });
      fs.renameSync(`${file}.neu`, file);
    } catch (error) {
      console.warn('Koffer nicht gespeichert:', error);
    }
  }
}
