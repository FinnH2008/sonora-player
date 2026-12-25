export type MeasureText = (text: string, size: number) => number;

export interface FittedText {
  lines: string[];
  size: number;
}

function breakLines(
  words: readonly string[],
  width: number,
  size: number,
  measure: MeasureText,
): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (line && measure(candidate, size) > width) {
      lines.push(line);
      line = word;
    } else {
      line = candidate;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/**
 * Größte Schrift, bei der der Text in die Fläche passt. Passt er auch klein
 * nicht, endet er mit Auslassungspunkten.
 */
export function fitText(
  text: string,
  box: { width: number; maxLines: number; from: number; to: number },
  measure: MeasureText,
): FittedText {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return { lines: [], size: box.to };
  for (let size = box.from; size > box.to; size -= 4) {
    const lines = breakLines(words, box.width, size, measure);
    if (
      lines.length <= box.maxLines &&
      lines.every((line) => measure(line, size) <= box.width)
    ) {
      return { lines, size };
    }
  }
  const lines = breakLines(words, box.width, box.to, measure);
  const kept = lines.slice(0, box.maxLines).map((line, index) => {
    const isCut = index === box.maxLines - 1 && lines.length > box.maxLines;
    let result = isCut ? `${line}…` : line;
    while (result.length > 2 && measure(result, box.to) > box.width) {
      result = `${result.replace(/…$/, '').slice(0, -1).trimEnd()}…`;
    }
    return result;
  });
  return { lines: kept, size: box.to };
}

/** Dateiname ohne Zeichen, die auf manchen Systemen verboten sind. */
export function shareFileName(title: string, extension: string): string {
  const safe = title
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
  return `${safe || 'Sonora'}.${extension}`;
}
