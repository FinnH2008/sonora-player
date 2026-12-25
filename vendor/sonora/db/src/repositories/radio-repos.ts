import {
  DatabaseError,
  type InternetRadioStation,
  NotFoundError,
  type RadioStreamCodec,
  RadioStreamCodecSchema,
} from '@sonora/core';
import { createStatementCache, type SqliteDatabase } from '../index.js';
import { generateId, nowIso } from './shared.js';

interface InternetRadioStationRow {
  id: string;
  name: string;
  stream_url: string;
  homepage_url: string | null;
  favicon_url: string | null;
  country: string | null;
  language: string | null;
  genre: string | null;
  codec: string;
  bitrate_kbps: number | null;
  is_favorite: number;
  created_by_user_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface RadioStationListOptions {
  favoriteOnly?: boolean | undefined;
  genre?: string | undefined;
  codec?: RadioStreamCodec | undefined;
  q?: string | undefined;
  limit?: number | undefined;
  offset?: number | undefined;
}

export interface RadioGenreCount {
  name: string;
  stationCount: number;
}

export interface CreateInternetRadioStationInput {
  name: string;
  streamUrl: string;
  homepageUrl?: string | null | undefined;
  faviconUrl?: string | null | undefined;
  country?: string | null | undefined;
  language?: string | null | undefined;
  genre?: string | null | undefined;
  codec?: RadioStreamCodec | undefined;
  bitrateKbps?: number | null | undefined;
  isFavorite?: boolean | undefined;
  createdByUserId?: string | null | undefined;
}

export interface UpdateInternetRadioStationInput {
  name?: string | undefined;
  streamUrl?: string | undefined;
  homepageUrl?: string | null | undefined;
  faviconUrl?: string | null | undefined;
  country?: string | null | undefined;
  language?: string | null | undefined;
  genre?: string | null | undefined;
  codec?: RadioStreamCodec | undefined;
  bitrateKbps?: number | null | undefined;
  isFavorite?: boolean | undefined;
}

function normalizeCodecValue(raw: string | undefined): RadioStreamCodec {
  const parsed = RadioStreamCodecSchema.safeParse(raw);
  return parsed.success ? parsed.data : 'unknown';
}

function normalizeOptionalText(
  value: string | null | undefined,
): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function mapStationRow(row: InternetRadioStationRow): InternetRadioStation {
  return {
    id: row.id,
    name: row.name,
    streamUrl: row.stream_url,
    homepageUrl: row.homepage_url,
    faviconUrl: row.favicon_url,
    country: row.country,
    language: row.language,
    genre: row.genre,
    codec: normalizeCodecValue(row.codec),
    bitrateKbps: row.bitrate_kbps,
    isFavorite: row.is_favorite === 1,
    createdByUserId: row.created_by_user_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function buildFilterClause(
  options: Omit<RadioStationListOptions, 'limit' | 'offset'> | undefined,
): { whereSql: string; params: unknown[] } {
  const clauses: string[] = [];
  const params: unknown[] = [];

  if (options?.favoriteOnly) {
    clauses.push('is_favorite = 1');
  }
  if (options?.genre && options.genre.trim().length > 0) {
    clauses.push('LOWER(TRIM(genre)) = LOWER(TRIM(?))');
    params.push(options.genre.trim());
  }
  if (options?.codec) {
    clauses.push('codec = ?');
    params.push(options.codec);
  }
  if (options?.q && options.q.trim().length > 0) {
    const pattern = `%${options.q.trim()}%`;
    clauses.push(
      "(name LIKE ? OR COALESCE(genre, '') LIKE ? OR COALESCE(country, '') LIKE ? OR COALESCE(language, '') LIKE ?)",
    );
    params.push(pattern, pattern, pattern, pattern);
  }

  return {
    whereSql: clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '',
    params,
  };
}

export function createRadioStationRepositories(db: SqliteDatabase) {
  const stmtCache = createStatementCache(db);

  const radioStations = {
    list(options?: RadioStationListOptions): InternetRadioStation[] {
      const { whereSql, params } = buildFilterClause(options);
      const limit = Math.min(500, Math.max(1, options?.limit ?? 200));
      const offset = Math.max(0, options?.offset ?? 0);
      const rows = stmtCache
        .prepare<unknown[], InternetRadioStationRow>(
          `SELECT *
           FROM internet_radio_stations
           ${whereSql}
           ORDER BY is_favorite DESC, name COLLATE NOCASE ASC
           LIMIT ? OFFSET ?`,
        )
        .all(...params, limit, offset);
      return rows.map(mapStationRow);
    },

    count(options?: Omit<RadioStationListOptions, 'limit' | 'offset'>): number {
      const { whereSql, params } = buildFilterClause(options);
      const row = stmtCache
        .prepare<unknown[], { cnt: number }>(
          `SELECT COUNT(*) AS cnt
           FROM internet_radio_stations
           ${whereSql}`,
        )
        .get(...params);
      return row?.cnt ?? 0;
    },

    getById(id: string): InternetRadioStation {
      const row = stmtCache
        .prepare<[string], InternetRadioStationRow>(
          'SELECT * FROM internet_radio_stations WHERE id = ?',
        )
        .get(id);
      if (!row) {
        throw new NotFoundError('Diesen Sender gibt es nicht mehr.');
      }
      return mapStationRow(row);
    },

    create(input: CreateInternetRadioStationInput): InternetRadioStation {
      try {
        const id = generateId();
        const ts = nowIso();
        const codec = normalizeCodecValue(input.codec ?? 'mp3');
        stmtCache
          .prepare(
            `INSERT INTO internet_radio_stations (
               id, name, stream_url, homepage_url, favicon_url,
               country, language, genre, codec, bitrate_kbps,
               is_favorite, created_by_user_id, created_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            id,
            input.name.trim(),
            input.streamUrl.trim(),
            normalizeOptionalText(input.homepageUrl) ?? null,
            normalizeOptionalText(input.faviconUrl) ?? null,
            normalizeOptionalText(input.country) ?? null,
            normalizeOptionalText(input.language) ?? null,
            normalizeOptionalText(input.genre) ?? null,
            codec,
            input.bitrateKbps ?? null,
            input.isFavorite ? 1 : 0,
            input.createdByUserId ?? null,
            ts,
            ts,
          );
        return this.getById(id);
      } catch (err) {
        throw new DatabaseError('Failed to create radio station', {
          cause: err,
        });
      }
    },

    update(
      id: string,
      patch: UpdateInternetRadioStationInput,
    ): InternetRadioStation {
      const existing = this.getById(id);
      const nextName =
        patch.name !== undefined ? patch.name.trim() : existing.name;
      const nextStreamUrl =
        patch.streamUrl !== undefined
          ? patch.streamUrl.trim()
          : existing.streamUrl;
      const nextHomepageUrl =
        patch.homepageUrl !== undefined
          ? (normalizeOptionalText(patch.homepageUrl) ?? null)
          : existing.homepageUrl;
      const nextFaviconUrl =
        patch.faviconUrl !== undefined
          ? (normalizeOptionalText(patch.faviconUrl) ?? null)
          : existing.faviconUrl;
      const nextCountry =
        patch.country !== undefined
          ? (normalizeOptionalText(patch.country) ?? null)
          : existing.country;
      const nextLanguage =
        patch.language !== undefined
          ? (normalizeOptionalText(patch.language) ?? null)
          : existing.language;
      const nextGenre =
        patch.genre !== undefined
          ? (normalizeOptionalText(patch.genre) ?? null)
          : existing.genre;
      const nextCodec =
        patch.codec !== undefined
          ? normalizeCodecValue(patch.codec)
          : existing.codec;
      const nextBitrateKbps =
        patch.bitrateKbps !== undefined
          ? patch.bitrateKbps
          : existing.bitrateKbps;
      const nextIsFavorite =
        patch.isFavorite !== undefined ? patch.isFavorite : existing.isFavorite;
      const updatedAt = nowIso();

      stmtCache
        .prepare(
          `UPDATE internet_radio_stations
           SET name = ?,
               stream_url = ?,
               homepage_url = ?,
               favicon_url = ?,
               country = ?,
               language = ?,
               genre = ?,
               codec = ?,
               bitrate_kbps = ?,
               is_favorite = ?,
               updated_at = ?
           WHERE id = ?`,
        )
        .run(
          nextName,
          nextStreamUrl,
          nextHomepageUrl,
          nextFaviconUrl,
          nextCountry,
          nextLanguage,
          nextGenre,
          nextCodec,
          nextBitrateKbps,
          nextIsFavorite ? 1 : 0,
          updatedAt,
          id,
        );
      return this.getById(id);
    },

    delete(id: string): boolean {
      this.getById(id);
      const result = stmtCache
        .prepare<[string]>('DELETE FROM internet_radio_stations WHERE id = ?')
        .run(id);
      return result.changes > 0;
    },

    listGenresWithCounts(): RadioGenreCount[] {
      const rows = stmtCache
        .prepare<[], { name: string; station_count: number }>(
          `SELECT MIN(TRIM(genre)) AS name, COUNT(*) AS station_count
           FROM internet_radio_stations
           WHERE genre IS NOT NULL AND TRIM(genre) <> ''
           GROUP BY LOWER(TRIM(genre))
           ORDER BY name COLLATE NOCASE ASC`,
        )
        .all();
      return rows.map((r) => ({
        name: r.name,
        stationCount: r.station_count,
      }));
    },
  };

  return { radioStations };
}
