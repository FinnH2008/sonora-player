import { z } from 'zod';
import { TrackSchema } from './domain.js';

export const OccasionIdSchema = z.enum([
  'weihnachten',
  'silvester',
  'geburtstag',
  'karneval',
  'valentinstag',
  'halloween',
]);
export type OccasionId = z.infer<typeof OccasionIdSchema>;

export interface Occasion {
  id: OccasionId;
  name: string;
  description: string;
  /** Wortanfänge in Titel und Genre. Mehrere Wörter gelten als feste Folge. */
  words: readonly string[];
  /** Zählt der Albumname mit? Ein Weihnachtsalbum passt ganz, „Ghost“ nicht. */
  matchesAlbum: boolean;
  /** Wortanfänge in Künstlernamen. */
  artists: readonly string[];
  /** Für Feste zum Tanzen kommt schnelle, fröhliche Musik dazu. */
  isParty: boolean;
}

export const OCCASIONS: readonly Occasion[] = [
  {
    id: 'weihnachten',
    name: 'Weihnachten',
    description: 'Alles, was nach Plätzchen und Kerzen klingt.',
    words: [
      'christmas',
      'xmas',
      'weihnacht',
      'heiligabend',
      'adventszeit',
      'nikolaus',
      'santa claus',
      'santa baby',
      'jingle bell',
      'silent night',
      'stille nacht',
      'holy night',
      'heilige nacht',
      'tannenbaum',
      'winter wonderland',
      'let it snow',
      'rudolph the red',
      'frosty the snowman',
      'little drummer boy',
      'sleigh ride',
      'mistletoe',
      'feliz navidad',
      'the first noel',
      'petit papa noel',
      'joy to the world',
      'deck the halls',
      'o du frohliche',
      'ihr kinderlein kommet',
      'leise rieselt',
      'schneeflockchen',
      'kling glockchen',
      'morgen kinder',
      'fairytale of new york',
      'nutcracker',
      'nussknacker',
    ],
    matchesAlbum: true,
    artists: [],
    isParty: false,
  },
  {
    id: 'silvester',
    name: 'Silvester',
    description: 'Tanzen bis Mitternacht und gut ins neue Jahr.',
    words: [
      'new year',
      'neujahr',
      'neues jahr',
      'silvester',
      'auld lang syne',
      'final countdown',
      'celebration',
      'firework',
      'feuerwerk',
      '1999',
    ],
    matchesAlbum: false,
    artists: [],
    isParty: true,
  },
  {
    id: 'geburtstag',
    name: 'Geburtstag',
    description: 'Ein Ständchen und danach gute Laune.',
    words: ['birthday', 'geburtstag', 'cumpleanos'],
    matchesAlbum: false,
    artists: [],
    isParty: true,
  },
  {
    id: 'karneval',
    name: 'Karneval',
    description: 'Schunkeln, Schlager und kölsche Töne.',
    words: [
      'karneval',
      'fasching',
      'fastnacht',
      'schlager',
      'apres ski',
      'mallorca',
      'ballermann',
      'alaaf',
      'helau',
      'viva colonia',
      'polonase',
      'humba',
    ],
    matchesAlbum: true,
    artists: [
      'hohner',
      'black fooss',
      'brings',
      'kasalla',
      'cat ballou',
      'querbeat',
      'paveier',
    ],
    isParty: false,
  },
  {
    id: 'valentinstag',
    name: 'Valentinstag',
    description: 'Liebeslieder für zwei.',
    words: [
      'valentine',
      'love song',
      'love you',
      'love me',
      'my love',
      'your love',
      'in love',
      'power of love',
      'liebe',
      'je t aime',
      'ti amo',
      'mon amour',
      'kiss me',
    ],
    matchesAlbum: false,
    artists: [],
    isParty: false,
  },
  {
    id: 'halloween',
    name: 'Halloween',
    description: 'Monster, Geister und schaurige Melodien.',
    words: [
      'halloween',
      'thriller',
      'monster',
      'zombie',
      'ghost',
      'geister',
      'vampir',
      'witch',
      'hexe',
      'nightmare',
      'haunted',
      'spooky',
      'werewolf',
      'werwolf',
      'dracula',
      'frankenstein',
      'graveyard',
    ],
    matchesAlbum: false,
    artists: [],
    isParty: false,
  },
];

export function getOccasion(id: OccasionId): Occasion | undefined {
  return OCCASIONS.find((occasion) => occasion.id === id);
}

/** Ostersonntag nach der gregorianischen Osterformel. */
function easterSunday(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d =
    (19 * a +
      b -
      Math.floor(b / 4) -
      Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) +
      15) %
    30;
  const e = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - d - (c % 4)) % 7;
  const f = d + e - 7 * Math.floor((a + 11 * d + 22 * e) / 451) + 114;
  return new Date(year, Math.floor(f / 31) - 1, (f % 31) + 1);
}

/** Welches Fest an diesem Tag ansteht, in der Zeitzone des Geräts. */
export function occasionOn(date: Date): OccasionId | null {
  const month = date.getMonth() + 1;
  const day = date.getDate();
  if (month === 12) return day <= 26 ? 'weihnachten' : 'silvester';
  if (month === 1 && day === 1) return 'silvester';
  if (month === 2 && day >= 13 && day <= 14) return 'valentinstag';
  if (month === 10 && day >= 25) return 'halloween';
  if (month === 11 && day === 11) return 'karneval';
  // Von Weiberfastnacht bis Karnevalsdienstag.
  const easter = easterSunday(date.getFullYear());
  const daysToEaster = Math.round(
    (Date.UTC(easter.getFullYear(), easter.getMonth(), easter.getDate()) -
      Date.UTC(date.getFullYear(), date.getMonth(), day)) /
      86_400_000,
  );
  return daysToEaster >= 47 && daysToEaster <= 52 ? 'karneval' : null;
}

function toWords(text: string): string[] {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

function containsPhrase(text: string, phrases: readonly string[]): boolean {
  const words = toWords(text);
  return phrases.some((phrase) => {
    const wanted = toWords(phrase);
    return words.some((_, start) =>
      wanted.every((part, index) => {
        const word = words[start + index];
        if (word === undefined) return false;
        return index === wanted.length - 1
          ? word.startsWith(part)
          : word === part;
      }),
    );
  });
}

/** Dieselbe Regel wie die Suche des Servers, für Geräte ohne Verbindung. */
export function fitsOccasion(
  occasion: Occasion,
  track: {
    title: string;
    albumTitle: string;
    artistName: string;
    genres: readonly string[];
  },
): boolean {
  return (
    [track.title, ...track.genres].some((text) =>
      containsPhrase(text, occasion.words),
    ) ||
    (occasion.matchesAlbum &&
      containsPhrase(track.albumTitle, occasion.words)) ||
    containsPhrase(track.artistName, occasion.artists)
  );
}

export const OccasionSummarySchema = z.object({
  id: OccasionIdSchema,
  name: z.string(),
  description: z.string(),
  trackCount: z.number().int().nonnegative(),
});
export type OccasionSummary = z.infer<typeof OccasionSummarySchema>;

export const OccasionsResponseSchema = z.object({
  occasions: z.array(OccasionSummarySchema),
});
export type OccasionsResponse = z.infer<typeof OccasionsResponseSchema>;

export const OccasionDetailResponseSchema = z.object({
  occasion: OccasionSummarySchema,
  tracks: z.array(TrackSchema),
});
export type OccasionDetailResponse = z.infer<
  typeof OccasionDetailResponseSchema
>;
