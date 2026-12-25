import { z } from 'zod';
import {
  DEFAULT_AI_LLM_MODEL,
  DEFAULT_AI_LLM_TIMEOUT_MS,
  DEFAULT_APP_NAME,
} from './constants.js';
import { ConfigError } from './errors.js';

export const LogLevelSchema = z.enum([
  'fatal',
  'error',
  'warn',
  'info',
  'debug',
  'trace',
  'silent',
]);

export type LogLevel = z.infer<typeof LogLevelSchema>;

export const NodeEnvSchema = z.enum(['development', 'production', 'test']);

export type NodeEnv = z.infer<typeof NodeEnvSchema>;

const BooleanEnvFlagSchema = z
  .enum(['true', 'false', '1', '0', ''])
  .optional()
  .transform((val) => val === 'true' || val === '1');

const BooleanDefaultTrueEnvFlagSchema = z
  .enum(['true', 'false', '1', '0', ''])
  .optional()
  .transform((val) => !(val === 'false' || val === '0'));

export const EnvConfigSchema = z.object({
  APP_NAME: z.string().trim().min(1).default(DEFAULT_APP_NAME),
  NODE_ENV: NodeEnvSchema.default('development'),
  HOST: z.string().trim().min(1).default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  /** Encrypted home network address with Sonora's own certificate; 0 = never. */
  LAN_HTTPS_PORT: z.coerce.number().int().min(0).max(65535).default(3443),
  TRUST_PROXY: BooleanEnvFlagSchema,
  FORCE_HTTPS: BooleanEnvFlagSchema,
  PUBLIC_BASE_URL: z.string().trim().optional().default(''),
  ALLOW_INSECURE_LAN_COOKIES: BooleanEnvFlagSchema,
  DATABASE_PATH: z.string().trim().min(1).default('./data/sonora.db'),
  MEDIA_ROOT: z.string().trim().min(1).default('./music'),
  /** Host folder behind MEDIA_ROOT in Docker; only shown to admins. */
  MUSIC_HOST_PATH: z.string().trim().optional().default(''),
  EXTRA_MEDIA_ROOTS: z.string().trim().optional().default(''),
  AUTO_CREATE_DEFAULT_LIBRARY: BooleanDefaultTrueEnvFlagSchema,
  FS_WATCHER_ENABLED: BooleanDefaultTrueEnvFlagSchema,
  FS_WATCHER_DEBOUNCE_MS: z.coerce
    .number()
    .int()
    .min(500)
    .max(300_000)
    .default(4000),
  LOG_LEVEL: LogLevelSchema.default('info'),
  SETUP_TOKEN_REQUIRED: BooleanEnvFlagSchema,
  SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(8760).default(168),
  MAX_CONCURRENT_TRANSCODES: z.coerce.number().int().min(1).max(32).default(2),
  TRANSCODE_CACHE_DIR: z
    .string()
    .trim()
    .min(1)
    .default('./data/transcode-cache'),
  TRANSCODE_CACHE_MAX_BYTES: z.coerce
    .number()
    .int()
    .min(0)
    .default(536_870_912),
  COVER_CACHE_DIR: z.string().trim().min(1).default('./data/covers'),
  METRICS_ENABLED: BooleanEnvFlagSchema,
  AUDIO_ANALYSIS_ENABLED: BooleanDefaultTrueEnvFlagSchema,
  AUDIO_ANALYSIS_THROTTLE_MS: z.coerce
    .number()
    .int()
    .min(0)
    .max(60000)
    .default(50),
  ESSENTIA_BINARY_PATH: z.string().trim().optional().default(''),
  AI_PLAYLISTS_ENABLED: BooleanEnvFlagSchema,
  AI_LLM_BASE_URL: z
    .string()
    .trim()
    .min(1)
    .default('http://127.0.0.1:11434/v1'),
  AI_LLM_MODEL: z.string().trim().min(1).default(DEFAULT_AI_LLM_MODEL),
  AI_LLM_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .min(500)
    .max(120000)
    .default(DEFAULT_AI_LLM_TIMEOUT_MS),
  LRCLIB_ENABLED: BooleanDefaultTrueEnvFlagSchema,
  LRCLIB_BASE_URL: z.string().trim().min(1).default('https://lrclib.net'),
  LISTENBRAINZ_BASE_URL: z
    .string()
    .trim()
    .min(1)
    .default('https://api.listenbrainz.org'),
  MAX_CONCURRENT_RENDERS: z.coerce.number().int().min(1).max(32).default(2),
  MAX_RENDER_QUEUE_SIZE: z.coerce.number().int().min(1).max(256).default(16),
  RENDER_CACHE_DIR: z.string().trim().min(1).default('./data/render-cache'),
  RENDER_CACHE_MAX_BYTES: z.coerce.number().int().min(0).default(536_870_912),
  DLNA_ENABLED: BooleanEnvFlagSchema,
  DLNA_LAN_ONLY: BooleanDefaultTrueEnvFlagSchema,
  DLNA_FRIENDLY_NAME: z.string().trim().max(80).optional().default(''),
  DLNA_ADVERTISE_HOST: z.string().trim().max(255).optional().default(''),
  DLNA_SSDP_PORT: z.coerce.number().int().min(0).max(65535).default(1900),
});

export type EnvConfig = z.infer<typeof EnvConfigSchema>;

export function parseExtraMediaRoots(raw: string): string[] {
  if (!raw.trim()) {
    return [];
  }
  const seen = new Set<string>();
  const roots: string[] = [];
  for (const part of raw.split(/[,;]+/)) {
    const trimmed = part.trim();
    if (!trimmed || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    roots.push(trimmed);
  }
  return roots;
}

export function parseEnvConfig(
  rawEnv: Record<string, string | undefined>,
): EnvConfig {
  const parsed = EnvConfigSchema.safeParse(rawEnv);
  if (!parsed.success) {
    const issueSummary = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new ConfigError(`Invalid environment configuration: ${issueSummary}`);
  }
  return parsed.data;
}

export const HealthResponseSchema = z.object({
  status: z.enum(['ok', 'error']),
  appName: z.string().min(1),
});

export type HealthResponse = z.infer<typeof HealthResponseSchema>;
