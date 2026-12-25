import {
  ConfigError,
  type UpnpRendererDevice,
  type UpnpRendererStatus,
} from '@sonora/core';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { sonoraApi, SonoraApiClientError } from '../../client.js';
import { useToast } from '../../design-system/components.js';
import { createLatestValueSender } from './remote-actions.js';

/** Musik aus einem Menü, die auf einem Lautsprecher starten soll. */
export interface PendingCastTarget {
  trackIds: string[];
  label: string;
}

/** Ergebnis der letzten Suche, steht direkt bei der Geräteliste. */
export type ScanOutcome = 'none' | 'found' | null;

interface UpnpCastContextValue {
  renderers: UpnpRendererDevice[];
  /** Die Liste ist mindestens einmal angekommen. */
  isReady: boolean;
  /** Der verbundene Lautsprecher, null = die Musik spielt auf diesem Gerät. */
  speaker: UpnpRendererDevice | null;
  status: UpnpRendererStatus | null;
  /** Zeitpunkt der letzten Meldung, für die laufende Zeitanzeige. */
  statusAtMs: number;
  isDrawerOpen: boolean;
  pendingTarget: PendingCastTarget | null;
  isBusy: boolean;
  isScanning: boolean;
  scanOutcome: ScanOutcome;
  openCastDrawer: (target?: PendingCastTarget | null) => void;
  closeCastDrawer: () => void;
  discoverRenderers: () => Promise<void>;
  registerRenderer: (descriptionUrl: string) => Promise<boolean>;
  /** Nur die Leitung. Was mit der Musik geschieht, entscheidet der Player. */
  attachSpeaker: (device: UpnpRendererDevice) => void;
  detachSpeaker: () => void;
  /** Verbindung vom letzten Besuch. */
  readLastSpeakerId: () => string | null;
  /** Führt Aufträge nacheinander aus. Ergebnis null = hat nicht geklappt. */
  runOnSpeaker: (
    order: (rendererId: string) => Promise<UpnpRendererStatus>,
    failure: string,
  ) => Promise<UpnpRendererStatus | null>;
  setSpeakerVolume: (volume: number) => void;
  /** Sorgt dafür, dass die Geräteliste geladen ist. */
  watch: () => () => void;
}

const UpnpCastContext = createContext<UpnpCastContextValue | null>(null);

const STORAGE_KEY = 'sonora_connected_speaker_id';
const POLL_MS = 2000;
/** So lange gilt die eigene Lautstärke mehr als eine ältere Meldung. */
const VOLUME_HOLD_MS = 2500;

function rememberSpeaker(id: string | null): void {
  try {
    if (id) window.localStorage.setItem(STORAGE_KEY, id);
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ohne Speicher gilt die Verbindung bis zum Neuladen.
  }
}

function readLastSpeakerId(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

export function UpnpCastProvider({
  enabled,
  children,
}: {
  enabled: boolean;
  children: ReactNode;
}) {
  const { pushToast } = useToast();
  const [renderers, setRenderers] = useState<UpnpRendererDevice[]>([]);
  const [isReady, setIsReady] = useState(false);
  const [speaker, setSpeaker] = useState<UpnpRendererDevice | null>(null);
  const [status, setStatus] = useState<UpnpRendererStatus | null>(null);
  const [statusAtMs, setStatusAtMs] = useState(0);
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [pendingTarget, setPendingTarget] = useState<PendingCastTarget | null>(
    null,
  );
  const [isBusy, setIsBusy] = useState(false);
  const [ordersInFlight, setOrdersInFlight] = useState(0);
  const [isScanning, setIsScanning] = useState(false);
  const [scanOutcome, setScanOutcome] = useState<ScanOutcome>(null);
  const [watchers, setWatchers] = useState(0);
  const hasScannedRef = useRef(false);
  const volumeHoldRef = useRef(0);

  const speakerId = speaker?.id ?? null;
  const speakerIdRef = useRef<string | null>(null);
  // Meldungen, die vor einem Auftrag losgingen, zeigen einen alten Stand.
  const orderCountRef = useRef(0);
  const openOrdersRef = useRef(0);
  const orderChainRef = useRef<Promise<unknown>>(Promise.resolve());

  const report = useCallback(
    (error: unknown, fallback: string) => {
      pushToast(error instanceof Error ? error.message : fallback, 'danger');
    },
    [pushToast],
  );

  const applyStatus = useCallback((next: UpnpRendererStatus) => {
    if (next.rendererId !== speakerIdRef.current) return;
    setStatusAtMs(Date.now());
    setStatus((previous) =>
      previous && Date.now() < volumeHoldRef.current
        ? { ...next, volume: previous.volume }
        : next,
    );
  }, []);

  const discoverRenderers = useCallback(async () => {
    hasScannedRef.current = true;
    setIsScanning(true);
    setScanOutcome(null);
    try {
      const result = await sonoraApi.discoverUpnpRenderers();
      setRenderers(result.renderers);
      setScanOutcome(result.renderers.length > 0 ? 'found' : 'none');
    } catch (error) {
      report(error, 'Die Suche hat nicht geklappt');
    } finally {
      setIsScanning(false);
    }
  }, [report]);

  const isWatched = isDrawerOpen || watchers > 0;

  // Beim ersten Hinsehen einmal suchen, wenn der Server noch kein Gerät kennt.
  useEffect(() => {
    if (!enabled) return undefined;
    let isGone = false;
    sonoraApi.listUpnpRenderers().then(
      (result) => {
        if (isGone) return;
        setRenderers(result.renderers);
        setIsReady(true);
        if (
          isWatched &&
          result.renderers.length === 0 &&
          !hasScannedRef.current
        ) {
          void discoverRenderers();
        }
      },
      () => {
        if (!isGone) setIsReady(true);
      },
    );
    return () => {
      isGone = true;
    };
  }, [enabled, isWatched, discoverRenderers]);

  useEffect(() => {
    if (!enabled || !speakerId) return undefined;
    let isGone = false;
    let hasSearchedAgain = false;
    const load = () => {
      if (document.hidden || openOrdersRef.current > 0) return;
      const askedAt = orderCountRef.current;
      sonoraApi.getUpnpRendererStatus(speakerId).then(
        (next) => {
          if (!isGone && askedAt === orderCountRef.current) applyStatus(next);
        },
        (error: unknown) => {
          if (isGone) return;
          // Nach einem Neustart kennt der Server seine Geräte nicht mehr. Eine
          // Suche genügt meist, sonst gilt die Verbindung bald als verloren.
          const isForgotten =
            error instanceof SonoraApiClientError && error.statusCode === 404;
          if (isForgotten && !hasSearchedAgain) {
            hasSearchedAgain = true;
            void sonoraApi.discoverUpnpRenderers().catch(() => undefined);
          }
          setStatusAtMs(Date.now());
          setStatus((previous) =>
            previous ? { ...previous, transportState: 'UNKNOWN' } : previous,
          );
        },
      );
    };
    load();
    const timer = window.setInterval(load, POLL_MS);
    document.addEventListener('visibilitychange', load);
    return () => {
      isGone = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', load);
    };
  }, [enabled, speakerId, applyStatus]);

  const watch = useCallback(() => {
    setWatchers((count) => count + 1);
    return () => {
      setWatchers((count) => count - 1);
    };
  }, []);

  const attachSpeaker = useCallback((device: UpnpRendererDevice) => {
    speakerIdRef.current = device.id;
    volumeHoldRef.current = 0;
    setStatus(null);
    setSpeaker(device);
    rememberSpeaker(device.id);
  }, []);

  const detachSpeaker = useCallback(() => {
    speakerIdRef.current = null;
    setStatus(null);
    setSpeaker(null);
    rememberSpeaker(null);
  }, []);

  const runOnSpeaker = useCallback(
    (
      order: (rendererId: string) => Promise<UpnpRendererStatus>,
      failure: string,
    ): Promise<UpnpRendererStatus | null> => {
      const rendererId = speakerIdRef.current;
      if (!rendererId) return Promise.resolve(null);
      orderCountRef.current += 1;
      openOrdersRef.current += 1;
      setOrdersInFlight(openOrdersRef.current);
      const run = async () => {
        try {
          const next = await order(rendererId);
          // Nur der letzte Auftrag zeigt den Stand, der gilt.
          if (openOrdersRef.current === 1) applyStatus(next);
          return next;
        } catch (error) {
          report(error, failure);
          return null;
        } finally {
          orderCountRef.current += 1;
          openOrdersRef.current -= 1;
          setOrdersInFlight(openOrdersRef.current);
        }
      };
      const result = orderChainRef.current.then(run);
      orderChainRef.current = result;
      return result;
    },
    [applyStatus, report],
  );

  const openCastDrawer = useCallback((target?: PendingCastTarget | null) => {
    setPendingTarget(target ?? null);
    setIsDrawerOpen(true);
  }, []);

  const closeCastDrawer = useCallback(() => {
    setIsDrawerOpen(false);
    setPendingTarget(null);
  }, []);

  const registerRenderer = useCallback(
    async (descriptionUrl: string) => {
      setIsBusy(true);
      try {
        const { renderer } =
          await sonoraApi.registerUpnpRenderer(descriptionUrl);
        setRenderers((previous) => [
          renderer,
          ...previous.filter((item) => item.id !== renderer.id),
        ]);
        return true;
      } catch (error) {
        report(error, 'Unter dieser Adresse meldet sich kein Lautsprecher');
        return false;
      } finally {
        setIsBusy(false);
      }
    },
    [report],
  );

  // Die Lautstärke geht eigene Wege: Sie blockiert keine Tasten, und solange
  // eine Anfrage läuft, wird nur der neueste Wert nachgeschickt.
  const volumeSender = useMemo(
    () =>
      speakerId
        ? createLatestValueSender<number>(
            async (volume) => {
              await sonoraApi.sendUpnpRendererCommand(speakerId, {
                command: 'volume',
                volume,
              });
            },
            (error) => {
              volumeHoldRef.current = 0;
              report(error, 'Die Lautstärke wurde nicht übernommen');
            },
          )
        : null,
    [speakerId, report],
  );

  const setSpeakerVolume = useCallback(
    (volume: number) => {
      volumeHoldRef.current = Date.now() + VOLUME_HOLD_MS;
      setStatus((previous) =>
        previous ? { ...previous, volume, muted: false } : previous,
      );
      volumeSender?.push(volume);
    },
    [volumeSender],
  );

  const value = useMemo<UpnpCastContextValue>(
    () => ({
      renderers,
      isReady,
      speaker,
      status,
      statusAtMs,
      isDrawerOpen,
      pendingTarget,
      isBusy: isBusy || ordersInFlight > 0,
      isScanning,
      scanOutcome,
      openCastDrawer,
      closeCastDrawer,
      discoverRenderers,
      registerRenderer,
      attachSpeaker,
      detachSpeaker,
      readLastSpeakerId,
      runOnSpeaker,
      setSpeakerVolume,
      watch,
    }),
    [
      renderers,
      isReady,
      speaker,
      status,
      statusAtMs,
      isDrawerOpen,
      pendingTarget,
      isBusy,
      ordersInFlight,
      isScanning,
      scanOutcome,
      openCastDrawer,
      closeCastDrawer,
      discoverRenderers,
      registerRenderer,
      attachSpeaker,
      detachSpeaker,
      runOnSpeaker,
      setSpeakerVolume,
      watch,
    ],
  );

  return (
    <UpnpCastContext.Provider value={value}>
      {children}
    </UpnpCastContext.Provider>
  );
}

export function useUpnpCast(): UpnpCastContextValue {
  const value = useContext(UpnpCastContext);
  if (!value) {
    throw new ConfigError('useUpnpCast braucht einen UpnpCastProvider');
  }
  return value;
}
