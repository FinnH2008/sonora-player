import type { HourlyListenStat, StatsRange } from '@sonora/core';

export function formatListeningDurationHuman(totalMs: number): string {
  const totalSec = Math.max(0, Math.round(totalMs / 1000));
  if (totalSec < 60) {
    return `${String(totalSec)} Sek.`;
  }
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  if (hours > 0) {
    return `${String(hours)} Std. ${String(minutes)} Min.`;
  }
  return `${String(minutes)} Min. ${String(seconds)} Sek.`;
}

/**
 * Converts backend UTC hourly buckets (0..23) into local 24h buckets (0..23).
 * Uses `Date.getTimezoneOffset()` semantics where UTC+1 is `-60` and UTC-5 is `+300`.
 */
export function convertUtcHourlyDistributionToLocal(
  utcBuckets: readonly HourlyListenStat[],
  timezoneOffsetMinutes: number = new Date().getTimezoneOffset(),
): HourlyListenStat[] {
  const shiftHours = Number.isFinite(timezoneOffsetMinutes)
    ? Math.round(-timezoneOffsetMinutes / 60)
    : 0;
  const counts = Array.from({ length: 24 }, () => 0);

  for (const bucket of utcBuckets) {
    if (!Number.isInteger(bucket.hour) || bucket.hour < 0 || bucket.hour > 23) {
      continue;
    }
    const localHour = (((bucket.hour + shiftHours) % 24) + 24) % 24;
    const current = counts[localHour] ?? 0;
    counts[localHour] = current + Math.max(0, bucket.playCount);
  }

  return counts.map((playCount, hour) => ({ hour, playCount }));
}

const GERMAN_MONTHS_SHORT = [
  'Jan',
  'Feb',
  'Mär',
  'Apr',
  'Mai',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Okt',
  'Nov',
  'Dez',
] as const;

export function formatYearMonthShortDe(yearMonth: string): string {
  const parts = yearMonth.split('-');
  const year = parts[0];
  const monthIdx = Number(parts[1]) - 1;
  const monthLabel =
    Number.isInteger(monthIdx) && monthIdx >= 0 && monthIdx < 12
      ? GERMAN_MONTHS_SHORT[monthIdx]
      : undefined;
  if (!year || !monthLabel) return yearMonth;
  return `${monthLabel} ${year.slice(-2)}`;
}

export const STATS_RANGE_LABELS: Record<StatsRange, string> = {
  '7d': '7 Tage',
  '30d': '30 Tage',
  '90d': '90 Tage',
  '365d': '1 Jahr',
  all: 'Immer',
};

export function resolveAvailableReviewYears(
  availableYears: readonly number[] | undefined,
  fallbackYear: number,
): number[] {
  if (!availableYears || availableYears.length === 0) {
    return [fallbackYear];
  }
  const unique = Array.from(
    new Set(
      availableYears.filter(
        (yr) => Number.isInteger(yr) && yr >= 1970 && yr <= 2100,
      ),
    ),
  ).sort((a, b) => b - a);
  return unique.length > 0 ? unique : [fallbackYear];
}

/** „2026-12“ wird zu „Dezember“. */
export function formatMonthLongDe(yearMonth: string): string {
  const [year, month] = yearMonth.split('-').map(Number);
  if (!year || !month || month > 12) return yearMonth;
  return new Date(year, month - 1, 1).toLocaleDateString('de-DE', {
    month: 'long',
  });
}
