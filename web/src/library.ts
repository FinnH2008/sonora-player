import type { Album, Artist, AudioCodec, Track } from '@sonora/core';

/** Ein Titel, wie ihn der Android-Teil aus dem Medienindex liest (LocalApi.kt). */
export interface NativeTrack {
  id: number;
  title: string;
  /** Leer, wenn die Datei nichts nennt. */
  artist: string;
  albumArtist: string;
  album: string;
  /** Text, weil die Nummern ab Android 10 größer sind, als JavaScript genau rechnen kann. */
  albumId: string;
  durationMs: number;
  /** CD * 1000 + Titelnummer. */
  number: number;
  year: number;
  path: string;
  size: number;
  mime: string;
  addedSec: number;
  modifiedSec: number;
  genre: string;
}

export interface Genre {
  id: string;
  name: string;
  tracks: Track[];
}

export const USER_ID = 'local';
export const LIBRARY_ID = 'device';
export const UNKNOWN_ARTIST = 'Unbekannter Künstler';
export const VARIOUS_ARTISTS = 'Verschiedene Künstler';

const collator = new Intl.Collator('de', { sensitivity: 'base', numeric: true });
export const byText = (a: string, b: string) => collator.compare(a, b);
export const fold = (text: string) =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

const CODECS: Record<string, AudioCodec> = {
  mp3: 'mp3', flac: 'flac', m4a: 'aac', aac: 'aac', mp4: 'aac', m4b: 'aac',
  ogg: 'vorbis', oga: 'vorbis', opus: 'opus', wav: 'wav',
};
export const isLossless = (codec: AudioCodec) => codec === 'flac' || codec === 'wav';

const iso = (sec: number) => new Date(Math.max(0, sec) * 1000).toISOString();

/** Der Medienindex, übersetzt in die Datenformen des Sonora-Servers. */
export class Library {
  readonly tracks: Track[] = [];
  readonly albums: Album[] = [];
  readonly artists: Artist[] = [];
  readonly genres: Genre[] = [];
  readonly trackById = new Map<string, Track>();
  readonly albumById = new Map<string, Album>();
  readonly artistById = new Map<string, Artist>();
  readonly tracksByAlbum = new Map<string, Track[]>();
  readonly tracksByArtist = new Map<string, Track[]>();
  readonly albumsByArtist = new Map<string, Album[]>();
  readonly genreByTrack = new Map<string, Genre>();
  /** Gemeinsamer Ordner aller Titel, damit die Ordneransicht nicht bei „/“ beginnt. */
  readonly root: string;

  constructor(native: NativeTrack[]) {
    const artistIds = new Map<string, Artist>();
    const artist = (name: string, at: string): Artist => {
      const label = name.trim() || UNKNOWN_ARTIST;
      const key = fold(label) || label;
      let found = artistIds.get(key);
      if (!found) {
        found = {
          id: `art-${key}`, name: label, normalizedName: key, sortName: null, mbid: null,
          bio: null, imagePath: null, createdAt: at, updatedAt: at,
        };
        artistIds.set(key, found);
        this.artistById.set(found.id, found);
      }
      return found;
    };

    const groups = new Map<string, NativeTrack[]>();
    for (const n of native) push(groups, n.albumId, n);

    for (const [albumId, members] of groups) {
      const names = new Set(members.map((m) => fold(m.artist)).filter(Boolean));
      const credited = members.find((m) => m.albumArtist)?.albumArtist;
      const compilation = !credited && names.size > 1;
      const added = iso(Math.max(...members.map((m) => m.addedSec)));
      const owner = artist(credited ?? (compilation ? VARIOUS_ARTISTS : (members.find((m) => m.artist)?.artist ?? '')), added);
      const title = members[0]?.album || 'Unbekanntes Album';
      const album: Album = {
        id: `alb-${albumId}`, title, normalizedTitle: fold(title), sortTitle: null,
        albumArtistId: owner.id, releaseYear: members.find((m) => m.year > 0)?.year ?? null,
        isCompilation: compilation, releaseType: compilation ? 'compilation' : 'album',
        mbid: null, mbReleaseGroupId: null, coverArtPath: `alb-${albumId}`,
        replaygainAlbumGain: null, replaygainAlbumPeak: null, createdAt: added, updatedAt: added,
      };
      this.albums.push(album);
      this.albumById.set(album.id, album);
      push(this.albumsByArtist, owner.id, album);

      members.sort((a, b) => a.number - b.number || byText(a.title, b.title));
      for (const n of members) {
        const performer = artist(n.artist, iso(n.addedSec));
        const extension = n.path.split('.').pop()?.toLowerCase() ?? '';
        const codec = CODECS[extension] ?? (n.mime.includes('flac') ? 'flac' : 'mp3');
        const track: Track = {
          id: `trk-${n.id}`, libraryId: LIBRARY_ID, albumId: album.id, primaryArtistId: performer.id,
          artistName: performer.name, albumTitle: title, title: n.title || extension || 'Ohne Titel',
          trackNumber: n.number % 1000 || null, discNumber: Math.max(1, Math.floor(n.number / 1000)),
          durationMs: Math.max(0, n.durationMs), filePath: n.path || String(n.id),
          fileSizeBytes: Math.max(0, n.size), fileMtimeMs: Math.max(0, n.modifiedSec) * 1000,
          fileHashSha256: `local-${n.id}`, codec, container: extension || codec,
          bitrateKbps: n.durationMs > 0 && n.size > 0 ? Math.round((n.size * 8) / n.durationMs) : null,
          sampleRateHz: null, channels: null, bitsPerSample: null, mbid: null, mbReleaseTrackId: null,
          replaygainTrackGain: null, replaygainTrackPeak: null, replaygainAlbumGain: null,
          replaygainAlbumPeak: null, rawTags: {}, coverArtPath: album.coverArtPath,
          metadataStatus: 'enriched', deletedAt: null, createdAt: iso(n.addedSec),
          updatedAt: iso(n.modifiedSec),
        };
        this.tracks.push(track);
        this.trackById.set(track.id, track);
        push(this.tracksByAlbum, album.id, track);
        push(this.tracksByArtist, performer.id, track);
        if (owner.id !== performer.id) push(this.tracksByArtist, owner.id, track);
        if (n.genre.trim()) {
          const name = n.genre.trim();
          const id = `gen-${fold(name)}`;
          let genre = this.genres.find((g) => g.id === id);
          if (!genre) this.genres.push((genre = { id, name, tracks: [] }));
          genre.tracks.push(track);
          this.genreByTrack.set(track.id, genre);
        }
      }
    }
    this.artists.push(...this.artistById.values());
    this.artists.sort((a, b) => byText(a.name, b.name));
    this.albums.sort((a, b) => byText(a.title, b.title));
    this.tracks.sort((a, b) => byText(a.title, b.title));
    this.genres.sort((a, b) => b.tracks.length - a.tracks.length || byText(a.name, b.name));
    this.root = commonFolder(this.tracks.map((t) => folderOf(t.filePath)));
  }

  /** Künstlerseite: eigene Alben und solche, auf denen der Künstler mitspielt. */
  albumsOf(artistId: string): Album[] {
    const ids = new Set((this.albumsByArtist.get(artistId) ?? []).map((a) => a.id));
    for (const t of this.tracksByArtist.get(artistId) ?? []) if (t.albumId) ids.add(t.albumId);
    return this.albums.filter((a) => ids.has(a.id));
  }
}

export const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')));

function commonFolder(folders: string[]): string {
  let common = folders[0]?.split('/') ?? [];
  for (const folder of new Set(folders)) {
    const parts = folder.split('/');
    let i = 0;
    while (i < common.length && common[i] === parts[i]) i++;
    common = common.slice(0, i);
  }
  return common.join('/');
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}
