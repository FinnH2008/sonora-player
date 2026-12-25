import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { DatabaseError, ValidationError } from '@sonora/core';

export type SqliteDatabase = Database.Database;

export interface StatementCache {
  prepare<
    BindParams extends unknown[] | Record<string, unknown> = unknown[],
    Result = unknown,
  >(
    sql: string,
  ): Database.Statement<BindParams, Result>;
}

export function createStatementCache(db: SqliteDatabase): StatementCache {
  const cache = new Map<string, Database.Statement>();
  return {
    prepare<
      BindParams extends unknown[] | Record<string, unknown> = unknown[],
      Result = unknown,
    >(sql: string): Database.Statement<BindParams, Result> {
      let stmt = cache.get(sql);
      if (!stmt) {
        stmt = db.prepare(sql);
        cache.set(sql, stmt);
      }
      return stmt as Database.Statement<BindParams, Result>;
    },
  };
}

export interface MigrationRecord {
  id: number;
  name: string;
  applied_at: string;
}

const packageDir = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_MIGRATIONS_DIR = path.resolve(packageDir, '../migrations');

export function validateDatabasePath(dbPath: string): string {
  if (dbPath === ':memory:') {
    return dbPath;
  }
  if (dbPath.includes('\0')) {
    throw new ValidationError('Database path contains null byte');
  }
  const normalized = path.normalize(dbPath);
  const segments = normalized.split(path.sep);
  if (segments.includes('..')) {
    throw new ValidationError(
      'Path traversal segments ("..") are not permitted in DATABASE_PATH',
    );
  }
  return path.resolve(dbPath);
}

export function createDatabase(dbPath: string): SqliteDatabase {
  const validatedPath = validateDatabasePath(dbPath);

  try {
    if (validatedPath !== ':memory:') {
      const parentDir = path.dirname(validatedPath);
      fs.mkdirSync(parentDir, { recursive: true });
    }

    const db = new Database(validatedPath);
    db.pragma('journal_mode = WAL');
    db.pragma('busy_timeout = 5000');
    db.pragma('foreign_keys = ON');
    db.pragma('synchronous = NORMAL');
    db.pragma('temp_store = MEMORY');
    db.pragma('cache_size = -32000');
    if (validatedPath !== ':memory:') {
      db.pragma('mmap_size = 134217728');
    }
    return db;
  } catch (err) {
    throw new DatabaseError('Failed to open SQLite database', { cause: err });
  }
}

export function runMigrations(
  db: SqliteDatabase,
  migrationsDir: string = DEFAULT_MIGRATIONS_DIR,
): string[] {
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS _migrations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        applied_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
    `);

    if (!fs.existsSync(migrationsDir)) {
      throw new DatabaseError(
        `Migrations directory does not exist: ${migrationsDir}`,
      );
    }

    const files = fs
      .readdirSync(migrationsDir)
      .filter((file) => file.endsWith('.sql'))
      .sort((a, b) => a.localeCompare(b));

    const selectAppliedStmt = db.prepare<[], { name: string }>(
      'SELECT name FROM _migrations ORDER BY id ASC',
    );
    const appliedSet = new Set(selectAppliedStmt.all().map((row) => row.name));

    const insertMigrationStmt = db.prepare<[string]>(
      'INSERT INTO _migrations (name) VALUES (?)',
    );

    const newlyApplied: string[] = [];

    for (const file of files) {
      if (appliedSet.has(file)) {
        continue;
      }

      const fullPath = path.join(migrationsDir, file);
      const sql = fs.readFileSync(fullPath, 'utf8');

      const applySingle = db.transaction(
        (migrationName: string, body: string) => {
          db.exec(body);
          insertMigrationStmt.run(migrationName);
        },
      );

      applySingle(file, sql);
      newlyApplied.push(file);
    }

    return newlyApplied;
  } catch (err) {
    if (err instanceof DatabaseError) {
      throw err;
    }
    throw new DatabaseError('Failed to execute SQLite migrations', {
      cause: err,
    });
  }
}

export function listAppliedMigrations(db: SqliteDatabase): MigrationRecord[] {
  try {
    const stmt = db.prepare<[], MigrationRecord>(
      'SELECT id, name, applied_at FROM _migrations ORDER BY id ASC',
    );
    return stmt.all();
  } catch (err) {
    throw new DatabaseError('Failed to list applied migrations', {
      cause: err,
    });
  }
}

/**
 * Counts rows per index so SQLite picks the right one. Without these numbers it
 * reads tens of thousands of tracks for lists that need fifty. Takes about
 * 0.2 s for 30,000 tracks; a sampled run (`analysis_limit`) misjudges servers
 * with a single library.
 */
export function refreshQueryStatistics(db: SqliteDatabase): void {
  try {
    db.exec('ANALYZE');
  } catch (err) {
    throw new DatabaseError('Failed to refresh query statistics', {
      cause: err,
    });
  }
}

export function checkDatabaseHealth(db: SqliteDatabase): boolean {
  try {
    const row = db.prepare<[], { ok: number }>('SELECT 1 AS ok').get();
    return row?.ok === 1;
  } catch (err) {
    throw new DatabaseError('Database health check query failed', {
      cause: err,
    });
  }
}

export {
  type AddCollectionItemInput,
  type AlbumMatch,
  type AlbumToMatch,
  type MatchTrack,
  type AlbumArtistCreditInput,
  type AlbumListFilterOptions,
  type AppendAuditLogInput,
  type ArtistListFilterOptions,
  type CatalogScopeFilterOptions,
  type CollectionItemRow,
  type CollectionRow,
  type CreateApiKeyInput,
  type CreateCollectionInput,
  type CreateInternetRadioStationInput,
  type CreateInvitationInput,
  type CreateLibraryInput,
  type CreatePlaylistInput,
  createRepositories,
  type CreateSessionInput,
  type CreateUserInput,
  type CreateWebhookInput,
  type DlnaFlagFilter,
  type DlnaQualityTier,
  type EnrichTrackArtistCreditInput,
  type EnrichTrackMetadataInput,
  type ExtendedCatalogSortBy,
  mapCollectionItemRow,
  mapCollectionRow,
  mapWebhookRow,
  parseEmbeddingJson,
  parseJsonObject,
  parseStringArrayJson,
  type RadioGenreCount,
  type RadioStationListOptions,
  type RecordPlayInput,
  type SaveAlarmInput,
  type ServerMetricsSummary,
  type SonoraRepositories,
  type StarEntityInput,
  type StartScanRunInput,
  type StoredAlarm,
  type TrackArtistCreditInput,
  type TrackListFilterOptions,
  type TrackScanIndexEntry,
  type UpdateAlbumMetadataInput,
  type UpdateArtistMetadataInput,
  type UpdateCollectionInput,
  type UpdateInternetRadioStationInput,
  type UpdateScanRunStatsInput,
  type UpdateTrackMetadataInput,
  type UpdateWebhookInput,
  type UpsertAlbumInput,
  type UpsertArtistInput,
  type UpsertSkeletonTrackInput,
  type UpsertTrackAudioFeaturesInput,
  type UpsertTrackInput,
  type WebhookRow,
} from './repositories.js';
