import type { GalaxyResponse } from '@sonora/core';
import type { SqliteDatabase } from '../index.js';
import { createEmbeddingCache } from './embedding-cache.js';
import {
  type GalaxyLayoutInput,
  type GalaxyPoint,
  layoutGalaxy,
} from './galaxy-layout.js';
import { buildAllowedLibrariesFragment } from './shared.js';

/** Beyond this a phone can no longer hold the map; the newest tracks win. */
export const MAX_GALAXY_STARS = 40_000;
const MAX_REGIONS = 8;
const MIN_REGION_TRACKS = 4;
const MAX_CACHED_MAPS = 6;
const BUILD_CHUNK = 2000;

/** Lets requests and the running audio through between two steps. */
function breathe(): Promise<void> {
  return new Promise((resolve) => {
    setImmediate(resolve);
  });
}

interface StarRow {
  track_id: string;
  updated_at: string;
  title: string;
  artist_name: string | null;
  has_cover: number;
  energy: number | null;
  valence: number | null;
}

interface RegionRow {
  name: string;
  track_id: string;
}

export function createGalaxyRepository(db: SqliteDatabase) {
  // Finished maps are cached instead, so the raw vectors need no memory.
  const embeddings = createEmbeddingCache(db, 0);
  const maps = new Map<string, { signature: string; map: GalaxyResponse }>();

  function buildRegions(
    pointById: ReadonlyMap<string, GalaxyPoint>,
  ): GalaxyResponse['regions'] {
    const rows = db
      .prepare<[], RegionRow>(
        `SELECT g.name, tg.track_id
         FROM track_genres tg
         JOIN genres g ON g.id = tg.genre_id`,
      )
      .all();
    const sums = new Map<string, { x: number; y: number; count: number }>();
    for (const row of rows) {
      const point = pointById.get(row.track_id);
      if (!point) continue;
      const sum = sums.get(row.name) ?? { x: 0, y: 0, count: 0 };
      sum.x += point.x;
      sum.y += point.y;
      sum.count += 1;
      sums.set(row.name, sum);
    }
    return [...sums]
      .filter(([, sum]) => sum.count >= MIN_REGION_TRACKS)
      .sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]))
      .slice(0, MAX_REGIONS)
      .map(([name, sum]) => ({
        name,
        x: Math.round((sum.x / sum.count) * 1000) / 1000,
        y: Math.round((sum.y / sum.count) * 1000) / 1000,
        trackCount: sum.count,
      }));
  }

  return {
    /** Star map of all analyzed tracks the user may see. */
    async getMap(
      libraryId?: string,
      allowedLibraryIds?: readonly string[] | null,
    ): Promise<GalaxyResponse> {
      const allowed = buildAllowedLibrariesFragment(
        't.library_id',
        allowedLibraryIds,
      );
      const scope = `FROM tracks t
         JOIN libraries l ON l.id = t.library_id
         LEFT JOIN track_audio_features taf
           ON taf.track_id = t.id AND taf.status = 'completed'
         WHERE t.deleted_at IS NULL
           AND l.is_enabled = 1${libraryId ? ' AND t.library_id = ?' : ''}${allowed.sql}`;
      const params = [...(libraryId ? [libraryId] : []), ...allowed.params];

      const state = db
        .prepare<
          string[],
          {
            total: number;
            analyzed: number;
            features_at: string | null;
            tracks_at: string | null;
          }
        >(
          `SELECT COUNT(*) AS total, COUNT(taf.track_id) AS analyzed,
                  MAX(taf.updated_at) AS features_at,
                  MAX(t.updated_at) AS tracks_at ${scope}`,
        )
        .get(...params);
      const cacheKey = JSON.stringify([libraryId ?? null, allowed.params]);
      const signature = JSON.stringify(state);
      const cached = maps.get(cacheKey);
      if (cached?.signature === signature) return cached.map;

      const rows = db
        .prepare<unknown[], StarRow>(
          `SELECT taf.track_id, taf.updated_at, t.title,
                  (SELECT name FROM artists WHERE id = t.primary_artist_id)
                    AS artist_name,
                  t.cover_art_path IS NOT NULL AS has_cover,
                  taf.energy, taf.valence
           ${scope} AND taf.track_id IS NOT NULL
           ORDER BY t.created_at DESC, t.id
           LIMIT ?`,
        )
        .all(...params, MAX_GALAXY_STARS);
      const inputs: GalaxyLayoutInput[] = [];
      for (let start = 0; start < rows.length; start += BUILD_CHUNK) {
        await breathe();
        const chunk = rows.slice(start, start + BUILD_CHUNK);
        const embeddingById = embeddings.load(chunk);
        for (const row of chunk) {
          inputs.push({
            id: row.track_id,
            energy: row.energy ?? 0.5,
            embedding: embeddingById.get(row.track_id) ?? [],
          });
        }
      }
      await breathe();
      const points = layoutGalaxy(inputs);
      await breathe();
      const pointById = new Map<string, GalaxyPoint>();
      const stars = rows.map((row, index) => {
        const point = points[index] ?? { x: 0, y: 0 };
        pointById.set(row.track_id, point);
        return {
          id: row.track_id,
          title: row.title,
          artist: row.artist_name,
          hasCover: row.has_cover === 1,
          x: point.x,
          y: point.y,
          energy: Math.round((row.energy ?? 0.5) * 100) / 100,
          valence: Math.round((row.valence ?? 0.5) * 100) / 100,
        };
      });
      const map: GalaxyResponse = {
        stars,
        regions: buildRegions(pointById),
        totalTracks: state?.total ?? 0,
        analyzedTracks: state?.analyzed ?? 0,
      };
      maps.delete(cacheKey);
      maps.set(cacheKey, { signature, map });
      const oldest = maps.keys().next();
      if (maps.size > MAX_CACHED_MAPS && !oldest.done)
        maps.delete(oldest.value);
      return map;
    },
  };
}
