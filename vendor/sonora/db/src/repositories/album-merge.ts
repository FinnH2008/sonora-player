import { isVariousArtists, normalizeCatalogKey } from '@sonora/core';
import type { SqliteDatabase } from '../index.js';

interface AlbumRow {
  id: string;
  title: string;
  album_artist_id: string | null;
  artist_name: string | null;
  release_year: number | null;
  mb_release_group_id: string | null;
  cover_art_path: string | null;
  is_compilation: 0 | 1;
  is_locked: 0 | 1;
  created_at: string;
}

interface TrackRow {
  id: string;
  library_id: string;
  title: string;
  disc_number: number;
  track_number: number | null;
  file_path: string;
}

interface AlbumPart {
  album: AlbumRow;
  trackIds: string[];
  titles: Set<string>;
  positions: Set<string>;
  folders: Set<string>;
  libraries: Set<string>;
}

/** „Ohne Strom – Live“ und „Ohne Strom - Live“ sind derselbe Name. */
export function looseKey(value: string): string {
  const plain = normalizeCatalogKey(value)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  return plain || normalizeCatalogKey(value);
}

function shared(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  let count = 0;
  for (const value of a) if (b.has(value)) count += 1;
  return count;
}

/** „Unheilig feat. Gast“ führt zu „Unheilig“. */
function isSameLead(a: string | null, b: string | null): boolean {
  if (a === null || b === null) return true;
  const lead = (name: string) =>
    looseKey(name.split(/\s+(?:feat\.?|ft\.?|featuring)\s+/i)[0] ?? name);
  return lead(a) === lead(b);
}

/**
 * Entscheidet, ob zwei gleichnamige Alben Teile eines einzigen sind. Doppelte
 * Lieder sprechen für zwei Ausgaben, belegte Plätze für zwei Alben gleichen
 * Namens. Beide bleiben getrennt.
 */
function belongTogether(a: AlbumPart, b: AlbumPart): boolean {
  if (shared(a.libraries, b.libraries) === 0) return false;
  const smaller = Math.min(a.trackIds.length, b.trackIds.length);
  const doubles = shared(a.titles, b.titles);
  const clashes = shared(a.positions, b.positions);
  const groupA = a.album.mb_release_group_id;
  const groupB = b.album.mb_release_group_id;
  const hasOtherGroup = groupA !== null && groupB !== null && groupA !== groupB;

  if (shared(a.folders, b.folders) > 0) {
    return doubles * 2 < smaller && !(hasOtherGroup && clashes > 0);
  }
  if (a.album.album_artist_id !== b.album.album_artist_id) return false;
  if (doubles > 0 || clashes > 0 || hasOtherGroup) return false;
  if (groupA !== null && groupA === groupB) return true;
  const { release_year: yearA } = a.album;
  const { release_year: yearB } = b.album;
  return yearA === null || yearB === null || Math.abs(yearA - yearB) <= 1;
}

function add(target: AlbumPart, part: AlbumPart): void {
  target.trackIds.push(...part.trackIds);
  for (const key of ['titles', 'positions', 'folders', 'libraries'] as const) {
    for (const value of part[key]) target[key].add(value);
  }
}

/** Diese Namen sind Sammelbecken und kein Album. */
function isPlaceholder(title: string): boolean {
  return /^\s*\[/.test(title) || normalizeCatalogKey(title) === 'unknown album';
}

export interface AlbumMergeHooks {
  syncTrackSearch: (trackId: string) => void;
  /** Liefert die ID von „Various Artists“ und legt sie bei Bedarf an. */
  getVariousArtistsId: () => string;
}

/**
 * Führt Alben zusammen, die nur zerfallen sind, weil ihre Titel verschiedene
 * MusicBrainz-Kennungen, Schreibweisen oder Künstler tragen, und erkennt dabei
 * Sampler ohne Kennzeichnung. Läuft nach dem Einlesen, nie in einer Anfrage.
 */
export function createAlbumMerger(db: SqliteDatabase, hooks: AlbumMergeHooks) {
  const albumColumns = `al.id, al.title, al.album_artist_id,
    ar.name AS artist_name, al.release_year, al.mb_release_group_id,
    al.cover_art_path, al.is_compilation,
    al.metadata_locked_fields_json != '[]' AS is_locked, al.created_at`;

  function readPart(album: AlbumRow): AlbumPart {
    const tracks = db
      .prepare<[string], TrackRow>(
        `SELECT id, library_id, title, disc_number, track_number, file_path
         FROM tracks WHERE album_id = ? AND deleted_at IS NULL`,
      )
      .all(album.id);
    return {
      album,
      trackIds: tracks.map((track) => track.id),
      titles: new Set(tracks.map((track) => looseKey(track.title))),
      positions: new Set(
        tracks.flatMap((track) =>
          track.track_number === null
            ? []
            : [`${String(track.disc_number)}:${String(track.track_number)}`],
        ),
      ),
      folders: new Set(
        tracks.map(
          (track) =>
            `${track.library_id}:${track.file_path.slice(0, track.file_path.lastIndexOf('/') + 1)}`,
        ),
      ),
      libraries: new Set(tracks.map((track) => track.library_id)),
    };
  }

  function merge(target: AlbumPart, part: AlbumPart): void {
    const from = part.album.id;
    const to = target.album.id;
    db.prepare('UPDATE tracks SET album_id = ? WHERE album_id = ?').run(
      to,
      from,
    );
    // Was schon beim Ziel steht, verschwindet mit dem aufgelösten Album.
    for (const table of ['favorites', 'collection_items'] as const) {
      db.prepare(
        `UPDATE OR IGNORE ${table} SET album_id = ? WHERE album_id = ?`,
      ).run(to, from);
    }
    db.prepare(
      `UPDATE albums
       SET cover_art_path = COALESCE(cover_art_path, ?),
           release_year = COALESCE(release_year, ?),
           mb_release_group_id = COALESCE(mb_release_group_id, ?),
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ?`,
    ).run(
      part.album.cover_art_path,
      part.album.release_year,
      part.album.mb_release_group_id,
      to,
    );
    db.prepare('DELETE FROM albums WHERE id = ?').run(from);
    for (const trackId of part.trackIds) hooks.syncTrackSearch(trackId);
    add(target, part);
  }

  /** Anteil des Ordners, der zu diesen Alben gehört. */
  function ownsFolder(folder: string, trackIds: number): boolean {
    const split = folder.indexOf(':');
    const directory = folder.slice(split + 1);
    const total = db
      .prepare<[string, string, string, number], { n: number }>(
        `SELECT COUNT(*) AS n FROM tracks
         WHERE library_id = ? AND deleted_at IS NULL
           AND file_path >= ? AND file_path < ? || char(1114111)
           AND instr(substr(file_path, ? + 1), '/') = 0`,
      )
      .get(folder.slice(0, split), directory, directory, directory.length);
    return trackIds >= (total?.n ?? 0) * 0.8;
  }

  function isVarious(part: AlbumPart): boolean {
    return isVariousArtists(part.album.artist_name ?? '');
  }

  /**
   * Ein Ordner, ein Albumname, aber verschiedene Albumkünstler: Hat einer die
   * Mehrheit, gehört das Album ihm. Sonst ist es ab drei Künstlern ein Sampler.
   */
  function joinArtists(parts: AlbumPart[]): number {
    let merged = 0;
    const folders = new Set(parts.flatMap((part) => [...part.folders]));
    for (const folder of folders) {
      const group = parts.filter(
        (part) => part.trackIds.length > 0 && part.folders.has(folder),
      );
      const [first] = group;
      if (!first || group.length < 2) continue;
      const count = group.reduce((sum, part) => sum + part.trackIds.length, 0);
      const sizes = (key: 'titles' | 'positions') => ({
        all: group.reduce((sum, part) => sum + part[key].size, 0),
        unique: new Set(group.flatMap((part) => [...part[key]])).size,
      });
      const titles = sizes('titles');
      const positions = sizes('positions');
      if (
        titles.unique !== titles.all ||
        positions.unique !== positions.all ||
        positions.all < count * 0.8 ||
        !ownsFolder(folder, count)
      ) {
        continue;
      }
      const various = group.find(isVarious);
      const major = group.find((part) => part.trackIds.length > count / 2);
      if (!various && !major && group.length < 3) continue;

      const target = various ?? major ?? first;
      for (const part of group) {
        if (part === target) continue;
        merge(target, part);
        part.trackIds = [];
        merged += 1;
      }
      if (!major || various) markAsSampler(target.album.id);
    }
    return merged;
  }

  function markAsSampler(albumId: string): void {
    const artistId = hooks.getVariousArtistsId();
    db.prepare(
      `UPDATE OR IGNORE albums
       SET album_artist_id = ?,
           is_compilation = 1,
           release_type = CASE WHEN release_type = 'album'
             AND metadata_locked_fields_json NOT LIKE '%"releaseType"%'
             THEN 'compilation' ELSE release_type END
       WHERE id = ? AND metadata_locked_fields_json NOT LIKE '%"isCompilation"%'`,
    ).run(artistId, albumId);
    db.prepare('DELETE FROM album_artists WHERE album_id = ?').run(albumId);
    db.prepare(
      `INSERT OR IGNORE INTO album_artists (album_id, artist_id, position)
       SELECT id, album_artist_id, 0 FROM albums
       WHERE id = ? AND album_artist_id IS NOT NULL`,
    ).run(albumId);
    for (const { id } of db
      .prepare<[string], { id: string }>(
        'SELECT id FROM tracks WHERE album_id = ? AND deleted_at IS NULL',
      )
      .all(albumId)) {
      hooks.syncTrackSearch(id);
    }
  }

  function joinParts(parts: readonly AlbumPart[]): {
    kept: AlbumPart[];
    merged: number;
  } {
    const kept: AlbumPart[] = [];
    let merged = 0;
    for (const part of parts) {
      const target = kept.find(
        (candidate) =>
          isSameLead(candidate.album.artist_name, part.album.artist_name) &&
          belongTogether(candidate, part),
      );
      if (target) {
        merge(target, part);
        merged += 1;
      } else {
        kept.push(part);
      }
    }
    return { kept, merged };
  }

  const healGroup = db.transaction((albums: readonly AlbumRow[]): number => {
    const parts = albums
      .map(readPart)
      .filter((part) => part.trackIds.length > 0)
      .sort(
        (a, b) =>
          b.album.is_locked - a.album.is_locked ||
          b.trackIds.length - a.trackIds.length ||
          a.album.created_at.localeCompare(b.album.created_at) ||
          a.album.id.localeCompare(b.album.id),
      );
    const { kept, merged } = joinParts(parts);
    return merged + joinArtists(kept);
  });

  return {
    /** Liefert die Zahl der aufgelösten Alben. */
    mergeSplitAlbums(): number {
      let total = 0;
      // Ein Sampler auf zwei CDs wächst erst je CD und dann als Ganzes zusammen.
      for (let round = 0; round < 3; round += 1) {
        const byTitle = new Map<string, AlbumRow[]>();
        for (const row of db
          .prepare<[], AlbumRow>(
            `SELECT ${albumColumns} FROM albums al
             LEFT JOIN artists ar ON ar.id = al.album_artist_id`,
          )
          .iterate()) {
          if (isPlaceholder(row.title)) continue;
          const key = looseKey(row.title);
          const list = byTitle.get(key);
          if (list) list.push(row);
          else byTitle.set(key, [row]);
        }
        let merged = 0;
        for (const albums of byTitle.values()) {
          if (albums.length > 1) merged += healGroup(albums);
        }
        if (merged === 0) break;
        total += merged;
      }
      return total;
    },

    /** Vereint ein Album mit dem Zwilling, wenn sich kein Titel doppelt. */
    joinTwin(albumId: string, twinId: string): boolean {
      const read = db.prepare<[string], AlbumRow>(
        `SELECT ${albumColumns} FROM albums al
         LEFT JOIN artists ar ON ar.id = al.album_artist_id WHERE al.id = ?`,
      );
      const album = read.get(albumId);
      const twin = read.get(twinId);
      if (!album || !twin) return false;
      const [target, part] = [readPart(twin), readPart(album)];
      if (
        shared(target.libraries, part.libraries) === 0 ||
        shared(target.titles, part.titles) > 0
      ) {
        return false;
      }
      merge(target, part);
      return true;
    },

    markAsSampler,
  };
}

export type AlbumMerger = ReturnType<typeof createAlbumMerger>;
