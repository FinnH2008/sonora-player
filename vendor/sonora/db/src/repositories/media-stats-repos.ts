import crypto from 'node:crypto';
import {
  type AudioEffectPresetDefinition,
  AudioEffectPresetDefinitionSchema,
  type BuiltInAudioPresetId,
  type CustomAudioPreset,
  DatabaseError,
  ForbiddenError,
  type ListeningStatsResponse,
  type LyricsLine,
  LyricsLineSchema,
  type LyricsSource,
  type MonthlyListenStat,
  normalizeAudioPresetDefinition,
  NotFoundError,
  type ScrobbleJobStatus,
  type ScrobbleQueueItem,
  type StatsRange,
  type TrackLyrics,
  type UserScrobbleSettings,
  ValidationError,
} from '@sonora/core';
import { z } from 'zod';
import { createStatementCache, type SqliteDatabase } from '../index.js';
import {
  createListeningStatsQueries,
  summarizeActivity,
} from './listening-stats.js';
import { nowIso, generateId, type ServerMetricsSummary } from './shared.js';

export function createMediaAndStatsRepositories(db: SqliteDatabase) {
  const stmtCache = createStatementCache(db);
  const {
    queryActivityHours,
    queryUniqueCounts,
    queryTopTracks,
    queryTopArtists,
    queryTopGenres,
  } = createListeningStatsQueries(stmtCache);
  interface TrackLyricsCacheRow {
    track_id: string;
    source: LyricsSource;
    is_synced: number;
    instrumental: number;
    raw_lyrics: string | null;
    synced_lines_json: string;
    fetched_at: string;
  }

  function mapTrackLyricsCacheRow(row: TrackLyricsCacheRow): TrackLyrics {
    let lines: LyricsLine[] = [];
    try {
      const parsed = z
        .array(LyricsLineSchema)
        .safeParse(JSON.parse(row.synced_lines_json));
      if (parsed.success) {
        lines = parsed.data;
      }
    } catch {
      lines = [];
    }

    return {
      trackId: row.track_id,
      source: row.source,
      isSynced: row.is_synced === 1,
      instrumental: row.instrumental === 1,
      rawLyrics: row.raw_lyrics,
      lines,
      fetchedAt: row.fetched_at,
    };
  }

  const lyrics = {
    getCached(trackId: string): TrackLyrics | null {
      const row = stmtCache
        .prepare<[string], TrackLyricsCacheRow>(
          'SELECT * FROM track_lyrics_cache WHERE track_id = ?',
        )
        .get(trackId);
      return row ? mapTrackLyricsCacheRow(row) : null;
    },

    /** True while no synced version was searched online since `sinceIso`. */
    needsOnlineCheck(trackId: string, sinceIso: string): boolean {
      const row = stmtCache
        .prepare<[string], { online_checked_at: string | null }>(
          'SELECT online_checked_at FROM track_lyrics_cache WHERE track_id = ?',
        )
        .get(trackId);
      return !row?.online_checked_at || row.online_checked_at < sinceIso;
    },

    upsertCache(input: {
      trackId: string;
      source: LyricsSource;
      isSynced: boolean;
      instrumental?: boolean;
      rawLyrics: string | null;
      lines: LyricsLine[];
      /** A search service answered just now, with or without a match. */
      onlineChecked?: boolean;
    }): TrackLyrics {
      const now = nowIso();
      const exists = db
        .prepare<[string], { ok: number }>(
          'SELECT 1 AS ok FROM tracks WHERE id = ?',
        )
        .get(input.trackId);
      if (!exists) {
        return {
          trackId: input.trackId,
          source: input.source,
          isSynced: input.isSynced,
          instrumental: Boolean(input.instrumental),
          rawLyrics: input.rawLyrics,
          lines: input.lines,
          fetchedAt: now,
        };
      }
      const linesJson = JSON.stringify(input.lines);
      db.prepare(
        `INSERT INTO track_lyrics_cache (
           track_id, source, is_synced, instrumental, raw_lyrics, synced_lines_json, fetched_at, online_checked_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(track_id) DO UPDATE SET
           source = excluded.source,
           is_synced = excluded.is_synced,
           instrumental = excluded.instrumental,
           raw_lyrics = excluded.raw_lyrics,
           synced_lines_json = excluded.synced_lines_json,
           fetched_at = excluded.fetched_at,
           online_checked_at = COALESCE(excluded.online_checked_at, online_checked_at)`,
      ).run(
        input.trackId,
        input.source,
        input.isSynced ? 1 : 0,
        input.instrumental ? 1 : 0,
        input.rawLyrics,
        linesJson,
        now,
        input.onlineChecked ? now : null,
      );

      const saved = this.getCached(input.trackId);
      if (!saved) {
        throw new DatabaseError(
          `Failed to load cached lyrics after upsert for track ${input.trackId}`,
        );
      }
      return saved;
    },
  };

  interface UserScrobbleSettingsRow {
    user_id: string;
    listenbrainz_enabled: number;
    listenbrainz_token: string | null;
    listenbrainz_base_url: string;
    last_scrobbled_at: string | null;
    last_error: string | null;
    updated_at: string;
  }

  interface ScrobbleQueueJoinedRow {
    id: string;
    user_id: string;
    track_id: string;
    listened_at_sec: number;
    payload_json: string;
    status: ScrobbleJobStatus;
    attempt_count: number;
    next_attempt_at: string;
    last_error: string | null;
    created_at: string;
    updated_at: string;
    track_title: string | null;
    artist_name: string | null;
    album_title: string | null;
  }

  function mapScrobbleQueueJoinedRow(
    row: ScrobbleQueueJoinedRow,
  ): ScrobbleQueueItem {
    return {
      id: row.id,
      userId: row.user_id,
      trackId: row.track_id,
      trackTitle: row.track_title ?? 'Unknown Track',
      artistName: row.artist_name ?? 'Unknown Artist',
      albumTitle: row.album_title ?? 'Unknown Album',
      listenedAtSec: row.listened_at_sec,
      status: row.status,
      attemptCount: row.attempt_count,
      nextAttemptAt: row.next_attempt_at,
      lastError: row.last_error,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  const scrobbling = {
    getSettingsWithSecret(
      userId: string,
      defaultBaseUrl = 'https://api.listenbrainz.org',
    ): {
      settings: UserScrobbleSettings;
      rawToken: string | null;
    } {
      const row = stmtCache
        .prepare<[string], UserScrobbleSettingsRow>(
          'SELECT * FROM user_scrobble_settings WHERE user_id = ?',
        )
        .get(userId);

      if (!row) {
        return {
          settings: {
            userId,
            listenbrainzEnabled: false,
            hasToken: false,
            listenbrainzBaseUrl: defaultBaseUrl,
            lastScrobbledAt: null,
            lastError: null,
            updatedAt: nowIso(),
          },
          rawToken: null,
        };
      }

      const rawToken =
        row.listenbrainz_token && row.listenbrainz_token.trim().length > 0
          ? row.listenbrainz_token.trim()
          : null;

      return {
        settings: {
          userId: row.user_id,
          listenbrainzEnabled: row.listenbrainz_enabled === 1,
          hasToken: Boolean(rawToken),
          listenbrainzBaseUrl: row.listenbrainz_base_url || defaultBaseUrl,
          lastScrobbledAt: row.last_scrobbled_at,
          lastError: row.last_error,
          updatedAt: row.updated_at,
        },
        rawToken,
      };
    },

    upsertSettings(
      userId: string,
      input: {
        listenbrainzEnabled?: boolean;
        listenbrainzToken?: string | null;
        listenbrainzBaseUrl?: string;
      },
      defaultBaseUrl = 'https://api.listenbrainz.org',
    ): UserScrobbleSettings {
      const current = this.getSettingsWithSecret(userId, defaultBaseUrl);
      const nextEnabled =
        input.listenbrainzEnabled ?? current.settings.listenbrainzEnabled;
      const nextToken =
        input.listenbrainzToken !== undefined
          ? input.listenbrainzToken && input.listenbrainzToken.trim().length > 0
            ? input.listenbrainzToken.trim()
            : null
          : current.rawToken;
      const nextBaseUrl =
        input.listenbrainzBaseUrl?.trim() ||
        current.settings.listenbrainzBaseUrl ||
        defaultBaseUrl;
      const now = nowIso();

      db.prepare(
        `INSERT INTO user_scrobble_settings (
           user_id, listenbrainz_enabled, listenbrainz_token, listenbrainz_base_url,
           last_scrobbled_at, last_error, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           listenbrainz_enabled = excluded.listenbrainz_enabled,
           listenbrainz_token = excluded.listenbrainz_token,
           listenbrainz_base_url = excluded.listenbrainz_base_url,
           updated_at = excluded.updated_at`,
      ).run(
        userId,
        nextEnabled ? 1 : 0,
        nextToken,
        nextBaseUrl,
        current.settings.lastScrobbledAt,
        current.settings.lastError,
        now,
      );

      return this.getSettingsWithSecret(userId, defaultBaseUrl).settings;
    },

    updateLastScrobbleStatus(
      userId: string,
      status: {
        lastScrobbledAt?: string | null;
        lastError?: string | null;
      },
    ): void {
      const current = this.getSettingsWithSecret(userId);
      const nextLastScrobbledAt =
        status.lastScrobbledAt !== undefined
          ? status.lastScrobbledAt
          : current.settings.lastScrobbledAt;
      const nextLastError =
        status.lastError !== undefined
          ? status.lastError
          : current.settings.lastError;
      const now = nowIso();

      db.prepare(
        `UPDATE user_scrobble_settings
         SET last_scrobbled_at = ?, last_error = ?, updated_at = ?
         WHERE user_id = ?`,
      ).run(nextLastScrobbledAt, nextLastError, now, userId);
    },

    getQueueItemById(id: string): ScrobbleQueueItem | null {
      const row = stmtCache
        .prepare<[string], ScrobbleQueueJoinedRow>(
          `SELECT
             sq.*,
             t.title AS track_title,
             ar.name AS artist_name,
             al.title AS album_title
           FROM scrobble_queue sq
           LEFT JOIN tracks t ON t.id = sq.track_id
           LEFT JOIN artists ar ON ar.id = t.primary_artist_id
           LEFT JOIN albums al ON al.id = t.album_id
           WHERE sq.id = ?`,
        )
        .get(id);
      return row ? mapScrobbleQueueJoinedRow(row) : null;
    },

    enqueueScrobble(input: {
      userId: string;
      trackId: string;
      listenedAtSec: number;
      payload: Record<string, unknown>;
    }): ScrobbleQueueItem {
      const id = crypto.randomUUID();
      const now = nowIso();
      stmtCache
        .prepare<
          [string, string, string, number, string, string, string, string]
        >(
          `INSERT INTO scrobble_queue (
             id, user_id, track_id, listened_at_sec, payload_json,
             status, attempt_count, next_attempt_at, last_error, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, 'pending', 0, ?, NULL, ?, ?)`,
        )
        .run(
          id,
          input.userId,
          input.trackId,
          Math.max(0, Math.floor(input.listenedAtSec)),
          JSON.stringify(input.payload),
          now,
          now,
          now,
        );

      const created = this.getQueueItemById(id);
      if (!created) {
        throw new DatabaseError(`Failed to load queued scrobble ${id}`);
      }
      return created;
    },

    listDuePendingJobs(
      userId?: string,
      limit = 25,
      ignoreBackoffDelay = false,
    ): Array<{
      id: string;
      userId: string;
      trackId: string;
      listenedAtSec: number;
      payload: Record<string, unknown>;
      attemptCount: number;
    }> {
      const now = nowIso();
      const rows = ignoreBackoffDelay
        ? userId
          ? db
              .prepare<[string, number], ScrobbleQueueJoinedRow>(
                `SELECT * FROM scrobble_queue
                 WHERE user_id = ?
                   AND status = 'pending'
                 ORDER BY created_at ASC
                 LIMIT ?`,
              )
              .all(userId, limit)
          : db
              .prepare<[number], ScrobbleQueueJoinedRow>(
                `SELECT * FROM scrobble_queue
                 WHERE status = 'pending'
                 ORDER BY created_at ASC
                 LIMIT ?`,
              )
              .all(limit)
        : userId
          ? db
              .prepare<[string, string, number], ScrobbleQueueJoinedRow>(
                `SELECT * FROM scrobble_queue
                 WHERE user_id = ?
                   AND status = 'pending'
                   AND next_attempt_at <= ?
                 ORDER BY created_at ASC
                 LIMIT ?`,
              )
              .all(userId, now, limit)
          : db
              .prepare<[string, number], ScrobbleQueueJoinedRow>(
                `SELECT * FROM scrobble_queue
                 WHERE status = 'pending'
                   AND next_attempt_at <= ?
                 ORDER BY created_at ASC
                 LIMIT ?`,
              )
              .all(now, limit);

      return rows.map((row) => {
        let payload: Record<string, unknown>;
        try {
          payload = JSON.parse(row.payload_json) as Record<string, unknown>;
        } catch {
          payload = {};
        }
        return {
          id: row.id,
          userId: row.user_id,
          trackId: row.track_id,
          listenedAtSec: row.listened_at_sec,
          payload,
          attemptCount: row.attempt_count,
        };
      });
    },

    markJobSent(jobId: string): void {
      const now = nowIso();
      db.prepare(
        `UPDATE scrobble_queue
         SET status = 'sent',
             attempt_count = attempt_count + 1,
             last_error = NULL,
             updated_at = ?
         WHERE id = ?`,
      ).run(now, jobId);
    },

    markJobRetryOrFailed(
      jobId: string,
      errorMessage: string,
      nextAttemptAtIso: string,
      maxAttempts = 8,
    ): void {
      const row = db
        .prepare<[string], { attempt_count: number }>(
          'SELECT attempt_count FROM scrobble_queue WHERE id = ?',
        )
        .get(jobId);
      const nextCount = (row?.attempt_count ?? 0) + 1;
      const nextStatus: ScrobbleJobStatus =
        nextCount >= maxAttempts ? 'failed' : 'pending';
      const now = nowIso();

      db.prepare(
        `UPDATE scrobble_queue
         SET status = ?,
             attempt_count = ?,
             next_attempt_at = ?,
             last_error = ?,
             updated_at = ?
         WHERE id = ?`,
      ).run(
        nextStatus,
        nextCount,
        nextAttemptAtIso,
        errorMessage.slice(0, 500),
        now,
        jobId,
      );
    },

    getCountsForUser(userId: string): {
      pending: number;
      sent: number;
      failed: number;
    } {
      const rows = db
        .prepare<[string], { status: ScrobbleJobStatus; cnt: number }>(
          `SELECT status, COUNT(*) AS cnt
           FROM scrobble_queue
           WHERE user_id = ?
           GROUP BY status`,
        )
        .all(userId);
      const counts = { pending: 0, sent: 0, failed: 0 };
      for (const r of rows) {
        if (r.status === 'pending') counts.pending = r.cnt;
        else if (r.status === 'sent') counts.sent = r.cnt;
        else if (r.status === 'failed') counts.failed = r.cnt;
      }
      return counts;
    },

    listRecentForUser(userId: string, limit = 25): ScrobbleQueueItem[] {
      const rows = stmtCache
        .prepare<[string, number], ScrobbleQueueJoinedRow>(
          `SELECT
             sq.*,
             t.title AS track_title,
             ar.name AS artist_name,
             al.title AS album_title
           FROM scrobble_queue sq
           LEFT JOIN tracks t ON t.id = sq.track_id
           LEFT JOIN artists ar ON ar.id = t.primary_artist_id
           LEFT JOIN albums al ON al.id = t.album_id
           WHERE sq.user_id = ?
           ORDER BY sq.created_at DESC
           LIMIT ?`,
        )
        .all(userId, limit);

      return rows.map(mapScrobbleQueueJoinedRow);
    },
  };

  const stats = {
    getListeningStats(
      userId: string,
      options?: { range?: StatsRange; year?: number },
    ): ListeningStatsResponse {
      const range: StatsRange = options?.range ?? 'all';
      let minIsoDate: string | null = null;
      const nowMs = Date.now();
      if (range === '7d') {
        minIsoDate = new Date(nowMs - 7 * 86_400_000).toISOString();
      } else if (range === '30d') {
        minIsoDate = new Date(nowMs - 30 * 86_400_000).toISOString();
      } else if (range === '90d') {
        minIsoDate = new Date(nowMs - 90 * 86_400_000).toISOString();
      } else if (range === '365d') {
        minIsoDate = new Date(nowMs - 365 * 86_400_000).toISOString();
      }

      const yearRows = queryActivityHours(userId, null, null);
      const currentYear = new Date().getUTCFullYear();
      const playedYears = [
        ...new Set(yearRows.map((row) => Number(row.hour_key.slice(0, 4)))),
      ]
        .filter((y) => Number.isInteger(y) && y >= 1970 && y <= 2100)
        .sort((a, b) => b - a);
      const availableYears =
        playedYears.length > 0 ? playedYears : [currentYear];
      const selectedYear = options?.year ?? availableYears[0] ?? currentYear;
      const yearPrefix = `${String(selectedYear)}-`;
      const yearFrom = `${String(selectedYear)}-01-01T00:00:00.000Z`;
      const yearTo = `${String(selectedYear + 1)}-01-01T00:00:00.000Z`;

      const activity = summarizeActivity(
        minIsoDate === null
          ? yearRows
          : queryActivityHours(userId, minIsoDate, null),
      );
      const unique = queryUniqueCounts(userId, minIsoDate, null);

      const yearActivity = summarizeActivity(
        yearRows.filter((row) => row.hour_key.startsWith(yearPrefix)),
      );
      const yearUnique = queryUniqueCounts(userId, yearFrom, yearTo);
      let peakMonth: MonthlyListenStat | null = null;
      for (const month of yearActivity.months) {
        if (peakMonth === null || month.playCount >= peakMonth.playCount) {
          peakMonth = month;
        }
      }

      return {
        range,
        overview: {
          totalPlays: activity.totalPlays,
          completedPlays: activity.completedPlays,
          totalListenMs: activity.totalListenMs,
          uniqueTracks: unique.tracks,
          uniqueArtists: unique.artists,
          uniqueAlbums: unique.albums,
          activeDays: activity.activeDays,
        },
        topTracks: queryTopTracks(userId, minIsoDate, null, 15),
        topArtists: queryTopArtists(userId, minIsoDate, null, 15),
        topGenres: queryTopGenres(userId, minIsoDate, null, 12),
        activityByMonth: activity.months.slice(-24),
        hourOfDayDistribution: activity.hours,
        yearInReview: {
          year: selectedYear,
          availableYears,
          totalPlays: yearActivity.totalPlays,
          totalListenMs: yearActivity.totalListenMs,
          activeDays: yearActivity.activeDays,
          uniqueTracks: yearUnique.tracks,
          uniqueArtists: yearUnique.artists,
          topArtist: queryTopArtists(userId, yearFrom, yearTo, 1)[0] ?? null,
          topTrack: queryTopTracks(userId, yearFrom, yearTo, 1)[0] ?? null,
          topGenre:
            queryTopGenres(userId, yearFrom, yearTo, 1)[0]?.genreName ?? null,
          peakMonth: peakMonth?.month ?? null,
        },
      };
    },

    countActiveTracks(): number {
      const row = stmtCache
        .prepare<[], { cnt: number }>(
          `SELECT COUNT(*) AS cnt
           FROM tracks t
           JOIN libraries l ON l.id = t.library_id
           WHERE t.deleted_at IS NULL AND l.is_enabled = 1`,
        )
        .get();
      return row?.cnt ?? 0;
    },

    getServerMetricsSummary(): ServerMetricsSummary {
      const scalarCounts = stmtCache
        .prepare<
          [],
          {
            users_count: number;
            libraries_count: number;
            scan_runs_count: number;
          }
        >(
          `SELECT
             (SELECT COUNT(*) FROM users) AS users_count,
             (SELECT COUNT(*) FROM libraries) AS libraries_count,
             (SELECT COUNT(*) FROM scan_runs) AS scan_runs_count`,
        )
        .get();

      const trackAlbumCounts = stmtCache
        .prepare<[], { active_tracks_count: number; albums_count: number }>(
          `SELECT
             COUNT(*) AS active_tracks_count,
             COUNT(DISTINCT t.album_id) AS albums_count
           FROM tracks t
           JOIN libraries l ON l.id = t.library_id
           WHERE t.deleted_at IS NULL AND l.is_enabled = 1`,
        )
        .get();

      const artistsCount =
        stmtCache
          .prepare<[], { cnt: number }>(
            `SELECT COUNT(*) AS cnt
             FROM (
               SELECT t.primary_artist_id AS artist_id
               FROM tracks t
               JOIN libraries l ON l.id = t.library_id
               WHERE t.deleted_at IS NULL
                 AND l.is_enabled = 1
                 AND t.primary_artist_id IS NOT NULL
               UNION
               SELECT ta.artist_id AS artist_id
               FROM track_artists ta
               JOIN tracks t ON t.id = ta.track_id
               JOIN libraries l ON l.id = t.library_id
               WHERE t.deleted_at IS NULL
                 AND l.is_enabled = 1
             )`,
          )
          .get()?.cnt ?? 0;

      return {
        usersCount: scalarCounts?.users_count ?? 0,
        librariesCount: scalarCounts?.libraries_count ?? 0,
        activeTracksCount: trackAlbumCounts?.active_tracks_count ?? 0,
        albumsCount: trackAlbumCounts?.albums_count ?? 0,
        artistsCount,
        scanRunsCount: scalarCounts?.scan_runs_count ?? 0,
      };
    },
  };

  interface UserAudioPresetRow {
    id: string;
    user_id: string;
    name: string;
    base_preset_id: BuiltInAudioPresetId;
    definition_json: string;
    created_at: string;
    updated_at: string;
  }

  function mapUserAudioPresetRow(row: UserAudioPresetRow): CustomAudioPreset {
    let parsedDef: AudioEffectPresetDefinition;
    try {
      const raw: unknown = JSON.parse(row.definition_json);
      const checked = AudioEffectPresetDefinitionSchema.safeParse(raw);
      if (checked.success) {
        parsedDef = normalizeAudioPresetDefinition({
          ...checked.data,
          name: row.name,
        });
      } else {
        parsedDef = normalizeAudioPresetDefinition({
          presetId: row.base_preset_id,
          name: row.name,
        });
      }
    } catch {
      parsedDef = normalizeAudioPresetDefinition({
        presetId: row.base_preset_id,
        name: row.name,
      });
    }

    return {
      id: row.id,
      userId: row.user_id,
      name: row.name,
      basePresetId: row.base_preset_id,
      definition: parsedDef,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  const audioPresets = {
    listByUser(userId: string): CustomAudioPreset[] {
      const rows = db
        .prepare<[string], UserAudioPresetRow>(
          `SELECT id, user_id, name, base_preset_id, definition_json, created_at, updated_at
           FROM user_audio_presets
           WHERE user_id = ?
           ORDER BY updated_at DESC, created_at DESC`,
        )
        .all(userId);
      return rows.map(mapUserAudioPresetRow);
    },

    getById(id: string): CustomAudioPreset {
      const row = db
        .prepare<[string], UserAudioPresetRow>(
          `SELECT id, user_id, name, base_preset_id, definition_json, created_at, updated_at
           FROM user_audio_presets
           WHERE id = ?`,
        )
        .get(id);
      if (!row) {
        throw new NotFoundError('Diesen eigenen Klang gibt es nicht mehr.');
      }
      return mapUserAudioPresetRow(row);
    },

    getByIdForUser(id: string, userId: string): CustomAudioPreset {
      const row = db
        .prepare<[string, string], UserAudioPresetRow>(
          `SELECT id, user_id, name, base_preset_id, definition_json, created_at, updated_at
           FROM user_audio_presets
           WHERE id = ? AND user_id = ?`,
        )
        .get(id, userId);
      if (!row) {
        throw new NotFoundError('Diesen eigenen Klang gibt es nicht mehr.');
      }
      return mapUserAudioPresetRow(row);
    },

    create(params: {
      userId: string;
      name: string;
      definition: AudioEffectPresetDefinition;
    }): CustomAudioPreset {
      const cleanName = params.name.trim();
      if (!cleanName) {
        throw new ValidationError('Der Klang braucht einen Namen.');
      }
      const normalized = normalizeAudioPresetDefinition({
        ...params.definition,
        name: cleanName,
      });
      const id = generateId();
      const now = nowIso();
      try {
        db.prepare(
          `INSERT INTO user_audio_presets (
             id, user_id, name, base_preset_id, definition_json, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          id,
          params.userId,
          cleanName,
          normalized.presetId,
          JSON.stringify(normalized),
          now,
          now,
        );
      } catch (err) {
        throw new DatabaseError('Failed to save custom audio preset', {
          cause: err,
        });
      }
      return this.getById(id);
    },

    update(params: {
      id: string;
      actorUserId: string;
      name?: string | undefined;
      definition?: AudioEffectPresetDefinition | undefined;
    }): CustomAudioPreset {
      const existing = this.getById(params.id);
      if (existing.userId !== params.actorUserId) {
        throw new ForbiddenError('Du kannst nur deine eigenen Klänge ändern.');
      }
      const nextName =
        params.name !== undefined ? params.name.trim() : existing.name;
      if (!nextName) {
        throw new ValidationError('Der Klang braucht einen Namen.');
      }
      const rawDef = params.definition ?? existing.definition;
      const normalized = normalizeAudioPresetDefinition({
        ...rawDef,
        name: nextName,
      });
      const now = nowIso();
      db.prepare(
        `UPDATE user_audio_presets
         SET name = ?, base_preset_id = ?, definition_json = ?, updated_at = ?
         WHERE id = ?`,
      ).run(
        nextName,
        normalized.presetId,
        JSON.stringify(normalized),
        now,
        params.id,
      );
      return this.getById(params.id);
    },

    delete(params: { id: string; actorUserId: string }): void {
      const existing = this.getById(params.id);
      if (existing.userId !== params.actorUserId) {
        throw new ForbiddenError('Du kannst nur deine eigenen Klänge löschen.');
      }
      db.prepare('DELETE FROM user_audio_presets WHERE id = ?').run(params.id);
    },
  };
  return {
    lyrics,
    scrobbling,
    stats,
    audioPresets,
  };
}
