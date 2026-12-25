/**
 * Single source of truth for the default project name.
 * Override at runtime via the APP_NAME environment variable in EnvConfigSchema.
 */
export const DEFAULT_APP_NAME = 'Sonora' as const;

/** Local model for KI-Playlists: Google's Gemma 4 E2B (~4.6 GB, Apache-2.0), runs on CPU-only home servers. */
export const DEFAULT_AI_LLM_MODEL = 'gemma4:e2b' as const;
/**
 * Former default. Stacks created back then still pass it as `AI_LLM_MODEL`
 * without anyone having chosen it, so the environment value counts as "default".
 */
export const FORMER_DEFAULT_AI_LLM_MODEL = 'qwen2.5:1.5b' as const;
/** Per-request LLM timeout; without a GPU the first (cold) request needs headroom. */
export const DEFAULT_AI_LLM_TIMEOUT_MS = 120000 as const;

/**
 * Maximum number of tracks allowed when seeding or replacing a Jam/Party queue.
 */
export const MAX_JAM_QUEUE_ITEMS = 2000 as const;
