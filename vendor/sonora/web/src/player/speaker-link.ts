import {
  MAX_UPNP_QUEUE_TRACKS,
  type UpnpRendererStatus,
  type UpnpRepeatMode,
} from '@sonora/core';
import type { QueueState } from './queue.js';

/** Was der Lautsprecher nach unserem letzten Auftrag vorliegen hat. */
export type SpeakerDuty =
  | { kind: 'none' }
  | { kind: 'radio'; stationId: string }
  | {
      kind: 'queue';
      trackIds: string;
      currentItemId: string;
      repeat: UpnpRepeatMode;
      shuffle: boolean;
    };

export type SpeakerOrder =
  | { type: 'radio'; stationId: string }
  | { type: 'cast'; positionSec: number }
  | { type: 'update' }
  | { type: 'jump'; index: number }
  | { type: 'mode' }
  | { type: 'stop' };

export function describeQueueDuty(queue: QueueState): SpeakerDuty {
  const current = queue.items[queue.currentIndex];
  if (!current) return { kind: 'none' };
  return {
    kind: 'queue',
    trackIds: queue.items.map((item) => item.track.id).join(' '),
    currentItemId: current.queueItemId,
    repeat: queue.repeat,
    shuffle: queue.shuffle,
  };
}

/**
 * Vergleicht den Player mit dem, was am Lautsprecher liegt, und nennt die
 * Aufträge dazwischen. So muss keine einzelne Taste den Lautsprecher kennen.
 */
export function planSpeakerOrders(
  duty: SpeakerDuty,
  player: {
    queue: QueueState;
    stationId: string | null;
    isPlaying: boolean;
    /** Startstelle, falls das Lied mittendrin beginnen soll. */
    startSec: number | null;
  },
): SpeakerOrder[] {
  const { queue, stationId, isPlaying, startSec } = player;
  if (stationId) {
    return (duty.kind === 'radio' && duty.stationId === stationId) || !isPlaying
      ? []
      : [{ type: 'radio', stationId }];
  }
  const wanted = describeQueueDuty(queue);
  if (wanted.kind !== 'queue') {
    return duty.kind === 'none' ? [] : [{ type: 'stop' }];
  }
  if (duty.kind !== 'queue') {
    if (isPlaying) return [{ type: 'cast', positionSec: startSec ?? 0 }];
    return duty.kind === 'radio' ? [{ type: 'stop' }] : [];
  }
  const sameTitles = duty.trackIds === wanted.trackIds;
  if (duty.currentItemId !== wanted.currentItemId) {
    if (!isPlaying) return [{ type: 'stop' }];
    if (!sameTitles || startSec) {
      return [{ type: 'cast', positionSec: startSec ?? 0 }];
    }
    const orders: SpeakerOrder[] = [
      { type: 'jump', index: queue.currentIndex },
    ];
    if (hasOtherMode(duty, queue)) orders.push({ type: 'mode' });
    return orders;
  }
  if (!sameTitles) return [{ type: 'update' }];
  return hasOtherMode(duty, queue) ? [{ type: 'mode' }] : [];
}

function hasOtherMode(
  duty: Extract<SpeakerDuty, { kind: 'queue' }>,
  queue: QueueState,
): boolean {
  return duty.repeat !== queue.repeat || duty.shuffle !== queue.shuffle;
}

/** Ein Lautsprecher nimmt nicht beliebig viele Titel, wichtig sind die nächsten. */
export function cropQueueForSpeaker(
  queue: QueueState,
  limit = MAX_UPNP_QUEUE_TRACKS,
): QueueState {
  const count = queue.items.length;
  if (count <= limit) return queue;
  const start = Math.max(
    0,
    Math.min(queue.currentIndex - Math.floor(limit / 10), count - limit),
  );
  const upcoming = queue.upcomingShuffleIndex;
  const kept =
    typeof upcoming === 'number' &&
    upcoming >= start &&
    upcoming < start + limit
      ? upcoming - start
      : null;
  return {
    ...queue,
    items: queue.items.slice(start, start + limit),
    currentIndex: queue.currentIndex - start,
    upcomingShuffleIndex: kept,
  };
}

/** Fester Punkt, von dem aus die Zeit am Lautsprecher weiterläuft. */
export interface SpeakerClock {
  sec: number;
  atMs: number;
  isRunning: boolean;
}

export function readSpeakerClock(clock: SpeakerClock, nowMs: number): number {
  return clock.isRunning
    ? clock.sec + Math.max(0, nowMs - clock.atMs) / 1000
    : clock.sec;
}

/** Geräte melden nur ganze Sekunden. Kleine Abweichungen lassen die Uhr laufen. */
export function adjustSpeakerClock(
  clock: SpeakerClock,
  status: Pick<UpnpRendererStatus, 'positionSec' | 'transportState'>,
  atMs: number,
): SpeakerClock {
  const isRunning = status.transportState === 'PLAYING';
  const expected = readSpeakerClock(clock, atMs);
  const drift = status.positionSec - expected;
  if (isRunning === clock.isRunning && drift > -1.6 && drift < 1.1) {
    return clock;
  }
  return { sec: status.positionSec, atMs, isRunning };
}

export function isSpeakerBusy(status: UpnpRendererStatus): boolean {
  return (
    status.transportState === 'PLAYING' ||
    status.transportState === 'PAUSED_PLAYBACK' ||
    status.transportState === 'TRANSITIONING'
  );
}
