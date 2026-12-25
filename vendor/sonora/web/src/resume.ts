import type { PlayHistoryItem, Track } from '@sonora/core';

export interface ResumeEntry {
  track: Track;
  /** 0-100 from the stored play history, or null when nothing was played yet. */
  storedProgressPct: number | null;
}

export function computeStoredProgressPct(item: PlayHistoryItem): number | null {
  if (item.entry.completed) return 100;
  if (item.track.durationMs <= 0) return null;
  const pct = Math.round((item.entry.positionMs / item.track.durationMs) * 100);
  return Math.min(100, Math.max(0, pct));
}

/**
 * Builds the "Weiterspielen" shelf from real play history (most recent first,
 * one card per track). Falls back to plain catalog tracks without progress
 * when the user has no history yet.
 */
export function buildResumeEntries(
  history: readonly PlayHistoryItem[],
  fallbackTracks: readonly Track[],
  limit = 4,
): { entries: ResumeEntry[]; fromHistory: boolean } {
  const sorted = [...history].sort((a, b) =>
    b.entry.playedAt.localeCompare(a.entry.playedAt),
  );
  const seen = new Set<string>();
  const entries: ResumeEntry[] = [];
  for (const item of sorted) {
    if (seen.has(item.track.id)) continue;
    seen.add(item.track.id);
    entries.push({
      track: item.track,
      storedProgressPct: computeStoredProgressPct(item),
    });
    if (entries.length >= limit) break;
  }
  if (entries.length > 0) return { entries, fromHistory: true };
  return {
    entries: fallbackTracks
      .slice(0, limit)
      .map((track) => ({ track, storedProgressPct: null })),
    fromHistory: false,
  };
}
