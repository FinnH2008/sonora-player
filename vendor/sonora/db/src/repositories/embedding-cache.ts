import type { SqliteDatabase } from '../index.js';
import { parseEmbeddingJson } from './shared.js';

const LOAD_CHUNK_SIZE = 400;
/** About 40 MB at 24 dimensions; larger libraries parse the rest on demand. */
const MAX_CACHED_EMBEDDINGS = 100_000;

export interface EmbeddingRef {
  track_id: string;
  updated_at: string;
}

export interface EmbeddingCache {
  /** Embeddings for all given rows, keyed by track id. Reads only what changed since the last call. */
  load(rows: readonly EmbeddingRef[]): Map<string, number[]>;
  forget(trackId: string): void;
}

/**
 * Keeps parsed audio embeddings in memory. Comparing one track with the whole
 * library otherwise parses tens of thousands of JSON arrays per request.
 */
export function createEmbeddingCache(
  db: SqliteDatabase,
  maxEntries = MAX_CACHED_EMBEDDINGS,
): EmbeddingCache {
  const cache = new Map<string, { updatedAt: string; embedding: number[] }>();

  return {
    load(rows) {
      const result = new Map<string, number[]>();
      const missing = new Map<string, string>();
      for (const row of rows) {
        const cached = cache.get(row.track_id);
        if (cached?.updatedAt === row.updated_at) {
          result.set(row.track_id, cached.embedding);
        } else {
          missing.set(row.track_id, row.updated_at);
        }
      }

      const missingIds = [...missing.keys()];
      for (let i = 0; i < missingIds.length; i += LOAD_CHUNK_SIZE) {
        const chunk = missingIds.slice(i, i + LOAD_CHUNK_SIZE);
        const loaded = db
          .prepare<string[], { track_id: string; embedding_json: string }>(
            `SELECT track_id, embedding_json
             FROM track_audio_features
             WHERE track_id IN (${chunk.map(() => '?').join(', ')})`,
          )
          .all(...chunk);
        for (const row of loaded) {
          const embedding = parseEmbeddingJson(row.embedding_json);
          result.set(row.track_id, embedding);
          const updatedAt = missing.get(row.track_id);
          if (
            updatedAt !== undefined &&
            (cache.size < maxEntries || cache.has(row.track_id))
          ) {
            cache.set(row.track_id, { updatedAt, embedding });
          }
        }
      }
      return result;
    },

    forget(trackId) {
      cache.delete(trackId);
    },
  };
}
