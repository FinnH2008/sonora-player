import type {
  HourlyListenStat,
  MonthlyListenStat,
  TopArtistStat,
  TopGenreStat,
  TopTrackStat,
} from '@sonora/core';
import type { StatementCache } from '../index.js';
import {
  type ArtistRow,
  mapArtistRow,
  mapTrackRow,
  type TrackRow,
} from './shared.js';

type PeriodParams = [string, string, string];

interface ActivityHourRow {
  /** `YYYY-MM-DDTHH` in UTC. */
  hour_key: string;
  play_count: number;
  completed_count: number;
  listen_ms: number;
}

export interface ActivitySummary {
  totalPlays: number;
  completedPlays: number;
  totalListenMs: number;
  activeDays: number;
  months: MonthlyListenStat[];
  hours: HourlyListenStat[];
}

/** ISO timestamps compare as text, so these bounds stand in for "no limit". */
const EARLIEST = '';
const LATEST = '~';

/**
 * The listening history of one user, condensed to one row per track first.
 * Everything below joins these few rows instead of every single play.
 */
const PLAYS_PER_TRACK = `WITH plays AS MATERIALIZED (
  SELECT
    track_id,
    COUNT(*) AS play_count,
    SUM(CASE WHEN position_ms > 0 THEN position_ms ELSE 0 END) AS known_ms,
    SUM(CASE WHEN position_ms > 0 THEN 0 ELSE 1 END) AS full_plays,
    MAX(played_at) AS last_played_at
  FROM play_history
  WHERE user_id = ? AND played_at >= ? AND played_at < ?
  GROUP BY track_id
)`;

const ACTIVE_PLAYS = `FROM plays p
  JOIN tracks t ON t.id = p.track_id
  JOIN libraries l ON l.id = t.library_id`;

/** A play without a stored position counts as the whole track. */
const LISTEN_MS = 'p.known_ms + p.full_plays * t.duration_ms';

export function summarizeActivity(
  rows: readonly ActivityHourRow[],
): ActivitySummary {
  const days = new Set<string>();
  const months = new Map<string, MonthlyListenStat>();
  const hours: HourlyListenStat[] = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    playCount: 0,
  }));
  const summary = { totalPlays: 0, completedPlays: 0, totalListenMs: 0 };

  for (const row of rows) {
    summary.totalPlays += row.play_count;
    summary.completedPlays += row.completed_count;
    summary.totalListenMs += row.listen_ms;
    days.add(row.hour_key.slice(0, 10));

    const monthKey = row.hour_key.slice(0, 7);
    const month = months.get(monthKey) ?? {
      month: monthKey,
      playCount: 0,
      totalListenMs: 0,
    };
    month.playCount += row.play_count;
    month.totalListenMs += row.listen_ms;
    months.set(monthKey, month);

    const hour = hours[Number(row.hour_key.slice(11, 13))];
    if (hour) {
      hour.playCount += row.play_count;
    }
  }

  return {
    ...summary,
    activeDays: days.size,
    months: [...months.values()].sort((a, b) => a.month.localeCompare(b.month)),
    hours,
  };
}

export function createListeningStatsQueries(stmtCache: StatementCache) {
  const period = (
    userId: string,
    from: string | null,
    to: string | null,
  ): PeriodParams => [userId, from ?? EARLIEST, to ?? LATEST];

  return {
    queryActivityHours(
      userId: string,
      from: string | null,
      to: string | null,
    ): ActivityHourRow[] {
      return stmtCache
        .prepare<PeriodParams, ActivityHourRow>(
          `SELECT
             substr(ph.played_at, 1, 13) AS hour_key,
             COUNT(*) AS play_count,
             SUM(CASE WHEN ph.completed = 1 THEN 1 ELSE 0 END) AS completed_count,
             SUM(CASE WHEN ph.position_ms > 0 THEN ph.position_ms ELSE t.duration_ms END) AS listen_ms
           FROM play_history ph
           JOIN tracks t ON t.id = ph.track_id
           JOIN libraries l ON l.id = t.library_id
           WHERE ph.user_id = ?
             AND ph.played_at >= ?
             AND ph.played_at < ?
             AND t.deleted_at IS NULL
             AND l.is_enabled = 1
           GROUP BY hour_key`,
        )
        .all(...period(userId, from, to));
    },

    queryUniqueCounts(
      userId: string,
      from: string | null,
      to: string | null,
    ): { tracks: number; artists: number; albums: number } {
      const row = stmtCache
        .prepare<
          PeriodParams,
          { tracks: number; artists: number; albums: number }
        >(
          `${PLAYS_PER_TRACK}
           SELECT
             COUNT(*) AS tracks,
             COUNT(DISTINCT t.primary_artist_id) AS artists,
             COUNT(DISTINCT t.album_id) AS albums
           ${ACTIVE_PLAYS}
           WHERE t.deleted_at IS NULL AND l.is_enabled = 1`,
        )
        .get(...period(userId, from, to));
      return row ?? { tracks: 0, artists: 0, albums: 0 };
    },

    queryTopTracks(
      userId: string,
      from: string | null,
      to: string | null,
      limit: number,
    ): TopTrackStat[] {
      const rows = stmtCache
        .prepare<
          [...PeriodParams, number],
          TrackRow & {
            artist_name: string;
            album_title: string;
            play_count: number;
            total_listen_ms: number;
            last_played_at: string;
          }
        >(
          `${PLAYS_PER_TRACK},
           top AS MATERIALIZED (
             SELECT
               t.id AS track_id,
               p.play_count,
               ${LISTEN_MS} AS total_listen_ms,
               p.last_played_at
             ${ACTIVE_PLAYS}
             WHERE t.deleted_at IS NULL AND l.is_enabled = 1
             ORDER BY p.play_count DESC, total_listen_ms DESC, t.title ASC
             LIMIT ?
           )
           SELECT
             t.*,
             COALESCE(ar.name, 'Unknown Artist') AS artist_name,
             COALESCE(al.title, 'Unknown Album') AS album_title,
             top.play_count,
             top.total_listen_ms,
             top.last_played_at
           FROM top
           JOIN tracks t ON t.id = top.track_id
           LEFT JOIN artists ar ON ar.id = t.primary_artist_id
           LEFT JOIN albums al ON al.id = t.album_id
           ORDER BY top.play_count DESC, top.total_listen_ms DESC, t.title ASC`,
        )
        .all(...period(userId, from, to), limit);
      return rows.map((row) => ({
        track: mapTrackRow(row),
        artistName: row.artist_name,
        albumTitle: row.album_title,
        playCount: row.play_count,
        totalListenMs: row.total_listen_ms,
        lastPlayedAt: row.last_played_at,
      }));
    },

    queryTopArtists(
      userId: string,
      from: string | null,
      to: string | null,
      limit: number,
    ): TopArtistStat[] {
      const rows = stmtCache
        .prepare<
          [...PeriodParams, number],
          ArtistRow & {
            play_count: number;
            total_listen_ms: number;
            unique_tracks_played: number;
          }
        >(
          `${PLAYS_PER_TRACK},
           totals AS MATERIALIZED (
             SELECT
               t.primary_artist_id AS artist_id,
               SUM(p.play_count) AS play_count,
               SUM(${LISTEN_MS}) AS total_listen_ms,
               COUNT(*) AS unique_tracks_played
             ${ACTIVE_PLAYS}
             WHERE t.deleted_at IS NULL AND l.is_enabled = 1
             GROUP BY t.primary_artist_id
           )
           SELECT
             ar.*,
             totals.play_count,
             totals.total_listen_ms,
             totals.unique_tracks_played
           FROM totals
           JOIN artists ar ON ar.id = totals.artist_id
           ORDER BY totals.play_count DESC, totals.total_listen_ms DESC, ar.name ASC
           LIMIT ?`,
        )
        .all(...period(userId, from, to), limit);
      return rows.map((row) => ({
        artist: mapArtistRow(row),
        playCount: row.play_count,
        totalListenMs: row.total_listen_ms,
        uniqueTracksPlayed: row.unique_tracks_played,
      }));
    },

    queryTopGenres(
      userId: string,
      from: string | null,
      to: string | null,
      limit: number,
    ): TopGenreStat[] {
      return stmtCache
        .prepare<
          [...PeriodParams, number],
          { genreName: string; playCount: number; totalListenMs: number }
        >(
          `${PLAYS_PER_TRACK}
           SELECT
             g.name AS genreName,
             SUM(p.play_count) AS playCount,
             SUM(${LISTEN_MS}) AS totalListenMs
           ${ACTIVE_PLAYS}
           JOIN track_genres tg ON tg.track_id = t.id
           JOIN genres g ON g.id = tg.genre_id
           WHERE t.deleted_at IS NULL AND l.is_enabled = 1
           GROUP BY g.id
           ORDER BY playCount DESC, totalListenMs DESC, g.name ASC
           LIMIT ?`,
        )
        .all(...period(userId, from, to), limit);
    },
  };
}
