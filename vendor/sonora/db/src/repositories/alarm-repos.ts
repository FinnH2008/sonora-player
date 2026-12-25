import {
  type Alarm,
  type AlarmOutcome,
  AlarmOutcomeSchema,
  AlarmSourceSchema,
  NotFoundError,
  type SaveAlarmRequest,
} from '@sonora/core';
import { createStatementCache, type SqliteDatabase } from '../index.js';
import { generateId, nowIso } from './shared.js';

interface AlarmRow {
  id: string;
  user_id: string;
  minute_of_day: number;
  weekdays: number;
  time_zone: string;
  source: string;
  source_id: string | null;
  renderer_id: string;
  renderer_name: string;
  renderer_location: string | null;
  volume: number;
  fade_minutes: number;
  is_enabled: number;
  next_run_at: string | null;
  last_run_at: string | null;
  last_outcome: string | null;
}

/** Gespeicherter Wecker, ohne den flüchtigen Klingelzustand. */
export interface StoredAlarm extends Omit<Alarm, 'ring'> {
  userId: string;
  rendererLocation: string | null;
}

export interface SaveAlarmInput extends SaveAlarmRequest {
  rendererName: string;
  rendererLocation: string | null;
  nextRunAt: string | null;
}

const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7];

function toAlarm(row: AlarmRow): StoredAlarm {
  const outcome = AlarmOutcomeSchema.safeParse(row.last_outcome);
  return {
    id: row.id,
    userId: row.user_id,
    minuteOfDay: row.minute_of_day,
    weekdays: WEEKDAYS.filter((day) => row.weekdays & (1 << (day - 1))),
    timeZone: row.time_zone,
    source: AlarmSourceSchema.parse(row.source),
    sourceId: row.source_id,
    rendererId: row.renderer_id,
    rendererName: row.renderer_name,
    rendererLocation: row.renderer_location,
    volume: row.volume,
    fadeMinutes: row.fade_minutes,
    isEnabled: row.is_enabled === 1,
    nextRunAt: row.next_run_at,
    lastRunAt: row.last_run_at,
    lastOutcome: outcome.success ? outcome.data : null,
  };
}

function toColumns(input: SaveAlarmInput) {
  return {
    minuteOfDay: input.minuteOfDay,
    weekdays: input.weekdays.reduce((mask, day) => mask | (1 << (day - 1)), 0),
    timeZone: input.timeZone,
    source: input.source,
    sourceId: input.sourceId,
    rendererId: input.rendererId,
    rendererName: input.rendererName,
    rendererLocation: input.rendererLocation,
    volume: input.volume,
    fadeMinutes: input.fadeMinutes,
    isEnabled: input.isEnabled ? 1 : 0,
    nextRunAt: input.nextRunAt,
    now: nowIso(),
  };
}

export function createAlarmRepository(db: SqliteDatabase) {
  const stmtCache = createStatementCache(db);

  const alarms = {
    listForUser(userId: string): StoredAlarm[] {
      return stmtCache
        .prepare<[string], AlarmRow>(
          'SELECT * FROM alarms WHERE user_id = ? ORDER BY minute_of_day, created_at',
        )
        .all(userId)
        .map(toAlarm);
    },

    /** Fremde Wecker verhalten sich, als gäbe es sie nicht. */
    getForUser(id: string, userId: string): StoredAlarm {
      const row = stmtCache
        .prepare<[string, string], AlarmRow>(
          'SELECT * FROM alarms WHERE id = ? AND user_id = ?',
        )
        .get(id, userId);
      if (!row) throw new NotFoundError('Diesen Wecker gibt es nicht mehr.');
      return toAlarm(row);
    },

    create(userId: string, input: SaveAlarmInput): StoredAlarm {
      const id = generateId();
      stmtCache
        .prepare(
          `INSERT INTO alarms (
             id, user_id, minute_of_day, weekdays, time_zone, source, source_id,
             renderer_id, renderer_name, renderer_location, volume,
             fade_minutes, is_enabled, next_run_at, created_at, updated_at
           ) VALUES (
             @id, @userId, @minuteOfDay, @weekdays, @timeZone, @source, @sourceId,
             @rendererId, @rendererName, @rendererLocation, @volume,
             @fadeMinutes, @isEnabled, @nextRunAt, @now, @now
           )`,
        )
        .run({ id, userId, ...toColumns(input) });
      return alarms.getForUser(id, userId);
    },

    update(id: string, userId: string, input: SaveAlarmInput): StoredAlarm {
      stmtCache
        .prepare(
          `UPDATE alarms SET
             minute_of_day = @minuteOfDay, weekdays = @weekdays,
             time_zone = @timeZone, source = @source, source_id = @sourceId,
             renderer_id = @rendererId, renderer_name = @rendererName,
             renderer_location = @rendererLocation, volume = @volume,
             fade_minutes = @fadeMinutes, is_enabled = @isEnabled,
             next_run_at = @nextRunAt, updated_at = @now
           WHERE id = @id AND user_id = @userId`,
        )
        .run({ id, userId, ...toColumns(input) });
      return alarms.getForUser(id, userId);
    },

    remove(id: string, userId: string): void {
      stmtCache
        .prepare<[string, string]>(
          'DELETE FROM alarms WHERE id = ? AND user_id = ?',
        )
        .run(id, userId);
    },

    /** Fällige Wecker aktiver Konten. */
    listDue(now: string): StoredAlarm[] {
      return stmtCache
        .prepare<[string], AlarmRow>(
          `SELECT a.* FROM alarms a
           JOIN users u ON u.id = a.user_id AND u.is_active = 1
           WHERE a.is_enabled = 1 AND a.next_run_at <= ?
           ORDER BY a.next_run_at`,
        )
        .all(now)
        .map(toAlarm);
    },

    /** Stellt den nächsten Termin. Ohne Termin ist der Wecker aus. */
    schedule(id: string, nextRunAt: string | null): void {
      stmtCache
        .prepare<[string | null, string | null, string]>(
          `UPDATE alarms SET next_run_at = ?, is_enabled = (? IS NOT NULL)
           WHERE id = ?`,
        )
        .run(nextRunAt, nextRunAt, id);
    },

    recordOutcome(id: string, outcome: AlarmOutcome, at: string): void {
      stmtCache
        .prepare<[string, string, string]>(
          'UPDATE alarms SET last_outcome = ?, last_run_at = ? WHERE id = ?',
        )
        .run(outcome, at, id);
    },
  };

  return alarms;
}
