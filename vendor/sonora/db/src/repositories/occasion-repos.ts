import {
  getOccasion,
  type Occasion,
  type OccasionDetailResponse,
  type OccasionId,
  OCCASIONS,
  type OccasionSummary,
  type Track,
} from '@sonora/core';
import type { SqliteDatabase } from '../index.js';
import { buildAllowedLibrariesFragment } from './shared.js';

const MAX_TRACKS = 100;
/** So voll wird eine Partyliste mit Tanzmusik aufgefüllt. */
const PARTY_TRACKS = 60;
const MAX_CANDIDATES = 2000;
const PARTY_GENRES = [
  'dance',
  'disco',
  'party',
  'house',
  'eurodance',
  'electro',
  'funk',
  'edm',
];

export interface OccasionScope {
  libraryId?: string | undefined;
  allowedLibraryIds?: readonly string[] | null | undefined;
  /** Tag als `2026-12-24`; jeden Tag kommt eine neue Reihenfolge. */
  day: string;
}

interface CandidateRow {
  id: string;
  artist_id: string | null;
}

function toFtsGroup(columns: string, phrases: readonly string[]): string {
  return `{${columns}} : (${phrases.map((phrase) => `"${phrase}"*`).join(' OR ')})`;
}

function toFtsQuery(occasion: Occasion): string {
  const groups = [
    toFtsGroup(
      occasion.matchesAlbum
        ? 'title genre_names album_title'
        : 'title genre_names',
      occasion.words,
    ),
  ];
  if (occasion.artists.length > 0) {
    groups.push(toFtsGroup('artist_names', occasion.artists));
  }
  return groups.join(' OR ');
}

/** FNV-1a: gleicher Tag, gleiche Reihenfolge. */
function hashText(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
  }
  return hash >>> 0;
}

function shuffleForDay<T extends CandidateRow>(
  rows: readonly T[],
  day: string,
): T[] {
  return rows
    .map((row) => ({ row, rank: hashText(`${day}:${row.id}`) }))
    .sort((a, b) => a.rank - b.rank)
    .map(({ row }) => row);
}

/** Erst von jedem Künstler ein Titel, dann der zweite und so weiter. */
function pickVaried(rows: readonly CandidateRow[], limit: number) {
  const turns = new Map<string, number>();
  return rows
    .map((row) => {
      const artist = row.artist_id ?? '';
      const turn = turns.get(artist) ?? 0;
      turns.set(artist, turn + 1);
      return { row, turn };
    })
    .sort((a, b) => a.turn - b.turn)
    .slice(0, limit)
    .map(({ row }) => row);
}

export function createOccasionRepository(
  db: SqliteDatabase,
  catalog: {
    getActiveEnabledTracksByIds(ids: readonly string[]): Map<string, Track>;
  },
) {
  function scopeSql(scope: OccasionScope): { sql: string; params: string[] } {
    const allowed = buildAllowedLibrariesFragment(
      't.library_id',
      scope.allowedLibraryIds,
    );
    return {
      sql: `t.deleted_at IS NULL AND l.is_enabled = 1${
        scope.libraryId ? ' AND t.library_id = ?' : ''
      }${allowed.sql}`,
      params: [
        ...(scope.libraryId ? [scope.libraryId] : []),
        ...allowed.params,
      ],
    };
  }

  function findMatches(
    occasion: Occasion,
    scope: OccasionScope,
  ): CandidateRow[] {
    const { sql, params } = scopeSql(scope);
    return db
      .prepare<string[], CandidateRow>(
        `SELECT t.id, t.primary_artist_id AS artist_id
         FROM tracks_fts fts
         JOIN tracks t ON t.id = fts.track_id
         JOIN libraries l ON l.id = t.library_id
         WHERE tracks_fts MATCH ? AND ${sql}
         LIMIT ${String(MAX_CANDIDATES)}`,
      )
      .all(toFtsQuery(occasion), ...params);
  }

  /** Tanzbare Musik aus der Klanganalyse und den passenden Genres. */
  function findPartyMusic(scope: OccasionScope): CandidateRow[] {
    const { sql, params } = scopeSql(scope);
    const christmas = getOccasion('weihnachten');
    return db
      .prepare<string[], CandidateRow>(
        `SELECT t.id, t.primary_artist_id AS artist_id
         FROM tracks t
         JOIN libraries l ON l.id = t.library_id
         LEFT JOIN track_audio_features taf
           ON taf.track_id = t.id AND taf.status = 'completed'
         WHERE ${sql}
           AND (
             (taf.energy >= 0.6 AND taf.danceability >= 0.58)
             OR t.id IN (SELECT track_id FROM tracks_fts WHERE tracks_fts MATCH ?)
           )
           AND t.id NOT IN (SELECT track_id FROM tracks_fts WHERE tracks_fts MATCH ?)
         ORDER BY COALESCE(taf.energy + taf.danceability, 1) DESC, t.id
         LIMIT 400`,
      )
      .all(
        ...params,
        toFtsGroup('genre_names', PARTY_GENRES),
        christmas ? toFtsQuery(christmas) : '"weihnacht"*',
      );
  }

  function pickTracks(
    occasion: Occasion,
    scope: OccasionScope,
    partyMusic: () => CandidateRow[],
  ): CandidateRow[] {
    const matches = pickVaried(
      shuffleForDay(findMatches(occasion, scope), scope.day),
      MAX_TRACKS,
    );
    if (!occasion.isParty || matches.length >= PARTY_TRACKS) return matches;
    const known = new Set(matches.map((row) => row.id));
    const extra = pickVaried(
      shuffleForDay(
        partyMusic().filter((row) => !known.has(row.id)),
        scope.day,
      ),
      PARTY_TRACKS - matches.length,
    );
    return shuffleForDay([...matches, ...extra], scope.day);
  }

  function summarize(occasion: Occasion, trackCount: number): OccasionSummary {
    const { id, name, description } = occasion;
    return { id, name, description, trackCount };
  }

  return {
    list(scope: OccasionScope): OccasionSummary[] {
      let party: CandidateRow[] | null = null;
      const partyMusic = () => (party ??= findPartyMusic(scope));
      return OCCASIONS.map((occasion) =>
        summarize(occasion, pickTracks(occasion, scope, partyMusic).length),
      );
    },

    get(id: OccasionId, scope: OccasionScope): OccasionDetailResponse | null {
      const occasion = getOccasion(id);
      if (!occasion) return null;
      const ids = pickTracks(occasion, scope, () => findPartyMusic(scope)).map(
        (row) => row.id,
      );
      const byId = catalog.getActiveEnabledTracksByIds(ids);
      const tracks = ids.flatMap((trackId) => byId.get(trackId) ?? []);
      return { occasion: summarize(occasion, tracks.length), tracks };
    },
  };
}
