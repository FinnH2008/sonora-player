import crypto from 'node:crypto';
import {
  computeAuthoritativeJamPositionMs,
  DatabaseError,
  DEFAULT_PARTY_PERMISSIONS,
  ForbiddenError,
  type JamControlAction,
  type JamParticipant,
  type JamRole,
  type JamSession,
  type JamSessionStatus,
  type JamSessionSummary,
  type JamSuggestion,
  type JamSuggestionStatus,
  type JamTrackVotes,
  NotFoundError,
  type PartyGuestActionRequest,
  type PartyGuestEntry,
  PartyGuestEntrySchema,
  type PartyPermissions,
  PartyPermissionsSchema,
  type Track,
  type UpdatePartyPermissionsRequest,
  ValidationError,
} from '@sonora/core';
import { z } from 'zod';
import { createStatementCache, type SqliteDatabase } from '../index.js';
import type { createAuthAndAdminRepositories } from './auth-admin-repos.js';
import type { createCatalogAndPlaylistRepositories } from './catalog-playlist-repos.js';

type UsersRepo = ReturnType<typeof createAuthAndAdminRepositories>['users'];
type CatalogRepo = ReturnType<
  typeof createCatalogAndPlaylistRepositories
>['catalog'];
import { nowIso, generateId, parseStringArrayJson } from './shared.js';

export function createJamRepositories(
  db: SqliteDatabase,
  users: UsersRepo,
  catalog: CatalogRepo,
) {
  const stmtCache = createStatementCache(db);
  interface JamSessionRow {
    id: string;
    name: string;
    host_user_id: string;
    host_username: string;
    invite_code: string;
    status: JamSessionStatus;
    current_track_id: string | null;
    queue_track_ids_json: string;
    current_index: number;
    is_playing: number;
    base_position_ms: number;
    anchor_server_time_ms: number;
    playback_rate: number;
    revision: number;
    invited_user_ids_json: string;
    party_permissions_json?: string;
    party_guests_json?: string;
    created_at: string;
    updated_at: string;
  }

  interface JamParticipantRow {
    session_id: string;
    user_id: string;
    username: string;
    role: JamRole;
    joined_at: string;
    last_seen_at: string;
  }

  interface JamSuggestionRow {
    id: string;
    session_id: string;
    user_id: string;
    username: string;
    track_id: string;
    note: string | null;
    status: JamSuggestionStatus;
    created_at: string;
    resolved_at: string | null;
  }

  const PartyGuestsArraySchema = z.array(PartyGuestEntrySchema);

  function parseStringIdsArray(raw: string): string[] {
    return parseStringArrayJson(raw).filter((s) => s.length > 0);
  }

  function parsePartyPermissions(raw?: string): PartyPermissions {
    if (!raw) return { ...DEFAULT_PARTY_PERMISSIONS };
    try {
      const parsed: unknown = JSON.parse(raw);
      const res = PartyPermissionsSchema.safeParse(parsed);
      return res.success ? res.data : { ...DEFAULT_PARTY_PERMISSIONS };
    } catch {
      return { ...DEFAULT_PARTY_PERMISSIONS };
    }
  }

  function parsePartyGuests(raw?: string): PartyGuestEntry[] {
    if (!raw) return [];
    try {
      const parsed: unknown = JSON.parse(raw);
      const res = PartyGuestsArraySchema.safeParse(parsed);
      return res.success ? res.data : [];
    } catch {
      return [];
    }
  }

  function assertPartySessionNotTimedOut(
    row: JamSessionRow,
    permissions: PartyPermissions,
    nowMs: number,
  ): void {
    if (permissions.sessionTimeoutMinutes <= 0) return;
    const createdMs = Date.parse(row.created_at);
    if (
      Number.isFinite(createdMs) &&
      nowMs - createdMs > permissions.sessionTimeoutMinutes * 60_000
    ) {
      throw new ForbiddenError('Diese Party ist abgelaufen.');
    }
  }

  /** The running party behind an invite code, if guests may enter it. */
  function requireOpenParty(
    inviteCode: string,
    nowMs: number,
  ): { row: JamSessionRow; permissions: PartyPermissions } {
    const row = stmtCache
      .prepare<[string], JamSessionRow>(
        `SELECT
           js.*,
           u.username AS host_username
         FROM jam_sessions js
         INNER JOIN users u ON u.id = js.host_user_id
         WHERE js.invite_code = ? AND js.status = 'active'`,
      )
      .get(inviteCode.trim().toUpperCase());
    if (!row) {
      throw new NotFoundError('Zu diesem Code läuft gerade keine Party.');
    }
    const permissions = parsePartyPermissions(row.party_permissions_json);
    if (!permissions.partyModeEnabled || !permissions.guestAccessEnabled) {
      throw new ForbiddenError('Diese Party ist für Gäste gerade geschlossen.');
    }
    assertPartySessionNotTimedOut(row, permissions, nowMs);
    return { row, permissions };
  }

  function requireGuest(row: JamSessionRow, guestId: string): PartyGuestEntry {
    const guest = parsePartyGuests(row.party_guests_json).find(
      (entry) => entry.guestId === guestId,
    );
    if (!guest) {
      throw new ForbiddenError(
        'Bitte tritt der Party zuerst mit deinem Namen bei.',
      );
    }
    if (guest.isBlocked) {
      throw new ForbiddenError('Der Gastgeber hat dich gesperrt.');
    }
    return guest;
  }

  /** Guests see exactly the libraries their host may see (null = all). */
  function hostLibraryIds(row: JamSessionRow): string[] | null {
    return users.getEffectiveAllowedLibraryIds(
      users.getUserById(row.host_user_id),
    );
  }

  function generateJamInviteCode(): string {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const bytes = crypto.randomBytes(8);
    let out = '';
    for (const b of bytes) {
      out += alphabet[b % alphabet.length] ?? 'A';
    }
    return out;
  }

  function findUserByIdOptional(userId: string) {
    try {
      return users.getUserById(userId);
    } catch {
      return null;
    }
  }

  function findTrackByIdOptional(trackId: string): Track | null {
    try {
      return catalog.getActiveEnabledTrackById(trackId);
    } catch {
      return null;
    }
  }

  /**
   * Warteschlange ohne Titel, die inzwischen gelöscht oder ausgeblendet sind.
   * Der Zeiger rückt entsprechend auf. Ist der laufende Titel selbst weg,
   * zeigt er auf den nächsten und kann damit hinter dem Ende stehen.
   */
  function resolvePlayableQueue(
    row: JamSessionRow,
    trackById: ReadonlyMap<string, Track>,
  ): { trackIds: string[]; currentIndex: number } {
    const storedIds = parseStringIdsArray(row.queue_track_ids_json);
    const isPlayable = (trackId: string) => trackById.has(trackId);
    return {
      trackIds: storedIds.filter(isPlayable),
      currentIndex: storedIds.slice(0, row.current_index).filter(isPlayable)
        .length,
    };
  }

  function readVotes(
    sessionId: string,
    guests: readonly PartyGuestEntry[],
  ): JamTrackVotes[] {
    const rows = stmtCache
      .prepare<
        [string],
        { track_id: string; voter_key: string; username: string | null }
      >(
        `SELECT jv.track_id, jv.voter_key, u.username
         FROM jam_votes jv
         LEFT JOIN users u ON jv.voter_key = 'u-' || u.id
         WHERE jv.session_id = ?
         ORDER BY jv.created_at ASC, jv.voter_key ASC`,
      )
      .all(sessionId);
    const guestNames = new Map(
      guests.map((guest) => [`g-${guest.guestId}`, guest.nickname]),
    );
    const byTrack = new Map<string, JamTrackVotes>();
    for (const row of rows) {
      const name = row.username ?? guestNames.get(row.voter_key);
      if (!name) continue;
      const entry = byTrack.get(row.track_id) ?? {
        trackId: row.track_id,
        voters: [],
      };
      entry.voters.push({ key: row.voter_key, name });
      byTrack.set(row.track_id, entry);
    }
    return [...byTrack.values()];
  }

  /** Setzt oder löscht eine Stimme und sortiert neu, was noch kommt. */
  function applyVote(params: {
    sessionId: string;
    voterKey: string;
    trackId: string;
    isOn: boolean;
    nowMs: number;
  }): void {
    const row = selectJamSessionRowById(params.sessionId);
    if (!row || row.status !== 'active') {
      throw new NotFoundError('Diese Party läuft nicht mehr.');
    }
    if (
      parsePartyPermissions(row.party_permissions_json).queueMode !== 'vote'
    ) {
      throw new ForbiddenError('Auf dieser Party wird nicht abgestimmt.');
    }
    const upcoming = parseStringIdsArray(row.queue_track_ids_json).slice(
      row.current_index + 1,
    );
    if (!upcoming.includes(params.trackId)) {
      throw new NotFoundError('Dieser Titel steht nicht mehr zur Wahl.');
    }
    if (params.isOn) {
      stmtCache
        .prepare<[string, string, string, string]>(
          `INSERT OR IGNORE INTO jam_votes
             (session_id, track_id, voter_key, created_at)
           VALUES (?, ?, ?, ?)`,
        )
        .run(
          row.id,
          params.trackId,
          params.voterKey,
          new Date(params.nowMs).toISOString(),
        );
    } else {
      stmtCache
        .prepare<[string, string, string]>(
          `DELETE FROM jam_votes
           WHERE session_id = ? AND track_id = ? AND voter_key = ?`,
        )
        .run(row.id, params.trackId, params.voterKey);
    }
    sortQueueByVotes(row);
  }

  /** Meiste Stimmen zuerst. Bei Gleichstand bleibt die Reihenfolge stehen. */
  function sortQueueByVotes(row: JamSessionRow): void {
    const ids = parseStringIdsArray(row.queue_track_ids_json);
    const guests = parsePartyGuests(row.party_guests_json);
    const counts = new Map(
      readVotes(row.id, guests).map((entry) => [
        entry.trackId,
        entry.voters.length,
      ]),
    );
    const upcoming = ids.slice(row.current_index + 1).map((trackId) => {
      // Steht ein Titel doppelt an, zählt nur sein erster Platz.
      const count = counts.get(trackId) ?? 0;
      counts.delete(trackId);
      return { trackId, count };
    });
    upcoming.sort((a, b) => b.count - a.count);
    stmtCache
      .prepare<[string, string, string]>(
        `UPDATE jam_sessions
         SET queue_track_ids_json = ?, revision = revision + 1, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        JSON.stringify([
          ...ids.slice(0, row.current_index + 1),
          ...upcoming.map((entry) => entry.trackId),
        ]),
        nowIso(),
        row.id,
      );
  }

  function hydrateJamSessionRow(
    row: JamSessionRow,
    options?: {
      connectedUserIds?: ReadonlySet<string> | undefined;
      nowMs?: number | undefined;
    },
  ): JamSession {
    const nowMs = options?.nowMs ?? Date.now();
    const connectedSet = options?.connectedUserIds;
    const invitedUserIds = parseStringIdsArray(row.invited_user_ids_json);

    const participantRows = stmtCache
      .prepare<[string], JamParticipantRow>(
        `SELECT
           jp.session_id,
           jp.user_id,
           u.username,
           jp.role,
           jp.joined_at,
           jp.last_seen_at
         FROM jam_participants jp
         INNER JOIN users u ON u.id = jp.user_id
         WHERE jp.session_id = ?
         ORDER BY CASE WHEN jp.role = 'host' THEN 0 ELSE 1 END ASC, jp.joined_at ASC`,
      )
      .all(row.id);

    const participants: JamParticipant[] = participantRows.map((p) => ({
      sessionId: p.session_id,
      userId: p.user_id,
      username: p.username,
      role: p.role,
      connected: connectedSet ? connectedSet.has(p.user_id) : false,
      joinedAt: p.joined_at,
      lastSeenAt: p.last_seen_at,
    }));

    const suggestionRows = stmtCache
      .prepare<[string], JamSuggestionRow>(
        `SELECT
           js.id,
           js.session_id,
           js.user_id,
           u.username,
           js.track_id,
           js.note,
           js.status,
           js.created_at,
           js.resolved_at
         FROM jam_suggestions js
         INNER JOIN users u ON u.id = js.user_id
         WHERE js.session_id = ?
         ORDER BY js.created_at DESC
         LIMIT 50`,
      )
      .all(row.id);

    const lookupTrackIds = [
      ...parseStringIdsArray(row.queue_track_ids_json),
      ...(row.current_track_id ? [row.current_track_id] : []),
      ...suggestionRows.map((s) => s.track_id),
    ];
    const trackById = catalog.getActiveEnabledTracksByIds(lookupTrackIds);

    const queue = resolvePlayableQueue(row, trackById);
    const queueTracks: Track[] = [];
    for (const trackId of queue.trackIds) {
      const fetched = trackById.get(trackId);
      if (fetched) {
        queueTracks.push(fetched);
      }
    }

    const currentTrack: Track | null = row.current_track_id
      ? (trackById.get(row.current_track_id) ?? null)
      : null;

    const suggestions: JamSuggestion[] = [];
    for (const s of suggestionRows) {
      const track = trackById.get(s.track_id);
      if (!track) continue;
      suggestions.push({
        id: s.id,
        sessionId: s.session_id,
        userId: s.user_id,
        username: s.username,
        trackId: s.track_id,
        track,
        note: s.note,
        status: s.status,
        createdAt: s.created_at,
        resolvedAt: s.resolved_at,
      });
    }

    const isPlaying = row.is_playing === 1;
    const currentPositionMs = computeAuthoritativeJamPositionMs(
      {
        isPlaying,
        basePositionMs: row.base_position_ms,
        anchorServerTimeMs: row.anchor_server_time_ms,
        playbackRate: row.playback_rate,
        trackDurationMs: currentTrack?.durationMs ?? null,
      },
      nowMs,
    );

    const partyPermissions = parsePartyPermissions(row.party_permissions_json);
    const partyGuests = parsePartyGuests(row.party_guests_json);

    return {
      id: row.id,
      name: row.name,
      hostUserId: row.host_user_id,
      hostUsername: row.host_username,
      inviteCode: row.invite_code,
      status: row.status,
      currentTrackId: row.current_track_id,
      currentTrack,
      queueTrackIds: queue.trackIds,
      queueTracks,
      currentIndex: Math.min(
        queue.currentIndex,
        Math.max(0, queue.trackIds.length - 1),
      ),
      isPlaying,
      basePositionMs: row.base_position_ms,
      anchorServerTimeMs: row.anchor_server_time_ms,
      currentPositionMs,
      serverTimeMs: nowMs,
      playbackRate: row.playback_rate,
      revision: row.revision,
      invitedUserIds,
      participants,
      suggestions,
      votes: readVotes(row.id, partyGuests),
      partyPermissions,
      partyGuests,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  function selectJamSessionRowById(
    sessionId: string,
  ): JamSessionRow | undefined {
    return stmtCache
      .prepare<[string], JamSessionRow>(
        `SELECT
           js.*,
           u.username AS host_username
         FROM jam_sessions js
         INNER JOIN users u ON u.id = js.host_user_id
         WHERE js.id = ?`,
      )
      .get(sessionId);
  }

  function applyControlActionInternal(params: {
    row: JamSessionRow;
    control: JamControlAction;
    nowMs: number;
  }): void {
    const { row, control, nowMs } = params;
    const now = nowIso();
    const tracksById = catalog.getActiveEnabledTracksByIds([
      ...parseStringIdsArray(row.queue_track_ids_json),
      ...(row.current_track_id ? [row.current_track_id] : []),
    ]);
    const queue = resolvePlayableQueue(row, tracksById);
    let queueIds = queue.trackIds;
    let currentIndex = queue.currentIndex;
    let currentTrackId = row.current_track_id;
    let isPlaying = row.is_playing === 1;
    const currentTrackIsGone =
      currentTrackId !== null && !tracksById.has(currentTrackId);

    let basePositionMs = computeAuthoritativeJamPositionMs(
      {
        isPlaying,
        basePositionMs: row.base_position_ms,
        anchorServerTimeMs: row.anchor_server_time_ms,
        playbackRate: row.playback_rate,
        trackDurationMs: currentTrackId
          ? (tracksById.get(currentTrackId)?.durationMs ?? null)
          : null,
      },
      nowMs,
    );

    if (currentTrackIsGone) {
      // Der nächste Titel der Schlange übernimmt, am Ende wird es still.
      currentTrackId = queueIds[currentIndex] ?? null;
      currentIndex = Math.min(currentIndex, Math.max(0, queueIds.length - 1));
      basePositionMs = 0;
      isPlaying = isPlaying && currentTrackId !== null;
    }
    const currentTrack = currentTrackId
      ? (tracksById.get(currentTrackId) ?? null)
      : null;

    switch (control.action) {
      case 'play': {
        if (typeof control.positionMs === 'number') {
          basePositionMs = Math.max(0, Math.round(control.positionMs));
        }
        if (!currentTrackId && queueIds.length > 0) {
          currentIndex = Math.min(currentIndex, queueIds.length - 1);
          currentTrackId = queueIds[currentIndex] ?? null;
        }
        isPlaying = Boolean(currentTrackId);
        break;
      }
      case 'pause': {
        if (typeof control.positionMs === 'number') {
          basePositionMs = Math.max(0, Math.round(control.positionMs));
        }
        isPlaying = false;
        break;
      }
      case 'seek': {
        const maxDur = currentTrack?.durationMs ?? null;
        const requested = Math.max(0, Math.round(control.positionMs));
        basePositionMs =
          maxDur !== null && maxDur > 0
            ? Math.min(requested, maxDur)
            : requested;
        break;
      }
      case 'next': {
        // Ein verschwundener Titel hat oben schon Platz gemacht.
        if (queueIds.length > 0 && !currentTrackIsGone) {
          const nextIdx = Math.min(currentIndex + 1, queueIds.length - 1);
          currentIndex = nextIdx;
          currentTrackId = queueIds[currentIndex] ?? null;
          basePositionMs = 0;
        }
        break;
      }
      case 'previous': {
        if (basePositionMs > 3000) {
          basePositionMs = 0;
        } else if (queueIds.length > 0) {
          const prevIdx = Math.max(0, currentIndex - 1);
          currentIndex = prevIdx;
          currentTrackId = queueIds[currentIndex] ?? null;
          basePositionMs = 0;
        }
        break;
      }
      case 'select_queue_index': {
        if (control.index < 0 || control.index >= queueIds.length) {
          throw new ValidationError(
            'Diese Stelle gibt es in der Warteschlange nicht mehr.',
          );
        }
        currentIndex = control.index;
        currentTrackId = queueIds[currentIndex] ?? null;
        basePositionMs = 0;
        if (typeof control.isPlaying === 'boolean') {
          isPlaying = control.isPlaying && Boolean(currentTrackId);
        }
        break;
      }
      case 'set_queue': {
        const validTracksById = catalog.getActiveEnabledTracksByIds(
          control.trackIds,
        );
        const validIds: string[] = [];
        for (const tid of control.trackIds) {
          if (validTracksById.has(tid)) {
            validIds.push(tid);
          }
        }
        queueIds = validIds;
        if (queueIds.length === 0) {
          currentIndex = 0;
          currentTrackId = null;
          basePositionMs = 0;
          isPlaying = false;
        } else {
          currentIndex = Math.min(
            Math.max(0, control.currentIndex ?? 0),
            queueIds.length - 1,
          );
          currentTrackId = queueIds[currentIndex] ?? null;
          basePositionMs = 0;
          if (typeof control.isPlaying === 'boolean') {
            isPlaying = control.isPlaying;
          }
        }
        break;
      }
      case 'append_queue': {
        const track = findTrackByIdOptional(control.trackId);
        if (!track) {
          throw new NotFoundError('Diesen Titel gibt es nicht mehr.');
        }
        if (queueIds.length === 0) {
          queueIds = [track.id];
          currentIndex = 0;
          currentTrackId = track.id;
          basePositionMs = 0;
        } else if (control.playNext) {
          const insertAt = Math.min(currentIndex + 1, queueIds.length);
          queueIds.splice(insertAt, 0, track.id);
        } else {
          queueIds.push(track.id);
        }
        break;
      }
      case 'remove_queue_index': {
        if (control.index < 0 || control.index >= queueIds.length) {
          throw new ValidationError(
            'Diese Stelle gibt es in der Warteschlange nicht mehr.',
          );
        }
        queueIds.splice(control.index, 1);
        if (queueIds.length === 0) {
          currentIndex = 0;
          currentTrackId = null;
          basePositionMs = 0;
          isPlaying = false;
        } else if (control.index < currentIndex) {
          currentIndex = Math.max(0, currentIndex - 1);
        } else if (control.index === currentIndex) {
          currentIndex = Math.min(currentIndex, queueIds.length - 1);
          currentTrackId = queueIds[currentIndex] ?? null;
          basePositionMs = 0;
        }
        break;
      }
      case 'move_queue_item': {
        if (
          control.fromIndex < 0 ||
          control.fromIndex >= queueIds.length ||
          control.toIndex < 0 ||
          control.toIndex >= queueIds.length
        ) {
          throw new ValidationError(
            'Diese Stelle gibt es in der Warteschlange nicht mehr.',
          );
        }
        if (control.fromIndex !== control.toIndex) {
          const [moved] = queueIds.splice(control.fromIndex, 1);
          if (moved) {
            queueIds.splice(control.toIndex, 0, moved);
            if (currentIndex === control.fromIndex) {
              currentIndex = control.toIndex;
            } else if (
              control.fromIndex < currentIndex &&
              control.toIndex >= currentIndex
            ) {
              currentIndex = Math.max(0, currentIndex - 1);
            } else if (
              control.fromIndex > currentIndex &&
              control.toIndex <= currentIndex
            ) {
              currentIndex = Math.min(queueIds.length - 1, currentIndex + 1);
            }
          }
        }
        break;
      }
    }

    stmtCache
      .prepare<
        [string | null, string, number, number, number, number, string, string]
      >(
        `UPDATE jam_sessions
         SET current_track_id = ?,
             queue_track_ids_json = ?,
             current_index = ?,
             is_playing = ?,
             base_position_ms = ?,
             anchor_server_time_ms = ?,
             revision = revision + 1,
             updated_at = ?
         WHERE id = ?`,
      )
      .run(
        currentTrackId,
        JSON.stringify(queueIds),
        currentIndex,
        isPlaying ? 1 : 0,
        basePositionMs,
        nowMs,
        now,
        row.id,
      );
    // Was läuft oder nicht mehr ansteht, startet beim nächsten Mal bei null.
    stmtCache
      .prepare<[string, string]>(
        `DELETE FROM jam_votes
         WHERE session_id = ?
           AND track_id NOT IN (SELECT value FROM json_each(?))`,
      )
      .run(row.id, JSON.stringify(queueIds.slice(currentIndex + 1)));
  }

  const jams = {
    createSession(input: {
      name: string;
      hostUserId: string;
      initialTrackIds?: string[] | undefined;
      currentTrackId?: string | null | undefined;
      invitedUserIds?: string[] | undefined;
      isPlaying?: boolean | undefined;
      positionMs?: number | undefined;
      partyPermissions?:
        | { [K in keyof PartyPermissions]?: PartyPermissions[K] | undefined }
        | undefined;
      nowMs?: number | undefined;
      connectedUserIds?: ReadonlySet<string> | undefined;
    }): JamSession {
      const now = nowIso();
      const nowMs = input.nowMs ?? Date.now();
      const id = generateId();

      const requestedInitialIds = input.initialTrackIds ?? [];
      const idsToValidate = input.currentTrackId
        ? [...requestedInitialIds, input.currentTrackId]
        : requestedInitialIds;
      const validTracksById =
        catalog.getActiveEnabledTracksByIds(idsToValidate);

      const validQueueIds: string[] = [];
      for (const tid of requestedInitialIds) {
        if (validTracksById.has(tid)) {
          validQueueIds.push(tid);
        }
      }

      let currentTrackId: string | null = null;
      let currentIndex = 0;

      if (input.currentTrackId && validTracksById.has(input.currentTrackId)) {
        currentTrackId = input.currentTrackId;
        const idx = validQueueIds.indexOf(currentTrackId);
        if (idx >= 0) {
          currentIndex = idx;
        } else {
          validQueueIds.unshift(currentTrackId);
          currentIndex = 0;
        }
      } else if (validQueueIds.length > 0) {
        currentTrackId = validQueueIds[0] ?? null;
        currentIndex = 0;
      }

      const invitedSet = new Set<string>();
      for (const uid of input.invitedUserIds ?? []) {
        if (uid !== input.hostUserId && findUserByIdOptional(uid)) {
          invitedSet.add(uid);
        }
      }

      let inviteCode = generateJamInviteCode();
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const collision = db
          .prepare<[string], { id: string }>(
            'SELECT id FROM jam_sessions WHERE invite_code = ?',
          )
          .get(inviteCode);
        if (!collision) break;
        inviteCode = generateJamInviteCode();
      }

      const isPlaying = Boolean(input.isPlaying && currentTrackId);
      const basePositionMs = Math.max(0, Math.round(input.positionMs ?? 0));
      const initialPermissions = PartyPermissionsSchema.parse({
        ...DEFAULT_PARTY_PERMISSIONS,
        ...(input.partyPermissions ?? {}),
      });

      const tx = db.transaction(() => {
        db.prepare(
          `INSERT INTO jam_sessions (
             id, name, host_user_id, invite_code, status,
             current_track_id, queue_track_ids_json, current_index,
             is_playing, base_position_ms, anchor_server_time_ms,
             playback_rate, revision, invited_user_ids_json,
             party_permissions_json, party_guests_json,
             created_at, updated_at
           ) VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, 1.0, 1, ?, ?, '[]', ?, ?)`,
        ).run(
          id,
          input.name.trim(),
          input.hostUserId,
          inviteCode,
          currentTrackId,
          JSON.stringify(validQueueIds),
          currentIndex,
          isPlaying ? 1 : 0,
          basePositionMs,
          nowMs,
          JSON.stringify([...invitedSet]),
          JSON.stringify(initialPermissions),
          now,
          now,
        );

        db.prepare(
          `INSERT INTO jam_participants (
             session_id, user_id, role, joined_at, last_seen_at
           ) VALUES (?, ?, 'host', ?, ?)`,
        ).run(id, input.hostUserId, now, now);
      });

      tx();

      const row = selectJamSessionRowById(id);
      if (!row) {
        throw new DatabaseError('Failed to create Jam session');
      }
      return hydrateJamSessionRow(row, {
        connectedUserIds: input.connectedUserIds,
        nowMs,
      });
    },

    getSessionById(
      sessionId: string,
      options?: {
        connectedUserIds?: ReadonlySet<string> | undefined;
        nowMs?: number | undefined;
      },
    ): JamSession | undefined {
      const row = selectJamSessionRowById(sessionId);
      if (!row) return undefined;
      return hydrateJamSessionRow(row, options);
    },

    getSessionByInviteCode(
      inviteCode: string,
      options?: {
        connectedUserIds?: ReadonlySet<string> | undefined;
        nowMs?: number | undefined;
      },
    ): JamSession | undefined {
      const normalized = inviteCode.trim().toUpperCase();
      const row = stmtCache
        .prepare<[string], JamSessionRow>(
          `SELECT
             js.*,
             u.username AS host_username
           FROM jam_sessions js
           INNER JOIN users u ON u.id = js.host_user_id
           WHERE js.invite_code = ? AND js.status = 'active'`,
        )
        .get(normalized);
      if (!row) return undefined;
      return hydrateJamSessionRow(row, options);
    },

    getSessionSyncSnapshot(sessionId: string): {
      id: string;
      revision: number;
      currentTrackId: string | null;
      currentIndex: number;
      isPlaying: boolean;
      basePositionMs: number;
      anchorServerTimeMs: number;
      playbackRate: number;
      currentTrackDurationMs: number | null;
      /** Der laufende Titel wurde gelöscht oder seine Mediathek ausgeblendet. */
      currentTrackIsGone: boolean;
      status: JamSessionStatus;
    } | null {
      const row = stmtCache
        .prepare<
          [string],
          {
            id: string;
            revision: number;
            current_track_id: string | null;
            current_index: number;
            is_playing: number;
            base_position_ms: number;
            anchor_server_time_ms: number;
            playback_rate: number;
            status: JamSessionStatus;
            current_track_duration_ms: number | null;
            current_track_is_gone: number;
          }
        >(
          `SELECT
             js.id,
             js.revision,
             js.current_track_id,
             (SELECT COUNT(*)
              FROM json_each(js.queue_track_ids_json) q
              JOIN tracks qt ON qt.id = q.value AND qt.deleted_at IS NULL
              JOIN libraries ql ON ql.id = qt.library_id AND ql.is_enabled = 1
              WHERE q.key < js.current_index) AS current_index,
             js.is_playing,
             js.base_position_ms,
             js.anchor_server_time_ms,
             js.playback_rate,
             js.status,
             t.duration_ms AS current_track_duration_ms,
             (js.current_track_id IS NOT NULL AND t.id IS NULL)
               AS current_track_is_gone
           FROM jam_sessions js
           LEFT JOIN tracks t
             ON t.id = js.current_track_id
            AND t.deleted_at IS NULL
            AND t.library_id IN (SELECT id FROM libraries WHERE is_enabled = 1)
           WHERE js.id = ?`,
        )
        .get(sessionId);
      if (!row) {
        return null;
      }
      return {
        id: row.id,
        revision: row.revision,
        currentTrackId: row.current_track_id,
        currentIndex: row.current_index,
        isPlaying: row.is_playing === 1,
        basePositionMs: row.base_position_ms,
        anchorServerTimeMs: row.anchor_server_time_ms,
        playbackRate: row.playback_rate,
        currentTrackDurationMs: row.current_track_duration_ms,
        currentTrackIsGone: row.current_track_is_gone === 1,
        status: row.status,
      };
    },

    isUserParticipant(sessionId: string, userId: string): boolean {
      const row = stmtCache
        .prepare<[string, string], { role: JamRole }>(
          `SELECT role FROM jam_participants WHERE session_id = ? AND user_id = ?`,
        )
        .get(sessionId, userId);
      return Boolean(row);
    },

    canUserViewSession(sessionId: string, userId: string): boolean {
      const row = selectJamSessionRowById(sessionId);
      if (!row || row.status !== 'active') return false;
      if (row.host_user_id === userId) return true;
      if (this.isUserParticipant(sessionId, userId)) return true;
      const invited = parseStringIdsArray(row.invited_user_ids_json);
      return invited.includes(userId);
    },

    listAccessibleSessions(
      userId: string,
      options?: {
        connectedUsersBySession?:
          ReadonlyMap<string, ReadonlySet<string>> | undefined;
        nowMs?: number | undefined;
      },
    ): JamSessionSummary[] {
      const rows = stmtCache
        .prepare<[], JamSessionRow>(
          `SELECT
             js.*,
             u.username AS host_username
           FROM jam_sessions js
           INNER JOIN users u ON u.id = js.host_user_id
           WHERE js.status = 'active'
           ORDER BY js.updated_at DESC
           LIMIT 50`,
        )
        .all();

      if (rows.length === 0) {
        return [];
      }

      const sessionIds = rows.map((r) => r.id);
      const placeholders = sessionIds.map(() => '?').join(', ');
      const allParticipants = db
        .prepare<
          string[],
          { session_id: string; user_id: string; role: JamRole }
        >(
          `SELECT session_id, user_id, role
           FROM jam_participants
           WHERE session_id IN (${placeholders})`,
        )
        .all(...sessionIds);

      const participantsBySession = new Map<
        string,
        Array<{ user_id: string; role: JamRole }>
      >();
      for (const p of allParticipants) {
        const list = participantsBySession.get(p.session_id) ?? [];
        list.push({ user_id: p.user_id, role: p.role });
        participantsBySession.set(p.session_id, list);
      }

      const accessible: Array<{
        row: JamSessionRow;
        participantRows: Array<{ user_id: string; role: JamRole }>;
        myRole: JamRole | null;
        isInvited: boolean;
      }> = [];
      const currentTrackIds: string[] = [];

      for (const row of rows) {
        const participantRows = participantsBySession.get(row.id) ?? [];
        const myParticipant = participantRows.find((p) => p.user_id === userId);
        const invitedIds = parseStringIdsArray(row.invited_user_ids_json);
        const isInvited = invitedIds.includes(userId);

        if (!myParticipant && !isInvited) {
          continue;
        }

        if (row.current_track_id) {
          currentTrackIds.push(row.current_track_id);
        }

        accessible.push({
          row,
          participantRows,
          myRole: myParticipant?.role ?? null,
          isInvited,
        });
      }

      const trackById = catalog.getActiveEnabledTracksByIds(currentTrackIds);

      return accessible.map(({ row, participantRows, myRole, isInvited }) => {
        const connectedSet = options?.connectedUsersBySession?.get(row.id);
        let connectedCount = 0;
        if (connectedSet) {
          for (const p of participantRows) {
            if (connectedSet.has(p.user_id)) {
              connectedCount += 1;
            }
          }
        }

        const currentTrack = row.current_track_id
          ? (trackById.get(row.current_track_id) ?? null)
          : null;

        return {
          id: row.id,
          name: row.name,
          hostUserId: row.host_user_id,
          hostUsername: row.host_username,
          currentTrack,
          isPlaying: row.is_playing === 1,
          participantCount: participantRows.length,
          connectedCount,
          myRole,
          isInvited,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        };
      });
    },

    inviteUser(params: {
      sessionId: string;
      actorUserId: string;
      targetUserId: string;
      connectedUserIds?: ReadonlySet<string> | undefined;
      nowMs?: number | undefined;
    }): JamSession {
      const row = selectJamSessionRowById(params.sessionId);
      if (!row || row.status !== 'active') {
        throw new NotFoundError('Diese Party läuft nicht mehr.');
      }
      if (row.host_user_id !== params.actorUserId) {
        throw new ForbiddenError('Nur der Gastgeber kann einladen.');
      }
      const targetUser = findUserByIdOptional(params.targetUserId);
      if (!targetUser || !targetUser.isActive) {
        throw new NotFoundError('Dieses Konto gibt es nicht.');
      }

      const invited = new Set(parseStringIdsArray(row.invited_user_ids_json));
      invited.add(targetUser.id);
      const now = nowIso();

      db.prepare(
        `UPDATE jam_sessions
         SET invited_user_ids_json = ?, revision = revision + 1, updated_at = ?
         WHERE id = ?`,
      ).run(JSON.stringify([...invited]), now, params.sessionId);

      const updated = selectJamSessionRowById(params.sessionId);
      if (!updated) throw new NotFoundError('Diese Party läuft nicht mehr.');
      return hydrateJamSessionRow(updated, {
        connectedUserIds: params.connectedUserIds,
        nowMs: params.nowMs,
      });
    },

    joinSession(params: {
      sessionId: string;
      userId: string;
      inviteCode?: string | undefined;
      connectedUserIds?: ReadonlySet<string> | undefined;
      nowMs?: number | undefined;
    }): JamSession {
      const row = selectJamSessionRowById(params.sessionId);
      if (!row || row.status !== 'active') {
        throw new NotFoundError('Diese Party läuft nicht mehr.');
      }

      const existing = db
        .prepare<[string, string], { role: JamRole }>(
          `SELECT role FROM jam_participants WHERE session_id = ? AND user_id = ?`,
        )
        .get(params.sessionId, params.userId);

      const now = nowIso();
      if (existing) {
        db.prepare(
          `UPDATE jam_participants SET last_seen_at = ? WHERE session_id = ? AND user_id = ?`,
        ).run(now, params.sessionId, params.userId);
        return hydrateJamSessionRow(row, {
          connectedUserIds: params.connectedUserIds,
          nowMs: params.nowMs,
        });
      }

      const invitedIds = parseStringIdsArray(row.invited_user_ids_json);
      const isExplicitlyInvited = invitedIds.includes(params.userId);
      const providedCode = params.inviteCode?.trim().toUpperCase() ?? '';
      const hasValidCode =
        providedCode.length > 0 &&
        providedCode === row.invite_code.toUpperCase();

      if (!isExplicitlyInvited && !hasValidCode) {
        throw new ForbiddenError(
          'Du bist zu dieser Party nicht eingeladen, und der Code passt nicht.',
        );
      }

      const tx = db.transaction(() => {
        db.prepare(
          `INSERT INTO jam_participants (
             session_id, user_id, role, joined_at, last_seen_at
           ) VALUES (?, ?, 'listener', ?, ?)`,
        ).run(params.sessionId, params.userId, now, now);

        db.prepare(
          `UPDATE jam_sessions
           SET revision = revision + 1, updated_at = ?
           WHERE id = ?`,
        ).run(now, params.sessionId);
      });
      tx();

      const updated = selectJamSessionRowById(params.sessionId);
      if (!updated) throw new NotFoundError('Diese Party läuft nicht mehr.');
      return hydrateJamSessionRow(updated, {
        connectedUserIds: params.connectedUserIds,
        nowMs: params.nowMs,
      });
    },

    leaveSession(params: {
      sessionId: string;
      userId: string;
      connectedUserIds?: ReadonlySet<string> | undefined;
      nowMs?: number | undefined;
    }): {
      status: JamSessionStatus;
      previousHostUserId: string;
      newHostUserId: string | null;
      newHostUsername: string | null;
      session: JamSession | null;
    } {
      const row = selectJamSessionRowById(params.sessionId);
      if (!row || row.status !== 'active') {
        throw new NotFoundError('Diese Party läuft nicht mehr.');
      }

      const existing = db
        .prepare<[string, string], { role: JamRole }>(
          `SELECT role FROM jam_participants WHERE session_id = ? AND user_id = ?`,
        )
        .get(params.sessionId, params.userId);

      if (!existing) {
        throw new ForbiddenError('Du bist bei dieser Party nicht dabei.');
      }

      const now = nowIso();
      const previousHostUserId = row.host_user_id;

      const tx = db.transaction(
        (): {
          nextStatus: JamSessionStatus;
          newHostUserId: string | null;
          newHostUsername: string | null;
        } => {
          db.prepare(
            `DELETE FROM jam_participants WHERE session_id = ? AND user_id = ?`,
          ).run(params.sessionId, params.userId);

          const remaining = db
            .prepare<[string], JamParticipantRow>(
              `SELECT
                 jp.session_id,
                 jp.user_id,
                 u.username,
                 jp.role,
                 jp.joined_at,
                 jp.last_seen_at
               FROM jam_participants jp
               INNER JOIN users u ON u.id = jp.user_id
               WHERE jp.session_id = ?
               ORDER BY jp.joined_at ASC, jp.user_id ASC`,
            )
            .all(params.sessionId);

          const firstRemaining = remaining[0];
          if (!firstRemaining) {
            db.prepare(
              `UPDATE jam_sessions
               SET status = 'closed', is_playing = 0, revision = revision + 1, updated_at = ?
               WHERE id = ?`,
            ).run(now, params.sessionId);
            return {
              nextStatus: 'closed',
              newHostUserId: null,
              newHostUsername: null,
            };
          }

          if (params.userId === previousHostUserId) {
            db.prepare(
              `UPDATE jam_participants
               SET role = 'host'
               WHERE session_id = ? AND user_id = ?`,
            ).run(params.sessionId, firstRemaining.user_id);

            db.prepare(
              `UPDATE jam_sessions
               SET host_user_id = ?, revision = revision + 1, updated_at = ?
               WHERE id = ?`,
            ).run(firstRemaining.user_id, now, params.sessionId);

            return {
              nextStatus: 'active',
              newHostUserId: firstRemaining.user_id,
              newHostUsername: firstRemaining.username,
            };
          }

          db.prepare(
            `UPDATE jam_sessions
             SET revision = revision + 1, updated_at = ?
             WHERE id = ?`,
          ).run(now, params.sessionId);

          return {
            nextStatus: 'active',
            newHostUserId: row.host_user_id,
            newHostUsername: row.host_username,
          };
        },
      );

      const { nextStatus, newHostUserId, newHostUsername } = tx();

      if (nextStatus === 'closed') {
        return {
          status: 'closed',
          previousHostUserId,
          newHostUserId: null,
          newHostUsername: null,
          session: null,
        };
      }

      const updated = selectJamSessionRowById(params.sessionId);
      return {
        status: 'active',
        previousHostUserId,
        newHostUserId,
        newHostUsername,
        session: updated
          ? hydrateJamSessionRow(updated, {
              connectedUserIds: params.connectedUserIds,
              nowMs: params.nowMs,
            })
          : null,
      };
    },

    transferHost(params: {
      sessionId: string;
      actorUserId: string;
      newHostUserId: string;
      connectedUserIds?: ReadonlySet<string> | undefined;
      nowMs?: number | undefined;
    }): {
      previousHostUserId: string;
      newHostUserId: string;
      newHostUsername: string;
      session: JamSession;
    } {
      const row = selectJamSessionRowById(params.sessionId);
      if (!row || row.status !== 'active') {
        throw new NotFoundError('Diese Party läuft nicht mehr.');
      }
      if (row.host_user_id !== params.actorUserId) {
        throw new ForbiddenError('Nur der Gastgeber kann die Party übergeben.');
      }

      const targetParticipant = db
        .prepare<[string, string], JamParticipantRow>(
          `SELECT
             jp.session_id,
             jp.user_id,
             u.username,
             jp.role,
             jp.joined_at,
             jp.last_seen_at
           FROM jam_participants jp
           INNER JOIN users u ON u.id = jp.user_id
           WHERE jp.session_id = ? AND jp.user_id = ?`,
        )
        .get(params.sessionId, params.newHostUserId);

      if (!targetParticipant) {
        throw new ValidationError(
          'Die Party kann nur an jemanden gehen, der dabei ist.',
        );
      }

      const now = nowIso();
      const previousHostUserId = row.host_user_id;

      const tx = db.transaction(() => {
        db.prepare(
          `UPDATE jam_participants
           SET role = 'listener'
           WHERE session_id = ? AND user_id = ?`,
        ).run(params.sessionId, previousHostUserId);

        db.prepare(
          `UPDATE jam_participants
           SET role = 'host'
           WHERE session_id = ? AND user_id = ?`,
        ).run(params.sessionId, params.newHostUserId);

        db.prepare(
          `UPDATE jam_sessions
           SET host_user_id = ?, revision = revision + 1, updated_at = ?
           WHERE id = ?`,
        ).run(params.newHostUserId, now, params.sessionId);
      });

      tx();

      const updated = selectJamSessionRowById(params.sessionId);
      if (!updated) throw new NotFoundError('Diese Party läuft nicht mehr.');
      return {
        previousHostUserId,
        newHostUserId: params.newHostUserId,
        newHostUsername: targetParticipant.username,
        session: hydrateJamSessionRow(updated, {
          connectedUserIds: params.connectedUserIds,
          nowMs: params.nowMs,
        }),
      };
    },

    applyControlAction(params: {
      sessionId: string;
      actorUserId: string;
      control: JamControlAction;
      connectedUserIds?: ReadonlySet<string> | undefined;
      nowMs?: number | undefined;
    }): JamSession {
      const row = selectJamSessionRowById(params.sessionId);
      if (!row || row.status !== 'active') {
        throw new NotFoundError('Diese Party läuft nicht mehr.');
      }
      if (row.host_user_id !== params.actorUserId) {
        throw new ForbiddenError('Nur der Gastgeber steuert die Musik.');
      }

      const nowMs = params.nowMs ?? Date.now();
      applyControlActionInternal({
        row,
        control: params.control,
        nowMs,
      });

      const updated = selectJamSessionRowById(params.sessionId);
      if (!updated) throw new NotFoundError('Diese Party läuft nicht mehr.');
      return hydrateJamSessionRow(updated, {
        connectedUserIds: params.connectedUserIds,
        nowMs,
      });
    },

    createSuggestion(params: {
      sessionId: string;
      userId: string;
      trackId: string;
      note?: string | null | undefined;
    }): JamSuggestion {
      const row = selectJamSessionRowById(params.sessionId);
      if (!row || row.status !== 'active') {
        throw new NotFoundError('Diese Party läuft nicht mehr.');
      }
      if (!this.isUserParticipant(params.sessionId, params.userId)) {
        throw new ForbiddenError(
          'Wünschen kann nur, wer bei der Party dabei ist.',
        );
      }
      const track = findTrackByIdOptional(params.trackId);
      if (!track) {
        throw new NotFoundError('Diesen Titel gibt es nicht mehr.');
      }
      const user = findUserByIdOptional(params.userId);
      if (!user) {
        throw new NotFoundError('Dieses Konto gibt es nicht mehr.');
      }

      const id = generateId();
      const now = nowIso();
      const cleanNote = params.note?.trim() ? params.note.trim() : null;

      db.prepare(
        `INSERT INTO jam_suggestions (
           id, session_id, user_id, track_id, note, status, created_at, resolved_at
         ) VALUES (?, ?, ?, ?, ?, 'pending', ?, NULL)`,
      ).run(id, params.sessionId, params.userId, track.id, cleanNote, now);

      db.prepare(
        `UPDATE jam_sessions SET revision = revision + 1, updated_at = ? WHERE id = ?`,
      ).run(now, params.sessionId);

      return {
        id,
        sessionId: params.sessionId,
        userId: params.userId,
        username: user.username,
        trackId: track.id,
        track,
        note: cleanNote,
        status: 'pending',
        createdAt: now,
        resolvedAt: null,
      };
    },

    resolveSuggestion(params: {
      sessionId: string;
      suggestionId: string;
      actorUserId: string;
      decision: 'accept' | 'reject';
      playNext?: boolean | undefined;
      connectedUserIds?: ReadonlySet<string> | undefined;
      nowMs?: number | undefined;
    }): JamSession {
      const row = selectJamSessionRowById(params.sessionId);
      if (!row || row.status !== 'active') {
        throw new NotFoundError('Diese Party läuft nicht mehr.');
      }
      if (row.host_user_id !== params.actorUserId) {
        throw new ForbiddenError('Nur der Gastgeber entscheidet über Wünsche.');
      }

      const suggestion = db
        .prepare<
          [string, string],
          { id: string; track_id: string; status: JamSuggestionStatus }
        >(
          `SELECT id, track_id, status
           FROM jam_suggestions
           WHERE id = ? AND session_id = ?`,
        )
        .get(params.suggestionId, params.sessionId);

      if (!suggestion) {
        throw new NotFoundError('Diesen Wunsch gibt es nicht mehr.');
      }
      if (suggestion.status !== 'pending') {
        throw new ValidationError('Über diesen Wunsch ist schon entschieden.');
      }

      const now = nowIso();
      const newStatus: JamSuggestionStatus =
        params.decision === 'accept' ? 'accepted' : 'rejected';

      const tx = db.transaction(() => {
        db.prepare(
          `UPDATE jam_suggestions
           SET status = ?, resolved_at = ?
           WHERE id = ?`,
        ).run(newStatus, now, suggestion.id);

        if (params.decision === 'accept') {
          applyControlActionInternal({
            row,
            control: {
              action: 'append_queue',
              trackId: suggestion.track_id,
              playNext: params.playNext,
            },
            nowMs: params.nowMs ?? Date.now(),
          });
        } else {
          stmtCache
            .prepare<[string, string]>(
              `UPDATE jam_sessions SET revision = revision + 1, updated_at = ? WHERE id = ?`,
            )
            .run(now, params.sessionId);
        }
      });

      tx();

      const updated = selectJamSessionRowById(params.sessionId);
      if (!updated) throw new NotFoundError('Diese Party läuft nicht mehr.');
      return hydrateJamSessionRow(updated, {
        connectedUserIds: params.connectedUserIds,
        nowMs: params.nowMs,
      });
    },

    closeSession(params: { sessionId: string; actorUserId: string }): void {
      const row = selectJamSessionRowById(params.sessionId);
      if (!row || row.status !== 'active') {
        throw new NotFoundError('Diese Party läuft nicht mehr.');
      }
      if (row.host_user_id !== params.actorUserId) {
        throw new ForbiddenError('Nur der Gastgeber kann die Party beenden.');
      }
      const now = nowIso();
      db.prepare(
        `UPDATE jam_sessions
         SET status = 'closed', is_playing = 0, revision = revision + 1, updated_at = ?
         WHERE id = ?`,
      ).run(now, params.sessionId);
    },

    touchParticipant(sessionId: string, userId: string): void {
      stmtCache
        .prepare<[string, string, string]>(
          `UPDATE jam_participants
           SET last_seen_at = ?
           WHERE session_id = ? AND user_id = ?`,
        )
        .run(nowIso(), sessionId, userId);
    },

    updatePartyPermissions(params: {
      sessionId: string;
      actorUserId: string;
      updates: UpdatePartyPermissionsRequest;
      connectedUserIds?: ReadonlySet<string> | undefined;
      nowMs?: number | undefined;
    }): JamSession {
      const row = selectJamSessionRowById(params.sessionId);
      if (!row || row.status !== 'active') {
        throw new NotFoundError('Diese Party läuft nicht mehr.');
      }
      const actor = findUserByIdOptional(params.actorUserId);
      const isAdmin = actor?.roleName === 'admin';
      if (row.host_user_id !== params.actorUserId && !isAdmin) {
        throw new ForbiddenError(
          'Nur Gastgeber und Administratoren können die Regeln ändern.',
        );
      }

      const currentPermissions = parsePartyPermissions(
        row.party_permissions_json,
      );
      const merged = PartyPermissionsSchema.parse({
        ...currentPermissions,
        ...params.updates,
      });
      const now = nowIso();

      db.prepare(
        `UPDATE jam_sessions
         SET party_permissions_json = ?, revision = revision + 1, updated_at = ?
         WHERE id = ?`,
      ).run(JSON.stringify(merged), now, params.sessionId);

      const updated = selectJamSessionRowById(params.sessionId);
      if (!updated) throw new NotFoundError('Diese Party läuft nicht mehr.');
      return hydrateJamSessionRow(updated, {
        connectedUserIds: params.connectedUserIds,
        nowMs: params.nowMs,
      });
    },

    managePartyGuest(params: {
      sessionId: string;
      actorUserId: string;
      guestId: string;
      action: 'reset_quota' | 'toggle_block' | 'remove';
      connectedUserIds?: ReadonlySet<string> | undefined;
      nowMs?: number | undefined;
    }): JamSession {
      const row = selectJamSessionRowById(params.sessionId);
      if (!row || row.status !== 'active') {
        throw new NotFoundError('Diese Party läuft nicht mehr.');
      }
      const actor = findUserByIdOptional(params.actorUserId);
      const isAdmin = actor?.roleName === 'admin';
      if (row.host_user_id !== params.actorUserId && !isAdmin) {
        throw new ForbiddenError(
          'Nur Gastgeber und Administratoren können Gäste verwalten.',
        );
      }

      let guests = parsePartyGuests(row.party_guests_json);
      const targetIdx = guests.findIndex((g) => g.guestId === params.guestId);
      if (targetIdx === -1) {
        throw new NotFoundError('Dieser Gast ist nicht mehr da.');
      }

      if (params.action === 'remove') {
        guests = guests.filter((g) => g.guestId !== params.guestId);
      } else {
        guests = guests.map((g) => {
          if (g.guestId !== params.guestId) return g;
          if (params.action === 'reset_quota') {
            return {
              ...g,
              tracksAddedCount: 0,
              lastActionAtMs: null,
            };
          }
          return {
            ...g,
            isBlocked: !g.isBlocked,
          };
        });
      }

      const now = nowIso();
      db.prepare(
        `UPDATE jam_sessions
         SET party_guests_json = ?, revision = revision + 1, updated_at = ?
         WHERE id = ?`,
      ).run(JSON.stringify(guests), now, params.sessionId);
      if (params.action !== 'reset_quota') {
        db.prepare(
          'DELETE FROM jam_votes WHERE session_id = ? AND voter_key = ?',
        ).run(params.sessionId, `g-${params.guestId}`);
        sortQueueByVotes(row);
      }

      const updated = selectJamSessionRowById(params.sessionId);
      if (!updated) throw new NotFoundError('Diese Party läuft nicht mehr.');
      return hydrateJamSessionRow(updated, {
        connectedUserIds: params.connectedUserIds,
        nowMs: params.nowMs,
      });
    },

    joinPartyGuest(params: {
      inviteCode: string;
      nickname: string;
      guestId?: string | undefined;
      connectedUserIds?: ReadonlySet<string> | undefined;
      nowMs?: number | undefined;
    }): { session: JamSession; guest: PartyGuestEntry } {
      const nowMs = params.nowMs ?? Date.now();
      const { row } = requireOpenParty(params.inviteCode, nowMs);

      const cleanNickname = params.nickname.trim().slice(0, 40);
      if (!cleanNickname) {
        throw new ValidationError('Bitte gib deinen Namen ein.');
      }

      const guests = parsePartyGuests(row.party_guests_json);
      const requestedId = params.guestId?.trim();
      let guest = requestedId
        ? guests.find((g) => g.guestId === requestedId)
        : undefined;

      const now = nowIso();
      if (guest) {
        guest = {
          ...guest,
          nickname: cleanNickname,
        };
        const idx = guests.findIndex((g) => g.guestId === guest?.guestId);
        if (idx >= 0) {
          guests[idx] = guest;
        }
      } else {
        guest = {
          guestId: `guest_${generateId().slice(0, 12)}`,
          nickname: cleanNickname,
          tracksAddedCount: 0,
          lastActionAtMs: null,
          isBlocked: false,
          joinedAt: now,
        };
        guests.push(guest);
      }

      db.prepare(
        `UPDATE jam_sessions
         SET party_guests_json = ?, revision = revision + 1, updated_at = ?
         WHERE id = ?`,
      ).run(JSON.stringify(guests), now, row.id);

      const updated = selectJamSessionRowById(row.id);
      if (!updated) throw new NotFoundError('Diese Party läuft nicht mehr.');
      const session = hydrateJamSessionRow(updated, {
        connectedUserIds: params.connectedUserIds,
        nowMs,
      });

      return { session, guest };
    },

    /** Checks guest access and returns the libraries whose covers are visible. */
    getPartyGuestLibraryIds(
      inviteCode: string,
      nowMs: number = Date.now(),
    ): string[] | null {
      return hostLibraryIds(requireOpenParty(inviteCode, nowMs).row);
    },

    getPartyGuestState(params: {
      inviteCode: string;
      guestId?: string | undefined;
      searchQuery?: string | undefined;
      connectedUserIds?: ReadonlySet<string> | undefined;
      nowMs?: number | undefined;
    }): {
      session: JamSession;
      guest: PartyGuestEntry | null;
      remainingQuota: number;
      cooldownRemainingSec: number;
      catalogTracks: Track[];
    } {
      const nowMs = params.nowMs ?? Date.now();
      const { row, permissions } = requireOpenParty(params.inviteCode, nowMs);

      const guests = parsePartyGuests(row.party_guests_json);
      const guest = params.guestId
        ? (guests.find((g) => g.guestId === params.guestId) ?? null)
        : null;

      const remainingQuota = guest
        ? Math.max(0, permissions.maxTracksPerGuest - guest.tracksAddedCount)
        : permissions.maxTracksPerGuest;

      let cooldownRemainingSec = 0;
      if (
        guest &&
        permissions.cooldownSeconds > 0 &&
        guest.lastActionAtMs !== null
      ) {
        const elapsedMs = Math.max(0, nowMs - guest.lastActionAtMs);
        const requiredMs = permissions.cooldownSeconds * 1000;
        if (elapsedMs < requiredMs) {
          cooldownRemainingSec = Math.ceil((requiredMs - elapsedMs) / 1000);
        }
      }

      const session = hydrateJamSessionRow(row, {
        connectedUserIds: params.connectedUserIds,
        nowMs,
      });

      const q = params.searchQuery?.trim();
      const catalogTracks = catalog.listActiveTracks({
        q: q && q.length > 0 ? q : undefined,
        limit: 60,
        allowedLibraryIds: hostLibraryIds(row),
      });

      return {
        session,
        guest,
        remainingQuota,
        cooldownRemainingSec,
        catalogTracks,
      };
    },

    /** Der Gast hinter einer Reaktion, ohne die ganze Party zu laden. */
    getActivePartyGuest(params: {
      inviteCode: string;
      guestId: string;
      nowMs: number;
    }): { sessionId: string; nickname: string } {
      const { row } = requireOpenParty(params.inviteCode, params.nowMs);
      return {
        sessionId: row.id,
        nickname: requireGuest(row, params.guestId).nickname,
      };
    },

    voteForTrack(params: {
      sessionId: string;
      userId: string;
      trackId: string;
      isOn: boolean;
      connectedUserIds?: ReadonlySet<string> | undefined;
      nowMs: number;
    }): JamSession {
      if (!this.isUserParticipant(params.sessionId, params.userId)) {
        throw new ForbiddenError('Du bist bei dieser Party nicht dabei.');
      }
      db.transaction(() => {
        applyVote({ ...params, voterKey: `u-${params.userId}` });
      })();
      const updated = selectJamSessionRowById(params.sessionId);
      if (!updated) throw new NotFoundError('Diese Party läuft nicht mehr.');
      return hydrateJamSessionRow(updated, {
        connectedUserIds: params.connectedUserIds,
        nowMs: params.nowMs,
      });
    },

    applyPartyGuestAction(params: {
      inviteCode: string;
      request: PartyGuestActionRequest;
      connectedUserIds?: ReadonlySet<string> | undefined;
      nowMs?: number | undefined;
    }): {
      session: JamSession;
      guest: PartyGuestEntry;
      remainingQuota: number;
      cooldownRemainingSec: number;
    } {
      const nowMs = params.nowMs ?? Date.now();
      const { row, permissions } = requireOpenParty(params.inviteCode, nowMs);

      const existingGuest = requireGuest(row, params.request.guestId);
      const guests = parsePartyGuests(row.party_guests_json);
      const guestIdx = guests.findIndex(
        (g) => g.guestId === existingGuest.guestId,
      );

      let updatedGuest = { ...existingGuest };
      const req = params.request;

      if (req.action === 'add_track') {
        if (updatedGuest.tracksAddedCount >= permissions.maxTracksPerGuest) {
          throw new ForbiddenError(
            `Mehr als ${String(permissions.maxTracksPerGuest)} Wünsche pro Gast sind nicht drin.`,
          );
        }
        if (
          permissions.cooldownSeconds > 0 &&
          updatedGuest.lastActionAtMs !== null
        ) {
          const elapsedMs = Math.max(0, nowMs - updatedGuest.lastActionAtMs);
          const requiredMs = permissions.cooldownSeconds * 1000;
          if (elapsedMs < requiredMs) {
            const waitSec = Math.ceil((requiredMs - elapsedMs) / 1000);
            throw new ForbiddenError(
              `Dein nächster Wunsch geht in ${String(waitSec)} Sekunden.`,
            );
          }
        }

        const track = findTrackByIdOptional(req.trackId);
        const libraryIds = hostLibraryIds(row);
        if (
          !track ||
          (libraryIds !== null && !libraryIds.includes(track.libraryId))
        ) {
          throw new NotFoundError('Diesen Titel gibt es nicht mehr.');
        }

        updatedGuest = {
          ...updatedGuest,
          tracksAddedCount: updatedGuest.tracksAddedCount + 1,
          lastActionAtMs: nowMs,
        };
        guests[guestIdx] = updatedGuest;

        const now = nowIso();
        const tx = db.transaction(() => {
          stmtCache
            .prepare<[string, string, string]>(
              `UPDATE jam_sessions SET party_guests_json = ?, updated_at = ? WHERE id = ?`,
            )
            .run(JSON.stringify(guests), now, row.id);

          if (permissions.queueMode !== 'approval') {
            applyControlActionInternal({
              row,
              control: {
                action: 'append_queue',
                trackId: track.id,
                playNext: false,
              },
              nowMs,
            });
            // Ein Wunsch bringt die eigene Stimme gleich mit.
            const queued = selectJamSessionRowById(row.id);
            if (
              permissions.queueMode === 'vote' &&
              queued &&
              queued.current_track_id !== track.id
            ) {
              applyVote({
                sessionId: row.id,
                voterKey: `g-${updatedGuest.guestId}`,
                trackId: track.id,
                isOn: true,
                nowMs,
              });
            }
          } else {
            // Approval mode: store as a pending suggestion under host user with guest attribution
            const suggestionId = generateId();
            const guestNote = req.note?.trim()
              ? `[Party-Gast ${updatedGuest.nickname}] ${req.note.trim()}`
              : `Vorgeschlagen von Party-Gast ${updatedGuest.nickname}`;
            stmtCache
              .prepare<[string, string, string, string, string, string]>(
                `INSERT INTO jam_suggestions (
                   id, session_id, user_id, track_id, note, status, created_at, resolved_at
                 ) VALUES (?, ?, ?, ?, ?, 'pending', ?, NULL)`,
              )
              .run(
                suggestionId,
                row.id,
                row.host_user_id,
                track.id,
                guestNote,
                now,
              );
            stmtCache
              .prepare<[string, string]>(
                `UPDATE jam_sessions SET revision = revision + 1, updated_at = ? WHERE id = ?`,
              )
              .run(now, row.id);
          }
        });
        tx();
      } else if (req.action === 'play' || req.action === 'pause') {
        if (!permissions.allowGuestPlayPause) {
          throw new ForbiddenError('Pausieren darf nur der Gastgeber.');
        }
        applyControlActionInternal({
          row,
          control: { action: req.action },
          nowMs,
        });
      } else if (req.action === 'next') {
        if (!permissions.allowGuestSkip) {
          throw new ForbiddenError('Überspringen darf nur der Gastgeber.');
        }
        applyControlActionInternal({
          row,
          control: { action: 'next' },
          nowMs,
        });
      } else if (req.action === 'remove_queue_index') {
        if (!permissions.allowGuestRemoveTrack) {
          throw new ForbiddenError('Titel entfernen darf nur der Gastgeber.');
        }
        applyControlActionInternal({
          row,
          control: { action: 'remove_queue_index', index: req.index },
          nowMs,
        });
      } else {
        const vote = req;
        db.transaction(() => {
          applyVote({
            sessionId: row.id,
            voterKey: `g-${updatedGuest.guestId}`,
            trackId: vote.trackId,
            isOn: vote.isOn,
            nowMs,
          });
        })();
      }

      const updatedRow = selectJamSessionRowById(row.id);
      if (!updatedRow) throw new NotFoundError('Diese Party läuft nicht mehr.');
      const session = hydrateJamSessionRow(updatedRow, {
        connectedUserIds: params.connectedUserIds,
        nowMs,
      });

      const remainingQuota = Math.max(
        0,
        permissions.maxTracksPerGuest - updatedGuest.tracksAddedCount,
      );
      const cooldownRemainingSec =
        req.action === 'add_track' && permissions.cooldownSeconds > 0
          ? permissions.cooldownSeconds
          : 0;

      return {
        session,
        guest: updatedGuest,
        remainingQuota,
        cooldownRemainingSec,
      };
    },
  };
  return {
    jams,
  };
}
