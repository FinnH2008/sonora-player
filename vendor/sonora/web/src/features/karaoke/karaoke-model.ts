export interface SungWord {
  text: string;
  startMs: number;
  endMs: number;
}

export interface Phrase {
  startMs: number;
  endMs: number;
  words: SungWord[];
}

export interface KaraokeMoment {
  /** Zeile im Licht, -1 ohne Text. */
  index: number;
  /** Ganze Sekunden bis zum Einsatz, 0 solange gesungen wird. */
  countIn: number;
  /** Alles gesungen: Zeit für Applaus. */
  isOver: boolean;
}

/** Gesungen wird selten schneller als so viele Millisekunden je Buchstabe. */
const MS_PER_LETTER = 105;
const MIN_PHRASE_MS = 900;
/** Kürzere Lücken sind Atempausen und brauchen keinen Countdown. */
const COUNT_IN_FROM_MS = 2500;
const LINGER_MS = 350;

/**
 * Songtexte kennen nur den Beginn einer Zeile. Das Ende wird aus der Lücke
 * zur nächsten und der Textlänge geschätzt, lange Wörter bekommen mehr Zeit.
 */
export function buildPhrases(
  lines: readonly { timeMs: number; text: string }[],
  durationMs: number,
  offsetMs = 0,
): Phrase[] {
  return lines.flatMap((line, index): Phrase[] => {
    const words = line.text.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) return [];
    const startMs = Math.max(0, line.timeMs - offsetMs);
    const nextMs = lines[index + 1]?.timeMs;
    const limitMs =
      nextMs === undefined
        ? Math.max(startMs + MIN_PHRASE_MS, durationMs)
        : Math.max(startMs + 200, nextMs - offsetMs);
    const letters = words.join('').length;
    const sungMs = Math.max(MIN_PHRASE_MS, letters * MS_PER_LETTER);
    const endMs = Math.min(
      startMs + sungMs,
      limitMs - (limitMs - startMs) * 0.05,
    );
    const total = words.reduce((sum, word) => sum + word.length + 1.5, 0);
    let at = startMs;
    return [
      {
        startMs,
        endMs,
        words: words.map((text) => {
          const wordStart = at;
          at += ((text.length + 1.5) / total) * (endMs - startMs);
          return { text, startMs: wordStart, endMs: at };
        }),
      },
    ];
  });
}

/** Welche Zeile dran ist. Nach dem letzten Wort rückt schon die nächste vor. */
export function karaokeMoment(
  phrases: readonly Phrase[],
  positionMs: number,
): KaraokeMoment {
  let index = -1;
  for (const phrase of phrases) {
    if (phrase.startMs > positionMs) break;
    index += 1;
  }
  const current = phrases[index];
  const next = phrases[index + 1];
  if (current && positionMs <= current.endMs + LINGER_MS) {
    return { index, countIn: 0, isOver: false };
  }
  if (!next) {
    return { index, countIn: 0, isOver: phrases.length > 0 };
  }
  const waitMs = next.startMs - positionMs;
  const gapMs = next.startMs - (current?.endMs ?? 0);
  return {
    index: index + 1,
    countIn: gapMs >= COUNT_IN_FROM_MS ? Math.ceil(waitMs / 1000) : 0,
    isOver: false,
  };
}

/** Wie weit ein Wort gesungen ist, von 0 bis 1. */
export function wordProgress(word: SungWord, positionMs: number): number {
  const length = Math.max(1, word.endMs - word.startMs);
  return Math.min(1, Math.max(0, (positionMs - word.startMs) / length));
}

/**
 * Ort des Lichtpunkts zwischen den Wörtern: `from` und `to` sind Wortnummern,
 * `lift` ist die Sprunghöhe von 0 bis 1.
 */
export function ballHop(
  words: readonly SungWord[],
  positionMs: number,
): { from: number; to: number; along: number; lift: number } {
  const last = Math.max(0, words.length - 1);
  let at = 0;
  words.forEach((word, index) => {
    if (word.startMs <= positionMs) at = index;
  });
  const word = words[at];
  if (!word || at === last || positionMs < word.startMs) {
    return { from: at, to: at, along: 0, lift: 0 };
  }
  const along = wordProgress(word, positionMs);
  return { from: at, to: at + 1, along, lift: 4 * along * (1 - along) };
}
