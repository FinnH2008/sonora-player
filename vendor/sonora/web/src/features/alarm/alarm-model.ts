import type { Alarm, AlarmOutcome, SaveAlarmRequest } from '@sonora/core';
import { mixHex } from '../../studio/filter-worlds.js';

export const DAY_MINUTES = 1440;

export interface Sky {
  top: string;
  middle: string;
  horizon: string;
}

/** Himmel über den Tag, die Zeiten in Stunden. */
const SKY_STOPS: readonly (readonly [number, string, string, string])[] = [
  [0, '#040616', '#0a0f2e', '#1a2150'],
  [4.5, '#070a22', '#1a1c4a', '#4a3568'],
  [6, '#1a2458', '#7a4a86', '#ff9a6b'],
  [7.5, '#2a5cae', '#7f9fd6', '#ffd49a'],
  [12, '#1c5fc4', '#4f97e6', '#bfe2fb'],
  [17, '#2f62b4', '#8fa3d6', '#ffd394'],
  [19.5, '#232258', '#9a4678', '#ff8a52'],
  [21.5, '#090c28', '#201d52', '#56356b'],
  [24, '#040616', '#0a0f2e', '#1a2150'],
];

export function wrapMinute(minute: number): number {
  return ((minute % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;
}

export function skyAt(minute: number): Sky {
  const hour = wrapMinute(minute) / 60;
  const index = SKY_STOPS.findIndex(([at]) => at > hour);
  const to = SKY_STOPS[index];
  const from = SKY_STOPS[index - 1];
  if (!from || !to)
    return { top: '#040616', middle: '#0a0f2e', horizon: '#1a2150' };
  const share = (hour - from[0]) / (to[0] - from[0]);
  return {
    top: mixHex(from[1], to[1], share),
    middle: mixHex(from[2], to[2], share),
    horizon: mixHex(from[3], to[3], share),
  };
}

/** Sonnenhöhe: 1 mittags, 0 um sechs am Horizont, -1 um Mitternacht. */
export function sunHeight(minute: number): number {
  return -Math.cos((minute / DAY_MINUTES) * Math.PI * 2);
}

/** Lage auf dem Himmelsbogen in Prozent der Bühne. */
export function sunPlace(minute: number): { x: number; y: number } {
  const angle = (minute / DAY_MINUTES) * Math.PI * 2;
  return { x: 50 - 38 * Math.sin(angle), y: 58 - 44 * sunHeight(minute) };
}

/** Sterne verblassen, sobald die Sonne sich dem Horizont nähert. */
export function starLight(minute: number): number {
  return Math.min(1, Math.max(0, -sunHeight(minute) * 2 + 0.1));
}

/** Dieselbe Uhrzeit, aber so nah wie möglich an `from`, für den kurzen Weg. */
export function nearestMinute(from: number, target: number): number {
  const diff = wrapMinute(target - from);
  return from + (diff > DAY_MINUTES / 2 ? diff - DAY_MINUTES : diff);
}

export function clockText(minute: number): string {
  const safe = wrapMinute(Math.round(minute));
  const hours = Math.floor(safe / 60);
  return `${String(hours).padStart(2, '0')}:${String(safe % 60).padStart(2, '0')}`;
}

export function parseClock(text: string): number | null {
  const match = /^(\d{1,2}):(\d{2})/.exec(text);
  if (!match) return null;
  const minute = Number(match[1]) * 60 + Number(match[2]);
  return minute < DAY_MINUTES ? minute : null;
}

export function countdownText(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  if (minutes < 1) return 'Klingelt gleich';
  const days = Math.floor(minutes / DAY_MINUTES);
  const hours = Math.floor((minutes % DAY_MINUTES) / 60);
  if (days > 0) {
    return `Klingelt in ${String(days)} ${days === 1 ? 'Tag' : 'Tagen'} und ${String(hours)} Std.`;
  }
  const rest = `${String(minutes % 60)} Min.`;
  return `Klingelt in ${hours > 0 ? `${String(hours)} Std. ` : ''}${rest}`;
}

export const WEEKDAYS = [
  { day: 1, short: 'Mo', name: 'Montag' },
  { day: 2, short: 'Di', name: 'Dienstag' },
  { day: 3, short: 'Mi', name: 'Mittwoch' },
  { day: 4, short: 'Do', name: 'Donnerstag' },
  { day: 5, short: 'Fr', name: 'Freitag' },
  { day: 6, short: 'Sa', name: 'Samstag' },
  { day: 7, short: 'So', name: 'Sonntag' },
] as const;

export function describeDays(days: readonly number[]): string {
  const key = [...days].sort((a, b) => a - b).join('');
  if (key === '') return 'Einmal';
  if (key === '1234567') return 'Jeden Tag';
  if (key === '12345') return 'Montag bis Freitag';
  if (key === '67') return 'Am Wochenende';
  return WEEKDAYS.filter(({ day }) => days.includes(day))
    .map(({ short }) => short)
    .join(', ');
}

/** Nur was die Person wissen muss: Ging etwas schief? */
export function outcomeNote(
  outcome: AlarmOutcome | null,
  speaker: string,
): string | null {
  if (outcome === 'speaker_missing') {
    return `Letztes Mal blieb es still: ${speaker} war nicht erreichbar.`;
  }
  if (outcome === 'failed') {
    return `Letztes Mal blieb es still: ${speaker} hat die Musik nicht angenommen.`;
  }
  if (outcome === 'missed') {
    return 'Letztes Mal blieb es still: Der Server war zur Weckzeit aus.';
  }
  return null;
}

export type AlarmDraft = Omit<SaveAlarmRequest, 'isEnabled'>;

export function draftOf(alarm: Alarm): AlarmDraft {
  return {
    minuteOfDay: alarm.minuteOfDay,
    weekdays: alarm.weekdays,
    timeZone: alarm.timeZone,
    source: alarm.source,
    sourceId: alarm.sourceId,
    rendererId: alarm.rendererId,
    volume: alarm.volume,
    fadeMinutes: alarm.fadeMinutes,
  };
}

export function sameDraft(a: AlarmDraft, b: AlarmDraft): boolean {
  return (
    a.minuteOfDay === b.minuteOfDay &&
    a.weekdays.join() === b.weekdays.join() &&
    a.source === b.source &&
    a.sourceId === b.sourceId &&
    a.rendererId === b.rendererId &&
    a.volume === b.volume &&
    a.fadeMinutes === b.fadeMinutes
  );
}

/** Wann die Liste wieder gebraucht wird: beim Klingeln oft, sonst fast nie. */
export function nextAlarmPollMs(
  alarms: readonly Alarm[] | undefined,
  nowMs: number,
): number | false {
  if (!alarms) return false;
  if (alarms.some((alarm) => alarm.ring)) return 4000;
  const waits = alarms.flatMap((alarm) =>
    alarm.nextRunAt ? [Date.parse(alarm.nextRunAt) - nowMs] : [],
  );
  if (waits.length === 0) return false;
  return Math.min(5 * 60_000, Math.max(4000, Math.min(...waits) + 4000));
}
