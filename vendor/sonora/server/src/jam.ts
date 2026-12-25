import crypto from 'node:crypto';
import type { ServerResponse } from 'node:http';
import {
  computeAuthoritativeJamPositionMs,
  ForbiddenError,
  type JamControlAction,
  type JamEventPayload,
  type JamSession,
  type JamSessionSummary,
  type JamSuggestion,
  NotFoundError,
  type PartyGuestActionRequest,
  type PartyGuestEntry,
  type PartyGuestSession,
  type PartyGuestStateResponse,
  type PartyReaction,
  type UpdatePartyPermissionsRequest,
} from '@sonora/core';
import type { SonoraRepositories } from '@sonora/db';
import { toPartyGuestSession, toPartyGuestTrack } from './party-guest.js';

export interface JamClientConnection {
  connectionId: string;
  sessionId: string;
  userId: string;
  send: (payload: JamEventPayload) => void;
  sendSerialized?: ((serialized: string) => void) | undefined;
  close: () => void;
}

export function formatJamSseEvent(payload: JamEventPayload): string {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

export interface JamSessionManagerOptions {
  repos: SonoraRepositories;
  syncIntervalMs?: number | undefined;
  nowFn?: (() => number) | undefined;
}

export class JamSessionManager {
  private readonly repos: SonoraRepositories;
  private readonly syncIntervalMs: number;
  private readonly nowFn: () => number;
  private readonly connectionsBySession = new Map<
    string,
    Map<string, JamClientConnection>
  >();
  private readonly terminalRevisionBySession = new Map<string, number>();
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;

  public constructor(options: JamSessionManagerOptions) {
    this.repos = options.repos;
    this.syncIntervalMs = options.syncIntervalMs ?? 2500;
    this.nowFn = options.nowFn ?? (() => Date.now());
  }

  public getPartyGuestLibraryIds(inviteCode: string): string[] | null {
    return this.repos.jams.getPartyGuestLibraryIds(inviteCode, this.nowFn());
  }

  public startHeartbeat(): void {
    if (this.heartbeatTimer !== null) {
      return;
    }
    this.heartbeatTimer = setInterval(() => {
      this.emitPeriodicSync();
    }, this.syncIntervalMs);
    this.heartbeatTimer.unref();
  }

  public stopHeartbeat(): void {
    if (this.heartbeatTimer !== null) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  public getConnectedUserIds(sessionId: string): Set<string> {
    const conns = this.connectionsBySession.get(sessionId);
    const userIds = new Set<string>();
    if (!conns) return userIds;
    for (const c of conns.values()) {
      userIds.add(c.userId);
    }
    return userIds;
  }

  public getConnectedUsersBySession(): Map<string, Set<string>> {
    const map = new Map<string, Set<string>>();
    for (const sessionId of this.connectionsBySession.keys()) {
      map.set(sessionId, this.getConnectedUserIds(sessionId));
    }
    return map;
  }

  public listSessionsForUser(userId: string): JamSessionSummary[] {
    return this.repos.jams.listAccessibleSessions(userId, {
      connectedUsersBySession: this.getConnectedUsersBySession(),
      nowMs: this.nowFn(),
    });
  }

  public createSession(input: {
    name: string;
    hostUserId: string;
    initialTrackIds?: string[] | undefined;
    currentTrackId?: string | null | undefined;
    invitedUserIds?: string[] | undefined;
    isPlaying?: boolean | undefined;
    positionMs?: number | undefined;
    partyPermissions?: UpdatePartyPermissionsRequest | undefined;
  }): JamSession {
    const session = this.repos.jams.createSession({
      ...input,
      nowMs: this.nowFn(),
    });
    return session;
  }

  public getAuthorizedSession(sessionId: string, userId: string): JamSession {
    const session = this.repos.jams.getSessionById(sessionId, {
      connectedUserIds: this.getConnectedUserIds(sessionId),
      nowMs: this.nowFn(),
    });
    if (!session || session.status !== 'active') {
      throw new NotFoundError('Diese Party läuft nicht mehr.');
    }
    if (!this.repos.jams.canUserViewSession(sessionId, userId)) {
      throw new ForbiddenError('Zu dieser Party hast du keinen Zugang.');
    }
    return session;
  }

  public inviteUser(params: {
    sessionId: string;
    actorUserId: string;
    targetUserId: string;
  }): JamSession {
    const session = this.repos.jams.inviteUser({
      sessionId: params.sessionId,
      actorUserId: params.actorUserId,
      targetUserId: params.targetUserId,
      connectedUserIds: this.getConnectedUserIds(params.sessionId),
      nowMs: this.nowFn(),
    });
    this.broadcastToSession(params.sessionId, {
      type: 'jam:state',
      session,
      actorUserId: params.actorUserId,
      reason: 'user_invited',
    });
    return session;
  }

  public joinSession(params: {
    sessionId: string;
    userId: string;
    inviteCode?: string | undefined;
  }): JamSession {
    const session = this.repos.jams.joinSession({
      sessionId: params.sessionId,
      userId: params.userId,
      inviteCode: params.inviteCode,
      connectedUserIds: this.getConnectedUserIds(params.sessionId),
      nowMs: this.nowFn(),
    });
    this.broadcastToSession(params.sessionId, {
      type: 'jam:participants',
      sessionId: session.id,
      hostUserId: session.hostUserId,
      hostUsername: session.hostUsername,
      participants: session.participants,
    });
    return session;
  }

  public joinByInviteCode(params: {
    userId: string;
    inviteCode: string;
  }): JamSession {
    const found = this.repos.jams.getSessionByInviteCode(params.inviteCode, {
      nowMs: this.nowFn(),
    });
    if (!found || found.status !== 'active') {
      throw new NotFoundError('Zu diesem Code läuft gerade keine Party.');
    }
    return this.joinSession({
      sessionId: found.id,
      userId: params.userId,
      inviteCode: params.inviteCode,
    });
  }

  public leaveSession(params: { sessionId: string; userId: string }): {
    status: 'active' | 'closed';
    previousHostUserId: string;
    newHostUserId: string | null;
    session: JamSession | null;
  } {
    this.disconnectUserConnections(params.sessionId, params.userId);
    const result = this.repos.jams.leaveSession({
      sessionId: params.sessionId,
      userId: params.userId,
      connectedUserIds: this.getConnectedUserIds(params.sessionId),
      nowMs: this.nowFn(),
    });

    if (result.status === 'closed' || !result.session) {
      this.terminalRevisionBySession.delete(params.sessionId);
      this.closeSessionConnections(params.sessionId, 'all_participants_left');
      return {
        status: 'closed',
        previousHostUserId: result.previousHostUserId,
        newHostUserId: null,
        session: null,
      };
    }

    if (
      result.newHostUserId &&
      result.newHostUserId !== result.previousHostUserId
    ) {
      this.broadcastToSession(params.sessionId, {
        type: 'jam:host_changed',
        sessionId: params.sessionId,
        previousHostUserId: result.previousHostUserId,
        newHostUserId: result.newHostUserId,
        newHostUsername: result.newHostUsername ?? result.session.hostUsername,
        participants: result.session.participants,
      });
    } else {
      this.broadcastToSession(params.sessionId, {
        type: 'jam:participants',
        sessionId: params.sessionId,
        hostUserId: result.session.hostUserId,
        hostUsername: result.session.hostUsername,
        participants: result.session.participants,
      });
    }

    return {
      status: 'active',
      previousHostUserId: result.previousHostUserId,
      newHostUserId: result.newHostUserId,
      session: result.session,
    };
  }

  public transferHost(params: {
    sessionId: string;
    actorUserId: string;
    newHostUserId: string;
  }): JamSession {
    const result = this.repos.jams.transferHost({
      sessionId: params.sessionId,
      actorUserId: params.actorUserId,
      newHostUserId: params.newHostUserId,
      connectedUserIds: this.getConnectedUserIds(params.sessionId),
      nowMs: this.nowFn(),
    });

    this.broadcastToSession(params.sessionId, {
      type: 'jam:host_changed',
      sessionId: params.sessionId,
      previousHostUserId: result.previousHostUserId,
      newHostUserId: result.newHostUserId,
      newHostUsername: result.newHostUsername,
      participants: result.session.participants,
    });

    return result.session;
  }

  public applyControl(params: {
    sessionId: string;
    actorUserId: string;
    control: JamControlAction;
  }): JamSession {
    const session = this.repos.jams.applyControlAction({
      sessionId: params.sessionId,
      actorUserId: params.actorUserId,
      control: params.control,
      connectedUserIds: this.getConnectedUserIds(params.sessionId),
      nowMs: this.nowFn(),
    });
    this.terminalRevisionBySession.delete(params.sessionId);

    this.broadcastToSession(params.sessionId, {
      type: 'jam:state',
      session,
      actorUserId: params.actorUserId,
      reason: `control:${params.control.action}`,
    });

    return session;
  }

  public suggestTrack(params: {
    sessionId: string;
    userId: string;
    trackId: string;
    note?: string | null | undefined;
  }): JamSuggestion {
    const suggestion = this.repos.jams.createSuggestion(params);
    const session = this.repos.jams.getSessionById(params.sessionId, {
      connectedUserIds: this.getConnectedUserIds(params.sessionId),
      nowMs: this.nowFn(),
    });
    if (session) {
      this.broadcastToSession(params.sessionId, {
        type: 'jam:suggestions',
        sessionId: params.sessionId,
        suggestions: session.suggestions,
      });
    }
    return suggestion;
  }

  public resolveSuggestion(params: {
    sessionId: string;
    suggestionId: string;
    actorUserId: string;
    decision: 'accept' | 'reject';
    playNext?: boolean | undefined;
  }): JamSession {
    const session = this.repos.jams.resolveSuggestion({
      sessionId: params.sessionId,
      suggestionId: params.suggestionId,
      actorUserId: params.actorUserId,
      decision: params.decision,
      playNext: params.playNext,
      connectedUserIds: this.getConnectedUserIds(params.sessionId),
      nowMs: this.nowFn(),
    });

    this.broadcastToSession(params.sessionId, {
      type: 'jam:state',
      session,
      actorUserId: params.actorUserId,
      reason: `suggestion:${params.decision}`,
    });

    return session;
  }

  public closeSession(params: {
    sessionId: string;
    actorUserId: string;
  }): void {
    this.repos.jams.closeSession(params);
    this.terminalRevisionBySession.delete(params.sessionId);
    this.closeSessionConnections(params.sessionId, 'host_closed');
  }

  public updatePartyPermissions(params: {
    sessionId: string;
    actorUserId: string;
    updates: UpdatePartyPermissionsRequest;
  }): JamSession {
    const session = this.repos.jams.updatePartyPermissions({
      sessionId: params.sessionId,
      actorUserId: params.actorUserId,
      updates: params.updates,
      connectedUserIds: this.getConnectedUserIds(params.sessionId),
      nowMs: this.nowFn(),
    });
    this.broadcastToSession(params.sessionId, {
      type: 'jam:state',
      session,
      actorUserId: params.actorUserId,
      reason: 'party:permissions_updated',
    });
    return session;
  }

  public managePartyGuest(params: {
    sessionId: string;
    actorUserId: string;
    guestId: string;
    action: 'reset_quota' | 'toggle_block' | 'remove';
  }): JamSession {
    const session = this.repos.jams.managePartyGuest({
      sessionId: params.sessionId,
      actorUserId: params.actorUserId,
      guestId: params.guestId,
      action: params.action,
      connectedUserIds: this.getConnectedUserIds(params.sessionId),
      nowMs: this.nowFn(),
    });
    this.broadcastToSession(params.sessionId, {
      type: 'jam:state',
      session,
      actorUserId: params.actorUserId,
      reason: `party:guest_${params.action}`,
    });
    return session;
  }

  public joinPartyGuest(params: {
    inviteCode: string;
    nickname: string;
    guestId?: string | undefined;
  }): { session: PartyGuestSession; guest: PartyGuestEntry } {
    const existing = this.repos.jams.getSessionByInviteCode(params.inviteCode, {
      nowMs: this.nowFn(),
    });
    const connectedIds = existing
      ? this.getConnectedUserIds(existing.id)
      : undefined;
    const result = this.repos.jams.joinPartyGuest({
      inviteCode: params.inviteCode,
      nickname: params.nickname,
      guestId: params.guestId,
      connectedUserIds: connectedIds,
      nowMs: this.nowFn(),
    });
    this.broadcastToSession(result.session.id, {
      type: 'jam:state',
      session: result.session,
      actorUserId: null,
      reason: 'party:guest_joined',
    });
    return {
      ...result,
      session: toPartyGuestSession(result.session, result.guest),
    };
  }

  public getPartyGuestState(params: {
    inviteCode: string;
    guestId?: string | undefined;
    searchQuery?: string | undefined;
  }): PartyGuestStateResponse {
    const existing = this.repos.jams.getSessionByInviteCode(params.inviteCode, {
      nowMs: this.nowFn(),
    });
    const connectedIds = existing
      ? this.getConnectedUserIds(existing.id)
      : undefined;
    const state = this.repos.jams.getPartyGuestState({
      inviteCode: params.inviteCode,
      guestId: params.guestId,
      searchQuery: params.searchQuery,
      connectedUserIds: connectedIds,
      nowMs: this.nowFn(),
    });
    return {
      ...state,
      catalogTracks: state.catalogTracks.map(toPartyGuestTrack),
      session: toPartyGuestSession(state.session, state.guest),
    };
  }

  public applyPartyGuestAction(params: {
    inviteCode: string;
    request: PartyGuestActionRequest;
  }): {
    session: PartyGuestSession;
    guest: PartyGuestEntry;
    remainingQuota: number;
    cooldownRemainingSec: number;
  } {
    const existing = this.repos.jams.getSessionByInviteCode(params.inviteCode, {
      nowMs: this.nowFn(),
    });
    const connectedIds = existing
      ? this.getConnectedUserIds(existing.id)
      : undefined;
    const result = this.repos.jams.applyPartyGuestAction({
      inviteCode: params.inviteCode,
      request: params.request,
      connectedUserIds: connectedIds,
      nowMs: this.nowFn(),
    });

    this.broadcastToSession(result.session.id, {
      type: 'jam:state',
      session: result.session,
      actorUserId: null,
      reason: `party:${params.request.action}`,
    });

    return {
      ...result,
      session: toPartyGuestSession(result.session, result.guest),
    };
  }

  public voteForTrack(params: {
    sessionId: string;
    userId: string;
    trackId: string;
    isOn: boolean;
  }): JamSession {
    const session = this.repos.jams.voteForTrack({
      ...params,
      connectedUserIds: this.getConnectedUserIds(params.sessionId),
      nowMs: this.nowFn(),
    });
    this.broadcastToSession(params.sessionId, {
      type: 'jam:state',
      session,
      actorUserId: params.userId,
      reason: 'party:vote',
    });
    return session;
  }

  /** Reactions are shown once and never stored. */
  public react(params: {
    sessionId: string;
    userId: string;
    username: string;
    reaction: PartyReaction;
  }): void {
    if (!this.repos.jams.isUserParticipant(params.sessionId, params.userId)) {
      throw new ForbiddenError('Du bist bei dieser Party nicht dabei.');
    }
    this.broadcastToSession(params.sessionId, {
      type: 'jam:reaction',
      sessionId: params.sessionId,
      reaction: params.reaction,
      name: params.username,
    });
  }

  public reactAsPartyGuest(params: {
    inviteCode: string;
    guestId: string;
    reaction: PartyReaction;
  }): void {
    const guest = this.repos.jams.getActivePartyGuest({
      inviteCode: params.inviteCode,
      guestId: params.guestId,
      nowMs: this.nowFn(),
    });
    this.broadcastToSession(guest.sessionId, {
      type: 'jam:reaction',
      sessionId: guest.sessionId,
      reaction: params.reaction,
      name: guest.nickname,
    });
  }

  public attachSseClient(params: {
    sessionId: string;
    userId: string;
    rawResponse: ServerResponse;
  }): () => void {
    const existing = this.repos.jams.getSessionById(params.sessionId, {
      nowMs: this.nowFn(),
    });
    if (!existing || existing.status !== 'active') {
      throw new NotFoundError('Diese Party läuft nicht mehr.');
    }
    if (!this.repos.jams.isUserParticipant(params.sessionId, params.userId)) {
      throw new ForbiddenError('Du bist bei dieser Party nicht dabei.');
    }

    const connectionId = crypto.randomUUID();
    const { rawResponse, sessionId, userId } = params;

    rawResponse.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });

    const MAX_BACKPRESSURE_DROPS = 5;
    let cleanedUp = false;
    let awaitingDrain = false;
    let droppedCount = 0;

    const onDrain = (): void => {
      awaitingDrain = false;
      droppedCount = 0;
    };

    const cleanup = (): void => {
      if (cleanedUp) return;
      cleanedUp = true;

      rawResponse.removeListener('drain', onDrain);

      const map = this.connectionsBySession.get(sessionId);
      if (map) {
        map.delete(connectionId);
        if (map.size === 0) {
          this.connectionsBySession.delete(sessionId);
        }
      }

      const currentSession = this.repos.jams.getSessionById(sessionId, {
        connectedUserIds: this.getConnectedUserIds(sessionId),
        nowMs: this.nowFn(),
      });
      if (currentSession && currentSession.status === 'active') {
        this.broadcastToSession(sessionId, {
          type: 'jam:participants',
          sessionId,
          hostUserId: currentSession.hostUserId,
          hostUsername: currentSession.hostUsername,
          participants: currentSession.participants,
        });
      }
    };

    const writeSerialized = (serialized: string): void => {
      if (cleanedUp || rawResponse.writableEnded || rawResponse.destroyed) {
        cleanup();
        return;
      }
      if (awaitingDrain) {
        droppedCount += 1;
        if (droppedCount >= MAX_BACKPRESSURE_DROPS) {
          cleanup();
          if (!rawResponse.destroyed) {
            rawResponse.destroy();
          }
        }
        return;
      }
      try {
        const ok = rawResponse.write(serialized);
        if (!ok) {
          awaitingDrain = true;
          rawResponse.once('drain', onDrain);
        }
      } catch {
        cleanup();
        if (!rawResponse.destroyed) {
          rawResponse.destroy();
        }
      }
    };

    const clientConn: JamClientConnection = {
      connectionId,
      sessionId,
      userId,
      send: (payload: JamEventPayload) => {
        writeSerialized(formatJamSseEvent(payload));
      },
      sendSerialized: writeSerialized,
      close: () => {
        if (!rawResponse.writableEnded && !rawResponse.destroyed) {
          rawResponse.end();
        }
      },
    };

    let sessionMap = this.connectionsBySession.get(sessionId);
    if (!sessionMap) {
      sessionMap = new Map();
      this.connectionsBySession.set(sessionId, sessionMap);
    }
    sessionMap.set(connectionId, clientConn);
    this.repos.jams.touchParticipant(sessionId, userId);

    const hydrated = this.repos.jams.getSessionById(sessionId, {
      connectedUserIds: this.getConnectedUserIds(sessionId),
      nowMs: this.nowFn(),
    });

    if (hydrated) {
      clientConn.send({
        type: 'jam:init',
        session: hydrated,
      });

      this.broadcastToSession(
        sessionId,
        {
          type: 'jam:participants',
          sessionId,
          hostUserId: hydrated.hostUserId,
          hostUsername: hydrated.hostUsername,
          participants: hydrated.participants,
        },
        connectionId,
      );
    }

    rawResponse.on('close', cleanup);
    rawResponse.on('error', cleanup);
    return cleanup;
  }

  public emitPeriodicSync(): void {
    const nowMs = this.nowFn();
    for (const [sessionId, conns] of this.connectionsBySession.entries()) {
      if (conns.size === 0) continue;
      const snapshot = this.repos.jams.getSessionSyncSnapshot(sessionId);
      if (!snapshot || snapshot.status !== 'active') {
        this.terminalRevisionBySession.delete(sessionId);
        this.closeSessionConnections(sessionId, 'session_inactive');
        continue;
      }

      const currentPositionMs = computeAuthoritativeJamPositionMs(
        {
          isPlaying: snapshot.isPlaying,
          basePositionMs: snapshot.basePositionMs,
          anchorServerTimeMs: snapshot.anchorServerTimeMs,
          playbackRate: snapshot.playbackRate,
          trackDurationMs: snapshot.currentTrackDurationMs,
        },
        nowMs,
      );

      // Advance when the current track is over or was removed from the library
      const isOver =
        snapshot.currentTrackDurationMs !== null &&
        snapshot.currentTrackDurationMs > 0 &&
        currentPositionMs >= snapshot.currentTrackDurationMs;
      if (
        snapshot.isPlaying &&
        snapshot.currentTrackId !== null &&
        (isOver || snapshot.currentTrackIsGone) &&
        this.terminalRevisionBySession.get(sessionId) !== snapshot.revision
      ) {
        const connectedUsers = this.getConnectedUserIds(sessionId);
        const fullSession = this.repos.jams.getSessionById(sessionId, {
          connectedUserIds: connectedUsers,
          nowMs,
        });
        if (!fullSession || fullSession.status !== 'active') {
          this.terminalRevisionBySession.delete(sessionId);
          this.closeSessionConnections(sessionId, 'session_inactive');
          continue;
        }
        if (
          snapshot.currentTrackIsGone ||
          fullSession.currentIndex + 1 < fullSession.queueTrackIds.length
        ) {
          const advanced = this.repos.jams.applyControlAction({
            sessionId,
            actorUserId: fullSession.hostUserId,
            control: { action: 'next' },
            connectedUserIds: connectedUsers,
            nowMs,
          });
          this.terminalRevisionBySession.delete(sessionId);
          this.broadcastToSession(sessionId, {
            type: 'jam:state',
            session: advanced,
            actorUserId: null,
            reason: 'auto_advance',
          });
          continue;
        }
        this.terminalRevisionBySession.set(sessionId, snapshot.revision);
      }

      this.broadcastToSession(sessionId, {
        type: 'jam:sync',
        sessionId: snapshot.id,
        revision: snapshot.revision,
        currentTrackId: snapshot.currentTrackId,
        currentIndex: snapshot.currentIndex,
        isPlaying: snapshot.isPlaying,
        basePositionMs: snapshot.basePositionMs,
        anchorServerTimeMs: snapshot.anchorServerTimeMs,
        currentPositionMs,
        serverTimeMs: nowMs,
        playbackRate: snapshot.playbackRate,
      });
    }
  }

  public broadcastToSession(
    sessionId: string,
    payload: JamEventPayload,
    excludeConnectionId?: string,
  ): void {
    const conns = this.connectionsBySession.get(sessionId);
    if (!conns || conns.size === 0) return;
    const serialized = formatJamSseEvent(payload);
    for (const [connId, conn] of [...conns.entries()]) {
      if (excludeConnectionId && connId === excludeConnectionId) {
        continue;
      }
      if (conn.sendSerialized) {
        conn.sendSerialized(serialized);
      } else {
        conn.send(payload);
      }
    }
  }

  public disconnectUserConnections(sessionId: string, userId: string): void {
    const conns = this.connectionsBySession.get(sessionId);
    if (!conns) return;
    for (const [connId, conn] of [...conns.entries()]) {
      if (conn.userId === userId) {
        conns.delete(connId);
        conn.close();
      }
    }
    if (conns.size === 0) {
      this.connectionsBySession.delete(sessionId);
    }
  }

  public closeSessionConnections(sessionId: string, reason: string): void {
    const conns = this.connectionsBySession.get(sessionId);
    if (!conns) return;
    const closedPayload: JamEventPayload = {
      type: 'jam:closed',
      sessionId,
      reason,
    };
    const serialized = formatJamSseEvent(closedPayload);
    for (const conn of [...conns.values()]) {
      if (conn.sendSerialized) {
        conn.sendSerialized(serialized);
      } else {
        conn.send(closedPayload);
      }
      conn.close();
    }
    this.connectionsBySession.delete(sessionId);
  }

  public shutdown(): void {
    this.stopHeartbeat();
    this.terminalRevisionBySession.clear();
    for (const [sessionId, conns] of this.connectionsBySession.entries()) {
      for (const conn of conns.values()) {
        conn.close();
      }
      this.connectionsBySession.delete(sessionId);
    }
  }
}
