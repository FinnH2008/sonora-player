import {
  type AiPlaylistTranslation,
  AiPlaylistTranslationSchema,
  type AiRankedLibraryQuery,
  MusicalKeySchema,
  MusicalScaleSchema,
  type SmartPlaylistCondition,
  type SmartPlaylistSortBy,
} from '@sonora/core';
import { z } from 'zod';

/**
 * Was die KI beantworten soll. Bewusst flach und kurz: Kleine Modelle verlieren
 * sich in verschachtelten Antworten, und jedes Wort kostet ohne Grafikkarte Zeit.
 * Gefragt wird nur, wovon der Wunsch auch spricht.
 */
const LevelSchema = z.enum(['any', 'low', 'medium', 'high']);
type Level = z.infer<typeof LevelSchema>;
const LEVEL_TARGETS: Readonly<Record<Level, number | null>> = {
  any: null,
  low: 0.15,
  medium: 0.5,
  high: 0.85,
};
const YearSchema = z.number().int().min(1800).max(2100).nullable();
const WordsSchema = z.array(z.string().trim().min(1).max(60)).max(5);

const WishSchema = z.object({
  name: z.string().trim().min(1).max(80),
  explanation: z.string().trim().min(1).max(300),
  genres: z.array(z.string().trim().min(1).max(80)).max(8),
  energy: LevelSchema,
  mood: LevelSchema,
  danceable: LevelSchema,
  acoustic: LevelSchema,
  withoutGenres: z.array(z.string().trim().min(1).max(80)).max(8).optional(),
  titleWords: WordsSchema.optional(),
  yearFrom: YearSchema.optional(),
  yearTo: YearSchema.optional(),
  minRating: z.number().int().min(1).max(5).nullable().optional(),
  bpm: z.number().int().min(20).max(300).nullable().optional(),
  musicalKey: z.union([MusicalKeySchema, z.literal('any')]).optional(),
  musicalScale: z.union([MusicalScaleSchema, z.literal('any')]).optional(),
});
export type AiWish = z.infer<typeof WishSchema>;
type WishField = keyof AiWish;

const FIELDS: ReadonlyArray<{
  key: WishField;
  help: string;
  /** Nur gefragt, wenn der Wunsch davon spricht. */
  hint?: RegExp;
}> = [
  { key: 'name', help: 'short playlist title in German' },
  { key: 'explanation', help: 'one short sentence in German' },
  {
    key: 'genres',
    help: 'every genre from the list that fits, spelled exactly like there. For a mood or an occasion pick the genres that usually sound like it. For "like <artist>" pick the genres of that artist',
  },
  { key: 'energy', help: 'calm (low) to powerful (high)' },
  { key: 'mood', help: 'sad (low) to happy (high)' },
  { key: 'danceable', help: 'not at all (low) to very (high)' },
  { key: 'acoustic', help: 'electronic (low) to acoustic instruments (high)' },
  {
    key: 'withoutGenres',
    help: 'genres from the list that the wish rules out, else []',
    hint: /\b(?:kein|ohne|nicht|außer|no\b|not\b|without|except)/i,
  },
  {
    key: 'titleWords',
    help: 'words that should appear in song titles, else []',
    hint: /\b(?:über|um das thema|thema|wort|titel|heißen|heißt|namens|about|called|titled)\b|["„“«»]/i,
  },
  {
    key: 'yearFrom',
    help: 'first year of the wanted time or null ("90er": 1990)',
    hint: /\d|ziger|ssiger|ßiger|jahr|decade|\byears?\b|\bneu|\baktuell|\balt(?:e[nrs]?)?\b|\bold|\bnew\b|\brecent|\bretro|klassiker/i,
  },
  {
    key: 'yearTo',
    help: 'last year of the wanted time or null ("90er": 1999)',
    hint: /\d|ziger|ssiger|ßiger|jahr|decade|\byears?\b|\bneu|\baktuell|\balt(?:e[nrs]?)?\b|\bold|\bnew\b|\brecent|\bretro|klassiker/i,
  },
  {
    key: 'minRating',
    help: '1 to 5 if the wish asks for rated songs, else null',
    hint: /\bstern|\bstars?\b|bewert|rating/i,
  },
  {
    key: 'bpm',
    help: 'beats per minute or null',
    hint: /\bbpm\b|\bbeats?\b|schläge/i,
  },
  {
    key: 'musicalKey',
    help: 'key like "A" or "any"',
    hint: /\bdur\b|\bmoll\b|\bmajor\b|\bminor\b|tonart/i,
  },
  {
    key: 'musicalScale',
    help: '"major" (Dur), "minor" (Moll) or "any"',
    hint: /\bdur\b|\bmoll\b|\bmajor\b|\bminor\b|tonart/i,
  },
];

/** „Lieblingslieder“ meint Favoriten, „mein Lieblingskünstler“ nicht. */
const FAVORITES_HINT =
  /lieblings(?!künstler|band|sänger|genre|album)|\bliebsten|favorit|favou?rite (?:songs?|tracks?|music)/i;

export interface WishForm {
  /** Zeilen für die Anweisung an das Modell. */
  help: string;
  /** Schema der Antwort; Genres sind auf die der Mediathek beschränkt. */
  schema: z.ZodType;
}

export function buildWishForm(
  wish: string,
  genres: readonly string[],
): WishForm {
  const fields = FIELDS.filter((field) => !field.hint || field.hint.test(wish));
  const genreList =
    genres.length > 0
      ? z.array(z.enum(genres)).max(8)
      : z.array(z.string()).max(0);
  const shape: Record<string, z.ZodType> = {};
  for (const { key } of fields) {
    const schema = WishSchema.shape[key];
    shape[key] =
      key === 'genres' || key === 'withoutGenres'
        ? genreList
        : schema instanceof z.ZodOptional
          ? (schema.unwrap() as z.ZodType)
          : schema;
  }
  return {
    help: fields.map(({ key, help }) => `- ${key}: ${help}`).join('\n'),
    schema: z.object(shape),
  };
}

export function parseWish(
  answer: unknown,
): { ok: true; wish: AiWish } | { ok: false; issues: string } {
  const parsed = WishSchema.safeParse(answer);
  if (parsed.success) return { ok: true, wish: parsed.data };
  return {
    ok: false,
    issues: parsed.error.issues
      .slice(0, 8)
      .map((issue) => `${issue.path.join('.') || 'root'}: ${issue.message}`)
      .join('; '),
  };
}

function normalizeForMatch(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(
        (previous[j] ?? 0) + 1,
        (current[j - 1] ?? 0) + 1,
        (previous[j - 1] ?? 0) + cost,
      );
    }
    previous = current;
  }
  return previous[b.length] ?? Math.max(a.length, b.length);
}

/** „Electronik“ → „Electronic“; was es in der Mediathek nicht gibt, entfällt. */
function alignGenres(
  wanted: readonly string[],
  catalogGenres: readonly string[],
): string[] {
  const found = new Set<string>();
  for (const genre of wanted) {
    const name = normalizeForMatch(genre);
    let best: { name: string; distance: number } | null = null;
    for (const candidate of catalogGenres) {
      const other = normalizeForMatch(candidate);
      const distance = editDistance(name, other);
      const allowed = Math.floor(other.length / 4);
      if (distance <= allowed && (!best || distance < best.distance)) {
        best = { name: candidate, distance };
      }
    }
    if (best) found.add(best.name);
  }
  return [...found];
}

/**
 * Künstler, die im Wunsch beim Namen stehen. Kurze Namen wie „Sia“ zählen nur
 * in gleicher Schreibweise, sonst träfe „Ann“ jedes Wort „ann“.
 */
export function pickNamedArtists(
  wish: string,
  artists: readonly string[],
  genres: readonly string[],
): string[] {
  const text = ` ${normalizeForMatch(wish)} `;
  const genreNames = new Set(genres.map(normalizeForMatch));
  const found = artists.filter((artist) => {
    const name = normalizeForMatch(artist);
    if (name.length < 2 || genreNames.has(name)) return false;
    if (!text.includes(` ${name} `)) return false;
    return name.length >= 5 || wish.includes(artist);
  });
  // „Die Ärzte“ schließt einen Künstler „Ärzte“ mit ein.
  return found
    .filter((artist) => {
      const name = ` ${normalizeForMatch(artist)} `;
      return !found.some((other) => {
        const longer = ` ${normalizeForMatch(other)} `;
        return longer.length > name.length && longer.includes(name);
      });
    })
    .slice(0, 10);
}

function pickOrder(wish: string, energy: Level): SmartPlaylistSortBy {
  if (/meist\s?ge(?:hör|spiel)|am meisten|oft geh|most played/i.test(wish)) {
    return 'play_count_desc';
  }
  if (energy === 'high') return 'energy_desc';
  return 'recently_added';
}

/** Übersetzt die Antwort in Regeln oder eine gewichtete Suche. */
export function toTranslation(
  wish: AiWish,
  context: {
    text: string;
    genres: readonly string[];
    artistNames: string[];
    limit: number;
  },
): AiPlaylistTranslation {
  const { text, limit, artistNames } = context;
  const withoutGenres = alignGenres(wish.withoutGenres ?? [], context.genres);
  const genres = alignGenres(wish.genres, context.genres).filter(
    (genre) => !withoutGenres.includes(genre),
  );
  // Was der Wunsch nicht hergibt, gilt nicht, auch wenn die KI es einträgt.
  const asks = (key: WishField) =>
    FIELDS.find((field) => field.key === key)?.hint?.test(text) ?? false;
  let yearFrom = asks('yearFrom') ? (wish.yearFrom ?? null) : null;
  let yearTo = asks('yearTo') ? (wish.yearTo ?? null) : null;
  if (yearFrom !== null && yearTo !== null && yearFrom > yearTo) {
    [yearFrom, yearTo] = [yearTo, yearFrom];
  }
  const minRating = asks('minRating') ? (wish.minRating ?? null) : null;
  const onlyFavorites = FAVORITES_HINT.test(text);
  const titleWords = asks('titleWords') ? (wish.titleWords ?? []) : [];
  const bpm = asks('bpm') ? (wish.bpm ?? null) : null;
  const key = asks('musicalKey') ? (wish.musicalKey ?? 'any') : 'any';
  const scale = asks('musicalScale') ? (wish.musicalScale ?? 'any') : 'any';
  const sortBy = pickOrder(text, wish.energy);

  // Reine Fakten werden Regeln; so kann sich die Playlist später selbst füllen.
  const conditions: SmartPlaylistCondition[] = [
    ...genres.map((value) => ({
      field: 'genre' as const,
      operator: 'is' as const,
      value,
    })),
    ...withoutGenres.map((value) => ({
      field: 'genre' as const,
      operator: 'is_not' as const,
      value,
    })),
  ];
  if (yearFrom !== null) {
    conditions.push({ field: 'year', operator: 'gte', value: yearFrom });
  }
  if (yearTo !== null) {
    conditions.push({ field: 'year', operator: 'lte', value: yearTo });
  }
  if (minRating !== null) {
    conditions.push({ field: 'rating', operator: 'gte', value: minRating });
  }
  if (onlyFavorites) {
    conditions.push({ field: 'isFavorite', operator: 'eq', value: true });
  }
  const isOnlyFacts =
    conditions.length > 0 &&
    genres.length <= 1 &&
    artistNames.length === 0 &&
    titleWords.length === 0 &&
    bpm === null &&
    key === 'any' &&
    scale === 'any' &&
    [wish.energy, wish.mood, wish.danceable, wish.acoustic].every(
      (level) => level === 'any',
    );

  const query: AiRankedLibraryQuery = {
    genres,
    withoutGenres,
    artistNames,
    searchTerms: titleWords,
    yearFrom,
    yearTo,
    minRating,
    onlyFavorites,
    targetBpm: bpm,
    targetEnergy: LEVEL_TARGETS[wish.energy],
    targetValence: LEVEL_TARGETS[wish.mood],
    targetDanceability: LEVEL_TARGETS[wish.danceable],
    targetAcousticness: LEVEL_TARGETS[wish.acoustic],
    musicalKey: key === 'any' ? null : key,
    musicalScale: scale === 'any' ? null : scale,
    sortBy,
    limit,
  };
  return AiPlaylistTranslationSchema.parse({
    name: wish.name,
    explanation: wish.explanation,
    strategy: isOnlyFacts
      ? {
          kind: 'smart_rules',
          rules: { version: 1, match: 'all', conditions, sortBy, limit },
        }
      : { kind: 'ranked_query', query },
  });
}
