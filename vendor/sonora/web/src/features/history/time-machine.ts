import type { PlayHistoryItem } from '@sonora/core';

/**
 * Lage einer Karte in der Zeitmaschine. `distance` zählt von der vordersten
 * Karte in die Vergangenheit; negative Werte fliegen am Betrachter vorbei.
 */
export function timeMachinePose(distance: number): {
  x: number;
  y: number;
  z: number;
  rotateY: number;
  opacity: number;
} {
  if (distance < 0) {
    const gone = Math.min(1, -distance);
    return {
      x: gone * -135,
      y: gone * 14,
      z: gone * 190,
      rotateY: gone * 42,
      opacity: 1 - gone,
    };
  }
  const depth = Math.min(8, distance);
  return {
    x: depth * 15,
    y: 0 - depth * 10.5,
    z: 0 - depth * 95,
    rotateY: 0,
    opacity: Math.max(0, 1 - depth * 0.15),
  };
}

function startOfDay(date: Date): number {
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
  ).getTime();
}

/** „Heute“, „Gestern“, „Mittwoch“, „3. Dezember“, mit Jahr nur wenn nötig. */
export function describeDay(date: Date, now: Date): string {
  const days = Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000);
  if (days <= 0) return 'Heute';
  if (days === 1) return 'Gestern';
  if (days < 7) return date.toLocaleDateString('de-DE', { weekday: 'long' });
  return date.toLocaleDateString('de-DE', {
    day: 'numeric',
    month: 'long',
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  });
}

export function describeTime(date: Date): string {
  return date.toLocaleTimeString('de-DE', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** Fasst den Verlauf nach Kalendertagen zusammen, neueste zuerst. */
export function groupHistoryByDay(
  items: readonly PlayHistoryItem[],
  now: Date,
): { label: string; items: PlayHistoryItem[] }[] {
  const groups: { day: number; label: string; items: PlayHistoryItem[] }[] = [];
  for (const item of items) {
    const playedAt = new Date(item.entry.playedAt);
    const day = startOfDay(playedAt);
    const last = groups[groups.length - 1];
    if (last?.day === day) last.items.push(item);
    else groups.push({ day, label: describeDay(playedAt, now), items: [item] });
  }
  return groups;
}

/** Lief ein Titel mehrmals hintereinander, reicht in der Zeitmaschine eine Karte. */
export function skipRepeats(
  items: readonly PlayHistoryItem[],
): PlayHistoryItem[] {
  return items.filter(
    (item, index) => item.track.id !== items[index - 1]?.track.id,
  );
}
