/** Herzform als Raster, Zeile für Zeile. */
const HEART = [
  '.XX...XX.',
  'XXXX.XXXX',
  'XXXXXXXXX',
  'XXXXXXXXX',
  '.XXXXXXX.',
  '..XXXXX..',
  '...XXX...',
  '....X....',
] as const;

export const HEART_COLUMNS = 9;
export const HEART_ROWS = HEART.length;

export interface HeartCell {
  row: number;
  column: number;
  /** Abstand zur Mitte, 0 bis 1. Der Schlag läuft von innen nach außen. */
  reach: number;
}

/** Alle Felder des Herzens, von der Mitte nach außen sortiert. */
export const HEART_CELLS: readonly HeartCell[] = HEART.flatMap((line, row) =>
  [...line].flatMap((mark, column) =>
    mark === 'X'
      ? [{ row, column, reach: Math.hypot(column - 4, row - 3) / 5 }]
      : [],
  ),
).sort((a, b) => a.reach - b.reach);

/**
 * Verteilt Cover auf das Herz. Gibt es weniger Cover als Felder, wiederholen
 * sie sich reihum. Jeder Eintrag trägt einen stabilen Schlüssel.
 */
export function fillHeart<T extends { id: string }>(
  items: readonly T[],
): { key: string; item: T; cell: HeartCell }[] {
  if (items.length === 0) return [];
  return HEART_CELLS.flatMap((cell, index) => {
    const item = items[index % items.length];
    const round = Math.floor(index / items.length);
    return item ? [{ key: `${item.id}-${String(round)}`, item, cell }] : [];
  });
}
