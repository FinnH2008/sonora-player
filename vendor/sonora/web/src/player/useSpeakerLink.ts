import {
  type InternetRadioStation,
  MAX_UPNP_QUEUE_TRACKS,
  type UpnpRendererDevice,
  type UpnpRendererStatus,
} from '@sonora/core';
import {
  type Dispatch,
  type RefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useMemo,
  useRef,
} from 'react';
import { sonoraApi } from '../client.js';
import { useToast } from '../design-system/components.js';
import {
  type PendingCastTarget,
  useUpnpCast,
} from '../features/remote/UpnpCastContext.js';
import type { SleepTimerMode } from '../features/player/types.js';
import { type QueueItem, type QueueState, setQueueTracks } from './queue.js';
import {
  adjustSpeakerClock,
  cropQueueForSpeaker,
  describeQueueDuty,
  isSpeakerBusy,
  planSpeakerOrders,
  readSpeakerClock,
  type SpeakerClock,
  type SpeakerDuty,
  type SpeakerOrder,
} from './speaker-link.js';

/** Manche Geräte melden kurz nach dem Start noch „gestoppt“. */
const START_GRACE_MS = 4000;
/** So oft darf ein Gerät schweigen, bevor die Verbindung als verloren gilt. */
const LOST_AFTER_MISSES = 8;
const TICK_MS = 250;

export interface SpeakerEvents {
  /** Die Uhr am Lautsprecher läuft weiter. */
  onTick: (positionSec: number) => void;
  onTitleEnded: (item: QueueItem) => void;
  onQueueEnded: () => void;
  onSleepTimer: (mode: SleepTimerMode, remainingSec: number | null) => void;
  /** Minuten, die der Schlaf-Timer hier noch hätte. */
  readSleepTimer: () => { mode: SleepTimerMode; minutes: number | null };
  /** Der Player gehört ab jetzt dieser Musik und nicht mehr einer Party. */
  onTakeOver: () => void;
}

export interface SpeakerLink {
  speaker: UpnpRendererDevice | null;
  isRemote: boolean;
  isRemoteRef: RefObject<boolean>;
  volumePercent: number;
  isMuted: boolean;
  readPosition: () => number;
  play: () => void;
  pause: () => void;
  seek: (seconds: number) => void;
  setVolume: (percent: number) => void;
  toggleMute: () => void;
  setSleepTimer: (mode: SleepTimerMode, minutes: number | null) => void;
  /** Die Musik zieht auf diesen Lautsprecher um, wahlweise gleich mit Neuem. */
  playOn: (
    device: UpnpRendererDevice,
    target?: PendingCastTarget | null,
  ) => Promise<void>;
  /** Holt die Musik an derselben Stelle auf dieses Gerät zurück. */
  playHere: () => void;
  /** Trennt, ohne hier weiterzuspielen. */
  leave: () => void;
}

/**
 * Verbindet den Player mit einem Lautsprecher. Warteschlange, Titel und Zustand
 * bleiben dieselben wie sonst. Hier steht nur, wie Änderungen hin und zurück
 * kommen, damit jede Ansicht ohne Sonderfall zur Fernbedienung wird.
 */
export function useSpeakerLink({
  queue,
  setQueue,
  queueRef,
  station,
  setStation,
  isPlaying,
  setIsPlaying,
  isPlayingRef,
  pendingSeekSecRef,
  showPosition,
  readLocalPosition,
  events,
}: {
  queue: QueueState;
  setQueue: Dispatch<SetStateAction<QueueState>>;
  queueRef: RefObject<QueueState>;
  station: InternetRadioStation | null;
  setStation: (station: InternetRadioStation | null) => void;
  isPlaying: boolean;
  setIsPlaying: (isPlaying: boolean) => void;
  isPlayingRef: RefObject<boolean>;
  pendingSeekSecRef: RefObject<number | null>;
  showPosition: (seconds: number) => void;
  /** Wo das Lied auf diesem Gerät gerade steht. */
  readLocalPosition: () => number;
  events: RefObject<SpeakerEvents | null>;
}): SpeakerLink {
  const { pushToast } = useToast();
  const {
    attachSpeaker,
    detachSpeaker,
    isReady,
    readLastSpeakerId,
    renderers,
    runOnSpeaker,
    setSpeakerVolume,
    speaker,
    status,
    statusAtMs,
  } = useUpnpCast();
  const isRemote = speaker !== null;
  const isRemoteRef = useRef(isRemote);
  const speakerRef = useRef(speaker);
  const stationRef = useRef(station);
  stationRef.current = station;

  const dutyRef = useRef<SpeakerDuty>({ kind: 'none' });
  const revisionRef = useRef<string | null>(null);
  const clockRef = useRef<SpeakerClock>({ sec: 0, atMs: 0, isRunning: false });
  const startedAtRef = useRef(0);
  const missesRef = useRef(0);
  const isAdoptingRef = useRef(false);
  const volumeBeforeMuteRef = useRef(20);

  const setClock = useCallback(
    (sec: number, isRunning: boolean) => {
      clockRef.current = { sec, atMs: Date.now(), isRunning };
      showPosition(sec);
    },
    [showPosition],
  );

  const readPosition = useCallback(() => {
    const sec = readSpeakerClock(clockRef.current, Date.now());
    const current = queueRef.current.items[queueRef.current.currentIndex];
    const durationSec = (current?.track.durationMs ?? 0) / 1000;
    return durationSec > 0 && !stationRef.current
      ? Math.min(sec, durationSec)
      : sec;
  }, [queueRef]);

  const attach = useCallback(
    (device: UpnpRendererDevice) => {
      dutyRef.current = { kind: 'none' };
      revisionRef.current = null;
      missesRef.current = 0;
      isRemoteRef.current = true;
      speakerRef.current = device;
      attachSpeaker(device);
    },
    [attachSpeaker],
  );

  const detach = useCallback(() => {
    dutyRef.current = { kind: 'none' };
    revisionRef.current = null;
    isRemoteRef.current = false;
    speakerRef.current = null;
    detachSpeaker();
  }, [detachSpeaker]);

  const release = useCallback(() => {
    if (dutyRef.current.kind === 'none') return;
    void runOnSpeaker(
      (id) => sonoraApi.sendUpnpRendererCommand(id, { command: 'release' }),
      'Der Lautsprecher hat das Ende nicht bestätigt',
    );
  }, [runOnSpeaker]);

  const playHere = useCallback(() => {
    if (!isRemoteRef.current) return;
    const seconds = readPosition();
    pendingSeekSecRef.current =
      seconds > 0.5 && !stationRef.current ? seconds : null;
    release();
    detach();
  }, [detach, pendingSeekSecRef, readPosition, release]);

  const leave = useCallback(() => {
    if (!isRemoteRef.current) return;
    playHere();
    isPlayingRef.current = false;
    setIsPlaying(false);
  }, [isPlayingRef, playHere, setIsPlaying]);

  /** Übernimmt, was am Lautsprecher liegt: beim Dazukommen und nach Änderungen anderer. */
  const adopt = useCallback(
    async (rendererId: string): Promise<boolean> => {
      if (isAdoptingRef.current) return false;
      isAdoptingRef.current = true;
      try {
        const shared = await sonoraApi.getUpnpRendererQueue(rendererId);
        if (speakerRef.current?.id !== rendererId) return false;
        if (shared.currentIndex === null || shared.tracks.length === 0) {
          pushToast('Dort läuft Musik, die du hier nicht sehen darfst', 'info');
          detach();
          return false;
        }
        events.current?.onTakeOver();
        const next = setQueueTracks(
          queueRef.current,
          shared.tracks,
          shared.currentIndex,
        );
        dutyRef.current = describeQueueDuty(next);
        revisionRef.current = shared.revision;
        queueRef.current = next;
        setStation(null);
        setQueue(next);
        return true;
      } catch {
        return false;
      } finally {
        isAdoptingRef.current = false;
      }
    },
    [detach, events, pushToast, queueRef, setQueue, setStation],
  );

  const sendSleepTimer = useCallback(
    (mode: SleepTimerMode, minutes: number | null) => {
      void runOnSpeaker(
        (id) =>
          sonoraApi.sendUpnpRendererCommand(id, {
            command: 'sleep',
            mode,
            ...(mode === 'timed' && minutes !== null
              ? { minutes: Math.max(1, minutes) }
              : {}),
          }),
        'Der Schlaf-Timer wurde nicht übernommen',
      );
    },
    [runOnSpeaker],
  );

  const playOn = useCallback(
    async (device: UpnpRendererDevice, target?: PendingCastTarget | null) => {
      if (speakerRef.current?.id === device.id && !target) return;
      const sleep = events.current?.readSleepTimer();
      if (target) {
        if (isRemoteRef.current && speakerRef.current?.id !== device.id) {
          release();
        }
        events.current?.onTakeOver();
        attach(device);
        setIsPlaying(false);
        startedAtRef.current = Date.now();
        const answer = await runOnSpeaker(async (id) => {
          const result = await sonoraApi.castQueueToUpnpRenderer(id, {
            trackIds: target.trackIds.slice(0, MAX_UPNP_QUEUE_TRACKS),
          });
          return result.status;
        }, 'Der Lautsprecher hat die Musik nicht angenommen');
        if (!answer) {
          detach();
          return;
        }
        if (await adopt(device.id)) setIsPlaying(true);
        return;
      }

      const wasPlaying = isPlayingRef.current;
      if (!wasPlaying) {
        // Hier ist es still: Läuft dort schon etwas, wird es übernommen.
        const there = await sonoraApi
          .getUpnpRendererStatus(device.id)
          .catch(() => null);
        if (there?.queueRevision && isSpeakerBusy(there)) {
          if (isRemoteRef.current) release();
          attach(device);
          await adopt(device.id);
          return;
        }
      }
      if (isRemoteRef.current) {
        playHere();
      } else {
        const seconds = readLocalPosition();
        pendingSeekSecRef.current =
          seconds > 0.5 && !stationRef.current ? seconds : null;
      }
      events.current?.onTakeOver();
      setClock(pendingSeekSecRef.current ?? 0, false);
      attach(device);
      if (sleep && sleep.mode === 'timed') {
        sendSleepTimer('timed', sleep.minutes);
      }
    },
    [
      adopt,
      attach,
      detach,
      events,
      isPlayingRef,
      pendingSeekSecRef,
      playHere,
      readLocalPosition,
      release,
      runOnSpeaker,
      sendSleepTimer,
      setClock,
      setIsPlaying,
    ],
  );

  // Nach dem Neuladen geht es weiter, wenn dort noch die eigene Musik liegt.
  const hasReturnedRef = useRef(false);
  useEffect(() => {
    if (!isReady || hasReturnedRef.current) return;
    hasReturnedRef.current = true;
    const lastId = readLastSpeakerId();
    if (!lastId || isRemoteRef.current) return;
    const device = renderers.find((item) => item.id === lastId);
    if (!device) return;
    void sonoraApi.getUpnpRendererStatus(lastId).then(
      async (there) => {
        if (isRemoteRef.current || isPlayingRef.current) return;
        if (there.queueRevision && isSpeakerBusy(there)) {
          attach(device);
          await adopt(device.id);
          return;
        }
        if (there.radioStationId && isSpeakerBusy(there)) {
          const { items } = await sonoraApi.listRadioStations();
          const found = items.find(({ id }) => id === there.radioStationId);
          if (!found || isRemoteRef.current || isPlayingRef.current) return;
          attach(device);
          dutyRef.current = { kind: 'radio', stationId: found.id };
          setStation(found);
          setIsPlaying(true);
          return;
        }
        detachSpeaker();
      },
      () => undefined,
    );
  }, [
    adopt,
    attach,
    detachSpeaker,
    isPlayingRef,
    isReady,
    readLastSpeakerId,
    renderers,
    setIsPlaying,
    setStation,
  ]);

  const send = useCallback(
    async (order: SpeakerOrder, wanted: QueueState) => {
      const modes = { repeat: wanted.repeat, shuffle: wanted.shuffle };
      const trackIds = wanted.items.map((item) => item.track.id);
      const startsMusic =
        order.type === 'cast' ||
        order.type === 'jump' ||
        order.type === 'radio';
      if (startsMusic) startedAtRef.current = Date.now();
      const deliver = async (id: string): Promise<UpnpRendererStatus> => {
        switch (order.type) {
          case 'radio':
            return sonoraApi.castToUpnpRenderer(id, {
              radioStationId: order.stationId,
              autoPlay: true,
            });
          case 'cast': {
            const result = await sonoraApi.castQueueToUpnpRenderer(id, {
              trackIds,
              startIndex: wanted.currentIndex,
              positionSec: order.positionSec,
              ...modes,
            });
            return result.status;
          }
          case 'update':
            return sonoraApi.updateUpnpRendererQueue(id, {
              trackIds,
              currentIndex: wanted.currentIndex,
              ...modes,
            });
          case 'jump':
            return sonoraApi.sendUpnpRendererCommand(id, {
              command: 'jump',
              index: order.index,
            });
          case 'mode':
            return sonoraApi.sendUpnpRendererCommand(id, {
              command: 'mode',
              ...modes,
            });
          case 'stop':
            return sonoraApi.sendUpnpRendererCommand(id, {
              command: 'stop',
            });
        }
      };
      const answer = await runOnSpeaker(
        async (id) => {
          const next = await deliver(id);
          revisionRef.current = next.queueRevision;
          return next;
        },
        startsMusic
          ? 'Der Lautsprecher hat die Musik nicht angenommen'
          : 'Der Lautsprecher reagiert nicht',
      );
      if (startsMusic) startedAtRef.current = Date.now();
      if (answer) return;
      // Ohne Musik am Lautsprecher bleibt der Player lieber hier, aber still.
      if (order.type === 'cast' || order.type === 'radio') {
        if (!isRemoteRef.current) return;
        dutyRef.current = { kind: 'none' };
        leave();
      }
    },
    [leave, runOnSpeaker],
  );

  // Jede Änderung am Player wird hier zum Auftrag für den Lautsprecher.
  useEffect(() => {
    if (!isRemote || isAdoptingRef.current) return;
    const cropped = cropQueueForSpeaker(queue);
    if (cropped !== queue) {
      setQueue(cropped);
      return;
    }
    const orders = planSpeakerOrders(dutyRef.current, {
      queue,
      stationId: station?.id ?? null,
      isPlaying,
      startSec: pendingSeekSecRef.current,
    });
    if (orders.length === 0) return;
    for (const order of orders) {
      if (order.type === 'radio') {
        dutyRef.current = { kind: 'radio', stationId: order.stationId };
        setClock(0, false);
      } else if (order.type === 'stop') {
        dutyRef.current = { kind: 'none' };
        revisionRef.current = null;
        setClock(pendingSeekSecRef.current ?? 0, false);
      } else {
        dutyRef.current = describeQueueDuty(queue);
        if (order.type === 'cast' || order.type === 'jump') {
          setClock(order.type === 'cast' ? order.positionSec : 0, false);
          pendingSeekSecRef.current = null;
        }
      }
      void send(order, queue);
    }
  }, [
    isPlaying,
    isRemote,
    pendingSeekSecRef,
    queue,
    send,
    setClock,
    setQueue,
    speaker,
    station,
  ]);

  // Und jede Meldung des Lautsprechers wird hier zum Zustand des Players.
  const handledAtRef = useRef(0);
  const applyReport = useCallback(
    (next: UpnpRendererStatus, atMs: number) => {
      const device = speakerRef.current;
      const duty = dutyRef.current;
      if (!device || isAdoptingRef.current) return;
      const giveUp = (reason: string) => {
        pendingSeekSecRef.current = stationRef.current ? null : readPosition();
        detach();
        isPlayingRef.current = false;
        setIsPlaying(false);
        pushToast(reason, 'info');
      };

      if (next.transportState === 'UNKNOWN') {
        missesRef.current += 1;
        if (missesRef.current >= LOST_AFTER_MISSES) {
          giveUp(`${device.friendlyName} antwortet nicht mehr`);
        }
        return;
      }
      missesRef.current = 0;
      events.current?.onSleepTimer(next.sleepMode, next.sleepRemainingSec);
      if (duty.kind === 'none') return;

      const isStarting = Date.now() - startedAtRef.current < START_GRACE_MS;
      if (duty.kind === 'queue') {
        const current = queueRef.current.items[queueRef.current.currentIndex];
        if (!next.queueRevision) {
          if (isStarting) return;
          const isStillOurs =
            isSpeakerBusy(next) &&
            current !== undefined &&
            (next.currentUri ?? '').includes(
              encodeURIComponent(current.track.id),
            );
          if (isStillOurs) {
            // Der Server wurde neu gestartet und kennt die Schlange nicht mehr.
            dutyRef.current = { kind: 'none' };
            pendingSeekSecRef.current = next.positionSec;
            setQueue({ ...queueRef.current });
            return;
          }
          giveUp(`${device.friendlyName} spielt jetzt etwas anderes`);
          return;
        }
        if (next.queueRevision !== revisionRef.current) {
          void adopt(device.id);
          return;
        }
        const index = next.queueIndex ?? queueRef.current.currentIndex;
        const before = queueRef.current;
        const hasMoved =
          index !== before.currentIndex && index < before.items.length;
        const upcoming = next.shuffle ? next.queueNextIndex : null;
        if (
          hasMoved ||
          next.repeat !== before.repeat ||
          next.shuffle !== before.shuffle ||
          upcoming !== (before.upcomingShuffleIndex ?? null)
        ) {
          const after: QueueState = {
            ...before,
            currentIndex: hasMoved ? index : before.currentIndex,
            repeat: next.repeat,
            shuffle: next.shuffle,
            upcomingShuffleIndex: upcoming,
          };
          if (hasMoved && current) events.current?.onTitleEnded(current);
          dutyRef.current = describeQueueDuty(after);
          queueRef.current = after;
          setQueue(after);
        }
        if (next.queueEnded && isPlayingRef.current && !isStarting) {
          if (current) events.current?.onTitleEnded(current);
          events.current?.onQueueEnded();
        }
      } else if (
        !isStarting &&
        next.transportState === 'PLAYING' &&
        next.radioStationId !== duty.stationId
      ) {
        giveUp(`${device.friendlyName} spielt jetzt etwas anderes`);
        return;
      }

      const isSilent =
        next.transportState === 'STOPPED' ||
        next.transportState === 'NO_MEDIA_PRESENT' ||
        next.transportState === 'PAUSED_PLAYBACK';
      if (isSilent && isStarting && isPlayingRef.current) return;
      if (next.transportState === 'PLAYING' || isSilent) {
        const plays = next.transportState === 'PLAYING';
        if (plays !== isPlayingRef.current) {
          isPlayingRef.current = plays;
          setIsPlaying(plays);
        }
      }
      clockRef.current = adjustSpeakerClock(clockRef.current, next, atMs);
    },
    [
      adopt,
      detach,
      events,
      isPlayingRef,
      pendingSeekSecRef,
      pushToast,
      queueRef,
      readPosition,
      setIsPlaying,
      setQueue,
    ],
  );
  useEffect(() => {
    if (!status || handledAtRef.current === statusAtMs) return;
    handledAtRef.current = statusAtMs;
    applyReport(status, statusAtMs);
  }, [applyReport, status, statusAtMs]);

  useEffect(() => {
    if (!isRemote) return undefined;
    const timer = window.setInterval(() => {
      if (!clockRef.current.isRunning) return;
      const seconds = readPosition();
      showPosition(seconds);
      events.current?.onTick(seconds);
    }, TICK_MS);
    return () => {
      window.clearInterval(timer);
    };
  }, [events, isRemote, readPosition, showPosition]);

  const play = useCallback(() => {
    isPlayingRef.current = true;
    setIsPlaying(true);
    if (dutyRef.current.kind === 'none') return;
    startedAtRef.current = Date.now();
    void runOnSpeaker(
      (id) => sonoraApi.sendUpnpRendererCommand(id, { command: 'play' }),
      'Der Lautsprecher reagiert nicht',
    );
  }, [isPlayingRef, runOnSpeaker, setIsPlaying]);

  const pause = useCallback(() => {
    isPlayingRef.current = false;
    setIsPlaying(false);
    startedAtRef.current = 0;
    setClock(readPosition(), false);
    if (dutyRef.current.kind === 'none') return;
    const command = dutyRef.current.kind === 'radio' ? 'stop' : 'pause';
    void runOnSpeaker(
      (id) => sonoraApi.sendUpnpRendererCommand(id, { command }),
      'Der Lautsprecher reagiert nicht',
    );
  }, [isPlayingRef, readPosition, runOnSpeaker, setClock, setIsPlaying]);

  const seek = useCallback(
    (seconds: number) => {
      setClock(seconds, clockRef.current.isRunning);
      if (dutyRef.current.kind === 'none') {
        pendingSeekSecRef.current = seconds;
        return;
      }
      void runOnSpeaker(
        (id) =>
          sonoraApi.sendUpnpRendererCommand(id, {
            command: 'seek',
            positionSec: Math.round(seconds),
          }),
        'Dieser Titel lässt sich am Lautsprecher nicht spulen',
      );
    },
    [pendingSeekSecRef, runOnSpeaker, setClock],
  );

  const volumePercent = status?.volume ?? 0;
  const isMuted = status?.muted ?? false;
  const toggleMute = useCallback(() => {
    if (speaker?.supportsMute) {
      void runOnSpeaker(
        (id) =>
          sonoraApi.sendUpnpRendererCommand(id, {
            command: 'mute',
            muted: !isMuted,
          }),
        'Der Lautsprecher reagiert nicht',
      );
      return;
    }
    if (volumePercent > 0) volumeBeforeMuteRef.current = volumePercent;
    setSpeakerVolume(volumePercent > 0 ? 0 : volumeBeforeMuteRef.current);
  }, [isMuted, runOnSpeaker, setSpeakerVolume, speaker, volumePercent]);

  return useMemo(
    () => ({
      speaker,
      isRemote,
      isRemoteRef,
      volumePercent,
      isMuted,
      readPosition,
      play,
      pause,
      seek,
      setVolume: setSpeakerVolume,
      toggleMute,
      setSleepTimer: sendSleepTimer,
      playOn,
      playHere,
      leave,
    }),
    [
      speaker,
      isRemote,
      volumePercent,
      isMuted,
      readPosition,
      play,
      pause,
      seek,
      setSpeakerVolume,
      toggleMute,
      sendSleepTimer,
      playOn,
      playHere,
      leave,
    ],
  );
}
