import {
  type AiRankedLibraryQuery,
  AiRankedLibraryQuerySchema,
  type AlbumRadioResponse,
  type ArtistRadioResponse,
  type BuildMixItem,
  type BuildMixRequest,
  BuildMixRequestSchema,
  type BuildMixResponse,
  type Collection,
  DatabaseError,
  type DecadeRadioResponse,
  type DiscoveryDecadeHub,
  type DiscoveryHubsResponse,
  type DiscoveryMoodHub,
  type Genre,
  type GenreRadioResponse,
  type MusicalKey,
  type MusicalScale,
  NotFoundError,
  type RadioTrackItem,
  type SimilarArtistItem,
  type SimilarArtistsResponse,
  type SimilarTrackItem,
  type SmartPlaylist,
  type SmartPlaylistCondition,
  type SmartPlaylistNumericOperator,
  type SmartPlaylistRules,
  SmartPlaylistRulesSchema,
  type SonicJourneyResponse,
  type Track,
  type TrackAudioFeatures,
  type TrackRadioResponse,
  type UserTrackRating,
  ValidationError,
  normalizeCatalogKey,
} from '@sonora/core';
import { createStatementCache, type SqliteDatabase } from '../index.js';
import type { createCatalogAndPlaylistRepositories } from './catalog-playlist-repos.js';

type CatalogRepo = ReturnType<
  typeof createCatalogAndPlaylistRepositories
>['catalog'];
import { createEmbeddingCache } from './embedding-cache.js';
import {
  buildAllowedLibrariesFragment,
  type CollectionRow,
  escapeSqlLike,
  nowIso,
  generateId,
  mapCollectionRow,
  parseEmbeddingJson,
  type TrackRow,
  type TrackAudioFeaturesRow,
  mapTrackRow,
  mapTrackAudioFeaturesRow,
  type UpsertTrackAudioFeaturesInput,
} from './shared.js';

type SimilarCandidateRow = Pick<
  TrackAudioFeaturesRow,
  | 'track_id'
  | 'updated_at'
  | 'bpm'
  | 'musical_key'
  | 'musical_scale'
  | 'energy'
  | 'danceability'
>;

const NEEDS_ANALYSIS_SQL = `
  FROM tracks t
  JOIN libraries l ON l.id = t.library_id
  LEFT JOIN track_audio_features taf ON taf.track_id = t.id
  WHERE t.deleted_at IS NULL
    AND l.is_enabled = 1
    AND t.metadata_status = 'enriched'
    AND (
      taf.track_id IS NULL
      OR taf.status IN ('pending', 'running')
      OR taf.file_hash_sha256 != t.file_hash_sha256
      OR (taf.status = 'completed' AND taf.mix_version < ?)
    )`;

function libraryScope(libraryIds: readonly string[] | null): {
  sql: string;
  params: string[];
} {
  if (libraryIds === null) return { sql: '', params: [] };
  if (libraryIds.length === 0) return { sql: ' AND 0', params: [] };
  return {
    sql: ` AND t.library_id IN (${libraryIds.map(() => '?').join(', ')})`,
    params: [...libraryIds],
  };
}

export function createDiscoveryRepositories(
  db: SqliteDatabase,
  catalog: CatalogRepo,
) {
  const stmtCache = createStatementCache(db);
  function computeCosineSimilarity(a: number[], b: number[]): number {
    const len = Math.min(a.length, b.length);
    if (len === 0) {
      return 0;
    }
    let dot = 0;
    let normA = 0;
    let normB = 0;
    for (let i = 0; i < len; i++) {
      const va = a[i] ?? 0;
      const vb = b[i] ?? 0;
      dot += va * vb;
      normA += va * va;
      normB += vb * vb;
    }
    if (normA <= 1e-12 || normB <= 1e-12) {
      return 0;
    }
    const rawCos = dot / (Math.sqrt(normA) * Math.sqrt(normB));
    // Map [-1, 1] cosine into [0, 1] similarity range
    return Math.max(0, Math.min(1, (rawCos + 1) / 2));
  }

  const PITCH_CLASS_ORDER: readonly MusicalKey[] = [
    'C',
    'C#',
    'D',
    'D#',
    'E',
    'F',
    'F#',
    'G',
    'G#',
    'A',
    'A#',
    'B',
  ];

  function areKeysHarmonicallyCompatible(
    keyA: MusicalKey | null,
    scaleA: MusicalScale | null,
    keyB: MusicalKey | null,
    scaleB: MusicalScale | null,
  ): { compatible: boolean; reason: string | null } {
    if (!keyA || !scaleA || !keyB || !scaleB) {
      return { compatible: false, reason: null };
    }
    if (keyA === keyB && scaleA === scaleB) {
      return {
        compatible: true,
        reason: `Identical key (${keyB} ${scaleB})`,
      };
    }
    const idxA = PITCH_CLASS_ORDER.indexOf(keyA);
    const idxB = PITCH_CLASS_ORDER.indexOf(keyB);
    if (idxA === -1 || idxB === -1) {
      return { compatible: false, reason: null };
    }
    // Relative major/minor (e.g. A minor <-> C major: minor + 3 semitones = major)
    if (scaleA === 'minor' && scaleB === 'major' && (idxA + 3) % 12 === idxB) {
      return {
        compatible: true,
        reason: `Relative major key (${keyB} ${scaleB})`,
      };
    }
    if (scaleA === 'major' && scaleB === 'minor' && (idxB + 3) % 12 === idxA) {
      return {
        compatible: true,
        reason: `Relative minor key (${keyB} ${scaleB})`,
      };
    }
    // Perfect fifth / fourth neighbor on Circle of Fifths (7 or 5 semitones, same scale)
    const diff = (idxB - idxA + 12) % 12;
    if (scaleA === scaleB && (diff === 5 || diff === 7)) {
      return {
        compatible: true,
        reason: `Harmonic fifth neighbor (${keyB} ${scaleB})`,
      };
    }
    return { compatible: false, reason: null };
  }

  const embeddingCache = createEmbeddingCache(db);

  const audioFeatures = {
    upsertFeatures(input: UpsertTrackAudioFeaturesInput): TrackAudioFeatures {
      const now = nowIso();
      const status = input.status ?? 'completed';
      const analyzedAt = status === 'completed' ? now : null;
      const embeddingJson = JSON.stringify(input.embedding ?? []);
      const exists = db
        .prepare<[string], { ok: number }>(
          'SELECT 1 AS ok FROM tracks WHERE id = ?',
        )
        .get(input.trackId);
      if (!exists) {
        return {
          trackId: input.trackId,
          fileHashSha256: input.fileHashSha256,
          status,
          analyzerBackend: input.analyzerBackend ?? 'sonora-dsp-v1',
          bpm: input.bpm ?? null,
          musicalKey: input.musicalKey ?? null,
          musicalScale: input.musicalScale ?? null,
          keyStrength: input.keyStrength ?? null,
          loudnessLufs: input.loudnessLufs ?? null,
          dynamicRangeDb: input.dynamicRangeDb ?? null,
          danceability: input.danceability ?? null,
          energy: input.energy ?? null,
          valence: input.valence ?? null,
          acousticness: input.acousticness ?? null,
          spectralCentroidHz: input.spectralCentroidHz ?? null,
          spectralCutoffHz: input.spectralCutoffHz ?? null,
          isUpsampledSuspect: Boolean(input.isUpsampledSuspect),
          embedding: input.embedding ?? [],
          mix: input.mix ?? null,
          errorMessage: input.errorMessage ?? null,
          analyzedAt,
          updatedAt: now,
        };
      }
      const mix = input.mix ?? null;
      const mixVersion = mix ? Math.max(1, input.mixVersion ?? 1) : 0;
      embeddingCache.forget(input.trackId);

      db.prepare(
        `INSERT INTO track_audio_features (
           track_id, file_hash_sha256, status, analyzer_backend,
           bpm, musical_key, musical_scale, key_strength,
           loudness_lufs, dynamic_range_db,
           danceability, energy, valence, acousticness, spectral_centroid_hz,
           spectral_cutoff_hz, is_upsampled_suspect,
           embedding_json, mix_version, mix_intro_sec, mix_outro_lead_sec,
           mix_end_lead_sec, mix_first_beat_sec, mix_tail_beat_lead_sec,
           error_message, analyzed_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(track_id) DO UPDATE SET
           file_hash_sha256 = excluded.file_hash_sha256,
           status = excluded.status,
           analyzer_backend = excluded.analyzer_backend,
           bpm = excluded.bpm,
           musical_key = excluded.musical_key,
           musical_scale = excluded.musical_scale,
           key_strength = excluded.key_strength,
           loudness_lufs = excluded.loudness_lufs,
           dynamic_range_db = excluded.dynamic_range_db,
           danceability = excluded.danceability,
           energy = excluded.energy,
           valence = excluded.valence,
           acousticness = excluded.acousticness,
           spectral_centroid_hz = excluded.spectral_centroid_hz,
           spectral_cutoff_hz = excluded.spectral_cutoff_hz,
           is_upsampled_suspect = excluded.is_upsampled_suspect,
           embedding_json = excluded.embedding_json,
           mix_version = excluded.mix_version,
           mix_intro_sec = excluded.mix_intro_sec,
           mix_outro_lead_sec = excluded.mix_outro_lead_sec,
           mix_end_lead_sec = excluded.mix_end_lead_sec,
           mix_first_beat_sec = excluded.mix_first_beat_sec,
           mix_tail_beat_lead_sec = excluded.mix_tail_beat_lead_sec,
           error_message = excluded.error_message,
           analyzed_at = excluded.analyzed_at,
           updated_at = excluded.updated_at`,
      ).run(
        input.trackId,
        input.fileHashSha256,
        status,
        input.analyzerBackend ?? 'sonora-dsp-v1',
        input.bpm ?? null,
        input.musicalKey ?? null,
        input.musicalScale ?? null,
        input.keyStrength ?? null,
        input.loudnessLufs ?? null,
        input.dynamicRangeDb ?? null,
        input.danceability ?? null,
        input.energy ?? null,
        input.valence ?? null,
        input.acousticness ?? null,
        input.spectralCentroidHz ?? null,
        input.spectralCutoffHz ?? null,
        input.isUpsampledSuspect ? 1 : 0,
        embeddingJson,
        mixVersion,
        mix?.introSec ?? null,
        mix?.outroLeadSec ?? null,
        mix?.endLeadSec ?? null,
        mix?.firstBeatSec ?? null,
        mix?.tailBeatLeadSec ?? null,
        input.errorMessage ?? null,
        analyzedAt,
        now,
      );

      const saved = this.getByTrackId(input.trackId);
      if (!saved) {
        throw new DatabaseError(
          `Failed to load track_audio_features after upsert for ${input.trackId}`,
        );
      }
      return saved;
    },

    markFailed(
      trackId: string,
      fileHashSha256: string,
      errorMessage: string,
      analyzerBackend = 'sonora-dsp-v1',
    ): TrackAudioFeatures {
      return this.upsertFeatures({
        trackId,
        fileHashSha256,
        status: 'failed',
        analyzerBackend,
        errorMessage,
        embedding: [],
      });
    },

    getByTrackId(trackId: string): TrackAudioFeatures | null {
      const row = stmtCache
        .prepare<[string], TrackAudioFeaturesRow>(
          'SELECT * FROM track_audio_features WHERE track_id = ?',
        )
        .get(trackId);
      return row ? mapTrackAudioFeaturesRow(row) : null;
    },

    getByTrackIds(
      trackIds: readonly string[],
    ): Map<string, TrackAudioFeatures> {
      const result = new Map<string, TrackAudioFeatures>();
      if (trackIds.length === 0) {
        return result;
      }
      const uniqueIds = Array.from(new Set(trackIds));
      const chunkSize = 400;
      for (let i = 0; i < uniqueIds.length; i += chunkSize) {
        const chunk = uniqueIds.slice(i, i + chunkSize);
        const placeholders = chunk.map(() => '?').join(', ');
        const rows = db
          .prepare<string[], TrackAudioFeaturesRow>(
            `SELECT * FROM track_audio_features WHERE track_id IN (${placeholders})`,
          )
          .all(...chunk);
        for (const row of rows) {
          result.set(row.track_id, mapTrackAudioFeaturesRow(row));
        }
      }
      return result;
    },

    getFeaturesByTrackIds(
      trackIds: readonly string[],
    ): Record<string, TrackAudioFeatures | null> {
      const result: Record<string, TrackAudioFeatures | null> = {};
      if (trackIds.length === 0) {
        return result;
      }
      for (const trackId of trackIds) {
        result[trackId] = null;
      }
      const fetched = this.getByTrackIds(trackIds);
      for (const [trackId, features] of fetched) {
        result[trackId] = features;
      }
      return result;
    },

    /**
     * Tracks without features, with changed files, or whose transition points
     * predate `mixVersion` (measured once more in the background).
     */
    listTracksNeedingAnalysis(limit = 500, mixVersion = 1): Track[] {
      const rows = stmtCache
        .prepare<[number, number], TrackRow>(
          `SELECT t.* ${NEEDS_ANALYSIS_SQL}
           ORDER BY t.created_at ASC
           LIMIT ?`,
        )
        .all(mixVersion, limit);
      return rows.map(mapTrackRow);
    },

    /** How many tracks `listTracksNeedingAnalysis` still has to offer. */
    countTracksNeedingAnalysis(mixVersion = 1): number {
      return (
        stmtCache
          .prepare<[number], { cnt: number }>(
            `SELECT COUNT(*) AS cnt ${NEEDS_ANALYSIS_SQL}`,
          )
          .get(mixVersion)?.cnt ?? 0
      );
    },

    getCounts(): {
      totalTracks: number;
      analyzedTracks: number;
      pendingTracks: number;
      failedTracks: number;
    } {
      const totalRow = stmtCache
        .prepare<[], { cnt: number }>(
          `SELECT COUNT(*) AS cnt
           FROM tracks t
           JOIN libraries l ON l.id = t.library_id
           WHERE t.deleted_at IS NULL
             AND l.is_enabled = 1`,
        )
        .get();
      const analyzedRow = stmtCache
        .prepare<[], { cnt: number }>(
          `SELECT COUNT(*) AS cnt
           FROM tracks t
           JOIN libraries l ON l.id = t.library_id
           JOIN track_audio_features taf ON taf.track_id = t.id
           WHERE t.deleted_at IS NULL
             AND l.is_enabled = 1
             AND taf.status = 'completed'
             AND taf.file_hash_sha256 = t.file_hash_sha256`,
        )
        .get();
      const failedRow = stmtCache
        .prepare<[], { cnt: number }>(
          `SELECT COUNT(*) AS cnt
           FROM tracks t
           JOIN libraries l ON l.id = t.library_id
           JOIN track_audio_features taf ON taf.track_id = t.id
           WHERE t.deleted_at IS NULL
             AND l.is_enabled = 1
             AND taf.status = 'failed'
             AND taf.file_hash_sha256 = t.file_hash_sha256`,
        )
        .get();

      const totalTracks = totalRow?.cnt ?? 0;
      const analyzedTracks = analyzedRow?.cnt ?? 0;
      const failedTracks = failedRow?.cnt ?? 0;
      const pendingTracks = Math.max(
        0,
        totalTracks - analyzedTracks - failedTracks,
      );

      return {
        totalTracks,
        analyzedTracks,
        pendingTracks,
        failedTracks,
      };
    },

    findSimilarTracks(
      seedTrackId: string,
      limit = 10,
      allowedLibraryIds?: readonly string[] | null,
    ): {
      seedTrack: Track;
      seedFeatures: TrackAudioFeatures;
      items: SimilarTrackItem[];
    } {
      const seedTrack = catalog.getActiveEnabledTrackById(seedTrackId);
      const seedFeatures = this.getByTrackId(seedTrackId);
      if (!seedFeatures || seedFeatures.status !== 'completed') {
        throw new NotFoundError('Dieser Titel ist noch nicht analysiert.');
      }

      const allowedFrag = buildAllowedLibrariesFragment(
        't.library_id',
        allowedLibraryIds,
      );
      const candidateRows = stmtCache
        .prepare<string[], SimilarCandidateRow>(
          `SELECT
             taf.track_id, taf.updated_at, taf.bpm, taf.musical_key,
             taf.musical_scale, taf.energy, taf.danceability
           FROM track_audio_features taf
           JOIN tracks t ON t.id = taf.track_id
           JOIN libraries l ON l.id = t.library_id
           WHERE taf.track_id != ?
             AND taf.status = 'completed'
             AND t.deleted_at IS NULL
             AND l.is_enabled = 1${allowedFrag.sql}`,
        )
        .all(seedTrackId, ...allowedFrag.params);
      const embeddings = embeddingCache.load(candidateRows);

      const scored: Array<{
        trackId: string;
        similarityScore: number;
        matchReasons: string[];
      }> = [];

      for (const row of candidateRows) {
        const embedSim = computeCosineSimilarity(
          seedFeatures.embedding,
          embeddings.get(row.track_id) ?? [],
        );

        const reasons: string[] = [];
        let bonus = 0;

        // Tempo proximity check
        if (seedFeatures.bpm !== null && row.bpm !== null) {
          const bpmDiff = Math.abs(seedFeatures.bpm - row.bpm);
          const halfOrDoubleDiff = Math.min(
            Math.abs(seedFeatures.bpm * 2 - row.bpm),
            Math.abs(seedFeatures.bpm - row.bpm * 2),
          );
          if (bpmDiff <= 8) {
            bonus += 0.06;
            reasons.push(`Matching tempo (${String(Math.round(row.bpm))} BPM)`);
          } else if (halfOrDoubleDiff <= 8) {
            bonus += 0.03;
            reasons.push(
              `Half/double tempo harmonic (${String(Math.round(row.bpm))} BPM)`,
            );
          }
        }

        // Harmonic key compatibility check
        const keyCheck = areKeysHarmonicallyCompatible(
          seedFeatures.musicalKey,
          seedFeatures.musicalScale,
          row.musical_key,
          row.musical_scale,
        );
        if (keyCheck.compatible && keyCheck.reason) {
          bonus += 0.05;
          reasons.push(keyCheck.reason);
        }

        // Energy & Danceability proximity check
        if (
          seedFeatures.energy !== null &&
          row.energy !== null &&
          seedFeatures.danceability !== null &&
          row.danceability !== null
        ) {
          const moodDist =
            Math.abs(seedFeatures.energy - row.energy) +
            Math.abs(seedFeatures.danceability - row.danceability);
          if (moodDist <= 0.25) {
            bonus += 0.04;
            reasons.push('Close energy & danceability profile');
          }
        }

        if (reasons.length === 0) {
          reasons.push('Acoustic & spectral embedding match');
        }

        const similarityScore = Number(
          Math.min(1, embedSim * 0.85 + bonus).toFixed(4),
        );

        scored.push({
          trackId: row.track_id,
          similarityScore,
          matchReasons: reasons,
        });
      }

      scored.sort((a, b) => b.similarityScore - a.similarityScore);
      const topK = scored.slice(0, Math.max(1, limit));
      const topIds = topK.map((entry) => entry.trackId);
      const candidateTracks = catalog.getActiveEnabledTracksByIds(topIds);
      const candidateFeatures = this.getFeaturesByTrackIds(topIds);

      const items: SimilarTrackItem[] = [];
      for (const entry of topK) {
        const candidateTrack = candidateTracks.get(entry.trackId);
        const features = candidateFeatures[entry.trackId];
        if (!candidateTrack || !features) {
          continue;
        }
        items.push({
          track: candidateTrack,
          features: { ...features, mix: null },
          similarityScore: entry.similarityScore,
          matchReasons: entry.matchReasons,
        });
      }

      return {
        seedTrack,
        seedFeatures,
        items,
      };
    },
  };

  interface UserTrackRatingRow {
    user_id: string;
    track_id: string;
    rating: number;
    updated_at: string;
  }

  function mapUserTrackRatingRow(row: UserTrackRatingRow): UserTrackRating {
    return {
      userId: row.user_id,
      trackId: row.track_id,
      rating: row.rating,
      updatedAt: row.updated_at,
    };
  }

  const ratings = {
    setTrackRating(
      userId: string,
      trackId: string,
      rating: number | null,
    ): UserTrackRating | null {
      // Ensure track exists and is enabled
      catalog.getActiveEnabledTrackById(trackId);
      if (rating === null) {
        db.prepare(
          'DELETE FROM user_track_ratings WHERE user_id = ? AND track_id = ?',
        ).run(userId, trackId);
        return null;
      }
      if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
        throw new ValidationError('Bewertungen gehen von 1 bis 5.');
      }
      const now = nowIso();
      db.prepare(
        `INSERT INTO user_track_ratings (user_id, track_id, rating, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id, track_id) DO UPDATE SET
           rating = excluded.rating,
           updated_at = excluded.updated_at`,
      ).run(userId, trackId, rating, now);
      return this.getTrackRating(userId, trackId);
    },

    getTrackRating(userId: string, trackId: string): UserTrackRating | null {
      const row = db
        .prepare<[string, string], UserTrackRatingRow>(
          'SELECT * FROM user_track_ratings WHERE user_id = ? AND track_id = ?',
        )
        .get(userId, trackId);
      return row ? mapUserTrackRatingRow(row) : null;
    },

    listUserRatings(userId: string): UserTrackRating[] {
      const rows = db
        .prepare<[string], UserTrackRatingRow>(
          'SELECT * FROM user_track_ratings WHERE user_id = ? ORDER BY updated_at DESC',
        )
        .all(userId);
      return rows.map(mapUserTrackRatingRow);
    },
  };

  interface SmartPlaylistRow {
    id: string;
    owner_user_id: string;
    name: string;
    description: string | null;
    is_public: number;
    rules_json: string;
    created_at: string;
    updated_at: string;
  }

  function mapSmartPlaylistRow(row: SmartPlaylistRow): SmartPlaylist {
    let parsedRules: SmartPlaylistRules;
    try {
      parsedRules = SmartPlaylistRulesSchema.parse(JSON.parse(row.rules_json));
    } catch {
      parsedRules = {
        version: 1,
        match: 'all',
        conditions: [{ field: 'rating', operator: 'gte', value: 0 }],
        sortBy: 'recently_added',
        limit: 50,
      };
    }
    return {
      id: row.id,
      ownerUserId: row.owner_user_id,
      name: row.name,
      description: row.description,
      isPublic: row.is_public === 1,
      rules: parsedRules,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  function compileNumericRuleSql(
    columnExpr: string,
    operator: SmartPlaylistNumericOperator,
    value: number,
    valueTo: number | undefined,
    params: unknown[],
  ): string {
    switch (operator) {
      case 'eq':
        params.push(value);
        return `${columnExpr} = ?`;
      case 'neq':
        params.push(value);
        return `${columnExpr} != ?`;
      case 'gt':
        params.push(value);
        return `${columnExpr} > ?`;
      case 'gte':
        params.push(value);
        return `${columnExpr} >= ?`;
      case 'lt':
        params.push(value);
        return `${columnExpr} < ?`;
      case 'lte':
        params.push(value);
        return `${columnExpr} <= ?`;
      case 'between': {
        const hi = valueTo ?? value;
        const lowVal = Math.min(value, hi);
        const highVal = Math.max(value, hi);
        params.push(lowVal, highVal);
        return `(${columnExpr} BETWEEN ? AND ?)`;
      }
    }
  }

  function compileConditionSql(
    userId: string,
    cond: SmartPlaylistCondition,
    params: unknown[],
  ): string {
    switch (cond.field) {
      case 'genre': {
        if (cond.operator === 'is') {
          params.push(cond.value);
          return `EXISTS (
            SELECT 1 FROM track_genres tg
            JOIN genres g ON g.id = tg.genre_id
            WHERE tg.track_id = t.id AND LOWER(g.name) = LOWER(?)
          )`;
        }
        if (cond.operator === 'is_not') {
          params.push(cond.value);
          return `NOT EXISTS (
            SELECT 1 FROM track_genres tg
            JOIN genres g ON g.id = tg.genre_id
            WHERE tg.track_id = t.id AND LOWER(g.name) = LOWER(?)
          )`;
        }
        params.push(`%${escapeSqlLike(cond.value)}%`);
        return `EXISTS (
          SELECT 1 FROM track_genres tg
          JOIN genres g ON g.id = tg.genre_id
          WHERE tg.track_id = t.id AND LOWER(g.name) LIKE LOWER(?) ESCAPE '\\'
        )`;
      }
      case 'year':
        return compileNumericRuleSql(
          'a.release_year',
          cond.operator,
          cond.value,
          cond.valueTo,
          params,
        );
      case 'rating':
        return compileNumericRuleSql(
          'COALESCE(utr.rating, 0)',
          cond.operator,
          cond.value,
          cond.valueTo,
          params,
        );
      case 'playCount':
        return compileNumericRuleSql(
          'COALESCE(ph.play_count, 0)',
          cond.operator,
          cond.value,
          cond.valueTo,
          params,
        );
      case 'recentlyAddedDays': {
        const cutoffIso = new Date(
          Date.now() - cond.value * 86_400_000,
        ).toISOString();
        params.push(cutoffIso);
        return cond.operator === 'within_days'
          ? 't.created_at >= ?'
          : 't.created_at < ?';
      }
      case 'isFavorite': {
        params.push(userId);
        return cond.value
          ? `EXISTS (SELECT 1 FROM favorites f WHERE f.user_id = ? AND f.entity_type = 'track' AND f.track_id = t.id)`
          : `NOT EXISTS (SELECT 1 FROM favorites f WHERE f.user_id = ? AND f.entity_type = 'track' AND f.track_id = t.id)`;
      }
      case 'bpm':
        return compileNumericRuleSql(
          'taf.bpm',
          cond.operator,
          cond.value,
          cond.valueTo,
          params,
        );
      case 'musicalKey': {
        params.push(cond.value);
        return cond.operator === 'is'
          ? 'taf.musical_key = ?'
          : '(taf.musical_key IS NOT NULL AND taf.musical_key != ?)';
      }
      case 'musicalScale': {
        params.push(cond.value);
        return 'taf.musical_scale = ?';
      }
      case 'loudnessLufs':
        return compileNumericRuleSql(
          'taf.loudness_lufs',
          cond.operator,
          cond.value,
          cond.valueTo,
          params,
        );
      case 'danceability':
        return compileNumericRuleSql(
          'taf.danceability',
          cond.operator,
          cond.value,
          cond.valueTo,
          params,
        );
      case 'energy':
        return compileNumericRuleSql(
          'taf.energy',
          cond.operator,
          cond.value,
          cond.valueTo,
          params,
        );
      case 'valence':
        return compileNumericRuleSql(
          'taf.valence',
          cond.operator,
          cond.value,
          cond.valueTo,
          params,
        );
      case 'acousticness':
        return compileNumericRuleSql(
          'taf.acousticness',
          cond.operator,
          cond.value,
          cond.valueTo,
          params,
        );
    }
  }

  function resolveSortByClause(sortBy: SmartPlaylistRules['sortBy']): string {
    switch (sortBy) {
      case 'recently_added':
        return 't.created_at DESC, t.title ASC';
      case 'play_count_desc':
        return 'COALESCE(ph.play_count, 0) DESC, t.title ASC';
      case 'rating_desc':
        return 'COALESCE(utr.rating, 0) DESC, t.title ASC';
      case 'year_desc':
        return 'COALESCE(a.release_year, 0) DESC, t.title ASC';
      case 'bpm_asc':
        return 'COALESCE(taf.bpm, 9999) ASC, t.title ASC';
      case 'bpm_desc':
        return 'COALESCE(taf.bpm, 0) DESC, t.title ASC';
      case 'energy_desc':
        return 'COALESCE(taf.energy, 0) DESC, t.title ASC';
      case 'danceability_desc':
        return 'COALESCE(taf.danceability, 0) DESC, t.title ASC';
      case 'title_asc':
        return 't.title COLLATE NOCASE ASC';
    }
  }

  const smartPlaylists = {
    createSmartPlaylist(input: {
      ownerUserId: string;
      name: string;
      description?: string | null;
      isPublic?: boolean;
      rules: SmartPlaylistRules;
    }): SmartPlaylist {
      const trimmedName = input.name.trim();
      if (!trimmedName) {
        throw new ValidationError('Die Playlist braucht einen Namen.');
      }
      const validatedRules = SmartPlaylistRulesSchema.parse(input.rules);
      const id = generateId();
      const now = nowIso();
      db.prepare(
        `INSERT INTO smart_playlists (id, owner_user_id, name, description, is_public, rules_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        input.ownerUserId,
        trimmedName,
        input.description ?? null,
        input.isPublic ? 1 : 0,
        JSON.stringify(validatedRules),
        now,
        now,
      );
      return this.getSmartPlaylistById(id);
    },

    getSmartPlaylistById(id: string): SmartPlaylist {
      const row = db
        .prepare<[string], SmartPlaylistRow>(
          'SELECT * FROM smart_playlists WHERE id = ?',
        )
        .get(id);
      if (!row) {
        throw new NotFoundError('Diese Playlist gibt es nicht mehr.');
      }
      return mapSmartPlaylistRow(row);
    },

    listAccessibleSmartPlaylists(userId: string): SmartPlaylist[] {
      const rows = db
        .prepare<[string], SmartPlaylistRow>(
          `SELECT * FROM smart_playlists
           WHERE owner_user_id = ? OR is_public = 1
           ORDER BY updated_at DESC`,
        )
        .all(userId);
      return rows.map(mapSmartPlaylistRow);
    },

    updateSmartPlaylist(
      id: string,
      updates: {
        name?: string | undefined;
        description?: string | null | undefined;
        isPublic?: boolean | undefined;
        rules?: SmartPlaylistRules | undefined;
      },
    ): SmartPlaylist {
      const current = this.getSmartPlaylistById(id);
      const nextName =
        updates.name !== undefined ? updates.name.trim() : current.name;
      if (!nextName) {
        throw new ValidationError('Die Playlist braucht einen Namen.');
      }
      const nextDesc =
        updates.description !== undefined
          ? updates.description
          : current.description;
      const nextPublic =
        updates.isPublic !== undefined ? updates.isPublic : current.isPublic;
      const nextRules =
        updates.rules !== undefined
          ? SmartPlaylistRulesSchema.parse(updates.rules)
          : current.rules;
      const now = nowIso();

      db.prepare(
        `UPDATE smart_playlists
         SET name = ?, description = ?, is_public = ?, rules_json = ?, updated_at = ?
         WHERE id = ?`,
      ).run(
        nextName,
        nextDesc,
        nextPublic ? 1 : 0,
        JSON.stringify(nextRules),
        now,
        id,
      );
      return this.getSmartPlaylistById(id);
    },

    deleteSmartPlaylist(id: string): void {
      const res = db
        .prepare('DELETE FROM smart_playlists WHERE id = ?')
        .run(id);
      if (res.changes === 0) {
        throw new NotFoundError('Diese Playlist gibt es nicht mehr.');
      }
    },

    evaluateRules(userId: string, rawRules: SmartPlaylistRules): Track[] {
      const rules = SmartPlaylistRulesSchema.parse(rawRules);
      const params: unknown[] = [userId, userId];

      const compiledPredicates = rules.conditions.map(
        (cond) => `(${compileConditionSql(userId, cond, params)})`,
      );
      const combinator = rules.match === 'any' ? ' OR ' : ' AND ';
      const whereConditionBlock = compiledPredicates.join(combinator);
      const orderByClause = resolveSortByClause(rules.sortBy);
      params.push(rules.limit);

      const sql = `
        SELECT t.*
        FROM tracks t
        INNER JOIN libraries l ON l.id = t.library_id
        LEFT JOIN albums a ON a.id = t.album_id
        LEFT JOIN track_audio_features taf ON taf.track_id = t.id AND taf.status = 'completed'
        LEFT JOIN user_track_ratings utr ON utr.track_id = t.id AND utr.user_id = ?
        LEFT JOIN (
          SELECT track_id, COUNT(*) AS play_count
          FROM play_history
          WHERE user_id = ?
          GROUP BY track_id
        ) ph ON ph.track_id = t.id
        WHERE t.deleted_at IS NULL
          AND l.is_enabled = 1
          AND (${whereConditionBlock})
        ORDER BY ${orderByClause}
        LIMIT ?
      `;

      const rows = db.prepare<unknown[], TrackRow>(sql).all(...params);
      return rows.map(mapTrackRow);
    },
  };

  function interleaveByArtistId<T extends { primaryArtistId: string | null }>(
    candidates: T[],
    maxItems: number,
    initialArtistId: string | null,
  ): T[] {
    const remaining = [...candidates];
    const result: T[] = [];
    let lastArtistId = initialArtistId;

    while (remaining.length > 0 && result.length < maxItems) {
      // Look for the highest-ranked candidate within the top 4 window that doesn't repeat lastArtistId
      let pickIdx = 0;
      const windowSize = Math.min(remaining.length, 4);
      for (let i = 0; i < windowSize; i++) {
        const candidateArtist = remaining[i]?.primaryArtistId ?? null;
        if (!lastArtistId || candidateArtist !== lastArtistId) {
          pickIdx = i;
          break;
        }
      }
      const [picked] = remaining.splice(pickIdx, 1);
      if (picked) {
        result.push(picked);
        lastArtistId = picked.primaryArtistId;
      }
    }

    return result;
  }

  function interleaveRadioItemsByArtist(
    candidates: RadioTrackItem[],
    maxItems: number,
    initialArtistId: string | null,
  ): RadioTrackItem[] {
    return interleaveByArtistId(
      candidates.map((item) => ({
        item,
        primaryArtistId: item.track.primaryArtistId,
      })),
      maxItems,
      initialArtistId,
    ).map((entry) => entry.item);
  }

  function computeAverageEmbedding(vectors: number[][]): number[] {
    if (vectors.length === 0) {
      return [];
    }
    const dim = vectors[0]?.length ?? 0;
    if (dim === 0) {
      return [];
    }
    const sum = new Array<number>(dim).fill(0);
    for (const vec of vectors) {
      for (let i = 0; i < dim; i++) {
        sum[i] = (sum[i] ?? 0) + (vec[i] ?? 0);
      }
    }
    let normSq = 0;
    for (const v of sum) {
      normSq += v * v;
    }
    const norm = Math.sqrt(normSq);
    if (norm <= 1e-12) {
      return sum.map(() => 0);
    }
    return sum.map((v) => Number((v / norm).toFixed(6)));
  }

  const radio = {
    buildTrackRadio(
      seedTrackId: string,
      limit = 25,
      allowedLibraryIds?: readonly string[] | null,
    ): TrackRadioResponse {
      const seedTrack = catalog.getActiveEnabledTrackById(seedTrackId);
      const clampedLimit = Math.max(1, Math.min(100, limit));

      const items: RadioTrackItem[] = [
        {
          track: seedTrack,
          similarityScore: 1,
          matchReasons: ['Radio seed track'],
        },
      ];

      if (clampedLimit === 1) {
        return { seedTrack, items };
      }

      let candidateRadioItems: RadioTrackItem[];
      try {
        const similar = audioFeatures.findSimilarTracks(
          seedTrackId,
          Math.max(clampedLimit * 2, 50),
          allowedLibraryIds,
        );
        candidateRadioItems = similar.items.map((it) => ({
          track: it.track,
          similarityScore: it.similarityScore,
          matchReasons: it.matchReasons,
        }));
      } catch {
        // Fallback when audio features are not yet analyzed
        const poolLimit = Math.max(clampedLimit * 2, 50);
        const fallbackTracks = catalog
          .listActiveTracks({ limit: poolLimit + 1, allowedLibraryIds })
          .filter((t) => t.id !== seedTrack.id)
          .slice(0, poolLimit);
        candidateRadioItems = fallbackTracks.map((t) => ({
          track: t,
          similarityScore:
            t.primaryArtistId && t.primaryArtistId === seedTrack.primaryArtistId
              ? 0.75
              : 0.6,
          matchReasons: ['Catalog radio fallback'],
        }));
      }

      const interleaved = interleaveRadioItemsByArtist(
        candidateRadioItems,
        clampedLimit - 1,
        seedTrack.primaryArtistId,
      );

      return {
        seedTrack,
        items: [...items, ...interleaved],
      };
    },

    buildAlbumRadio(seedAlbumId: string, limit = 25): AlbumRadioResponse {
      const seedAlbum = catalog.getAlbumById(seedAlbumId);
      if (
        catalog.hasAnyTracksForAlbum(seedAlbumId) &&
        !catalog.hasActiveEnabledTracksForAlbum(seedAlbumId)
      ) {
        throw new NotFoundError('Dieses Album gibt es nicht mehr.');
      }
      const clampedLimit = Math.max(1, Math.min(100, limit));
      const albumTracks = catalog.listTracksForAlbum(seedAlbumId);
      const albumTrackById = new Map<string, Track>();
      for (const t of albumTracks) {
        albumTrackById.set(t.id, t);
      }

      const albumFeaturesMap = audioFeatures.getByTrackIds(
        albumTracks.map((t) => t.id),
      );
      const albumFeatureRows = albumTracks
        .map((t) => albumFeaturesMap.get(t.id))
        .filter(
          (f): f is TrackAudioFeatures =>
            f !== undefined &&
            f.status === 'completed' &&
            f.embedding.length > 0,
        );

      const centroid = computeAverageEmbedding(
        albumFeatureRows.map((f) => f.embedding),
      );
      const avgBpm =
        albumFeatureRows.length > 0
          ? albumFeatureRows.reduce((acc, f) => acc + (f.bpm ?? 110), 0) /
            albumFeatureRows.length
          : null;
      const dominantKey = albumFeatureRows[0]?.musicalKey ?? null;
      const dominantScale = albumFeatureRows[0]?.musicalScale ?? null;

      interface LightweightAlbumRadioCandidate {
        trackId: string;
        primaryArtistId: string | null;
        isFromSeedAlbum: boolean;
        bpm: number | null;
        musicalKey: MusicalKey | null;
        musicalScale: MusicalScale | null;
        embedding: number[];
        hasFeatures: boolean;
      }

      const candidates: LightweightAlbumRadioCandidate[] = [];
      const seenIds = new Set<string>();

      for (const t of albumTracks) {
        const feat = albumFeaturesMap.get(t.id);
        seenIds.add(t.id);
        candidates.push({
          trackId: t.id,
          primaryArtistId: t.primaryArtistId,
          isFromSeedAlbum: true,
          bpm: feat?.bpm ?? null,
          musicalKey: feat?.musicalKey ?? null,
          musicalScale: feat?.musicalScale ?? null,
          embedding: feat?.embedding ?? [],
          hasFeatures: Boolean(feat && feat.status === 'completed'),
        });
      }

      const analyzedExternalRows = stmtCache
        .prepare<
          [string],
          {
            track_id: string;
            primary_artist_id: string | null;
            bpm: number | null;
            musical_key: MusicalKey | null;
            musical_scale: MusicalScale | null;
            embedding_json: string;
          }
        >(
          `SELECT
             taf.track_id,
             t.primary_artist_id,
             taf.bpm,
             taf.musical_key,
             taf.musical_scale,
             taf.embedding_json
           FROM track_audio_features taf
           JOIN tracks t ON t.id = taf.track_id
           JOIN libraries l ON l.id = t.library_id
           WHERE taf.status = 'completed'
             AND t.deleted_at IS NULL
             AND l.is_enabled = 1
             AND (t.album_id IS NULL OR t.album_id != ?)
           ORDER BY taf.updated_at DESC
           LIMIT 500`,
        )
        .all(seedAlbumId);

      for (const row of analyzedExternalRows) {
        if (seenIds.has(row.track_id)) continue;
        seenIds.add(row.track_id);
        candidates.push({
          trackId: row.track_id,
          primaryArtistId: row.primary_artist_id,
          isFromSeedAlbum: false,
          bpm: row.bpm,
          musicalKey: row.musical_key,
          musicalScale: row.musical_scale,
          embedding: parseEmbeddingJson(row.embedding_json),
          hasFeatures: true,
        });
      }

      if (candidates.length < clampedLimit * 2) {
        const supplementLimit = Math.max(clampedLimit * 2, 100);
        const fallbackRows = stmtCache
          .prepare<
            [string, number],
            { id: string; primary_artist_id: string | null }
          >(
            `SELECT t.id, t.primary_artist_id
             FROM tracks t
             JOIN libraries l ON l.id = t.library_id
             WHERE t.deleted_at IS NULL
               AND l.is_enabled = 1
               AND (t.album_id IS NULL OR t.album_id != ?)
             ORDER BY t.created_at DESC
             LIMIT ?`,
          )
          .all(seedAlbumId, supplementLimit);
        for (const row of fallbackRows) {
          if (seenIds.has(row.id)) continue;
          seenIds.add(row.id);
          candidates.push({
            trackId: row.id,
            primaryArtistId: row.primary_artist_id,
            isFromSeedAlbum: false,
            bpm: null,
            musicalKey: null,
            musicalScale: null,
            embedding: [],
            hasFeatures: false,
          });
        }
      }

      const scored: Array<{
        trackId: string;
        primaryArtistId: string | null;
        similarityScore: number;
        matchReasons: string[];
      }> = [];

      for (const candidate of candidates) {
        const reasons: string[] = [];
        let score = candidate.isFromSeedAlbum ? 0.82 : 0.65;

        if (
          candidate.hasFeatures &&
          centroid.length > 0 &&
          candidate.embedding.length > 0
        ) {
          const embedSim = computeCosineSimilarity(
            centroid,
            candidate.embedding,
          );
          let bonus = candidate.isFromSeedAlbum ? 0.04 : 0.06;

          if (avgBpm !== null && candidate.bpm !== null) {
            if (Math.abs(avgBpm - candidate.bpm) <= 10) {
              bonus += 0.05;
              reasons.push(
                `Matches album tempo (~${String(Math.round(candidate.bpm))} BPM)`,
              );
            }
          }
          const keyCheck = areKeysHarmonicallyCompatible(
            dominantKey,
            dominantScale,
            candidate.musicalKey,
            candidate.musicalScale,
          );
          if (keyCheck.compatible && keyCheck.reason) {
            bonus += 0.04;
            reasons.push(keyCheck.reason);
          }
          if (candidate.isFromSeedAlbum) {
            reasons.unshift(`From seed album "${seedAlbum.title}"`);
          } else if (reasons.length === 0) {
            reasons.push(`Matches "${seedAlbum.title}" acoustic centroid`);
          }

          score = Number(Math.min(1, embedSim * 0.85 + bonus).toFixed(4));
        } else {
          reasons.push(
            candidate.isFromSeedAlbum
              ? `From seed album "${seedAlbum.title}"`
              : 'Album radio companion',
          );
        }

        scored.push({
          trackId: candidate.trackId,
          primaryArtistId: candidate.primaryArtistId,
          similarityScore: score,
          matchReasons: reasons,
        });
      }

      scored.sort((a, b) => b.similarityScore - a.similarityScore);
      const interleaved = interleaveByArtistId(scored, clampedLimit, null);

      const missingIds = interleaved
        .map((it) => it.trackId)
        .filter((id) => !albumTrackById.has(id));
      const externalTrackById = catalog.getActiveEnabledTracksByIds(missingIds);

      const items: RadioTrackItem[] = [];
      for (const entry of interleaved) {
        const track =
          albumTrackById.get(entry.trackId) ??
          externalTrackById.get(entry.trackId);
        if (!track) continue;
        items.push({
          track,
          similarityScore: entry.similarityScore,
          matchReasons: entry.matchReasons,
        });
      }

      return {
        seedAlbum,
        items,
      };
    },

    buildMix(rawRequest: BuildMixRequest): BuildMixResponse {
      const req = BuildMixRequestSchema.parse(rawRequest);
      const seedTrackMap = new Map<string, Track>();
      for (const albumId of req.albumIds) {
        for (const t of catalog.listTracksForAlbum(albumId)) {
          seedTrackMap.set(t.id, t);
        }
      }
      for (const artistId of req.artistIds) {
        for (const t of catalog.listTracksForArtist(artistId)) {
          seedTrackMap.set(t.id, t);
        }
      }

      const seedTracks = Array.from(seedTrackMap.values());
      const targetTotal = Math.max(1, Math.min(100, req.limit));

      const nonSeedCandidateRows = stmtCache
        .prepare<
          [number],
          {
            track_id: string;
            musical_key: MusicalKey | null;
            musical_scale: MusicalScale | null;
            danceability: number | null;
            energy: number | null;
            embedding_json: string | null;
          }
        >(
          `SELECT
             t.id AS track_id,
             taf.musical_key,
             taf.musical_scale,
             taf.danceability,
             taf.energy,
             taf.embedding_json
           FROM tracks t
           JOIN libraries l ON l.id = t.library_id
           LEFT JOIN track_audio_features taf
             ON taf.track_id = t.id AND taf.status = 'completed'
           WHERE t.deleted_at IS NULL
             AND l.is_enabled = 1
           ORDER BY CASE WHEN taf.track_id IS NOT NULL THEN 0 ELSE 1 END ASC, t.created_at DESC
           LIMIT ?`,
        )
        .all(500 + seedTracks.length)
        .filter((r) => !seedTrackMap.has(r.track_id));

      const targetDiscoveryCount = Math.min(
        nonSeedCandidateRows.length,
        Math.round(targetTotal * req.discoveryRatio),
      );
      const targetSeedCount = Math.max(
        0,
        Math.min(seedTracks.length, targetTotal - targetDiscoveryCount),
      );

      const selectedSeeds = seedTracks.slice(
        0,
        Math.max(targetSeedCount, Math.min(seedTracks.length, targetTotal)),
      );

      const seedFeaturesMap = audioFeatures.getByTrackIds(
        selectedSeeds.map((t) => t.id),
      );

      interface MixFeatureMeta {
        musicalKey: MusicalKey | null;
        musicalScale: MusicalScale | null;
        danceability: number | null;
        energy: number | null;
        embedding: number[];
      }

      const featureMetaByTrackId = new Map<string, MixFeatureMeta>();
      for (const [trackId, feat] of seedFeaturesMap) {
        if (feat.status === 'completed') {
          featureMetaByTrackId.set(trackId, {
            musicalKey: feat.musicalKey,
            musicalScale: feat.musicalScale,
            danceability: feat.danceability,
            energy: feat.energy,
            embedding: feat.embedding,
          });
        }
      }

      const seedEmbeddings = selectedSeeds
        .map((t) => featureMetaByTrackId.get(t.id)?.embedding)
        .filter((e): e is number[] => Array.isArray(e) && e.length > 0);
      const centroid = computeAverageEmbedding(seedEmbeddings);

      const scoredDiscovery: Array<{
        trackId: string;
        score: number;
        reason: string;
        meta: MixFeatureMeta | null;
      }> = [];

      if (targetDiscoveryCount > 0 && nonSeedCandidateRows.length > 0) {
        for (const candidate of nonSeedCandidateRows) {
          const embedding = candidate.embedding_json
            ? parseEmbeddingJson(candidate.embedding_json)
            : [];
          const hasFeat = candidate.embedding_json !== null;
          const meta: MixFeatureMeta | null = hasFeat
            ? {
                musicalKey: candidate.musical_key,
                musicalScale: candidate.musical_scale,
                danceability: candidate.danceability,
                energy: candidate.energy,
                embedding,
              }
            : null;

          if (meta && centroid.length > 0 && embedding.length > 0) {
            const sim = computeCosineSimilarity(centroid, embedding);
            scoredDiscovery.push({
              trackId: candidate.track_id,
              score: sim,
              reason: `Discovery match (${String(Math.round(sim * 100))}% similarity to mix profile)`,
              meta,
            });
          } else {
            scoredDiscovery.push({
              trackId: candidate.track_id,
              score: 0.5,
              reason: 'Discovery catalog blend',
              meta,
            });
          }
        }
        scoredDiscovery.sort((a, b) => b.score - a.score);
      }

      const pickedDiscovery = scoredDiscovery.slice(0, targetDiscoveryCount);
      const discoveryTracksById = catalog.getActiveEnabledTracksByIds(
        pickedDiscovery.map((d) => d.trackId),
      );
      for (const d of pickedDiscovery) {
        if (d.meta) {
          featureMetaByTrackId.set(d.trackId, d.meta);
        }
      }

      const hydratedDiscoveryItems: BuildMixItem[] = [];
      for (const d of pickedDiscovery) {
        const track = discoveryTracksById.get(d.trackId);
        if (track) {
          hydratedDiscoveryItems.push({
            track,
            source: 'discovery',
            reason: d.reason,
          });
        }
      }

      const combinedPool: BuildMixItem[] = [
        ...selectedSeeds
          .slice(0, targetTotal - hydratedDiscoveryItems.length)
          .map((track): BuildMixItem => ({
            track,
            source: 'seed',
            reason: 'Selected artist/album seed',
          })),
        ...hydratedDiscoveryItems,
      ];

      if (combinedPool.length <= 1) {
        return {
          orderMode: req.orderMode,
          discoveryRatio: req.discoveryRatio,
          items: combinedPool,
        };
      }

      if (req.orderMode === 'high_energy') {
        combinedPool.sort((a, b) => {
          const fa = featureMetaByTrackId.get(a.track.id);
          const fb = featureMetaByTrackId.get(b.track.id);
          const scoreA = (fa?.energy ?? 0.5) + (fa?.danceability ?? 0.5);
          const scoreB = (fb?.energy ?? 0.5) + (fb?.danceability ?? 0.5);
          return scoreB - scoreA;
        });
        return {
          orderMode: req.orderMode,
          discoveryRatio: req.discoveryRatio,
          items: combinedPool.slice(0, targetTotal),
        };
      }

      if (req.orderMode === 'interleaved') {
        const buckets = new Map<string, BuildMixItem[]>();
        for (const item of combinedPool) {
          const key =
            item.track.primaryArtistId ?? item.track.albumId ?? item.track.id;
          const list = buckets.get(key) ?? [];
          list.push(item);
          buckets.set(key, list);
        }
        const ordered: BuildMixItem[] = [];
        const keys = Array.from(buckets.keys());
        let added = true;
        while (added && ordered.length < targetTotal) {
          added = false;
          for (const key of keys) {
            const list = buckets.get(key);
            const nextItem = list?.shift();
            if (nextItem) {
              ordered.push(nextItem);
              added = true;
              if (ordered.length >= targetTotal) break;
            }
          }
        }
        return {
          orderMode: req.orderMode,
          discoveryRatio: req.discoveryRatio,
          items: ordered,
        };
      }

      // Default: 'harmonic_flow' — greedy nearest-neighbor transition chain
      const remaining = [...combinedPool];
      const first = remaining.shift();
      const ordered: BuildMixItem[] = first ? [first] : [];

      while (remaining.length > 0 && ordered.length < targetTotal) {
        const current = ordered[ordered.length - 1];
        const currentFeat = current
          ? featureMetaByTrackId.get(current.track.id)
          : undefined;
        let bestIdx = 0;
        let bestTransitionScore = -1;

        for (let i = 0; i < remaining.length; i++) {
          const cand = remaining[i];
          if (!cand) continue;
          const candFeat = featureMetaByTrackId.get(cand.track.id);
          let score = 0.5;
          if (currentFeat && candFeat) {
            score = computeCosineSimilarity(
              currentFeat.embedding,
              candFeat.embedding,
            );
            const keyCompat = areKeysHarmonicallyCompatible(
              currentFeat.musicalKey,
              currentFeat.musicalScale,
              candFeat.musicalKey,
              candFeat.musicalScale,
            );
            if (keyCompat.compatible) {
              score += 0.08;
            }
          }
          // Prefer artist alternation on consecutive tracks
          if (
            current &&
            cand.track.primaryArtistId !== current.track.primaryArtistId
          ) {
            score += 0.05;
          }
          if (score > bestTransitionScore) {
            bestTransitionScore = score;
            bestIdx = i;
          }
        }

        const [picked] = remaining.splice(bestIdx, 1);
        if (picked) {
          if (ordered.length > 0) {
            const prev = ordered[ordered.length - 1];
            const prevFeat = prev
              ? featureMetaByTrackId.get(prev.track.id)
              : undefined;
            const pickedFeat = featureMetaByTrackId.get(picked.track.id);
            if (prevFeat && pickedFeat) {
              const keyCompat = areKeysHarmonicallyCompatible(
                prevFeat.musicalKey,
                prevFeat.musicalScale,
                pickedFeat.musicalKey,
                pickedFeat.musicalScale,
              );
              if (keyCompat.compatible && keyCompat.reason) {
                picked.reason = `${picked.reason} · ${keyCompat.reason}`;
              }
            }
          }
          ordered.push(picked);
        }
      }

      return {
        orderMode: req.orderMode,
        discoveryRatio: req.discoveryRatio,
        items: ordered,
      };
    },

    findSimilarArtists(
      artistId: string,
      limit = 10,
      allowedLibraryIds?: readonly string[] | null,
    ): SimilarArtistsResponse {
      const seedArtist = catalog.getArtistById(artistId);
      if (!catalog.hasActiveEnabledTracksForArtist(artistId)) {
        throw new NotFoundError('Diesen Künstler gibt es nicht mehr.');
      }
      const clampedLimit = Math.max(1, Math.min(50, limit));

      const allowedFrag = buildAllowedLibrariesFragment(
        't.library_id',
        allowedLibraryIds,
      );
      const artistTracksSql = `
             SELECT t.primary_artist_id AS artist_id, t.id AS track_id
             FROM tracks t
             JOIN libraries l ON l.id = t.library_id
             WHERE t.deleted_at IS NULL
               AND l.is_enabled = 1
               AND t.primary_artist_id IS NOT NULL${allowedFrag.sql}
             UNION
             SELECT ta.artist_id AS artist_id, t.id AS track_id
             FROM track_artists ta
             JOIN tracks t ON t.id = ta.track_id
             JOIN libraries l ON l.id = t.library_id
             WHERE t.deleted_at IS NULL
               AND l.is_enabled = 1${allowedFrag.sql}`;
      const artistTracksParams = [...allowedFrag.params, ...allowedFrag.params];

      const embeddingRows = stmtCache
        .prepare<
          string[],
          { artist_id: string; track_id: string; updated_at: string }
        >(
          `SELECT rel.artist_id, rel.track_id, taf.updated_at
           FROM (${artistTracksSql}) rel
           JOIN track_audio_features taf
             ON taf.track_id = rel.track_id AND taf.status = 'completed'`,
        )
        .all(...artistTracksParams);
      const embeddings = embeddingCache.load(embeddingRows);

      const vectorsByArtist = new Map<string, number[][]>();
      for (const row of embeddingRows) {
        const vec = embeddings.get(row.track_id) ?? [];
        if (vec.length === 0) continue;
        const list = vectorsByArtist.get(row.artist_id) ?? [];
        list.push(vec);
        vectorsByArtist.set(row.artist_id, list);
      }

      const centroidByArtist = new Map<string, number[]>();
      for (const [aid, vectors] of vectorsByArtist) {
        const avg = computeAverageEmbedding(vectors);
        if (avg.length > 0) {
          centroidByArtist.set(aid, avg);
        }
      }

      const genreRows = stmtCache
        .prepare<string[], { artist_id: string; genre_name: string }>(
          `SELECT DISTINCT rel.artist_id, g.name AS genre_name
           FROM (${artistTracksSql}) rel
           JOIN track_genres tg ON tg.track_id = rel.track_id
           JOIN genres g ON g.id = tg.genre_id`,
        )
        .all(...artistTracksParams);

      const genresByArtist = new Map<string, Map<string, string>>();
      for (const row of genreRows) {
        let gMap = genresByArtist.get(row.artist_id);
        if (!gMap) {
          gMap = new Map<string, string>();
          genresByArtist.set(row.artist_id, gMap);
        }
        gMap.set(row.genre_name.toLowerCase(), row.genre_name);
      }

      const seedCentroid = centroidByArtist.get(artistId) ?? [];
      const seedGenres =
        genresByArtist.get(artistId) ?? new Map<string, string>();

      const candidateArtistIds = new Set<string>();
      for (const aid of centroidByArtist.keys()) {
        if (aid !== artistId) candidateArtistIds.add(aid);
      }
      for (const aid of genresByArtist.keys()) {
        if (aid !== artistId) candidateArtistIds.add(aid);
      }

      const scored: Array<{
        artistId: string;
        similarityScore: number;
        sharedGenres: string[];
      }> = [];

      for (const candId of candidateArtistIds) {
        const candCentroid = centroidByArtist.get(candId) ?? [];
        const candGenres =
          genresByArtist.get(candId) ?? new Map<string, string>();

        const sharedGenres: string[] = [];
        for (const [lower, displayName] of seedGenres) {
          if (candGenres.has(lower)) {
            sharedGenres.push(displayName);
          }
        }

        const hasBothEmbeddings =
          seedCentroid.length > 0 && candCentroid.length > 0;
        const embedSim = hasBothEmbeddings
          ? computeCosineSimilarity(seedCentroid, candCentroid)
          : 0;

        const unionSize = new Set([...seedGenres.keys(), ...candGenres.keys()])
          .size;
        const genreSim = unionSize > 0 ? sharedGenres.length / unionSize : 0;

        if (!hasBothEmbeddings && sharedGenres.length === 0) {
          continue;
        }

        const rawScore = hasBothEmbeddings
          ? seedGenres.size > 0
            ? embedSim * 0.85 + genreSim * 0.15
            : embedSim
          : 0.35 + genreSim * 0.55;

        scored.push({
          artistId: candId,
          similarityScore: Number(Math.min(1, rawScore).toFixed(4)),
          sharedGenres: sharedGenres.sort((a, b) => a.localeCompare(b)),
        });
      }

      scored.sort(
        (a, b) =>
          b.similarityScore - a.similarityScore ||
          b.sharedGenres.length - a.sharedGenres.length ||
          a.artistId.localeCompare(b.artistId),
      );

      const topK = scored.slice(0, clampedLimit);
      const topIds = topK.map((s) => s.artistId);
      const artistsById = catalog.getArtistsByIds(topIds);
      const countsMap = catalog.getArtistCountsMap(topIds);

      const items: SimilarArtistItem[] = [];
      for (const entry of topK) {
        const artist = artistsById.get(entry.artistId);
        if (!artist) continue;
        const counts = countsMap[entry.artistId] ?? {
          albumCount: 0,
          trackCount: 0,
        };
        items.push({
          artist,
          similarityScore: entry.similarityScore,
          sharedGenres: entry.sharedGenres,
          albumCount: counts.albumCount,
          trackCount: counts.trackCount,
        });
      }

      return {
        seedArtist,
        items,
      };
    },

    buildArtistRadio(artistId: string, limit = 25): ArtistRadioResponse {
      const seedArtist = catalog.getArtistById(artistId);
      if (!catalog.hasActiveEnabledTracksForArtist(artistId)) {
        throw new NotFoundError('Diesen Künstler gibt es nicht mehr.');
      }
      const clampedLimit = Math.max(1, Math.min(100, limit));

      const artistTracks = catalog.listTracksForArtist(artistId);
      const artistTrackById = new Map<string, Track>();
      for (const t of artistTracks) {
        artistTrackById.set(t.id, t);
      }

      const artistFeaturesMap = audioFeatures.getByTrackIds(
        artistTracks.map((t) => t.id),
      );
      const centroid = computeAverageEmbedding(
        artistTracks
          .map((t) => artistFeaturesMap.get(t.id))
          .filter(
            (f): f is TrackAudioFeatures =>
              f !== undefined &&
              f.status === 'completed' &&
              f.embedding.length > 0,
          )
          .map((f) => f.embedding),
      );

      const candidateRows = stmtCache
        .prepare<
          [],
          {
            track_id: string;
            primary_artist_id: string | null;
            embedding_json: string | null;
          }
        >(
          `SELECT
             t.id AS track_id,
             t.primary_artist_id,
             taf.embedding_json
           FROM tracks t
           JOIN libraries l ON l.id = t.library_id
           LEFT JOIN track_audio_features taf
             ON taf.track_id = t.id AND taf.status = 'completed'
           WHERE t.deleted_at IS NULL
             AND l.is_enabled = 1
           ORDER BY CASE WHEN taf.track_id IS NOT NULL THEN 0 ELSE 1 END ASC, t.created_at DESC
           LIMIT 500`,
        )
        .all();

      const seenIds = new Set<string>();
      const scored: Array<{
        trackId: string;
        primaryArtistId: string | null;
        similarityScore: number;
        matchReasons: string[];
      }> = [];

      for (const t of artistTracks) {
        seenIds.add(t.id);
        const feat = artistFeaturesMap.get(t.id);
        let score = 0.88;
        if (
          feat &&
          feat.status === 'completed' &&
          centroid.length > 0 &&
          feat.embedding.length > 0
        ) {
          const sim = computeCosineSimilarity(centroid, feat.embedding);
          score = Number(Math.min(1, sim * 0.8 + 0.16).toFixed(4));
        }
        scored.push({
          trackId: t.id,
          primaryArtistId: t.primaryArtistId,
          similarityScore: score,
          matchReasons: [`Track by ${seedArtist.name}`],
        });
      }

      for (const row of candidateRows) {
        if (seenIds.has(row.track_id)) continue;
        seenIds.add(row.track_id);
        const embedding = row.embedding_json
          ? parseEmbeddingJson(row.embedding_json)
          : [];
        if (centroid.length > 0 && embedding.length > 0) {
          const sim = computeCosineSimilarity(centroid, embedding);
          scored.push({
            trackId: row.track_id,
            primaryArtistId: row.primary_artist_id,
            similarityScore: Number(Math.min(1, sim * 0.88).toFixed(4)),
            matchReasons: [`Similar acoustic profile to ${seedArtist.name}`],
          });
        } else {
          scored.push({
            trackId: row.track_id,
            primaryArtistId: row.primary_artist_id,
            similarityScore: 0.55,
            matchReasons: ['Artist radio catalog blend'],
          });
        }
      }

      scored.sort((a, b) => b.similarityScore - a.similarityScore);
      const interleaved = interleaveByArtistId(scored, clampedLimit, null);

      const missingIds = interleaved
        .map((it) => it.trackId)
        .filter((id) => !artistTrackById.has(id));
      const externalTracksById =
        catalog.getActiveEnabledTracksByIds(missingIds);

      const items: RadioTrackItem[] = [];
      for (const entry of interleaved) {
        const track =
          artistTrackById.get(entry.trackId) ??
          externalTracksById.get(entry.trackId);
        if (!track) continue;
        items.push({
          track,
          similarityScore: entry.similarityScore,
          matchReasons: entry.matchReasons,
        });
      }

      return {
        seedArtist,
        items,
      };
    },

    buildGenreRadio(genreId: string, limit = 25): GenreRadioResponse {
      const seedGenre = stmtCache
        .prepare<[string, string], Genre>(
          'SELECT id, name FROM genres WHERE id = ? OR LOWER(name) = LOWER(?) LIMIT 1',
        )
        .get(genreId, genreId);
      if (!seedGenre) {
        throw new NotFoundError('Dieses Genre gibt es nicht mehr.');
      }

      const clampedLimit = Math.max(1, Math.min(100, limit));
      const candidateRows = stmtCache
        .prepare<
          [string],
          {
            track_id: string;
            primary_artist_id: string | null;
            embedding_json: string | null;
          }
        >(
          `SELECT
             t.id AS track_id,
             t.primary_artist_id,
             taf.embedding_json
           FROM track_genres tg
           JOIN tracks t ON t.id = tg.track_id
           JOIN libraries l ON l.id = t.library_id
           LEFT JOIN track_audio_features taf
             ON taf.track_id = t.id AND taf.status = 'completed'
           WHERE tg.genre_id = ?
             AND t.deleted_at IS NULL
             AND l.is_enabled = 1
           ORDER BY t.created_at DESC
           LIMIT 500`,
        )
        .all(seedGenre.id);

      const embeddings: number[][] = [];
      const parsedRows = candidateRows.map((row) => {
        const embedding = row.embedding_json
          ? parseEmbeddingJson(row.embedding_json)
          : [];
        if (embedding.length > 0) {
          embeddings.push(embedding);
        }
        return {
          trackId: row.track_id,
          primaryArtistId: row.primary_artist_id,
          embedding,
        };
      });

      const centroid = computeAverageEmbedding(embeddings);
      const scored = parsedRows.map((row) => {
        const score =
          centroid.length > 0 && row.embedding.length > 0
            ? Number(
                Math.min(
                  1,
                  computeCosineSimilarity(centroid, row.embedding) * 0.85 +
                    0.12,
                ).toFixed(4),
              )
            : 0.78;
        return {
          trackId: row.trackId,
          primaryArtistId: row.primaryArtistId,
          similarityScore: score,
          matchReasons: [`Genre: ${seedGenre.name}`],
        };
      });

      scored.sort((a, b) => b.similarityScore - a.similarityScore);
      const interleaved = interleaveByArtistId(scored, clampedLimit, null);
      const tracksById = catalog.getActiveEnabledTracksByIds(
        interleaved.map((it) => it.trackId),
      );

      const items: RadioTrackItem[] = [];
      for (const entry of interleaved) {
        const track = tracksById.get(entry.trackId);
        if (!track) continue;
        items.push({
          track,
          similarityScore: entry.similarityScore,
          matchReasons: entry.matchReasons,
        });
      }

      return {
        seedGenre,
        items,
      };
    },

    buildDecadeRadio(decade: number, limit = 25): DecadeRadioResponse {
      if (!Number.isFinite(decade)) {
        throw new ValidationError('Dieses Jahrzehnt ist ungültig.');
      }
      const normalizedDecade = Math.floor(decade / 10) * 10;
      if (normalizedDecade < 1800 || normalizedDecade > 2100) {
        throw new ValidationError(
          'Das Jahrzehnt muss zwischen 1800 und 2100 liegen.',
        );
      }
      const startYear = normalizedDecade;
      const endYear = normalizedDecade + 9;
      const clampedLimit = Math.max(1, Math.min(100, limit));

      const candidateRows = stmtCache
        .prepare<
          [number, number],
          {
            track_id: string;
            primary_artist_id: string | null;
            release_year: number;
            embedding_json: string | null;
          }
        >(
          `SELECT
             t.id AS track_id,
             t.primary_artist_id,
             al.release_year,
             taf.embedding_json
           FROM tracks t
           JOIN libraries l ON l.id = t.library_id
           JOIN albums al ON al.id = t.album_id
           LEFT JOIN track_audio_features taf
             ON taf.track_id = t.id AND taf.status = 'completed'
           WHERE t.deleted_at IS NULL
             AND l.is_enabled = 1
             AND al.release_year BETWEEN ? AND ?
           ORDER BY al.release_year ASC, t.created_at DESC
           LIMIT 500`,
        )
        .all(startYear, endYear);

      const embeddings: number[][] = [];
      const parsedRows = candidateRows.map((row) => {
        const embedding = row.embedding_json
          ? parseEmbeddingJson(row.embedding_json)
          : [];
        if (embedding.length > 0) {
          embeddings.push(embedding);
        }
        return {
          trackId: row.track_id,
          primaryArtistId: row.primary_artist_id,
          releaseYear: row.release_year,
          embedding,
        };
      });

      const centroid = computeAverageEmbedding(embeddings);
      const scored = parsedRows.map((row) => {
        const score =
          centroid.length > 0 && row.embedding.length > 0
            ? Number(
                Math.min(
                  1,
                  computeCosineSimilarity(centroid, row.embedding) * 0.85 +
                    0.12,
                ).toFixed(4),
              )
            : 0.8;
        return {
          trackId: row.trackId,
          primaryArtistId: row.primaryArtistId,
          similarityScore: score,
          matchReasons: [
            `From the ${String(normalizedDecade)}s (${String(row.releaseYear)})`,
          ],
        };
      });

      scored.sort((a, b) => b.similarityScore - a.similarityScore);
      const interleaved = interleaveByArtistId(scored, clampedLimit, null);
      const tracksById = catalog.getActiveEnabledTracksByIds(
        interleaved.map((it) => it.trackId),
      );

      const items: RadioTrackItem[] = [];
      for (const entry of interleaved) {
        const track = tracksById.get(entry.trackId);
        if (!track) continue;
        items.push({
          track,
          similarityScore: entry.similarityScore,
          matchReasons: entry.matchReasons,
        });
      }

      return {
        decade: normalizedDecade,
        items,
      };
    },

    buildSonicJourney(
      startTrackId: string,
      endTrackId: string,
      steps = 10,
    ): SonicJourneyResponse {
      const startTrack = catalog.getActiveEnabledTrackById(startTrackId);
      const endTrack = catalog.getActiveEnabledTrackById(endTrackId);
      const clampedSteps = Math.max(2, Math.min(30, Math.round(steps)));

      if (startTrack.id === endTrack.id) {
        return {
          startTrack,
          endTrack,
          items: [
            {
              track: startTrack,
              similarityScore: 1,
              matchReasons: ['Journey start & destination'],
            },
          ],
        };
      }

      const startFeat = audioFeatures.getByTrackId(startTrack.id);
      const endFeat = audioFeatures.getByTrackId(endTrack.id);
      const hasAnalyzedEndpoints =
        startFeat?.status === 'completed' &&
        endFeat?.status === 'completed' &&
        startFeat.embedding.length > 0 &&
        endFeat.embedding.length > 0 &&
        startFeat.embedding.length === endFeat.embedding.length;

      const intermediateCount = clampedSteps - 2;
      const intermediatePicked: Array<{
        trackId: string;
        similarityScore: number;
        matchReasons: string[];
      }> = [];

      if (hasAnalyzedEndpoints && intermediateCount > 0) {
        const candidateRows = stmtCache
          .prepare<
            [string, string],
            { track_id: string; embedding_json: string }
          >(
            `SELECT taf.track_id, taf.embedding_json
             FROM track_audio_features taf
             JOIN tracks t ON t.id = taf.track_id
             JOIN libraries l ON l.id = t.library_id
             WHERE taf.status = 'completed'
               AND t.deleted_at IS NULL
               AND l.is_enabled = 1
               AND taf.track_id != ?
               AND taf.track_id != ?`,
          )
          .all(startTrack.id, endTrack.id);

        const candidates = candidateRows
          .map((r) => ({
            trackId: r.track_id,
            embedding: parseEmbeddingJson(r.embedding_json),
          }))
          .filter((c) => c.embedding.length === startFeat.embedding.length);

        const visited = new Set<string>([startTrack.id, endTrack.id]);
        const dim = startFeat.embedding.length;

        for (let step = 1; step <= intermediateCount; step += 1) {
          const alpha = step / (clampedSteps - 1);
          const rawTarget = new Array<number>(dim);
          let normSq = 0;
          for (let d = 0; d < dim; d += 1) {
            const val =
              (1 - alpha) * (startFeat.embedding[d] ?? 0) +
              alpha * (endFeat.embedding[d] ?? 0);
            rawTarget[d] = val;
            normSq += val * val;
          }
          const norm = Math.sqrt(normSq);
          const targetVec =
            norm > 1e-12 ? rawTarget.map((v) => v / norm) : rawTarget;

          let bestCand: { trackId: string; score: number } | null = null;
          for (const cand of candidates) {
            if (visited.has(cand.trackId)) continue;
            const score = computeCosineSimilarity(targetVec, cand.embedding);
            if (!bestCand || score > bestCand.score) {
              bestCand = { trackId: cand.trackId, score };
            }
          }

          if (!bestCand) break;
          visited.add(bestCand.trackId);
          intermediatePicked.push({
            trackId: bestCand.trackId,
            similarityScore: Number(bestCand.score.toFixed(4)),
            matchReasons: [
              `Sonic bridge (${String(Math.round(alpha * 100))}% toward destination)`,
            ],
          });
        }
      } else if (intermediateCount > 0) {
        const fallbackRows = stmtCache
          .prepare<[string, string, string, string, number], { id: string }>(
            `SELECT t.id
             FROM tracks t
             JOIN libraries l ON l.id = t.library_id
             WHERE t.deleted_at IS NULL
               AND l.is_enabled = 1
               AND t.id != ?
               AND t.id != ?
             ORDER BY CASE
               WHEN t.primary_artist_id IN (?, ?) THEN 0
               ELSE 1
             END ASC, t.created_at DESC
             LIMIT ?`,
          )
          .all(
            startTrack.id,
            endTrack.id,
            startTrack.primaryArtistId ?? '',
            endTrack.primaryArtistId ?? '',
            intermediateCount,
          );

        fallbackRows.forEach((row, idx) => {
          const alpha = (idx + 1) / (fallbackRows.length + 1);
          intermediatePicked.push({
            trackId: row.id,
            similarityScore: Number(
              (0.7 - Math.abs(0.5 - alpha) * 0.2).toFixed(4),
            ),
            matchReasons: ['Catalog sonic journey fallback'],
          });
        });
      }

      const intermediateTracksById = catalog.getActiveEnabledTracksByIds(
        intermediatePicked.map((p) => p.trackId),
      );

      const items: RadioTrackItem[] = [
        {
          track: startTrack,
          similarityScore: 1,
          matchReasons: ['Journey start'],
        },
      ];
      for (const picked of intermediatePicked) {
        const track = intermediateTracksById.get(picked.trackId);
        if (track) {
          items.push({
            track,
            similarityScore: picked.similarityScore,
            matchReasons: picked.matchReasons,
          });
        }
      }
      items.push({
        track: endTrack,
        similarityScore: 1,
        matchReasons: ['Journey destination'],
      });

      return {
        startTrack,
        endTrack,
        items,
      };
    },

    getDiscoveryHubs(
      userId: string,
      libraryId?: string,
      allowedLibraryIds?: readonly string[] | null,
    ): DiscoveryHubsResponse {
      const recentlyAddedAlbums = catalog.listAlbums({
        libraryId,
        allowedLibraryIds,
        sortBy: 'recent',
        limit: 12,
      });

      const allowedLibFrag = buildAllowedLibrariesFragment(
        't.library_id',
        allowedLibraryIds,
      );
      const libFilter = `${libraryId ? ' AND t.library_id = ?' : ''}${allowedLibFrag.sql}`;
      const libFilterParams: string[] = [
        ...(libraryId ? [libraryId] : []),
        ...allowedLibFrag.params,
      ];

      // Condense the history to one row per track before joining the tracks.
      const playsPerTrack = `WITH plays AS MATERIALIZED (
        SELECT
          track_id,
          COUNT(*) AS play_count,
          MAX(played_at) AS last_played_at
        FROM play_history
        WHERE user_id = ?
        GROUP BY track_id
      )`;

      const mostPlayedRows = db
        .prepare<string[], TrackRow>(
          `${playsPerTrack}
           SELECT t.*
           FROM (
             SELECT p.track_id, p.play_count, p.last_played_at
             FROM plays p
             JOIN tracks t ON t.id = p.track_id
             JOIN libraries l ON l.id = t.library_id
             WHERE t.deleted_at IS NULL
               AND l.is_enabled = 1${libFilter}
             ORDER BY p.play_count DESC, p.last_played_at DESC
             LIMIT 12
           ) top
           JOIN tracks t ON t.id = top.track_id
           ORDER BY top.play_count DESC, top.last_played_at DESC`,
        )
        .all(userId, ...libFilterParams);
      const mostPlayedTracks = mostPlayedRows.map(mapTrackRow);

      const staleThresholdIso = new Date(
        Date.now() - 14 * 86_400_000,
      ).toISOString();
      const forgottenRows = db
        .prepare<string[], TrackRow>(
          `${playsPerTrack}
           SELECT t.*
           FROM (
             SELECT p.track_id, p.play_count, p.last_played_at
             FROM plays p
             JOIN tracks t ON t.id = p.track_id
             JOIN libraries l ON l.id = t.library_id
             WHERE t.deleted_at IS NULL
               AND l.is_enabled = 1${libFilter}
               AND p.last_played_at < ?
             ORDER BY p.last_played_at ASC, p.play_count DESC
             LIMIT 12
           ) top
           JOIN tracks t ON t.id = top.track_id
           ORDER BY top.last_played_at ASC, top.play_count DESC`,
        )
        .all(userId, ...libFilterParams, staleThresholdIso);

      const forgottenGems = forgottenRows.map(mapTrackRow);
      if (forgottenGems.length < 12) {
        const excludeIds = new Set<string>([
          ...mostPlayedTracks.map((t) => t.id),
          ...forgottenGems.map((t) => t.id),
        ]);
        const unplayedRows = db
          .prepare<string[], TrackRow>(
            `SELECT t.*
             FROM tracks t
             JOIN libraries l ON l.id = t.library_id
             WHERE t.deleted_at IS NULL
               AND l.is_enabled = 1${libFilter}
               AND NOT EXISTS (
                 SELECT 1 FROM play_history ph
                 WHERE ph.user_id = ? AND ph.track_id = t.id
               )
             ORDER BY t.created_at ASC
             LIMIT 24`,
          )
          .all(...libFilterParams, userId);
        for (const row of unplayedRows) {
          if (forgottenGems.length >= 12) break;
          if (!excludeIds.has(row.id)) {
            excludeIds.add(row.id);
            forgottenGems.push(mapTrackRow(row));
          }
        }
      }

      const moodDefinitions: Array<{
        id: string;
        label: string;
        description: string;
        whereSql: string;
        rankSql: string;
      }> = [
        {
          id: 'energetic',
          label: 'Energiegeladen & Tanzbar',
          description: 'Hohe Energie und treibender Rhythmus',
          whereSql: 'taf.energy >= 0.68 AND taf.danceability >= 0.58',
          rankSql: 'taf.energy + taf.danceability',
        },
        {
          id: 'chill',
          label: 'Ruhig & Entspannt',
          description: 'Sanfte Akustik und niedrige Intensität',
          whereSql: 'taf.energy <= 0.45',
          rankSql: '-taf.energy',
        },
        {
          id: 'upbeat',
          label: 'Positiv & Hell',
          description: 'Fröhliche Stimmung und hohe Valenz',
          whereSql: 'taf.valence >= 0.65',
          rankSql: 'taf.valence',
        },
        {
          id: 'melancholic',
          label: 'Tiefgründig & Melancholisch',
          description: 'Ruhige, nachdenkliche Klangfarben',
          whereSql: 'taf.valence <= 0.35',
          rankSql: '-taf.valence',
        },
      ];

      const moodHubs: DiscoveryMoodHub[] = [];
      for (const mood of moodDefinitions) {
        const countRow = db
          .prepare<string[], { cnt: number }>(
            `SELECT COUNT(*) AS cnt
             FROM tracks t
             JOIN libraries l ON l.id = t.library_id
             JOIN track_audio_features taf ON taf.track_id = t.id
             WHERE t.deleted_at IS NULL
               AND l.is_enabled = 1
               AND taf.status = 'completed'
               AND ${mood.whereSql}${libFilter}`,
          )
          .get(...libFilterParams);
        const trackCount = countRow?.cnt ?? 0;
        if (trackCount === 0) continue;

        const moodTrackRows = db
          .prepare<string[], TrackRow>(
            `SELECT t.*
             FROM (
               SELECT t.id, ${mood.rankSql} AS mood_rank
               FROM tracks t
               JOIN libraries l ON l.id = t.library_id
               JOIN track_audio_features taf ON taf.track_id = t.id
               WHERE t.deleted_at IS NULL
                 AND l.is_enabled = 1
                 AND taf.status = 'completed'
                 AND ${mood.whereSql}${libFilter}
               ORDER BY mood_rank DESC
               LIMIT 10
             ) top
             JOIN tracks t ON t.id = top.id
             ORDER BY top.mood_rank DESC`,
          )
          .all(...libFilterParams);

        moodHubs.push({
          id: mood.id,
          label: mood.label,
          description: mood.description,
          trackCount,
          tracks: moodTrackRows.map(mapTrackRow),
        });
      }

      const decadeRows = db
        .prepare<
          string[],
          { decade: number; album_count: number; track_count: number }
        >(
          `SELECT
             (CAST(al.release_year / 10 AS INTEGER) * 10) AS decade,
             COUNT(*) AS album_count,
             SUM(per_album.track_count) AS track_count
           FROM (
             SELECT t.album_id, COUNT(*) AS track_count
             FROM tracks t
             JOIN libraries l ON l.id = t.library_id
             WHERE t.deleted_at IS NULL
               AND l.is_enabled = 1
               AND t.album_id IS NOT NULL${libFilter}
             GROUP BY t.album_id
           ) per_album
           JOIN albums al ON al.id = per_album.album_id
           WHERE al.release_year BETWEEN 1800 AND 2100
           GROUP BY decade
           ORDER BY decade DESC`,
        )
        .all(...libFilterParams);

      const decades: DiscoveryDecadeHub[] = decadeRows.map((r) => ({
        decade: r.decade,
        label: `${String(r.decade)}s`,
        albumCount: r.album_count,
        trackCount: r.track_count,
      }));

      const genres = catalog.listGenresWithCounts(libraryId, allowedLibraryIds);

      const collectionRows = stmtCache
        .prepare<[string], CollectionRow>(
          `SELECT
             c.*,
             COUNT(ci.id) AS item_count
           FROM collections c
           LEFT JOIN collection_items ci ON ci.collection_id = c.id
           WHERE c.owner_user_id = ? OR c.is_public = 1
           GROUP BY c.id
           ORDER BY c.updated_at DESC, c.created_at DESC
           LIMIT 20`,
        )
        .all(userId);
      const collections: Collection[] = collectionRows.map(mapCollectionRow);

      return {
        recentlyAddedAlbums,
        mostPlayedTracks,
        forgottenGems,
        moodHubs,
        decades,
        genres,
        collections,
      };
    },
  };

  const aiPlaylists = {
    /** Häufigste Genres der freigegebenen Mediatheken; mehr erfährt die KI nicht. */
    listGenreNames(libraryIds: readonly string[] | null = null): string[] {
      const scope = libraryScope(libraryIds);
      return db
        .prepare<string[], { name: string }>(
          `SELECT g.name
           FROM genres g
           INNER JOIN track_genres tg ON tg.genre_id = g.id
           INNER JOIN tracks t ON t.id = tg.track_id AND t.deleted_at IS NULL
           INNER JOIN libraries l ON l.id = t.library_id AND l.is_enabled = 1
           WHERE 1 = 1${scope.sql}
           GROUP BY g.id
           ORDER BY COUNT(tg.track_id) DESC, g.name ASC
           LIMIT 40`,
        )
        .all(...scope.params)
        .map((row) => row.name);
    },

    /** Künstler, deren Name irgendwo im Text vorkommt, längste zuerst. */
    findArtistNamesIn(
      text: string,
      libraryIds: readonly string[] | null = null,
    ): string[] {
      const scope = libraryScope(libraryIds);
      return db
        .prepare<string[], { name: string }>(
          `SELECT ar.name
           FROM artists ar
           WHERE length(ar.normalized_name) >= 2
             AND instr(?, ar.normalized_name) > 0
             AND EXISTS (
               SELECT 1
               FROM tracks t
               INNER JOIN libraries l ON l.id = t.library_id AND l.is_enabled = 1
               WHERE t.primary_artist_id = ar.id
                 AND t.deleted_at IS NULL${scope.sql}
             )
           ORDER BY length(ar.normalized_name) DESC, ar.name ASC
           LIMIT 40`,
        )
        .all(normalizeCatalogKey(text), ...scope.params)
        .map((row) => row.name);
    },

    /**
     * Compact, path-free hints (first genre, year, BPM, energy) for a shortlist of
     * candidate tracks, used when the local LLM re-ranks the candidates.
     */
    getCandidateHints(trackIds: readonly string[]): Map<
      string,
      {
        genre: string | null;
        year: number | null;
        bpm: number | null;
        energy: number | null;
      }
    > {
      const hints = new Map<
        string,
        {
          genre: string | null;
          year: number | null;
          bpm: number | null;
          energy: number | null;
        }
      >();
      const ids = trackIds.slice(0, 200);
      if (ids.length === 0) {
        return hints;
      }
      const rows = db
        .prepare(
          `SELECT
             t.id AS track_id,
             (SELECT g.name
                FROM track_genres tg
                INNER JOIN genres g ON g.id = tg.genre_id
               WHERE tg.track_id = t.id
               ORDER BY g.name ASC
               LIMIT 1) AS genre,
             al.release_year AS year,
             CASE WHEN taf.status = 'completed' THEN taf.bpm END AS bpm,
             CASE WHEN taf.status = 'completed' THEN taf.energy END AS energy
           FROM tracks t
           LEFT JOIN albums al ON al.id = t.album_id
           LEFT JOIN track_audio_features taf ON taf.track_id = t.id
           WHERE t.id IN (${ids.map(() => '?').join(', ')})`,
        )
        .all(...ids) as Array<{
        track_id: string;
        genre: string | null;
        year: number | null;
        bpm: number | null;
        energy: number | null;
      }>;
      for (const row of rows) {
        hints.set(row.track_id, {
          genre: row.genre,
          year: row.year,
          bpm: row.bpm,
          energy: row.energy,
        });
      }
      return hints;
    },

    evaluateRankedQuery(
      userId: string,
      rawQuery: AiRankedLibraryQuery,
    ): Track[] {
      const parsed = AiRankedLibraryQuerySchema.safeParse(rawQuery);
      if (!parsed.success) {
        throw new ValidationError(
          `Invalid AI ranked library query: ${parsed.error.issues
            .map((i) => i.message)
            .join('; ')}`,
        );
      }
      const query = parsed.data;

      const sqlParams: Array<string | number> = [userId, userId, userId];
      const hardWhereClauses: string[] = [
        't.deleted_at IS NULL',
        'l.is_enabled = 1',
      ];

      if (query.yearFrom !== null && query.yearFrom !== undefined) {
        hardWhereClauses.push('COALESCE(al.release_year, 0) >= ?');
        sqlParams.push(query.yearFrom);
      }
      if (query.yearTo !== null && query.yearTo !== undefined) {
        hardWhereClauses.push('COALESCE(al.release_year, 9999) <= ?');
        sqlParams.push(query.yearTo);
      }
      if (query.minRating !== null && query.minRating !== undefined) {
        hardWhereClauses.push('COALESCE(utr.rating, 0) >= ?');
        sqlParams.push(query.minRating);
      }
      if (query.onlyFavorites) {
        hardWhereClauses.push('fav.id IS NOT NULL');
      }
      if (query.withoutGenres.length > 0) {
        hardWhereClauses.push(
          `NOT EXISTS (
             SELECT 1 FROM track_genres xtg
             INNER JOIN genres xg ON xg.id = xtg.genre_id
             WHERE xtg.track_id = t.id
               AND xg.name COLLATE NOCASE IN (${query.withoutGenres.map(() => '?').join(', ')})
           )`,
        );
        sqlParams.push(...query.withoutGenres);
      }
      if (query.musicalKey !== null && query.musicalKey !== undefined) {
        hardWhereClauses.push('taf.musical_key = ?');
        sqlParams.push(query.musicalKey);
      }
      if (query.musicalScale !== null && query.musicalScale !== undefined) {
        hardWhereClauses.push('taf.musical_scale = ?');
        sqlParams.push(query.musicalScale);
      }

      const sql = `
        SELECT
          t.id,
          t.title,
          t.created_at,
          al.title AS join_album_title,
          al.release_year AS join_release_year,
          ar.name AS join_artist_name,
          COALESCE(utr.rating, 0) AS join_user_rating,
          CASE WHEN fav.id IS NOT NULL THEN 1 ELSE 0 END AS join_is_favorite,
          COALESCE(ph.play_count, 0) AS join_play_count,
          taf.bpm AS join_bpm,
          taf.energy AS join_energy,
          taf.danceability AS join_danceability,
          taf.valence AS join_valence,
          taf.acousticness AS join_acousticness
        FROM tracks t
        INNER JOIN libraries l ON l.id = t.library_id
        LEFT JOIN albums al ON al.id = t.album_id
        LEFT JOIN artists ar ON ar.id = t.primary_artist_id
        LEFT JOIN user_track_ratings utr
          ON utr.track_id = t.id AND utr.user_id = ?
        LEFT JOIN favorites fav
          ON fav.entity_type = 'track' AND fav.track_id = t.id AND fav.user_id = ?
        LEFT JOIN (
          SELECT track_id, COUNT(*) AS play_count
          FROM play_history
          WHERE user_id = ?
          GROUP BY track_id
        ) ph ON ph.track_id = t.id
        LEFT JOIN track_audio_features taf
          ON taf.track_id = t.id AND taf.status = 'completed'
        WHERE ${hardWhereClauses.join(' AND ')}
      `;

      interface CandidateJoinedRow {
        id: string;
        title: string;
        created_at: string;
        join_album_title: string | null;
        join_release_year: number | null;
        join_artist_name: string | null;
        join_user_rating: number;
        join_is_favorite: number;
        join_play_count: number;
        join_bpm: number | null;
        join_energy: number | null;
        join_danceability: number | null;
        join_valence: number | null;
        join_acousticness: number | null;
      }

      const candidateRows = db
        .prepare(sql)
        .all(...sqlParams) as CandidateJoinedRow[];

      if (candidateRows.length === 0) {
        return [];
      }

      // Preload genres and artist credits per track using parameterized queries
      const genreByTrack = new Map<string, string[]>();
      const allTrackGenres = stmtCache
        .prepare<[], { track_id: string; name: string }>(
          `SELECT tg.track_id, g.name
           FROM track_genres tg
           INNER JOIN genres g ON g.id = tg.genre_id
           INNER JOIN tracks t ON t.id = tg.track_id
           INNER JOIN libraries l ON l.id = t.library_id
           WHERE t.deleted_at IS NULL AND l.is_enabled = 1`,
        )
        .all();
      for (const row of allTrackGenres) {
        const list = genreByTrack.get(row.track_id) ?? [];
        list.push(row.name.toLowerCase());
        genreByTrack.set(row.track_id, list);
      }

      const artistsByTrack = new Map<string, string[]>();
      const allTrackArtists = stmtCache
        .prepare<[], { track_id: string; name: string }>(
          `SELECT ta.track_id, ar.name
           FROM track_artists ta
           INNER JOIN artists ar ON ar.id = ta.artist_id
           INNER JOIN tracks t ON t.id = ta.track_id
           INNER JOIN libraries l ON l.id = t.library_id
           WHERE t.deleted_at IS NULL AND l.is_enabled = 1`,
        )
        .all();
      for (const row of allTrackArtists) {
        const list = artistsByTrack.get(row.track_id) ?? [];
        list.push(row.name.toLowerCase());
        artistsByTrack.set(row.track_id, list);
      }

      const normGenres = query.genres.map((g) => g.toLowerCase());
      const normArtists = query.artistNames.map((a) => a.toLowerCase());
      const normTerms = query.searchTerms.map((s) => s.toLowerCase());
      const hasTextCriteria =
        normGenres.length > 0 || normArtists.length > 0 || normTerms.length > 0;

      interface ScoredCandidate {
        row: CandidateJoinedRow;
        textScore: number;
        acousticScore: number;
        totalScore: number;
      }

      const scored: ScoredCandidate[] = candidateRows.map((row) => {
        const trackGenres = genreByTrack.get(row.id) ?? [];
        const trackArtists = [...(artistsByTrack.get(row.id) ?? [])];
        if (row.join_artist_name) {
          trackArtists.push(row.join_artist_name.toLowerCase());
        }

        let textScore = 0;
        for (const wantedGenre of normGenres) {
          if (
            trackGenres.some(
              (tg) => tg === wantedGenre || tg.includes(wantedGenre),
            )
          ) {
            textScore += 2.0;
          }
        }
        for (const wantedArtist of normArtists) {
          if (
            trackArtists.some(
              (ta) => ta === wantedArtist || ta.includes(wantedArtist),
            )
          ) {
            textScore += 2.5;
          }
        }
        const searchableBlob = [
          row.title.toLowerCase(),
          (row.join_album_title ?? '').toLowerCase(),
          ...trackArtists,
          ...trackGenres,
        ].join(' ');

        for (const term of normTerms) {
          if (searchableBlob.includes(term)) {
            textScore += 1.5;
          }
        }

        let acousticScore = 0;
        let acousticWeights = 0;

        if (
          query.targetBpm !== null &&
          query.targetBpm !== undefined &&
          row.join_bpm !== null
        ) {
          const diff = Math.abs(row.join_bpm - query.targetBpm);
          acousticScore += Math.max(0, 1 - diff / 60) * 2.0;
          acousticWeights += 2.0;
        }
        if (
          query.targetEnergy !== null &&
          query.targetEnergy !== undefined &&
          row.join_energy !== null
        ) {
          acousticScore +=
            Math.max(0, 1 - Math.abs(row.join_energy - query.targetEnergy)) *
            1.5;
          acousticWeights += 1.5;
        }
        if (
          query.targetDanceability !== null &&
          query.targetDanceability !== undefined &&
          row.join_danceability !== null
        ) {
          acousticScore +=
            Math.max(
              0,
              1 - Math.abs(row.join_danceability - query.targetDanceability),
            ) * 1.5;
          acousticWeights += 1.5;
        }
        if (
          query.targetValence !== null &&
          query.targetValence !== undefined &&
          row.join_valence !== null
        ) {
          acousticScore +=
            Math.max(0, 1 - Math.abs(row.join_valence - query.targetValence)) *
            1.2;
          acousticWeights += 1.2;
        }
        if (
          query.targetAcousticness !== null &&
          query.targetAcousticness !== undefined &&
          row.join_acousticness !== null
        ) {
          acousticScore +=
            Math.max(
              0,
              1 - Math.abs(row.join_acousticness - query.targetAcousticness),
            ) * 1.2;
          acousticWeights += 1.2;
        }

        const normalizedAcoustic =
          acousticWeights > 0 ? acousticScore / acousticWeights : 0.5;
        const userAffinityBoost =
          row.join_user_rating * 0.1 + (row.join_is_favorite ? 0.25 : 0);

        return {
          row,
          textScore,
          acousticScore: normalizedAcoustic,
          totalScore: textScore + normalizedAcoustic * 2.0 + userAffinityBoost,
        };
      });

      const matchingTextPool = hasTextCriteria
        ? scored.filter((item) => item.textScore > 0)
        : scored;
      const finalPool = matchingTextPool.length > 0 ? matchingTextPool : scored;

      finalPool.sort((a, b) => {
        if (Math.abs(b.totalScore - a.totalScore) > 0.01) {
          return b.totalScore - a.totalScore;
        }
        switch (query.sortBy) {
          case 'bpm_desc':
            return (b.row.join_bpm ?? 0) - (a.row.join_bpm ?? 0);
          case 'bpm_asc':
            return (a.row.join_bpm ?? 999) - (b.row.join_bpm ?? 999);
          case 'energy_desc':
            return (b.row.join_energy ?? 0) - (a.row.join_energy ?? 0);
          case 'danceability_desc':
            return (
              (b.row.join_danceability ?? 0) - (a.row.join_danceability ?? 0)
            );
          case 'rating_desc':
            return b.row.join_user_rating - a.row.join_user_rating;
          case 'play_count_desc':
            return b.row.join_play_count - a.row.join_play_count;
          case 'year_desc':
            return (
              (b.row.join_release_year ?? 0) - (a.row.join_release_year ?? 0)
            );
          case 'title_asc':
            return a.row.title.localeCompare(b.row.title);
          case 'recently_added':
          default:
            return b.row.created_at.localeCompare(a.row.created_at);
        }
      });

      const topWinnerIds = finalPool
        .slice(0, query.limit)
        .map((item) => item.row.id);
      const hydratedById = catalog.getActiveEnabledTracksByIds(topWinnerIds);
      const result: Track[] = [];
      for (const id of topWinnerIds) {
        const track = hydratedById.get(id);
        if (track) {
          result.push(track);
        }
      }
      return result;
    },
  };
  return {
    audioFeatures,
    ratings,
    smartPlaylists,
    radio,
    aiPlaylists,
  };
}
