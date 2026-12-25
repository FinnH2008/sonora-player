import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  type ApiKey,
  AuthError,
  type EnvConfig,
  ForbiddenError,
  NotFoundError,
  RateLimitError,
  RoleNameSchema,
  type Session,
  UpdateUserLibraryAccessRequestSchema,
  type User,
  type UserLibraryAccessMode,
  ValidationError,
} from '@sonora/core';
import type { SonoraRepositories, SqliteDatabase } from '@sonora/db';
import {
  type Argon2idParams,
  constantTimeStringEquals,
  encryptSubsonicAppPassword,
  generateApiKey,
  generateInvitationToken,
  generateSessionToken,
  generateSubsonicAppPassword,
  generateSubsonicKekHex,
  hashPasswordArgon2id,
  PRODUCTION_ARGON2ID_PARAMS,
  sha256Hex,
  SUBSONIC_APP_PASSWORD_KEK_SETTING_KEY,
  TEST_ARGON2ID_PARAMS,
  verifyPasswordArgon2id,
} from './crypto.js';
import { SlidingWindowRateLimiter } from './rate-limit.js';

export const SESSION_COOKIE_NAME = 'sonora_session' as const;

export function getOrCreateSubsonicAppPasswordKek(
  repos: SonoraRepositories,
): string {
  try {
    const existing = repos.settings.getSetting(
      SUBSONIC_APP_PASSWORD_KEK_SETTING_KEY,
    );
    if (
      typeof existing.value === 'string' &&
      /^[a-f0-9]{64}$/i.test(existing.value)
    ) {
      return existing.value;
    }
  } catch {
    // Setting not yet created
  }
  const nextKek = generateSubsonicKekHex();
  repos.settings.setSetting(SUBSONIC_APP_PASSWORD_KEK_SETTING_KEY, nextKek);
  return nextKek;
}

export interface PublicUser {
  id: string;
  username: string;
  roleName: 'admin' | 'user';
  isActive: boolean;
  libraryAccessMode: UserLibraryAccessMode;
  allowedLibraryIds?: string[] | undefined;
  createdAt: string;
  updatedAt: string;
}

export interface PublicApiKey {
  id: string;
  userId: string;
  label: string;
  keyPrefix: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export function toPublicUser(
  user: User,
  allowedLibraryIds?: string[],
): PublicUser {
  return {
    id: user.id,
    username: user.username,
    roleName: user.roleName,
    isActive: user.isActive,
    libraryAccessMode:
      user.roleName === 'admin' ? 'all' : user.libraryAccessMode,
    ...(allowedLibraryIds !== undefined ? { allowedLibraryIds } : {}),
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

export function toPublicApiKey(key: ApiKey): PublicApiKey {
  return {
    id: key.id,
    userId: key.userId,
    label: key.label,
    keyPrefix: key.keyPrefix,
    lastUsedAt: key.lastUsedAt,
    revokedAt: key.revokedAt,
    createdAt: key.createdAt,
  };
}

export interface AuthContext {
  user: User;
  authMethod: 'session' | 'api_key';
  session?: Session;
  rawSessionToken?: string;
  apiKey?: ApiKey;
}

const SetupPostBodySchema = z.object({
  username: z
    .string()
    .trim()
    .min(3, 'Username must be at least 3 characters')
    .max(64),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(256),
  setupToken: z.string().optional(),
});

const LoginPostBodySchema = z.object({
  username: z.string().trim().min(1),
  password: z.string().min(1),
});

const CreateApiKeyBodySchema = z.object({
  label: z.string().trim().min(1).max(100),
});

const CreateAdminUserBodySchema = z.object({
  username: z.string().trim().min(3).max(64),
  password: z.string().min(8).max(256),
  roleName: RoleNameSchema.default('user'),
});

const CreateInvitationBodySchema = z.object({
  roleName: RoleNameSchema.default('user'),
  expiresInHours: z.number().int().min(1).max(720).default(72),
});

const RedeemInvitationBodySchema = z.object({
  invitationToken: z.string().trim().min(1),
  username: z.string().trim().min(3).max(64),
  password: z.string().min(8).max(256),
});

export interface RegisterAuthRoutesOptions {
  config: EnvConfig;
  db: SqliteDatabase;
  repos: SonoraRepositories;
  setupToken?: string | null;
  argon2Params?: Argon2idParams;
}

export function registerAuthAndSetupRoutes(
  app: FastifyInstance,
  options: RegisterAuthRoutesOptions,
): {
  authenticateRequest: (request: FastifyRequest) => AuthContext;
  authenticateApiKey: (
    rawApiKey: string,
    ipAddress: string,
  ) => { user: User; apiKey: ApiKey };
  extractBearerOrHeaderApiKey: (request: FastifyRequest) => string | null;
  requireAuth: (request: FastifyRequest) => Promise<void>;
  requireAdmin: (request: FastifyRequest) => Promise<void>;
  checkAuthRateLimit: (ip: string) => void;
  assertAuthRateLimitAllowed: (ip: string) => void;
  recordAuthRateLimitFailure: (ip: string) => void;
  verifyPasswordWithLockout: (
    user: User,
    candidatePassword: string,
    ipAddress: string,
  ) => User;
} {
  const { config, db, repos, setupToken = null } = options;
  const argon2Params =
    options.argon2Params ??
    (config.NODE_ENV === 'test'
      ? TEST_ARGON2ID_PARAMS
      : PRODUCTION_ARGON2ID_PARAMS);

  const LOCKOUT_THRESHOLD = 5;
  const loginEndpointIpLimiter = new SlidingWindowRateLimiter(
    15,
    60_000,
    'Zu viele Anmeldeversuche. Warte ein paar Minuten.',
  );
  const authFailureIpLimiter = new SlidingWindowRateLimiter(
    15,
    60_000,
    'Zu viele Anmeldeversuche. Warte ein paar Minuten.',
  );
  const setupIpLimiter = new SlidingWindowRateLimiter(
    10,
    60_000,
    'Zu viele Versuche. Warte ein paar Minuten.',
  );

  function checkIpRateLimit(ip: string): void {
    loginEndpointIpLimiter.check(ip);
  }

  function assertAuthRateLimitAllowed(ip: string): void {
    authFailureIpLimiter.assertAllowed(ip);
  }

  function recordAuthRateLimitFailure(ip: string): void {
    authFailureIpLimiter.record(ip);
  }

  function verifyPasswordWithLockout(
    user: User,
    candidatePassword: string,
    ipAddress: string,
  ): User {
    const nowMs = Date.now();
    if (user.lockedUntil && Date.parse(user.lockedUntil) > nowMs) {
      throw new RateLimitError(
        'Zu viele falsche Versuche. Das Konto ist kurz gesperrt, probier es später noch einmal.',
      );
    }

    const validPassword = verifyPasswordArgon2id(
      candidatePassword,
      user.passwordHash,
    );

    if (!validPassword) {
      const nextCount = user.failedLoginCount + 1;
      let nextLockedUntil: string | null = null;
      if (nextCount >= LOCKOUT_THRESHOLD) {
        const backoffSeconds = Math.min(
          3600,
          30 * 2 ** (nextCount - LOCKOUT_THRESHOLD),
        );
        nextLockedUntil = new Date(nowMs + backoffSeconds * 1000).toISOString();
      }
      repos.users.recordFailedLogin(user.id, nextLockedUntil);

      if (nextLockedUntil) {
        repos.auditLog.append({
          actorUserId: user.id,
          action: 'auth.account_locked',
          targetType: 'user',
          targetId: user.id,
          ipAddress,
          metadata: {
            failedLoginCount: nextCount,
            lockedUntil: nextLockedUntil,
          },
        });
      }

      throw new AuthError('Name oder Passwort stimmt nicht.');
    }

    return repos.users.resetFailedLogins(user.id);
  }

  function isSetupPermanentlyLocked(): boolean {
    if (repos.users.countAdmins() > 0) {
      return true;
    }
    try {
      const setting = repos.settings.getSetting('setup.locked');
      return setting.value === true;
    } catch {
      return false;
    }
  }

  function isTrustedForwardedHttps(request?: FastifyRequest): boolean {
    if (!config.TRUST_PROXY) {
      return false;
    }
    return (
      request?.protocol === 'https' ||
      request?.headers['x-forwarded-proto'] === 'https'
    );
  }

  function setSessionCookie(
    reply: FastifyReply,
    rawToken: string,
    request?: FastifyRequest,
  ): void {
    const maxAgeSeconds = config.SESSION_TTL_HOURS * 3600;
    const secureCookie =
      config.FORCE_HTTPS ||
      ((config.NODE_ENV === 'production' || isTrustedForwardedHttps(request)) &&
        !config.ALLOW_INSECURE_LAN_COOKIES);
    reply.setCookie(SESSION_COOKIE_NAME, rawToken, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: secureCookie,
      maxAge: maxAgeSeconds,
    });
    reply.header('X-Sonora-Session', rawToken);
  }

  function clearSessionCookie(
    reply: FastifyReply,
    request?: FastifyRequest,
  ): void {
    const secureCookie =
      config.FORCE_HTTPS ||
      ((config.NODE_ENV === 'production' || isTrustedForwardedHttps(request)) &&
        !config.ALLOW_INSECURE_LAN_COOKIES);
    reply.clearCookie(SESSION_COOKIE_NAME, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: secureCookie,
    });
  }

  function extractSessionTokenFallback(request: FastifyRequest): string | null {
    const headerToken = request.headers['x-sonora-session'];
    if (typeof headerToken === 'string' && headerToken.trim().length > 0) {
      return headerToken.trim();
    }
    const query = request.query as Record<string, unknown> | undefined;
    if (
      query &&
      typeof query.sessionToken === 'string' &&
      query.sessionToken.trim().length > 0
    ) {
      return query.sessionToken.trim();
    }
    return null;
  }

  function extractBearerOrHeaderApiKey(request: FastifyRequest): string | null {
    const authHeader = request.headers.authorization;
    if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice('Bearer '.length).trim();
      if (token) return token;
    }
    const apiKeyHeader = request.headers['x-api-key'];
    if (typeof apiKeyHeader === 'string' && apiKeyHeader.trim().length > 0) {
      return apiKeyHeader.trim();
    }
    const query = request.query as Record<string, unknown> | undefined;
    if (
      query &&
      typeof query.apiKey === 'string' &&
      query.apiKey.trim().length > 0
    ) {
      return query.apiKey.trim();
    }
    return null;
  }

  const requestAuthMap = new WeakMap<FastifyRequest, AuthContext>();
  const API_KEY_TOUCH_TTL_MS = 60_000;
  const MAX_TRACKED_TOUCHED_KEYS = 10_000;
  const apiKeyLastTouchedMs = new Map<string, number>();

  function touchApiKeyThrottled(apiKeyId: string): void {
    const nowMs = Date.now();
    const lastTouched = apiKeyLastTouchedMs.get(apiKeyId);
    if (
      lastTouched !== undefined &&
      nowMs - lastTouched < API_KEY_TOUCH_TTL_MS
    ) {
      return;
    }
    if (
      apiKeyLastTouchedMs.size >= MAX_TRACKED_TOUCHED_KEYS &&
      !apiKeyLastTouchedMs.has(apiKeyId)
    ) {
      for (const [keyId, ts] of apiKeyLastTouchedMs.entries()) {
        if (nowMs - ts >= API_KEY_TOUCH_TTL_MS) {
          apiKeyLastTouchedMs.delete(keyId);
        }
      }
      if (apiKeyLastTouchedMs.size >= MAX_TRACKED_TOUCHED_KEYS) {
        const oldestKey = apiKeyLastTouchedMs.keys().next().value;
        if (oldestKey !== undefined) {
          apiKeyLastTouchedMs.delete(oldestKey);
        }
      }
    }
    apiKeyLastTouchedMs.set(apiKeyId, nowMs);
    repos.apiKeys.touchApiKey(apiKeyId);
  }

  function authenticateApiKey(
    rawApiKey: string,
    ipAddress: string,
  ): { user: User; apiKey: ApiKey } {
    assertAuthRateLimitAllowed(ipAddress);
    const keyHash = sha256Hex(rawApiKey);
    const apiKey = repos.apiKeys.findActiveByKeyHash(keyHash);
    if (!apiKey) {
      recordAuthRateLimitFailure(ipAddress);
      throw new AuthError('Dieser Zugang ist ungültig oder wurde gelöscht.');
    }
    const user = repos.users.getUserById(apiKey.userId);
    if (!user.isActive) {
      throw new ForbiddenError('Dieses Konto ist ausgeschaltet.');
    }
    touchApiKeyThrottled(apiKey.id);
    return { user, apiKey };
  }

  function authenticateRequest(request: FastifyRequest): AuthContext {
    const cached = requestAuthMap.get(request);
    if (cached) {
      return cached;
    }

    // 1. Check all non-empty session token candidates (iframe header/query fallback and cookie)
    // so a stale cookie never shadows a valid fallback token, and a stale fallback token never shadows a valid cookie.
    const candidateTokens = [
      extractSessionTokenFallback(request),
      request.cookies[SESSION_COOKIE_NAME],
    ].filter(
      (token, index, arr): token is string =>
        typeof token === 'string' &&
        token.length > 0 &&
        arr.indexOf(token) === index,
    );

    for (const rawCookieToken of candidateTokens) {
      const tokenHash = sha256Hex(rawCookieToken);
      const session = repos.sessions.findActiveByTokenHash(tokenHash);
      if (session) {
        const user = repos.users.getUserById(session.userId);
        if (user.isActive) {
          const ctx: AuthContext = {
            user,
            authMethod: 'session',
            session,
            rawSessionToken: rawCookieToken,
          };
          requestAuthMap.set(request, ctx);
          return ctx;
        }
      }
    }

    // 2. Check API key (Bearer or X-API-Key)
    const rawApiKey = extractBearerOrHeaderApiKey(request);
    if (rawApiKey) {
      try {
        const { user, apiKey } = authenticateApiKey(rawApiKey, request.ip);
        const ctx: AuthContext = {
          user,
          authMethod: 'api_key',
          apiKey,
        };
        requestAuthMap.set(request, ctx);
        return ctx;
      } catch (err) {
        if (err instanceof ForbiddenError) {
          recordAuthRateLimitFailure(request.ip);
          throw new AuthError(
            'Dieser Zugang ist ungültig oder wurde gelöscht.',
          );
        }
        throw err;
      }
    }

    throw new AuthError('Bitte melde dich an.');
  }

  async function requireAuth(request: FastifyRequest): Promise<void> {
    authenticateRequest(request);
  }

  async function requireAdmin(request: FastifyRequest): Promise<void> {
    const ctx = authenticateRequest(request);
    if (ctx.user.roleName !== 'admin') {
      throw new ForbiddenError('Das dürfen nur Administratoren.');
    }
  }

  // First-Run Setup Endpoints (permanently locked returning 404 after first admin exists)
  app.get('/api/setup/status', async (_request, reply) => {
    if (isSetupPermanentlyLocked()) {
      throw new NotFoundError('Sonora ist schon eingerichtet.');
    }

    return reply.status(200).send({
      setupRequired: true,
      setupTokenRequired: Boolean(config.SETUP_TOKEN_REQUIRED),
    });
  });

  app.post('/api/setup', async (request, reply) => {
    setupIpLimiter.check(request.ip);
    if (isSetupPermanentlyLocked()) {
      throw new NotFoundError('Sonora ist schon eingerichtet.');
    }

    const parsed = SetupPostBodySchema.safeParse(request.body);
    if (!parsed.success) {
      throw new ValidationError(
        parsed.error.issues.map((i) => i.message).join('; '),
      );
    }

    if (config.SETUP_TOKEN_REQUIRED) {
      const providedToken = parsed.data.setupToken ?? '';
      if (
        !setupToken ||
        !providedToken ||
        !constantTimeStringEquals(providedToken, setupToken)
      ) {
        throw new AuthError(
          'Der Einrichtungscode stimmt nicht. Du findest ihn im Protokoll des Servers.',
        );
      }
    }

    const passwordHash = hashPasswordArgon2id(
      parsed.data.password,
      argon2Params,
    );
    const { rawToken, tokenHash } = generateSessionToken();
    const expiresAt = new Date(
      Date.now() + config.SESSION_TTL_HOURS * 3600 * 1000,
    ).toISOString();

    const atomicSetupTx = db.transaction(() => {
      if (isSetupPermanentlyLocked()) {
        throw new NotFoundError('Sonora ist schon eingerichtet.');
      }

      const adminUser = repos.users.createUser({
        username: parsed.data.username,
        passwordHash,
        roleName: 'admin',
      });

      repos.settings.setSetting('setup.locked', true, adminUser.id);

      repos.sessions.createSession({
        userId: adminUser.id,
        tokenHash,
        ipAddress: request.ip,
        userAgent: request.headers['user-agent'] ?? null,
        expiresAt,
      });

      repos.auditLog.append({
        actorUserId: adminUser.id,
        action: 'setup.admin_created',
        targetType: 'user',
        targetId: adminUser.id,
        ipAddress: request.ip,
        metadata: { username: adminUser.username },
      });

      return adminUser;
    });

    const createdAdmin = atomicSetupTx();
    setSessionCookie(reply, rawToken, request);

    return reply.status(201).send({
      user: toPublicUser(createdAdmin),
      sessionToken: rawToken,
    });
  });

  // Authentication Routes
  app.post('/api/auth/login', async (request, reply) => {
    checkIpRateLimit(request.ip);
    assertAuthRateLimitAllowed(request.ip);

    const parsed = LoginPostBodySchema.safeParse(request.body);
    if (!parsed.success) {
      recordAuthRateLimitFailure(request.ip);
      throw new ValidationError('Name und Passwort werden gebraucht.');
    }

    const user = repos.users.findUserByUsername(parsed.data.username);
    if (!user || !user.isActive) {
      recordAuthRateLimitFailure(request.ip);
      throw new AuthError('Name oder Passwort stimmt nicht.');
    }

    let unlockedUser: User;
    try {
      unlockedUser = verifyPasswordWithLockout(
        user,
        parsed.data.password,
        request.ip,
      );
    } catch (err) {
      if (err instanceof AuthError) {
        recordAuthRateLimitFailure(request.ip);
      }
      throw err;
    }
    const nowMs = Date.now();
    const { rawToken, tokenHash } = generateSessionToken();
    const expiresAt = new Date(
      nowMs + config.SESSION_TTL_HOURS * 3600 * 1000,
    ).toISOString();

    repos.sessions.createSession({
      userId: unlockedUser.id,
      tokenHash,
      ipAddress: request.ip,
      userAgent: request.headers['user-agent'] ?? null,
      expiresAt,
    });

    setSessionCookie(reply, rawToken, request);

    return reply.status(200).send({
      user: toPublicUser(unlockedUser),
      sessionToken: rawToken,
    });
  });

  app.post(
    '/api/auth/logout',
    { preHandler: requireAuth },
    async (request, reply) => {
      const ctx = authenticateRequest(request);
      if (ctx.session) {
        repos.sessions.revokeSession(ctx.session.id);
      }
      clearSessionCookie(reply, request);
      return reply.status(200).send({ status: 'ok' });
    },
  );

  app.get(
    '/api/auth/me',
    { preHandler: requireAuth },
    async (request, reply) => {
      const ctx = authenticateRequest(request);
      return reply.status(200).send({
        user: toPublicUser(ctx.user),
      });
    },
  );

  app.get('/api/auth/session', async (request, reply) => {
    try {
      const ctx = authenticateRequest(request);
      if (ctx.rawSessionToken) {
        setSessionCookie(reply, ctx.rawSessionToken, request);
      }
      return reply.status(200).send({
        authenticated: true,
        user: toPublicUser(ctx.user),
        setupRequired: false,
        setupTokenRequired: false,
        ...(ctx.rawSessionToken ? { sessionToken: ctx.rawSessionToken } : {}),
      });
    } catch {
      if (request.cookies[SESSION_COOKIE_NAME]) {
        clearSessionCookie(reply, request);
      }
      const locked = isSetupPermanentlyLocked();
      return reply.status(200).send({
        authenticated: false,
        user: null,
        setupRequired: !locked,
        setupTokenRequired: !locked && Boolean(config.SETUP_TOKEN_REQUIRED),
      });
    }
  });

  // Single-use invitation redemption
  app.post('/api/auth/invite/redeem', async (request, reply) => {
    checkIpRateLimit(request.ip);
    const parsed = RedeemInvitationBodySchema.safeParse(request.body);
    if (!parsed.success) {
      throw new ValidationError(
        parsed.error.issues.map((i) => i.message).join('; '),
      );
    }

    const inviteTokenHash = sha256Hex(parsed.data.invitationToken);
    const activeInvite =
      repos.invitations.findActiveByTokenHash(inviteTokenHash);
    if (!activeInvite) {
      throw new ValidationError(
        'Diese Einladung ist ungültig, abgelaufen oder schon eingelöst.',
      );
    }

    if (repos.users.findUserByUsername(parsed.data.username)) {
      throw new ValidationError('Dieser Name ist schon vergeben.');
    }

    const passwordHash = hashPasswordArgon2id(
      parsed.data.password,
      argon2Params,
    );
    const { rawToken, tokenHash } = generateSessionToken();
    const expiresAt = new Date(
      Date.now() + config.SESSION_TTL_HOURS * 3600 * 1000,
    ).toISOString();

    const redeemTx = db.transaction(() => {
      // First create user with role from invitation after validating invitation
      const newUser = repos.users.createUser({
        username: parsed.data.username,
        passwordHash,
        roleName: 'user',
      });

      const redeemed = repos.invitations.redeemInvitation(
        inviteTokenHash,
        newUser.id,
      );

      if (redeemed.roleName !== 'user') {
        db.prepare('UPDATE users SET role_name = ? WHERE id = ?').run(
          redeemed.roleName,
          newUser.id,
        );
      }

      const finalUser = repos.users.getUserById(newUser.id);

      repos.sessions.createSession({
        userId: finalUser.id,
        tokenHash,
        ipAddress: request.ip,
        userAgent: request.headers['user-agent'] ?? null,
        expiresAt,
      });

      repos.auditLog.append({
        actorUserId: finalUser.id,
        action: 'user.invite_redeemed',
        targetType: 'invitation',
        targetId: redeemed.id,
        ipAddress: request.ip,
        metadata: {
          invitedBy: redeemed.createdByUserId,
          roleName: finalUser.roleName,
        },
      });

      return finalUser;
    });

    const user = redeemTx();
    setSessionCookie(reply, rawToken, request);

    return reply.status(201).send({
      user: toPublicUser(user),
      sessionToken: rawToken,
    });
  });

  // Per-user API Keys (shown once on creation, stored hashed, revocable)
  app.get(
    '/api/auth/api-keys',
    { preHandler: requireAuth },
    async (request, reply) => {
      const ctx = authenticateRequest(request);
      const keys = repos.apiKeys.listForUser(ctx.user.id).map(toPublicApiKey);
      return reply.status(200).send({ apiKeys: keys });
    },
  );

  app.post(
    '/api/auth/api-keys',
    { preHandler: requireAuth },
    async (request, reply) => {
      const ctx = authenticateRequest(request);
      const parsed = CreateApiKeyBodySchema.safeParse(request.body);
      if (!parsed.success) {
        throw new ValidationError('Der Zugang braucht einen Namen.');
      }

      const { rawKey, keyPrefix, keyHash } = generateApiKey();
      const created = repos.apiKeys.createApiKey({
        userId: ctx.user.id,
        label: parsed.data.label,
        keyPrefix,
        keyHash,
      });

      repos.auditLog.append({
        actorUserId: ctx.user.id,
        action: 'apikey.created',
        targetType: 'api_key',
        targetId: created.id,
        ipAddress: request.ip,
        metadata: { label: created.label, keyPrefix: created.keyPrefix },
      });

      return reply.status(201).send({
        apiKey: rawKey,
        record: toPublicApiKey(created),
      });
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/auth/api-keys/:id',
    { preHandler: requireAuth },
    async (request, reply) => {
      const ctx = authenticateRequest(request);
      const keyId = request.params.id;
      repos.apiKeys.revokeApiKey(keyId, ctx.user.id);
      apiKeyLastTouchedMs.delete(keyId);

      repos.auditLog.append({
        actorUserId: ctx.user.id,
        action: 'apikey.revoked',
        targetType: 'api_key',
        targetId: keyId,
        ipAddress: request.ip,
      });

      return reply.status(200).send({ status: 'revoked' });
    },
  );

  // Opt-in, revocable per-user Subsonic App Password (for legacy MD5 t+s clients like Arpeggi)
  app.get(
    '/api/auth/subsonic-app-password',
    { preHandler: requireAuth },
    async (request, reply) => {
      const ctx = authenticateRequest(request);
      const existing = repos.subsonicAppPasswords.getForUser(ctx.user.id);
      return reply.status(200).send({
        configured: existing !== null,
        createdAt: existing?.createdAt ?? null,
        lastUsedAt: existing?.lastUsedAt ?? null,
      });
    },
  );

  app.post(
    '/api/auth/subsonic-app-password',
    { preHandler: requireAuth },
    async (request, reply) => {
      const ctx = authenticateRequest(request);
      const kekHex = getOrCreateSubsonicAppPasswordKek(repos);
      const rawAppPassword = generateSubsonicAppPassword();
      const encrypted = encryptSubsonicAppPassword(rawAppPassword, kekHex);
      const saved = repos.subsonicAppPasswords.upsertForUser(
        ctx.user.id,
        encrypted,
      );

      repos.auditLog.append({
        actorUserId: ctx.user.id,
        action: 'subsonic_app_password.created',
        targetType: 'user',
        targetId: ctx.user.id,
        ipAddress: request.ip,
      });

      return reply.status(201).send({
        appPassword: rawAppPassword,
        configured: true,
        createdAt: saved.createdAt,
        lastUsedAt: saved.lastUsedAt,
      });
    },
  );

  app.delete(
    '/api/auth/subsonic-app-password',
    { preHandler: requireAuth },
    async (request, reply) => {
      const ctx = authenticateRequest(request);
      repos.subsonicAppPasswords.revokeForUser(ctx.user.id);

      repos.auditLog.append({
        actorUserId: ctx.user.id,
        action: 'subsonic_app_password.revoked',
        targetType: 'user',
        targetId: ctx.user.id,
        ipAddress: request.ip,
      });

      return reply.status(200).send({
        status: 'revoked',
        configured: false,
      });
    },
  );

  // Admin Routes (requireAdmin enforced on every route)
  app.get(
    '/api/admin/users',
    { preHandler: requireAdmin },
    async (_request, reply) => {
      const accessMap = repos.users.listAllLibraryAccessMap();
      const users = repos.users
        .listUsers()
        .map((u) =>
          toPublicUser(
            u,
            u.roleName === 'admin' || u.libraryAccessMode !== 'restricted'
              ? undefined
              : (accessMap.get(u.id) ?? []),
          ),
        );
      return reply.status(200).send({ users });
    },
  );

  app.post(
    '/api/admin/users',
    { preHandler: requireAdmin },
    async (request, reply) => {
      const ctx = authenticateRequest(request);
      const parsed = CreateAdminUserBodySchema.safeParse(request.body);
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      if (repos.users.findUserByUsername(parsed.data.username)) {
        throw new ValidationError('Dieser Name ist schon vergeben.');
      }

      const passwordHash = hashPasswordArgon2id(
        parsed.data.password,
        argon2Params,
      );
      const created = repos.users.createUser({
        username: parsed.data.username,
        passwordHash,
        roleName: parsed.data.roleName,
      });

      repos.auditLog.append({
        actorUserId: ctx.user.id,
        action: 'admin.user_created',
        targetType: 'user',
        targetId: created.id,
        ipAddress: request.ip,
        metadata: {
          username: created.username,
          roleName: created.roleName,
        },
      });

      return reply.status(201).send({
        user: toPublicUser(created),
      });
    },
  );

  const UpdateAdminUserBodySchema = z.object({
    isActive: z.boolean().optional(),
    roleName: RoleNameSchema.optional(),
  });

  app.patch<{ Params: { id: string } }>(
    '/api/admin/users/:id',
    { preHandler: requireAdmin },
    async (request, reply) => {
      const ctx = authenticateRequest(request);
      const targetUser = repos.users.getUserById(request.params.id);
      const parsed = UpdateAdminUserBodySchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      if (
        targetUser.id === ctx.user.id &&
        (parsed.data.isActive === false || parsed.data.roleName === 'user')
      ) {
        throw new ValidationError(
          'Dein eigenes Administratorkonto kannst du nicht ausschalten oder herabstufen.',
        );
      }

      let updated = targetUser;
      if (parsed.data.isActive !== undefined) {
        updated = repos.users.setUserActive(
          targetUser.id,
          parsed.data.isActive,
        );
      }
      if (
        parsed.data.roleName !== undefined &&
        parsed.data.roleName !== updated.roleName
      ) {
        if (
          updated.roleName === 'admin' &&
          parsed.data.roleName === 'user' &&
          repos.users.countAdmins() <= 1
        ) {
          throw new ValidationError(
            'Mindestens ein Administrator muss bleiben.',
          );
        }
        db.prepare(
          'UPDATE users SET role_name = ?, updated_at = ? WHERE id = ?',
        ).run(parsed.data.roleName, new Date().toISOString(), targetUser.id);
        updated = repos.users.getUserById(targetUser.id);
      }

      repos.auditLog.append({
        actorUserId: ctx.user.id,
        action: 'admin.user_updated',
        targetType: 'user',
        targetId: updated.id,
        ipAddress: request.ip,
        metadata: {
          username: updated.username,
          isActive: updated.isActive,
          roleName: updated.roleName,
        },
      });

      return reply.status(200).send({
        user: toPublicUser(updated),
      });
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/admin/users/:id/libraries',
    { preHandler: requireAdmin },
    async (request, reply) => {
      const access = repos.users.getLibraryAccess(request.params.id);
      return reply.status(200).send(access);
    },
  );

  app.put<{ Params: { id: string } }>(
    '/api/admin/users/:id/libraries',
    { preHandler: requireAdmin },
    async (request, reply) => {
      const ctx = authenticateRequest(request);
      const parsed = UpdateUserLibraryAccessRequestSchema.safeParse(
        request.body ?? {},
      );
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const access = repos.users.setLibraryAccess(
        request.params.id,
        parsed.data.mode,
        parsed.data.libraryIds,
      );

      repos.auditLog.append({
        actorUserId: ctx.user.id,
        action: 'admin.user_library_access_updated',
        targetType: 'user',
        targetId: access.userId,
        ipAddress: request.ip,
        metadata: {
          mode: access.mode,
          libraryIds: access.libraryIds,
        },
      });

      return reply.status(200).send(access);
    },
  );

  app.get(
    '/api/admin/invitations',
    { preHandler: requireAdmin },
    async (_request, reply) => {
      const nowMs = Date.now();
      const invitations = repos.invitations.listInvitations().map((inv) => {
        const status: 'pending' | 'redeemed' | 'expired' = inv.usedAt
          ? 'redeemed'
          : Date.parse(inv.expiresAt) <= nowMs
            ? 'expired'
            : 'pending';
        return {
          id: inv.id,
          roleName: inv.roleName,
          createdByUserId: inv.createdByUserId,
          usedByUserId: inv.usedByUserId,
          expiresAt: inv.expiresAt,
          usedAt: inv.usedAt,
          createdAt: inv.createdAt,
          status,
        };
      });
      return reply.status(200).send({ invitations });
    },
  );

  app.post(
    '/api/admin/invitations',
    { preHandler: requireAdmin },
    async (request, reply) => {
      const ctx = authenticateRequest(request);
      const parsed = CreateInvitationBodySchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const { rawToken, tokenHash } = generateInvitationToken();
      const expiresAt = new Date(
        Date.now() + parsed.data.expiresInHours * 3600 * 1000,
      ).toISOString();

      const invitation = repos.invitations.createInvitation({
        tokenHash,
        roleName: parsed.data.roleName,
        createdByUserId: ctx.user.id,
        expiresAt,
      });

      repos.auditLog.append({
        actorUserId: ctx.user.id,
        action: 'admin.invitation_created',
        targetType: 'invitation',
        targetId: invitation.id,
        ipAddress: request.ip,
        metadata: {
          roleName: invitation.roleName,
          expiresAt: invitation.expiresAt,
        },
      });

      return reply.status(201).send({
        invitationToken: rawToken,
        invitePath: `/invite/${rawToken}`,
        invitation: {
          id: invitation.id,
          roleName: invitation.roleName,
          expiresAt: invitation.expiresAt,
          createdAt: invitation.createdAt,
        },
      });
    },
  );

  app.get(
    '/api/admin/api-keys',
    { preHandler: requireAdmin },
    async (_request, reply) => {
      const userMap = new Map(repos.users.listUsers().map((u) => [u.id, u]));
      const apiKeys = repos.apiKeys.listAll().map((key) => {
        const owner = userMap.get(key.userId);
        return {
          ...toPublicApiKey(key),
          username: owner?.username ?? 'unknown',
          userRole: owner?.roleName ?? 'user',
        };
      });
      return reply.status(200).send({ apiKeys });
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/admin/api-keys/:id',
    { preHandler: requireAdmin },
    async (request, reply) => {
      const ctx = authenticateRequest(request);
      const keyId = request.params.id;
      repos.apiKeys.revokeApiKeyAsAdmin(keyId);
      apiKeyLastTouchedMs.delete(keyId);

      repos.auditLog.append({
        actorUserId: ctx.user.id,
        action: 'admin.apikey_revoked',
        targetType: 'api_key',
        targetId: keyId,
        ipAddress: request.ip,
      });

      return reply.status(200).send({ status: 'revoked' });
    },
  );

  app.get(
    '/api/admin/audit-log',
    { preHandler: requireAdmin },
    async (_request, reply) => {
      const entries = repos.auditLog.listRecent(100);
      return reply.status(200).send({ auditLog: entries });
    },
  );

  return {
    authenticateRequest,
    authenticateApiKey,
    extractBearerOrHeaderApiKey,
    requireAuth,
    requireAdmin,
    checkAuthRateLimit: checkIpRateLimit,
    assertAuthRateLimitAllowed,
    recordAuthRateLimitFailure,
    verifyPasswordWithLockout,
  };
}
