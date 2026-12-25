import type { FastifyBaseLogger } from 'fastify';
import {
  type Alarm,
  ALARM_SNOOZE_MINUTES,
  ALARM_START_VOLUME,
  type AlarmPhase,
  alarmVolumeAt,
  nextAlarmTime,
  NotFoundError,
  type UpnpRendererDevice,
  type User,
} from '@sonora/core';
import type { SonoraRepositories, StoredAlarm } from '@sonora/db';
import type {
  UpnpCastMediaPayload,
  UpnpControlPoint,
} from './upnp-control-point.js';

const TICK_MS = 2_000;
/** Ein verpasster Wecker klingelt nicht Stunden später. */
const LATE_LIMIT_MS = 15 * 60_000;
/** So lange wird ein stummer Lautsprecher gesucht. */
const GIVE_UP_MS = 5 * 60_000;
const RETRY_MS = 15_000;
/** Danach gilt der Wecker als vorbei, die Musik läuft weiter. */
const RING_LIMIT_MS = 60 * 60_000;
const CHECK_MS = 10_000;
const TEST_FADE_MS = 20_000;
const QUEUE_LENGTH = 30;

interface Ring {
  alarm: StoredAlarm;
  phase: AlarmPhase;
  fadeMs: number;
  isTest: boolean;
  /** Beginn der Suche, später der Musik. */
  startedAtMs: number;
  nextStepAtMs: number;
  volume: number;
  /** Was der Lautsprecher zuletzt gemeldet hat. */
  reportedVolume: number | null;
  /** Lautstärke vor dem Wecken, sie kommt am Ende zurück. */
  volumeBefore: number | null;
  sawPlaying: boolean;
}

export interface AlarmClockOptions {
  repos: SonoraRepositories;
  upnp: UpnpControlPoint;
  buildQueue: (
    user: User,
    renderer: UpnpRendererDevice,
    trackIds: string[],
  ) => Promise<UpnpCastMediaPayload[]>;
  logger: Pick<FastifyBaseLogger, 'warn' | 'info'>;
  now?: (() => number) | undefined;
}

export interface AlarmClock {
  start(): void;
  close(): void;
  /** Ein Schritt der Uhr, sonst alle zwei Sekunden von selbst. */
  tick(): Promise<void>;
  /** Klingelt sofort und wird schnell lauter. */
  test(alarm: StoredAlarm): Promise<void>;
  snooze(alarmId: string): Promise<void>;
  stop(alarmId: string): Promise<void>;
  /** Der Wecker, wie ihn die App sieht: mit dem, was er gerade tut. */
  withRing(alarm: StoredAlarm): Alarm;
}

function shuffled<T>(items: readonly T[]): T[] {
  return items
    .map((item) => ({ item, order: Math.random() }))
    .sort((a, b) => a.order - b.order)
    .map(({ item }) => item);
}

export function nextRunIso(
  alarm: Pick<Alarm, 'minuteOfDay' | 'weekdays' | 'timeZone' | 'isEnabled'>,
  nowMs: number,
): string | null {
  return alarm.isEnabled
    ? new Date(nextAlarmTime(alarm, nowMs)).toISOString()
    : null;
}

export function createAlarmClock(options: AlarmClockOptions): AlarmClock {
  const { repos, upnp, logger } = options;
  const now = options.now ?? Date.now;
  const rings = new Map<string, Ring>();
  let timer: ReturnType<typeof setInterval> | null = null;
  let running: Promise<void> | null = null;

  /**
   * Titel zum Aufwachen in zufälliger Folge. Ist die Playlist leer oder weg,
   * springt irgendetwas aus der Mediathek ein: Ein Wecker muss klingeln.
   */
  function pickTracks(alarm: StoredAlarm, user: User): string[] {
    const allowed = repos.users.getEffectiveAllowedLibraryIds(user);
    const playable = (trackIds: string[]): string[] =>
      [...repos.catalog.getActiveEnabledTracksByIds(trackIds).values()]
        .filter((track) => !allowed || allowed.includes(track.libraryId))
        .map((track) => track.id);
    let found: string[] = [];
    try {
      if (alarm.source === 'playlist' && alarm.sourceId) {
        const playlist = repos.playlists.getPlaylistById(alarm.sourceId);
        if (playlist.ownerUserId === user.id || playlist.isPublic) {
          found = playable(
            repos.playlists
              .listEntries(playlist.id)
              .map((entry) => entry.trackId),
          );
        }
      } else if (alarm.source === 'smart' && alarm.sourceId) {
        const smart = repos.smartPlaylists.getSmartPlaylistById(alarm.sourceId);
        if (smart.ownerUserId === user.id || smart.isPublic) {
          found = playable(
            repos.smartPlaylists
              .evaluateRules(user.id, smart.rules)
              .map((track) => track.id),
          );
        }
      } else {
        found = playable(
          repos.favorites
            .listForUser(user.id)
            .flatMap((entry) => (entry.trackId ? [entry.trackId] : [])),
        );
      }
    } catch (err) {
      if (!(err instanceof NotFoundError)) throw err;
    }
    if (found.length > 0) return shuffled(found).slice(0, QUEUE_LENGTH);
    return repos.catalog
      .listRandomTracks({ allowedLibraryIds: allowed, limit: QUEUE_LENGTH })
      .map((track) => track.id);
  }

  async function findSpeaker(
    alarm: StoredAlarm,
  ): Promise<UpnpRendererDevice | null> {
    const known = () =>
      upnp
        .listRenderers()
        .renderers.find((device) => device.id === alarm.rendererId) ?? null;
    if (known()) return known();
    if (alarm.rendererLocation) {
      await upnp
        .registerRendererByLocation(alarm.rendererLocation)
        .catch(() => null);
      if (known()) return known();
    }
    await upnp.discoverRenderers();
    return known();
  }

  async function setVolume(ring: Ring, volume: number): Promise<void> {
    const status = await upnp.sendCommand(ring.alarm.rendererId, {
      command: 'volume',
      volume,
    });
    ring.volume = volume;
    ring.reportedVolume = status.volume;
  }

  /** Erst leise stellen, dann spielen, damit nichts losbrüllt. */
  async function begin(ring: Ring): Promise<boolean> {
    const { alarm } = ring;
    const renderer = await findSpeaker(alarm);
    if (!renderer) return false;
    const user = repos.users.getUserById(alarm.userId);
    const queue = await options.buildQueue(
      user,
      renderer,
      pickTracks(alarm, user),
    );
    if (renderer.supportsVolume) {
      const status = await upnp.getStatus(renderer.id);
      ring.volumeBefore ??= status.volume;
      if (status.muted) {
        await upnp.sendCommand(renderer.id, { command: 'mute', muted: false });
      }
      await setVolume(ring, alarmVolumeAt(0, ring.fadeMs, alarm.volume));
    }
    if (rings.get(alarm.id) !== ring) return true;
    await upnp.castQueue(renderer.id, queue);
    if (rings.get(alarm.id) !== ring) {
      const isTaken = [...rings.values()].some(
        (other) =>
          other.alarm.rendererId === renderer.id && other.phase !== 'snoozed',
      );
      if (!isTaken) await upnp.sendCommand(renderer.id, { command: 'stop' });
      return true;
    }
    ring.phase = 'rising';
    ring.startedAtMs = now();
    ring.sawPlaying = false;
    return true;
  }

  function record(
    ring: Ring,
    outcome: Parameters<typeof repos.alarms.recordOutcome>[1],
  ): void {
    if (ring.isTest) return;
    repos.alarms.recordOutcome(
      ring.alarm.id,
      outcome,
      new Date(now()).toISOString(),
    );
  }

  async function tryBegin(ring: Ring): Promise<void> {
    ring.nextStepAtMs = now() + RETRY_MS;
    let outcome: 'speaker_missing' | 'failed' = 'speaker_missing';
    try {
      if (await begin(ring)) {
        // Während der Suche gestoppt oder abgelöst: nichts zu melden.
        if (rings.get(ring.alarm.id) !== ring) return;
        ring.nextStepAtMs = now();
        record(ring, 'rang');
        return;
      }
    } catch (err) {
      if (ring.isTest) {
        // Beim Ausprobieren soll die Person den Grund erfahren.
        rings.delete(ring.alarm.id);
        throw err;
      }
      outcome = 'failed';
      logger.warn({ err, alarmId: ring.alarm.id }, 'Alarm could not start');
    }
    if (now() - ring.startedAtMs >= GIVE_UP_MS || ring.isTest) {
      rings.delete(ring.alarm.id);
      record(ring, outcome);
    }
  }

  /** Eine Stufe lauter, solange niemand am Lautsprecher eingreift. */
  async function rise(ring: Ring): Promise<void> {
    const elapsedMs = now() - ring.startedAtMs;
    const { alarm } = ring;
    if (elapsedMs > RING_LIMIT_MS) {
      rings.delete(alarm.id);
      return;
    }
    const wanted =
      ring.phase === 'rising'
        ? alarmVolumeAt(elapsedMs, ring.fadeMs, alarm.volume)
        : ring.volume;
    if (wanted === ring.volume && now() < ring.nextStepAtMs) return;
    ring.nextStepAtMs = now() + CHECK_MS;

    const status = await upnp.getStatus(alarm.rendererId);
    if (rings.get(alarm.id) !== ring) return;
    const isRunning =
      status.transportState === 'PLAYING' ||
      status.transportState === 'TRANSITIONING';
    if (isRunning) ring.sawPlaying = true;
    const wasStopped = ring.sawPlaying && status.transportState !== 'UNKNOWN';
    const tookOver =
      status.volume !== null &&
      ring.reportedVolume !== null &&
      status.volume !== ring.volume &&
      status.volume !== ring.reportedVolume;
    if ((!isRunning && wasStopped) || tookOver) {
      // Jemand ist wach: Ab hier gehört der Lautsprecher wieder der Person.
      rings.delete(alarm.id);
      return;
    }
    if (wanted !== ring.volume && status.volume !== null) {
      await setVolume(ring, wanted);
    }
    if (elapsedMs >= ring.fadeMs) ring.phase = 'playing';
  }

  async function stepRing(ring: Ring): Promise<void> {
    if (ring.phase === 'starting') {
      if (now() >= ring.nextStepAtMs) await tryBegin(ring);
    } else if (ring.phase === 'snoozed') {
      if (now() < ring.nextStepAtMs) return;
      ring.phase = 'starting';
      ring.startedAtMs = now();
      await tryBegin(ring);
    } else {
      await rise(ring).catch((err: unknown) => {
        logger.warn(
          { err, alarmId: ring.alarm.id },
          'Alarm volume step failed',
        );
      });
    }
  }

  function ringNow(alarm: StoredAlarm, isTest: boolean): Ring {
    // Auf einem Lautsprecher klingelt immer nur einer.
    for (const [id, other] of rings) {
      if (other.alarm.rendererId === alarm.rendererId) rings.delete(id);
    }
    const ring: Ring = {
      alarm,
      phase: 'starting',
      fadeMs: isTest ? TEST_FADE_MS : alarm.fadeMinutes * 60_000,
      isTest,
      startedAtMs: now(),
      nextStepAtMs: now(),
      volume: ALARM_START_VOLUME,
      reportedVolume: null,
      volumeBefore: null,
      sawPlaying: false,
    };
    rings.set(alarm.id, ring);
    return ring;
  }

  function startDueAlarms(): void {
    const nowMs = now();
    for (const alarm of repos.alarms.listDue(new Date(nowMs).toISOString())) {
      repos.alarms.schedule(
        alarm.id,
        alarm.weekdays.length > 0 ? nextRunIso(alarm, nowMs) : null,
      );
      const lateMs = nowMs - Date.parse(alarm.nextRunAt ?? '');
      if (lateMs > LATE_LIMIT_MS) {
        repos.alarms.recordOutcome(
          alarm.id,
          'missed',
          new Date(nowMs).toISOString(),
        );
      } else {
        ringNow(alarm, false);
      }
    }
  }

  function tick(): Promise<void> {
    running ??= (async () => {
      startDueAlarms();
      await Promise.all([...rings.values()].map(stepRing));
    })().finally(() => {
      running = null;
    });
    return running;
  }

  async function silence(ring: Ring): Promise<void> {
    const { rendererId } = ring.alarm;
    if (ring.phase === 'rising' || ring.phase === 'playing') {
      await upnp.sendCommand(rendererId, { command: 'stop' });
      if (ring.volumeBefore !== null) {
        await upnp.sendCommand(rendererId, {
          command: 'volume',
          volume: ring.volumeBefore,
        });
      }
    }
  }

  function requireRing(alarmId: string): Ring {
    const ring = rings.get(alarmId);
    if (!ring) throw new NotFoundError('Dieser Wecker klingelt gerade nicht.');
    return ring;
  }

  return {
    start() {
      if (timer) return;
      timer = setInterval(() => {
        void tick().catch((err: unknown) => {
          logger.warn({ err }, 'Alarm clock step failed');
        });
      }, TICK_MS);
      timer.unref();
    },

    close() {
      if (timer) clearInterval(timer);
      timer = null;
      rings.clear();
    },

    tick,

    async test(alarm) {
      await tryBegin(ringNow(alarm, true));
    },

    async snooze(alarmId) {
      const ring = requireRing(alarmId);
      // Neues Objekt: Ein laufender Schritt am alten bleibt so ohne Folgen.
      rings.set(alarmId, {
        ...ring,
        phase: 'snoozed',
        nextStepAtMs: now() + ALARM_SNOOZE_MINUTES * 60_000,
        volume: ALARM_START_VOLUME,
        reportedVolume: null,
      });
      await silence(ring);
    },

    async stop(alarmId) {
      const ring = requireRing(alarmId);
      rings.delete(alarmId);
      await silence(ring);
    },

    withRing({ userId: _user, rendererLocation: _location, ...alarm }) {
      const ring = rings.get(alarm.id);
      return {
        ...alarm,
        ring: ring
          ? {
              phase: ring.phase,
              volume: ring.volume,
              resumesAt:
                ring.phase === 'snoozed'
                  ? new Date(ring.nextStepAtMs).toISOString()
                  : null,
            }
          : null,
      };
    },
  };
}
