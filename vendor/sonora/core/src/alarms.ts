import { z } from 'zod';

/** So leise beginnt jeder Wecker. */
export const ALARM_START_VOLUME = 3;
export const ALARM_SNOOZE_MINUTES = 9;

function isKnownTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export const AlarmSourceSchema = z.enum(['favorites', 'playlist', 'smart']);
export type AlarmSource = z.infer<typeof AlarmSourceSchema>;

export const AlarmOutcomeSchema = z.enum([
  'rang',
  'speaker_missing',
  'failed',
  'missed',
]);
export type AlarmOutcome = z.infer<typeof AlarmOutcomeSchema>;

/** starting: Lautsprecher wird gesucht, rising: wird lauter, playing: Ziel erreicht. */
export const AlarmPhaseSchema = z.enum([
  'starting',
  'rising',
  'playing',
  'snoozed',
]);
export type AlarmPhase = z.infer<typeof AlarmPhaseSchema>;

export const AlarmRingSchema = z.object({
  phase: AlarmPhaseSchema,
  volume: z.number().int().min(0).max(100),
  /** Ende der Pause, nur beim Schlummern. */
  resumesAt: z.string().nullable(),
});
export type AlarmRing = z.infer<typeof AlarmRingSchema>;

export const AlarmSchema = z.object({
  id: z.string().min(1),
  minuteOfDay: z.number().int().min(0).max(1439),
  /** 1 = Montag bis 7 = Sonntag. Leer: klingelt einmal. */
  weekdays: z.array(z.number().int().min(1).max(7)),
  timeZone: z.string().min(1),
  source: AlarmSourceSchema,
  sourceId: z.string().nullable(),
  rendererId: z.string().min(1),
  rendererName: z.string().min(1),
  volume: z.number().int().min(ALARM_START_VOLUME).max(100),
  fadeMinutes: z.number().int().min(0).max(60),
  isEnabled: z.boolean(),
  nextRunAt: z.string().nullable(),
  lastRunAt: z.string().nullable(),
  lastOutcome: AlarmOutcomeSchema.nullable(),
  ring: AlarmRingSchema.nullable(),
});
export type Alarm = z.infer<typeof AlarmSchema>;

export const AlarmsResponseSchema = z.object({
  alarms: z.array(AlarmSchema),
});
export type AlarmsResponse = z.infer<typeof AlarmsResponseSchema>;

const alarmFields = {
  minuteOfDay: z.number().int().min(0).max(1439),
  weekdays: z
    .array(z.number().int().min(1).max(7))
    .max(7)
    .transform((days) => [...new Set(days)].sort((a, b) => a - b)),
  timeZone: z
    .string()
    .max(64)
    .refine(isKnownTimeZone, 'Diese Zeitzone ist nicht bekannt.'),
  source: AlarmSourceSchema,
  sourceId: z.string().min(1).max(64).nullable(),
  rendererId: z.string().min(1).max(256),
  volume: z.number().int().min(ALARM_START_VOLUME).max(100),
  fadeMinutes: z.number().int().min(0).max(60),
  isEnabled: z.boolean(),
};

export const SaveAlarmRequestSchema = z
  .object(alarmFields)
  .refine(
    (alarm) => (alarm.source === 'favorites') === (alarm.sourceId === null),
    'Bitte wähle die Musik zum Aufwachen.',
  );
export type SaveAlarmRequest = z.infer<typeof SaveAlarmRequestSchema>;

export const ToggleAlarmRequestSchema = z.object({ isEnabled: z.boolean() });
export type ToggleAlarmRequest = z.infer<typeof ToggleAlarmRequestSchema>;

/** Abstand der Ortszeit zu UTC in Millisekunden. */
function zoneOffsetMs(timeZone: string, atMs: number): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(new Date(atMs));
  const read = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((part) => part.type === type)?.value ?? 0);
  const localMs = Date.UTC(
    read('year'),
    read('month') - 1,
    read('day'),
    read('hour'),
    read('minute'),
    read('second'),
  );
  return localMs - Math.floor(atMs / 1000) * 1000;
}

/**
 * Nächstes Klingeln nach `afterMs`. Gerechnet wird in der Ortszeit des
 * Weckers, damit 7 Uhr auch nach der Zeitumstellung 7 Uhr bleibt.
 */
export function nextAlarmTime(
  alarm: Pick<Alarm, 'minuteOfDay' | 'weekdays' | 'timeZone'>,
  afterMs: number,
): number {
  const localNow = new Date(afterMs + zoneOffsetMs(alarm.timeZone, afterMs));
  let candidate = afterMs;
  for (let days = 0; days <= 8; days += 1) {
    const wallMs = Date.UTC(
      localNow.getUTCFullYear(),
      localNow.getUTCMonth(),
      localNow.getUTCDate() + days,
      0,
      alarm.minuteOfDay,
    );
    const weekday = new Date(wallMs).getUTCDay() || 7;
    if (alarm.weekdays.length > 0 && !alarm.weekdays.includes(weekday)) {
      continue;
    }
    // Der Abstand gilt erst am Ziel, darum zweimal: vor und nach der Umstellung.
    const roughMs = wallMs - zoneOffsetMs(alarm.timeZone, wallMs);
    candidate = wallMs - zoneOffsetMs(alarm.timeZone, roughMs);
    if (candidate > afterMs) return candidate;
  }
  return candidate;
}

/** Lautstärke nach `elapsedMs`: am Anfang langsam, damit niemand hochschreckt. */
export function alarmVolumeAt(
  elapsedMs: number,
  fadeMs: number,
  target: number,
): number {
  if (fadeMs <= 0 || elapsedMs >= fadeMs) return target;
  const share = Math.max(0, elapsedMs / fadeMs) ** 1.6;
  return Math.round(ALARM_START_VOLUME + (target - ALARM_START_VOLUME) * share);
}
