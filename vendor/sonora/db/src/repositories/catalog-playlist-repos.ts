import {
  type Album,
  type AlbumArtistCredit,
  type AlbumDetailResponse,
  type Artist,
  type AudioCodec,
  type AudioQualityFilter,
  type CodecSummary,
  type ContinueListeningItem,
  DatabaseError,
  type EnrichmentStatus,
  type Favorite,
  type FavoriteEntityType,
  type FolderBrowseResponse,
  type FolderEntry,
  type Genre,
  type LibraryInspectorResponse,
  type LibraryPublicSummary,
  normalizeCatalogKey,
  NotFoundError,
  type PlayHistoryEntry,
  type Playlist,
  type PlaylistTrackEntry,
  type Track,
  type TrackArtistCredit,
  type TrackArtistRole,
  type TrackDetailResponse,
  type TrackMetadataStatus,
  type TrackPlaybackProgress,
  type UserPlayQueueState,
  ValidationError,
  type AudioQuality,
  lowestAudioQuality,
  resolveAudioQuality,
  VARIOUS_ARTISTS,
} from '@sonora/core';
import { createStatementCache, type SqliteDatabase } from '../index.js';
import { createAlbumMatchRepository } from './album-match-repos.js';
import { createAlbumMerger, looseKey } from './album-merge.js';
import {
  buildAllowedLibrariesFragment,
  nowIso,
  generateId,
  escapeSqlLike,
  parseStringArrayJson,
  type ArtistRow,
  type AlbumRow,
  type TrackRow,
  type PlaylistRow,
  type PlaylistTrackRow,
  type FavoriteRow,
  type PlayHistoryRow,
  type UserTrackProgressRow,
  type UserPlayQueueRow,
  mapArtistRow,
  mapAlbumRow,
  mapTrackRow,
  trackSelectColumns,
  mapPlaylistRow,
  mapPlaylistTrackRow,
  mapFavoriteRow,
  mapPlayHistoryRow,
  mapUserTrackProgressRow,
  type ArtistListFilterOptions,
  type AlbumListFilterOptions,
  type CatalogScopeFilterOptions,
  type ExtendedCatalogSortBy,
  type TrackListFilterOptions,
  type TrackScanIndexEntry,
  type UpsertSkeletonTrackInput,
  type EnrichTrackMetadataInput,
  type UpdateTrackMetadataInput,
  type UpdateAlbumMetadataInput,
  type UpdateArtistMetadataInput,
  type UpsertArtistInput,
  type UpsertAlbumInput,
  type UpsertTrackInput,
  type TrackArtistCreditInput,
  type AlbumArtistCreditInput,
  type CreatePlaylistInput,
  type StarEntityInput,
  type RecordPlayInput,
} from './shared.js';

const CODEC_LABELS: Record<AudioCodec, string> = {
  flac: 'FLAC (Lossless)',
  wav: 'WAV (Unkomprimiert)',
  opus: 'Opus',
  aac: 'AAC / M4A',
  vorbis: 'Ogg Vorbis',
  mp3: 'MP3',
};

const CODEC_PRIORITY: Record<AudioCodec, number> = {
  flac: 0,
  wav: 1,
  opus: 2,
  aac: 3,
  vorbis: 4,
  mp3: 5,
};

function buildTrackScopeFilterFragment(
  alias: string,
  options?: CatalogScopeFilterOptions,
): { sql: string; params: Array<string | number> } {
  if (!options) {
    return { sql: '', params: [] };
  }
  const clauses: string[] = [];
  const params: Array<string | number> = [];

  if (options.losslessVerifiedOnly) {
    clauses.push(
      `(${alias}.codec IN ('flac', 'wav') OR UPPER(${alias}.container) = 'ALAC')`,
      `COALESCE(${alias}.is_dj_remix, 0) = 0`,
      `NOT EXISTS (SELECT 1 FROM track_audio_features taf_u WHERE taf_u.track_id = ${alias}.id AND taf_u.status = 'completed' AND taf_u.is_upsampled_suspect = 1)`,
    );
  }

  if (options.qualityTier === 'dsd') {
    clauses.push(`UPPER(${alias}.container) IN ('DSF', 'DFF')`);
  } else if (options.qualityTier === 'hires') {
    clauses.push(
      `UPPER(${alias}.container) NOT IN ('DSF', 'DFF')`,
      `(${alias}.codec IN ('flac', 'wav') OR UPPER(${alias}.container) = 'ALAC')`,
      `(COALESCE(${alias}.bits_per_sample, 0) >= 24 OR COALESCE(${alias}.sample_rate_hz, 0) >= 96000)`,
    );
  } else if (options.qualityTier === 'cd') {
    clauses.push(
      `UPPER(${alias}.container) NOT IN ('DSF', 'DFF')`,
      `(${alias}.codec IN ('flac', 'wav') OR UPPER(${alias}.container) = 'ALAC')`,
      `COALESCE(${alias}.bits_per_sample, 0) < 24`,
      `COALESCE(${alias}.sample_rate_hz, 0) < 96000`,
    );
  } else if (options.qualityTier === 'lossy') {
    clauses.push(
      `${alias}.codec IN ('mp3', 'aac', 'vorbis', 'opus')`,
      `UPPER(${alias}.container) <> 'ALAC'`,
    );
  }

  if (options.dlnaFlag === 'fav') {
    clauses.push(
      `(EXISTS (SELECT 1 FROM favorites fav_t WHERE fav_t.entity_type = 'track' AND fav_t.track_id = ${alias}.id) OR EXISTS (SELECT 1 FROM user_track_ratings utr_t WHERE utr_t.track_id = ${alias}.id AND utr_t.rating >= 4))`,
    );
  } else if (options.dlnaFlag === 'unmatched') {
    clauses.push(`${alias}.mbid IS NULL`);
  } else if (options.dlnaFlag === 'upsampled') {
    clauses.push(
      `EXISTS (SELECT 1 FROM track_audio_features taf_f WHERE taf_f.track_id = ${alias}.id AND taf_f.status = 'completed' AND taf_f.is_upsampled_suspect = 1)`,
    );
  }

  if (options.djRemixOnly) {
    clauses.push(`COALESCE(${alias}.is_dj_remix, 0) = 1`);
  } else if (options.excludeDjRemixes) {
    clauses.push(`COALESCE(${alias}.is_dj_remix, 0) = 0`);
  }

  if (options.setTag !== undefined) {
    clauses.push(`LOWER(COALESCE(${alias}.set_tag, '')) = LOWER(?)`);
    params.push(options.setTag);
  }

  if (clauses.length === 0) {
    return { sql: '', params: [] };
  }
  return {
    sql: ` AND ${clauses.join(' AND ')}`,
    params,
  };
}

function buildAudioQualitySqlClause(
  alias: string,
  quality: AudioQualityFilter,
): string {
  const losslessExpr = `(${alias}.codec IN ('flac', 'wav') OR UPPER(${alias}.container) IN ('ALAC', 'DSF', 'DFF', 'DSD', 'APE', 'AIFF', 'WAVPACK'))`;
  if (quality === 'lossless') {
    return losslessExpr;
  }
  if (quality === 'hires') {
    return `(${losslessExpr} AND (COALESCE(${alias}.sample_rate_hz, 0) > 48000 OR COALESCE(${alias}.bits_per_sample, 0) >= 24 OR UPPER(${alias}.container) IN ('DSF', 'DFF', 'DSD')))`;
  }
  return `NOT ${losslessExpr}`;
}

function buildArtistWhereClause(options?: ArtistListFilterOptions): {
  whereSql: string;
  params: Array<string | number>;
} {
  const params: Array<string | number> = [];
  const subParts: string[] = [];
  const subParams: Array<string | number> = [];
  const allowedFrag = buildAllowedLibrariesFragment(
    't.library_id',
    options?.allowedLibraryIds,
  );
  if (allowedFrag.sql) {
    subParts.push(allowedFrag.sql);
    subParams.push(...allowedFrag.params);
  }
  if (options?.libraryId) {
    subParts.push(' AND t.library_id = ?');
    subParams.push(options.libraryId);
  }
  if (options?.codec !== undefined) {
    subParts.push(' AND t.codec = ?');
    subParams.push(options.codec);
  }
  if (options?.quality !== undefined) {
    subParts.push(` AND ${buildAudioQualitySqlClause('t', options.quality)}`);
  }
  const scopeFrag = buildTrackScopeFilterFragment('t', options);
  if (scopeFrag.sql) {
    subParts.push(scopeFrag.sql);
    subParams.push(...scopeFrag.params);
  }
  const subFilter = subParts.join('');
  for (let i = 0; i < 4; i += 1) {
    params.push(...subParams);
  }

  const whereClauses: string[] = [
    `(
      EXISTS (
        SELECT 1 FROM tracks t
        JOIN libraries l ON l.id = t.library_id
        WHERE t.primary_artist_id = a.id
          AND t.deleted_at IS NULL
          AND l.is_enabled = 1${subFilter}
      )
      OR EXISTS (
        SELECT 1 FROM track_artists ta
        JOIN tracks t ON t.id = ta.track_id
        JOIN libraries l ON l.id = t.library_id
        WHERE ta.artist_id = a.id
          AND t.deleted_at IS NULL
          AND l.is_enabled = 1${subFilter}
      )
      OR EXISTS (
        SELECT 1 FROM albums al
        JOIN tracks t ON t.album_id = al.id
        JOIN libraries l ON l.id = t.library_id
        WHERE al.album_artist_id = a.id
          AND t.deleted_at IS NULL
          AND l.is_enabled = 1${subFilter}
      )
      OR EXISTS (
        SELECT 1 FROM album_artists aa
        JOIN tracks t ON t.album_id = aa.album_id
        JOIN libraries l ON l.id = t.library_id
        WHERE aa.artist_id = a.id
          AND t.deleted_at IS NULL
          AND l.is_enabled = 1${subFilter}
      )
    )`,
  ];

  const rawQ = options?.q?.trim();
  if (rawQ) {
    const tokens = rawQ.split(/\s+/).filter(Boolean).slice(0, 6);
    for (const token of tokens) {
      const norm = normalizeCatalogKey(token);
      const normPat = `%${escapeSqlLike(norm || token.toLowerCase())}%`;
      const rawPat = `%${escapeSqlLike(token)}%`;
      whereClauses.push(
        "(a.normalized_name LIKE ? ESCAPE '\\' OR LOWER(a.name) LIKE LOWER(?) ESCAPE '\\')",
      );
      params.push(normPat, rawPat);
    }
  }

  return {
    whereSql: whereClauses.join(' AND '),
    params,
  };
}

/** Tracks an artist leads or is credited on. Binds the artist id twice. */
const ARTIST_TRACK_IDS_SQL = `
  SELECT id FROM tracks WHERE primary_artist_id = ?
  UNION
  SELECT track_id FROM track_artists WHERE artist_id = ?`;

const MAX_FOLDER_COVERS = 3;

interface FolderTrackRow {
  id: string;
  file_path: string;
  album_id: string | null;
  has_cover: 0 | 1;
}

export function createCatalogAndPlaylistRepositories(db: SqliteDatabase) {
  const stmtCache = createStatementCache(db);

  function deleteTrackFtsEntry(trackId: string, rowid?: number | bigint): void {
    if (rowid !== undefined) {
      const res = stmtCache
        .prepare<[number | bigint, string]>(
          'DELETE FROM tracks_fts WHERE rowid = ? AND track_id = ?',
        )
        .run(rowid, trackId);
      if (res.changes > 0) {
        return;
      }
    }
    stmtCache
      .prepare<[string]>('DELETE FROM tracks_fts WHERE track_id = ?')
      .run(trackId);
  }

  function insertTrackFtsEntry(params: {
    rowid?: number | bigint;
    trackId: string;
    title: string;
    artistNames: string;
    albumTitle: string;
    genreNames: string;
  }): void {
    if (params.rowid !== undefined) {
      try {
        stmtCache
          .prepare<[number | bigint, string, string, string, string, string]>(
            `INSERT INTO tracks_fts (rowid, track_id, title, artist_names, album_title, genre_names)
             VALUES (?, ?, ?, ?, ?, ?)`,
          )
          .run(
            params.rowid,
            params.trackId,
            params.title,
            params.artistNames,
            params.albumTitle,
            params.genreNames,
          );
        return;
      } catch {
        // Fallback to auto-assigned rowid if an older FTS entry occupies that rowid
      }
    }
    stmtCache
      .prepare<[string, string, string, string, string]>(
        `INSERT INTO tracks_fts (track_id, title, artist_names, album_title, genre_names)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(
        params.trackId,
        params.title,
        params.artistNames,
        params.albumTitle,
        params.genreNames,
      );
  }

  function syncTrackFts(trackId: string, hasNoEntryYet = false): void {
    const trackRow = stmtCache
      .prepare<
        [string],
        {
          rowid: number | bigint;
          id: string;
          title: string;
          primary_artist_id: string | null;
          album_id: string | null;
          deleted_at: string | null;
        }
      >(
        'SELECT rowid, id, title, primary_artist_id, album_id, deleted_at FROM tracks WHERE id = ?',
      )
      .get(trackId);

    if (!trackRow) {
      deleteTrackFtsEntry(trackId);
      return;
    }

    if (!hasNoEntryYet) {
      deleteTrackFtsEntry(trackId, trackRow.rowid);
    }

    if (trackRow.deleted_at !== null) {
      return;
    }

    const albumRow = trackRow.album_id
      ? stmtCache
          .prepare<[string], { title: string; album_artist_id: string | null }>(
            'SELECT title, album_artist_id FROM albums WHERE id = ?',
          )
          .get(trackRow.album_id)
      : undefined;

    const artistRows = stmtCache
      .prepare<[string], { name: string }>(
        `SELECT a.name
         FROM track_artists ta
         JOIN artists a ON a.id = ta.artist_id
         WHERE ta.track_id = ?
         ORDER BY ta.position ASC`,
      )
      .all(trackId);

    const artistNamesSet = new Set<string>();
    for (const row of artistRows) {
      artistNamesSet.add(row.name);
    }

    if (trackRow.primary_artist_id) {
      const primaryArtistRow = stmtCache
        .prepare<[string], { name: string }>(
          'SELECT name FROM artists WHERE id = ?',
        )
        .get(trackRow.primary_artist_id);
      if (primaryArtistRow) {
        artistNamesSet.add(primaryArtistRow.name);
      }
    }

    if (albumRow?.album_artist_id) {
      const albumArtistRow = stmtCache
        .prepare<[string], { name: string }>(
          'SELECT name FROM artists WHERE id = ?',
        )
        .get(albumRow.album_artist_id);
      if (albumArtistRow) {
        artistNamesSet.add(albumArtistRow.name);
      }
    }

    if (trackRow.album_id) {
      const albumArtistRows = stmtCache
        .prepare<[string], { name: string }>(
          `SELECT a.name
           FROM album_artists aa
           JOIN artists a ON a.id = aa.artist_id
           WHERE aa.album_id = ?
           ORDER BY aa.position ASC`,
        )
        .all(trackRow.album_id);
      for (const row of albumArtistRows) {
        artistNamesSet.add(row.name);
      }
    }

    const genreRows = stmtCache
      .prepare<[string], { name: string }>(
        `SELECT g.name
         FROM track_genres tg
         JOIN genres g ON g.id = tg.genre_id
         WHERE tg.track_id = ?
         ORDER BY g.name ASC`,
      )
      .all(trackId);

    insertTrackFtsEntry({
      rowid: trackRow.rowid,
      trackId,
      title: trackRow.title,
      artistNames: Array.from(artistNamesSet).join(' '),
      albumTitle: albumRow?.title ?? '',
      genreNames: genreRows.map((r) => r.name).join(' '),
    });
  }

  function buildFtsPrefixQuery(rawQuery: string): string | null {
    const tokens = rawQuery.normalize('NFC').match(/[\p{L}\p{N}]+/gu);
    if (!tokens || tokens.length === 0) {
      return null;
    }
    return tokens.map((token) => `"${token}"*`).join(' AND ');
  }

  function upsertTrackInternal(
    input: UpsertTrackInput,
    shouldSyncFts: boolean,
  ): { track: Track; isNew: boolean } {
    const existing = db
      .prepare<[string, string], TrackRow>(
        'SELECT * FROM tracks WHERE library_id = ? AND file_path = ?',
      )
      .get(input.libraryId, input.filePath);

    const now = nowIso();
    const rawTagsJson = JSON.stringify(input.rawTags ?? {});

    if (existing) {
      db.prepare(
        `UPDATE tracks
         SET album_id = ?,
             primary_artist_id = ?,
             title = ?,
             track_number = ?,
             disc_number = ?,
             duration_ms = ?,
             file_size_bytes = ?,
             file_mtime_ms = ?,
             file_hash_sha256 = ?,
             codec = ?,
             container = ?,
             bitrate_kbps = ?,
             sample_rate_hz = ?,
             channels = ?,
             bits_per_sample = ?,
             mbid = ?,
             mb_release_track_id = ?,
             replaygain_track_gain = ?,
             replaygain_track_peak = ?,
             replaygain_album_gain = ?,
             replaygain_album_peak = ?,
              raw_tags_json = ?,
              cover_art_path = ?,
              is_dj_remix = ?,
              set_tag = ?,
              deleted_at = NULL,
              updated_at = ?
         WHERE id = ?`,
      ).run(
        input.albumId ?? null,
        input.primaryArtistId ?? null,
        input.title.trim(),
        input.trackNumber ?? null,
        input.discNumber ?? 1,
        input.durationMs,
        input.fileSizeBytes,
        input.fileMtimeMs,
        input.fileHashSha256,
        input.codec,
        input.container,
        input.bitrateKbps ?? null,
        input.sampleRateHz ?? null,
        input.channels ?? null,
        input.bitsPerSample ?? null,
        input.mbid ?? null,
        input.mbReleaseTrackId ?? null,
        input.replaygainTrackGain ?? null,
        input.replaygainTrackPeak ?? null,
        input.replaygainAlbumGain ?? null,
        input.replaygainAlbumPeak ?? null,
        rawTagsJson,
        input.coverArtPath ?? null,
        input.isDjRemix ? 1 : 0,
        input.setTag ?? null,
        now,
        existing.id,
      );
      if (existing.file_hash_sha256 !== input.fileHashSha256) {
        db.prepare('DELETE FROM track_lyrics_cache WHERE track_id = ?').run(
          existing.id,
        );
      }
      if (shouldSyncFts) {
        syncTrackFts(existing.id);
      }
      return { track: catalog.getTrackById(existing.id), isNew: false };
    }

    const id = input.id ?? generateId();
    db.prepare(
      `INSERT INTO tracks (
         id, library_id, album_id, primary_artist_id, title, track_number, disc_number,
         duration_ms, file_path, file_size_bytes, file_mtime_ms, file_hash_sha256,
         codec, container, bitrate_kbps, sample_rate_hz, channels, bits_per_sample,
         mbid, mb_release_track_id, replaygain_track_gain, replaygain_track_peak,
         replaygain_album_gain, replaygain_album_peak, raw_tags_json, cover_art_path,
         is_dj_remix, set_tag,
         deleted_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
    ).run(
      id,
      input.libraryId,
      input.albumId ?? null,
      input.primaryArtistId ?? null,
      input.title.trim(),
      input.trackNumber ?? null,
      input.discNumber ?? 1,
      input.durationMs,
      input.filePath,
      input.fileSizeBytes,
      input.fileMtimeMs,
      input.fileHashSha256,
      input.codec,
      input.container,
      input.bitrateKbps ?? null,
      input.sampleRateHz ?? null,
      input.channels ?? null,
      input.bitsPerSample ?? null,
      input.mbid ?? null,
      input.mbReleaseTrackId ?? null,
      input.replaygainTrackGain ?? null,
      input.replaygainTrackPeak ?? null,
      input.replaygainAlbumGain ?? null,
      input.replaygainAlbumPeak ?? null,
      rawTagsJson,
      input.coverArtPath ?? null,
      input.isDjRemix ? 1 : 0,
      input.setTag ?? null,
      now,
      now,
    );
    if (shouldSyncFts) {
      syncTrackFts(id, true);
    }
    return { track: catalog.getTrackById(id), isNew: true };
  }

  function setTrackArtistsInternal(
    trackId: string,
    credits: TrackArtistCreditInput[],
    shouldSyncFts: boolean,
  ): void {
    db.prepare('DELETE FROM track_artists WHERE track_id = ?').run(trackId);
    const insertStmt = db.prepare(
      'INSERT INTO track_artists (track_id, artist_id, role, position) VALUES (?, ?, ?, ?)',
    );
    for (const credit of credits) {
      insertStmt.run(
        trackId,
        credit.artistId,
        credit.role ?? 'main',
        credit.position,
      );
    }
    if (shouldSyncFts) {
      syncTrackFts(trackId);
    }
  }

  function setTrackGenresInternal(
    trackId: string,
    genreNames: string[],
    shouldSyncFts: boolean,
  ): Genre[] {
    db.prepare('DELETE FROM track_genres WHERE track_id = ?').run(trackId);
    const selectGenreStmt = db.prepare<[string], { id: string; name: string }>(
      'SELECT id, name FROM genres WHERE name = ?',
    );
    const insertGenreStmt = db.prepare(
      'INSERT INTO genres (id, name) VALUES (?, ?)',
    );
    const linkStmt = db.prepare(
      'INSERT OR IGNORE INTO track_genres (track_id, genre_id) VALUES (?, ?)',
    );

    const assigned: Genre[] = [];
    for (const rawName of genreNames) {
      const cleanName = rawName.trim();
      if (!cleanName) continue;
      let genre = selectGenreStmt.get(cleanName);
      if (!genre) {
        const newId = generateId();
        insertGenreStmt.run(newId, cleanName);
        genre = { id: newId, name: cleanName };
      }
      linkStmt.run(trackId, genre.id);
      assigned.push(genre);
    }
    if (shouldSyncFts) {
      syncTrackFts(trackId);
    }
    return assigned;
  }

  function requeueTracksToDiscovered(options?: {
    libraryId?: string | undefined;
    includeFailed?: boolean | undefined;
    missingCoversOnly?: boolean | undefined;
  }): number {
    const now = nowIso();
    const statusClause =
      options?.includeFailed === false
        ? "metadata_status = 'enriched'"
        : "metadata_status IN ('enriched', 'failed')";
    const coverClause = options?.missingCoversOnly
      ? "AND cover_art_path IS NULL AND COALESCE(metadata_locked_fields_json, '[]') NOT LIKE '%\"coverArtPath\"%'"
      : '';
    if (options?.libraryId) {
      const res = db
        .prepare<[string, string]>(
          `UPDATE tracks
           SET metadata_status = 'discovered',
               metadata_error = NULL,
               updated_at = ?
           WHERE deleted_at IS NULL
             AND ${statusClause}
             ${coverClause}
             AND library_id = ?
             AND library_id IN (SELECT id FROM libraries WHERE is_enabled = 1)`,
        )
        .run(now, options.libraryId);
      return res.changes;
    }

    const res = db
      .prepare<[string]>(
        `UPDATE tracks
         SET metadata_status = 'discovered',
             metadata_error = NULL,
             updated_at = ?
         WHERE deleted_at IS NULL
           AND ${statusClause}
           ${coverClause}
           AND library_id IN (SELECT id FROM libraries WHERE is_enabled = 1)`,
      )
      .run(now);
    return res.changes;
  }

  /** Ergänzt die Klangqualität aller Alben mit einer einzigen Abfrage. */
  function mapAlbumRows(rows: readonly AlbumRow[]): Album[] {
    if (rows.length === 0) return [];
    const byAlbum = new Map<string, AudioQuality[]>();
    const formats = stmtCache
      .prepare<
        [string],
        {
          album_id: string;
          codec: string;
          container: string | null;
          bits_per_sample: number | null;
          sample_rate_hz: number | null;
        }
      >(
        `SELECT DISTINCT album_id, codec, container, bits_per_sample, sample_rate_hz
         FROM tracks
         WHERE deleted_at IS NULL
           AND album_id IN (SELECT value FROM json_each(?))`,
      )
      .all(JSON.stringify(rows.map((row) => row.id)));
    for (const format of formats) {
      const quality = resolveAudioQuality({
        codec: format.codec,
        container: format.container,
        bitsPerSample: format.bits_per_sample,
        sampleRateHz: format.sample_rate_hz,
      });
      const known = byAlbum.get(format.album_id);
      if (known) known.push(quality);
      else byAlbum.set(format.album_id, [quality]);
    }
    return rows.map((row) => ({
      ...mapAlbumRow(row),
      quality: lowestAudioQuality(byAlbum.get(row.id) ?? []),
    }));
  }

  const albumMerger = createAlbumMerger(db, {
    syncTrackSearch: (trackId) => {
      syncTrackFts(trackId);
    },
    getVariousArtistsId: () =>
      catalog.upsertArtist({ name: VARIOUS_ARTISTS }).id,
  });
  const albumMatches = createAlbumMatchRepository(db, {
    merger: albumMerger,
    syncTrackSearch: (trackId) => {
      syncTrackFts(trackId);
    },
  });

  const catalog = {
    upsertArtist(input: UpsertArtistInput): Artist {
      const normalized = normalizeCatalogKey(input.name);
      const mbid = input.mbid ?? null;

      let existing = db
        .prepare<[string, string], ArtistRow>(
          `SELECT * FROM artists
           WHERE normalized_name = ? AND COALESCE(mbid, '') = COALESCE(?, '')`,
        )
        .get(normalized, mbid ?? '');

      if (!existing && mbid === null) {
        existing = db
          .prepare<[string], ArtistRow>(
            `SELECT * FROM artists
             WHERE normalized_name = ?
             ORDER BY CASE WHEN mbid IS NOT NULL THEN 0 ELSE 1 END, created_at ASC
             LIMIT 1`,
          )
          .get(normalized);
      } else if (!existing && mbid !== null) {
        existing = db
          .prepare<[string], ArtistRow>(
            `SELECT * FROM artists
             WHERE normalized_name = ? AND mbid IS NULL
             ORDER BY created_at ASC
             LIMIT 1`,
          )
          .get(normalized);
      }

      const now = nowIso();
      if (existing) {
        db.prepare(
          `UPDATE artists
           SET name = ?,
               sort_name = COALESCE(?, sort_name),
               mbid = COALESCE(mbid, ?),
               updated_at = ?
           WHERE id = ?`,
        ).run(
          input.name.trim(),
          input.sortName ?? null,
          mbid,
          now,
          existing.id,
        );
        return this.getArtistById(existing.id);
      }

      const id = input.id ?? generateId();
      db.prepare(
        `INSERT INTO artists (id, name, normalized_name, sort_name, mbid, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        input.name.trim(),
        normalized,
        input.sortName ?? null,
        mbid,
        now,
        now,
      );
      return this.getArtistById(id);
    },

    getArtistById(id: string): Artist {
      const row = stmtCache
        .prepare<[string], ArtistRow>('SELECT * FROM artists WHERE id = ?')
        .get(id);
      if (!row) {
        throw new NotFoundError('Diesen Künstler gibt es nicht mehr.');
      }
      return mapArtistRow(row);
    },

    listArtists(options?: ArtistListFilterOptions): Artist[] {
      const { whereSql, params } = buildArtistWhereClause(options);

      const queryParams = [...params];
      let limitSql = '';
      if (options?.limit !== undefined) {
        limitSql = ' LIMIT ? OFFSET ?';
        queryParams.push(
          Math.max(1, options.limit),
          Math.max(0, options.offset ?? 0),
        );
      }

      let sqlQuery: string;
      if (options?.sortBy === 'recent') {
        sqlQuery = `WITH artist_recent AS (
          SELECT artist_id, MAX(created_at) AS last_track_created_at
          FROM (
            SELECT t.primary_artist_id AS artist_id, t.created_at
            FROM tracks t
            JOIN libraries l ON l.id = t.library_id
            WHERE t.deleted_at IS NULL AND l.is_enabled = 1 AND t.primary_artist_id IS NOT NULL
            UNION ALL
            SELECT ta.artist_id AS artist_id, t.created_at
            FROM track_artists ta
            JOIN tracks t ON t.id = ta.track_id
            JOIN libraries l ON l.id = t.library_id
            WHERE t.deleted_at IS NULL AND l.is_enabled = 1
          )
          GROUP BY artist_id
        )
        SELECT a.*
        FROM artists a
        LEFT JOIN artist_recent ar ON ar.artist_id = a.id
        WHERE ${whereSql}
        ORDER BY COALESCE(ar.last_track_created_at, a.created_at) DESC, COALESCE(a.sort_name, a.normalized_name) ASC, a.id ASC${limitSql}`;
      } else if (options?.sortBy === 'most_played') {
        sqlQuery = `WITH artist_plays AS (
          SELECT artist_id, COUNT(DISTINCT play_id) AS play_count
          FROM (
            SELECT t.primary_artist_id AS artist_id, ph.id AS play_id
            FROM play_history ph
            JOIN tracks t ON t.id = ph.track_id
            JOIN libraries l ON l.id = t.library_id
            WHERE t.deleted_at IS NULL AND l.is_enabled = 1 AND t.primary_artist_id IS NOT NULL
            UNION ALL
            SELECT ta.artist_id AS artist_id, ph.id AS play_id
            FROM play_history ph
            JOIN tracks t ON t.id = ph.track_id
            JOIN libraries l ON l.id = t.library_id
            JOIN track_artists ta ON ta.track_id = t.id
            WHERE t.deleted_at IS NULL AND l.is_enabled = 1
          )
          GROUP BY artist_id
        )
        SELECT a.*
        FROM artists a
        LEFT JOIN artist_plays ap ON ap.artist_id = a.id
        WHERE ${whereSql}
        ORDER BY COALESCE(ap.play_count, 0) DESC, COALESCE(a.sort_name, a.normalized_name) ASC, a.id ASC${limitSql}`;
      } else {
        sqlQuery = `SELECT a.*
          FROM artists a
          WHERE ${whereSql}
          ORDER BY COALESCE(a.sort_name, a.normalized_name) ASC, a.id ASC${limitSql}`;
      }

      const rows = db
        .prepare<Array<string | number>, ArtistRow>(sqlQuery)
        .all(...queryParams);
      return rows.map(mapArtistRow);
    },

    countArtists(options?: ArtistListFilterOptions): number {
      const { whereSql, params } = buildArtistWhereClause(options);
      const row = db
        .prepare<Array<string | number>, { cnt: number }>(
          `SELECT COUNT(*) AS cnt FROM artists a WHERE ${whereSql}`,
        )
        .get(...params);
      return row?.cnt ?? 0;
    },

    upsertAlbum(input: UpsertAlbumInput): Album {
      const normalized = normalizeCatalogKey(input.title);
      const albumArtistId = input.albumArtistId ?? null;
      const mbid = input.mbid ?? null;

      let existing = db
        .prepare<[string, string, string], AlbumRow>(
          `SELECT * FROM albums
           WHERE normalized_title = ?
             AND COALESCE(album_artist_id, '') = COALESCE(?, '')
             AND COALESCE(mbid, '') = COALESCE(?, '')`,
        )
        .get(normalized, albumArtistId ?? '', mbid ?? '');

      if (!existing && mbid === null) {
        existing = db
          .prepare<[string, string], AlbumRow>(
            `SELECT * FROM albums
             WHERE normalized_title = ?
               AND COALESCE(album_artist_id, '') = COALESCE(?, '')
             ORDER BY CASE WHEN mbid IS NOT NULL THEN 0 ELSE 1 END, created_at ASC
             LIMIT 1`,
          )
          .get(normalized, albumArtistId ?? '');
      } else if (!existing && mbid !== null) {
        existing = db
          .prepare<[string, string], AlbumRow>(
            `SELECT * FROM albums
             WHERE normalized_title = ?
               AND COALESCE(album_artist_id, '') = COALESCE(?, '')
               AND mbid IS NULL
             ORDER BY created_at ASC
             LIMIT 1`,
          )
          .get(normalized, albumArtistId ?? '');
      }

      const now = nowIso();
      if (existing) {
        db.prepare(
          `UPDATE albums
           SET title = ?,
               sort_title = COALESCE(?, sort_title),
               release_year = COALESCE(?, release_year),
               is_compilation = ?,
               mbid = COALESCE(mbid, ?),
               mb_release_group_id = COALESCE(?, mb_release_group_id),
               cover_art_path = COALESCE(?, cover_art_path),
               replaygain_album_gain = COALESCE(?, replaygain_album_gain),
               replaygain_album_peak = COALESCE(?, replaygain_album_peak),
               updated_at = ?
           WHERE id = ?`,
        ).run(
          input.title.trim(),
          input.sortTitle ?? null,
          input.releaseYear ?? null,
          input.isCompilation ? 1 : 0,
          mbid,
          input.mbReleaseGroupId ?? null,
          input.coverArtPath ?? null,
          input.replaygainAlbumGain ?? null,
          input.replaygainAlbumPeak ?? null,
          now,
          existing.id,
        );
        return this.getAlbumById(existing.id);
      }

      const id = input.id ?? generateId();
      db.prepare(
        `INSERT INTO albums (
           id, title, normalized_title, sort_title, album_artist_id, release_year,
           is_compilation, mbid, mb_release_group_id, cover_art_path,
           replaygain_album_gain, replaygain_album_peak, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        input.title.trim(),
        normalized,
        input.sortTitle ?? null,
        albumArtistId,
        input.releaseYear ?? null,
        input.isCompilation ? 1 : 0,
        mbid,
        input.mbReleaseGroupId ?? null,
        input.coverArtPath ?? null,
        input.replaygainAlbumGain ?? null,
        input.replaygainAlbumPeak ?? null,
        now,
        now,
      );
      return this.getAlbumById(id);
    },

    setAlbumArtists(albumId: string, credits: AlbumArtistCreditInput[]): void {
      const tx = db.transaction(() => {
        db.prepare('DELETE FROM album_artists WHERE album_id = ?').run(albumId);
        const insertStmt = db.prepare(
          'INSERT INTO album_artists (album_id, artist_id, position) VALUES (?, ?, ?)',
        );
        for (const credit of credits) {
          insertStmt.run(albumId, credit.artistId, credit.position);
        }
      });
      tx();
    },

    getAlbumArtists(albumId: string): AlbumArtistCredit[] {
      const rows = db
        .prepare<
          [string],
          { artist_id: string; name: string; position: number }
        >(
          `SELECT aa.artist_id, a.name, aa.position
           FROM album_artists aa
           JOIN artists a ON a.id = aa.artist_id
           WHERE aa.album_id = ?
           ORDER BY aa.position ASC`,
        )
        .all(albumId);
      return rows.map((r) => ({
        artistId: r.artist_id,
        artistName: r.name,
        position: r.position,
      }));
    },

    getAlbumById(id: string): Album {
      const row = stmtCache
        .prepare<[string], AlbumRow>('SELECT * FROM albums WHERE id = ?')
        .get(id);
      if (!row) {
        throw new NotFoundError('Dieses Album gibt es nicht mehr.');
      }
      const [album = mapAlbumRow(row)] = mapAlbumRows([row]);
      return album;
    },

    listAlbums(options?: AlbumListFilterOptions): Album[] {
      const params: Array<string | number> = [];
      const allowedFrag = buildAllowedLibrariesFragment(
        't.library_id',
        options?.allowedLibraryIds,
      );
      let libFilter = '';
      if (allowedFrag.sql) {
        libFilter += allowedFrag.sql;
        params.push(...allowedFrag.params);
      }
      if (options?.libraryId) {
        libFilter += ' AND t.library_id = ?';
        params.push(options.libraryId);
      }
      const scopeFrag = buildTrackScopeFilterFragment('t', options);
      if (scopeFrag.sql) {
        libFilter += scopeFrag.sql;
        params.push(...scopeFrag.params);
      }

      const whereClauses: string[] = [
        `EXISTS (
          SELECT 1 FROM tracks t
          JOIN libraries l ON l.id = t.library_id
          WHERE t.album_id = al.id
            AND t.deleted_at IS NULL
            AND l.is_enabled = 1${libFilter}
        )`,
      ];

      if (options?.artistId) {
        const teAllowed = buildAllowedLibrariesFragment(
          'te.library_id',
          options.allowedLibraryIds,
        );
        whereClauses.push(
          `(
            al.album_artist_id = ?
            OR EXISTS (
              SELECT 1 FROM album_artists aa
              WHERE aa.album_id = al.id AND aa.artist_id = ?
            )
            OR al.id IN (
              SELECT te.album_id FROM tracks te
              JOIN libraries le ON le.id = te.library_id
              WHERE te.deleted_at IS NULL
                AND le.is_enabled = 1${teAllowed.sql}
                AND te.id IN (${ARTIST_TRACK_IDS_SQL})
            )
          )`,
        );
        params.push(
          options.artistId,
          options.artistId,
          ...teAllowed.params,
          options.artistId,
          options.artistId,
        );
      }

      if (options?.genreId) {
        const tgtAllowed = buildAllowedLibrariesFragment(
          'tgt.library_id',
          options.allowedLibraryIds,
        );
        whereClauses.push(
          `EXISTS (
            SELECT 1 FROM tracks tgt
            JOIN libraries tgl ON tgl.id = tgt.library_id
            JOIN track_genres tg ON tg.track_id = tgt.id
            JOIN genres g ON g.id = tg.genre_id
            WHERE tgt.album_id = al.id
              AND tgt.deleted_at IS NULL
              AND tgl.is_enabled = 1${tgtAllowed.sql}
              AND (g.id = ? OR LOWER(g.name) = LOWER(?))
          )`,
        );
        params.push(...tgtAllowed.params, options.genreId, options.genreId);
      }

      if (options?.year !== undefined) {
        whereClauses.push('al.release_year = ?');
        params.push(options.year);
      }

      if (options?.releaseType !== undefined) {
        whereClauses.push('al.release_type = ?');
        params.push(options.releaseType);
      }

      if (options?.codec !== undefined || options?.quality !== undefined) {
        const tcAllowed = buildAllowedLibrariesFragment(
          'tc.library_id',
          options.allowedLibraryIds,
        );
        const extraTrackPredicates: string[] = [];
        const extraTrackParams: Array<string | number> = [...tcAllowed.params];
        if (options.codec !== undefined) {
          extraTrackPredicates.push('AND tc.codec = ?');
          extraTrackParams.push(options.codec);
        }
        if (options.quality !== undefined) {
          extraTrackPredicates.push(
            `AND ${buildAudioQualitySqlClause('tc', options.quality)}`,
          );
        }
        whereClauses.push(
          `EXISTS (
            SELECT 1 FROM tracks tc
            JOIN libraries lc ON lc.id = tc.library_id
            WHERE tc.album_id = al.id
              AND tc.deleted_at IS NULL
              AND lc.is_enabled = 1${tcAllowed.sql}
              ${extraTrackPredicates.join('\n              ')}
          )`,
        );
        params.push(...extraTrackParams);
      }

      if (options?.isCompilation !== undefined) {
        whereClauses.push('al.is_compilation = ?');
        params.push(options.isCompilation ? 1 : 0);
      }

      const rawQ = options?.q?.trim();
      if (rawQ) {
        const tokens = rawQ.split(/\s+/).filter(Boolean).slice(0, 6);
        for (const token of tokens) {
          const norm = normalizeCatalogKey(token);
          const normPat = `%${escapeSqlLike(norm || token.toLowerCase())}%`;
          const rawPat = `%${escapeSqlLike(token)}%`;
          whereClauses.push(
            `(
              al.normalized_title LIKE ? ESCAPE '\\'
              OR LOWER(al.title) LIKE LOWER(?) ESCAPE '\\'
              OR EXISTS (
                SELECT 1 FROM artists ar
                WHERE ar.id = al.album_artist_id
                  AND (ar.normalized_name LIKE ? ESCAPE '\\' OR LOWER(ar.name) LIKE LOWER(?) ESCAPE '\\')
              )
            )`,
          );
          params.push(normPat, rawPat, normPat, rawPat);
        }
      }

      let orderByClause =
        'COALESCE(al.sort_title, al.normalized_title) ASC, al.id ASC';
      if (options?.sortBy === 'recent') {
        orderByClause = `COALESCE(
          (
            SELECT MAX(t.created_at)
            FROM tracks t
            JOIN libraries l ON l.id = t.library_id
            WHERE t.album_id = al.id
              AND t.deleted_at IS NULL
              AND l.is_enabled = 1
          ),
          al.created_at
        ) DESC, COALESCE(al.sort_title, al.normalized_title) ASC, al.id ASC`;
      } else if (options?.sortBy === 'year') {
        orderByClause =
          'COALESCE(al.release_year, 0) DESC, COALESCE(al.sort_title, al.normalized_title) ASC, al.id ASC';
      } else if (options?.sortBy === 'most_played') {
        orderByClause = `(
          SELECT COUNT(*)
          FROM play_history ph
          JOIN tracks t ON t.id = ph.track_id
          JOIN libraries l ON l.id = t.library_id
          WHERE t.album_id = al.id
            AND t.deleted_at IS NULL
            AND l.is_enabled = 1
        ) DESC, COALESCE(al.sort_title, al.normalized_title) ASC, al.id ASC`;
      } else if (options?.sortBy === 'quality') {
        orderByClause = `(
          SELECT MAX(
            CASE WHEN t.codec IN ('flac', 'wav') THEN 1000000 ELSE 0 END
            + COALESCE(t.sample_rate_hz, 0)
            + COALESCE(t.bits_per_sample, 0) * 1000
          )
          FROM tracks t
          JOIN libraries l ON l.id = t.library_id
          WHERE t.album_id = al.id
            AND t.deleted_at IS NULL
            AND l.is_enabled = 1
        ) DESC, COALESCE(al.sort_title, al.normalized_title) ASC, al.id ASC`;
      }

      let limitSql = '';
      if (options?.limit !== undefined) {
        limitSql = ' LIMIT ? OFFSET ?';
        params.push(
          Math.max(1, options.limit),
          Math.max(0, options.offset ?? 0),
        );
      }

      const rows = db
        .prepare<Array<string | number>, AlbumRow>(
          `SELECT al.*
           FROM albums al
           WHERE ${whereClauses.join(' AND ')}
           ORDER BY ${orderByClause}${limitSql}`,
        )
        .all(...params);
      return mapAlbumRows(rows);
    },

    upsertTrack(input: UpsertTrackInput): Track {
      return upsertTrackInternal(input, true).track;
    },

    setTrackArtists(trackId: string, credits: TrackArtistCreditInput[]): void {
      const tx = db.transaction(() => {
        setTrackArtistsInternal(trackId, credits, true);
      });
      tx();
    },

    getTrackArtists(trackId: string): TrackArtistCredit[] {
      const rows = db
        .prepare<
          [string],
          {
            artist_id: string;
            name: string;
            role: TrackArtistRole;
            position: number;
          }
        >(
          `SELECT ta.artist_id, a.name, ta.role, ta.position
           FROM track_artists ta
           JOIN artists a ON a.id = ta.artist_id
           WHERE ta.track_id = ?
           ORDER BY ta.position ASC`,
        )
        .all(trackId);
      return rows.map((r) => ({
        artistId: r.artist_id,
        artistName: r.name,
        role: r.role,
        position: r.position,
      }));
    },

    getTrackArtistsBatch(
      trackIds: readonly string[],
    ): Map<string, TrackArtistCredit[]> {
      const result = new Map<string, TrackArtistCredit[]>();
      if (trackIds.length === 0) {
        return result;
      }
      const uniqueIds = Array.from(new Set(trackIds));
      const chunkSize = 400;
      for (let i = 0; i < uniqueIds.length; i += chunkSize) {
        const chunk = uniqueIds.slice(i, i + chunkSize);
        const placeholders = chunk.map(() => '?').join(', ');
        const rows = db
          .prepare<
            string[],
            {
              track_id: string;
              artist_id: string;
              name: string;
              role: TrackArtistRole;
              position: number;
            }
          >(
            `SELECT ta.track_id, ta.artist_id, a.name, ta.role, ta.position
             FROM track_artists ta
             JOIN artists a ON a.id = ta.artist_id
             WHERE ta.track_id IN (${placeholders})
             ORDER BY ta.track_id ASC, ta.position ASC`,
          )
          .all(...chunk);
        for (const row of rows) {
          const list = result.get(row.track_id) ?? [];
          list.push({
            artistId: row.artist_id,
            artistName: row.name,
            role: row.role,
            position: row.position,
          });
          result.set(row.track_id, list);
        }
      }
      return result;
    },

    setTrackGenres(trackId: string, genreNames: string[]): Genre[] {
      const tx = db.transaction(() =>
        setTrackGenresInternal(trackId, genreNames, true),
      );
      return tx();
    },

    ingestScannedTrack(input: {
      mainArtists: UpsertArtistInput[];
      albumArtist: UpsertArtistInput | null;
      album: Omit<UpsertAlbumInput, 'albumArtistId'>;
      track: Omit<UpsertTrackInput, 'albumId' | 'primaryArtistId'>;
      composers?: UpsertArtistInput[];
      genres?: string[];
    }): Track {
      const tx = db.transaction(() => {
        const upsertedMainArtists = input.mainArtists.map((a) =>
          this.upsertArtist(a),
        );
        const primaryArtist = upsertedMainArtists[0];
        let albumArtistRecord: Artist | null = null;
        if (input.albumArtist) {
          albumArtistRecord =
            primaryArtist && input.albumArtist.name === primaryArtist.name
              ? primaryArtist
              : this.upsertArtist(input.albumArtist);
        }

        const album = this.upsertAlbum({
          ...input.album,
          albumArtistId: albumArtistRecord?.id ?? null,
        });
        if (albumArtistRecord) {
          const existingAlbumArtist = db
            .prepare<[string, string], { artist_id: string }>(
              'SELECT artist_id FROM album_artists WHERE album_id = ? AND artist_id = ?',
            )
            .get(album.id, albumArtistRecord.id);
          if (!existingAlbumArtist) {
            const maxPosRow = db
              .prepare<[string], { maxPos: number | null }>(
                'SELECT MAX(position) AS maxPos FROM album_artists WHERE album_id = ?',
              )
              .get(album.id);
            const nextPos = (maxPosRow?.maxPos ?? -1) + 1;
            db.prepare(
              'INSERT INTO album_artists (album_id, artist_id, position) VALUES (?, ?, ?)',
            ).run(album.id, albumArtistRecord.id, nextPos);
          }
        }

        const { track: upsertedTrack, isNew } = upsertTrackInternal(
          {
            ...input.track,
            albumId: album.id,
            primaryArtistId: primaryArtist?.id ?? null,
          },
          false,
        );

        const credits: TrackArtistCreditInput[] = upsertedMainArtists.map(
          (artist, index) => ({
            artistId: artist.id,
            role: index === 0 ? 'main' : 'featured',
            position: index,
          }),
        );

        for (const composerInput of input.composers ?? []) {
          const compArtist = this.upsertArtist(composerInput);
          credits.push({
            artistId: compArtist.id,
            role: 'composer',
            position: credits.length,
          });
        }

        setTrackArtistsInternal(upsertedTrack.id, credits, false);
        if (input.genres && input.genres.length > 0) {
          setTrackGenresInternal(upsertedTrack.id, input.genres, false);
        } else {
          setTrackGenresInternal(upsertedTrack.id, [], false);
        }

        // A new track has no search entry yet; looking for one would scan the whole index.
        syncTrackFts(upsertedTrack.id, isNew);
        return this.getTrackById(upsertedTrack.id);
      });
      return tx();
    },

    getTrackGenres(trackId: string): Genre[] {
      return db
        .prepare<[string], Genre>(
          `SELECT g.id, g.name
           FROM track_genres tg
           JOIN genres g ON g.id = tg.genre_id
           WHERE tg.track_id = ?
           ORDER BY g.name ASC`,
        )
        .all(trackId);
    },

    getTrackGenresBatch(trackIds: readonly string[]): Map<string, Genre[]> {
      const result = new Map<string, Genre[]>();
      if (trackIds.length === 0) {
        return result;
      }
      const uniqueIds = Array.from(new Set(trackIds));
      const chunkSize = 400;
      for (let i = 0; i < uniqueIds.length; i += chunkSize) {
        const chunk = uniqueIds.slice(i, i + chunkSize);
        const placeholders = chunk.map(() => '?').join(', ');
        const rows = db
          .prepare<string[], { track_id: string; id: string; name: string }>(
            `SELECT tg.track_id, g.id, g.name
             FROM track_genres tg
             JOIN genres g ON g.id = tg.genre_id
             WHERE tg.track_id IN (${placeholders})
             ORDER BY g.name ASC`,
          )
          .all(...chunk);
        for (const row of rows) {
          const list = result.get(row.track_id) ?? [];
          list.push({ id: row.id, name: row.name });
          result.set(row.track_id, list);
        }
      }
      return result;
    },

    getTrackById(id: string): Track {
      const row = stmtCache
        .prepare<[string], TrackRow>(
          `SELECT ${trackSelectColumns('t')} FROM tracks t WHERE t.id = ?`,
        )
        .get(id);
      if (!row) {
        throw new NotFoundError('Diesen Titel gibt es nicht mehr.');
      }
      return mapTrackRow(row);
    },

    getActiveEnabledTrackById(id: string): Track {
      const row = stmtCache
        .prepare<[string], TrackRow>(
          `SELECT ${trackSelectColumns('t')}
           FROM tracks t
           JOIN libraries l ON l.id = t.library_id
           WHERE t.id = ?
             AND t.deleted_at IS NULL
             AND l.is_enabled = 1`,
        )
        .get(id);
      if (!row) {
        throw new NotFoundError('Diesen Titel gibt es nicht mehr.');
      }
      return mapTrackRow(row);
    },

    getActiveEnabledTracksByIds(
      trackIds: readonly string[],
    ): Map<string, Track> {
      const result = new Map<string, Track>();
      if (trackIds.length === 0) {
        return result;
      }
      const uniqueIds = Array.from(new Set(trackIds));
      const chunkSize = 400;
      for (let i = 0; i < uniqueIds.length; i += chunkSize) {
        const chunk = uniqueIds.slice(i, i + chunkSize);
        const placeholders = chunk.map(() => '?').join(', ');
        const rows = db
          .prepare<string[], TrackRow>(
            `SELECT ${trackSelectColumns('t')}
             FROM tracks t
             JOIN libraries l ON l.id = t.library_id
             WHERE t.id IN (${placeholders})
               AND t.deleted_at IS NULL
               AND l.is_enabled = 1`,
          )
          .all(...chunk);
        for (const row of rows) {
          result.set(row.id, mapTrackRow(row));
        }
      }
      return result;
    },

    getArtistsByIds(artistIds: readonly string[]): Map<string, Artist> {
      const result = new Map<string, Artist>();
      if (artistIds.length === 0) {
        return result;
      }
      const uniqueIds = Array.from(new Set(artistIds));
      const chunkSize = 400;
      for (let i = 0; i < uniqueIds.length; i += chunkSize) {
        const chunk = uniqueIds.slice(i, i + chunkSize);
        const placeholders = chunk.map(() => '?').join(', ');
        const rows = db
          .prepare<string[], ArtistRow>(
            `SELECT * FROM artists WHERE id IN (${placeholders})`,
          )
          .all(...chunk);
        for (const row of rows) {
          result.set(row.id, mapArtistRow(row));
        }
      }
      return result;
    },

    getAlbumsByIds(albumIds: readonly string[]): Map<string, Album> {
      const result = new Map<string, Album>();
      if (albumIds.length === 0) {
        return result;
      }
      const uniqueIds = Array.from(new Set(albumIds));
      const chunkSize = 400;
      for (let i = 0; i < uniqueIds.length; i += chunkSize) {
        const chunk = uniqueIds.slice(i, i + chunkSize);
        const placeholders = chunk.map(() => '?').join(', ');
        const rows = db
          .prepare<string[], AlbumRow>(
            `SELECT * FROM albums WHERE id IN (${placeholders})`,
          )
          .all(...chunk);
        for (const album of mapAlbumRows(rows)) {
          result.set(album.id, album);
        }
      }
      return result;
    },

    getAlbumArtistsBatch(
      albumIds: readonly string[],
    ): Map<string, AlbumArtistCredit[]> {
      const result = new Map<string, AlbumArtistCredit[]>();
      if (albumIds.length === 0) {
        return result;
      }
      const uniqueIds = Array.from(new Set(albumIds));
      const chunkSize = 400;
      for (let i = 0; i < uniqueIds.length; i += chunkSize) {
        const chunk = uniqueIds.slice(i, i + chunkSize);
        const placeholders = chunk.map(() => '?').join(', ');
        const rows = db
          .prepare<
            string[],
            {
              album_id: string;
              artist_id: string;
              name: string;
              position: number;
            }
          >(
            `SELECT aa.album_id, aa.artist_id, a.name, aa.position
             FROM album_artists aa
             JOIN artists a ON a.id = aa.artist_id
             WHERE aa.album_id IN (${placeholders})
             ORDER BY aa.album_id ASC, aa.position ASC`,
          )
          .all(...chunk);
        for (const row of rows) {
          const list = result.get(row.album_id) ?? [];
          list.push({
            artistId: row.artist_id,
            artistName: row.name,
            position: row.position,
          });
          result.set(row.album_id, list);
        }
      }
      return result;
    },

    listActiveTracksForAlbumsBatch(
      albumIds: readonly string[],
      libraryId?: string,
    ): Map<string, Track[]> {
      const result = new Map<string, Track[]>();
      if (albumIds.length === 0) {
        return result;
      }
      const uniqueIds = Array.from(new Set(albumIds));
      const chunkSize = 400;
      const libFilter = libraryId ? ' AND t.library_id = ?' : '';
      for (let i = 0; i < uniqueIds.length; i += chunkSize) {
        const chunk = uniqueIds.slice(i, i + chunkSize);
        const placeholders = chunk.map(() => '?').join(', ');
        const params: string[] = [...chunk];
        if (libraryId) {
          params.push(libraryId);
        }
        const rows = db
          .prepare<string[], TrackRow>(
            `SELECT t.*
             FROM tracks t
             JOIN libraries l ON l.id = t.library_id
             WHERE t.album_id IN (${placeholders})
               AND t.deleted_at IS NULL
               AND l.is_enabled = 1${libFilter}
             ORDER BY t.album_id ASC, t.disc_number ASC, COALESCE(t.track_number, 999999) ASC, t.title ASC`,
          )
          .all(...params);
        for (const row of rows) {
          if (!row.album_id) continue;
          const mapped = mapTrackRow(row);
          const list = result.get(row.album_id) ?? [];
          list.push(mapped);
          result.set(row.album_id, list);
        }
      }
      return result;
    },

    getArtistAlbumSummaryBatch(
      artistIds: readonly string[],
      libraryId?: string,
    ): Map<string, { albumCount: number; coverArtId?: string }> {
      const result = new Map<
        string,
        { albumCount: number; coverArtId?: string }
      >();
      if (artistIds.length === 0) {
        return result;
      }
      const uniqueIds = Array.from(new Set(artistIds));
      const chunkSize = 200;
      const teLibFilter = libraryId ? ' AND te.library_id = ?' : '';
      const txLibFilter = libraryId ? ' AND tx.library_id = ?' : '';

      for (let i = 0; i < uniqueIds.length; i += chunkSize) {
        const chunk = uniqueIds.slice(i, i + chunkSize);
        const placeholders = chunk.map(() => '?').join(', ');
        const params: string[] = [...chunk, ...chunk, ...chunk];
        if (libraryId) {
          params.push(libraryId);
        }
        params.push(...chunk);
        if (libraryId) {
          params.push(libraryId);
        }
        if (libraryId) {
          params.push(libraryId);
        }

        const rows = db
          .prepare<
            string[],
            {
              artist_id: string;
              album_id: string;
              cover_art_path: string | null;
            }
          >(
            `SELECT DISTINCT
               rel.artist_id AS artist_id,
               al.id AS album_id,
               al.cover_art_path AS cover_art_path,
               COALESCE(al.release_year, 0) AS release_year,
               COALESCE(al.sort_title, al.normalized_title) AS sort_key
             FROM (
               SELECT al2.album_artist_id AS artist_id, al2.id AS album_id
               FROM albums al2
               WHERE al2.album_artist_id IN (${placeholders})
               UNION
               SELECT aa.artist_id AS artist_id, aa.album_id AS album_id
               FROM album_artists aa
               WHERE aa.artist_id IN (${placeholders})
               UNION
               SELECT te.primary_artist_id AS artist_id, te.album_id AS album_id
               FROM tracks te
               JOIN libraries le ON le.id = te.library_id
               WHERE te.primary_artist_id IN (${placeholders})
                 AND te.deleted_at IS NULL
                 AND le.is_enabled = 1
                 AND te.album_id IS NOT NULL${teLibFilter}
               UNION
               SELECT tae.artist_id AS artist_id, te.album_id AS album_id
               FROM track_artists tae
               JOIN tracks te ON te.id = tae.track_id
               JOIN libraries le ON le.id = te.library_id
               WHERE tae.artist_id IN (${placeholders})
                 AND te.deleted_at IS NULL
                 AND le.is_enabled = 1
                 AND te.album_id IS NOT NULL${teLibFilter}
             ) rel
             JOIN albums al ON al.id = rel.album_id
             WHERE EXISTS (
               SELECT 1 FROM tracks tx
               JOIN libraries lx ON lx.id = tx.library_id
               WHERE tx.album_id = al.id
                 AND tx.deleted_at IS NULL
                 AND lx.is_enabled = 1${txLibFilter}
             )
             ORDER BY release_year DESC, sort_key ASC`,
          )
          .all(...params);

        for (const row of rows) {
          const entry = result.get(row.artist_id) ?? { albumCount: 0 };
          entry.albumCount += 1;
          if (!entry.coverArtId && row.cover_art_path !== null) {
            entry.coverArtId = row.album_id;
          }
          result.set(row.artist_id, entry);
        }
      }
      return result;
    },

    hasAnyTracksForAlbum(albumId: string): boolean {
      const row = db
        .prepare<[string], { ok: number }>(
          'SELECT 1 AS ok FROM tracks WHERE album_id = ? LIMIT 1',
        )
        .get(albumId);
      return Boolean(row);
    },

    hasActiveEnabledTracksForAlbum(
      albumId: string,
      allowedLibraryIds?: readonly string[] | null,
    ): boolean {
      const allowedFrag = buildAllowedLibrariesFragment(
        't.library_id',
        allowedLibraryIds,
      );
      const row = db
        .prepare<string[], { ok: number }>(
          `SELECT 1 AS ok
           FROM tracks t
           JOIN libraries l ON l.id = t.library_id
           WHERE t.album_id = ?
             AND t.deleted_at IS NULL
             AND l.is_enabled = 1${allowedFrag.sql}
           LIMIT 1`,
        )
        .get(albumId, ...allowedFrag.params);
      return Boolean(row);
    },

    hasActiveEnabledTracksForArtist(
      artistId: string,
      allowedLibraryIds?: readonly string[] | null,
    ): boolean {
      const allowedFrag = buildAllowedLibrariesFragment(
        't.library_id',
        allowedLibraryIds,
      );
      const row = db
        .prepare<string[], { ok: number }>(
          `SELECT 1 AS ok
           WHERE EXISTS (
             SELECT 1 FROM tracks t
             JOIN libraries l ON l.id = t.library_id
             WHERE t.primary_artist_id = ?
               AND t.deleted_at IS NULL
               AND l.is_enabled = 1${allowedFrag.sql}
           ) OR EXISTS (
             SELECT 1 FROM track_artists ta
             JOIN tracks t ON t.id = ta.track_id
             JOIN libraries l ON l.id = t.library_id
             WHERE ta.artist_id = ?
               AND t.deleted_at IS NULL
               AND l.is_enabled = 1${allowedFrag.sql}
           ) OR EXISTS (
             SELECT 1 FROM albums al
             JOIN tracks t ON t.album_id = al.id
             JOIN libraries l ON l.id = t.library_id
             WHERE al.album_artist_id = ?
               AND t.deleted_at IS NULL
               AND l.is_enabled = 1${allowedFrag.sql}
           ) OR EXISTS (
             SELECT 1 FROM album_artists aa
             JOIN tracks t ON t.album_id = aa.album_id
             JOIN libraries l ON l.id = t.library_id
             WHERE aa.artist_id = ?
               AND t.deleted_at IS NULL
               AND l.is_enabled = 1${allowedFrag.sql}
           )`,
        )
        .get(
          artistId,
          ...allowedFrag.params,
          artistId,
          ...allowedFrag.params,
          artistId,
          ...allowedFrag.params,
          artistId,
          ...allowedFrag.params,
        );
      return Boolean(row);
    },

    findTrackByHashAndSize(
      libraryId: string,
      fileSizeBytes: number,
      fileHashSha256: string,
    ): Track | null {
      const row = db
        .prepare<[string, number, string], TrackRow>(
          `SELECT * FROM tracks
           WHERE library_id = ?
             AND file_size_bytes = ?
             AND file_hash_sha256 = ?
           ORDER BY deleted_at DESC
           LIMIT 1`,
        )
        .get(libraryId, fileSizeBytes, fileHashSha256);
      return row ? mapTrackRow(row) : null;
    },

    moveTrackPath(
      trackId: string,
      newFilePath: string,
      newMtimeMs: number,
    ): Track {
      const tx = db.transaction(() => {
        const now = nowIso();
        db.prepare(
          `DELETE FROM tracks
           WHERE id != ?
             AND deleted_at IS NOT NULL
             AND file_path = ?
             AND library_id = (SELECT library_id FROM tracks WHERE id = ?)`,
        ).run(trackId, newFilePath, trackId);
        db.prepare(
          `UPDATE tracks
           SET file_path = ?,
               file_mtime_ms = ?,
               deleted_at = NULL,
               updated_at = ?
           WHERE id = ?`,
        ).run(newFilePath, newMtimeMs, now, trackId);
        db.prepare('DELETE FROM track_lyrics_cache WHERE track_id = ?').run(
          trackId,
        );
        syncTrackFts(trackId);
      });
      tx();
      return this.getTrackById(trackId);
    },

    softDeleteTrack(trackId: string, deletedAt = nowIso()): Track {
      db.prepare(
        'UPDATE tracks SET deleted_at = ?, updated_at = ? WHERE id = ?',
      ).run(deletedAt, deletedAt, trackId);
      syncTrackFts(trackId);
      return this.getTrackById(trackId);
    },

    restoreTrack(trackId: string): Track {
      const now = nowIso();
      db.prepare(
        'UPDATE tracks SET deleted_at = NULL, updated_at = ? WHERE id = ?',
      ).run(now, trackId);
      syncTrackFts(trackId);
      return this.getTrackById(trackId);
    },

    listActiveTracks(options?: TrackListFilterOptions): Track[] {
      const params: Array<string | number> = [];
      const whereClauses: string[] = [
        't.deleted_at IS NULL',
        'l.is_enabled = 1',
      ];
      const allowedFrag = buildAllowedLibrariesFragment(
        't.library_id',
        options?.allowedLibraryIds,
      );
      if (allowedFrag.sql) {
        whereClauses.push(allowedFrag.sql.slice(' AND '.length));
        params.push(...allowedFrag.params);
      }

      if (options?.libraryId) {
        whereClauses.push('t.library_id = ?');
        params.push(options.libraryId);
      }

      if (options?.albumId) {
        whereClauses.push('t.album_id = ?');
        params.push(options.albumId);
      }

      if (options?.artistId) {
        whereClauses.push(
          `(
            t.primary_artist_id = ?
            OR EXISTS (
              SELECT 1 FROM track_artists ta
              WHERE ta.track_id = t.id AND ta.artist_id = ?
            )
          )`,
        );
        params.push(options.artistId, options.artistId);
      }

      if (options?.genreId) {
        whereClauses.push(
          `EXISTS (
            SELECT 1 FROM track_genres tg
            JOIN genres g ON g.id = tg.genre_id
            WHERE tg.track_id = t.id
              AND (g.id = ? OR LOWER(g.name) = LOWER(?))
          )`,
        );
        params.push(options.genreId, options.genreId);
      }

      if (options?.codec !== undefined) {
        whereClauses.push('t.codec = ?');
        params.push(options.codec);
      }

      if (options?.quality !== undefined) {
        whereClauses.push(buildAudioQualitySqlClause('t', options.quality));
      }

      if (options?.favoritesOnly && options.userId) {
        whereClauses.push(
          "EXISTS (SELECT 1 FROM favorites f WHERE f.user_id = ? AND f.entity_type = 'track' AND f.track_id = t.id)",
        );
        params.push(options.userId);
      }

      const scopeFrag = buildTrackScopeFilterFragment('t', options);
      if (scopeFrag.sql) {
        whereClauses.push(scopeFrag.sql.slice(' AND '.length));
        params.push(...scopeFrag.params);
      }

      const rawQ = options?.q?.trim();
      if (rawQ) {
        const ftsQuery = buildFtsPrefixQuery(rawQ);
        if (!ftsQuery) {
          return [];
        }
        whereClauses.push(
          't.id IN (SELECT track_id FROM tracks_fts WHERE tracks_fts MATCH ?)',
        );
        params.push(ftsQuery);
      }

      let orderByClause =
        "LOWER(COALESCE(al.sort_title, al.title, '')) ASC, COALESCE(t.album_id, '') ASC, t.disc_number ASC, COALESCE(t.track_number, 999999) ASC, LOWER(t.title) ASC, t.id ASC";
      const sortBy: ExtendedCatalogSortBy = options?.sortBy ?? 'default';
      let extraJoinSql = '';
      if (sortBy === 'alphabetical') {
        orderByClause = 'LOWER(t.title) ASC, t.id ASC';
      } else if (sortBy === 'recent') {
        orderByClause = 't.created_at DESC, t.id ASC';
      } else if (sortBy === 'year') {
        orderByClause =
          "COALESCE(al.release_year, 0) DESC, LOWER(COALESCE(al.sort_title, al.title, '')) ASC, COALESCE(t.album_id, '') ASC, t.disc_number ASC, COALESCE(t.track_number, 999999) ASC, LOWER(t.title) ASC, t.id ASC";
      } else if (sortBy === 'most_played') {
        orderByClause =
          '(SELECT COUNT(*) FROM play_history ph WHERE ph.track_id = t.id) DESC, LOWER(t.title) ASC, t.id ASC';
      } else if (sortBy === 'quality') {
        orderByClause = `(
          CASE WHEN t.codec IN ('flac', 'wav') THEN 1000000 ELSE 0 END
          + COALESCE(t.sample_rate_hz, 0)
          + COALESCE(t.bits_per_sample, 0) * 1000
          + COALESCE(t.bitrate_kbps, 0)
        ) DESC, LOWER(t.title) ASC, t.id ASC`;
      } else if (sortBy === 'bpm_asc') {
        extraJoinSql =
          " LEFT JOIN track_audio_features taf_s ON taf_s.track_id = t.id AND taf_s.status = 'completed'";
        orderByClause =
          'CASE WHEN taf_s.bpm IS NULL THEN 1 ELSE 0 END ASC, COALESCE(taf_s.bpm, 9999) ASC, LOWER(t.title) ASC, t.id ASC';
      }

      let limitSql = '';
      if (options?.limit !== undefined) {
        limitSql = ' LIMIT ? OFFSET ?';
        params.push(
          Math.max(1, options.limit),
          Math.max(0, options.offset ?? 0),
        );
      }

      const rows = db
        .prepare<Array<string | number>, TrackRow>(
          `SELECT ${trackSelectColumns('t')}
           FROM tracks t
           JOIN libraries l ON l.id = t.library_id
           LEFT JOIN albums al ON al.id = t.album_id${extraJoinSql}
           WHERE ${whereClauses.join(' AND ')}
           ORDER BY ${orderByClause}${limitSql}`,
        )
        .all(...params);
      return rows.map(mapTrackRow);
    },

    countFilteredActiveTracks(options?: TrackListFilterOptions): number {
      const params: Array<string | number> = [];
      const whereClauses: string[] = [
        't.deleted_at IS NULL',
        'l.is_enabled = 1',
      ];
      const allowedFrag = buildAllowedLibrariesFragment(
        't.library_id',
        options?.allowedLibraryIds,
      );
      if (allowedFrag.sql) {
        whereClauses.push(allowedFrag.sql.slice(' AND '.length));
        params.push(...allowedFrag.params);
      }
      if (options?.libraryId) {
        whereClauses.push('t.library_id = ?');
        params.push(options.libraryId);
      }
      if (options?.albumId) {
        whereClauses.push('t.album_id = ?');
        params.push(options.albumId);
      }
      if (options?.artistId) {
        whereClauses.push(`t.id IN (${ARTIST_TRACK_IDS_SQL})`);
        params.push(options.artistId, options.artistId);
      }
      if (options?.genreId) {
        whereClauses.push(
          `EXISTS (SELECT 1 FROM track_genres tg JOIN genres g ON g.id = tg.genre_id WHERE tg.track_id = t.id AND (g.id = ? OR LOWER(g.name) = LOWER(?)))`,
        );
        params.push(options.genreId, options.genreId);
      }
      if (options?.codec !== undefined) {
        whereClauses.push('t.codec = ?');
        params.push(options.codec);
      }
      if (options?.quality !== undefined) {
        whereClauses.push(buildAudioQualitySqlClause('t', options.quality));
      }
      if (options?.favoritesOnly && options.userId) {
        whereClauses.push(
          "EXISTS (SELECT 1 FROM favorites f WHERE f.user_id = ? AND f.entity_type = 'track' AND f.track_id = t.id)",
        );
        params.push(options.userId);
      }
      const scopeFrag = buildTrackScopeFilterFragment('t', options);
      if (scopeFrag.sql) {
        whereClauses.push(scopeFrag.sql.slice(' AND '.length));
        params.push(...scopeFrag.params);
      }
      const rawQ = options?.q?.trim();
      if (rawQ) {
        const ftsQuery = buildFtsPrefixQuery(rawQ);
        if (!ftsQuery) {
          return 0;
        }
        whereClauses.push(
          't.id IN (SELECT track_id FROM tracks_fts WHERE tracks_fts MATCH ?)',
        );
        params.push(ftsQuery);
      }
      const row = db
        .prepare<Array<string | number>, { total: number }>(
          `SELECT COUNT(*) AS total
           FROM tracks t
           JOIN libraries l ON l.id = t.library_id
           WHERE ${whereClauses.join(' AND ')}`,
        )
        .get(...params);
      return row?.total ?? 0;
    },

    searchTracks(
      query: string,
      limit = 50,
      libraryId?: string,
      allowedLibraryIds?: readonly string[] | null,
      quality?: AudioQualityFilter,
    ): Track[] {
      const ftsQuery = buildFtsPrefixQuery(query);
      if (!ftsQuery) {
        return [];
      }

      const params: Array<string | number> = [ftsQuery];
      let extraLib = '';
      const allowedFrag = buildAllowedLibrariesFragment(
        't.library_id',
        allowedLibraryIds,
      );
      if (allowedFrag.sql) {
        extraLib += allowedFrag.sql;
        params.push(...allowedFrag.params);
      }
      if (libraryId) {
        extraLib += ' AND t.library_id = ?';
        params.push(libraryId);
      }
      if (quality) {
        extraLib += ` AND ${buildAudioQualitySqlClause('t', quality)}`;
      }
      params.push(limit);

      const rows = db
        .prepare<Array<string | number>, TrackRow>(
          `SELECT ${trackSelectColumns('t')}
           FROM tracks_fts fts
           JOIN tracks t ON t.id = fts.track_id
           JOIN libraries l ON l.id = t.library_id
           WHERE tracks_fts MATCH ?
             AND t.deleted_at IS NULL
             AND l.is_enabled = 1${extraLib}
           ORDER BY rank
           LIMIT ?`,
        )
        .all(...params);
      return rows.map(mapTrackRow);
    },

    searchArtists(
      query: string,
      limit = 25,
      libraryId?: string,
      allowedLibraryIds?: readonly string[] | null,
      quality?: AudioQualityFilter,
    ): Artist[] {
      const normalized = normalizeCatalogKey(query);
      if (!normalized) return [];
      const subParts: string[] = [];
      const subParams: Array<string | number> = [];
      const allowedFrag = buildAllowedLibrariesFragment(
        't.library_id',
        allowedLibraryIds,
      );
      if (allowedFrag.sql) {
        subParts.push(allowedFrag.sql);
        subParams.push(...allowedFrag.params);
      }
      if (libraryId) {
        subParts.push(' AND t.library_id = ?');
        subParams.push(libraryId);
      }
      if (quality) {
        subParts.push(` AND ${buildAudioQualitySqlClause('t', quality)}`);
      }
      const libFilter = subParts.join('');
      const params: Array<string | number> = [`%${escapeSqlLike(normalized)}%`];
      for (let i = 0; i < 4; i += 1) {
        params.push(...subParams);
      }
      params.push(limit);

      const rows = db
        .prepare<Array<string | number>, ArtistRow>(
          `SELECT a.*
           FROM artists a
           WHERE a.normalized_name LIKE ? ESCAPE '\\'
             AND (
               EXISTS (
                 SELECT 1 FROM tracks t
                 JOIN libraries l ON l.id = t.library_id
                 WHERE t.primary_artist_id = a.id
                   AND t.deleted_at IS NULL
                   AND l.is_enabled = 1${libFilter}
               )
               OR EXISTS (
                 SELECT 1 FROM track_artists ta
                 JOIN tracks t ON t.id = ta.track_id
                 JOIN libraries l ON l.id = t.library_id
                 WHERE ta.artist_id = a.id
                   AND t.deleted_at IS NULL
                   AND l.is_enabled = 1${libFilter}
               )
               OR EXISTS (
                 SELECT 1 FROM albums al
                 JOIN tracks t ON t.album_id = al.id
                 JOIN libraries l ON l.id = t.library_id
                 WHERE al.album_artist_id = a.id
                   AND t.deleted_at IS NULL
                   AND l.is_enabled = 1${libFilter}
               )
               OR EXISTS (
                 SELECT 1 FROM album_artists aa
                 JOIN tracks t ON t.album_id = aa.album_id
                 JOIN libraries l ON l.id = t.library_id
                 WHERE aa.artist_id = a.id
                   AND t.deleted_at IS NULL
                   AND l.is_enabled = 1${libFilter}
               )
             )
           ORDER BY COALESCE(a.sort_name, a.normalized_name) ASC, a.id ASC
           LIMIT ?`,
        )
        .all(...params);
      return rows.map(mapArtistRow);
    },

    searchAlbums(
      query: string,
      limit = 25,
      libraryId?: string,
      allowedLibraryIds?: readonly string[] | null,
      quality?: AudioQualityFilter,
    ): Album[] {
      const normalized = normalizeCatalogKey(query);
      if (!normalized) return [];
      const pat = `%${escapeSqlLike(normalized)}%`;
      const params: Array<string | number> = [pat, pat, pat];
      let libFilter = '';
      const allowedFrag = buildAllowedLibrariesFragment(
        't.library_id',
        allowedLibraryIds,
      );
      if (allowedFrag.sql) {
        libFilter += allowedFrag.sql;
        params.push(...allowedFrag.params);
      }
      if (libraryId) {
        libFilter += ' AND t.library_id = ?';
        params.push(libraryId);
      }
      if (quality) {
        libFilter += ` AND ${buildAudioQualitySqlClause('t', quality)}`;
      }
      params.push(limit);

      const rows = db
        .prepare<Array<string | number>, AlbumRow>(
          `SELECT al.*
           FROM albums al
           WHERE (
               al.normalized_title LIKE ? ESCAPE '\\'
               OR EXISTS (
                 SELECT 1 FROM artists ar
                 WHERE ar.id = al.album_artist_id
                   AND ar.normalized_name LIKE ? ESCAPE '\\'
               )
               OR EXISTS (
                 SELECT 1 FROM album_artists aa
                 JOIN artists ar ON ar.id = aa.artist_id
                 WHERE aa.album_id = al.id
                   AND ar.normalized_name LIKE ? ESCAPE '\\'
               )
             )
             AND EXISTS (
               SELECT 1 FROM tracks t
               JOIN libraries l ON l.id = t.library_id
               WHERE t.album_id = al.id
                 AND t.deleted_at IS NULL
                 AND l.is_enabled = 1${libFilter}
             )
           ORDER BY COALESCE(al.sort_title, al.normalized_title) ASC, al.id ASC
           LIMIT ?`,
        )
        .all(...params);
      return mapAlbumRows(rows);
    },

    listGenresWithCounts(
      libraryId?: string,
      allowedLibraryIds?: readonly string[] | null,
      scopeOptions?: CatalogScopeFilterOptions,
    ): Array<{
      id: string;
      name: string;
      trackCount: number;
      albumCount: number;
    }> {
      const params: Array<string | number> = [];
      let libFilter = '';
      const allowedFrag = buildAllowedLibrariesFragment(
        't.library_id',
        allowedLibraryIds,
      );
      if (allowedFrag.sql) {
        libFilter += allowedFrag.sql;
        params.push(...allowedFrag.params);
      }
      if (libraryId) {
        libFilter += ' AND t.library_id = ?';
        params.push(libraryId);
      }
      const scopeFrag = buildTrackScopeFilterFragment('t', scopeOptions);
      if (scopeFrag.sql) {
        libFilter += scopeFrag.sql;
        params.push(...scopeFrag.params);
      }
      return db
        .prepare<
          Array<string | number>,
          { id: string; name: string; trackCount: number; albumCount: number }
        >(
          `SELECT
             g.id,
             g.name,
             COUNT(*) AS trackCount,
             COUNT(DISTINCT t.album_id) AS albumCount
           FROM genres g
           INNER JOIN track_genres tg ON tg.genre_id = g.id
           INNER JOIN tracks t ON t.id = tg.track_id AND t.deleted_at IS NULL
           INNER JOIN libraries l ON l.id = t.library_id AND l.is_enabled = 1
           WHERE 1 = 1${libFilter}
           GROUP BY g.id, g.name
           ORDER BY g.name ASC`,
        )
        .all(...params);
    },

    listDjSetTagsWithCounts(
      allowedLibraryIds?: readonly string[] | null,
    ): Array<{ setTag: string; trackCount: number }> {
      const params: string[] = [];
      let libFilter = '';
      const allowedFrag = buildAllowedLibrariesFragment(
        't.library_id',
        allowedLibraryIds,
      );
      if (allowedFrag.sql) {
        libFilter += allowedFrag.sql;
        params.push(...allowedFrag.params);
      }
      return db
        .prepare<string[], { setTag: string; trackCount: number }>(
          `SELECT
             t.set_tag AS setTag,
             COUNT(*) AS trackCount
           FROM tracks t
           JOIN libraries l ON l.id = t.library_id
           WHERE t.deleted_at IS NULL
             AND l.is_enabled = 1
             AND COALESCE(t.is_dj_remix, 0) = 1
             AND t.set_tag IS NOT NULL
             AND TRIM(t.set_tag) <> ''${libFilter}
           GROUP BY t.set_tag
           ORDER BY LOWER(t.set_tag) ASC`,
        )
        .all(...params);
    },

    listAlbumsForArtist(
      artistId: string,
      libraryId?: string,
      allowedLibraryIds?: readonly string[] | null,
    ): Album[] {
      const subParts: string[] = [];
      const subParams: string[] = [];
      const allowedFrag = buildAllowedLibrariesFragment(
        'te.library_id',
        allowedLibraryIds,
      );
      if (allowedFrag.sql) {
        subParts.push(allowedFrag.sql);
        subParams.push(...allowedFrag.params);
      }
      if (libraryId) {
        subParts.push(' AND te.library_id = ?');
        subParams.push(libraryId);
      }
      const libFilter = subParts.join('');
      const params: string[] = [
        ...subParams,
        artistId,
        artistId,
        artistId,
        artistId,
        ...subParams,
      ];

      const rows = db
        .prepare<string[], AlbumRow>(
          `SELECT al.*
           FROM albums al
           WHERE EXISTS (
             SELECT 1 FROM tracks te
             JOIN libraries l ON l.id = te.library_id
             WHERE te.album_id = al.id
               AND te.deleted_at IS NULL
               AND l.is_enabled = 1${libFilter}
           )
             AND (
               al.album_artist_id = ?
               OR EXISTS (
                 SELECT 1 FROM album_artists aa
                 WHERE aa.album_id = al.id AND aa.artist_id = ?
               )
               OR al.id IN (
                 SELECT te.album_id FROM tracks te
                 JOIN libraries l ON l.id = te.library_id
                 WHERE te.deleted_at IS NULL
                   AND l.is_enabled = 1
                   AND te.id IN (${ARTIST_TRACK_IDS_SQL})${libFilter}
               )
             )
           ORDER BY COALESCE(al.release_year, 0) DESC, COALESCE(al.sort_title, al.normalized_title) ASC`,
        )
        .all(...params);
      return mapAlbumRows(rows);
    },

    listTracksForAlbum(
      albumId: string,
      libraryId?: string,
      allowedLibraryIds?: readonly string[] | null,
    ): Track[] {
      const params: string[] = [albumId];
      let libFilter = '';
      const allowedFrag = buildAllowedLibrariesFragment(
        't.library_id',
        allowedLibraryIds,
      );
      if (allowedFrag.sql) {
        libFilter += allowedFrag.sql;
        params.push(...allowedFrag.params);
      }
      if (libraryId) {
        libFilter += ' AND t.library_id = ?';
        params.push(libraryId);
      }
      const rows = db
        .prepare<string[], TrackRow>(
          `SELECT ${trackSelectColumns('t')}
           FROM tracks t
           JOIN libraries l ON l.id = t.library_id
           WHERE t.album_id = ?
             AND t.deleted_at IS NULL
             AND l.is_enabled = 1${libFilter}
           ORDER BY t.disc_number ASC, COALESCE(t.track_number, 999999) ASC, t.title ASC`,
        )
        .all(...params);
      return rows.map(mapTrackRow);
    },

    listTracksForArtist(
      artistId: string,
      libraryId?: string,
      allowedLibraryIds?: readonly string[] | null,
    ): Track[] {
      const params: string[] = [artistId, artistId];
      let libFilter = '';
      const allowedFrag = buildAllowedLibrariesFragment(
        't.library_id',
        allowedLibraryIds,
      );
      if (allowedFrag.sql) {
        libFilter += allowedFrag.sql;
        params.push(...allowedFrag.params);
      }
      if (libraryId) {
        libFilter += ' AND t.library_id = ?';
        params.push(libraryId);
      }
      const rows = db
        .prepare<string[], TrackRow>(
          `SELECT ${trackSelectColumns('t')}
           FROM tracks t
           JOIN libraries l ON l.id = t.library_id
           WHERE t.deleted_at IS NULL
             AND l.is_enabled = 1
             AND t.id IN (${ARTIST_TRACK_IDS_SQL})${libFilter}
           ORDER BY t.album_id ASC, t.disc_number ASC, COALESCE(t.track_number, 999999) ASC, t.title ASC`,
        )
        .all(...params);
      return rows.map(mapTrackRow);
    },

    countTracksByQualityTier(allowedLibraryIds?: readonly string[] | null): {
      hires: number;
      lossless: number;
      lossy: number;
    } {
      const params: Array<string | number> = [];
      const allowedFrag = buildAllowedLibrariesFragment(
        't.library_id',
        allowedLibraryIds,
      );
      let extraWhere = '';
      if (allowedFrag.sql) {
        extraWhere = allowedFrag.sql;
        params.push(...allowedFrag.params);
      }
      const row = db
        .prepare<
          Array<string | number>,
          {
            hires: number | null;
            lossless: number | null;
            lossy: number | null;
          }
        >(
          `SELECT
             SUM(CASE WHEN ${buildAudioQualitySqlClause('t', 'hires')} THEN 1 ELSE 0 END) AS hires,
             SUM(CASE WHEN ${buildAudioQualitySqlClause('t', 'lossless')} THEN 1 ELSE 0 END) AS lossless,
             SUM(CASE WHEN ${buildAudioQualitySqlClause('t', 'lossy')} THEN 1 ELSE 0 END) AS lossy
           FROM tracks t
           JOIN libraries l ON l.id = t.library_id
           WHERE t.deleted_at IS NULL
             AND l.is_enabled = 1${extraWhere}`,
        )
        .get(...params);
      return {
        hires: row?.hires ?? 0,
        lossless: row?.lossless ?? 0,
        lossy: row?.lossy ?? 0,
      };
    },

    listRandomTracks(options?: {
      libraryId?: string | undefined;
      allowedLibraryIds?: readonly string[] | null | undefined;
      quality?: AudioQualityFilter | undefined;
      genre?: string | undefined;
      fromYear?: number | undefined;
      toYear?: number | undefined;
      limit?: number | undefined;
    }): Track[] {
      const params: Array<string | number> = [];
      const whereClauses: string[] = [
        't.deleted_at IS NULL',
        'l.is_enabled = 1',
      ];
      const allowedFrag = buildAllowedLibrariesFragment(
        't.library_id',
        options?.allowedLibraryIds,
      );
      if (allowedFrag.sql) {
        whereClauses.push(allowedFrag.sql.slice(' AND '.length));
        params.push(...allowedFrag.params);
      }
      if (options?.libraryId) {
        whereClauses.push('t.library_id = ?');
        params.push(options.libraryId);
      }
      if (options?.quality) {
        whereClauses.push(buildAudioQualitySqlClause('t', options.quality));
      }
      if (options?.genre) {
        whereClauses.push(
          `EXISTS (
             SELECT 1 FROM track_genres tg
             JOIN genres g ON g.id = tg.genre_id
             WHERE tg.track_id = t.id AND LOWER(g.name) = LOWER(?)
           )`,
        );
        params.push(options.genre.trim());
      }
      if (options?.fromYear !== undefined) {
        whereClauses.push(
          'al.release_year IS NOT NULL AND al.release_year >= ?',
        );
        params.push(options.fromYear);
      }
      if (options?.toYear !== undefined) {
        whereClauses.push(
          'al.release_year IS NOT NULL AND al.release_year <= ?',
        );
        params.push(options.toYear);
      }
      const limit = Math.max(1, Math.min(500, options?.limit ?? 10));
      params.push(limit);

      const rows = db
        .prepare<Array<string | number>, TrackRow>(
          `SELECT ${trackSelectColumns('t')}
           FROM tracks t
           JOIN libraries l ON l.id = t.library_id
           LEFT JOIN albums al ON al.id = t.album_id
           WHERE ${whereClauses.join(' AND ')}
           ORDER BY RANDOM()
           LIMIT ?`,
        )
        .all(...params);
      return rows.map(mapTrackRow);
    },

    listTopTracksForArtist(artistId: string, limit = 50): Track[] {
      const clampedLimit = Math.max(1, Math.min(100, limit));
      const rows = db
        .prepare<[string, string, number], TrackRow>(
          `SELECT ${trackSelectColumns('t')}
           FROM tracks t
           JOIN libraries l ON l.id = t.library_id
           WHERE t.deleted_at IS NULL
             AND l.is_enabled = 1
             AND (
               t.primary_artist_id = ?
               OR EXISTS (
                 SELECT 1 FROM track_artists ta
                 WHERE ta.track_id = t.id AND ta.artist_id = ?
               )
             )
           ORDER BY (SELECT COUNT(*) FROM play_history ph WHERE ph.track_id = t.id) DESC,
                    t.disc_number ASC,
                    COALESCE(t.track_number, 999999) ASC,
                    t.title ASC
           LIMIT ?`,
        )
        .all(artistId, artistId, clampedLimit);
      return rows.map(mapTrackRow);
    },

    listRelatedArtistsByGenre(artistId: string, limit = 20): Artist[] {
      const clampedLimit = Math.max(1, Math.min(50, limit));
      const rows = db
        .prepare<[string, string, string, number], ArtistRow>(
          `SELECT ar.*
           FROM artists ar
           JOIN tracks t ON t.primary_artist_id = ar.id AND t.deleted_at IS NULL
           JOIN libraries l ON l.id = t.library_id AND l.is_enabled = 1
           JOIN track_genres tg ON tg.track_id = t.id
           WHERE ar.id != ?
             AND tg.genre_id IN (
               SELECT DISTINCT tg2.genre_id
               FROM track_genres tg2
               JOIN tracks t2 ON t2.id = tg2.track_id AND t2.deleted_at IS NULL
               JOIN libraries l2 ON l2.id = t2.library_id AND l2.is_enabled = 1
               WHERE t2.primary_artist_id = ?
                  OR EXISTS (
                    SELECT 1 FROM track_artists ta2
                    WHERE ta2.track_id = t2.id AND ta2.artist_id = ?
                  )
             )
           GROUP BY ar.id
           ORDER BY COUNT(DISTINCT tg.genre_id) DESC, COALESCE(ar.sort_name, ar.normalized_name) ASC
           LIMIT ?`,
        )
        .all(artistId, artistId, artistId, clampedLimit);
      return rows.map(mapArtistRow);
    },

    browseFolder(params: {
      libraryId?: string | undefined;
      path?: string | undefined;
      allowedLibraryIds?: readonly string[] | null | undefined;
    }): FolderBrowseResponse {
      const allowedLibFrag = buildAllowedLibrariesFragment(
        'l.id',
        params.allowedLibraryIds,
      );
      const libRows = db
        .prepare<
          string[],
          {
            id: string;
            name: string;
            is_enabled: number;
            last_scanned_at: string | null;
            created_at: string;
            updated_at: string;
            track_count: number;
            album_count: number;
          }
        >(
          `SELECT
             l.id,
             l.name,
             l.is_enabled,
             l.last_scanned_at,
             l.created_at,
             l.updated_at,
             COUNT(DISTINCT t.id) AS track_count,
             COUNT(DISTINCT t.album_id) AS album_count
           FROM libraries l
           LEFT JOIN tracks t
             ON t.library_id = l.id
            AND t.deleted_at IS NULL
           WHERE l.is_enabled = 1${allowedLibFrag.sql}
           GROUP BY l.id
           ORDER BY l.created_at ASC`,
        )
        .all(...allowedLibFrag.params);

      const libraries: LibraryPublicSummary[] = libRows.map((row) => ({
        id: row.id,
        name: row.name,
        isEnabled: row.is_enabled === 1,
        lastScannedAt: row.last_scanned_at,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        trackCount: row.track_count,
        albumCount: row.album_count,
      }));

      if (libraries.length === 0) {
        return {
          libraries: [],
          selectedLibrary: null,
          currentPath: '',
          parentPath: null,
          directories: [],
          tracks: [],
        };
      }

      let selectedLibrary: LibraryPublicSummary | undefined;
      if (params.libraryId) {
        selectedLibrary = libraries.find((lib) => lib.id === params.libraryId);
        if (!selectedLibrary) {
          throw new NotFoundError('Diese Bibliothek gibt es nicht mehr.');
        }
      } else {
        selectedLibrary = libraries[0];
      }

      if (!selectedLibrary) {
        return {
          libraries,
          selectedLibrary: null,
          currentPath: '',
          parentPath: null,
          directories: [],
          tracks: [],
        };
      }

      const rawPath = params.path ?? '';
      if (rawPath.includes('\0')) {
        throw new ValidationError('Dieser Ordnerpfad ist ungültig.');
      }
      const segments = rawPath.replace(/\\/g, '/').split('/');
      if (segments.includes('..')) {
        throw new ValidationError('Dieser Ordnerpfad ist ungültig.');
      }
      const currentPath = segments
        .filter((seg) => seg.length > 0 && seg !== '.')
        .join('/');

      const lastSlash = currentPath.lastIndexOf('/');
      const parentPath =
        currentPath === ''
          ? null
          : lastSlash === -1
            ? ''
            : currentPath.slice(0, lastSlash);

      const rows =
        currentPath !== ''
          ? stmtCache
              .prepare<[string, string, string], FolderTrackRow>(
                `SELECT t.id, t.file_path, t.album_id,
                        t.cover_art_path IS NOT NULL AS has_cover
                 FROM tracks t
                 WHERE t.library_id = ?
                   AND t.deleted_at IS NULL
                   AND t.file_path >= ?
                   AND t.file_path < ?
                 ORDER BY t.file_path ASC`,
              )
              .all(selectedLibrary.id, `${currentPath}/`, `${currentPath}0`)
          : stmtCache
              .prepare<[string], FolderTrackRow>(
                `SELECT t.id, t.file_path, t.album_id,
                        t.cover_art_path IS NOT NULL AS has_cover
                 FROM tracks t
                 WHERE t.library_id = ?
                   AND t.deleted_at IS NULL
                 ORDER BY t.file_path ASC`,
              )
              .all(selectedLibrary.id);

      const prefix = currentPath ? `${currentPath}/` : '';
      const dirAgg = new Map<
        string,
        { trackCount: number; subdirs: Set<string>; coverIds: Set<string> }
      >();
      const directTrackIds: string[] = [];

      for (const row of rows) {
        const rest = prefix
          ? row.file_path.slice(prefix.length)
          : row.file_path;
        if (!rest) {
          continue;
        }
        const slashIdx = rest.indexOf('/');
        if (slashIdx === -1) {
          directTrackIds.push(row.id);
          continue;
        }
        const childName = rest.slice(0, slashIdx);
        const subRest = rest.slice(slashIdx + 1);
        let entry = dirAgg.get(childName);
        if (!entry) {
          entry = {
            trackCount: 0,
            subdirs: new Set<string>(),
            coverIds: new Set<string>(),
          };
          dirAgg.set(childName, entry);
        }
        entry.trackCount += 1;
        if (row.has_cover === 1 && entry.coverIds.size < MAX_FOLDER_COVERS) {
          entry.coverIds.add(row.album_id ?? row.id);
        }
        const nextSlash = subRest.indexOf('/');
        if (nextSlash !== -1) {
          entry.subdirs.add(subRest.slice(0, nextSlash));
        }
      }

      const tracks: Track[] = [];
      if (directTrackIds.length > 0) {
        const tracksById = this.getActiveEnabledTracksByIds(directTrackIds);
        for (const tid of directTrackIds) {
          const t = tracksById.get(tid);
          if (t) {
            tracks.push(t);
          }
        }
        tracks.sort(
          (a, b) =>
            a.discNumber - b.discNumber ||
            (a.trackNumber ?? 999999) - (b.trackNumber ?? 999999) ||
            a.filePath.localeCompare(b.filePath),
        );
      }

      const directories: FolderEntry[] = Array.from(dirAgg.entries())
        .map(([name, info]) => ({
          name,
          relativePath: currentPath ? `${currentPath}/${name}` : name,
          trackCount: info.trackCount,
          subdirectoryCount: info.subdirs.size,
          coverIds: [...info.coverIds],
        }))
        .sort((a, b) => a.name.localeCompare(b.name));

      return {
        libraries,
        selectedLibrary,
        currentPath,
        parentPath,
        directories,
        tracks,
      };
    },

    /** Fügt Alben zusammen, die nur durch uneinheitliche Angaben zerfallen sind. */
    mergeSplitAlbums(): number {
      return albumMerger.mergeSplitAlbums();
    },

    pruneOrphanedEntities(): {
      deletedAlbums: number;
      deletedArtists: number;
      deletedGenres: number;
    } {
      const tx = db.transaction(() => {
        db.prepare(
          'DELETE FROM tracks_fts WHERE track_id NOT IN (SELECT id FROM tracks WHERE deleted_at IS NULL)',
        ).run();
        const albumRes = db
          .prepare(
            'DELETE FROM albums WHERE id NOT IN (SELECT DISTINCT album_id FROM tracks WHERE album_id IS NOT NULL)',
          )
          .run();
        const artistRes = db
          .prepare(
            `DELETE FROM artists
             WHERE id NOT IN (SELECT DISTINCT primary_artist_id FROM tracks WHERE primary_artist_id IS NOT NULL)
               AND id NOT IN (SELECT DISTINCT album_artist_id FROM albums WHERE album_artist_id IS NOT NULL)
               AND id NOT IN (SELECT DISTINCT artist_id FROM track_artists)
               AND id NOT IN (SELECT DISTINCT artist_id FROM album_artists)`,
          )
          .run();
        const genreRes = db
          .prepare(
            'DELETE FROM genres WHERE id NOT IN (SELECT DISTINCT genre_id FROM track_genres)',
          )
          .run();

        return {
          deletedAlbums: albumRes.changes,
          deletedArtists: artistRes.changes,
          deletedGenres: genreRes.changes,
        };
      });
      return tx();
    },

    listTrackScanIndex(libraryId: string): TrackScanIndexEntry[] {
      const rows = stmtCache
        .prepare<
          [string],
          {
            id: string;
            file_path: string;
            file_size_bytes: number;
            file_mtime_ms: number;
            file_hash_sha256: string;
            deleted_at: string | null;
            metadata_status: TrackMetadataStatus;
            album_id: string | null;
            primary_artist_id: string | null;
            title: string;
            cover_art_path: string | null;
            metadata_locked_fields_json: string;
          }
        >(
          `SELECT
             id,
             file_path,
             file_size_bytes,
             file_mtime_ms,
             file_hash_sha256,
             deleted_at,
             metadata_status,
             album_id,
             primary_artist_id,
             title,
             cover_art_path,
             metadata_locked_fields_json
           FROM tracks
           WHERE library_id = ?
           ORDER BY file_path ASC`,
        )
        .all(libraryId);

      return rows.map((row) => ({
        id: row.id,
        filePath: row.file_path,
        fileSizeBytes: row.file_size_bytes,
        fileMtimeMs: row.file_mtime_ms,
        fileHashSha256: row.file_hash_sha256,
        deletedAt: row.deleted_at,
        metadataStatus: row.metadata_status ?? 'enriched',
        albumId: row.album_id,
        primaryArtistId: row.primary_artist_id,
        title: row.title,
        coverArtPath: row.cover_art_path,
        metadataLockedFields: parseStringArrayJson(
          row.metadata_locked_fields_json ?? '[]',
        ),
      }));
    },

    ingestSkeletonTracksBatch(items: UpsertSkeletonTrackInput[]): {
      added: number;
      updated: number;
      tracks: Track[];
    } {
      if (items.length === 0) {
        return { added: 0, updated: 0, tracks: [] };
      }

      const tx = db.transaction(
        (): {
          added: number;
          updated: number;
          tracks: Track[];
        } => {
          const now = nowIso();
          const artistCache = new Map<string, ArtistRow>();
          const albumCache = new Map<string, AlbumRow>();
          const touchedTrackIds: string[] = [];
          let added = 0;
          let updated = 0;

          const selectArtistStmt = stmtCache.prepare<[string], ArtistRow>(
            `SELECT * FROM artists
           WHERE normalized_name = ?
           ORDER BY CASE WHEN mbid IS NOT NULL THEN 0 ELSE 1 END, created_at ASC
           LIMIT 1`,
          );
          const insertArtistStmt = stmtCache.prepare<
            [string, string, string, string, string]
          >(
            `INSERT INTO artists (
             id, name, normalized_name, sort_name, mbid, bio, image_path, metadata_locked_fields_json, created_at, updated_at
           ) VALUES (?, ?, ?, NULL, NULL, NULL, NULL, '[]', ?, ?)`,
          );

          const selectAlbumStmt = stmtCache.prepare<[string, string], AlbumRow>(
            `SELECT * FROM albums
           WHERE normalized_title = ?
             AND COALESCE(album_artist_id, '') = COALESCE(?, '')
           ORDER BY CASE WHEN mbid IS NOT NULL THEN 0 ELSE 1 END, created_at ASC
           LIMIT 1`,
          );
          const insertAlbumStmt = stmtCache.prepare<
            [
              string,
              string,
              string,
              string | null,
              number | null,
              string | null,
              string,
              string,
            ]
          >(
            `INSERT INTO albums (
             id, title, normalized_title, sort_title, album_artist_id, release_year,
             is_compilation, release_type, mbid, mb_release_group_id, cover_art_path,
             replaygain_album_gain, replaygain_album_peak, metadata_locked_fields_json,
             created_at, updated_at
           ) VALUES (?, ?, ?, NULL, ?, ?, 0, 'album', NULL, NULL, ?, NULL, NULL, '[]', ?, ?)`,
          );
          const insertAlbumArtistStmt = stmtCache.prepare<[string, string]>(
            'INSERT OR IGNORE INTO album_artists (album_id, artist_id, position) VALUES (?, ?, 0)',
          );
          const selectExistingTrackStmt = stmtCache.prepare<
            [string, string],
            TrackRow & { rowid: number | bigint }
          >(
            'SELECT rowid, * FROM tracks WHERE library_id = ? AND file_path = ?',
          );

          const getOrCreateArtist = (rawName: string): ArtistRow => {
            const cleanName = rawName.trim() || 'Unknown Artist';
            const normalized = normalizeCatalogKey(cleanName);
            const cached = artistCache.get(normalized);
            if (cached) {
              return cached;
            }
            const existing = selectArtistStmt.get(normalized);
            if (existing) {
              artistCache.set(normalized, existing);
              return existing;
            }
            const id = generateId();
            insertArtistStmt.run(id, cleanName, normalized, now, now);
            const created: ArtistRow = {
              id,
              name: cleanName,
              normalized_name: normalized,
              sort_name: null,
              mbid: null,
              bio: null,
              image_path: null,
              metadata_locked_fields_json: '[]',
              created_at: now,
              updated_at: now,
            };
            artistCache.set(normalized, created);
            return created;
          };

          const getOrCreateAlbum = (
            rawTitle: string,
            albumArtistId: string | null,
            releaseYear: number | null,
            coverArtPath: string | null,
          ): AlbumRow => {
            const cleanTitle = rawTitle.trim() || 'Unknown Album';
            const normalized = normalizeCatalogKey(cleanTitle);
            const cacheKey = `${normalized}\0${albumArtistId ?? ''}`;
            const cached = albumCache.get(cacheKey);
            if (cached) {
              return cached;
            }
            const existing = selectAlbumStmt.get(
              normalized,
              albumArtistId ?? '',
            );
            if (existing) {
              albumCache.set(cacheKey, existing);
              return existing;
            }
            const id = generateId();
            insertAlbumStmt.run(
              id,
              cleanTitle,
              normalized,
              albumArtistId,
              releaseYear,
              coverArtPath,
              now,
              now,
            );
            if (albumArtistId) {
              insertAlbumArtistStmt.run(id, albumArtistId);
            }
            const created: AlbumRow = {
              id,
              title: cleanTitle,
              normalized_title: normalized,
              sort_title: null,
              album_artist_id: albumArtistId,
              release_year: releaseYear,
              is_compilation: 0,
              release_type: 'album',
              mbid: null,
              mb_release_group_id: null,
              cover_art_path: coverArtPath,
              replaygain_album_gain: null,
              replaygain_album_peak: null,
              metadata_locked_fields_json: '[]',
              created_at: now,
              updated_at: now,
            };
            albumCache.set(cacheKey, created);
            return created;
          };

          for (const item of items) {
            const existing = selectExistingTrackStmt.get(
              item.libraryId,
              item.filePath,
            );

            if (existing && existing.metadata_status === 'enriched') {
              stmtCache
                .prepare<
                  [
                    number,
                    number,
                    string,
                    string,
                    string,
                    number,
                    string | null,
                    string,
                    string,
                  ]
                >(
                  `UPDATE tracks
                 SET file_size_bytes = ?,
                     file_mtime_ms = ?,
                     file_hash_sha256 = ?,
                     codec = ?,
                     container = ?,
                     is_dj_remix = ?,
                     set_tag = ?,
                     metadata_status = 'discovered',
                     metadata_error = NULL,
                     deleted_at = NULL,
                     updated_at = ?
                 WHERE id = ?`,
                )
                .run(
                  item.fileSizeBytes,
                  item.fileMtimeMs,
                  item.fileHashSha256,
                  item.codec,
                  item.container,
                  item.isDjRemix ? 1 : 0,
                  item.setTag ?? null,
                  now,
                  existing.id,
                );
              if (existing.deleted_at === null) {
                updated += 1;
              } else {
                syncTrackFts(existing.id, true);
                added += 1;
              }
              touchedTrackIds.push(existing.id);
              continue;
            }

            const trackArtist = getOrCreateArtist(item.artistName);
            const albumArtist = item.albumArtistName?.trim()
              ? getOrCreateArtist(item.albumArtistName)
              : trackArtist;
            const album = getOrCreateAlbum(
              item.albumTitle,
              albumArtist.id,
              item.releaseYear ?? null,
              item.coverArtPath ?? null,
            );

            if (existing) {
              const locked = new Set(
                parseStringArrayJson(
                  existing.metadata_locked_fields_json ?? '[]',
                ),
              );
              const isTitleLocked = locked.has('title');
              const isAlbumLocked =
                locked.has('albumTitle') ||
                locked.has('albumId') ||
                locked.has('album');
              const isArtistLocked =
                locked.has('artistName') ||
                locked.has('primaryArtistId') ||
                locked.has('artist') ||
                locked.has('artists');
              const isTrackNumberLocked = locked.has('trackNumber');
              const isDiscNumberLocked = locked.has('discNumber');
              const isCoverLocked = locked.has('coverArtPath');

              const nextTitle = isTitleLocked
                ? existing.title
                : item.title.trim() || existing.title;
              const nextAlbumId = isAlbumLocked ? existing.album_id : album.id;
              const nextPrimaryArtistId = isArtistLocked
                ? existing.primary_artist_id
                : trackArtist.id;
              const nextTrackNumber = isTrackNumberLocked
                ? existing.track_number
                : (item.trackNumber ?? null);
              const nextDiscNumber = isDiscNumberLocked
                ? existing.disc_number
                : Math.max(1, item.discNumber ?? 1);
              const nextCoverArtPath = isCoverLocked
                ? existing.cover_art_path
                : (item.coverArtPath ?? existing.cover_art_path);

              stmtCache
                .prepare<
                  [
                    string | null,
                    string | null,
                    string,
                    number | null,
                    number,
                    number,
                    number,
                    string,
                    string,
                    string,
                    string | null,
                    number,
                    string | null,
                    string,
                    string,
                  ]
                >(
                  `UPDATE tracks
                 SET album_id = ?,
                     primary_artist_id = ?,
                     title = ?,
                     track_number = ?,
                     disc_number = ?,
                     duration_ms = 0,
                     file_size_bytes = ?,
                     file_mtime_ms = ?,
                     file_hash_sha256 = ?,
                     codec = ?,
                     container = ?,
                     cover_art_path = ?,
                     is_dj_remix = ?,
                     set_tag = ?,
                     metadata_status = 'discovered',
                     metadata_error = NULL,
                     deleted_at = NULL,
                     updated_at = ?
                 WHERE id = ?`,
                )
                .run(
                  nextAlbumId,
                  nextPrimaryArtistId,
                  nextTitle,
                  nextTrackNumber,
                  nextDiscNumber,
                  item.fileSizeBytes,
                  item.fileMtimeMs,
                  item.fileHashSha256,
                  item.codec,
                  item.container,
                  nextCoverArtPath,
                  item.isDjRemix ? 1 : 0,
                  item.setTag ?? null,
                  now,
                  existing.id,
                );

              if (existing.file_hash_sha256 !== item.fileHashSha256) {
                stmtCache
                  .prepare<[string]>(
                    'DELETE FROM track_lyrics_cache WHERE track_id = ?',
                  )
                  .run(existing.id);
              }

              if (!isArtistLocked) {
                stmtCache
                  .prepare<[string]>(
                    'DELETE FROM track_artists WHERE track_id = ?',
                  )
                  .run(existing.id);
                stmtCache
                  .prepare<[string, string]>(
                    "INSERT INTO track_artists (track_id, artist_id, role, position) VALUES (?, ?, 'main', 0)",
                  )
                  .run(existing.id, trackArtist.id);
              }

              let effectiveArtistNames = trackArtist.name;
              if (isArtistLocked) {
                const existingArtistRows = stmtCache
                  .prepare<[string], { name: string }>(
                    `SELECT a.name
                   FROM track_artists ta
                   JOIN artists a ON a.id = ta.artist_id
                   WHERE ta.track_id = ?
                   ORDER BY ta.position ASC`,
                  )
                  .all(existing.id);
                if (existingArtistRows.length > 0) {
                  effectiveArtistNames = existingArtistRows
                    .map((r) => r.name)
                    .join(' ');
                } else if (nextPrimaryArtistId) {
                  const pa = stmtCache
                    .prepare<[string], { name: string }>(
                      'SELECT name FROM artists WHERE id = ?',
                    )
                    .get(nextPrimaryArtistId);
                  effectiveArtistNames = pa?.name ?? '';
                } else {
                  effectiveArtistNames = '';
                }
              }

              let effectiveAlbumTitle = album.title;
              if (isAlbumLocked) {
                if (nextAlbumId) {
                  const al = stmtCache
                    .prepare<[string], { title: string }>(
                      'SELECT title FROM albums WHERE id = ?',
                    )
                    .get(nextAlbumId);
                  effectiveAlbumTitle = al?.title ?? '';
                } else {
                  effectiveAlbumTitle = '';
                }
              }

              const existingGenreRows = stmtCache
                .prepare<[string], { name: string }>(
                  `SELECT g.name
                 FROM track_genres tg
                 JOIN genres g ON g.id = tg.genre_id
                 WHERE tg.track_id = ?
                 ORDER BY g.name ASC`,
                )
                .all(existing.id);

              // Removed tracks lost their search entry already. Looking for it would
              // scan the whole index for every track of a drive that comes back.
              if (existing.deleted_at === null) {
                deleteTrackFtsEntry(existing.id, existing.rowid);
              }
              insertTrackFtsEntry({
                rowid: existing.rowid,
                trackId: existing.id,
                title: nextTitle,
                artistNames: effectiveArtistNames,
                albumTitle: effectiveAlbumTitle,
                genreNames: existingGenreRows.map((g) => g.name).join(' '),
              });

              if (existing.deleted_at === null) {
                updated += 1;
              } else {
                added += 1;
              }
              touchedTrackIds.push(existing.id);
            } else {
              const id = generateId();
              const cleanTitle = item.title.trim() || 'Unknown Track';
              const discNumber = Math.max(1, item.discNumber ?? 1);
              const insertRes = stmtCache
                .prepare<
                  [
                    string,
                    string,
                    string,
                    string,
                    string,
                    number | null,
                    number,
                    string,
                    number,
                    number,
                    string,
                    string,
                    string,
                    string | null,
                    number,
                    string | null,
                    string,
                    string,
                  ]
                >(
                  `INSERT INTO tracks (
                   id, library_id, album_id, primary_artist_id, title, track_number, disc_number,
                   duration_ms, file_path, file_size_bytes, file_mtime_ms, file_hash_sha256,
                   codec, container, raw_tags_json, cover_art_path,
                   is_dj_remix, set_tag,
                   metadata_status, metadata_error, metadata_locked_fields_json, waveform_peaks_json,
                   deleted_at, created_at, updated_at
                 ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, '{}', ?, ?, ?, 'discovered', NULL, '[]', '[]', NULL, ?, ?)`,
                )
                .run(
                  id,
                  item.libraryId,
                  album.id,
                  trackArtist.id,
                  cleanTitle,
                  item.trackNumber ?? null,
                  discNumber,
                  item.filePath,
                  item.fileSizeBytes,
                  item.fileMtimeMs,
                  item.fileHashSha256,
                  item.codec,
                  item.container,
                  item.coverArtPath ?? null,
                  item.isDjRemix ? 1 : 0,
                  item.setTag ?? null,
                  now,
                  now,
                );

              stmtCache
                .prepare<[string, string]>(
                  "INSERT INTO track_artists (track_id, artist_id, role, position) VALUES (?, ?, 'main', 0)",
                )
                .run(id, trackArtist.id);

              insertTrackFtsEntry({
                rowid: insertRes.lastInsertRowid,
                trackId: id,
                title: cleanTitle,
                artistNames: trackArtist.name,
                albumTitle: album.title,
                genreNames: '',
              });

              added += 1;
              touchedTrackIds.push(id);
            }
          }

          const trackMap = new Map<string, Track>();
          const chunkSize = 400;
          for (let i = 0; i < touchedTrackIds.length; i += chunkSize) {
            const chunk = touchedTrackIds.slice(i, i + chunkSize);
            const placeholders = chunk.map(() => '?').join(', ');
            const rows = db
              .prepare<string[], TrackRow>(
                `SELECT * FROM tracks WHERE id IN (${placeholders})`,
              )
              .all(...chunk);
            for (const row of rows) {
              trackMap.set(row.id, mapTrackRow(row));
            }
          }

          const tracks: Track[] = [];
          for (const tid of touchedTrackIds) {
            const t = trackMap.get(tid);
            if (t) tracks.push(t);
          }

          return { added, updated, tracks };
        },
      );

      return tx();
    },

    softDeleteTracksBatch(trackIds: string[], deletedAt = nowIso()): number {
      if (trackIds.length === 0) {
        return 0;
      }
      const uniqueIds = Array.from(new Set(trackIds));
      const tx = db.transaction((): number => {
        let totalDeleted = 0;
        const chunkSize = 400;
        for (let i = 0; i < uniqueIds.length; i += chunkSize) {
          const chunk = uniqueIds.slice(i, i + chunkSize);
          const placeholders = chunk.map(() => '?').join(', ');
          const rowids = db
            .prepare<string[], { rowid: number | bigint; id: string }>(
              `SELECT rowid, id FROM tracks WHERE id IN (${placeholders}) AND deleted_at IS NULL`,
            )
            .all(...chunk);

          if (rowids.length === 0) {
            continue;
          }

          const res = db
            .prepare<string[]>(
              `UPDATE tracks
               SET deleted_at = ?, updated_at = ?
               WHERE id IN (${placeholders}) AND deleted_at IS NULL`,
            )
            .run(deletedAt, deletedAt, ...chunk);
          totalDeleted += res.changes;

          for (const r of rowids) {
            deleteTrackFtsEntry(r.id, r.rowid);
          }
        }
        return totalDeleted;
      });
      return tx();
    },

    listTracksNeedingEnrichment(libraryId?: string, limit = 100): Track[] {
      const clampedLimit = Math.max(1, limit);
      if (libraryId) {
        const rows = stmtCache
          .prepare<[string, number], TrackRow>(
            `SELECT t.*
             FROM tracks t
             JOIN libraries l ON l.id = t.library_id
             WHERE t.library_id = ?
               AND t.deleted_at IS NULL
               AND t.metadata_status = 'discovered'
               AND l.is_enabled = 1
             ORDER BY t.created_at ASC
             LIMIT ?`,
          )
          .all(libraryId, clampedLimit);
        return rows.map(mapTrackRow);
      }

      const rows = stmtCache
        .prepare<[number], TrackRow>(
          `SELECT t.*
           FROM tracks t
           JOIN libraries l ON l.id = t.library_id
           WHERE t.deleted_at IS NULL
             AND t.metadata_status = 'discovered'
             AND l.is_enabled = 1
           ORDER BY t.created_at ASC
           LIMIT ?`,
        )
        .all(clampedLimit);
      return rows.map(mapTrackRow);
    },

    getEnrichmentStats(): EnrichmentStatus {
      const row = stmtCache
        .prepare<
          [],
          {
            total_active: number;
            discovered_count: number;
            enriched_count: number;
            failed_count: number;
          }
        >(
          `SELECT
             COUNT(*) AS total_active,
             COALESCE(SUM(CASE WHEN t.metadata_status = 'discovered' THEN 1 ELSE 0 END), 0) AS discovered_count,
             COALESCE(SUM(CASE WHEN t.metadata_status = 'enriched' THEN 1 ELSE 0 END), 0) AS enriched_count,
             COALESCE(SUM(CASE WHEN t.metadata_status = 'failed' THEN 1 ELSE 0 END), 0) AS failed_count
           FROM tracks t
           JOIN libraries l ON l.id = t.library_id
           WHERE t.deleted_at IS NULL
             AND l.is_enabled = 1`,
        )
        .get();

      return {
        running: false,
        discoveredCount: row?.discovered_count ?? 0,
        enrichedCount: row?.enriched_count ?? 0,
        failedCount: row?.failed_count ?? 0,
        totalActiveTracks: row?.total_active ?? 0,
        currentTrackId: null,
        currentTrackTitle: null,
      };
    },

    applyTrackEnrichmentBatch(items: EnrichTrackMetadataInput[]): number {
      if (items.length === 0) {
        return 0;
      }

      const tx = db.transaction((): number => {
        const now = nowIso();
        let enrichedCount = 0;
        const artistCacheById = new Map<string, ArtistRow>();
        const artistCacheByKey = new Map<string, ArtistRow>();
        const albumCacheByKey = new Map<string, AlbumRow>();

        const selectTrackStmt = stmtCache.prepare<
          [string],
          TrackRow & { rowid: number | bigint }
        >('SELECT rowid, * FROM tracks WHERE id = ?');
        const selectArtistByIdStmt = stmtCache.prepare<[string], ArtistRow>(
          'SELECT * FROM artists WHERE id = ?',
        );
        const selectArtistExactStmt = stmtCache.prepare<
          [string, string],
          ArtistRow
        >(
          `SELECT * FROM artists
           WHERE normalized_name = ? AND COALESCE(mbid, '') = COALESCE(?, '')`,
        );
        const selectArtistAnyMbidStmt = stmtCache.prepare<[string], ArtistRow>(
          `SELECT * FROM artists
           WHERE normalized_name = ?
           ORDER BY CASE WHEN mbid IS NOT NULL THEN 0 ELSE 1 END, created_at ASC
           LIMIT 1`,
        );
        const selectArtistNoMbidStmt = stmtCache.prepare<[string], ArtistRow>(
          `SELECT * FROM artists
           WHERE normalized_name = ? AND mbid IS NULL
           ORDER BY created_at ASC
           LIMIT 1`,
        );
        const selectAlbumExactStmt = stmtCache.prepare<
          [string, string, string],
          AlbumRow
        >(
          `SELECT * FROM albums
           WHERE normalized_title = ?
             AND COALESCE(album_artist_id, '') = COALESCE(?, '')
             AND COALESCE(mbid, '') = COALESCE(?, '')`,
        );
        const selectAlbumAnyMbidStmt = stmtCache.prepare<
          [string, string],
          AlbumRow
        >(
          `SELECT * FROM albums
           WHERE normalized_title = ?
             AND COALESCE(album_artist_id, '') = COALESCE(?, '')
           ORDER BY CASE WHEN mbid IS NOT NULL THEN 0 ELSE 1 END, created_at ASC
           LIMIT 1`,
        );
        const selectAlbumNoMbidStmt = stmtCache.prepare<
          [string, string],
          AlbumRow
        >(
          `SELECT * FROM albums
           WHERE normalized_title = ?
             AND COALESCE(album_artist_id, '') = COALESCE(?, '')
             AND mbid IS NULL
           ORDER BY created_at ASC
           LIMIT 1`,
        );

        const upsertArtistInBatch = (params: {
          name: string;
          sortName?: string | null | undefined;
          mbid?: string | null | undefined;
          bio?: string | null | undefined;
          imagePath?: string | null | undefined;
        }): ArtistRow => {
          const cleanName = params.name.trim() || 'Unknown Artist';
          const normalized = normalizeCatalogKey(cleanName);
          const mbid = params.mbid ?? null;
          const cacheKey = `${normalized}\0${mbid ?? ''}`;

          let existing = artistCacheByKey.get(cacheKey);
          if (!existing) {
            existing = selectArtistExactStmt.get(normalized, mbid ?? '');
            if (!existing && mbid === null) {
              existing = selectArtistAnyMbidStmt.get(normalized);
            } else if (!existing && mbid !== null) {
              existing = selectArtistNoMbidStmt.get(normalized);
            }
          }

          if (existing) {
            const locked = new Set(
              parseStringArrayJson(
                existing.metadata_locked_fields_json ?? '[]',
              ),
            );
            const nextName = locked.has('name') ? existing.name : cleanName;
            const nextSortName = locked.has('sortName')
              ? existing.sort_name
              : (params.sortName ?? existing.sort_name);
            const nextMbid = existing.mbid ?? mbid;
            const nextBio =
              !locked.has('bio') &&
              params.bio !== undefined &&
              params.bio !== null
                ? params.bio
                : existing.bio;
            const nextImagePath =
              !locked.has('imagePath') &&
              params.imagePath !== undefined &&
              params.imagePath !== null
                ? params.imagePath
                : existing.image_path;

            if (
              nextName !== existing.name ||
              nextSortName !== existing.sort_name ||
              nextMbid !== existing.mbid ||
              nextBio !== existing.bio ||
              nextImagePath !== existing.image_path
            ) {
              try {
                stmtCache
                  .prepare<
                    [
                      string,
                      string | null,
                      string | null,
                      string | null,
                      string | null,
                      string,
                      string,
                    ]
                  >(
                    `UPDATE artists
                     SET name = ?,
                         sort_name = ?,
                         mbid = ?,
                         bio = ?,
                         image_path = ?,
                         updated_at = ?
                     WHERE id = ?`,
                  )
                  .run(
                    nextName,
                    nextSortName,
                    nextMbid,
                    nextBio,
                    nextImagePath,
                    now,
                    existing.id,
                  );
                existing = {
                  ...existing,
                  name: nextName,
                  sort_name: nextSortName,
                  mbid: nextMbid,
                  bio: nextBio,
                  image_path: nextImagePath,
                  updated_at: now,
                };
              } catch {
                const exact = selectArtistExactStmt.get(
                  normalized,
                  nextMbid ?? '',
                );
                if (exact) {
                  existing = exact;
                }
              }
            }
            artistCacheByKey.set(cacheKey, existing);
            artistCacheByKey.set(`${normalized}\0`, existing);
            if (existing.mbid) {
              artistCacheByKey.set(`${normalized}\0${existing.mbid}`, existing);
            }
            artistCacheById.set(existing.id, existing);
            return existing;
          }

          const id = generateId();
          const sortName = params.sortName ?? null;
          const bio = params.bio ?? null;
          const imagePath = params.imagePath ?? null;
          stmtCache
            .prepare<
              [
                string,
                string,
                string,
                string | null,
                string | null,
                string | null,
                string | null,
                string,
                string,
              ]
            >(
              `INSERT INTO artists (
                 id, name, normalized_name, sort_name, mbid, bio, image_path, metadata_locked_fields_json, created_at, updated_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, '[]', ?, ?)`,
            )
            .run(
              id,
              cleanName,
              normalized,
              sortName,
              mbid,
              bio,
              imagePath,
              now,
              now,
            );
          const created: ArtistRow = {
            id,
            name: cleanName,
            normalized_name: normalized,
            sort_name: sortName,
            mbid,
            bio,
            image_path: imagePath,
            metadata_locked_fields_json: '[]',
            created_at: now,
            updated_at: now,
          };
          artistCacheByKey.set(cacheKey, created);
          artistCacheById.set(id, created);
          return created;
        };

        const applyArtistBioAndImage = (
          artistId: string,
          bio?: string | null,
          imagePath?: string | null,
        ): void => {
          if (
            (bio === undefined || bio === null) &&
            (imagePath === undefined || imagePath === null)
          ) {
            return;
          }
          let artist = artistCacheById.get(artistId);
          if (!artist) {
            artist = selectArtistByIdStmt.get(artistId);
            if (!artist) return;
          }
          const locked = new Set(
            parseStringArrayJson(artist.metadata_locked_fields_json ?? '[]'),
          );
          const nextBio =
            !locked.has('bio') && bio !== undefined && bio !== null
              ? bio
              : artist.bio;
          const shouldUpdateImage =
            !locked.has('imagePath') &&
            imagePath !== undefined &&
            imagePath !== null;
          const nextImagePath = shouldUpdateImage
            ? imagePath
            : artist.image_path;
          const nextImageAttribution = shouldUpdateImage
            ? null
            : (artist.image_attribution ?? null);

          if (
            nextBio !== artist.bio ||
            nextImagePath !== artist.image_path ||
            nextImageAttribution !== (artist.image_attribution ?? null)
          ) {
            stmtCache
              .prepare<
                [string | null, string | null, string | null, string, string]
              >(
                `UPDATE artists
                 SET bio = ?, image_path = ?, image_attribution = ?, updated_at = ?
                 WHERE id = ?`,
              )
              .run(
                nextBio,
                nextImagePath,
                nextImageAttribution,
                now,
                artist.id,
              );
            const updatedArtist: ArtistRow = {
              ...artist,
              bio: nextBio,
              image_path: nextImagePath,
              image_attribution: nextImageAttribution,
              updated_at: now,
            };
            artistCacheById.set(artist.id, updatedArtist);
            artistCacheByKey.set(
              `${updatedArtist.normalized_name}\0${updatedArtist.mbid ?? ''}`,
              updatedArtist,
            );
          }
        };

        const findSettledAlbum = (
          albumId: string | null,
          file: {
            title: string;
            albumArtistId: string | null;
            primaryArtistId: string | null;
          },
        ): AlbumRow | undefined => {
          if (albumId === null) return undefined;
          const album = stmtCache
            .prepare<[string], AlbumRow>('SELECT * FROM albums WHERE id = ?')
            .get(albumId);
          if (!album || looseKey(album.title) !== looseKey(file.title)) {
            return undefined;
          }
          if (album.album_artist_id === file.albumArtistId) return album;
          // Ein erkannter Sampler, dessen Datei nur den Künstler des Titels nennt.
          if (
            album.is_compilation !== 1 ||
            file.albumArtistId !== file.primaryArtistId
          ) {
            return undefined;
          }
          const artists = stmtCache
            .prepare<[string], { n: number }>(
              `SELECT COUNT(DISTINCT primary_artist_id) AS n FROM tracks
               WHERE album_id = ? AND deleted_at IS NULL`,
            )
            .get(albumId);
          return (artists?.n ?? 0) >= 3 ? album : undefined;
        };

        for (const item of items) {
          const trackRow = selectTrackStmt.get(item.trackId);
          if (!trackRow) {
            continue;
          }

          const trackLocked = new Set(
            parseStringArrayJson(trackRow.metadata_locked_fields_json ?? '[]'),
          );

          const resolvedTrackCredits: Array<{
            artistId: string;
            artistName: string;
            role: TrackArtistRole;
            position: number;
          }> = [];

          for (const credit of item.artistCredits) {
            const role: TrackArtistRole = credit.role ?? 'main';
            if ('artistId' in credit) {
              let ar = artistCacheById.get(credit.artistId);
              if (!ar) {
                ar = selectArtistByIdStmt.get(credit.artistId);
                if (ar) artistCacheById.set(ar.id, ar);
              }
              if (ar) {
                resolvedTrackCredits.push({
                  artistId: ar.id,
                  artistName: ar.name,
                  role,
                  position: credit.position,
                });
              }
            } else {
              const ar = upsertArtistInBatch({
                name: credit.artistName,
                sortName: credit.sortName,
                mbid: credit.mbid,
              });
              resolvedTrackCredits.push({
                artistId: ar.id,
                artistName: ar.name,
                role,
                position: credit.position,
              });
            }
          }

          const primaryCredit =
            resolvedTrackCredits.find((c) => c.role === 'main') ??
            resolvedTrackCredits[0];
          const resolvedPrimaryArtistId =
            primaryCredit?.artistId ?? trackRow.primary_artist_id;

          if (resolvedPrimaryArtistId) {
            applyArtistBioAndImage(
              resolvedPrimaryArtistId,
              item.artistBio,
              item.artistImagePath,
            );
          }

          const resolvedAlbumArtistCredits: Array<{
            artistId: string;
            position: number;
          }> = [];
          for (const ac of item.albumArtistCredits) {
            const ar = upsertArtistInBatch({
              name: ac.artistName,
              sortName: ac.sortName,
              mbid: ac.mbid,
            });
            resolvedAlbumArtistCredits.push({
              artistId: ar.id,
              position: ac.position,
            });
          }

          let albumArtistId: string | null =
            resolvedAlbumArtistCredits[0]?.artistId ?? null;
          if (!albumArtistId && item.albumArtistName?.trim()) {
            const ar = upsertArtistInBatch({
              name: item.albumArtistName,
              sortName: item.albumArtistSortName,
            });
            albumArtistId = ar.id;
            resolvedAlbumArtistCredits.push({ artistId: ar.id, position: 0 });
          }

          const isTrackAlbumLocked =
            trackLocked.has('albumTitle') ||
            trackLocked.has('albumId') ||
            trackLocked.has('album');

          let resolvedAlbumId = trackRow.album_id;
          let effectiveAlbumTitle: string;
          let effectiveAlbumCoverArtPath: string | null =
            item.albumCoverArtPath ?? null;

          if (isTrackAlbumLocked && trackRow.album_id) {
            const lockedAlbum = stmtCache
              .prepare<[string], AlbumRow>('SELECT * FROM albums WHERE id = ?')
              .get(trackRow.album_id);
            effectiveAlbumTitle = lockedAlbum?.title ?? '';
            effectiveAlbumCoverArtPath =
              lockedAlbum?.cover_art_path ?? effectiveAlbumCoverArtPath;
          } else {
            const cleanAlbumTitle = item.albumTitle.trim() || 'Unknown Album';
            const normalizedAlbumTitle = normalizeCatalogKey(cleanAlbumTitle);
            const albumMbid = item.albumMbid ?? null;
            const albumCacheKey = `${normalizedAlbumTitle}\0${albumArtistId ?? ''}\0${albumMbid ?? ''}`;

            // Ein erneut gelesener Titel bleibt in seinem Album, sonst zerfiele
            // es wieder und Favoriten gingen verloren.
            let existingAlbum =
              (trackRow.duration_ms > 0
                ? findSettledAlbum(trackRow.album_id, {
                    title: cleanAlbumTitle,
                    albumArtistId,
                    primaryArtistId: resolvedPrimaryArtistId,
                  })
                : undefined) ?? albumCacheByKey.get(albumCacheKey);
            if (!existingAlbum) {
              existingAlbum = selectAlbumExactStmt.get(
                normalizedAlbumTitle,
                albumArtistId ?? '',
                albumMbid ?? '',
              );
              if (!existingAlbum && albumMbid === null) {
                existingAlbum = selectAlbumAnyMbidStmt.get(
                  normalizedAlbumTitle,
                  albumArtistId ?? '',
                );
              } else if (!existingAlbum && albumMbid !== null) {
                existingAlbum = selectAlbumNoMbidStmt.get(
                  normalizedAlbumTitle,
                  albumArtistId ?? '',
                );
              }
            }

            if (existingAlbum) {
              const albumLocked = new Set(
                parseStringArrayJson(
                  existingAlbum.metadata_locked_fields_json ?? '[]',
                ),
              );
              // Der Abgleich des ganzen Albums weiß mehr als eine einzelne Datei.
              if (existingAlbum.matched_at) {
                albumLocked.add('isCompilation').add('releaseType');
              }
              const nextAlbumTitle = albumLocked.has('title')
                ? existingAlbum.title
                : cleanAlbumTitle;
              const nextNormalizedAlbumTitle =
                normalizeCatalogKey(nextAlbumTitle);
              const nextSortTitle = albumLocked.has('sortTitle')
                ? existingAlbum.sort_title
                : (item.sortAlbumTitle ?? existingAlbum.sort_title);
              const nextReleaseYear =
                albumLocked.has('releaseYear') || trackLocked.has('releaseYear')
                  ? existingAlbum.release_year
                  : (item.releaseYear ?? existingAlbum.release_year);
              const nextIsCompilation = albumLocked.has('isCompilation')
                ? existingAlbum.is_compilation
                : item.isCompilation
                  ? 1
                  : 0;
              const nextReleaseType = albumLocked.has('releaseType')
                ? existingAlbum.release_type
                : item.releaseType;
              const nextAlbumMbid = existingAlbum.mbid ?? albumMbid;
              const nextReleaseGroupId =
                (existingAlbum.matched_at
                  ? existingAlbum.mb_release_group_id
                  : null) ??
                item.albumReleaseGroupId ??
                existingAlbum.mb_release_group_id;
              const nextAlbumCover = albumLocked.has('coverArtPath')
                ? existingAlbum.cover_art_path
                : (item.albumCoverArtPath ?? existingAlbum.cover_art_path);
              const nextAlbumGain =
                item.replaygainAlbumGain ?? existingAlbum.replaygain_album_gain;
              const nextAlbumPeak =
                item.replaygainAlbumPeak ?? existingAlbum.replaygain_album_peak;

              let updatedAlbum: AlbumRow = existingAlbum;
              try {
                stmtCache
                  .prepare<
                    [
                      string,
                      string,
                      string | null,
                      number | null,
                      number,
                      string,
                      string | null,
                      string | null,
                      string | null,
                      number | null,
                      number | null,
                      string,
                      string,
                    ]
                  >(
                    `UPDATE albums
                     SET title = ?,
                         normalized_title = ?,
                         sort_title = ?,
                         release_year = ?,
                         is_compilation = ?,
                         release_type = ?,
                         mbid = ?,
                         mb_release_group_id = ?,
                         cover_art_path = ?,
                         replaygain_album_gain = ?,
                         replaygain_album_peak = ?,
                         updated_at = ?
                     WHERE id = ?`,
                  )
                  .run(
                    nextAlbumTitle,
                    nextNormalizedAlbumTitle,
                    nextSortTitle,
                    nextReleaseYear,
                    nextIsCompilation,
                    nextReleaseType,
                    nextAlbumMbid,
                    nextReleaseGroupId,
                    nextAlbumCover,
                    nextAlbumGain,
                    nextAlbumPeak,
                    now,
                    existingAlbum.id,
                  );

                updatedAlbum = {
                  ...existingAlbum,
                  title: nextAlbumTitle,
                  normalized_title: nextNormalizedAlbumTitle,
                  sort_title: nextSortTitle,
                  release_year: nextReleaseYear,
                  is_compilation: nextIsCompilation,
                  release_type: nextReleaseType,
                  mbid: nextAlbumMbid,
                  mb_release_group_id: nextReleaseGroupId,
                  cover_art_path: nextAlbumCover,
                  replaygain_album_gain: nextAlbumGain,
                  replaygain_album_peak: nextAlbumPeak,
                  updated_at: now,
                };
              } catch {
                const exact = selectAlbumExactStmt.get(
                  nextNormalizedAlbumTitle,
                  albumArtistId ?? '',
                  nextAlbumMbid ?? '',
                );
                if (exact) {
                  updatedAlbum = exact;
                }
              }
              albumCacheByKey.set(albumCacheKey, updatedAlbum);
              albumCacheByKey.set(
                `${updatedAlbum.normalized_title}\0${albumArtistId ?? ''}\0`,
                updatedAlbum,
              );
              if (updatedAlbum.mbid) {
                albumCacheByKey.set(
                  `${updatedAlbum.normalized_title}\0${albumArtistId ?? ''}\0${updatedAlbum.mbid}`,
                  updatedAlbum,
                );
              }
              resolvedAlbumId = updatedAlbum.id;
              effectiveAlbumTitle = updatedAlbum.title;
              effectiveAlbumCoverArtPath = updatedAlbum.cover_art_path;
            } else {
              const newAlbumId = generateId();
              const isCompInt = item.isCompilation ? 1 : 0;
              stmtCache
                .prepare<
                  [
                    string,
                    string,
                    string,
                    string | null,
                    string | null,
                    number | null,
                    number,
                    string,
                    string | null,
                    string | null,
                    string | null,
                    number | null,
                    number | null,
                    string,
                    string,
                  ]
                >(
                  `INSERT INTO albums (
                     id, title, normalized_title, sort_title, album_artist_id, release_year,
                     is_compilation, release_type, mbid, mb_release_group_id, cover_art_path,
                     replaygain_album_gain, replaygain_album_peak, metadata_locked_fields_json,
                     created_at, updated_at
                   ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?)`,
                )
                .run(
                  newAlbumId,
                  cleanAlbumTitle,
                  normalizedAlbumTitle,
                  item.sortAlbumTitle,
                  albumArtistId,
                  item.releaseYear,
                  isCompInt,
                  item.releaseType,
                  albumMbid,
                  item.albumReleaseGroupId,
                  item.albumCoverArtPath,
                  item.replaygainAlbumGain,
                  item.replaygainAlbumPeak,
                  now,
                  now,
                );

              const createdAlbum: AlbumRow = {
                id: newAlbumId,
                title: cleanAlbumTitle,
                normalized_title: normalizedAlbumTitle,
                sort_title: item.sortAlbumTitle,
                album_artist_id: albumArtistId,
                release_year: item.releaseYear,
                is_compilation: isCompInt,
                release_type: item.releaseType,
                mbid: albumMbid,
                mb_release_group_id: item.albumReleaseGroupId,
                cover_art_path: item.albumCoverArtPath,
                replaygain_album_gain: item.replaygainAlbumGain,
                replaygain_album_peak: item.replaygainAlbumPeak,
                metadata_locked_fields_json: '[]',
                created_at: now,
                updated_at: now,
              };
              albumCacheByKey.set(albumCacheKey, createdAlbum);
              resolvedAlbumId = newAlbumId;
              effectiveAlbumTitle = cleanAlbumTitle;
              effectiveAlbumCoverArtPath = createdAlbum.cover_art_path;
            }

            if (resolvedAlbumId && resolvedAlbumArtistCredits.length > 0) {
              stmtCache
                .prepare<[string]>(
                  'DELETE FROM album_artists WHERE album_id = ?',
                )
                .run(resolvedAlbumId);
              const insertAlbumArtistStmt = stmtCache.prepare<
                [string, string, number]
              >(
                'INSERT OR IGNORE INTO album_artists (album_id, artist_id, position) VALUES (?, ?, ?)',
              );
              for (const ac of resolvedAlbumArtistCredits) {
                insertAlbumArtistStmt.run(
                  resolvedAlbumId,
                  ac.artistId,
                  ac.position,
                );
              }
            }
          }

          const isTrackArtistLocked =
            trackLocked.has('artistName') ||
            trackLocked.has('primaryArtistId') ||
            trackLocked.has('artist') ||
            trackLocked.has('artists');

          const nextTitle = trackLocked.has('title')
            ? trackRow.title
            : item.title.trim() || trackRow.title;
          const nextTrackNumber = trackLocked.has('trackNumber')
            ? trackRow.track_number
            : item.trackNumber;
          const nextDiscNumber = trackLocked.has('discNumber')
            ? trackRow.disc_number
            : Math.max(1, item.discNumber);
          const nextPrimaryArtistId = isTrackArtistLocked
            ? trackRow.primary_artist_id
            : resolvedPrimaryArtistId;
          const nextCoverArtPath = trackLocked.has('coverArtPath')
            ? trackRow.cover_art_path
            : (item.coverArtPath ??
              trackRow.cover_art_path ??
              (effectiveAlbumTitle !== 'Unknown Album'
                ? effectiveAlbumCoverArtPath
                : null));

          stmtCache
            .prepare<
              [
                string | null,
                string | null,
                string,
                number | null,
                number,
                number,
                string,
                string,
                string,
                number | null,
                number | null,
                number | null,
                number | null,
                string | null,
                string | null,
                number | null,
                number | null,
                number | null,
                number | null,
                string,
                string | null,
                number,
                string | null,
                string,
                string,
              ]
            >(
              `UPDATE tracks
               SET album_id = ?,
                   primary_artist_id = ?,
                   title = ?,
                   track_number = ?,
                   disc_number = ?,
                   duration_ms = ?,
                   file_hash_sha256 = ?,
                   codec = ?,
                   container = ?,
                   bitrate_kbps = ?,
                   sample_rate_hz = ?,
                   channels = ?,
                   bits_per_sample = ?,
                   mbid = ?,
                   mb_release_track_id = ?,
                   replaygain_track_gain = ?,
                   replaygain_track_peak = ?,
                   replaygain_album_gain = ?,
                   replaygain_album_peak = ?,
                   raw_tags_json = ?,
                   cover_art_path = ?,
                   is_dj_remix = ?,
                   set_tag = ?,
                   metadata_status = 'enriched',
                   metadata_error = NULL,
                   updated_at = ?
               WHERE id = ?`,
            )
            .run(
              resolvedAlbumId,
              nextPrimaryArtistId,
              nextTitle,
              nextTrackNumber,
              nextDiscNumber,
              Math.max(0, Math.round(item.durationMs)),
              item.fileHashSha256,
              item.codec,
              item.container,
              item.bitrateKbps,
              item.sampleRateHz,
              item.channels,
              item.bitsPerSample,
              item.trackMbid,
              item.mbReleaseTrackId,
              item.replaygainTrackGain,
              item.replaygainTrackPeak,
              item.replaygainAlbumGain,
              item.replaygainAlbumPeak,
              JSON.stringify(item.rawTags ?? {}),
              nextCoverArtPath,
              item.isDjRemix ? 1 : 0,
              item.setTag ?? null,
              now,
              trackRow.id,
            );

          if (trackRow.file_hash_sha256 !== item.fileHashSha256) {
            stmtCache
              .prepare<[string]>(
                'DELETE FROM track_lyrics_cache WHERE track_id = ?',
              )
              .run(trackRow.id);
          }

          stmtCache
            .prepare<[string, string, string]>(
              `UPDATE track_audio_features
               SET file_hash_sha256 = ?, updated_at = ?
               WHERE track_id = ? AND status IN ('pending', 'running')`,
            )
            .run(item.fileHashSha256, now, trackRow.id);

          let effectiveArtistNames: string;
          if (!isTrackArtistLocked && resolvedTrackCredits.length > 0) {
            stmtCache
              .prepare<[string]>('DELETE FROM track_artists WHERE track_id = ?')
              .run(trackRow.id);
            const insertTrackArtistStmt = stmtCache.prepare<
              [string, string, string, number]
            >(
              'INSERT OR IGNORE INTO track_artists (track_id, artist_id, role, position) VALUES (?, ?, ?, ?)',
            );
            for (const c of resolvedTrackCredits) {
              insertTrackArtistStmt.run(
                trackRow.id,
                c.artistId,
                c.role,
                c.position,
              );
            }
            effectiveArtistNames = resolvedTrackCredits
              .map((c) => c.artistName)
              .join(' ');
          } else {
            const existingArtistRows = stmtCache
              .prepare<[string], { name: string }>(
                `SELECT a.name
                 FROM track_artists ta
                 JOIN artists a ON a.id = ta.artist_id
                 WHERE ta.track_id = ?
                 ORDER BY ta.position ASC`,
              )
              .all(trackRow.id);
            effectiveArtistNames = existingArtistRows
              .map((r) => r.name)
              .join(' ');
          }

          let effectiveGenreNames: string;
          if (!trackLocked.has('genres')) {
            const assignedGenres = setTrackGenresInternal(
              trackRow.id,
              item.genres,
              false,
            );
            effectiveGenreNames = assignedGenres.map((g) => g.name).join(' ');
          } else {
            const existingGenreRows = stmtCache
              .prepare<[string], { name: string }>(
                `SELECT g.name
                 FROM track_genres tg
                 JOIN genres g ON g.id = tg.genre_id
                 WHERE tg.track_id = ?
                 ORDER BY g.name ASC`,
              )
              .all(trackRow.id);
            effectiveGenreNames = existingGenreRows
              .map((g) => g.name)
              .join(' ');
          }

          deleteTrackFtsEntry(trackRow.id, trackRow.rowid);
          if (trackRow.deleted_at === null) {
            insertTrackFtsEntry({
              rowid: trackRow.rowid,
              trackId: trackRow.id,
              title: nextTitle,
              artistNames: effectiveArtistNames,
              albumTitle: effectiveAlbumTitle,
              genreNames: effectiveGenreNames,
            });
          }

          enrichedCount += 1;
        }

        return enrichedCount;
      });

      return tx();
    },

    markTrackEnrichmentFailed(trackId: string, error: string): void {
      const now = nowIso();
      stmtCache
        .prepare<[string, string, string]>(
          `UPDATE tracks
           SET metadata_status = 'failed',
               metadata_error = ?,
               updated_at = ?
           WHERE id = ?`,
        )
        .run(error.slice(0, 1000), now, trackId);
    },

    countArtistsNeedingImage(checkedBeforeIso: string): number {
      return (
        db
          .prepare<[string], { cnt: number }>(
            `SELECT COUNT(*) AS cnt
             FROM artists a
             WHERE a.image_path IS NULL
               AND (a.image_checked_at IS NULL OR a.image_checked_at < ?)
               AND a.normalized_name NOT IN ('unknown artist', 'various artists')
               AND COALESCE(a.metadata_locked_fields_json, '[]') NOT LIKE '%"imagePath"%'
               AND EXISTS (
                 SELECT 1 FROM tracks t
                 WHERE t.primary_artist_id = a.id
                   AND t.deleted_at IS NULL
                   AND t.library_id IN (SELECT id FROM libraries WHERE is_enabled = 1)
               )`,
          )
          .get(checkedBeforeIso)?.cnt ?? 0
      );
    },

    listArtistsNeedingImage(options: {
      limit: number;
      checkedBeforeIso: string;
      libraryId?: string | undefined;
    }): Array<{ id: string; name: string; mbid: string | null }> {
      const libraryFrag = options.libraryId
        ? 'AND t.library_id = @libraryId'
        : '';
      return db
        .prepare<
          { limit: number; before: string; libraryId?: string },
          { id: string; name: string; mbid: string | null }
        >(
          `SELECT a.id AS id, a.name AS name, a.mbid AS mbid
           FROM artists a
           WHERE a.image_path IS NULL
             AND (a.image_checked_at IS NULL OR a.image_checked_at < @before)
             AND a.normalized_name NOT IN ('unknown artist', 'various artists')
             AND COALESCE(a.metadata_locked_fields_json, '[]') NOT LIKE '%"imagePath"%'
             AND EXISTS (
               SELECT 1 FROM tracks t
               WHERE t.primary_artist_id = a.id
                 AND t.deleted_at IS NULL
                 AND t.library_id IN (SELECT id FROM libraries WHERE is_enabled = 1)
                 ${libraryFrag}
             )
           ORDER BY a.image_checked_at IS NOT NULL, a.name
           LIMIT @limit`,
        )
        .all({
          limit: options.limit,
          before: options.checkedBeforeIso,
          ...(options.libraryId ? { libraryId: options.libraryId } : {}),
        });
    },

    setArtistOnlineImage(params: {
      artistId: string;
      imagePath: string;
      attribution: string | null;
    }): boolean {
      const now = nowIso();
      const res = db
        .prepare<[string, string | null, string, string, string]>(
          `UPDATE artists
           SET image_path = ?, image_attribution = ?, image_checked_at = ?, updated_at = ?
           WHERE id = ?
             AND image_path IS NULL
             AND COALESCE(metadata_locked_fields_json, '[]') NOT LIKE '%"imagePath"%'`,
        )
        .run(params.imagePath, params.attribution, now, now, params.artistId);
      return res.changes > 0;
    },

    markArtistImageChecked(artistId: string): void {
      db.prepare<[string, string]>(
        'UPDATE artists SET image_checked_at = ? WHERE id = ?',
      ).run(nowIso(), artistId);
    },

    requeueArtistsMissingImages(): number {
      return db
        .prepare(
          'UPDATE artists SET image_checked_at = NULL WHERE image_path IS NULL AND image_checked_at IS NOT NULL',
        )
        .run().changes;
    },

    requeueTracksMissingCovers(options?: {
      libraryId?: string | undefined;
      includeFailed?: boolean | undefined;
    }): number {
      return requeueTracksToDiscovered({
        ...options,
        missingCoversOnly: true,
      });
    },

    requeueTracksForLocalMetadata(options?: {
      libraryId?: string | undefined;
      includeFailed?: boolean | undefined;
    }): number {
      return requeueTracksToDiscovered({
        ...options,
        missingCoversOnly: false,
      });
    },

    findFirstTrackCoverForAlbum(
      albumId: string,
      allowedLibraryIds?: readonly string[] | null,
    ): string | null {
      const allowedFrag = buildAllowedLibrariesFragment(
        't.library_id',
        allowedLibraryIds,
      );
      const row = db
        .prepare<string[], { cover_art_path: string }>(
          `SELECT t.cover_art_path
           FROM tracks t
           JOIN libraries l ON l.id = t.library_id
           WHERE t.album_id = ?
             AND t.deleted_at IS NULL
             AND t.cover_art_path IS NOT NULL
             AND l.is_enabled = 1${allowedFrag.sql}
           ORDER BY t.disc_number ASC, COALESCE(t.track_number, 999999) ASC, t.created_at ASC
           LIMIT 1`,
        )
        .get(albumId, ...allowedFrag.params);
      return row?.cover_art_path ?? null;
    },

    findAlbumsWithTrackCoverBatch(
      albumIds: readonly string[],
      libraryId?: string,
      allowedLibraryIds?: readonly string[] | null,
    ): Set<string> {
      const result = new Set<string>();
      const uniqueIds = Array.from(new Set(albumIds));
      if (uniqueIds.length === 0) {
        return result;
      }
      if (
        allowedLibraryIds !== undefined &&
        allowedLibraryIds !== null &&
        allowedLibraryIds.length === 0
      ) {
        return result;
      }
      const allowedFrag = buildAllowedLibrariesFragment(
        't.library_id',
        allowedLibraryIds,
      );
      const CHUNK_SIZE = 400;
      for (let i = 0; i < uniqueIds.length; i += CHUNK_SIZE) {
        const chunk = uniqueIds.slice(i, i + CHUNK_SIZE);
        const placeholders = chunk.map(() => '?').join(',');
        const params: string[] = [...chunk];
        let libSql = '';
        if (libraryId) {
          libSql = ' AND t.library_id = ?';
          params.push(libraryId);
        }
        if (allowedFrag.sql) {
          libSql += allowedFrag.sql;
          params.push(...allowedFrag.params);
        }
        const rows = db
          .prepare<string[], { album_id: string }>(
            `SELECT DISTINCT t.album_id
             FROM tracks t
             JOIN libraries l ON l.id = t.library_id
             WHERE t.album_id IN (${placeholders})
               AND t.deleted_at IS NULL
               AND t.cover_art_path IS NOT NULL
               AND l.is_enabled = 1${libSql}`,
          )
          .all(...params);
        for (const row of rows) {
          result.add(row.album_id);
        }
      }
      return result;
    },

    updateTrackWaveformPeaks(trackId: string, peaks: number[]): void {
      const safePeaks = peaks.filter(
        (n) => typeof n === 'number' && Number.isFinite(n),
      );
      const now = nowIso();
      stmtCache
        .prepare<[string, string, string]>(
          `UPDATE tracks
           SET waveform_peaks_json = ?,
               updated_at = ?
           WHERE id = ?`,
        )
        .run(JSON.stringify(safePeaks), now, trackId);
    },

    updateTrackMetadata(
      trackId: string,
      input: UpdateTrackMetadataInput,
    ): TrackDetailResponse {
      const tx = db.transaction((): TrackDetailResponse => {
        const trackRow = stmtCache
          .prepare<[string], TrackRow>(
            'SELECT * FROM tracks WHERE id = ? AND deleted_at IS NULL',
          )
          .get(trackId);
        if (!trackRow) {
          throw new NotFoundError('Diesen Titel gibt es nicht mehr.');
        }

        const now = nowIso();
        let nextTitle = trackRow.title;
        if (input.title !== undefined) {
          const cleanTitle = input.title.trim();
          if (!cleanTitle) {
            throw new ValidationError('Der Titel braucht einen Namen.');
          }
          nextTitle = cleanTitle;
        }

        const nextTrackNumber =
          input.trackNumber !== undefined
            ? input.trackNumber
            : trackRow.track_number;

        let nextDiscNumber = trackRow.disc_number;
        if (input.discNumber !== undefined) {
          if (!Number.isInteger(input.discNumber) || input.discNumber < 1) {
            throw new ValidationError('Die CD-Nummer muss 1 oder größer sein.');
          }
          nextDiscNumber = input.discNumber;
        }

        let nextPrimaryArtistId = trackRow.primary_artist_id;
        if (input.artistName !== undefined) {
          const cleanArtistName = input.artistName.trim();
          if (!cleanArtistName) {
            throw new ValidationError('Der Künstler braucht einen Namen.');
          }
          const artist = this.upsertArtist({ name: cleanArtistName });
          nextPrimaryArtistId = artist.id;
          stmtCache
            .prepare<[string]>(
              "DELETE FROM track_artists WHERE track_id = ? AND role = 'main'",
            )
            .run(trackId);
          stmtCache
            .prepare<[string, string]>(
              "INSERT OR IGNORE INTO track_artists (track_id, artist_id, role, position) VALUES (?, ?, 'main', 0)",
            )
            .run(trackId, artist.id);
        }

        let nextAlbumId = trackRow.album_id;
        if (input.albumTitle !== undefined) {
          const cleanAlbumTitle = input.albumTitle.trim();
          if (!cleanAlbumTitle) {
            throw new ValidationError('Das Album braucht einen Namen.');
          }
          const album = this.upsertAlbum({
            title: cleanAlbumTitle,
            albumArtistId: nextPrimaryArtistId,
            ...(input.releaseYear !== undefined
              ? { releaseYear: input.releaseYear }
              : {}),
          });
          nextAlbumId = album.id;
          // Ein neues Album zeigt sonst kein Bild, obwohl der Titel eins hat.
          if (album.coverArtPath === null && trackRow.cover_art_path) {
            stmtCache
              .prepare<[string, string, string]>(
                'UPDATE albums SET cover_art_path = ?, updated_at = ? WHERE id = ?',
              )
              .run(trackRow.cover_art_path, now, album.id);
          }
          if (input.releaseYear !== undefined) {
            const albumRow = stmtCache
              .prepare<[string], AlbumRow>('SELECT * FROM albums WHERE id = ?')
              .get(album.id);
            if (albumRow) {
              const albumLocks = new Set(
                parseStringArrayJson(
                  albumRow.metadata_locked_fields_json ?? '[]',
                ),
              );
              albumLocks.add('releaseYear');
              stmtCache
                .prepare<[number | null, string, string, string]>(
                  `UPDATE albums
                   SET release_year = ?, metadata_locked_fields_json = ?, updated_at = ?
                   WHERE id = ?`,
                )
                .run(
                  input.releaseYear,
                  JSON.stringify(Array.from(albumLocks)),
                  now,
                  album.id,
                );
            }
          }
        } else if (input.releaseYear !== undefined && nextAlbumId) {
          const existingAlbum = stmtCache
            .prepare<[string], AlbumRow>('SELECT * FROM albums WHERE id = ?')
            .get(nextAlbumId);
          if (existingAlbum) {
            const albumLocks = new Set(
              parseStringArrayJson(
                existingAlbum.metadata_locked_fields_json ?? '[]',
              ),
            );
            albumLocks.add('releaseYear');
            stmtCache
              .prepare<[number | null, string, string, string]>(
                `UPDATE albums
                 SET release_year = ?, metadata_locked_fields_json = ?, updated_at = ?
                 WHERE id = ?`,
              )
              .run(
                input.releaseYear,
                JSON.stringify(Array.from(albumLocks)),
                now,
                nextAlbumId,
              );
          }
        }

        if (input.genres !== undefined) {
          setTrackGenresInternal(trackId, input.genres, false);
        }

        let nextLockedFields: string[];
        if (input.lockedFields !== undefined) {
          nextLockedFields = Array.from(
            new Set(input.lockedFields.map((f) => f.trim()).filter(Boolean)),
          );
        } else {
          const lockedSet = new Set(
            parseStringArrayJson(trackRow.metadata_locked_fields_json ?? '[]'),
          );
          if (input.title !== undefined) lockedSet.add('title');
          if (input.albumTitle !== undefined) lockedSet.add('albumTitle');
          if (input.artistName !== undefined) lockedSet.add('artistName');
          if (input.trackNumber !== undefined) lockedSet.add('trackNumber');
          if (input.discNumber !== undefined) lockedSet.add('discNumber');
          if (input.releaseYear !== undefined) lockedSet.add('releaseYear');
          if (input.genres !== undefined) lockedSet.add('genres');
          nextLockedFields = Array.from(lockedSet);
        }

        stmtCache
          .prepare<
            [
              string | null,
              string | null,
              string,
              number | null,
              number,
              string,
              string,
              string,
            ]
          >(
            `UPDATE tracks
             SET album_id = ?,
                 primary_artist_id = ?,
                 title = ?,
                 track_number = ?,
                 disc_number = ?,
                 metadata_locked_fields_json = ?,
                 updated_at = ?
             WHERE id = ?`,
          )
          .run(
            nextAlbumId,
            nextPrimaryArtistId,
            nextTitle,
            nextTrackNumber,
            nextDiscNumber,
            JSON.stringify(nextLockedFields),
            now,
            trackId,
          );

        syncTrackFts(trackId);
        return {
          track: this.getTrackById(trackId),
          artists: this.getTrackArtists(trackId),
          genres: this.getTrackGenres(trackId),
        };
      });

      return tx();
    },

    updateAlbumMetadata(
      albumId: string,
      input: UpdateAlbumMetadataInput,
    ): AlbumDetailResponse {
      const tx = db.transaction((): AlbumDetailResponse => {
        const albumRow = stmtCache
          .prepare<[string], AlbumRow>('SELECT * FROM albums WHERE id = ?')
          .get(albumId);
        if (!albumRow) {
          throw new NotFoundError('Dieses Album gibt es nicht mehr.');
        }

        const now = nowIso();
        let nextTitle = albumRow.title;
        let nextNormalizedTitle = albumRow.normalized_title;
        if (input.title !== undefined) {
          const cleanTitle = input.title.trim();
          if (!cleanTitle) {
            throw new ValidationError('Das Album braucht einen Namen.');
          }
          nextTitle = cleanTitle;
          nextNormalizedTitle = normalizeCatalogKey(cleanTitle);
        }

        const nextSortTitle =
          input.sortTitle !== undefined ? input.sortTitle : albumRow.sort_title;
        const nextReleaseYear =
          input.releaseYear !== undefined
            ? input.releaseYear
            : albumRow.release_year;
        const nextReleaseType =
          input.releaseType !== undefined
            ? input.releaseType
            : albumRow.release_type;
        const nextIsCompilation =
          input.isCompilation !== undefined
            ? input.isCompilation
              ? 1
              : 0
            : albumRow.is_compilation;

        let nextLockedFields: string[];
        if (input.lockedFields !== undefined) {
          nextLockedFields = Array.from(
            new Set(input.lockedFields.map((f) => f.trim()).filter(Boolean)),
          );
        } else {
          const lockedSet = new Set(
            parseStringArrayJson(albumRow.metadata_locked_fields_json ?? '[]'),
          );
          if (input.title !== undefined) lockedSet.add('title');
          if (input.sortTitle !== undefined) lockedSet.add('sortTitle');
          if (input.releaseYear !== undefined) lockedSet.add('releaseYear');
          if (input.releaseType !== undefined) lockedSet.add('releaseType');
          if (input.isCompilation !== undefined) lockedSet.add('isCompilation');
          nextLockedFields = Array.from(lockedSet);
        }

        try {
          stmtCache
            .prepare<
              [
                string,
                string,
                string | null,
                number | null,
                string,
                number,
                string,
                string,
                string,
              ]
            >(
              `UPDATE albums
               SET title = ?,
                   normalized_title = ?,
                   sort_title = ?,
                   release_year = ?,
                   release_type = ?,
                   is_compilation = ?,
                   metadata_locked_fields_json = ?,
                   updated_at = ?
               WHERE id = ?`,
            )
            .run(
              nextTitle,
              nextNormalizedTitle,
              nextSortTitle,
              nextReleaseYear,
              nextReleaseType,
              nextIsCompilation,
              JSON.stringify(nextLockedFields),
              now,
              albumId,
            );
        } catch (err) {
          if (
            err instanceof Error &&
            err.message.includes('UNIQUE constraint failed')
          ) {
            throw new ValidationError(
              'Dieser Künstler hat schon ein Album mit diesem Namen.',
            );
          }
          throw new DatabaseError('Failed to update album metadata', {
            cause: err,
          });
        }

        if (nextTitle !== albumRow.title) {
          const albumTrackIds = stmtCache
            .prepare<[string], { id: string }>(
              'SELECT id FROM tracks WHERE album_id = ? AND deleted_at IS NULL',
            )
            .all(albumId);
          for (const tr of albumTrackIds) {
            syncTrackFts(tr.id);
          }
        }

        return {
          album: this.getAlbumById(albumId),
          artists: this.getAlbumArtists(albumId),
          tracks: this.listTracksForAlbum(albumId),
        };
      });

      return tx();
    },

    updateArtistMetadata(
      artistId: string,
      input: UpdateArtistMetadataInput,
    ): Artist {
      const tx = db.transaction((): Artist => {
        const artistRow = stmtCache
          .prepare<[string], ArtistRow>('SELECT * FROM artists WHERE id = ?')
          .get(artistId);
        if (!artistRow) {
          throw new NotFoundError('Diesen Künstler gibt es nicht mehr.');
        }

        const now = nowIso();
        let nextName = artistRow.name;
        let nextNormalizedName = artistRow.normalized_name;
        if (input.name !== undefined) {
          const cleanName = input.name.trim();
          if (!cleanName) {
            throw new ValidationError('Der Künstler braucht einen Namen.');
          }
          nextName = cleanName;
          nextNormalizedName = normalizeCatalogKey(cleanName);
        }

        const nextSortName =
          input.sortName !== undefined ? input.sortName : artistRow.sort_name;
        const nextBio = input.bio !== undefined ? input.bio : artistRow.bio;

        let nextLockedFields: string[];
        if (input.lockedFields !== undefined) {
          nextLockedFields = Array.from(
            new Set(input.lockedFields.map((f) => f.trim()).filter(Boolean)),
          );
        } else {
          const lockedSet = new Set(
            parseStringArrayJson(artistRow.metadata_locked_fields_json ?? '[]'),
          );
          if (input.name !== undefined) lockedSet.add('name');
          if (input.sortName !== undefined) lockedSet.add('sortName');
          if (input.bio !== undefined) lockedSet.add('bio');
          nextLockedFields = Array.from(lockedSet);
        }

        try {
          stmtCache
            .prepare<
              [
                string,
                string,
                string | null,
                string | null,
                string,
                string,
                string,
              ]
            >(
              `UPDATE artists
               SET name = ?,
                   normalized_name = ?,
                   sort_name = ?,
                   bio = ?,
                   metadata_locked_fields_json = ?,
                   updated_at = ?
               WHERE id = ?`,
            )
            .run(
              nextName,
              nextNormalizedName,
              nextSortName,
              nextBio,
              JSON.stringify(nextLockedFields),
              now,
              artistId,
            );
        } catch (err) {
          if (
            err instanceof Error &&
            err.message.includes('UNIQUE constraint failed')
          ) {
            throw new ValidationError(
              'Einen Künstler mit diesem Namen gibt es schon.',
            );
          }
          throw new DatabaseError('Failed to update artist metadata', {
            cause: err,
          });
        }

        if (nextName !== artistRow.name) {
          const affectedTrackIds = stmtCache
            .prepare<[string, string, string, string], { id: string }>(
              `SELECT DISTINCT t.id
               FROM tracks t
               LEFT JOIN track_artists ta ON ta.track_id = t.id
               LEFT JOIN albums al ON al.id = t.album_id
               LEFT JOIN album_artists aa ON aa.album_id = t.album_id
               WHERE t.deleted_at IS NULL
                 AND (
                   t.primary_artist_id = ?
                   OR ta.artist_id = ?
                   OR al.album_artist_id = ?
                   OR aa.artist_id = ?
                 )`,
            )
            .all(artistId, artistId, artistId, artistId);
          for (const tr of affectedTrackIds) {
            syncTrackFts(tr.id);
          }
        }

        return this.getArtistById(artistId);
      });

      return tx();
    },

    setAlbumCustomCover(albumId: string, coverArtPath: string): Album {
      const tx = db.transaction((): Album => {
        const albumRow = stmtCache
          .prepare<[string], AlbumRow>('SELECT * FROM albums WHERE id = ?')
          .get(albumId);
        if (!albumRow) {
          throw new NotFoundError('Dieses Album gibt es nicht mehr.');
        }
        const now = nowIso();
        const lockedSet = new Set(
          parseStringArrayJson(albumRow.metadata_locked_fields_json ?? '[]'),
        );
        lockedSet.add('coverArtPath');
        stmtCache
          .prepare<[string, string, string, string]>(
            `UPDATE albums
             SET cover_art_path = ?,
                 metadata_locked_fields_json = ?,
                 updated_at = ?
             WHERE id = ?`,
          )
          .run(
            coverArtPath,
            JSON.stringify(Array.from(lockedSet)),
            now,
            albumId,
          );

        stmtCache
          .prepare<[string, string, string]>(
            `UPDATE tracks
             SET cover_art_path = ?,
                 updated_at = ?
             WHERE album_id = ? AND deleted_at IS NULL`,
          )
          .run(coverArtPath, now, albumId);

        return this.getAlbumById(albumId);
      });
      return tx();
    },

    setArtistCustomImage(
      artistId: string,
      imagePath: string,
      attribution?: string | null,
    ): Artist {
      const tx = db.transaction((): Artist => {
        const artistRow = stmtCache
          .prepare<[string], ArtistRow>('SELECT * FROM artists WHERE id = ?')
          .get(artistId);
        if (!artistRow) {
          throw new NotFoundError('Diesen Künstler gibt es nicht mehr.');
        }
        const now = nowIso();
        const lockedSet = new Set(
          parseStringArrayJson(artistRow.metadata_locked_fields_json ?? '[]'),
        );
        lockedSet.add('imagePath');
        stmtCache
          .prepare<[string, string | null, string, string, string]>(
            `UPDATE artists
             SET image_path = ?,
                 image_attribution = ?,
                 metadata_locked_fields_json = ?,
                 updated_at = ?
             WHERE id = ?`,
          )
          .run(
            imagePath,
            attribution ?? null,
            JSON.stringify(Array.from(lockedSet)),
            now,
            artistId,
          );
        return this.getArtistById(artistId);
      });
      return tx();
    },

    getLibraryQualityInspection(limit = 40): LibraryInspectorResponse {
      const safeLimit = Math.max(1, Math.min(100, limit));

      const missingCoverTotal =
        stmtCache
          .prepare<[], { total: number }>(
            `SELECT COUNT(DISTINCT al.id) AS total
             FROM albums al
             JOIN tracks t ON t.album_id = al.id AND t.deleted_at IS NULL
             WHERE al.cover_art_path IS NULL`,
          )
          .get()?.total ?? 0;

      const missingCoverAlbums = stmtCache
        .prepare<
          [number],
          {
            id: string;
            title: string;
            release_year: number | null;
            track_count: number;
          }
        >(
          `SELECT al.id, al.title, al.release_year, COUNT(t.id) AS track_count
           FROM albums al
           JOIN tracks t ON t.album_id = al.id AND t.deleted_at IS NULL
           WHERE al.cover_art_path IS NULL
           GROUP BY al.id
           ORDER BY track_count DESC, al.title COLLATE NOCASE ASC
           LIMIT ?`,
        )
        .all(safeLimit)
        .map((row) => ({
          id: row.id,
          title: row.title,
          releaseYear: row.release_year,
          trackCount: row.track_count,
        }));

      const fakeLosslessTotal =
        stmtCache
          .prepare<[], { total: number }>(
            `SELECT COUNT(*) AS total
             FROM track_audio_features f
             JOIN tracks t ON t.id = f.track_id AND t.deleted_at IS NULL
             WHERE f.is_upsampled_suspect = 1`,
          )
          .get()?.total ?? 0;

      const fakeLosslessTracks = stmtCache
        .prepare<
          [number],
          {
            id: string;
            title: string;
            album_id: string | null;
            codec: string;
            sample_rate_hz: number | null;
            cutoff_hz: number | null;
          }
        >(
          `SELECT t.id, t.title, t.album_id, t.codec, t.sample_rate_hz,
                  f.spectral_cutoff_hz AS cutoff_hz
           FROM track_audio_features f
           JOIN tracks t ON t.id = f.track_id AND t.deleted_at IS NULL
           WHERE f.is_upsampled_suspect = 1
           ORDER BY t.title COLLATE NOCASE ASC
           LIMIT ?`,
        )
        .all(safeLimit)
        .map((row) => ({
          id: row.id,
          title: row.title,
          albumId: row.album_id,
          codec: row.codec,
          sampleRateHz: row.sample_rate_hz,
          cutoffHz: row.cutoff_hz,
        }));

      const unmatchedTotal =
        stmtCache
          .prepare<[], { total: number }>(
            `SELECT COUNT(*) AS total
             FROM tracks
             WHERE deleted_at IS NULL AND mbid IS NULL`,
          )
          .get()?.total ?? 0;

      const unmatchedTracks = stmtCache
        .prepare<
          [number],
          {
            id: string;
            title: string;
            album_id: string | null;
            file_path: string;
          }
        >(
          `SELECT id, title, album_id, file_path
           FROM tracks
           WHERE deleted_at IS NULL AND mbid IS NULL
           ORDER BY updated_at DESC
           LIMIT ?`,
        )
        .all(safeLimit)
        .map((row) => ({
          id: row.id,
          title: row.title,
          albumId: row.album_id,
          filePath: row.file_path,
        }));

      const dupRows = stmtCache
        .prepare<
          [number],
          {
            dup_key: string;
            sample_title: string;
            cnt: number;
            total_groups: number;
            id: string;
            title: string;
            codec: string;
            bitrate_kbps: number | null;
            file_size_bytes: number;
            file_path: string;
          }
        >(
          `WITH keyed AS (
             SELECT
               LOWER(TRIM(title)) || '|' || COALESCE(primary_artist_id, '') || '|' || CAST(duration_ms / 2000 AS TEXT) AS dup_key,
               id, title, codec, bitrate_kbps, file_size_bytes, file_path
             FROM tracks
             WHERE deleted_at IS NULL
           ),
           grouped AS (
             SELECT
               dup_key,
               MIN(title) AS sample_title,
               COUNT(*) AS cnt,
               COUNT(*) OVER () AS total_groups
             FROM keyed
             GROUP BY dup_key
             HAVING COUNT(*) > 1
             ORDER BY cnt DESC, sample_title COLLATE NOCASE ASC
             LIMIT ?
           ),
           ranked_tracks AS (
             SELECT
               g.dup_key,
               g.sample_title,
               g.cnt,
               g.total_groups,
               k.id,
               k.title,
               k.codec,
               k.bitrate_kbps,
               k.file_size_bytes,
               k.file_path,
               ROW_NUMBER() OVER (PARTITION BY g.dup_key ORDER BY k.file_size_bytes DESC) AS rn
             FROM grouped g
             JOIN keyed k ON k.dup_key = g.dup_key
           )
           SELECT dup_key, sample_title, cnt, total_groups, id, title, codec, bitrate_kbps, file_size_bytes, file_path
           FROM ranked_tracks
           WHERE rn <= 10
           ORDER BY cnt DESC, sample_title COLLATE NOCASE ASC, rn ASC`,
        )
        .all(safeLimit);

      const dupTotal = dupRows[0]?.total_groups ?? 0;
      const groupMap = new Map<
        string,
        {
          key: string;
          title: string;
          count: number;
          tracks: Array<{
            id: string;
            title: string;
            codec: string;
            bitrateKbps: number | null;
            fileSizeBytes: number;
            filePath: string;
          }>;
        }
      >();
      for (const row of dupRows) {
        let grp = groupMap.get(row.dup_key);
        if (!grp) {
          grp = {
            key: row.dup_key,
            title: row.sample_title,
            count: row.cnt,
            tracks: [],
          };
          groupMap.set(row.dup_key, grp);
        }
        grp.tracks.push({
          id: row.id,
          title: row.title,
          codec: row.codec,
          bitrateKbps: row.bitrate_kbps,
          fileSizeBytes: row.file_size_bytes,
          filePath: row.file_path,
        });
      }
      const duplicateGroups = Array.from(groupMap.values());

      return {
        summary: {
          missingCoverAlbums: missingCoverTotal,
          fakeLosslessTracks: fakeLosslessTotal,
          unmatchedTracks: unmatchedTotal,
          duplicateGroups: dupTotal,
        },
        missingCoverAlbums,
        fakeLosslessTracks,
        unmatchedTracks,
        duplicateGroups,
      };
    },

    getArtistCoverArtMap(
      artistIds: readonly string[],
    ): Record<string, string | null> {
      const result: Record<string, string | null> = {};
      if (artistIds.length === 0) {
        return result;
      }
      const uniqueIds = Array.from(new Set(artistIds));
      for (const id of uniqueIds) {
        result[id] = null;
      }

      const chunkSize = 200;
      const missingIds: string[] = [];
      for (let i = 0; i < uniqueIds.length; i += chunkSize) {
        const chunk = uniqueIds.slice(i, i + chunkSize);
        const placeholders = chunk.map(() => '?').join(', ');
        const rows = db
          .prepare<string[], { id: string; image_path: string | null }>(
            `SELECT id, image_path FROM artists WHERE id IN (${placeholders})`,
          )
          .all(...chunk);
        for (const row of rows) {
          if (row.image_path) {
            result[row.id] = row.image_path;
          } else {
            missingIds.push(row.id);
          }
        }
      }

      for (let i = 0; i < missingIds.length; i += chunkSize) {
        const chunk = missingIds.slice(i, i + chunkSize);
        const placeholders = chunk.map(() => '?').join(', ');
        const rows = db
          .prepare<string[], { artist_id: string; cover_art_path: string }>(
            `SELECT
               rel.artist_id AS artist_id,
               al.cover_art_path AS cover_art_path
             FROM (
               SELECT al2.album_artist_id AS artist_id, al2.id AS album_id
               FROM albums al2
               WHERE al2.album_artist_id IN (${placeholders})
               UNION
               SELECT aa.artist_id AS artist_id, aa.album_id AS album_id
               FROM album_artists aa
               WHERE aa.artist_id IN (${placeholders})
               UNION
               SELECT t.primary_artist_id AS artist_id, t.album_id AS album_id
               FROM tracks t
               JOIN libraries l ON l.id = t.library_id
               WHERE t.primary_artist_id IN (${placeholders})
                 AND t.deleted_at IS NULL
                 AND l.is_enabled = 1
                 AND t.album_id IS NOT NULL
               UNION
               SELECT ta.artist_id AS artist_id, t.album_id AS album_id
               FROM track_artists ta
               JOIN tracks t ON t.id = ta.track_id
               JOIN libraries l ON l.id = t.library_id
               WHERE ta.artist_id IN (${placeholders})
                 AND t.deleted_at IS NULL
                 AND l.is_enabled = 1
                 AND t.album_id IS NOT NULL
             ) rel
             JOIN albums al ON al.id = rel.album_id
             WHERE al.cover_art_path IS NOT NULL
               AND EXISTS (
                 SELECT 1 FROM tracks tx
                 JOIN libraries lx ON lx.id = tx.library_id
                 WHERE tx.album_id = al.id
                   AND tx.deleted_at IS NULL
                   AND lx.is_enabled = 1
               )
             ORDER BY COALESCE(al.release_year, 0) DESC, al.created_at DESC`,
          )
          .all(...chunk, ...chunk, ...chunk, ...chunk);

        for (const row of rows) {
          if (result[row.artist_id] === null) {
            result[row.artist_id] = row.cover_art_path;
          }
        }
      }

      return result;
    },

    getArtistCountsMap(
      artistIds: readonly string[],
    ): Record<string, { albumCount: number; trackCount: number }> {
      const result: Record<string, { albumCount: number; trackCount: number }> =
        {};
      if (artistIds.length === 0) {
        return result;
      }
      const uniqueIds = Array.from(new Set(artistIds));
      for (const id of uniqueIds) {
        result[id] = { albumCount: 0, trackCount: 0 };
      }

      const albumSummary = this.getArtistAlbumSummaryBatch(uniqueIds);
      for (const [artistId, info] of albumSummary) {
        const entry = result[artistId];
        if (entry) {
          entry.albumCount = info.albumCount;
        }
      }

      const chunkSize = 200;
      for (let i = 0; i < uniqueIds.length; i += chunkSize) {
        const chunk = uniqueIds.slice(i, i + chunkSize);
        const placeholders = chunk.map(() => '?').join(', ');
        const rows = db
          .prepare<string[], { artist_id: string; track_count: number }>(
            `SELECT artist_id, COUNT(DISTINCT track_id) AS track_count
             FROM (
               SELECT t.primary_artist_id AS artist_id, t.id AS track_id
               FROM tracks t
               JOIN libraries l ON l.id = t.library_id
               WHERE t.primary_artist_id IN (${placeholders})
                 AND t.deleted_at IS NULL
                 AND l.is_enabled = 1
               UNION
               SELECT ta.artist_id AS artist_id, t.id AS track_id
               FROM track_artists ta
               JOIN tracks t ON t.id = ta.track_id
               JOIN libraries l ON l.id = t.library_id
               WHERE ta.artist_id IN (${placeholders})
                 AND t.deleted_at IS NULL
                 AND l.is_enabled = 1
             )
             GROUP BY artist_id`,
          )
          .all(...chunk, ...chunk);

        for (const row of rows) {
          const entry = result[row.artist_id];
          if (entry) {
            entry.trackCount = row.track_count;
          }
        }
      }

      return result;
    },

    getAlbumDurationMap(
      albumIds: readonly string[],
      libraryId?: string,
    ): Record<string, { trackCount: number; durationMs: number }> {
      const result: Record<string, { trackCount: number; durationMs: number }> =
        {};
      if (albumIds.length === 0) {
        return result;
      }
      const uniqueIds = Array.from(new Set(albumIds));
      for (const id of uniqueIds) {
        result[id] = { trackCount: 0, durationMs: 0 };
      }

      const chunkSize = 400;
      const libFilter = libraryId ? ' AND t.library_id = ?' : '';
      for (let i = 0; i < uniqueIds.length; i += chunkSize) {
        const chunk = uniqueIds.slice(i, i + chunkSize);
        const placeholders = chunk.map(() => '?').join(', ');
        const params: string[] = [...chunk];
        if (libraryId) {
          params.push(libraryId);
        }
        const rows = db
          .prepare<
            string[],
            { album_id: string; track_count: number; total_duration_ms: number }
          >(
            `SELECT
               t.album_id,
               COUNT(*) AS track_count,
               COALESCE(SUM(t.duration_ms), 0) AS total_duration_ms
             FROM tracks t
             JOIN libraries l ON l.id = t.library_id
             WHERE t.album_id IN (${placeholders})
               AND t.deleted_at IS NULL
               AND l.is_enabled = 1${libFilter}
             GROUP BY t.album_id`,
          )
          .all(...params);

        for (const row of rows) {
          result[row.album_id] = {
            trackCount: row.track_count,
            durationMs: row.total_duration_ms,
          };
        }
      }
      return result;
    },

    listCodecSummaries(
      libraryId?: string,
      allowedLibraryIds?: readonly string[] | null,
    ): CodecSummary[] {
      const params: string[] = [];
      let libFilter = '';
      const allowedFrag = buildAllowedLibrariesFragment(
        't.library_id',
        allowedLibraryIds,
      );
      if (allowedFrag.sql) {
        libFilter += allowedFrag.sql;
        params.push(...allowedFrag.params);
      }
      if (libraryId) {
        libFilter += ' AND t.library_id = ?';
        params.push(libraryId);
      }
      const rows = db
        .prepare<
          string[],
          { codec: AudioCodec; track_count: number; album_count: number }
        >(
          `SELECT
             t.codec,
             COUNT(*) AS track_count,
             COUNT(DISTINCT t.album_id) AS album_count
           FROM tracks t
           JOIN libraries l ON l.id = t.library_id
           WHERE t.deleted_at IS NULL
             AND l.is_enabled = 1${libFilter}
           GROUP BY t.codec`,
        )
        .all(...params);

      return rows
        .map((row) => ({
          codec: row.codec,
          label: CODEC_LABELS[row.codec] ?? row.codec.toUpperCase(),
          trackCount: row.track_count,
          albumCount: row.album_count,
        }))
        .sort(
          (a, b) =>
            (CODEC_PRIORITY[a.codec] ?? 99) - (CODEC_PRIORITY[b.codec] ?? 99),
        );
    },

    countActiveTracks(options?: TrackListFilterOptions): number {
      const whereClauses: string[] = [
        't.deleted_at IS NULL',
        'l.is_enabled = 1',
      ];
      const params: Array<string | number> = [];
      const allowedFrag = buildAllowedLibrariesFragment(
        't.library_id',
        options?.allowedLibraryIds,
      );
      if (allowedFrag.sql) {
        whereClauses.push(allowedFrag.sql.slice(' AND '.length));
        params.push(...allowedFrag.params);
      }
      if (options?.libraryId) {
        whereClauses.push('t.library_id = ?');
        params.push(options.libraryId);
      }
      if (options?.albumId) {
        whereClauses.push('t.album_id = ?');
        params.push(options.albumId);
      }
      if (options?.artistId) {
        whereClauses.push(`t.id IN (${ARTIST_TRACK_IDS_SQL})`);
        params.push(options.artistId, options.artistId);
      }
      if (options?.genreId) {
        whereClauses.push(
          'EXISTS (SELECT 1 FROM track_genres tg JOIN genres g ON g.id = tg.genre_id WHERE tg.track_id = t.id AND (g.id = ? OR LOWER(g.name) = LOWER(?)))',
        );
        params.push(options.genreId, options.genreId);
      }
      if (options?.codec !== undefined) {
        whereClauses.push('t.codec = ?');
        params.push(options.codec);
      }
      const scopeFrag = buildTrackScopeFilterFragment('t', options);
      if (scopeFrag.sql) {
        whereClauses.push(scopeFrag.sql.slice(' AND '.length));
        params.push(...scopeFrag.params);
      }
      const rawQ = options?.q?.trim();
      if (rawQ) {
        const ftsQuery = buildFtsPrefixQuery(rawQ);
        if (!ftsQuery) return 0;
        whereClauses.push(
          't.id IN (SELECT track_id FROM tracks_fts WHERE tracks_fts MATCH ?)',
        );
        params.push(ftsQuery);
      }
      const row = db
        .prepare<Array<string | number>, { cnt: number }>(
          `SELECT COUNT(*) AS cnt FROM tracks t JOIN libraries l ON l.id = t.library_id WHERE ${whereClauses.join(' AND ')}`,
        )
        .get(...params);
      return row?.cnt ?? 0;
    },

    countAlbums(options?: AlbumListFilterOptions): number {
      const params: Array<string | number> = [];
      const allowedFrag = buildAllowedLibrariesFragment(
        't.library_id',
        options?.allowedLibraryIds,
      );
      let libFilter = '';
      if (allowedFrag.sql) {
        libFilter += allowedFrag.sql;
        params.push(...allowedFrag.params);
      }
      if (options?.libraryId) {
        libFilter += ' AND t.library_id = ?';
        params.push(options.libraryId);
      }
      const scopeFrag = buildTrackScopeFilterFragment('t', options);
      if (scopeFrag.sql) {
        libFilter += scopeFrag.sql;
        params.push(...scopeFrag.params);
      }
      const whereClauses: string[] = [
        `EXISTS (SELECT 1 FROM tracks t JOIN libraries l ON l.id = t.library_id WHERE t.album_id = al.id AND t.deleted_at IS NULL AND l.is_enabled = 1${libFilter})`,
      ];
      if (options?.artistId) {
        const teAllowed = buildAllowedLibrariesFragment(
          'te.library_id',
          options.allowedLibraryIds,
        );
        whereClauses.push(
          `(al.album_artist_id = ? OR EXISTS (SELECT 1 FROM album_artists aa WHERE aa.album_id = al.id AND aa.artist_id = ?) OR al.id IN (SELECT te.album_id FROM tracks te JOIN libraries le ON le.id = te.library_id WHERE te.deleted_at IS NULL AND le.is_enabled = 1${teAllowed.sql} AND te.id IN (${ARTIST_TRACK_IDS_SQL})))`,
        );
        params.push(
          options.artistId,
          options.artistId,
          ...teAllowed.params,
          options.artistId,
          options.artistId,
        );
      }
      if (options?.genreId) {
        const tgtAllowed = buildAllowedLibrariesFragment(
          'tgt.library_id',
          options.allowedLibraryIds,
        );
        whereClauses.push(
          `EXISTS (SELECT 1 FROM tracks tgt JOIN libraries tgl ON tgl.id = tgt.library_id JOIN track_genres tg ON tg.track_id = tgt.id JOIN genres g ON g.id = tg.genre_id WHERE tgt.album_id = al.id AND tgt.deleted_at IS NULL AND tgl.is_enabled = 1${tgtAllowed.sql} AND (g.id = ? OR LOWER(g.name) = LOWER(?)))`,
        );
        params.push(...tgtAllowed.params, options.genreId, options.genreId);
      }
      if (options?.year !== undefined) {
        whereClauses.push('al.release_year = ?');
        params.push(options.year);
      }
      if (options?.releaseType !== undefined) {
        whereClauses.push('al.release_type = ?');
        params.push(options.releaseType);
      }
      if (options?.codec !== undefined) {
        const tcAllowed = buildAllowedLibrariesFragment(
          'tc.library_id',
          options.allowedLibraryIds,
        );
        whereClauses.push(
          `EXISTS (SELECT 1 FROM tracks tc JOIN libraries lc ON lc.id = tc.library_id WHERE tc.album_id = al.id AND tc.deleted_at IS NULL AND lc.is_enabled = 1${tcAllowed.sql} AND tc.codec = ?)`,
        );
        params.push(...tcAllowed.params, options.codec);
      }
      if (options?.isCompilation !== undefined) {
        whereClauses.push('al.is_compilation = ?');
        params.push(options.isCompilation ? 1 : 0);
      }
      const rawQ = options?.q?.trim();
      if (rawQ) {
        const norm = normalizeCatalogKey(rawQ);
        const normPat = `%${escapeSqlLike(norm || rawQ.toLowerCase())}%`;
        const rawPat = `%${escapeSqlLike(rawQ)}%`;
        whereClauses.push(
          `(al.normalized_title LIKE ? ESCAPE '\\' OR LOWER(al.title) LIKE LOWER(?) ESCAPE '\\' OR EXISTS (SELECT 1 FROM artists ar WHERE ar.id = al.album_artist_id AND LOWER(ar.name) LIKE LOWER(?) ESCAPE '\\'))`,
        );
        params.push(normPat, rawPat, rawPat);
      }
      const row = db
        .prepare<Array<string | number>, { cnt: number }>(
          `SELECT COUNT(*) AS cnt FROM albums al WHERE ${whereClauses.join(' AND ')}`,
        )
        .get(...params);
      return row?.cnt ?? 0;
    },
  };

  const playlists = {
    createPlaylist(input: CreatePlaylistInput): Playlist {
      const id = input.id ?? generateId();
      const now = nowIso();
      db.prepare(
        `INSERT INTO playlists (id, owner_user_id, name, description, is_public, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        input.ownerUserId,
        input.name.trim(),
        input.description ?? null,
        input.isPublic ? 1 : 0,
        now,
        now,
      );
      return this.getPlaylistById(id);
    },

    getPlaylistById(id: string): Playlist {
      const row = db
        .prepare<[string], PlaylistRow>('SELECT * FROM playlists WHERE id = ?')
        .get(id);
      if (!row) {
        throw new NotFoundError('Diese Playlist gibt es nicht mehr.');
      }
      return mapPlaylistRow(row);
    },

    listAccessibleForUser(userId: string): Playlist[] {
      const rows = db
        .prepare<[string], PlaylistRow>(
          `SELECT * FROM playlists
           WHERE owner_user_id = ? OR is_public = 1
           ORDER BY created_at DESC`,
        )
        .all(userId);
      return rows.map(mapPlaylistRow);
    },

    updatePlaylist(
      playlistId: string,
      input: {
        name?: string | undefined;
        description?: string | null | undefined;
        isPublic?: boolean | undefined;
      },
    ): Playlist {
      const current = this.getPlaylistById(playlistId);
      const nextName =
        input.name !== undefined ? input.name.trim() : current.name;
      const nextDesc =
        input.description !== undefined
          ? input.description
          : current.description;
      const nextPublic =
        input.isPublic !== undefined ? input.isPublic : current.isPublic;
      const now = nowIso();

      db.prepare(
        `UPDATE playlists
         SET name = ?,
             description = ?,
             is_public = ?,
             updated_at = ?
         WHERE id = ?`,
      ).run(nextName, nextDesc, nextPublic ? 1 : 0, now, playlistId);

      return this.getPlaylistById(playlistId);
    },

    deletePlaylist(playlistId: string): void {
      const res = db
        .prepare('DELETE FROM playlists WHERE id = ?')
        .run(playlistId);
      if (res.changes === 0) {
        throw new NotFoundError('Diese Playlist gibt es nicht mehr.');
      }
    },

    addTrack(playlistId: string, trackId: string): PlaylistTrackEntry {
      const id = generateId();
      const now = nowIso();
      const maxRow = db
        .prepare<[string], { maxPos: number | null }>(
          'SELECT MAX(position) AS maxPos FROM playlist_tracks WHERE playlist_id = ?',
        )
        .get(playlistId);
      const nextPosition = (maxRow?.maxPos ?? -1) + 1;

      db.prepare(
        `INSERT INTO playlist_tracks (id, playlist_id, track_id, position, added_at)
         VALUES (?, ?, ?, ?, ?)`,
      ).run(id, playlistId, trackId, nextPosition, now);

      db.prepare('UPDATE playlists SET updated_at = ? WHERE id = ?').run(
        now,
        playlistId,
      );

      const created = db
        .prepare<[string], PlaylistTrackRow>(
          'SELECT * FROM playlist_tracks WHERE id = ?',
        )
        .get(id);
      if (!created) {
        throw new DatabaseError('Created playlist track entry missing');
      }
      return mapPlaylistTrackRow(created);
    },

    removeEntry(playlistId: string, entryId: string): void {
      const tx = db.transaction(() => {
        const res = db
          .prepare(
            'DELETE FROM playlist_tracks WHERE id = ? AND playlist_id = ?',
          )
          .run(entryId, playlistId);
        if (res.changes === 0) {
          throw new NotFoundError(
            'Dieser Titel steht nicht mehr in der Playlist.',
          );
        }

        const remaining = db
          .prepare<[string], { id: string }>(
            'SELECT id FROM playlist_tracks WHERE playlist_id = ? ORDER BY position ASC',
          )
          .all(playlistId);

        const updateStmt = db.prepare(
          'UPDATE playlist_tracks SET position = ? WHERE id = ?',
        );
        remaining.forEach((row, idx) => {
          updateStmt.run(idx, row.id);
        });

        db.prepare('UPDATE playlists SET updated_at = ? WHERE id = ?').run(
          nowIso(),
          playlistId,
        );
      });
      tx();
    },

    reorderEntries(playlistId: string, orderedEntryIds: string[]): void {
      const tx = db.transaction(() => {
        const existing = db
          .prepare<[string], { id: string }>(
            'SELECT id FROM playlist_tracks WHERE playlist_id = ? ORDER BY position ASC',
          )
          .all(playlistId);

        if (existing.length !== orderedEntryIds.length) {
          throw new ValidationError(
            'Die Playlist hat sich inzwischen geändert. Lade sie neu und sortiere noch einmal.',
          );
        }

        const existingSet = new Set(existing.map((e) => e.id));
        for (const entryId of orderedEntryIds) {
          if (!existingSet.has(entryId)) {
            throw new ValidationError(
              'Die Playlist hat sich inzwischen geändert. Lade sie neu und sortiere noch einmal.',
            );
          }
        }

        const updateStmt = db.prepare(
          'UPDATE playlist_tracks SET position = ? WHERE id = ? AND playlist_id = ?',
        );
        orderedEntryIds.forEach((entryId, index) => {
          updateStmt.run(index, entryId, playlistId);
        });
        db.prepare('UPDATE playlists SET updated_at = ? WHERE id = ?').run(
          nowIso(),
          playlistId,
        );
      });
      tx();
    },

    listEntries(playlistId: string): PlaylistTrackEntry[] {
      const rows = stmtCache
        .prepare<[string], PlaylistTrackRow>(
          'SELECT * FROM playlist_tracks WHERE playlist_id = ? ORDER BY position ASC',
        )
        .all(playlistId);
      return rows.map(mapPlaylistTrackRow);
    },

    addTracksBatch(
      playlistId: string,
      trackIds: string[],
    ): PlaylistTrackEntry[] {
      this.getPlaylistById(playlistId);
      if (trackIds.length === 0) {
        return [];
      }

      const tx = db.transaction((): PlaylistTrackEntry[] => {
        const now = nowIso();
        const maxRow = stmtCache
          .prepare<[string], { maxPos: number | null }>(
            'SELECT MAX(position) AS maxPos FROM playlist_tracks WHERE playlist_id = ?',
          )
          .get(playlistId);
        let nextPosition = (maxRow?.maxPos ?? -1) + 1;

        const insertStmt = stmtCache.prepare<
          [string, string, string, number, string]
        >(
          `INSERT INTO playlist_tracks (id, playlist_id, track_id, position, added_at)
           VALUES (?, ?, ?, ?, ?)`,
        );

        const created: PlaylistTrackEntry[] = [];
        try {
          for (const trackId of trackIds) {
            const id = generateId();
            const pos = nextPosition;
            nextPosition += 1;
            insertStmt.run(id, playlistId, trackId, pos, now);
            created.push({
              id,
              playlistId,
              trackId,
              position: pos,
              addedAt: now,
            });
          }
        } catch (err) {
          throw new DatabaseError('Failed to add tracks batch to playlist', {
            cause: err,
          });
        }

        stmtCache
          .prepare<[string, string]>(
            'UPDATE playlists SET updated_at = ? WHERE id = ?',
          )
          .run(now, playlistId);

        return created;
      });

      return tx();
    },

    removeEntriesBatch(playlistId: string, entryIds: string[]): number {
      if (entryIds.length === 0) {
        return 0;
      }
      const uniqueIds = Array.from(new Set(entryIds));
      const tx = db.transaction((): number => {
        let removedCount = 0;
        const chunkSize = 400;
        for (let i = 0; i < uniqueIds.length; i += chunkSize) {
          const chunk = uniqueIds.slice(i, i + chunkSize);
          const placeholders = chunk.map(() => '?').join(', ');
          const res = db
            .prepare<string[]>(
              `DELETE FROM playlist_tracks
               WHERE playlist_id = ? AND id IN (${placeholders})`,
            )
            .run(playlistId, ...chunk);
          removedCount += res.changes;
        }

        if (removedCount > 0) {
          const remaining = stmtCache
            .prepare<[string], { id: string }>(
              'SELECT id FROM playlist_tracks WHERE playlist_id = ? ORDER BY position ASC',
            )
            .all(playlistId);
          const updateStmt = stmtCache.prepare<[number, string]>(
            'UPDATE playlist_tracks SET position = ? WHERE id = ?',
          );
          remaining.forEach((row, idx) => {
            updateStmt.run(idx, row.id);
          });
          stmtCache
            .prepare<[string, string]>(
              'UPDATE playlists SET updated_at = ? WHERE id = ?',
            )
            .run(nowIso(), playlistId);
        }

        return removedCount;
      });

      return tx();
    },

    resolveTrackByM3uLine(line: string): Track | null {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) {
        return null;
      }

      const normalized = trimmed
        .replace(/^file:\/\//i, '')
        .replace(/\\/g, '/')
        .replace(/^\.\//, '');
      const withoutLeadingSlash = normalized.replace(/^\/+/, '');

      const byExactPathStmt = stmtCache.prepare<[string], TrackRow>(
        `SELECT t.*
         FROM tracks t
         JOIN libraries l ON l.id = t.library_id
         WHERE t.deleted_at IS NULL
           AND l.is_enabled = 1
           AND t.file_path = ?
         LIMIT 1`,
      );
      const exactRow =
        byExactPathStmt.get(normalized) ??
        (withoutLeadingSlash !== normalized
          ? byExactPathStmt.get(withoutLeadingSlash)
          : undefined);
      if (exactRow) {
        return mapTrackRow(exactRow);
      }

      const byInsensitivePathStmt = stmtCache.prepare<[string], TrackRow>(
        `SELECT t.*
         FROM tracks t
         JOIN libraries l ON l.id = t.library_id
         WHERE t.deleted_at IS NULL
           AND l.is_enabled = 1
           AND LOWER(t.file_path) = LOWER(?)
         LIMIT 1`,
      );
      const ciPathRow = byInsensitivePathStmt.get(withoutLeadingSlash);
      if (ciPathRow) {
        return mapTrackRow(ciPathRow);
      }

      const segments = withoutLeadingSlash.split('/').filter(Boolean);
      if (segments.length >= 2) {
        for (const tailLen of [3, 2]) {
          if (segments.length >= tailLen) {
            const suffix = segments.slice(-tailLen).join('/');
            const suffixRow = stmtCache
              .prepare<[string, string], TrackRow>(
                `SELECT t.*
                 FROM tracks t
                 JOIN libraries l ON l.id = t.library_id
                 WHERE t.deleted_at IS NULL
                   AND l.is_enabled = 1
                   AND (
                     LOWER(t.file_path) = LOWER(?)
                     OR LOWER(t.file_path) LIKE LOWER(?) ESCAPE '\\'
                   )
                 LIMIT 1`,
              )
              .get(suffix, `%/${escapeSqlLike(suffix)}`);
            if (suffixRow) {
              return mapTrackRow(suffixRow);
            }
          }
        }
      }

      const basename = segments[segments.length - 1] ?? withoutLeadingSlash;
      if (basename) {
        const basenameRow = stmtCache
          .prepare<[string, string], TrackRow>(
            `SELECT t.*
             FROM tracks t
             JOIN libraries l ON l.id = t.library_id
             WHERE t.deleted_at IS NULL
               AND l.is_enabled = 1
               AND (
                 LOWER(t.file_path) = LOWER(?)
                 OR LOWER(t.file_path) LIKE LOWER(?) ESCAPE '\\'
               )
             LIMIT 1`,
          )
          .get(basename, `%/${escapeSqlLike(basename)}`);
        if (basenameRow) {
          return mapTrackRow(basenameRow);
        }
      }

      const stem = basename.replace(/\.[a-zA-Z0-9]{2,5}$/, '').trim();
      const candidatePairSources = [stem];
      const numericPrefixMatch = /^\d{1,3}\s*[-._]\s*(.+)$/.exec(stem);
      if (numericPrefixMatch?.[1]) {
        candidatePairSources.push(numericPrefixMatch[1].trim());
      }

      const byArtistTitleStmt = stmtCache.prepare<
        [string, string, string],
        TrackRow
      >(
        `SELECT t.*
         FROM tracks t
         JOIN libraries l ON l.id = t.library_id
         LEFT JOIN artists ar ON ar.id = t.primary_artist_id
         WHERE t.deleted_at IS NULL
           AND l.is_enabled = 1
           AND LOWER(t.title) = LOWER(?)
           AND (
             LOWER(COALESCE(ar.name, '')) = LOWER(?)
             OR EXISTS (
               SELECT 1 FROM track_artists ta
               JOIN artists ar2 ON ar2.id = ta.artist_id
               WHERE ta.track_id = t.id
                 AND LOWER(ar2.name) = LOWER(?)
             )
           )
         LIMIT 1`,
      );

      for (const source of candidatePairSources) {
        const sepIdx = source.indexOf(' - ');
        if (sepIdx > 0) {
          const artistPart = source.slice(0, sepIdx).trim();
          const titlePart = source.slice(sepIdx + 3).trim();
          if (artistPart && titlePart) {
            const matched = byArtistTitleStmt.get(
              titlePart,
              artistPart,
              artistPart,
            );
            if (matched) {
              return mapTrackRow(matched);
            }
          }
        }
      }

      return null;
    },
  };

  const favorites = {
    star(input: StarEntityInput): Favorite {
      const id = generateId();
      const now = nowIso();
      const trackId = input.entityType === 'track' ? input.targetId : null;
      const albumId = input.entityType === 'album' ? input.targetId : null;
      const artistId = input.entityType === 'artist' ? input.targetId : null;

      try {
        db.prepare(
          `INSERT OR IGNORE INTO favorites (id, user_id, entity_type, track_id, album_id, artist_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          id,
          input.userId,
          input.entityType,
          trackId,
          albumId,
          artistId,
          now,
        );
      } catch (err) {
        throw new DatabaseError('Failed to star entity', { cause: err });
      }

      const row = db
        .prepare<
          [string, FavoriteEntityType, string, string, string],
          FavoriteRow
        >(
          `SELECT * FROM favorites
           WHERE user_id = ?
             AND entity_type = ?
             AND (track_id = ? OR album_id = ? OR artist_id = ?)`,
        )
        .get(
          input.userId,
          input.entityType,
          input.targetId,
          input.targetId,
          input.targetId,
        );

      if (!row) {
        throw new DatabaseError('Starred favorite row not found');
      }
      return mapFavoriteRow(row);
    },

    unstar(
      userId: string,
      entityType: FavoriteEntityType,
      targetId: string,
    ): void {
      if (entityType === 'track') {
        db.prepare(
          'DELETE FROM favorites WHERE user_id = ? AND entity_type = ? AND track_id = ?',
        ).run(userId, entityType, targetId);
      } else if (entityType === 'album') {
        db.prepare(
          'DELETE FROM favorites WHERE user_id = ? AND entity_type = ? AND album_id = ?',
        ).run(userId, entityType, targetId);
      } else {
        db.prepare(
          'DELETE FROM favorites WHERE user_id = ? AND entity_type = ? AND artist_id = ?',
        ).run(userId, entityType, targetId);
      }
    },

    listForUser(userId: string): Favorite[] {
      const rows = db
        .prepare<[string], FavoriteRow>(
          'SELECT * FROM favorites WHERE user_id = ? ORDER BY created_at DESC',
        )
        .all(userId);
      return rows.map(mapFavoriteRow);
    },
  };

  const playHistory = {
    recordPlay(input: RecordPlayInput): PlayHistoryEntry {
      const id = generateId();
      const playedAt = nowIso();
      db.prepare(
        `INSERT INTO play_history (id, user_id, track_id, played_at, completed, position_ms, client_name)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        input.userId,
        input.trackId,
        playedAt,
        input.completed === false ? 0 : 1,
        input.positionMs ?? 0,
        input.clientName ?? null,
      );
      const row = db
        .prepare<[string], PlayHistoryRow>(
          'SELECT * FROM play_history WHERE id = ?',
        )
        .get(id);
      if (!row) {
        throw new DatabaseError('Play history row missing after insert');
      }
      return mapPlayHistoryRow(row);
    },

    listForUser(userId: string, limit = 50): PlayHistoryEntry[] {
      const rows = db
        .prepare<[string, number], PlayHistoryRow>(
          `SELECT * FROM play_history
           WHERE user_id = ?
           ORDER BY played_at DESC
           LIMIT ?`,
        )
        .all(userId, limit);
      return rows.map(mapPlayHistoryRow);
    },
  };

  const playbackState = {
    saveTrackProgress(input: {
      userId: string;
      trackId: string;
      positionMs: number;
      durationMs?: number | undefined;
    }): TrackPlaybackProgress {
      const track = catalog.getActiveEnabledTrackById(input.trackId);
      const effectiveDuration = Math.max(
        0,
        Math.round(input.durationMs ?? track.durationMs),
      );
      const rawPos = Math.max(0, Math.round(input.positionMs));
      const clampedPos =
        effectiveDuration > 0 ? Math.min(rawPos, effectiveDuration) : rawPos;
      const now = nowIso();

      db.prepare(
        `INSERT INTO user_track_progress (
           user_id, track_id, position_ms, duration_ms, updated_at
         ) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(user_id, track_id) DO UPDATE SET
           position_ms = excluded.position_ms,
           duration_ms = excluded.duration_ms,
           updated_at = excluded.updated_at`,
      ).run(input.userId, input.trackId, clampedPos, effectiveDuration, now);

      const saved = db
        .prepare<[string, string], UserTrackProgressRow>(
          `SELECT * FROM user_track_progress WHERE user_id = ? AND track_id = ?`,
        )
        .get(input.userId, input.trackId);
      if (!saved) {
        throw new DatabaseError('Track playback progress missing after upsert');
      }
      return mapUserTrackProgressRow(saved);
    },

    getTrackProgress(
      userId: string,
      trackId: string,
    ): TrackPlaybackProgress | null {
      const row = db
        .prepare<[string, string], UserTrackProgressRow>(
          `SELECT p.*
           FROM user_track_progress p
           JOIN tracks t ON t.id = p.track_id
           JOIN libraries l ON l.id = t.library_id
           WHERE p.user_id = ?
             AND p.track_id = ?
             AND t.deleted_at IS NULL
             AND l.is_enabled = 1`,
        )
        .get(userId, trackId);
      return row ? mapUserTrackProgressRow(row) : null;
    },

    listContinueListening(userId: string, limit = 20): ContinueListeningItem[] {
      type ContinueListeningJoinedRow = TrackRow & {
        progress_user_id: string;
        progress_track_id: string;
        progress_position_ms: number;
        progress_duration_ms: number;
        progress_updated_at: string;
      };
      const rows = stmtCache
        .prepare<[string, number], ContinueListeningJoinedRow>(
          `SELECT
             ${trackSelectColumns('t')},
             p.user_id AS progress_user_id,
             p.track_id AS progress_track_id,
             p.position_ms AS progress_position_ms,
             p.duration_ms AS progress_duration_ms,
             p.updated_at AS progress_updated_at
           FROM user_track_progress p
           JOIN tracks t ON t.id = p.track_id
           JOIN libraries l ON l.id = t.library_id
           WHERE p.user_id = ?
             AND t.deleted_at IS NULL
             AND l.is_enabled = 1
             AND p.position_ms > 0
             AND (
               (CASE WHEN p.duration_ms > 0 THEN p.duration_ms ELSE t.duration_ms END) <= 0
               OR p.position_ms < MAX(
                 1,
                 CAST((CASE WHEN p.duration_ms > 0 THEN p.duration_ms ELSE t.duration_ms END) * 0.96 AS INTEGER)
               )
             )
           ORDER BY p.updated_at DESC
           LIMIT ?`,
        )
        .all(userId, Math.max(1, Math.min(100, limit)));

      return rows.map((row) => ({
        progress: {
          userId: row.progress_user_id,
          trackId: row.progress_track_id,
          positionMs: row.progress_position_ms,
          durationMs: row.progress_duration_ms,
          updatedAt: row.progress_updated_at,
        },
        track: mapTrackRow(row),
      }));
    },

    saveUserPlayQueue(input: {
      userId: string;
      currentTrackId: string | null;
      positionMs?: number | undefined;
      queueTrackIds: string[];
      clientName?: string | null | undefined;
    }): UserPlayQueueState {
      const lookupIds = [
        ...input.queueTrackIds,
        ...(input.currentTrackId ? [input.currentTrackId] : []),
      ];
      const validTracks = catalog.getActiveEnabledTracksByIds(lookupIds);
      const validQueueIds = input.queueTrackIds.filter((id) =>
        validTracks.has(id),
      );
      const validCurrentTrackId =
        input.currentTrackId && validTracks.has(input.currentTrackId)
          ? input.currentTrackId
          : null;
      const positionMs = Math.max(0, Math.round(input.positionMs ?? 0));
      const clientName = input.clientName?.trim()
        ? input.clientName.trim().slice(0, 100)
        : null;
      const now = nowIso();

      db.prepare(
        `INSERT INTO user_play_queues (
           user_id, current_track_id, position_ms, queue_track_ids_json, updated_by_client, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           current_track_id = excluded.current_track_id,
           position_ms = excluded.position_ms,
           queue_track_ids_json = excluded.queue_track_ids_json,
           updated_by_client = excluded.updated_by_client,
           updated_at = excluded.updated_at`,
      ).run(
        input.userId,
        validCurrentTrackId,
        positionMs,
        JSON.stringify(validQueueIds),
        clientName,
        now,
      );

      return this.getUserPlayQueue(input.userId);
    },

    getUserPlayQueue(userId: string): UserPlayQueueState {
      const row = db
        .prepare<[string], UserPlayQueueRow>(
          `SELECT * FROM user_play_queues WHERE user_id = ?`,
        )
        .get(userId);

      if (!row) {
        return {
          userId,
          currentTrackId: null,
          currentTrack: null,
          positionMs: 0,
          queueTrackIds: [],
          queueTracks: [],
          updatedByClient: null,
          updatedAt: nowIso(),
        };
      }

      const rawIds = parseStringArrayJson(row.queue_track_ids_json).filter(
        (id) => id.length > 0,
      );

      const lookupIds = [
        ...rawIds,
        ...(row.current_track_id ? [row.current_track_id] : []),
      ];
      const tracksById = catalog.getActiveEnabledTracksByIds(lookupIds);

      const queueTrackIds: string[] = [];
      const queueTracks: Track[] = [];
      for (const tid of rawIds) {
        const track = tracksById.get(tid);
        if (track) {
          queueTrackIds.push(tid);
          queueTracks.push(track);
        }
      }

      const currentTrack = row.current_track_id
        ? (tracksById.get(row.current_track_id) ?? null)
        : null;

      return {
        userId: row.user_id,
        currentTrackId: currentTrack?.id ?? null,
        currentTrack,
        positionMs: Math.max(0, row.position_ms),
        queueTrackIds,
        queueTracks,
        updatedByClient: row.updated_by_client,
        updatedAt: row.updated_at,
      };
    },
  };

  return {
    catalog,
    albumMatches,
    playlists,
    favorites,
    playHistory,
    playbackState,
  };
}
