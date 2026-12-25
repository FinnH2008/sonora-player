import { z } from 'zod';
import {
  CreateJamSessionRequestSchema,
  InviteJamUserRequestSchema,
  JamControlActionSchema,
  JamReactionRequestSchema,
  JoinJamByCodeRequestSchema,
  JoinJamSessionRequestSchema,
  JoinPartyGuestRequestSchema,
  ManagePartyGuestRequestSchema,
  NotFoundError,
  PartyGuestActionRequestSchema,
  PartyGuestReactionRequestSchema,
  ResolveJamSuggestionRequestSchema,
  SuggestJamTrackRequestSchema,
  TransferJamHostRequestSchema,
  UpdatePartyPermissionsRequestSchema,
  ValidationError,
  VoteJamTrackRequestSchema,
} from '@sonora/core';
import { serveCoverArtReply } from '../cover-http.js';
import { detectPrimaryLanIpv4 } from '../dlna.js';
import { SlidingWindowRateLimiter } from '../rate-limit.js';
import { isPrivateLanIpv4 } from '../upnp-control-point.js';
import type { ApiV1RouteContext } from './shared.js';

export function registerJamAndPartyRoutes(ctx: ApiV1RouteContext): void {
  const { app, config, repos, authenticateRequest, requireAuth, jamManager } =
    ctx;
  let cachedLanIp: string | null = null;
  let cachedLanIpAtMs = 0;

  const resolveLanBaseUrl = (): string | null => {
    let dbAdvertiseHost = '';
    try {
      const rawDbHost = repos.settings.getSetting('dlna.advertise_host').value;
      if (typeof rawDbHost === 'string') {
        dbAdvertiseHost = rawDbHost.trim();
      }
    } catch {
      // Optional setting not present yet
    }
    const configuredHost = dbAdvertiseHost || config.DLNA_ADVERTISE_HOST.trim();

    let lanHost: string | null;
    if (configuredHost && isPrivateLanIpv4(configuredHost)) {
      lanHost = configuredHost;
    } else {
      const now = Date.now();
      if (now - cachedLanIpAtMs > 15_000) {
        const detected = detectPrimaryLanIpv4();
        cachedLanIp = detected && isPrivateLanIpv4(detected) ? detected : null;
        cachedLanIpAtMs = now;
      }
      lanHost = cachedLanIp;
    }
    if (!lanHost) {
      return null;
    }
    const addr = app.server.address();
    const listeningPort =
      addr && typeof addr === 'object' && addr.port > 0
        ? addr.port
        : config.PORT;
    if (!Number.isInteger(listeningPort) || listeningPort <= 0) {
      return null;
    }
    return `http://${lanHost}:${String(listeningPort)}`;
  };
  const partyJoinLimiter = new SlidingWindowRateLimiter(
    20,
    60_000,
    'Zu viele Versuche. Warte kurz und probier es noch einmal.',
  );
  // Guests on the same Wi-Fi reach a public server with one address, so the
  // address limits fit a full house and each guest has a limit of their own.
  const partyActionLimiter = new SlidingWindowRateLimiter(
    900,
    60_000,
    'Das war etwas viel auf einmal. Warte kurz.',
  );
  const partyStateLimiter = new SlidingWindowRateLimiter(
    1200,
    60_000,
    'Das war etwas viel auf einmal. Warte kurz.',
  );
  const partyCoverLimiter = new SlidingWindowRateLimiter(
    3000,
    60_000,
    'Das war etwas viel auf einmal. Warte kurz.',
  );
  const partyPersonLimiter = new SlidingWindowRateLimiter(
    120,
    60_000,
    'Das war etwas viel auf einmal. Warte kurz.',
  );

  // Shared Listening Sessions (Jam)
  app.get(
    '/api/v1/jams',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const items = jamManager.listSessionsForUser(authCtx.user.id);
      return reply.status(200).send({ items, lanBaseUrl: resolveLanBaseUrl() });
    },
  );

  app.post(
    '/api/v1/jams',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const parsed = CreateJamSessionRequestSchema.safeParse(
        request.body ?? {},
      );
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const session = jamManager.createSession({
        name: parsed.data.name,
        hostUserId: authCtx.user.id,
        initialTrackIds: parsed.data.initialTrackIds,
        currentTrackId: parsed.data.currentTrackId,
        invitedUserIds: parsed.data.invitedUserIds,
        isPlaying: parsed.data.isPlaying,
        positionMs: parsed.data.positionMs,
        partyPermissions: parsed.data.partyPermissions,
      });

      return reply
        .status(201)
        .send({ session, lanBaseUrl: resolveLanBaseUrl() });
    },
  );

  app.post(
    '/api/v1/jams/join',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const parsed = JoinJamByCodeRequestSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const session = jamManager.joinByInviteCode({
        userId: authCtx.user.id,
        inviteCode: parsed.data.inviteCode,
      });

      return reply
        .status(200)
        .send({ session, lanBaseUrl: resolveLanBaseUrl() });
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/v1/jams/:id',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const session = jamManager.getAuthorizedSession(
        request.params.id,
        authCtx.user.id,
      );
      return reply
        .status(200)
        .send({ session, lanBaseUrl: resolveLanBaseUrl() });
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/v1/jams/:id',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      jamManager.closeSession({
        sessionId: request.params.id,
        actorUserId: authCtx.user.id,
      });
      return reply.status(200).send({ closed: true });
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/jams/:id/invite',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const parsed = InviteJamUserRequestSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      let targetUserId = parsed.data.userId;
      if (!targetUserId && parsed.data.username) {
        const userByUsername = repos.users.findUserByUsername(
          parsed.data.username,
        );
        if (!userByUsername) {
          throw new NotFoundError(
            `„${parsed.data.username}“ gibt es auf diesem Server nicht.`,
          );
        }
        targetUserId = userByUsername.id;
      }

      if (!targetUserId) {
        throw new ValidationError('Es fehlt, wer eingeladen werden soll.');
      }

      const session = jamManager.inviteUser({
        sessionId: request.params.id,
        actorUserId: authCtx.user.id,
        targetUserId,
      });

      return reply.status(200).send({ session });
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/jams/:id/join',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const parsed = JoinJamSessionRequestSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const session = jamManager.joinSession({
        sessionId: request.params.id,
        userId: authCtx.user.id,
        inviteCode: parsed.data.inviteCode,
      });

      return reply.status(200).send({ session });
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/jams/:id/leave',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const result = jamManager.leaveSession({
        sessionId: request.params.id,
        userId: authCtx.user.id,
      });

      return reply.status(200).send(result);
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/jams/:id/host',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const parsed = TransferJamHostRequestSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const session = jamManager.transferHost({
        sessionId: request.params.id,
        actorUserId: authCtx.user.id,
        newHostUserId: parsed.data.newHostUserId,
      });

      return reply.status(200).send({ session });
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/jams/:id/control',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const parsed = JamControlActionSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const session = jamManager.applyControl({
        sessionId: request.params.id,
        actorUserId: authCtx.user.id,
        control: parsed.data,
      });

      return reply.status(200).send({ session });
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/jams/:id/suggestions',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const parsed = SuggestJamTrackRequestSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const suggestion = jamManager.suggestTrack({
        sessionId: request.params.id,
        userId: authCtx.user.id,
        trackId: parsed.data.trackId,
        note: parsed.data.note,
      });

      return reply.status(201).send({ suggestion });
    },
  );

  app.post<{ Params: { id: string; suggestionId: string } }>(
    '/api/v1/jams/:id/suggestions/:suggestionId/resolve',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const parsed = ResolveJamSuggestionRequestSchema.safeParse(
        request.body ?? {},
      );
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const session = jamManager.resolveSuggestion({
        sessionId: request.params.id,
        suggestionId: request.params.suggestionId,
        actorUserId: authCtx.user.id,
        decision: parsed.data.decision,
        playNext: parsed.data.playNext,
      });

      return reply.status(200).send({ session });
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/jams/:id/votes',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const parsed = VoteJamTrackRequestSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }
      const session = jamManager.voteForTrack({
        sessionId: request.params.id,
        userId: authCtx.user.id,
        ...parsed.data,
      });
      return reply.status(200).send({ session });
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/jams/:id/reactions',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      partyPersonLimiter.check(`user:${authCtx.user.id}`);
      const parsed = JamReactionRequestSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }
      jamManager.react({
        sessionId: request.params.id,
        userId: authCtx.user.id,
        username: authCtx.user.username,
        reaction: parsed.data.reaction,
      });
      return reply.status(200).send({ sent: true });
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/v1/jams/:id/events',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      jamManager.attachSseClient({
        sessionId: request.params.id,
        userId: authCtx.user.id,
        rawResponse: reply.raw,
      });
      return reply.hijack();
    },
  );

  // Party Mode Admin Configuration & Guest QR Endpoints
  app.put<{ Params: { id: string } }>(
    '/api/v1/jams/:id/party-permissions',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const parsed = UpdatePartyPermissionsRequestSchema.safeParse(
        request.body ?? {},
      );
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const session = jamManager.updatePartyPermissions({
        sessionId: request.params.id,
        actorUserId: authCtx.user.id,
        updates: parsed.data,
      });

      return reply.status(200).send({ session });
    },
  );

  app.post<{ Params: { id: string; guestId: string } }>(
    '/api/v1/jams/:id/party-guests/:guestId/manage',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const parsed = ManagePartyGuestRequestSchema.safeParse(
        request.body ?? {},
      );
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const session = jamManager.managePartyGuest({
        sessionId: request.params.id,
        actorUserId: authCtx.user.id,
        guestId: request.params.guestId,
        action: parsed.data.action,
      });

      return reply.status(200).send({ session });
    },
  );

  app.post<{ Params: { inviteCode: string } }>(
    '/api/v1/party/:inviteCode/join',
    async (request, reply) => {
      partyJoinLimiter.check(request.ip);
      const parsed = JoinPartyGuestRequestSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const result = jamManager.joinPartyGuest({
        inviteCode: request.params.inviteCode,
        nickname: parsed.data.nickname,
        guestId: parsed.data.guestId,
      });

      return reply.status(200).send(result);
    },
  );

  app.get<{
    Params: { inviteCode: string };
    Querystring: { guestId?: string; q?: string };
  }>('/api/v1/party/:inviteCode/state', async (request, reply) => {
    partyStateLimiter.check(request.ip);
    const result = jamManager.getPartyGuestState({
      inviteCode: request.params.inviteCode,
      guestId: request.query.guestId,
      searchQuery: request.query.q,
    });
    return reply.status(200).send(result);
  });

  app.post<{ Params: { inviteCode: string } }>(
    '/api/v1/party/:inviteCode/action',
    async (request, reply) => {
      partyActionLimiter.check(request.ip);
      const parsed = PartyGuestActionRequestSchema.safeParse(
        request.body ?? {},
      );
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      partyPersonLimiter.check(`guest:${parsed.data.guestId}`);
      const result = jamManager.applyPartyGuestAction({
        inviteCode: request.params.inviteCode,
        request: parsed.data,
      });

      return reply.status(200).send(result);
    },
  );

  app.post<{ Params: { inviteCode: string } }>(
    '/api/v1/party/:inviteCode/reactions',
    async (request, reply) => {
      partyActionLimiter.check(request.ip);
      const parsed = PartyGuestReactionRequestSchema.safeParse(
        request.body ?? {},
      );
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }
      partyPersonLimiter.check(`guest:${parsed.data.guestId}`);
      jamManager.reactAsPartyGuest({
        inviteCode: request.params.inviteCode,
        ...parsed.data,
      });
      return reply.status(200).send({ sent: true });
    },
  );

  const PartyCoverQuerySchema = z.object({
    size: z.enum(['128', '256', '512', 'original']).optional().default('512'),
  });

  app.get<{ Params: { inviteCode: string; id: string } }>(
    '/api/v1/party/:inviteCode/cover/:id',
    async (request, reply) => {
      partyCoverLimiter.check(request.ip);
      const parsedQuery = PartyCoverQuerySchema.safeParse(request.query ?? {});
      if (!parsedQuery.success) {
        throw new ValidationError('Diese Covergröße gibt es nicht.');
      }

      return serveCoverArtReply({
        request,
        reply,
        repos,
        coverCacheDir: config.COVER_CACHE_DIR,
        entityId: request.params.id,
        size: parsedQuery.data.size,
        cacheControl: 'private, max-age=3600',
        allowedLibraryIds: jamManager.getPartyGuestLibraryIds(
          request.params.inviteCode,
        ),
      });
    },
  );
}
