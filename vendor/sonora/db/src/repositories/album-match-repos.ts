import { type AlbumReleaseType, normalizeCatalogKey } from '@sonora/core';
import type { SqliteDatabase } from '../index.js';
import type { AlbumMerger } from './album-merge.js';
import { nowIso, parseStringArrayJson } from './shared.js';

/** Ein Titel, so wie ihn der Abgleich mit MusicBrainz braucht. */
export interface MatchTrack {
  id: string;
  title: string;
  artistName: string | null;
  discNumber: number;
  trackNumber: number | null;
  durationMs: number;
  recordingId: string | null;
}

export interface AlbumToMatch {
  id: string;
  title: string;
  artistName: string | null;
  isCompilation: boolean;
  releaseId: string | null;
  releaseGroupId: string | null;
  tracks: MatchTrack[];
}

export interface AlbumMatch {
  releaseId: string;
  releaseGroupId: string | null;
  /** Schreibweise von MusicBrainz, wenn sie nur in Zeichen abweicht. */
  title: string | null;
  releaseYear: number | null;
  releaseType: AlbumReleaseType | null;
  isVariousArtists: boolean;
  tracks: Array<{
    id: string;
    title: string | null;
    discNumber: number;
    trackNumber: number;
    recordingId: string;
  }>;
}

export interface AlbumMatchHooks {
  merger: AlbumMerger;
  syncTrackSearch: (trackId: string) => void;
}

const OPEN_ALBUMS = `
  FROM albums al
  JOIN (
    SELECT t.album_id, COUNT(*) AS n FROM tracks t
    JOIN libraries l ON l.id = t.library_id AND l.is_enabled = 1
    WHERE t.deleted_at IS NULL AND t.album_id IS NOT NULL
      AND t.metadata_status = 'enriched'
    GROUP BY t.album_id
  ) c ON c.album_id = al.id
  WHERE c.n != COALESCE(al.match_checked_tracks, -1)
    AND al.normalized_title != 'unknown album'
    AND substr(al.normalized_title, 1, 1) != '['`;

export function createAlbumMatchRepository(
  db: SqliteDatabase,
  { merger, syncTrackSearch }: AlbumMatchHooks,
) {
  function markChecked(albumId: string): void {
    db.prepare(
      `UPDATE albums SET match_checked_tracks = (
         SELECT COUNT(*) FROM tracks t
         JOIN libraries l ON l.id = t.library_id AND l.is_enabled = 1
         WHERE t.album_id = albums.id AND t.deleted_at IS NULL
           AND t.metadata_status = 'enriched'
       ) WHERE id = ?`,
    ).run(albumId);
  }

  const applyMatch = db.transaction(
    (albumId: string, match: AlbumMatch): void => {
      const album = db
        .prepare<
          [string],
          {
            title: string;
            album_artist_id: string | null;
            release_year: number | null;
            release_type: string;
            is_compilation: number;
            mbid: string | null;
            metadata_locked_fields_json: string | null;
          }
        >(
          `SELECT title, album_artist_id, release_year, release_type,
                  is_compilation, mbid, metadata_locked_fields_json
           FROM albums WHERE id = ?`,
        )
        .get(albumId);
      if (!album) return;
      const now = nowIso();

      for (const track of match.tracks) {
        const row = db
          .prepare<[string], { locked: string | null }>(
            'SELECT metadata_locked_fields_json AS locked FROM tracks WHERE id = ?',
          )
          .get(track.id);
        const locked = new Set(parseStringArrayJson(row?.locked ?? '[]'));
        db.prepare(
          `UPDATE tracks
           SET title = COALESCE(?, title),
               disc_number = COALESCE(?, disc_number),
               track_number = COALESCE(?, track_number),
               mbid = ?,
               updated_at = ?
           WHERE id = ?`,
        ).run(
          locked.has('title') ? null : track.title,
          locked.has('discNumber') ? null : track.discNumber,
          locked.has('trackNumber') ? null : track.trackNumber,
          track.recordingId,
          now,
          track.id,
        );
        if (track.title !== null) syncTrackSearch(track.id);
      }

      const locked = new Set(
        parseStringArrayJson(album.metadata_locked_fields_json ?? '[]'),
      );
      const twins = db
        .prepare<[string, string], { id: string }>(
          'SELECT id FROM albums WHERE mbid = ? AND id != ?',
        )
        .all(match.releaseId, albumId);
      for (const twin of twins) {
        if (merger.joinTwin(albumId, twin.id)) {
          db.prepare('UPDATE albums SET matched_at = ? WHERE id = ?').run(
            now,
            twin.id,
          );
          markChecked(twin.id);
          return;
        }
      }

      const title = locked.has('title')
        ? album.title
        : (match.title ?? album.title);
      // Zwei vollständige Kopien behalten verschiedene Kennungen.
      const isTaken = db
        .prepare<[string, string, string, string], { id: string }>(
          `SELECT id FROM albums
           WHERE normalized_title = ? AND COALESCE(album_artist_id, '') = ?
             AND mbid = ? AND id != ?`,
        )
        .get(
          normalizeCatalogKey(title),
          album.album_artist_id ?? '',
          match.releaseId,
          albumId,
        );
      db.prepare(
        `UPDATE OR IGNORE albums
         SET title = ?, normalized_title = ?, release_year = ?,
             release_type = ?, mbid = ?, mb_release_group_id = ?,
             matched_at = ?, updated_at = ?
         WHERE id = ?`,
      ).run(
        isTaken ? album.title : title,
        normalizeCatalogKey(isTaken ? album.title : title),
        locked.has('releaseYear')
          ? album.release_year
          : (album.release_year ?? match.releaseYear),
        locked.has('releaseType')
          ? album.release_type
          : (match.releaseType ?? album.release_type),
        isTaken ? album.mbid : match.releaseId,
        match.releaseGroupId,
        now,
        now,
        albumId,
      );
      if (match.isVariousArtists) merger.markAsSampler(albumId);
      if (title !== album.title && !isTaken) {
        for (const track of match.tracks) syncTrackSearch(track.id);
      }
      markChecked(albumId);
    },
  );

  return {
    /** Alben, die noch nie oder mit weniger Titeln verglichen wurden. */
    listOpenAlbumIds(limit: number): string[] {
      return db
        .prepare<[number], { id: string }>(
          `SELECT al.id ${OPEN_ALBUMS} ORDER BY al.created_at DESC, al.id LIMIT ?`,
        )
        .all(limit)
        .map((row) => row.id);
    },

    countOpenAlbums(): number {
      return (
        db
          .prepare<[], { n: number }>(`SELECT COUNT(*) AS n ${OPEN_ALBUMS}`)
          .get()?.n ?? 0
      );
    },

    getStats(): { matched: number; total: number } {
      return (
        db
          .prepare<[], { matched: number; total: number }>(
            `SELECT COUNT(matched_at) AS matched, COUNT(*) AS total
             FROM albums
             WHERE id IN (SELECT album_id FROM tracks WHERE deleted_at IS NULL)`,
          )
          .get() ?? { matched: 0, total: 0 }
      );
    },

    /** Vergleicht beim nächsten Durchgang alles noch einmal. */
    reopenAll(libraryId?: string): void {
      if (libraryId === undefined) {
        db.prepare(
          'UPDATE albums SET match_checked_tracks = NULL, matched_at = NULL',
        ).run();
        return;
      }
      db.prepare(
        `UPDATE albums SET match_checked_tracks = NULL, matched_at = NULL
         WHERE id IN (SELECT album_id FROM tracks WHERE library_id = ?)`,
      ).run(libraryId);
    },

    getAlbum(albumId: string): AlbumToMatch | null {
      const album = db
        .prepare<
          [string],
          {
            title: string;
            artist_name: string | null;
            is_compilation: number;
            mbid: string | null;
            mb_release_group_id: string | null;
          }
        >(
          `SELECT al.title, ar.name AS artist_name, al.is_compilation, al.mbid,
                  al.mb_release_group_id
           FROM albums al LEFT JOIN artists ar ON ar.id = al.album_artist_id
           WHERE al.id = ?`,
        )
        .get(albumId);
      if (!album) return null;
      const tracks = db
        .prepare<[string], MatchTrack>(
          `SELECT t.id, t.title, ar.name AS artistName,
                  t.disc_number AS discNumber, t.track_number AS trackNumber,
                  t.duration_ms AS durationMs, t.mbid AS recordingId
           FROM tracks t LEFT JOIN artists ar ON ar.id = t.primary_artist_id
           WHERE t.album_id = ? AND t.deleted_at IS NULL
           ORDER BY t.disc_number, t.track_number, t.title`,
        )
        .all(albumId);
      return {
        id: albumId,
        title: album.title,
        artistName: album.artist_name,
        isCompilation: album.is_compilation === 1,
        releaseId: album.mbid,
        releaseGroupId: album.mb_release_group_id,
        tracks,
      };
    },

    markChecked,

    /**
     * Übernimmt eine geprüfte Zuordnung. Von Hand gesetzte Angaben bleiben, und
     * zwei Hälften derselben Veröffentlichung wachsen zusammen.
     */
    applyMatch(albumId: string, match: AlbumMatch): void {
      applyMatch(albumId, match);
    },
  };
}

export type AlbumMatchRepository = ReturnType<
  typeof createAlbumMatchRepository
>;
