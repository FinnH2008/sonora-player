import {
  type ApiKey,
  type AuditLogEntry,
  DatabaseError,
  type Invitation,
  type Library,
  type LibraryPublicSummary,
  NotFoundError,
  type Role,
  type ScanRun,
  type ScanRunStatus,
  type Session,
  type Setting,
  type User,
  type UserLibraryAccessMode,
  ValidationError,
} from '@sonora/core';
import { createStatementCache, type SqliteDatabase } from '../index.js';
import {
  nowIso,
  generateId,
  type RoleRow,
  type UserRow,
  type SessionRow,
  type ApiKeyRow,
  type InvitationRow,
  type LibraryRow,
  type ScanRunRow,
  type SettingRow,
  type AuditLogRow,
  mapUserRow,
  mapSessionRow,
  mapApiKeyRow,
  mapInvitationRow,
  mapLibraryRow,
  mapScanRunRow,
  mapSettingRow,
  mapAuditLogRow,
  type CreateUserInput,
  type CreateSessionInput,
  type CreateApiKeyInput,
  type CreateInvitationInput,
  type CreateLibraryInput,
  type StartScanRunInput,
  type UpdateScanRunStatsInput,
  type AppendAuditLogInput,
} from './shared.js';

export function createAuthAndAdminRepositories(db: SqliteDatabase) {
  const stmtCache = createStatementCache(db);
  const roles = {
    listRoles(): Role[] {
      const rows = stmtCache
        .prepare<[], RoleRow>(
          'SELECT name, description, created_at FROM roles ORDER BY name ASC',
        )
        .all();
      return rows.map((r) => ({
        name: r.name,
        description: r.description,
        createdAt: r.created_at,
      }));
    },
  };

  const users = {
    createUser(input: CreateUserInput): User {
      const id = input.id ?? generateId();
      const now = nowIso();
      try {
        stmtCache
          .prepare<[string, string, string, string, number, string, string]>(
            `INSERT INTO users (id, username, password_hash, role_name, is_active, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            id,
            input.username.trim(),
            input.passwordHash,
            input.roleName,
            input.isActive === false ? 0 : 1,
            now,
            now,
          );
      } catch (err) {
        throw new DatabaseError('Failed to create user', { cause: err });
      }
      return this.getUserById(id);
    },

    getUserById(id: string): User {
      const row = stmtCache
        .prepare<[string], UserRow>('SELECT * FROM users WHERE id = ?')
        .get(id);
      if (!row) {
        throw new NotFoundError('Dieses Konto gibt es nicht mehr.');
      }
      return mapUserRow(row);
    },

    findUserByUsername(username: string): User | null {
      const row = stmtCache
        .prepare<[string], UserRow>('SELECT * FROM users WHERE username = ?')
        .get(username.trim());
      return row ? mapUserRow(row) : null;
    },

    listUsers(): User[] {
      const rows = stmtCache
        .prepare<[], UserRow>('SELECT * FROM users ORDER BY created_at ASC')
        .all();
      return rows.map(mapUserRow);
    },

    countAdmins(): number {
      const row = stmtCache
        .prepare<[], { cnt: number }>(
          "SELECT COUNT(*) AS cnt FROM users WHERE role_name = 'admin' AND is_active = 1",
        )
        .get();
      return row?.cnt ?? 0;
    },

    recordFailedLogin(userId: string, lockedUntil: string | null): User {
      const now = nowIso();
      stmtCache
        .prepare<[string | null, string, string]>(
          `UPDATE users
           SET failed_login_count = failed_login_count + 1,
               locked_until = ?,
               updated_at = ?
           WHERE id = ?`,
        )
        .run(lockedUntil, now, userId);
      return this.getUserById(userId);
    },

    resetFailedLogins(userId: string): User {
      const now = nowIso();
      stmtCache
        .prepare<[string, string]>(
          `UPDATE users
           SET failed_login_count = 0,
               locked_until = NULL,
               updated_at = ?
           WHERE id = ?`,
        )
        .run(now, userId);
      return this.getUserById(userId);
    },

    deleteUser(userId: string): void {
      stmtCache.prepare<[string]>('DELETE FROM users WHERE id = ?').run(userId);
    },

    setUserActive(userId: string, isActive: boolean): User {
      const now = nowIso();
      stmtCache
        .prepare<[number, string, string]>(
          'UPDATE users SET is_active = ?, updated_at = ? WHERE id = ?',
        )
        .run(isActive ? 1 : 0, now, userId);
      return this.getUserById(userId);
    },

    getLibraryAccess(userId: string): {
      userId: string;
      mode: UserLibraryAccessMode;
      libraryIds: string[];
    } {
      const user = this.getUserById(userId);
      const mode: UserLibraryAccessMode =
        user.roleName === 'admin' ? 'all' : user.libraryAccessMode;
      if (mode !== 'restricted') {
        return { userId: user.id, mode: 'all', libraryIds: [] };
      }
      const rows = stmtCache
        .prepare<[string], { library_id: string }>(
          'SELECT library_id FROM user_library_access WHERE user_id = ? ORDER BY created_at ASC',
        )
        .all(user.id);
      return {
        userId: user.id,
        mode: 'restricted',
        libraryIds: rows.map((r) => r.library_id),
      };
    },

    setLibraryAccess(
      userId: string,
      mode: UserLibraryAccessMode,
      libraryIds: readonly string[],
    ): {
      userId: string;
      mode: UserLibraryAccessMode;
      libraryIds: string[];
    } {
      const target = this.getUserById(userId);
      if (target.roleName === 'admin' && mode === 'restricted') {
        throw new ValidationError(
          'Administratoren hören immer alle Bibliotheken.',
        );
      }

      const uniqueLibIds = Array.from(
        new Set(libraryIds.map((id) => id.trim()).filter(Boolean)),
      );
      if (mode === 'restricted' && uniqueLibIds.length > 0) {
        const placeholders = uniqueLibIds.map(() => '?').join(', ');
        const foundRows = db
          .prepare<string[], { id: string }>(
            `SELECT id FROM libraries WHERE id IN (${placeholders})`,
          )
          .all(...uniqueLibIds);
        if (foundRows.length !== uniqueLibIds.length) {
          throw new ValidationError(
            'Mindestens eine der gewählten Bibliotheken gibt es nicht mehr.',
          );
        }
      }

      const now = nowIso();
      const tx = db.transaction(() => {
        stmtCache
          .prepare<[UserLibraryAccessMode, string, string]>(
            'UPDATE users SET library_access_mode = ?, updated_at = ? WHERE id = ?',
          )
          .run(mode, now, target.id);
        stmtCache
          .prepare<[string]>(
            'DELETE FROM user_library_access WHERE user_id = ?',
          )
          .run(target.id);
        if (mode === 'restricted' && uniqueLibIds.length > 0) {
          const insertStmt = stmtCache.prepare<[string, string, string]>(
            `INSERT INTO user_library_access (user_id, library_id, created_at)
             VALUES (?, ?, ?)`,
          );
          for (const libId of uniqueLibIds) {
            insertStmt.run(target.id, libId, now);
          }
        }
      });
      tx();

      return this.getLibraryAccess(target.id);
    },

    listAllLibraryAccessMap(): Map<string, string[]> {
      const map = new Map<string, string[]>();
      const rows = stmtCache
        .prepare<[], { user_id: string; library_id: string }>(
          'SELECT user_id, library_id FROM user_library_access ORDER BY created_at ASC',
        )
        .all();
      for (const row of rows) {
        const list = map.get(row.user_id);
        if (list) {
          list.push(row.library_id);
        } else {
          map.set(row.user_id, [row.library_id]);
        }
      }
      return map;
    },

    getEffectiveAllowedLibraryIds(
      user: Pick<User, 'id' | 'roleName' | 'libraryAccessMode'>,
    ): string[] | null {
      if (
        user.roleName === 'admin' ||
        user.libraryAccessMode !== 'restricted'
      ) {
        return null;
      }
      const rows = stmtCache
        .prepare<[string], { library_id: string }>(
          `SELECT ula.library_id
           FROM user_library_access ula
           JOIN libraries l ON l.id = ula.library_id
           WHERE ula.user_id = ?
             AND l.is_enabled = 1
           ORDER BY l.created_at ASC`,
        )
        .all(user.id);
      return rows.map((r) => r.library_id);
    },
  };

  const sessions = {
    createSession(input: CreateSessionInput): Session {
      const id = input.id ?? generateId();
      const now = nowIso();
      try {
        stmtCache
          .prepare<
            [
              string,
              string,
              string,
              string | null,
              string | null,
              string,
              string,
              string,
            ]
          >(
            `INSERT INTO sessions (id, user_id, token_hash, ip_address, user_agent, expires_at, last_used_at, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            id,
            input.userId,
            input.tokenHash,
            input.ipAddress ?? null,
            input.userAgent ?? null,
            input.expiresAt,
            now,
            now,
          );
      } catch (err) {
        throw new DatabaseError('Failed to create session', { cause: err });
      }
      const row = stmtCache
        .prepare<[string], SessionRow>('SELECT * FROM sessions WHERE id = ?')
        .get(id);
      if (!row) {
        throw new DatabaseError('Created session row missing');
      }
      return mapSessionRow(row);
    },

    findActiveByTokenHash(tokenHash: string, now = nowIso()): Session | null {
      const row = stmtCache
        .prepare<[string, string], SessionRow>(
          `SELECT * FROM sessions
           WHERE token_hash = ?
             AND revoked_at IS NULL
             AND expires_at > ?`,
        )
        .get(tokenHash, now);
      return row ? mapSessionRow(row) : null;
    },

    revokeSession(sessionId: string): void {
      stmtCache
        .prepare<[string, string]>(
          'UPDATE sessions SET revoked_at = ? WHERE id = ?',
        )
        .run(nowIso(), sessionId);
    },
  };

  const apiKeys = {
    createApiKey(input: CreateApiKeyInput): ApiKey {
      const id = input.id ?? generateId();
      const now = nowIso();
      try {
        stmtCache
          .prepare<[string, string, string, string, string, string]>(
            `INSERT INTO api_keys (id, user_id, label, key_prefix, key_hash, created_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
          )
          .run(
            id,
            input.userId,
            input.label,
            input.keyPrefix,
            input.keyHash,
            now,
          );
      } catch (err) {
        throw new DatabaseError('Failed to create API key', { cause: err });
      }
      const row = stmtCache
        .prepare<[string], ApiKeyRow>('SELECT * FROM api_keys WHERE id = ?')
        .get(id);
      if (!row) {
        throw new DatabaseError('Created API key row missing');
      }
      return mapApiKeyRow(row);
    },

    findActiveByKeyHash(keyHash: string): ApiKey | null {
      const row = stmtCache
        .prepare<[string], ApiKeyRow>(
          'SELECT * FROM api_keys WHERE key_hash = ? AND revoked_at IS NULL',
        )
        .get(keyHash);
      return row ? mapApiKeyRow(row) : null;
    },

    touchApiKey(apiKeyId: string): void {
      stmtCache
        .prepare<[string, string]>(
          'UPDATE api_keys SET last_used_at = ? WHERE id = ?',
        )
        .run(nowIso(), apiKeyId);
    },

    revokeApiKey(apiKeyId: string, userId: string): void {
      db.prepare(
        'UPDATE api_keys SET revoked_at = ? WHERE id = ? AND user_id = ?',
      ).run(nowIso(), apiKeyId, userId);
    },

    listForUser(userId: string): ApiKey[] {
      const rows = db
        .prepare<[string], ApiKeyRow>(
          'SELECT * FROM api_keys WHERE user_id = ? ORDER BY created_at DESC',
        )
        .all(userId);
      return rows.map(mapApiKeyRow);
    },

    listAll(): ApiKey[] {
      const rows = db
        .prepare<[], ApiKeyRow>(
          'SELECT * FROM api_keys ORDER BY created_at DESC',
        )
        .all();
      return rows.map(mapApiKeyRow);
    },

    revokeApiKeyAsAdmin(apiKeyId: string): void {
      const res = db
        .prepare('UPDATE api_keys SET revoked_at = ? WHERE id = ?')
        .run(nowIso(), apiKeyId);
      if (res.changes === 0) {
        throw new NotFoundError('Diesen Zugang gibt es nicht mehr.');
      }
    },
  };

  const invitations = {
    createInvitation(input: CreateInvitationInput): Invitation {
      const id = input.id ?? generateId();
      const now = nowIso();
      try {
        db.prepare(
          `INSERT INTO invitations (id, token_hash, role_name, created_by_user_id, expires_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        ).run(
          id,
          input.tokenHash,
          input.roleName,
          input.createdByUserId ?? null,
          input.expiresAt,
          now,
        );
      } catch (err) {
        throw new DatabaseError('Failed to create invitation', { cause: err });
      }
      const row = db
        .prepare<[string], InvitationRow>(
          'SELECT * FROM invitations WHERE id = ?',
        )
        .get(id);
      if (!row) {
        throw new DatabaseError('Created invitation row missing');
      }
      return mapInvitationRow(row);
    },

    findActiveByTokenHash(
      tokenHash: string,
      now = nowIso(),
    ): Invitation | null {
      const row = db
        .prepare<[string, string], InvitationRow>(
          `SELECT * FROM invitations
           WHERE token_hash = ?
             AND used_at IS NULL
             AND expires_at > ?`,
        )
        .get(tokenHash, now);
      return row ? mapInvitationRow(row) : null;
    },

    redeemInvitation(
      tokenHash: string,
      usedByUserId: string,
      now = nowIso(),
    ): Invitation {
      const row = db
        .prepare<[string, string], InvitationRow>(
          `SELECT * FROM invitations
           WHERE token_hash = ?
             AND used_at IS NULL
             AND expires_at > ?`,
        )
        .get(tokenHash, now);

      if (!row) {
        throw new ValidationError(
          'Diese Einladung ist ungültig, abgelaufen oder schon eingelöst.',
        );
      }

      db.prepare(
        'UPDATE invitations SET used_by_user_id = ?, used_at = ? WHERE id = ?',
      ).run(usedByUserId, now, row.id);

      const updated = db
        .prepare<[string], InvitationRow>(
          'SELECT * FROM invitations WHERE id = ?',
        )
        .get(row.id);
      if (!updated) {
        throw new DatabaseError('Redeemed invitation row missing');
      }
      return mapInvitationRow(updated);
    },

    listInvitations(): Invitation[] {
      const rows = db
        .prepare<[], InvitationRow>(
          'SELECT * FROM invitations ORDER BY created_at DESC',
        )
        .all();
      return rows.map(mapInvitationRow);
    },
  };

  const libraries = {
    createLibrary(input: CreateLibraryInput): Library {
      const id = input.id ?? generateId();
      const now = nowIso();
      try {
        db.prepare(
          `INSERT INTO libraries (id, name, root_path, is_enabled, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        ).run(
          id,
          input.name.trim(),
          input.rootPath.trim(),
          input.isEnabled === false ? 0 : 1,
          now,
          now,
        );
      } catch (err) {
        throw new DatabaseError('Failed to create library', { cause: err });
      }
      return this.getLibraryById(id);
    },

    getLibraryById(id: string): Library {
      const row = stmtCache
        .prepare<[string], LibraryRow>('SELECT * FROM libraries WHERE id = ?')
        .get(id);
      if (!row) {
        throw new NotFoundError('Diese Bibliothek gibt es nicht mehr.');
      }
      return mapLibraryRow(row);
    },

    listLibraries(): Library[] {
      const rows = stmtCache
        .prepare<[], LibraryRow>(
          'SELECT * FROM libraries ORDER BY created_at ASC',
        )
        .all();
      return rows.map(mapLibraryRow);
    },

    listEnabledLibraries(): Library[] {
      const rows = stmtCache
        .prepare<[], LibraryRow>(
          'SELECT * FROM libraries WHERE is_enabled = 1 ORDER BY created_at ASC',
        )
        .all();
      return rows.map(mapLibraryRow);
    },

    listPublicLibrarySummaries(
      allowedLibraryIds?: readonly string[] | null,
    ): LibraryPublicSummary[] {
      if (allowedLibraryIds && allowedLibraryIds.length === 0) {
        return [];
      }
      const params: string[] = [];
      let allowedSql = '';
      if (allowedLibraryIds && allowedLibraryIds.length > 0) {
        const placeholders = allowedLibraryIds.map(() => '?').join(', ');
        allowedSql = ` AND l.id IN (${placeholders})`;
        params.push(...allowedLibraryIds);
      }

      const rows = db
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
             COUNT(t.id) AS track_count,
             COUNT(DISTINCT t.album_id) AS album_count
           FROM libraries l
           LEFT JOIN tracks t
             ON t.library_id = l.id
            AND t.deleted_at IS NULL
           WHERE l.is_enabled = 1${allowedSql}
           GROUP BY l.id
           ORDER BY l.created_at ASC`,
        )
        .all(...params);
      return rows.map((row) => ({
        id: row.id,
        name: row.name,
        isEnabled: row.is_enabled === 1,
        lastScannedAt: row.last_scanned_at,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        trackCount: row.track_count,
        albumCount: row.album_count,
      }));
    },

    markScanned(libraryId: string, scannedAt = nowIso()): Library {
      db.prepare(
        'UPDATE libraries SET last_scanned_at = ?, updated_at = ? WHERE id = ?',
      ).run(scannedAt, scannedAt, libraryId);
      return this.getLibraryById(libraryId);
    },

    updateLibrary(
      libraryId: string,
      updates: {
        name?: string | undefined;
        isEnabled?: boolean | undefined;
      },
    ): Library {
      const existing = this.getLibraryById(libraryId);
      const nextName =
        updates.name !== undefined ? updates.name.trim() : existing.name;
      if (!nextName) {
        throw new ValidationError('Die Bibliothek braucht einen Namen.');
      }
      const nextEnabled =
        updates.isEnabled !== undefined
          ? updates.isEnabled
          : existing.isEnabled;
      const now = nowIso();
      try {
        db.prepare(
          'UPDATE libraries SET name = ?, is_enabled = ?, updated_at = ? WHERE id = ?',
        ).run(nextName, nextEnabled ? 1 : 0, now, libraryId);
      } catch (err) {
        if (
          err instanceof Error &&
          err.message.includes('UNIQUE constraint failed')
        ) {
          throw new ValidationError(
            'Eine Bibliothek mit diesem Namen gibt es schon.',
          );
        }
        throw new DatabaseError('Failed to update library', { cause: err });
      }
      return this.getLibraryById(libraryId);
    },

    setEnabled(libraryId: string, isEnabled: boolean): Library {
      return this.updateLibrary(libraryId, { isEnabled });
    },

    deleteLibrary(libraryId: string): Library {
      const existing = this.getLibraryById(libraryId);
      const runDelete = db.transaction((id: string) => {
        db.prepare(
          'DELETE FROM tracks_fts WHERE track_id IN (SELECT id FROM tracks WHERE library_id = ?)',
        ).run(id);
        db.prepare('DELETE FROM libraries WHERE id = ?').run(id);
        db.prepare(
          'DELETE FROM albums WHERE id NOT IN (SELECT DISTINCT album_id FROM tracks WHERE album_id IS NOT NULL)',
        ).run();
        db.prepare(
          `DELETE FROM artists
           WHERE id NOT IN (SELECT DISTINCT primary_artist_id FROM tracks WHERE primary_artist_id IS NOT NULL)
             AND id NOT IN (SELECT DISTINCT album_artist_id FROM albums WHERE album_artist_id IS NOT NULL)
             AND id NOT IN (SELECT DISTINCT artist_id FROM track_artists)
             AND id NOT IN (SELECT DISTINCT artist_id FROM album_artists)`,
        ).run();
        db.prepare(
          'DELETE FROM genres WHERE id NOT IN (SELECT DISTINCT genre_id FROM track_genres)',
        ).run();
      });
      runDelete(libraryId);
      return existing;
    },
  };

  const scanRuns = {
    startScanRun(input: StartScanRunInput): ScanRun {
      const id = generateId();
      const startedAt = nowIso();
      db.prepare(
        `INSERT INTO scan_runs (id, library_id, triggered_by_user_id, status, started_at)
         VALUES (?, ?, ?, 'running', ?)`,
      ).run(id, input.libraryId, input.triggeredByUserId ?? null, startedAt);
      return this.getById(id);
    },

    updateProgress(scanRunId: string, stats: UpdateScanRunStatsInput): ScanRun {
      db.prepare(
        `UPDATE scan_runs
         SET files_scanned = ?,
             tracks_added = ?,
             tracks_updated = ?,
             tracks_moved = ?,
             tracks_soft_deleted = ?,
             error_count = ?,
             errors_json = ?
         WHERE id = ?`,
      ).run(
        stats.filesScanned,
        stats.tracksAdded,
        stats.tracksUpdated,
        stats.tracksMoved,
        stats.tracksSoftDeleted,
        stats.errors.length,
        JSON.stringify(stats.errors),
        scanRunId,
      );
      return this.getById(scanRunId);
    },

    finishScanRun(
      scanRunId: string,
      status: Exclude<ScanRunStatus, 'running'>,
      stats: UpdateScanRunStatsInput,
    ): ScanRun {
      const finishedAt = nowIso();
      db.prepare(
        `UPDATE scan_runs
         SET status = ?,
             files_scanned = ?,
             tracks_added = ?,
             tracks_updated = ?,
             tracks_moved = ?,
             tracks_soft_deleted = ?,
             error_count = ?,
             errors_json = ?,
             finished_at = ?
         WHERE id = ?`,
      ).run(
        status,
        stats.filesScanned,
        stats.tracksAdded,
        stats.tracksUpdated,
        stats.tracksMoved,
        stats.tracksSoftDeleted,
        stats.errors.length,
        JSON.stringify(stats.errors),
        finishedAt,
        scanRunId,
      );
      return this.getById(scanRunId);
    },

    getById(id: string): ScanRun {
      const row = db
        .prepare<[string], ScanRunRow>('SELECT * FROM scan_runs WHERE id = ?')
        .get(id);
      if (!row) {
        throw new NotFoundError('Diesen Suchlauf gibt es nicht mehr.');
      }
      return mapScanRunRow(row);
    },

    listRecent(limit = 50): ScanRun[] {
      const rows = db
        .prepare<[number], ScanRunRow>(
          'SELECT * FROM scan_runs ORDER BY started_at DESC LIMIT ?',
        )
        .all(limit);
      return rows.map(mapScanRunRow);
    },

    markRunningAsAborted(
      reason = 'Interrupted by previous server shutdown',
    ): number {
      const finishedAt = nowIso();
      const tx = db.transaction(() => {
        const runningRows = db
          .prepare<[], { id: string; errors_json: string }>(
            "SELECT id, errors_json FROM scan_runs WHERE status = 'running'",
          )
          .all();

        const updateStmt = db.prepare<[number, string, string, string]>(
          `UPDATE scan_runs
           SET status = 'failed',
               error_count = ?,
               errors_json = ?,
               finished_at = ?
           WHERE id = ? AND status = 'running'`,
        );

        let updated = 0;
        for (const row of runningRows) {
          let errors: Array<{ filePath: string; error: string }> = [];
          try {
            const parsed: unknown = JSON.parse(row.errors_json);
            if (Array.isArray(parsed)) {
              errors = parsed.filter(
                (entry): entry is { filePath: string; error: string } =>
                  typeof entry === 'object' &&
                  entry !== null &&
                  typeof (entry as { filePath?: unknown }).filePath ===
                    'string' &&
                  typeof (entry as { error?: unknown }).error === 'string',
              );
            }
          } catch {
            errors = [];
          }
          errors.push({ filePath: '.', error: reason });
          const res = updateStmt.run(
            errors.length,
            JSON.stringify(errors),
            finishedAt,
            row.id,
          );
          updated += res.changes;
        }
        return updated;
      });
      return tx();
    },
  };

  const settings = {
    setSetting(
      key: string,
      value: unknown,
      updatedByUserId?: string | null,
    ): Setting {
      const updatedAt = nowIso();
      const serialized = JSON.stringify(value);
      db.prepare(
        `INSERT INTO settings (key, value_json, updated_by_user_id, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           value_json = excluded.value_json,
           updated_by_user_id = excluded.updated_by_user_id,
           updated_at = excluded.updated_at`,
      ).run(key, serialized, updatedByUserId ?? null, updatedAt);
      return this.getSetting(key);
    },

    getSetting(key: string): Setting {
      const row = db
        .prepare<[string], SettingRow>('SELECT * FROM settings WHERE key = ?')
        .get(key);
      if (!row) {
        throw new NotFoundError(`Die Einstellung „${key}“ gibt es nicht.`);
      }
      return mapSettingRow(row);
    },

    listSettings(): Setting[] {
      const rows = db
        .prepare<[], SettingRow>('SELECT * FROM settings ORDER BY key ASC')
        .all();
      return rows.map(mapSettingRow);
    },
  };

  const auditLog = {
    append(input: AppendAuditLogInput): AuditLogEntry {
      const id = generateId();
      const createdAt = nowIso();
      db.prepare(
        `INSERT INTO audit_log (id, actor_user_id, action, target_type, target_id, ip_address, metadata_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        input.actorUserId ?? null,
        input.action,
        input.targetType ?? null,
        input.targetId ?? null,
        input.ipAddress ?? null,
        JSON.stringify(input.metadata ?? {}),
        createdAt,
      );
      const row = db
        .prepare<[string], AuditLogRow>('SELECT * FROM audit_log WHERE id = ?')
        .get(id);
      if (!row) {
        throw new DatabaseError('Audit log entry missing after insert');
      }
      return mapAuditLogRow(row);
    },

    listRecent(limit = 100): AuditLogEntry[] {
      const rows = db
        .prepare<[number], AuditLogRow>(
          'SELECT * FROM audit_log ORDER BY created_at DESC LIMIT ?',
        )
        .all(limit);
      return rows.map(mapAuditLogRow);
    },
  };
  interface SubsonicAppPasswordRow {
    user_id: string;
    encrypted_secret: string;
    created_at: string;
    last_used_at: string | null;
  }

  const subsonicAppPasswords = {
    getForUser(userId: string): {
      userId: string;
      encryptedSecret: string;
      createdAt: string;
      lastUsedAt: string | null;
    } | null {
      const row = stmtCache
        .prepare<[string], SubsonicAppPasswordRow>(
          `SELECT user_id, encrypted_secret, created_at, last_used_at
           FROM user_subsonic_app_passwords
           WHERE user_id = ?`,
        )
        .get(userId);
      if (!row) {
        return null;
      }
      return {
        userId: row.user_id,
        encryptedSecret: row.encrypted_secret,
        createdAt: row.created_at,
        lastUsedAt: row.last_used_at,
      };
    },

    upsertForUser(
      userId: string,
      encryptedSecret: string,
    ): {
      userId: string;
      createdAt: string;
      lastUsedAt: string | null;
    } {
      const createdAt = nowIso();
      stmtCache
        .prepare<[string, string, string]>(
          `INSERT INTO user_subsonic_app_passwords (user_id, encrypted_secret, created_at, last_used_at)
           VALUES (?, ?, ?, NULL)
           ON CONFLICT(user_id) DO UPDATE SET
             encrypted_secret = excluded.encrypted_secret,
             created_at = excluded.created_at,
             last_used_at = NULL`,
        )
        .run(userId, encryptedSecret, createdAt);
      return {
        userId,
        createdAt,
        lastUsedAt: null,
      };
    },

    touchLastUsed(userId: string): void {
      stmtCache
        .prepare<[string, string]>(
          'UPDATE user_subsonic_app_passwords SET last_used_at = ? WHERE user_id = ?',
        )
        .run(nowIso(), userId);
    },

    revokeForUser(userId: string): boolean {
      const res = stmtCache
        .prepare<[string]>(
          'DELETE FROM user_subsonic_app_passwords WHERE user_id = ?',
        )
        .run(userId);
      return res.changes > 0;
    },
  };

  return {
    roles,
    users,
    sessions,
    apiKeys,
    subsonicAppPasswords,
    invitations,
    libraries,
    scanRuns,
    settings,
    auditLog,
  };
}
