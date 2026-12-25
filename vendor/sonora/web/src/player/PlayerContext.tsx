import {
  type AudioEffectPresetDefinition,
  BUILT_IN_TEN_BAND_EQ_PRESETS,
  type BuiltInAudioPresetId,
  ConfigError,
  type CustomAudioPreset,
  type InternetRadioStation,
  calculateJamDriftCorrection,
  clampNumberToRange,
  getBuiltInAudioPresetEntry,
  type JamDriftCorrectionResult,
  normalizeAudioPresetDefinition,
  type TenBandEqState,
  type Track,
  type TrackAudioFeatures,
  type TrackLyrics,
  type UpnpRendererDevice,
} from '@sonora/core';
import { AnimatePresence } from 'motion/react';
import {
  createContext,
  Fragment,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { flushSync } from 'react-dom';
import { sonoraApi } from '../client.js';
import { useToast } from '../design-system/components.js';
import { clampSliderValue } from '../design-system/theme.js';
import {
  type ExtractedCoverPalette,
  extractPaletteFromImageUrl,
  getFallbackCoverPalette,
} from '../features/player/cover-colors.js';
import { FullscreenPlayer } from '../features/player/FullscreenPlayer.js';
import type { PendingCastTarget } from '../features/remote/UpnpCastContext.js';
import { SignalPathSheet } from '../features/player/SignalPathSheet.js';
import {
  type EqPresetCategory,
  type FullscreenStageTab,
  resolveFullscreenStageLayout,
  type SleepTimerMode,
  type SleepTimerOption,
} from '../features/player/types.js';
import {
  loadAutomixEnabled,
  loadCrossfadeSeconds,
  loadPlayerPrefs,
  saveAutomixEnabled,
  saveCrossfadeSeconds,
  savePlayerPrefs,
} from '../prefs.js';
import {
  type AutomixPlan,
  type AutomixTrackInfo,
  computeBeatAlignedStart,
  planAutomixTransition,
} from './automix.js';
import {
  applyMediaElementSpeedAndPitch,
  computeEqualPowerGains,
  DEFAULT_TEN_BAND_EQ_STATE,
  detectAudioPlatformCapabilities,
  mapInteractiveEqDragToParameters,
  type ReplayGainMode,
  type ResolvedAudioGraphSpec,
  resolveEffectiveGraphSpec,
  resolveInteractiveEqNode,
  WebAudioEffectsController,
} from './effects-engine.js';
import { findOfflineStreamUrl } from './offline-cache.js';
import { useDirectSound } from './useDirectSound.js';
import { useStreamGuard } from './stream-guard.js';
import {
  advanceQueueTrack,
  computeNextShuffleIndex,
  createEmptyQueueState,
  cycleRepeatMode,
  enqueueTrack,
  getCurrentQueueItem,
  moveQueueItem,
  peekNextQueueItem,
  playNextInQueue,
  type QueueItem,
  type QueueState,
  removeQueueItem,
  setQueueShuffle,
  setQueueTracks,
  type StreamFormatProfile,
} from './queue.js';
import type { JamPlaybackRemote } from './jam-remote.js';
import { type SpeakerEvents, useSpeakerLink } from './useSpeakerLink.js';

export {
  type EqPresetCategory,
  type ExtractedCoverPalette,
  type FullscreenStageTab,
  resolveFullscreenStageLayout,
  type SleepTimerMode,
  type SleepTimerOption,
};

export interface PlayerContextValue {
  queue: QueueState;
  currentItem: QueueItem | null;
  activeRadioStation: InternetRadioStation | null;
  isPlaying: boolean;
  /** Reads the live playback position without subscribing to per-tick updates. */
  getPositionSec: () => number;
  volumePercent: number;
  isMuted: boolean;
  streamFormat: StreamFormatProfile;
  replayGainEnabled: boolean;
  replayGainMode: ReplayGainMode;
  setReplayGainMode: (mode: ReplayGainMode) => void;
  replayGainPreampDb: number;
  setReplayGainPreampDb: (db: number) => void;
  playbackSpeed: number;
  setPlaybackSpeed: (speed: number) => void;
  tenBandEq: TenBandEqState;
  setTenBandEq: (
    next: TenBandEqState | ((prev: TenBandEqState) => TenBandEqState),
  ) => void;
  applyTenBandEqPreset: (presetId: string) => void;
  crossfadeSeconds: number;
  setCrossfadeSeconds: (seconds: number) => void;
  /** DJ-style Automix: measured, tempo-matched transitions instead of the fixed crossfade. */
  automixEnabled: boolean;
  setAutomixEnabled: (enabled: boolean) => void;
  sleepTimerMode: SleepTimerMode;
  sleepTimerRemainingSec: number | null;
  setSleepTimer: (option: SleepTimerOption) => void;
  coverPalette: ExtractedCoverPalette;
  isPlayerSheetOpen: boolean;
  setPlayerSheetOpen: (open: boolean) => void;
  openFullscreenAtTab: (tab: FullscreenStageTab) => void;
  isSignalPathOpen: boolean;
  setSignalPathOpen: (open: boolean) => void;
  playTrack: (
    track: Track,
    meta?: { artistCredit?: string; albumTitle?: string },
  ) => void;
  playTrackAtPosition: (
    track: Track,
    positionMs: number,
    meta?: { artistCredit?: string; albumTitle?: string },
  ) => void;
  playTrackList: (
    tracks: Track[],
    startIndex?: number,
    metaByTrackId?: Record<
      string,
      { artistCredit?: string; albumTitle?: string }
    >,
  ) => void;
  playRadioStation: (station: InternetRadioStation) => void;
  stopRadio: () => void;
  enqueue: (
    track: Track,
    meta?: { artistCredit?: string; albumTitle?: string },
  ) => void;
  enqueueMany: (
    tracks: Track[],
    metaByTrackId?: Record<
      string,
      { artistCredit?: string; albumTitle?: string }
    >,
  ) => void;
  playNext: (
    track: Track,
    meta?: { artistCredit?: string; albumTitle?: string },
  ) => void;
  togglePlayPause: () => void;
  nextTrack: () => void;
  prevTrack: () => void;
  seekToSeconds: (seconds: number) => void;
  setVolumePercent: (percent: number) => void;
  toggleMute: () => void;
  selectQueueIndex: (index: number) => void;
  removeFromQueue: (queueItemId: string) => void;
  moveInQueue: (fromIndex: number, toIndex: number) => void;
  clearQueue: () => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  setStreamFormat: (format: StreamFormatProfile) => void;
  setReplayGainEnabled: (enabled: boolean) => void;
  activePreset: AudioEffectPresetDefinition;
  activeCustomPresetId: string | null;
  effectIntensityPercent: number;
  isEffectBypassed: boolean;
  resolvedEffectSpec: ResolvedAudioGraphSpec;
  customPresets: CustomAudioPreset[];
  selectBuiltInPreset: (presetId: BuiltInAudioPresetId) => void;
  selectCustomPreset: (customPreset: CustomAudioPreset) => void;
  updatePresetParameter: (key: string, value: number) => void;
  /** Leiht sich den Klang aus. Die Rückgabe stellt den vorherigen wieder her. */
  borrowSound: (definition: AudioEffectPresetDefinition) => () => void;
  resetPresetParameters: () => void;
  setEffectIntensityPercent: (percent: number) => void;
  toggleEffectBypass: () => void;
  sampleSpectrumBars: (barCount?: number) => Float32Array;
  syncFromJamState: (params: {
    tracks: Track[];
    currentIndex: number;
    isPlaying: boolean;
    serverPositionMs: number;
    elapsedSinceReceiptMs: number;
    playbackRate: number;
    forceSeek?: boolean;
  }) => JamDriftCorrectionResult | null;
  /** Leitet die Bedienung an die laufende Party, bis eigene Musik startet. */
  setJamRemote: (remote: JamPlaybackRemote | null) => void;
  /** Der verbundene Lautsprecher, null = dieses Gerät spielt selbst. */
  speaker: UpnpRendererDevice | null;
  playOn: (
    device: UpnpRendererDevice,
    target?: PendingCastTarget | null,
  ) => Promise<void>;
  playHere: () => void;
}

const PlayerContext = createContext<PlayerContextValue | null>(null);

export interface PlayerTimeValue {
  positionSec: number;
  durationSec: number;
  sleepTimerRemainingSec: number | null;
}

const PlayerTimeContext = createContext<PlayerTimeValue>({
  positionSec: 0,
  durationSec: 0,
  sleepTimerRemainingSec: null,
});

/** Subscribes to the per-tick playback clock; use only in components that render progress. */
export function usePlayerTime(): PlayerTimeValue {
  return useContext(PlayerTimeContext);
}

export function usePlayer(): PlayerContextValue {
  const ctx = useContext(PlayerContext);
  if (!ctx) {
    throw new ConfigError('usePlayer must be used within a PlayerProvider');
  }
  return ctx;
}

export interface PlayerProviderProps {
  children: ReactNode;
  favoriteTrackIds: Set<string>;
  onToggleFavoriteTrack: (trackId: string) => void;
  onHistoryRecorded?: () => void;
  /** Opens the album page (title link in the player); the player sheet closes first. */
  onOpenAlbum?: (albumId: string) => void;
  /** Opens the artist page (artist link in the player); the player sheet closes first. */
  onOpenArtist?: (artistId: string) => void;
}

/** 80 steps × 100 ms: the tempo match returns to normal speed over ~8 s. */
const AUTOMIX_GLIDE_STEPS = 80;

export function PlayerProvider({
  children,
  favoriteTrackIds,
  onToggleFavoriteTrack,
  onHistoryRecorded,
  onOpenAlbum,
  onOpenArtist,
}: PlayerProviderProps) {
  const { pushToast } = useToast();
  const deck0Ref = useRef<HTMLAudioElement | null>(null);
  const deck1Ref = useRef<HTMLAudioElement | null>(null);
  const activeDeckIndexRef = useRef<0 | 1>(0);
  const deckLoadedKeysRef = useRef<[string | null, string | null]>([
    null,
    null,
  ]);
  const crossfadeInProgressRef = useRef(false);
  const crossfadeTimerRef = useRef<number | null>(null);
  const crossfadeRafRef = useRef<number | null>(null);

  const effectsControllerRef = useRef<WebAudioEffectsController | null>(null);
  if (!effectsControllerRef.current) {
    effectsControllerRef.current = new WebAudioEffectsController();
  }

  const scrobbledQueueItemIdRef = useRef<string | null>(null);
  const playingNowQueueItemIdRef = useRef<string | null>(null);
  const activeLyricLineRef = useRef<HTMLButtonElement | null>(null);

  const [queue, setQueue] = useState<QueueState>(() => createEmptyQueueState());
  const queueRef = useRef<QueueState>(queue);
  useEffect(() => {
    queueRef.current = queue;
  }, [queue]);

  const [activeRadioStation, setActiveRadioStation] =
    useState<InternetRadioStation | null>(null);
  const activeRadioStationRef = useRef<InternetRadioStation | null>(
    activeRadioStation,
  );
  activeRadioStationRef.current = activeRadioStation;

  const [isPlaying, setIsPlaying] = useState(false);
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;
  const fallbackTranscodeAttemptedRef = useRef<string | null>(null);
  const activeDeckReadyRef = useRef(false);
  const [activeDeckReadyVersion, setActiveDeckReadyVersion] = useState(0);
  const [positionSec, setPositionSecState] = useState(0);
  const [lyricsPositionMs, setLyricsPositionMs] = useState(0);
  const [durationSec, setDurationSec] = useState(0);
  const positionSecRef = useRef(0);
  const needsLyricsRef = useRef(false);
  const durationSecRef = useRef(0);
  const pendingSeekSecRef = useRef<number | null>(null);
  const playRequestGenRef = useRef(0);
  const hasHydratedPlayerStateRef = useRef(false);
  const queueStartedByUserRef = useRef(false);
  const jamSyncActiveRef = useRef(false);
  const jamRemoteRef = useRef<JamPlaybackRemote | null>(null);
  const setJamRemote = useCallback((remote: JamPlaybackRemote | null) => {
    jamRemoteRef.current = remote;
    if (!remote) jamSyncActiveRef.current = false;
  }, []);
  const activeJamRemote = useCallback(
    () => (jamSyncActiveRef.current ? jamRemoteRef.current : null),
    [],
  );
  const leaveJamSync = useCallback(() => {
    if (!jamSyncActiveRef.current) return;
    jamSyncActiveRef.current = false;
    jamRemoteRef.current?.onDetach();
  }, []);
  const lastProgressSavedAtRef = useRef(0);
  const lastSavedPlayerStateSigRef = useRef('');

  const setPositionSec = useCallback((seconds: number) => {
    positionSecRef.current = seconds;
    setPositionSecState(seconds);
  }, []);

  useEffect(() => {
    durationSecRef.current = durationSec;
  }, [durationSec]);

  const getDeckElement = useCallback(
    (index: 0 | 1): HTMLAudioElement | null =>
      index === 0 ? deck0Ref.current : deck1Ref.current,
    [],
  );

  const getActiveAudioElement = useCallback(
    (): HTMLAudioElement | null => getDeckElement(activeDeckIndexRef.current),
    [getDeckElement],
  );

  const getStandbyDeckIndex = useCallback(
    (active: 0 | 1 = activeDeckIndexRef.current): 0 | 1 =>
      active === 0 ? 1 : 0,
    [],
  );

  const safePlayElement = useCallback(
    (
      el: HTMLAudioElement,
      opts?: { onNonAbortError?: (err: unknown) => void },
    ): Promise<boolean> => {
      playRequestGenRef.current += 1;
      const gen = playRequestGenRef.current;
      return el
        .play()
        .then(() => true)
        .catch((err: unknown) => {
          const isAbort =
            err instanceof DOMException && err.name === 'AbortError';
          if (isAbort || gen !== playRequestGenRef.current) {
            return false;
          }
          // Ladefehler behandelt onError, dort läuft auch der neue Versuch.
          if (el.error && !opts?.onNonAbortError) return false;
          if (opts?.onNonAbortError) {
            opts.onNonAbortError(err);
          } else {
            setIsPlaying(false);
          }
          return false;
        });
    },
    [],
  );

  const readLocalPosition = useCallback(() => {
    // Vor dem ersten Laden steht die gemerkte Stelle noch nicht im Element.
    if (pendingSeekSecRef.current !== null) return pendingSeekSecRef.current;
    const audio = getActiveAudioElement();
    return audio ? audio.currentTime : positionSecRef.current;
  }, [getActiveAudioElement]);
  const showSpeakerPosition = useCallback(
    (seconds: number) => {
      setPositionSec(Math.floor(seconds));
      if (needsLyricsRef.current) {
        setLyricsPositionMs(Math.round(seconds * 1000));
      }
    },
    [setPositionSec],
  );
  const setStation = useCallback((station: InternetRadioStation | null) => {
    activeRadioStationRef.current = station;
    setActiveRadioStation(station);
  }, []);
  const speakerEventsRef = useRef<SpeakerEvents | null>(null);
  const link = useSpeakerLink({
    queue,
    setQueue,
    queueRef,
    station: activeRadioStation,
    setStation,
    isPlaying,
    setIsPlaying,
    isPlayingRef,
    pendingSeekSecRef,
    showPosition: showSpeakerPosition,
    readLocalPosition,
    events: speakerEventsRef,
  });
  const { isRemote, isRemoteRef } = link;

  const getPositionSec = useCallback(
    () => (isRemoteRef.current ? link.readPosition() : readLocalPosition()),
    [isRemoteRef, link, readLocalPosition],
  );

  const platformCaps = useMemo(() => detectAudioPlatformCapabilities(), []);
  const [initialPrefs] = useState(() => loadPlayerPrefs());
  // Auf iPhones gelten nur die Tasten am Gerät. Ein alter Wert von anderswo
  // würde die Musik dort stumm machen, ohne dass ein Regler zu sehen ist.
  const [volumePercent, setVolumeState] = useState(
    platformCaps.isIosWebKit ? 100 : initialPrefs.volumePercent,
  );
  const [isMuted, setIsMuted] = useState(
    !platformCaps.isIosWebKit && initialPrefs.isMuted,
  );
  const [streamFormat, setStreamFormat] = useState<StreamFormatProfile>(
    initialPrefs.streamFormat,
  );
  const [replayGainEnabled, setReplayGainEnabledState] = useState(
    initialPrefs.replayGainEnabled,
  );
  const [replayGainMode, setReplayGainModeState] = useState<ReplayGainMode>(
    initialPrefs.replayGainEnabled ? 'track' : 'off',
  );
  const [replayGainPreampDb, setReplayGainPreampDbState] = useState(0);
  const [playbackSpeed, setPlaybackSpeedState] = useState(1.0);
  const [tenBandEq, setTenBandEqState] = useState<TenBandEqState>(
    DEFAULT_TEN_BAND_EQ_STATE,
  );
  const [crossfadeSeconds, setCrossfadeSecondsState] = useState(() =>
    loadCrossfadeSeconds(),
  );
  const [crossfadeVersion, setCrossfadeVersion] = useState(0);
  const [automixEnabled, setAutomixEnabledState] = useState(() =>
    loadAutomixEnabled(),
  );
  const automixEnabledRef = useRef(automixEnabled);
  /** Features (mix points, BPM, loudness) per track id; null = not available. */
  const automixFeaturesRef = useRef(
    new Map<string, TrackAudioFeatures | null>(),
  );
  const automixFetchesRef = useRef(new Set<string>());
  /** Tempo-matched rate of the incoming deck; re-applied after preset updates. */
  const automixRateRef = useRef<{ el: HTMLAudioElement; rate: number } | null>(
    null,
  );
  const automixGlideTimerRef = useRef<number | null>(null);

  const tenBandEqRef = useRef(tenBandEq);
  tenBandEqRef.current = tenBandEq;
  const replayGainModeRef = useRef(replayGainMode);
  replayGainModeRef.current = replayGainMode;

  const primeDspGraphOnGesture = useCallback(
    (willRequireGraph: boolean) => {
      const controller = effectsControllerRef.current;
      if (!controller) return;
      if (willRequireGraph && !controller.hasInitializedGraph()) {
        const activeEl = getActiveAudioElement();
        const standbyEl = getDeckElement(getStandbyDeckIndex());
        controller.attachMediaElements(activeEl, standbyEl);
        if (!crossfadeInProgressRef.current) {
          controller.setActiveMediaElement(activeEl, standbyEl);
        }
        if (activeEl && !crossfadeInProgressRef.current) {
          activeEl.volume = 1;
        }
        if (standbyEl && !crossfadeInProgressRef.current) {
          standbyEl.volume = 1;
        }
      }
      void controller.resumeOnGesture();
    },
    [getActiveAudioElement, getDeckElement, getStandbyDeckIndex],
  );

  const setReplayGainEnabled = useCallback(
    (enabled: boolean) => {
      if (enabled && !platformCaps.backgroundAudioContextRisk) {
        primeDspGraphOnGesture(true);
      } else {
        void effectsControllerRef.current?.resumeOnGesture();
      }
      setReplayGainEnabledState(enabled);
      setReplayGainModeState(enabled ? 'track' : 'off');
    },
    [platformCaps.backgroundAudioContextRisk, primeDspGraphOnGesture],
  );

  const setReplayGainMode = useCallback(
    (mode: ReplayGainMode) => {
      if (mode !== 'off' && !platformCaps.backgroundAudioContextRisk) {
        primeDspGraphOnGesture(true);
      } else {
        void effectsControllerRef.current?.resumeOnGesture();
      }
      setReplayGainModeState(mode);
      setReplayGainEnabledState(mode !== 'off');
    },
    [platformCaps.backgroundAudioContextRisk, primeDspGraphOnGesture],
  );

  const setReplayGainPreampDb = useCallback(
    (db: number) => {
      const clamped = clampNumberToRange(db, -12, 12, 0);
      if (
        !platformCaps.backgroundAudioContextRisk &&
        replayGainModeRef.current !== 'off' &&
        Math.abs(clamped) > 0.01
      ) {
        primeDspGraphOnGesture(true);
      }
      setReplayGainPreampDbState(clamped);
    },
    [platformCaps.backgroundAudioContextRisk, primeDspGraphOnGesture],
  );

  const setPlaybackSpeed = useCallback((speed: number) => {
    setPlaybackSpeedState(clampNumberToRange(speed, 0.5, 2.0, 1.0));
  }, []);

  const setTenBandEq = useCallback(
    (next: TenBandEqState | ((prev: TenBandEqState) => TenBandEqState)) => {
      const resolved =
        typeof next === 'function' ? next(tenBandEqRef.current) : next;
      tenBandEqRef.current = resolved;
      if (resolved.enabled) {
        primeDspGraphOnGesture(true);
      } else {
        void effectsControllerRef.current?.resumeOnGesture();
      }
      setTenBandEqState(resolved);
    },
    [primeDspGraphOnGesture],
  );

  const applyTenBandEqPreset = useCallback(
    (presetId: string) => {
      const found = BUILT_IN_TEN_BAND_EQ_PRESETS.find((p) => p.id === presetId);
      if (!found) return;
      const nextEq: TenBandEqState = {
        enabled: found.id !== 'flat',
        preampDb: found.preampDb,
        bands: [...found.bands],
      };
      tenBandEqRef.current = nextEq;
      primeDspGraphOnGesture(nextEq.enabled);
      setTenBandEqState(nextEq);
    },
    [primeDspGraphOnGesture],
  );

  const volumePercentRef = useRef(volumePercent);
  const isMutedRef = useRef(isMuted);
  const streamFormatRef = useRef(streamFormat);
  const crossfadeSecondsRef = useRef(crossfadeSeconds);

  useEffect(() => {
    volumePercentRef.current = volumePercent;
  }, [volumePercent]);

  useEffect(() => {
    isMutedRef.current = isMuted;
  }, [isMuted]);

  useEffect(() => {
    streamFormatRef.current = streamFormat;
  }, [streamFormat]);

  useEffect(() => {
    crossfadeSecondsRef.current = crossfadeSeconds;
  }, [crossfadeSeconds]);

  useEffect(() => {
    automixEnabledRef.current = automixEnabled;
    saveAutomixEnabled(automixEnabled);
  }, [automixEnabled]);

  useEffect(() => {
    savePlayerPrefs({
      volumePercent,
      isMuted,
      streamFormat,
      replayGainEnabled,
    });
  }, [volumePercent, isMuted, streamFormat, replayGainEnabled]);

  useEffect(() => {
    saveCrossfadeSeconds(crossfadeSeconds);
  }, [crossfadeSeconds]);

  const setCrossfadeSeconds = useCallback((seconds: number) => {
    setCrossfadeSecondsState(clampSliderValue(Math.round(seconds), 0, 8));
  }, []);

  const setAutomixEnabled = useCallback((enabled: boolean) => {
    setAutomixEnabledState(enabled);
  }, []);

  // Sleep Timer state (snapshot in PlayerContext, live countdown in PlayerTimeContext)
  const [sleepTimerMode, setSleepTimerMode] = useState<SleepTimerMode>('off');
  const [sleepTimerEndsAtMs, setSleepTimerEndsAtMs] = useState<number | null>(
    null,
  );
  const [sleepTimerSnapshotSec, setSleepTimerSnapshotSec] = useState<
    number | null
  >(null);
  const [sleepTimerRemainingSec, setSleepTimerRemainingSec] = useState<
    number | null
  >(null);
  const sleepTimerModeRef = useRef<SleepTimerMode>(sleepTimerMode);
  useEffect(() => {
    sleepTimerModeRef.current = sleepTimerMode;
  }, [sleepTimerMode]);

  const [isPlayerSheetOpen, setPlayerSheetOpen] = useState(false);
  const [isRunOut, setIsRunOut] = useState(false);
  const [sheetTab, setSheetTab] = useState<FullscreenStageTab>('now-playing');
  const [isSignalPathOpen, setSignalPathOpen] = useState(false);
  const [trackLyrics, setTrackLyrics] = useState<TrackLyrics | null>(null);
  const [lyricsOffsetMs, setLyricsOffsetMs] = useState(0);
  const [isLoadingLyrics, setIsLoadingLyrics] = useState(false);
  const loadedLyricsTrackIdRef = useRef<string | null>(null);
  const lyricsRequestIdRef = useRef(0);

  const openFullscreenAtTab = useCallback((tab: FullscreenStageTab) => {
    setSheetTab(tab);
    setPlayerSheetOpen(true);
  }, []);

  // Real-time Web Audio Effect Preset State
  const [activePreset, setActivePreset] = useState<AudioEffectPresetDefinition>(
    () => getBuiltInAudioPresetEntry('off').defaultDefinition,
  );
  const [activeCustomPresetId, setActiveCustomPresetId] = useState<
    string | null
  >(null);
  const [effectIntensityPercent, setEffectIntensityPercentState] =
    useState(100);
  const [isEffectBypassed, setIsEffectBypassed] = useState(false);
  const effectIntensityPercentRef = useRef(effectIntensityPercent);
  effectIntensityPercentRef.current = effectIntensityPercent;
  const isEffectBypassedRef = useRef(isEffectBypassed);
  isEffectBypassedRef.current = isEffectBypassed;
  const [customPresets, setCustomPresets] = useState<CustomAudioPreset[]>([]);
  const [foregroundOnlyFallback] = useState(true);
  const [isBackgrounded, setIsBackgrounded] = useState(false);

  const currentItem = useMemo(() => getCurrentQueueItem(queue), [queue]);
  const nextItem = useMemo(() => peekNextQueueItem(queue), [queue]);
  const currentItemRef = useRef<QueueItem | null>(currentItem);
  useEffect(() => {
    currentItemRef.current = currentItem;
  }, [currentItem]);

  const [coverPalette, setCoverPalette] = useState<ExtractedCoverPalette>(() =>
    getFallbackCoverPalette('default'),
  );

  useEffect(() => {
    if (!currentItem) {
      setCoverPalette(getFallbackCoverPalette('default'));
      return;
    }

    const seed = `${currentItem.track.title}-${currentItem.albumTitle ?? currentItem.track.albumId ?? ''}`;
    const fallback = getFallbackCoverPalette(seed);
    setCoverPalette(fallback);

    if (!currentItem.track.coverArtPath) {
      return;
    }

    const abortController = new AbortController();
    const coverSrc = sonoraApi.getCoverUrl(currentItem.track.id, '128');
    void extractPaletteFromImageUrl(
      coverSrc,
      seed,
      abortController.signal,
    ).then((extracted) => {
      if (!abortController.signal.aborted) {
        setCoverPalette(extracted);
      }
    });

    return () => {
      abortController.abort();
    };
  }, [currentItem]);

  // Load user-saved custom audio presets on mount
  const refreshCustomPresets = useCallback(() => {
    void sonoraApi
      .listAudioPresets()
      .then((res) => {
        setCustomPresets(res.customPresets);
      })
      .catch(() => {
        // Ignore if unauthenticated during initial setup screen
      });
  }, []);

  useEffect(() => {
    refreshCustomPresets();
  }, [refreshCustomPresets]);

  // Monitor page visibility for iOS / background foreground-only fallback
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onVisibilityChange = () => {
      const hidden = document.visibilityState === 'hidden';
      setIsBackgrounded(hidden);
      const activeEl = getActiveAudioElement();
      if (!hidden && activeEl && !activeEl.paused) {
        void effectsControllerRef.current?.resumeOnGesture();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [getActiveAudioElement]);

  const effectiveBypass =
    isEffectBypassed ||
    isRemote ||
    (foregroundOnlyFallback &&
      isBackgrounded &&
      platformCaps.backgroundAudioContextRisk);

  // Pure graph specification (never mutates Web Audio nodes during render)
  const resolvedEffectSpec = useMemo<ResolvedAudioGraphSpec>(() => {
    return resolveEffectiveGraphSpec(activePreset, {
      intensity: clampSliderValue(effectIntensityPercent, 0, 100) / 100,
      bypass: effectiveBypass,
      masterVolume: clampSliderValue(volumePercent, 0, 100) / 100,
      muted: isMuted,
      playbackSpeed,
      tenBandEq,
      replayGain: {
        enabled: replayGainEnabled && replayGainMode !== 'off',
        mode: replayGainMode,
        preampDb: replayGainPreampDb,
        trackGainDb: currentItem?.track.replaygainTrackGain ?? null,
        trackPeak: currentItem?.track.replaygainTrackPeak ?? null,
        albumGainDb: currentItem?.track.replaygainAlbumGain ?? null,
        albumPeak: currentItem?.track.replaygainAlbumPeak ?? null,
      },
      disableReplayGainGraph: platformCaps.backgroundAudioContextRisk,
    });
  }, [
    activePreset,
    currentItem,
    effectIntensityPercent,
    effectiveBypass,
    isMuted,
    platformCaps.backgroundAudioContextRisk,
    playbackSpeed,
    replayGainEnabled,
    replayGainMode,
    replayGainPreampDb,
    tenBandEq,
    volumePercent,
  ]);

  const activePresetRef = useRef(activePreset);
  const resolvedEffectSpecRef = useRef(resolvedEffectSpec);
  activePresetRef.current = activePreset;
  resolvedEffectSpecRef.current = resolvedEffectSpec;

  const syncDeckVolumes = useCallback(() => {
    const ctxState = effectsControllerRef.current?.getAudioContextState();
    const activeEl = getActiveAudioElement();
    const standbyEl = getDeckElement(getStandbyDeckIndex());
    const outputGain = clampNumberToRange(
      resolvedEffectSpecRef.current.outputGainLinear,
      0,
      1,
      1,
    );

    if (activeEl) {
      if (!crossfadeInProgressRef.current) {
        activeEl.volume = ctxState === 'uninitialized' ? outputGain : 1;
      }
      activeEl.muted = isMutedRef.current;
    }
    if (standbyEl) {
      if (!crossfadeInProgressRef.current) {
        standbyEl.volume = ctxState === 'uninitialized' ? outputGain : 1;
      }
      standbyEl.muted = isMutedRef.current;
    }
  }, [getActiveAudioElement, getDeckElement, getStandbyDeckIndex]);

  useEffect(() => {
    syncDeckVolumes();
  }, [
    isMuted,
    resolvedEffectSpec.outputGainLinear,
    syncDeckVolumes,
    volumePercent,
  ]);

  const reapplyActiveEffectsToDecks = useCallback(() => {
    const controller = effectsControllerRef.current;
    if (!controller) return;
    const activeEl = getActiveAudioElement();
    const standbyIdx = getStandbyDeckIndex();
    const standbyEl = getDeckElement(standbyIdx);
    const requiresDspGraph =
      !resolvedEffectSpec.bypassed ||
      resolvedEffectSpec.tenBandEq.enabled ||
      (!platformCaps.backgroundAudioContextRisk &&
        Math.abs(resolvedEffectSpec.replayGainLinear - 1) > 0.005);
    if (requiresDspGraph || controller.hasInitializedGraph()) {
      controller.attachMediaElements(activeEl, standbyEl);
      if (!crossfadeInProgressRef.current) {
        controller.setActiveMediaElement(activeEl, standbyEl);
      }
    }
    controller.applyPreset(
      activePreset,
      {
        intensity: clampSliderValue(effectIntensityPercent, 0, 100) / 100,
        bypass: effectiveBypass,
        masterVolume: clampSliderValue(volumePercent, 0, 100) / 100,
        muted: isMuted,
        playbackSpeed,
        tenBandEq,
        replayGain: {
          enabled: replayGainEnabled && replayGainMode !== 'off',
          mode: replayGainMode,
          preampDb: replayGainPreampDb,
          trackGainDb: currentItem?.track.replaygainTrackGain ?? null,
          trackPeak: currentItem?.track.replaygainTrackPeak ?? null,
          albumGainDb: currentItem?.track.replaygainAlbumGain ?? null,
          albumPeak: currentItem?.track.replaygainAlbumPeak ?? null,
        },
        disableReplayGainGraph: platformCaps.backgroundAudioContextRisk,
      },
      [deck0Ref.current, deck1Ref.current],
    );
    const automixRate = automixRateRef.current;
    if (automixRate) {
      // Presets reset both decks' speed; keep the running tempo match.
      applyMediaElementSpeedAndPitch(automixRate.el, automixRate.rate, true);
    }
    syncDeckVolumes();
  }, [
    activePreset,
    currentItem,
    effectIntensityPercent,
    effectiveBypass,
    getActiveAudioElement,
    getDeckElement,
    getStandbyDeckIndex,
    isMuted,
    platformCaps.backgroundAudioContextRisk,
    playbackSpeed,
    replayGainEnabled,
    replayGainMode,
    replayGainPreampDb,
    resolvedEffectSpec.bypassed,
    resolvedEffectSpec.replayGainLinear,
    resolvedEffectSpec.tenBandEq.enabled,
    syncDeckVolumes,
    tenBandEq,
    volumePercent,
  ]);

  const reapplyActiveEffectsRef = useRef(reapplyActiveEffectsToDecks);
  reapplyActiveEffectsRef.current = reapplyActiveEffectsToDecks;

  // Lazily attach <audio> elements to WebAudioEffectsController only when DSP/EQ/ReplayGain is active.
  // Keeping <audio> uncaptured when effects are off guarantees reliable iOS Safari/PWA background playback.
  useEffect(() => {
    reapplyActiveEffectsToDecks();
  }, [reapplyActiveEffectsToDecks]);

  const stopAutomixGlide = useCallback((resetRate: boolean) => {
    if (automixGlideTimerRef.current !== null) {
      window.clearInterval(automixGlideTimerRef.current);
      automixGlideTimerRef.current = null;
    }
    const automixRate = automixRateRef.current;
    automixRateRef.current = null;
    if (resetRate && automixRate) {
      applyMediaElementSpeedAndPitch(
        automixRate.el,
        resolvedEffectSpecRef.current.playbackRate,
        resolvedEffectSpecRef.current.preservesPitch,
      );
    }
  }, []);

  const cancelActiveCrossfade = useCallback(() => {
    stopAutomixGlide(true);
    const hadCrossfade =
      crossfadeTimerRef.current !== null ||
      crossfadeRafRef.current !== null ||
      crossfadeInProgressRef.current;

    if (crossfadeTimerRef.current !== null) {
      window.clearTimeout(crossfadeTimerRef.current);
      crossfadeTimerRef.current = null;
    }
    if (crossfadeRafRef.current !== null) {
      window.cancelAnimationFrame(crossfadeRafRef.current);
      crossfadeRafRef.current = null;
    }

    const activeIdx = activeDeckIndexRef.current;
    const standbyIdx = activeIdx === 0 ? 1 : 0;
    const activeEl = getDeckElement(activeIdx);
    const standbyEl = getDeckElement(standbyIdx);

    if (standbyEl && hadCrossfade) {
      standbyEl.pause();
      standbyEl.removeAttribute('src');
      standbyEl.load();
      deckLoadedKeysRef.current[standbyIdx] = null;
    }
    effectsControllerRef.current?.setActiveMediaElement(activeEl, standbyEl);
    crossfadeInProgressRef.current = false;
    if (hadCrossfade) {
      setCrossfadeVersion((v) => v + 1);
    }
    syncDeckVolumes();
  }, [getDeckElement, stopAutomixGlide, syncDeckVolumes]);

  // Resume AudioContext on active playback; suspend after idle timeout when paused
  useEffect(() => {
    const controller = effectsControllerRef.current;
    if (!controller) return;
    controller.setPlaying(isPlaying);
    if (isPlaying) {
      void controller.resumeOnGesture();
    } else {
      controller.scheduleIdleSuspend(15000);
    }
  }, [isPlaying]);

  // Cleanup active crossfade timers / animation frames on unmount
  useEffect(() => {
    return () => {
      if (crossfadeTimerRef.current !== null) {
        window.clearTimeout(crossfadeTimerRef.current);
      }
      if (crossfadeRafRef.current !== null) {
        window.cancelAnimationFrame(crossfadeRafRef.current);
      }
      if (automixGlideTimerRef.current !== null) {
        window.clearInterval(automixGlideTimerRef.current);
      }
    };
  }, []);

  const buildTrackStreamUrl = useCallback(
    (
      trackId: string,
      format: StreamFormatProfile,
      trackMeta?: Pick<Track, 'codec' | 'filePath'>,
    ): string => {
      if (format === 'raw') {
        const isAppleWebKit =
          platformCaps.isIosWebKit ||
          (typeof navigator !== 'undefined' &&
            /AppleWebKit/i.test(navigator.userAgent) &&
            !/Chrome|Chromium|Edg|OPR|Firefox/i.test(navigator.userAgent));
        if (isAppleWebKit && trackMeta) {
          const codecLower = (trackMeta.codec ?? '').toLowerCase();
          const pathLower = trackMeta.filePath.toLowerCase();
          if (
            codecLower === 'vorbis' ||
            codecLower === 'opus' ||
            codecLower === 'wavpack' ||
            codecLower === 'dsd' ||
            /\.(ogg|opus|wv|dsf|dff|wma|ape)$/i.test(pathLower)
          ) {
            return sonoraApi.getStreamUrl(trackId, {
              format: 'aac',
              maxBitrate: 320,
            });
          }
        }
        return sonoraApi.getStreamUrl(trackId, {
          format: 'raw',
          maxBitrate: 9216,
        });
      }
      if (format === 'opus' && platformCaps.isIosWebKit) {
        return sonoraApi.getStreamUrl(trackId, {
          format: 'aac',
          maxBitrate: 320,
        });
      }
      const defaultBitrate = format === 'opus' ? 512 : 320;
      return sonoraApi.getStreamUrl(trackId, {
        format,
        maxBitrate: defaultBitrate,
      });
    },
    [platformCaps.isIosWebKit],
  );

  const prevQueueItemIdRef = useRef<string | null>(null);
  const prevStreamFormatRef = useRef<StreamFormatProfile>(streamFormat);

  // Sync active deck source ONLY when activeRadioStation, currentItem or streamFormat changes
  useEffect(() => {
    const activeIdx = activeDeckIndexRef.current;
    const audio = getDeckElement(activeIdx);
    if (!audio) return;

    const currentQueueItemId = currentItem?.queueItemId ?? null;
    const isSameTrackFormatChange =
      !activeRadioStation &&
      currentQueueItemId !== null &&
      prevQueueItemIdRef.current === currentQueueItemId &&
      prevStreamFormatRef.current !== streamFormat;
    prevQueueItemIdRef.current = currentQueueItemId;
    prevStreamFormatRef.current = streamFormat;

    if (isRemote) {
      // Der Lautsprecher spielt. Hier bleibt alles still und entladen.
      cancelActiveCrossfade();
      activeDeckReadyRef.current = false;
      deckLoadedKeysRef.current = [null, null];
      for (const deck of [deck0Ref.current, deck1Ref.current]) {
        if (deck?.getAttribute('src')) {
          deck.pause();
          deck.removeAttribute('src');
          deck.load();
        }
      }
      setDurationSec(
        currentItem && !activeRadioStation
          ? Math.max(1, Math.round(currentItem.track.durationMs / 1000))
          : 0,
      );
      return;
    }

    if (activeRadioStation) {
      cancelActiveCrossfade();
      activeDeckReadyRef.current = false;
      const standbyIdx = getStandbyDeckIndex(activeIdx);
      const standbyEl = getDeckElement(standbyIdx);
      if (standbyEl) {
        standbyEl.pause();
        standbyEl.removeAttribute('src');
        standbyEl.load();
        deckLoadedKeysRef.current[standbyIdx] = null;
      }

      if (!isPlayingRef.current) {
        return;
      }

      const radioUrl = sonoraApi.getRadioStreamUrl(activeRadioStation.id);
      const loadKey = `radio:${activeRadioStation.id}:${radioUrl}`;
      const targetHref =
        typeof window !== 'undefined'
          ? new URL(radioUrl, window.location.origin).href
          : radioUrl;

      if (
        deckLoadedKeysRef.current[activeIdx] !== loadKey ||
        audio.src !== targetHref
      ) {
        deckLoadedKeysRef.current[activeIdx] = loadKey;
        setPositionSec(0);
        setLyricsPositionMs(0);
        setDurationSec(0);
        audio.src = radioUrl;
        audio.load();
      }
      return;
    }

    if (!currentItem) {
      cancelActiveCrossfade();
      activeDeckReadyRef.current = false;
      deckLoadedKeysRef.current = [null, null];
      for (const deck of [deck0Ref.current, deck1Ref.current]) {
        if (deck) {
          deck.pause();
          deck.removeAttribute('src');
          deck.load();
        }
      }
      setPositionSec(0);
      setLyricsPositionMs(0);
      setDurationSec(0);
      setIsPlaying(false);
      return;
    }

    const fallbackDuration = Math.max(
      1,
      Math.round(currentItem.track.durationMs / 1000),
    );
    setDurationSec(fallbackDuration);

    const streamUrl = buildTrackStreamUrl(
      currentItem.track.id,
      streamFormat,
      currentItem.track,
    );
    const loadKey = `${currentItem.queueItemId}:${streamUrl}`;
    const targetHref =
      typeof window !== 'undefined'
        ? new URL(streamUrl, window.location.origin).href
        : streamUrl;

    if (
      deckLoadedKeysRef.current[activeIdx] !== loadKey ||
      audio.src !== targetHref
    ) {
      if (isSameTrackFormatChange && pendingSeekSecRef.current === null) {
        const resumeSec =
          Number.isFinite(audio.currentTime) && audio.currentTime > 0.5
            ? audio.currentTime
            : positionSecRef.current;
        if (resumeSec > 0.5) {
          pendingSeekSecRef.current = resumeSec;
        }
      }
      activeDeckReadyRef.current = false;
      deckLoadedKeysRef.current[activeIdx] = loadKey;
      const targetPosSec = pendingSeekSecRef.current ?? 0;
      setPositionSec(Math.floor(targetPosSec));
      setLyricsPositionMs(Math.round(targetPosSec * 1000));
      // Der gemerkte letzte Titel soll beim Start nicht gleich ganz laden:
      // Eine große Datei würde Coverbilder und Listen ausbremsen.
      audio.preload = isPlayingRef.current ? 'auto' : 'metadata';
      audio.src = streamUrl;
      audio.load();
    }
  }, [
    activeRadioStation,
    buildTrackStreamUrl,
    cancelActiveCrossfade,
    currentItem,
    getDeckElement,
    getStandbyDeckIndex,
    isRemote,
    setPositionSec,
    streamFormat,
  ]);

  // Sync play/pause on the active deck without resetting position
  useEffect(() => {
    const audio = getActiveAudioElement();
    if (isRemote || !audio || (!currentItem && !activeRadioStation)) return;

    if (isPlaying) {
      audio.preload = 'auto';
      if (audio.paused) {
        void safePlayElement(audio);
      }
    } else if (!audio.paused) {
      audio.pause();
    }
  }, [
    activeRadioStation,
    currentItem,
    getActiveAudioElement,
    isPlaying,
    isRemote,
    safePlayElement,
    streamFormat,
  ]);

  // Preload the predicted next track onto the standby deck only after the active deck has buffered enough
  useEffect(() => {
    if (crossfadeInProgressRef.current) return;
    const standbyIdx = getStandbyDeckIndex();
    const preload = getDeckElement(standbyIdx);
    if (!preload) return;

    if (
      isRemote ||
      activeRadioStation ||
      platformCaps.backgroundAudioContextRisk ||
      !nextItem ||
      queue.repeat === 'one' ||
      (currentItem && nextItem.queueItemId === currentItem.queueItemId)
    ) {
      deckLoadedKeysRef.current[standbyIdx] = null;
      preload.pause();
      preload.removeAttribute('src');
      preload.load();
      return;
    }

    if (!activeDeckReadyRef.current) {
      return;
    }

    const nextUrl = buildTrackStreamUrl(
      nextItem.track.id,
      streamFormat,
      nextItem.track,
    );
    const loadKey = `${nextItem.queueItemId}:${nextUrl}`;
    const targetHref =
      typeof window !== 'undefined'
        ? new URL(nextUrl, window.location.origin).href
        : nextUrl;

    if (
      deckLoadedKeysRef.current[standbyIdx] !== loadKey ||
      preload.src !== targetHref
    ) {
      deckLoadedKeysRef.current[standbyIdx] = loadKey;
      preload.src = nextUrl;
      preload.load();
    }
  }, [
    activeDeckReadyVersion,
    activeRadioStation,
    buildTrackStreamUrl,
    crossfadeVersion,
    currentItem,
    getDeckElement,
    getStandbyDeckIndex,
    isRemote,
    nextItem,
    platformCaps.backgroundAudioContextRisk,
    queue.repeat,
    streamFormat,
  ]);

  // Automix: fetch transition points of the current and the upcoming track early
  useEffect(() => {
    if (!automixEnabled || activeRadioStation) return;
    const cache = automixFeaturesRef.current;
    const pending = automixFetchesRef.current;
    for (const item of [currentItem, nextItem]) {
      const trackId = item?.track.id;
      if (!trackId || cache.has(trackId) || pending.has(trackId)) continue;
      pending.add(trackId);
      void sonoraApi
        .getTrackFeatures(trackId)
        .then(({ features }) => {
          cache.set(trackId, features);
        })
        .catch(() => {
          // Without analysis Automix still works with a plain timed transition.
          cache.set(trackId, null);
        })
        .finally(() => {
          pending.delete(trackId);
          // Bounded cache: keep the most recent entries only.
          if (cache.size > 200) {
            const oldest = cache.keys().next().value;
            if (oldest !== undefined) cache.delete(oldest);
          }
        });
    }
  }, [activeRadioStation, automixEnabled, currentItem, nextItem]);

  // Songtext wird gebraucht, wenn sein Tab offen ist oder die Karaoke-Bühne ihn zeigt.
  const needsLyrics =
    isPlayerSheetOpen &&
    (sheetTab === 'lyrics' ||
      (activePreset.presetId === 'mono-karaoke' &&
        !isEffectBypassed &&
        !isRemote));
  needsLyricsRef.current = needsLyrics;

  // Lazy-fetch synchronized/plain lyrics only while they are visible
  const loadCurrentTrackLyrics = useCallback(
    (trackId: string, refresh = false) => {
      const reqId = (lyricsRequestIdRef.current += 1);
      loadedLyricsTrackIdRef.current = trackId;
      setIsLoadingLyrics(true);
      void sonoraApi
        .getTrackLyrics(trackId, refresh)
        .then((res) => {
          if (lyricsRequestIdRef.current !== reqId) return;
          if (currentItemRef.current?.track.id !== trackId) return;
          setTrackLyrics(res.lyrics);
          if (!res.lyrics.searchPending) return;
          // Der Text steht schon da; mitlaufend wird er, sobald etwas gefunden ist.
          void sonoraApi
            .getTrackLyrics(trackId, true)
            .then(({ lyrics }) => {
              if (lyricsRequestIdRef.current !== reqId) return;
              if (lyrics.isSynced) setTrackLyrics(lyrics);
            })
            .catch(() => undefined);
        })
        .catch(() => {
          if (lyricsRequestIdRef.current !== reqId) return;
          if (currentItemRef.current?.track.id !== trackId) return;
          setTrackLyrics(null);
        })
        .finally(() => {
          if (lyricsRequestIdRef.current === reqId) {
            setIsLoadingLyrics(false);
          }
        });
    },
    [],
  );

  useEffect(() => {
    if (activeRadioStation || !currentItem) {
      lyricsRequestIdRef.current += 1;
      loadedLyricsTrackIdRef.current = null;
      setTrackLyrics(null);
      setIsLoadingLyrics(false);
      return;
    }
    if (loadedLyricsTrackIdRef.current !== currentItem.track.id) {
      setTrackLyrics(null);
      setLyricsOffsetMs(0);
    }
    if (!needsLyrics) {
      return;
    }
    if (loadedLyricsTrackIdRef.current === currentItem.track.id) {
      return;
    }
    loadCurrentTrackLyrics(currentItem.track.id, false);
  }, [activeRadioStation, currentItem, loadCurrentTrackLyrics, needsLyrics]);

  // Keep sub-second timing smooth while synced lyrics are visible
  useEffect(() => {
    if (!needsLyrics || activeRadioStation) {
      return;
    }
    const syncLyricsClock = () => {
      setLyricsPositionMs(Math.round(getPositionSec() * 1000));
    };
    syncLyricsClock();
    if (!isPlaying) return;
    const timer = window.setInterval(syncLyricsClock, 150);
    return () => {
      window.clearInterval(timer);
    };
  }, [activeRadioStation, getPositionSec, isPlaying, needsLyrics]);

  // Dispatch ListenBrainz playing_now notification once per queue item when playing
  useEffect(() => {
    if (activeRadioStation || !currentItem || !isPlaying) return;
    if (playingNowQueueItemIdRef.current === currentItem.queueItemId) return;
    playingNowQueueItemIdRef.current = currentItem.queueItemId;
    void sonoraApi.submitScrobblePlayingNow(currentItem.track.id).catch(() => {
      // Non-fatal if ListenBrainz is disabled or offline
    });
  }, [activeRadioStation, currentItem, isPlaying]);

  const adjustLyricsOffset = useCallback((deltaMs: number | 'reset') => {
    if (deltaMs === 'reset') {
      setLyricsOffsetMs(0);
      return;
    }
    setLyricsOffsetMs((prev) =>
      Math.max(-10_000, Math.min(10_000, prev + deltaMs)),
    );
  }, []);

  const activeLyricIndex = useMemo(() => {
    if (
      !trackLyrics ||
      !trackLyrics.isSynced ||
      trackLyrics.lines.length === 0
    ) {
      return -1;
    }
    const posMs = lyricsPositionMs + lyricsOffsetMs;
    let activeIdx = -1;
    for (let i = 0; i < trackLyrics.lines.length; i += 1) {
      const line = trackLyrics.lines[i];
      if (line && line.timeMs <= posMs) {
        activeIdx = i;
      } else {
        break;
      }
    }
    return activeIdx;
  }, [lyricsOffsetMs, lyricsPositionMs, trackLyrics]);

  // Sleep timer countdown interval
  const setSleepTimer = useCallback(
    (option: SleepTimerOption) => {
      if (isRemoteRef.current) {
        if (typeof option === 'number') link.setSleepTimer('timed', option);
        else link.setSleepTimer(option, null);
      }
      if (option === 'off') {
        setSleepTimerMode('off');
        setSleepTimerEndsAtMs(null);
        setSleepTimerSnapshotSec(null);
        setSleepTimerRemainingSec(null);
        pushToast('Schlaf-Timer deaktiviert', 'info');
        return;
      }
      if (option === 'end-of-track') {
        setSleepTimerMode('end-of-track');
        setSleepTimerEndsAtMs(null);
        setSleepTimerSnapshotSec(null);
        setSleepTimerRemainingSec(null);
        pushToast('Schlaf-Timer: Stoppt nach diesem Titel', 'info');
        return;
      }
      const endsAt = Date.now() + option * 60_000;
      const initialSec = option * 60;
      setSleepTimerMode('timed');
      setSleepTimerEndsAtMs(endsAt);
      setSleepTimerSnapshotSec(initialSec);
      setSleepTimerRemainingSec(initialSec);
      pushToast(`Schlaf-Timer: ${String(option)} Minuten`, 'info');
    },
    [isRemoteRef, link, pushToast],
  );

  useEffect(() => {
    if (sleepTimerMode !== 'timed' || sleepTimerEndsAtMs === null) {
      return;
    }
    const updateCountdown = () => {
      const remMs = sleepTimerEndsAtMs - Date.now();
      // Am Lautsprecher zählt der Server, auch wenn dieses Gerät schläft.
      if (remMs <= 0 && isRemoteRef.current) return;
      if (remMs <= 0) {
        cancelActiveCrossfade();
        const activeEl = getActiveAudioElement();
        activeEl?.pause();
        setIsPlaying(false);
        setSleepTimerMode('off');
        setSleepTimerEndsAtMs(null);
        setSleepTimerSnapshotSec(null);
        setSleepTimerRemainingSec(null);
        pushToast('Schlaf-Timer abgelaufen — Wiedergabe pausiert', 'info');
        return;
      }
      setSleepTimerRemainingSec(Math.ceil(remMs / 1000));
    };

    updateCountdown();
    const timer = window.setInterval(updateCountdown, 500);
    return () => {
      window.clearInterval(timer);
    };
  }, [
    cancelActiveCrossfade,
    getActiveAudioElement,
    pushToast,
    sleepTimerEndsAtMs,
    sleepTimerMode,
  ]);

  // Scrobble / Play History recording
  const recordScrobble = useCallback(
    (item: QueueItem, completed: boolean, posMs: number) => {
      if (scrobbledQueueItemIdRef.current === item.queueItemId && !completed) {
        return;
      }
      scrobbledQueueItemIdRef.current = item.queueItemId;
      void sonoraApi
        .recordPlay({
          trackId: item.track.id,
          completed,
          positionMs: Math.max(0, Math.round(posMs)),
          clientName: 'Sonora Web PWA',
        })
        .then(() => {
          onHistoryRecorded?.();
        })
        .catch(() => {
          // Ignore transient offline scrobble error
        });
    },
    [onHistoryRecorded],
  );

  const flushPlaybackProgress = useCallback(
    (item: QueueItem | null, posMs: number, notifyHistory = false) => {
      if (!item || jamSyncActiveRef.current) return;
      const clampedPosMs = Math.max(0, Math.round(posMs));
      const durMs = Math.max(
        clampedPosMs,
        item.track.durationMs > 0
          ? item.track.durationMs
          : Math.round(durationSecRef.current * 1000),
      );
      lastProgressSavedAtRef.current = Date.now();
      void sonoraApi
        .savePlaybackProgress({
          trackId: item.track.id,
          positionMs: clampedPosMs,
          durationMs: durMs,
        })
        .then(() => {
          if (notifyHistory) {
            onHistoryRecorded?.();
          }
        })
        .catch(() => {
          // Ignore transient offline progress errors
        });
    },
    [onHistoryRecorded],
  );

  const persistPlayerQueueState = useCallback(
    (force = false) => {
      if (!hasHydratedPlayerStateRef.current || jamSyncActiveRef.current) {
        return;
      }
      const queueTrackIds = queue.items
        .map((item) => item.track.id)
        .slice(0, 500);
      const currentTrackId = currentItem ? currentItem.track.id : null;
      const posMs = Math.max(0, Math.round(getPositionSec() * 1000));
      const sig = `${currentTrackId ?? 'none'}|${queueTrackIds.join(',')}|${String(Math.floor(posMs / 2000))}`;
      if (!force && lastSavedPlayerStateSigRef.current === sig) {
        return;
      }
      lastSavedPlayerStateSigRef.current = sig;
      void sonoraApi
        .savePlayerState({
          currentTrackId,
          positionMs: posMs,
          queueTrackIds,
          clientName: 'Sonora Web PWA',
        })
        .catch(() => {
          // Ignore transient offline player-state save errors
        });
    },
    [currentItem, getPositionSec, queue.items],
  );

  // Hydrate last cross-device queue & position once on authenticated mount (paused)
  useEffect(() => {
    let cancelled = false;
    void sonoraApi
      .getPlayerState()
      .then((state) => {
        if (cancelled) return;
        hasHydratedPlayerStateRef.current = true;
        if (queueStartedByUserRef.current || state.queueTracks.length === 0) {
          return;
        }
        const targetIdx = state.currentTrackId
          ? Math.max(
              0,
              state.queueTracks.findIndex((t) => t.id === state.currentTrackId),
            )
          : 0;
        const resumeSec = Math.max(0, state.positionMs / 1000);
        const hydratedSig = `${state.queueTracks[targetIdx]?.id ?? 'none'}|${state.queueTracks
          .map((t) => t.id)
          .slice(0, 500)
          .join(
            ',',
          )}|${String(Math.floor(Math.max(0, state.positionMs) / 2000))}`;
        lastSavedPlayerStateSigRef.current = hydratedSig;
        pendingSeekSecRef.current = resumeSec > 0 ? resumeSec : null;
        setPositionSec(Math.floor(resumeSec));
        setQueue((prev) =>
          prev.items.length > 0
            ? prev
            : setQueueTracks(prev, state.queueTracks, targetIdx),
        );
        setIsPlaying(false);
      })
      .catch(() => {
        hasHydratedPlayerStateRef.current = true;
      });
    return () => {
      cancelled = true;
    };
  }, [setPositionSec]);

  // Debounced cross-device queue persistence
  useEffect(() => {
    if (!hasHydratedPlayerStateRef.current || jamSyncActiveRef.current) {
      return;
    }
    const timer = window.setTimeout(() => {
      persistPlayerQueueState(false);
    }, 1500);
    return () => {
      window.clearTimeout(timer);
    };
  }, [currentItem, persistPlayerQueueState, queue.items]);

  // Flush progress when app goes to background or unloads
  useEffect(() => {
    if (typeof document === 'undefined' || typeof window === 'undefined') {
      return;
    }
    const flushOnHide = () => {
      if (jamSyncActiveRef.current) return;
      const cur = currentItemRef.current;
      if (cur && !activeRadioStationRef.current) {
        const posMs = Math.max(0, Math.round(getPositionSec() * 1000));
        if (posMs >= 1000) {
          flushPlaybackProgress(cur, posMs, false);
        }
      }
      persistPlayerQueueState(true);
    };
    const onVisChange = () => {
      if (document.visibilityState === 'hidden') {
        flushOnHide();
      }
    };
    document.addEventListener('visibilitychange', onVisChange);
    window.addEventListener('pagehide', flushOnHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisChange);
      window.removeEventListener('pagehide', flushOnHide);
    };
  }, [flushPlaybackProgress, getPositionSec, persistPlayerQueueState]);

  const playTrack = useCallback(
    (track: Track, meta?: { artistCredit?: string; albumTitle?: string }) => {
      cancelActiveCrossfade();
      void effectsControllerRef.current?.resumeOnGesture();
      activeRadioStationRef.current = null;
      setActiveRadioStation(null);
      queueStartedByUserRef.current = true;
      hasHydratedPlayerStateRef.current = true;
      leaveJamSync();
      pendingSeekSecRef.current = null;
      setQueue((prev) =>
        setQueueTracks(
          prev,
          [track],
          0,
          meta ? { [track.id]: meta } : undefined,
        ),
      );
      setIsPlaying(true);
    },
    [cancelActiveCrossfade],
  );

  const playTrackAtPosition = useCallback(
    (
      track: Track,
      positionMs: number,
      meta?: { artistCredit?: string; albumTitle?: string },
    ) => {
      cancelActiveCrossfade();
      void effectsControllerRef.current?.resumeOnGesture();
      activeRadioStationRef.current = null;
      setActiveRadioStation(null);
      queueStartedByUserRef.current = true;
      hasHydratedPlayerStateRef.current = true;
      leaveJamSync();
      const targetSec = Math.max(0, positionMs / 1000);
      pendingSeekSecRef.current = targetSec > 0 ? targetSec : null;
      setPositionSec(Math.floor(targetSec));
      setQueue((prev) =>
        setQueueTracks(
          prev,
          [track],
          0,
          meta ? { [track.id]: meta } : undefined,
        ),
      );
      setIsPlaying(true);
    },
    [cancelActiveCrossfade, setPositionSec],
  );

  const playTrackList = useCallback(
    (
      tracks: Track[],
      startIndex = 0,
      metaByTrackId?: Record<
        string,
        { artistCredit?: string; albumTitle?: string }
      >,
    ) => {
      if (tracks.length === 0) return;
      cancelActiveCrossfade();
      void effectsControllerRef.current?.resumeOnGesture();
      activeRadioStationRef.current = null;
      setActiveRadioStation(null);
      queueStartedByUserRef.current = true;
      hasHydratedPlayerStateRef.current = true;
      leaveJamSync();
      pendingSeekSecRef.current = null;
      setQueue((prev) =>
        setQueueTracks(prev, tracks, startIndex, metaByTrackId),
      );
      setIsPlaying(true);
    },
    [cancelActiveCrossfade],
  );

  const playRadioStation = useCallback(
    (station: InternetRadioStation) => {
      cancelActiveCrossfade();
      void effectsControllerRef.current?.resumeOnGesture();
      leaveJamSync();
      pendingSeekSecRef.current = null;
      setPlayerSheetOpen(false);
      setPositionSec(0);
      setLyricsPositionMs(0);
      setDurationSec(0);
      activeRadioStationRef.current = station;
      setActiveRadioStation(station);
      isPlayingRef.current = true;
      setIsPlaying(true);
    },
    [cancelActiveCrossfade, setPositionSec],
  );

  const stopRadio = useCallback(() => {
    cancelActiveCrossfade();
    deckLoadedKeysRef.current = [null, null];
    for (const deck of [deck0Ref.current, deck1Ref.current]) {
      if (deck) {
        deck.pause();
        deck.removeAttribute('src');
        deck.load();
      }
    }
    activeRadioStationRef.current = null;
    setActiveRadioStation(null);
    setPositionSec(0);
    setLyricsPositionMs(0);
    setDurationSec(0);
    setIsPlaying(false);
  }, [cancelActiveCrossfade, setPositionSec]);

  const enqueue = useCallback(
    (track: Track, meta?: { artistCredit?: string; albumTitle?: string }) => {
      const jam = activeJamRemote();
      if (jam) {
        jam.add([track], false);
        return;
      }
      queueStartedByUserRef.current = true;
      hasHydratedPlayerStateRef.current = true;
      leaveJamSync();
      const wasEmpty = queueRef.current.items.length === 0;
      setQueue((prev) => enqueueTrack(prev, track, meta));
      if (wasEmpty) {
        activeRadioStationRef.current = null;
        setActiveRadioStation(null);
        void effectsControllerRef.current?.resumeOnGesture();
        setIsPlaying(true);
      }
      pushToast(`„${track.title}“ zur Warteschlange hinzugefügt`, 'info', {
        icon: 'queue',
        coverSrc: sonoraApi.getCoverUrl(track.id, '256'),
      });
    },
    [pushToast],
  );

  const enqueueMany = useCallback(
    (
      tracks: Track[],
      metaByTrackId?: Record<
        string,
        { artistCredit?: string; albumTitle?: string }
      >,
    ) => {
      if (tracks.length === 0) return;
      const jam = activeJamRemote();
      if (jam) {
        jam.add(tracks, false);
        return;
      }
      queueStartedByUserRef.current = true;
      hasHydratedPlayerStateRef.current = true;
      leaveJamSync();
      const wasEmpty = queueRef.current.items.length === 0;
      setQueue((prev) => {
        let next = prev;
        for (const t of tracks) {
          next = enqueueTrack(next, t, metaByTrackId?.[t.id]);
        }
        return next;
      });
      if (wasEmpty) {
        activeRadioStationRef.current = null;
        setActiveRadioStation(null);
        void effectsControllerRef.current?.resumeOnGesture();
        setIsPlaying(true);
      }
      pushToast(
        `${String(tracks.length)} Titel zur Warteschlange hinzugefügt`,
        'info',
      );
    },
    [pushToast],
  );

  const playNext = useCallback(
    (track: Track, meta?: { artistCredit?: string; albumTitle?: string }) => {
      const jam = activeJamRemote();
      if (jam) {
        jam.add([track], true);
        return;
      }
      queueStartedByUserRef.current = true;
      hasHydratedPlayerStateRef.current = true;
      leaveJamSync();
      const wasEmpty = queueRef.current.items.length === 0;
      setQueue((prev) => playNextInQueue(prev, track, meta));
      if (wasEmpty) {
        activeRadioStationRef.current = null;
        setActiveRadioStation(null);
        void effectsControllerRef.current?.resumeOnGesture();
        setIsPlaying(true);
      }
      pushToast(`„${track.title}“ läuft als Nächstes`, 'info', {
        icon: 'queue',
        coverSrc: sonoraApi.getCoverUrl(track.id, '256'),
      });
    },
    [pushToast],
  );

  const reloadActiveDeck = useCallback(
    (nextSrc?: string) => {
      const el = getActiveAudioElement();
      const src = nextSrc ?? el?.getAttribute('src');
      if (!el || !src || isRemoteRef.current) return;
      if (!activeRadioStationRef.current) {
        const resumeSec =
          pendingSeekSecRef.current ??
          (el.currentTime > 0.5 ? el.currentTime : positionSecRef.current);
        pendingSeekSecRef.current = resumeSec > 0.5 ? resumeSec : null;
      }
      // Der vorgeladene Titel gibt seine Verbindung für diesen hier frei.
      const standbyIdx = getStandbyDeckIndex();
      const standbyEl = getDeckElement(standbyIdx);
      if (standbyEl?.getAttribute('src')) {
        standbyEl.removeAttribute('src');
        standbyEl.load();
        deckLoadedKeysRef.current[standbyIdx] = null;
      }
      activeDeckReadyRef.current = false;
      el.preload = 'auto';
      el.src = src;
      el.load();
      void safePlayElement(el);
    },
    [
      getActiveAudioElement,
      getDeckElement,
      getStandbyDeckIndex,
      isRemoteRef,
      safePlayElement,
    ],
  );

  const [deckGeneration, setDeckGeneration] = useState(0);
  const renewDecks = useCallback(() => {
    const old = getActiveAudioElement();
    if (!old || crossfadeInProgressRef.current) return;
    const src = old.getAttribute('src');
    const atSec = pendingSeekSecRef.current ?? old.currentTime;
    effectsControllerRef.current?.close();
    const controller = new WebAudioEffectsController();
    controller.setPlaying(isPlayingRef.current);
    effectsControllerRef.current = controller;
    const oldDecks = [deck0Ref.current, deck1Ref.current];
    flushSync(() => {
      setDeckGeneration((generation) => generation + 1);
    });
    for (const deck of oldDecks) {
      deck?.pause();
      deck?.removeAttribute('src');
      deck?.load();
    }
    deckLoadedKeysRef.current[getStandbyDeckIndex()] = null;
    activeDeckReadyRef.current = false;
    reapplyActiveEffectsRef.current();
    const fresh = getActiveAudioElement();
    if (!fresh || !src) return;
    if (!activeRadioStationRef.current) {
      pendingSeekSecRef.current = atSec > 0.2 ? atSec : null;
    }
    fresh.src = src;
    fresh.load();
    if (isPlayingRef.current) void safePlayElement(fresh);
  }, [getActiveAudioElement, getStandbyDeckIndex, safePlayElement]);

  useDirectSound({
    isEnabled: platformCaps.isIosWebKit,
    isPlaying: isPlaying && !isRemote,
    needsEffects: activePreset.presetId !== 'off' || tenBandEq.enabled,
    isSilentOnPurpose: isMuted || volumePercent === 0,
    controllerRef: effectsControllerRef,
    getDeck: getActiveAudioElement,
    renewDecks,
  });

  /** Neu laden, und zwar vom Gerät, wenn der Titel dort gesichert ist. */
  const recoverPlayback = useCallback(() => {
    const failedSrc = getActiveAudioElement()?.src;
    const trackId = activeRadioStationRef.current
      ? null
      : (currentItemRef.current?.track.id ?? null);
    void (trackId ? findOfflineStreamUrl(trackId) : Promise.resolve(null)).then(
      (offlineUrl) => {
        const isStillWanted =
          isPlayingRef.current && getActiveAudioElement()?.src === failedSrc;
        if (isStillWanted) reloadActiveDeck(offlineUrl ?? undefined);
      },
    );
  }, [getActiveAudioElement, reloadActiveDeck]);

  const streamGuard = useStreamGuard({
    isActive:
      isPlaying && !isRemote && Boolean(currentItem ?? activeRadioStation),
    getDeck: getActiveAudioElement,
    isBusyRef: crossfadeInProgressRef,
    onReload: recoverPlayback,
    onResume: () => {
      const el = getActiveAudioElement();
      void effectsControllerRef.current?.resumeOnGesture();
      if (!el?.paused) return;
      void safePlayElement(
        el,
        jamSyncActiveRef.current ? { onNonAbortError: () => {} } : undefined,
      );
    },
    onGiveUp: () => {
      setIsPlaying(false);
      pushToast(
        'Die Verbindung zum Server hängt',
        'Tippe auf Play, um es noch einmal zu versuchen.',
      );
    },
  });

  const playCurrent = useCallback(() => {
    if (isRemoteRef.current) {
      link.play();
      return;
    }
    const audio = getActiveAudioElement();
    const activeIdx = activeDeckIndexRef.current;
    const radioStation = activeRadioStationRef.current;
    if (radioStation) {
      if (!audio) return;
      void effectsControllerRef.current?.resumeOnGesture();
      const radioUrl = sonoraApi.getRadioStreamUrl(radioStation.id);
      const nextLoadKey = `radio:${radioStation.id}:${radioUrl}`;
      if (deckLoadedKeysRef.current[activeIdx] !== nextLoadKey) {
        deckLoadedKeysRef.current[activeIdx] = nextLoadKey;
        audio.src = radioUrl;
        audio.load();
      }
      isPlayingRef.current = true;
      setIsPlaying(true);
      void safePlayElement(audio);
      return;
    }

    if (!currentItemRef.current || !audio) return;
    void effectsControllerRef.current?.resumeOnGesture();
    isPlayingRef.current = true;
    setIsPlaying(true);
    const isDead =
      audio.error !== null ||
      (audio.readyState === 0 && (audio.paused || streamGuard.isStuck()));
    if (isDead && audio.getAttribute('src')) {
      // Ein gescheiterter Titel spielt nie wieder, ohne neu zu laden.
      reloadActiveDeck();
      return;
    }
    void safePlayElement(audio);
  }, [
    getActiveAudioElement,
    isRemoteRef,
    link,
    reloadActiveDeck,
    safePlayElement,
    streamGuard,
  ]);

  const pauseCurrent = useCallback(() => {
    if (isRemoteRef.current) {
      link.pause();
      return;
    }
    const audio = getActiveAudioElement();
    if (!audio) return;
    cancelActiveCrossfade();
    audio.pause();
    if (activeRadioStationRef.current) {
      const activeIdx = activeDeckIndexRef.current;
      audio.removeAttribute('src');
      audio.load();
      deckLoadedKeysRef.current[activeIdx] = null;
    }
    setIsPlaying(false);
  }, [cancelActiveCrossfade, getActiveAudioElement, isRemoteRef, link]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPauseForCast = () => {
      if (isRemoteRef.current) return;
      leaveJamSync();
      pauseCurrent();
    };
    window.addEventListener('sonora:pause-local-for-cast', onPauseForCast);
    return () => {
      window.removeEventListener('sonora:pause-local-for-cast', onPauseForCast);
    };
  }, [isRemoteRef, pauseCurrent]);

  // Die Desktop-App spielt mitgenommene Sammlungen aus ihrem eigenen Fenster.
  useEffect(() => {
    const onPlayTracks = (event: Event) => {
      if (event instanceof CustomEvent && Array.isArray(event.detail)) {
        playTrackList(event.detail as Track[]);
      }
    };
    window.addEventListener('sonora:play-tracks', onPlayTracks);
    return () => {
      window.removeEventListener('sonora:play-tracks', onPlayTracks);
    };
  }, [playTrackList]);

  const togglePlayPause = useCallback(() => {
    const jam = activeJamRemote();
    if (jam) {
      jam.toggle();
      return;
    }
    if (!activeRadioStationRef.current && !currentItemRef.current) return;
    if (isPlaying) {
      pauseCurrent();
    } else {
      playCurrent();
    }
  }, [isPlaying, pauseCurrent, playCurrent]);

  const nextTrack = useCallback(() => {
    const jam = activeJamRemote();
    if (jam) {
      jam.next();
      return;
    }
    cancelActiveCrossfade();
    void effectsControllerRef.current?.resumeOnGesture();
    activeRadioStationRef.current = null;
    setActiveRadioStation(null);
    pendingSeekSecRef.current = null;
    const prevQueue = queueRef.current;
    const prevCur = getCurrentQueueItem(prevQueue);
    const { state, wrappedOrStopped } = advanceQueueTrack(prevQueue, 'next');
    const nextCur = getCurrentQueueItem(state);
    setQueue(state);
    if (wrappedOrStopped) {
      if (isRemoteRef.current) link.pause();
      setIsPlaying(false);
      return;
    }
    setIsPlaying(true);
    if (prevCur && nextCur && prevCur.queueItemId === nextCur.queueItemId) {
      if (isRemoteRef.current) {
        link.seek(0);
        return;
      }
      const audio = getActiveAudioElement();
      if (audio) {
        audio.currentTime = 0;
        setPositionSec(0);
        setLyricsPositionMs(0);
        void safePlayElement(audio);
      }
    }
  }, [
    cancelActiveCrossfade,
    getActiveAudioElement,
    isRemoteRef,
    link,
    safePlayElement,
    setPositionSec,
  ]);

  const prevTrack = useCallback(() => {
    const jam = activeJamRemote();
    if (jam) {
      jam.previous();
      return;
    }
    cancelActiveCrossfade();
    void effectsControllerRef.current?.resumeOnGesture();
    activeRadioStationRef.current = null;
    setActiveRadioStation(null);
    pendingSeekSecRef.current = null;
    if (isRemoteRef.current && link.readPosition() > 3) {
      link.seek(0);
      return;
    }
    const audio = getActiveAudioElement();
    if (!isRemoteRef.current && audio && audio.currentTime > 3) {
      audio.currentTime = 0;
      setPositionSec(0);
      setLyricsPositionMs(0);
      if (isPlayingRef.current) {
        void safePlayElement(audio);
      }
      return;
    }
    const prevQueue = queueRef.current;
    const prevCur = getCurrentQueueItem(prevQueue);
    const { state } = advanceQueueTrack(prevQueue, 'prev');
    const nextCur = getCurrentQueueItem(state);
    setQueue(state);
    setIsPlaying(true);
    if (prevCur && nextCur && prevCur.queueItemId === nextCur.queueItemId) {
      if (isRemoteRef.current) {
        link.seek(0);
      } else if (audio) {
        audio.currentTime = 0;
        setPositionSec(0);
        setLyricsPositionMs(0);
        void safePlayElement(audio);
      }
    }
  }, [
    cancelActiveCrossfade,
    getActiveAudioElement,
    isRemoteRef,
    link,
    safePlayElement,
    setPositionSec,
  ]);

  const seekToSeconds = useCallback(
    (seconds: number) => {
      if (activeRadioStationRef.current) return;
      const jam = activeJamRemote();
      if (jam) {
        jam.seekTo(seconds);
        return;
      }
      cancelActiveCrossfade();
      const clamped = clampSliderValue(
        seconds,
        0,
        Math.max(1, durationSecRef.current),
      );
      setPositionSec(Math.floor(clamped));
      setLyricsPositionMs(Math.round(clamped * 1000));
      if (isRemoteRef.current) {
        link.seek(clamped);
        return;
      }
      const audio = getActiveAudioElement();
      if (!audio || audio.readyState < 1) {
        pendingSeekSecRef.current = clamped;
        return;
      }
      try {
        audio.currentTime = clamped;
        if (Math.abs(audio.currentTime - clamped) > 1.5 && clamped > 1.5) {
          pendingSeekSecRef.current = clamped;
        } else {
          pendingSeekSecRef.current = null;
        }
      } catch {
        pendingSeekSecRef.current = clamped;
      }
    },
    [
      cancelActiveCrossfade,
      getActiveAudioElement,
      isRemoteRef,
      link,
      setPositionSec,
    ],
  );

  const setVolumePercent = useCallback(
    (percent: number) => {
      const clamped = clampSliderValue(percent, 0, 100);
      if (isRemoteRef.current) {
        link.setVolume(Math.round(clamped));
        return;
      }
      setVolumeState(clamped);
      if (clamped > 0) {
        setIsMuted(false);
      }
    },
    [isRemoteRef, link],
  );

  const toggleMute = useCallback(() => {
    if (isRemoteRef.current) link.toggleMute();
    else setIsMuted((prev) => !prev);
  }, [isRemoteRef, link]);

  const selectQueueIndex = useCallback(
    (index: number) => {
      const jam = activeJamRemote();
      if (jam) {
        jam.selectIndex(index);
        return;
      }
      cancelActiveCrossfade();
      void effectsControllerRef.current?.resumeOnGesture();
      activeRadioStationRef.current = null;
      setActiveRadioStation(null);
      pendingSeekSecRef.current = null;
      queueStartedByUserRef.current = true;
      hasHydratedPlayerStateRef.current = true;
      leaveJamSync();
      setQueue((prev) => {
        if (index < 0 || index >= prev.items.length) return prev;
        return {
          ...prev,
          currentIndex: index,
          upcomingShuffleIndex: prev.shuffle
            ? computeNextShuffleIndex(prev.items.length, index)
            : null,
        };
      });
      setIsPlaying(true);
    },
    [cancelActiveCrossfade],
  );

  const removeFromQueue = useCallback((queueItemId: string) => {
    const jam = activeJamRemote();
    if (jam) {
      const index = queueRef.current.items.findIndex(
        (item) => item.queueItemId === queueItemId,
      );
      if (index >= 0) jam.removeIndex(index);
      return;
    }
    const nextState = removeQueueItem(queueRef.current, queueItemId);
    setQueue(nextState);
    if (nextState.items.length === 0 && !activeRadioStationRef.current) {
      setIsPlaying(false);
      setPlayerSheetOpen(false);
    }
  }, []);

  const moveInQueue = useCallback((fromIndex: number, toIndex: number) => {
    const jam = activeJamRemote();
    if (jam) {
      jam.move(fromIndex, toIndex);
      return;
    }
    setQueue((prev) => moveQueueItem(prev, fromIndex, toIndex));
  }, []);

  const clearQueue = useCallback(() => {
    cancelActiveCrossfade();
    pendingSeekSecRef.current = null;
    queueStartedByUserRef.current = true;
    hasHydratedPlayerStateRef.current = true;
    leaveJamSync();
    setQueue((prev) => ({
      ...prev,
      items: [],
      currentIndex: -1,
      upcomingShuffleIndex: null,
    }));
    if (!activeRadioStationRef.current) {
      setIsPlaying(false);
      setPlayerSheetOpen(false);
    }
  }, [cancelActiveCrossfade]);

  const toggleShuffle = useCallback(() => {
    setQueue((prev) => setQueueShuffle(prev, !prev.shuffle));
  }, []);

  const cycleRepeat = useCallback(() => {
    setQueue((prev) => ({ ...prev, repeat: cycleRepeatMode(prev.repeat) }));
  }, []);

  // DSP Presets & Studio EQ Callbacks
  const selectBuiltInPreset = useCallback(
    (presetId: BuiltInAudioPresetId) => {
      primeDspGraphOnGesture(presetId !== 'off');
      const entry = getBuiltInAudioPresetEntry(presetId);
      activePresetRef.current = entry.defaultDefinition;
      isEffectBypassedRef.current = false;
      setActivePreset(entry.defaultDefinition);
      setActiveCustomPresetId(null);
      setIsEffectBypassed(false);
    },
    [primeDspGraphOnGesture],
  );

  const selectCustomPreset = useCallback(
    (customPreset: CustomAudioPreset) => {
      const normalized = normalizeAudioPresetDefinition(
        customPreset.definition,
      );
      primeDspGraphOnGesture(normalized.presetId !== 'off');
      activePresetRef.current = normalized;
      isEffectBypassedRef.current = false;
      setActivePreset(normalized);
      setActiveCustomPresetId(customPreset.id);
      setIsEffectBypassed(false);
    },
    [primeDspGraphOnGesture],
  );

  const updatePresetParameter = useCallback(
    (key: string, value: number) => {
      primeDspGraphOnGesture(activePresetRef.current.presetId !== 'off');
      setActivePreset((prev) =>
        normalizeAudioPresetDefinition({
          ...prev,
          parameters: {
            ...prev.parameters,
            [key]: value,
          },
        }),
      );
    },
    [primeDspGraphOnGesture],
  );

  const activeCustomPresetIdRef = useRef(activeCustomPresetId);
  activeCustomPresetIdRef.current = activeCustomPresetId;
  const borrowSound = useCallback(
    (definition: AudioEffectPresetDefinition) => {
      const apply = (
        preset: AudioEffectPresetDefinition,
        customId: string | null,
        intensity: number,
        isBypassed: boolean,
      ) => {
        activePresetRef.current = preset;
        isEffectBypassedRef.current = isBypassed;
        effectIntensityPercentRef.current = intensity;
        setActivePreset(preset);
        setActiveCustomPresetId(customId);
        setEffectIntensityPercentState(intensity);
        setIsEffectBypassed(isBypassed);
      };
      const before = [
        activePresetRef.current,
        activeCustomPresetIdRef.current,
        effectIntensityPercentRef.current,
        isEffectBypassedRef.current,
      ] as const;
      primeDspGraphOnGesture(definition.presetId !== 'off');
      apply(normalizeAudioPresetDefinition(definition), null, 100, false);
      return () => {
        apply(...before);
      };
    },
    [primeDspGraphOnGesture],
  );

  const applyEqStageNorm = useCallback(
    (normX: number, normY: number) => {
      const cx = clampNumberToRange(normX, 0, 1, 0.5);
      const cy = clampNumberToRange(normY, 0, 1, 0.5);
      primeDspGraphOnGesture(true);
      isEffectBypassedRef.current = false;
      setActivePreset((prev) => {
        const baseDef =
          prev.presetId === 'off'
            ? getBuiltInAudioPresetEntry('bass-boost').defaultDefinition
            : prev;
        const mapped = mapInteractiveEqDragToParameters(
          baseDef.presetId,
          cx,
          cy,
        );
        return normalizeAudioPresetDefinition({
          ...baseDef,
          presetId: mapped.targetPresetId,
          parameters: {
            ...baseDef.parameters,
            ...mapped.updates,
          },
        });
      });
      setActiveCustomPresetId(null);
      setIsEffectBypassed(false);
    },
    [primeDspGraphOnGesture],
  );

  const nudgeEqNode = useCallback(
    (deltaX: number, deltaY: number) => {
      const node = resolveInteractiveEqNode(
        activePresetRef.current,
        resolvedEffectSpecRef.current,
      );
      applyEqStageNorm(node.normX + deltaX, node.normY + deltaY);
    },
    [applyEqStageNorm],
  );

  const resetPresetParameters = useCallback(() => {
    setActivePreset((prev) => {
      const entry = getBuiltInAudioPresetEntry(prev.presetId);
      return entry.defaultDefinition;
    });
    setActiveCustomPresetId(null);
  }, []);

  const setEffectIntensityPercent = useCallback(
    (percent: number) => {
      const clamped = clampSliderValue(percent, 0, 100);
      effectIntensityPercentRef.current = clamped;
      if (
        clamped > 0 &&
        activePresetRef.current.presetId !== 'off' &&
        !isEffectBypassedRef.current
      ) {
        primeDspGraphOnGesture(true);
      }
      setEffectIntensityPercentState(clamped);
    },
    [primeDspGraphOnGesture],
  );

  const toggleEffectBypass = useCallback(() => {
    const nextBypassed = !isEffectBypassedRef.current;
    isEffectBypassedRef.current = nextBypassed;
    if (!nextBypassed && activePresetRef.current.presetId !== 'off') {
      primeDspGraphOnGesture(true);
    } else {
      void effectsControllerRef.current?.resumeOnGesture();
    }
    setIsEffectBypassed(nextBypassed);
  }, [primeDspGraphOnGesture]);

  const handleSaveCustomPreset = useCallback(
    async (name: string) => {
      const trimmed = name.trim() || `${activePreset.name} (Eigenes)`;
      try {
        const { preset } = await sonoraApi.createCustomAudioPreset({
          name: trimmed,
          definition: {
            ...activePreset,
            name: trimmed,
          },
        });
        setCustomPresets((prev) => [
          preset,
          ...prev.filter((p) => p.id !== preset.id),
        ]);
        setActiveCustomPresetId(preset.id);
        setActivePreset(preset.definition);
      } catch (err: unknown) {
        pushToast(
          err instanceof Error
            ? err.message
            : 'Klangprofil konnte nicht gespeichert werden',
          'danger',
        );
      }
    },
    [activePreset, pushToast],
  );

  const handleUpdateCustomPreset = useCallback(
    async (presetId: string, newName: string) => {
      const cleanName = newName.trim();
      if (!cleanName) return;
      try {
        const { preset } = await sonoraApi.updateCustomAudioPreset(presetId, {
          name: cleanName,
          definition: {
            ...activePreset,
            name: cleanName,
          },
        });
        setCustomPresets((prev) =>
          prev.map((item) => (item.id === preset.id ? preset : item)),
        );
        if (activeCustomPresetId === preset.id) {
          setActivePreset(preset.definition);
        }
        pushToast(`Klangprofil „${preset.name}“ aktualisiert`, 'success');
      } catch (err: unknown) {
        pushToast(
          err instanceof Error
            ? err.message
            : 'Klangprofil konnte nicht aktualisiert werden',
          'danger',
        );
      }
    },
    [activeCustomPresetId, activePreset, pushToast],
  );

  const handleDeleteCustomPreset = useCallback(
    async (preset: CustomAudioPreset) => {
      try {
        await sonoraApi.deleteCustomAudioPreset(preset.id);
        setCustomPresets((prev) => prev.filter((p) => p.id !== preset.id));
        if (activeCustomPresetId === preset.id) {
          setActiveCustomPresetId(null);
        }
        pushToast(`Klangprofil „${preset.name}“ entfernt`, 'info');
      } catch (err: unknown) {
        pushToast(
          err instanceof Error
            ? err.message
            : 'Klangprofil konnte nicht entfernt werden',
          'danger',
        );
      }
    },
    [activeCustomPresetId, pushToast],
  );

  const sampleSpectrumBars = useCallback((barCount = 32): Float32Array => {
    const safe = Math.max(4, Math.min(64, Math.floor(barCount)));
    return (
      effectsControllerRef.current?.sampleSpectrumBars(safe) ??
      new Float32Array(safe)
    );
  }, []);

  const syncFromJamState = useCallback(
    (params: {
      tracks: Track[];
      currentIndex: number;
      isPlaying: boolean;
      serverPositionMs: number;
      elapsedSinceReceiptMs: number;
      playbackRate: number;
      forceSeek?: boolean;
    }): JamDriftCorrectionResult | null => {
      // Eine Party spielt auf diesem Gerät, der Lautsprecher macht Pause.
      link.leave();
      cancelActiveCrossfade();
      activeRadioStationRef.current = null;
      setActiveRadioStation(null);
      jamSyncActiveRef.current = true;
      queueStartedByUserRef.current = true;
      pendingSeekSecRef.current = null;
      if (params.tracks.length === 0) {
        setQueue((prev) => ({
          ...prev,
          items: [],
          currentIndex: -1,
          upcomingShuffleIndex: null,
        }));
        setIsPlaying(false);
        return null;
      }

      const safeIndex = Math.min(
        Math.max(0, params.currentIndex),
        params.tracks.length - 1,
      );
      const targetTrack = params.tracks[safeIndex];
      const currentQueue = queueRef.current;
      const sameIds =
        currentQueue.items.length === params.tracks.length &&
        currentQueue.items.every(
          (item, idx) => item.track.id === params.tracks[idx]?.id,
        );
      const queueChanged = !sameIds || currentQueue.currentIndex !== safeIndex;

      if (!sameIds) {
        setQueue((prev) => setQueueTracks(prev, params.tracks, safeIndex));
      } else if (currentQueue.currentIndex !== safeIndex) {
        setQueue((prev) => ({ ...prev, currentIndex: safeIndex }));
      }

      setIsPlaying(params.isPlaying);
      const audio = getActiveAudioElement();
      const localPositionMs = audio
        ? Math.round(audio.currentTime * 1000)
        : Math.round(positionSecRef.current * 1000);

      const correction = calculateJamDriftCorrection({
        localPositionMs,
        serverPositionMs: params.serverPositionMs,
        elapsedSinceReceiptMs: params.elapsedSinceReceiptMs,
        isPlaying: params.isPlaying,
        playbackRate: params.playbackRate,
        trackDurationMs: targetTrack?.durationMs ?? null,
      });

      if (
        params.forceSeek ||
        queueChanged ||
        correction.action === 'hard_seek' ||
        correction.action === 'soft_seek'
      ) {
        const targetSec = Math.max(0, correction.expectedPositionMs / 1000);
        setPositionSec(Math.floor(targetSec));
        setLyricsPositionMs(Math.round(targetSec * 1000));
        if (!audio || audio.readyState < 1 || queueChanged) {
          pendingSeekSecRef.current = targetSec > 0 ? targetSec : null;
        } else {
          try {
            audio.currentTime = targetSec;
            pendingSeekSecRef.current =
              targetSec > 1.5 && Math.abs(audio.currentTime - targetSec) > 1.5
                ? targetSec
                : null;
          } catch {
            pendingSeekSecRef.current = targetSec > 0 ? targetSec : null;
          }
        }
      }

      if (audio) {
        if (params.isPlaying && audio.paused) {
          void safePlayElement(audio, { onNonAbortError: () => {} });
        } else if (!params.isPlaying && !audio.paused) {
          audio.pause();
        }
      }

      return correction;
    },
    [
      cancelActiveCrossfade,
      getActiveAudioElement,
      link,
      safePlayElement,
      setPositionSec,
    ],
  );

  // Sync lock-screen scrub bar position via Media Session API
  const syncMediaSessionPosition = useCallback(
    (audio?: HTMLAudioElement | null) => {
      if (
        typeof navigator === 'undefined' ||
        !('mediaSession' in navigator) ||
        typeof navigator.mediaSession.setPositionState !== 'function'
      ) {
        return;
      }
      if (activeRadioStationRef.current || isRemoteRef.current) return;
      const el = audio ?? getActiveAudioElement();
      const rawDuration =
        el && Number.isFinite(el.duration) && el.duration > 0
          ? el.duration
          : durationSecRef.current;
      if (!Number.isFinite(rawDuration) || rawDuration <= 0) return;
      const rawPos =
        el && Number.isFinite(el.currentTime)
          ? el.currentTime
          : positionSecRef.current;
      const clampedPos = Math.max(0, Math.min(rawPos, rawDuration));
      const rate =
        el && Number.isFinite(el.playbackRate) && el.playbackRate > 0
          ? el.playbackRate
          : 1;
      try {
        navigator.mediaSession.setPositionState({
          duration: rawDuration,
          playbackRate: rate,
          position: clampedPos,
        });
      } catch {
        // Ignore browsers that reject setPositionState transiently
      }
    },
    [getActiveAudioElement, isRemoteRef],
  );

  // Media Session API integration for lockscreen & hardware controls
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) {
      return;
    }
    const ms = navigator.mediaSession;
    if (activeRadioStation) {
      if (typeof MediaMetadata !== 'undefined') {
        const safeArtwork = activeRadioStation.faviconUrl?.startsWith(
          'https://',
        )
          ? [{ src: activeRadioStation.faviconUrl, sizes: '512x512' }]
          : [];
        ms.metadata = new MediaMetadata({
          title: activeRadioStation.name,
          artist: activeRadioStation.genre ?? 'Internet-Radio',
          album: activeRadioStation.country ?? 'Live-Stream',
          artwork: safeArtwork,
        });
      }
      ms.playbackState = isPlaying ? 'playing' : 'paused';
      try {
        ms.setActionHandler('play', () => {
          playCurrent();
        });
        ms.setActionHandler('pause', () => {
          pauseCurrent();
        });
        ms.setActionHandler('stop', () => {
          stopRadio();
        });
        ms.setActionHandler('previoustrack', null);
        ms.setActionHandler('nexttrack', null);
        ms.setActionHandler('seekbackward', null);
        ms.setActionHandler('seekforward', null);
        ms.setActionHandler('seekto', null);
        if (typeof ms.setPositionState === 'function') {
          ms.setPositionState();
        }
      } catch {
        // Ignore unsupported mediaSession handlers on older browsers
      }
      return;
    }

    if (!currentItem) {
      ms.metadata = null;
      ms.playbackState = 'none';
      try {
        ms.setActionHandler('play', null);
        ms.setActionHandler('pause', null);
        ms.setActionHandler('previoustrack', null);
        ms.setActionHandler('nexttrack', null);
        ms.setActionHandler('seekbackward', null);
        ms.setActionHandler('seekforward', null);
        ms.setActionHandler('seekto', null);
        if (typeof ms.setPositionState === 'function') {
          ms.setPositionState();
        }
      } catch {
        // Ignore
      }
      return;
    }

    const resolveAbsoluteUrl = (pathUrl: string): string => {
      if (typeof window === 'undefined') return pathUrl;
      try {
        return new URL(pathUrl, window.location.origin).href;
      } catch {
        return pathUrl;
      }
    };

    const artwork: MediaImage[] = currentItem.track.coverArtPath
      ? [
          {
            src: resolveAbsoluteUrl(
              sonoraApi.getCoverUrl(currentItem.track.id, '128'),
            ),
            sizes: '128x128',
            type: 'image/jpeg',
          },
          {
            src: resolveAbsoluteUrl(
              sonoraApi.getCoverUrl(currentItem.track.id, '512'),
            ),
            sizes: '512x512',
            type: 'image/jpeg',
          },
        ]
      : [];

    if (typeof MediaMetadata !== 'undefined') {
      ms.metadata = new MediaMetadata({
        title: currentItem.track.title,
        artist: currentItem.artistCredit ?? 'Unbekannter Künstler',
        album: currentItem.albumTitle ?? 'Sonora Mediathek',
        artwork,
      });
    }

    ms.playbackState = isPlaying ? 'playing' : 'paused';
    syncMediaSessionPosition();

    try {
      ms.setActionHandler('play', () => {
        const jam = activeJamRemote();
        if (jam) jam.toggle();
        else playCurrent();
      });
      ms.setActionHandler('pause', () => {
        const jam = activeJamRemote();
        if (jam) jam.toggle();
        else pauseCurrent();
      });
      ms.setActionHandler('previoustrack', () => {
        prevTrack();
      });
      ms.setActionHandler('nexttrack', () => {
        nextTrack();
      });
      // iPhones zeigen sonst „10 Sekunden“ statt „vorheriger“ und „nächster“.
      const hasSkipKeys = !platformCaps.isIosWebKit;
      ms.setActionHandler(
        'seekbackward',
        hasSkipKeys
          ? (details) => {
              const offset = details.seekOffset ?? 10;
              seekToSeconds(Math.max(0, getPositionSec() - offset));
            }
          : null,
      );
      ms.setActionHandler(
        'seekforward',
        hasSkipKeys
          ? (details) => {
              seekToSeconds(getPositionSec() + (details.seekOffset ?? 10));
            }
          : null,
      );
      ms.setActionHandler('seekto', (details) => {
        if (typeof details.seekTime === 'number') {
          seekToSeconds(details.seekTime);
        }
      });
    } catch {
      // Ignore unsupported mediaSession handlers on older browsers
    }
  }, [
    activeRadioStation,
    currentItem,
    getPositionSec,
    isPlaying,
    nextTrack,
    pauseCurrent,
    platformCaps.isIosWebKit,
    playCurrent,
    prevTrack,
    seekToSeconds,
    stopRadio,
    syncMediaSessionPosition,
  ]);

  const applyPendingSeekToElement = useCallback(
    (el: HTMLAudioElement) => {
      const pendingSeek = pendingSeekSecRef.current;
      if (pendingSeek === null) return;
      const cur = currentItemRef.current;
      const maxDur =
        Number.isFinite(el.duration) && el.duration > 0
          ? el.duration
          : cur
            ? Math.max(1, cur.track.durationMs / 1000)
            : Math.max(1, durationSecRef.current);
      const clamped = clampSliderValue(
        pendingSeek,
        0,
        Math.max(0, maxDur - 0.5),
      );
      try {
        el.currentTime = clamped;
        const landed = Math.abs(el.currentTime - clamped) <= 1.5;
        const hasFullSeekable =
          el.seekable &&
          el.seekable.length > 0 &&
          el.seekable.end(el.seekable.length - 1) >= clamped - 0.5;
        if (landed || el.readyState >= 3 || hasFullSeekable) {
          pendingSeekSecRef.current = null;
          setPositionSec(Math.floor(el.currentTime || clamped));
          setLyricsPositionMs(Math.round((el.currentTime || clamped) * 1000));
        }
      } catch {
        // Retry when audio buffer becomes seekable on canplay
      }
    },
    [setPositionSec],
  );

  const buildAutomixInfo = useCallback(
    (item: QueueItem, durationSec: number): AutomixTrackInfo => {
      const features = automixFeaturesRef.current.get(item.track.id) ?? null;
      return {
        durationSec,
        albumId: item.track.albumId,
        discNumber: item.track.discNumber,
        trackNumber: item.track.trackNumber,
        bpm: features?.bpm ?? null,
        loudnessLufs: features?.loudnessLufs ?? null,
        mix: features?.mix ?? null,
      };
    },
    [],
  );

  /** Plan for the transition current → next, cached per queue item pair. */
  const automixPlanCacheRef = useRef<{
    key: string;
    plan: AutomixPlan | null;
  } | null>(null);
  const resolveAutomixPlan = useCallback(
    (
      outgoingEl: HTMLAudioElement,
    ): {
      plan: AutomixPlan | null;
      outgoing: AutomixTrackInfo;
      incoming: AutomixTrackInfo;
    } | null => {
      const cur = currentItemRef.current;
      const upcoming = peekNextQueueItem(queueRef.current);
      if (!cur || !upcoming || !Number.isFinite(outgoingEl.duration)) {
        return null;
      }
      const outgoing = buildAutomixInfo(cur, outgoingEl.duration);
      const incoming = buildAutomixInfo(
        upcoming,
        upcoming.track.durationMs / 1000,
      );
      const key = [
        cur.queueItemId,
        upcoming.queueItemId,
        outgoing.mix ? 'm' : '-',
        incoming.mix ? 'm' : '-',
        String(Math.round(outgoingEl.duration)),
      ].join(':');
      const cached = automixPlanCacheRef.current;
      if (cached?.key === key) {
        return { plan: cached.plan, outgoing, incoming };
      }
      const plan = planAutomixTransition(outgoing, incoming);
      automixPlanCacheRef.current = { key, plan };
      return { plan, outgoing, incoming };
    },
    [buildAutomixInfo],
  );

  // Trigger equal-power crossfade from active outgoing deck to standby incoming deck
  const beginDeckCrossfade = useCallback(
    (
      outgoingIdx: 0 | 1,
      outgoingEl: HTMLAudioElement,
      remainingSec: number,
      automix?: {
        plan: AutomixPlan;
        outgoing: AutomixTrackInfo;
        incoming: AutomixTrackInfo;
      },
    ) => {
      const currentQueue = queueRef.current;
      if (currentQueue.repeat === 'one') return;
      const upcomingItem = peekNextQueueItem(currentQueue);
      if (!upcomingItem) return;

      // Eine Party läuft immer der Reihe nach, unabhängig von Zufall und Wiederholen.
      const advanceRes = advanceQueueTrack(
        jamSyncActiveRef.current
          ? { ...currentQueue, shuffle: false, repeat: 'off' }
          : currentQueue,
        'next',
        { autoEnded: true },
      );
      if (advanceRes.wrappedOrStopped) return;
      const chosenNextItem = getCurrentQueueItem(advanceRes.state);
      if (!chosenNextItem) return;

      const incomingIdx: 0 | 1 = outgoingIdx === 0 ? 1 : 0;
      const incomingEl = getDeckElement(incomingIdx);
      if (!incomingEl) return;

      const streamUrl = buildTrackStreamUrl(
        chosenNextItem.track.id,
        streamFormatRef.current,
        chosenNextItem.track,
      );
      const loadKey = `${chosenNextItem.queueItemId}:${streamUrl}`;
      const targetHref =
        typeof window !== 'undefined'
          ? new URL(streamUrl, window.location.origin).href
          : streamUrl;

      if (
        deckLoadedKeysRef.current[incomingIdx] !== loadKey ||
        incomingEl.src !== targetHref
      ) {
        deckLoadedKeysRef.current[incomingIdx] = loadKey;
        incomingEl.src = streamUrl;
        incomingEl.load();
      }
      // Tempo match only at normal speed; presets like Nightcore own the rate.
      const baseRate = resolvedEffectSpecRef.current.playbackRate;
      const automixRate =
        automix && Math.abs(baseRate - 1) < 0.001
          ? automix.plan.incomingRate
          : 1;
      const incomingStartSec = automix
        ? computeBeatAlignedStart(
            { ...automix.plan, incomingRate: automixRate },
            automix.outgoing,
            automix.incoming,
            outgoingEl.currentTime,
          )
        : 0;
      try {
        incomingEl.currentTime = incomingStartSec;
      } catch {
        // Seek reset may wait until metadata loads
      }

      const fadeSec = automix
        ? clampNumberToRange(
            Math.min(automix.plan.fadeSec, remainingSec),
            0.25,
            15,
            6,
          )
        : clampNumberToRange(
            Math.min(crossfadeSecondsRef.current, remainingSec),
            0.25,
            8,
            2,
          );
      const outgoingTrimDb = automix?.plan.outgoingTrimDb ?? 0;
      const incomingTrimDb = automix?.plan.incomingTrimDb ?? 0;

      stopAutomixGlide(false);
      if (Math.abs(automixRate - 1) > 0.001) {
        applyMediaElementSpeedAndPitch(incomingEl, automixRate, true);
        automixRateRef.current = { el: incomingEl, rate: automixRate };
      }

      crossfadeInProgressRef.current = true;
      const outgoingItem = currentItemRef.current;
      if (outgoingItem) {
        const playedMs = Math.max(0, Math.round(outgoingEl.currentTime * 1000));
        recordScrobble(outgoingItem, true, playedMs);
        flushPlaybackProgress(outgoingItem, playedMs, true);
      }
      scrobbledQueueItemIdRef.current = null;
      playingNowQueueItemIdRef.current = null;

      activeDeckIndexRef.current = incomingIdx;

      const controller = effectsControllerRef.current;
      const graphRunning =
        controller?.getAudioContextState() === 'running' &&
        controller.startDeckCrossfade(outgoingEl, incomingEl, fadeSec, {
          bassSwap: automix?.plan.bassSwap ?? false,
          outgoingTrimDb,
          incomingTrimDb,
        });

      if (graphRunning) {
        outgoingEl.volume = 1;
        incomingEl.volume = 1;
      } else {
        incomingEl.volume = 0;
        const startMs = performance.now();
        const stepFade = (now: number) => {
          if (!crossfadeInProgressRef.current) return;
          const liveBaseVol = clampNumberToRange(
            resolvedEffectSpecRef.current.outputGainLinear,
            0,
            1,
            1,
          );
          const progress = clampNumberToRange(
            (now - startMs) / (fadeSec * 1000),
            0,
            1,
            1,
          );
          const equalPower = computeEqualPowerGains(progress);
          // Same loudness trims as the Web Audio path (see computeDeckCrossfadeCurves).
          const inTrim = 10 ** (incomingTrimDb / 20);
          const outgoingGain =
            equalPower.outgoingGain * 10 ** (outgoingTrimDb / 20);
          const incomingGain =
            equalPower.incomingGain * (inTrim + (1 - inTrim) * progress);
          outgoingEl.volume = clampNumberToRange(
            outgoingGain * liveBaseVol,
            0,
            1,
            0,
          );
          incomingEl.volume = clampNumberToRange(
            incomingGain * liveBaseVol,
            0,
            1,
            liveBaseVol,
          );
          if (progress < 1) {
            crossfadeRafRef.current = window.requestAnimationFrame(stepFade);
          }
        };
        crossfadeRafRef.current = window.requestAnimationFrame(stepFade);
      }

      incomingEl.muted = isMutedRef.current;
      void safePlayElement(incomingEl, { onNonAbortError: () => {} });

      setQueue(advanceRes.state);
      setIsPlaying(true);

      crossfadeTimerRef.current = window.setTimeout(
        () => {
          if (crossfadeRafRef.current !== null) {
            window.cancelAnimationFrame(crossfadeRafRef.current);
            crossfadeRafRef.current = null;
          }
          crossfadeTimerRef.current = null;
          crossfadeInProgressRef.current = false;
          effectsControllerRef.current?.setActiveMediaElement(
            incomingEl,
            outgoingEl,
          );
          outgoingEl.pause();
          outgoingEl.removeAttribute('src');
          outgoingEl.load();
          deckLoadedKeysRef.current[outgoingIdx] = null;
          syncDeckVolumes();
          setCrossfadeVersion((v) => v + 1);
          // Glide the tempo match back to normal speed over ~8 s.
          const glide = automixRateRef.current;
          if (glide && glide.el === incomingEl) {
            const glideStep = Math.max(
              0.0002,
              Math.abs(
                glide.rate - resolvedEffectSpecRef.current.playbackRate,
              ) / AUTOMIX_GLIDE_STEPS,
            );
            automixGlideTimerRef.current = window.setInterval(() => {
              const live = automixRateRef.current;
              if (!live) {
                stopAutomixGlide(false);
                return;
              }
              const target = resolvedEffectSpecRef.current.playbackRate;
              if (Math.abs(live.rate - target) <= glideStep) {
                // Set exactly: the engine skips changes below 0.001.
                live.el.playbackRate = target;
                stopAutomixGlide(true);
                return;
              }
              const next =
                live.rate + Math.sign(target - live.rate) * glideStep;
              applyMediaElementSpeedAndPitch(live.el, next, true);
              automixRateRef.current = { el: live.el, rate: next };
            }, 100);
          }
        },
        Math.ceil(fadeSec * 1000) + 80,
      );
    },
    [
      buildTrackStreamUrl,
      stopAutomixGlide,
      flushPlaybackProgress,
      getDeckElement,
      recordScrobble,
      safePlayElement,
      syncDeckVolumes,
    ],
  );

  const handleDeckTimeUpdate = useCallback(
    (deckIndex: 0 | 1, el: HTMLAudioElement) => {
      if (deckIndex !== activeDeckIndexRef.current) return;
      if (activeRadioStationRef.current) return;
      const sec = Math.floor(el.currentTime);
      setPositionSec(sec);
      if (needsLyricsRef.current) {
        setLyricsPositionMs(Math.round(el.currentTime * 1000));
      }

      const cur = currentItemRef.current;
      const curDuration = durationSecRef.current;
      if (
        cur &&
        curDuration > 0 &&
        el.currentTime >= Math.min(30, curDuration * 0.5)
      ) {
        recordScrobble(cur, false, el.currentTime * 1000);
      }
      if (
        cur &&
        !jamSyncActiveRef.current &&
        el.currentTime >= 2 &&
        Date.now() - lastProgressSavedAtRef.current >= 10_000
      ) {
        flushPlaybackProgress(cur, el.currentTime * 1000, false);
      }

      const xfadeSec = crossfadeSecondsRef.current;
      const automixOn = automixEnabledRef.current;
      const isHidden =
        typeof document !== 'undefined' &&
        document.visibilityState === 'hidden';
      const transitionAllowed =
        !el.paused &&
        isPlayingRef.current &&
        !platformCaps.backgroundAudioContextRisk &&
        !isHidden &&
        !crossfadeInProgressRef.current &&
        !jamSyncActiveRef.current &&
        sleepTimerModeRef.current !== 'end-of-track' &&
        queueRef.current.repeat !== 'one' &&
        Number.isFinite(el.duration);
      if (automixOn) {
        const resolved = transitionAllowed ? resolveAutomixPlan(el) : null;
        if (resolved?.plan && el.currentTime >= resolved.plan.startAtSec) {
          const remaining = el.duration - el.currentTime;
          if (remaining > 0.5) {
            beginDeckCrossfade(deckIndex, el, remaining, {
              plan: resolved.plan,
              outgoing: resolved.outgoing,
              incoming: resolved.incoming,
            });
          }
        }
        // No plan (same album, very short track): play gapless.
        return;
      }
      if (
        xfadeSec > 0 &&
        !el.paused &&
        isPlayingRef.current &&
        !platformCaps.backgroundAudioContextRisk &&
        !isHidden &&
        !crossfadeInProgressRef.current &&
        !jamSyncActiveRef.current &&
        sleepTimerModeRef.current !== 'end-of-track' &&
        Number.isFinite(el.duration) &&
        el.duration > xfadeSec + 1.5
      ) {
        const remaining = el.duration - el.currentTime;
        if (remaining > 0.1 && remaining <= xfadeSec) {
          beginDeckCrossfade(deckIndex, el, remaining);
        }
      }
    },
    [
      beginDeckCrossfade,
      flushPlaybackProgress,
      platformCaps.backgroundAudioContextRisk,
      recordScrobble,
      resolveAutomixPlan,
      setPositionSec,
    ],
  );

  const currentQueueItemId = currentItem?.queueItemId ?? null;
  useEffect(() => {
    setIsRunOut(false);
  }, [currentQueueItemId, isPlaying]);

  const handleDeckEnded = useCallback(
    (deckIndex: 0 | 1, el: HTMLAudioElement) => {
      if (deckIndex !== activeDeckIndexRef.current) return;
      if (activeRadioStationRef.current) {
        setIsPlaying(false);
        return;
      }

      const cur = currentItemRef.current;
      if (cur) {
        const completedMs =
          cur.track.durationMs || durationSecRef.current * 1000;
        recordScrobble(cur, true, completedMs);
        flushPlaybackProgress(cur, completedMs, true);
      }

      if (sleepTimerModeRef.current === 'end-of-track') {
        setIsPlaying(false);
        setSleepTimerMode('off');
        setSleepTimerEndsAtMs(null);
        setSleepTimerSnapshotSec(null);
        setSleepTimerRemainingSec(null);
        pushToast('Schlaf-Timer beendet — Wiedergabe gestoppt', 'info');
        return;
      }

      const currentQueue = queueRef.current;
      if (currentQueue.repeat === 'one' && !jamSyncActiveRef.current) {
        el.currentTime = 0;
        setPositionSec(0);
        setLyricsPositionMs(0);
        void safePlayElement(el);
        return;
      }

      const advanceRes = advanceQueueTrack(currentQueue, 'next', {
        autoEnded: true,
      });
      if (advanceRes.wrappedOrStopped) {
        setQueue(advanceRes.state);
        setIsPlaying(false);
        setIsRunOut(true);
        return;
      }

      const nextQueued = getCurrentQueueItem(advanceRes.state);
      if (nextQueued && cur && nextQueued.queueItemId === cur.queueItemId) {
        el.currentTime = 0;
        setPositionSec(0);
        setLyricsPositionMs(0);
        scrobbledQueueItemIdRef.current = null;
        playingNowQueueItemIdRef.current = null;
        setQueue(advanceRes.state);
        setIsPlaying(true);
        void safePlayElement(el);
        return;
      }

      const isBackgroundOrIos =
        platformCaps.backgroundAudioContextRisk ||
        (typeof document !== 'undefined' &&
          document.visibilityState === 'hidden');

      if (nextQueued && isBackgroundOrIos) {
        // On iOS Safari/PWA or when backgrounded, switching to a second <audio> element
        // fails without a foreground gesture. Reuse the active element synchronously inside `ended`.
        const nextUrl = buildTrackStreamUrl(
          nextQueued.track.id,
          streamFormatRef.current,
          nextQueued.track,
        );
        const nextLoadKey = `${nextQueued.queueItemId}:${nextUrl}`;
        deckLoadedKeysRef.current[deckIndex] = nextLoadKey;
        el.src = nextUrl;
        el.load();
        setPositionSec(0);
        setLyricsPositionMs(0);
        setQueue(advanceRes.state);
        setIsPlaying(true);
        void safePlayElement(el);
        return;
      }

      const standbyIdx = getStandbyDeckIndex(deckIndex);
      const standbyEl = getDeckElement(standbyIdx);

      if (nextQueued && standbyEl) {
        const nextUrl = buildTrackStreamUrl(
          nextQueued.track.id,
          streamFormatRef.current,
          nextQueued.track,
        );
        const nextLoadKey = `${nextQueued.queueItemId}:${nextUrl}`;
        if (deckLoadedKeysRef.current[standbyIdx] === nextLoadKey) {
          activeDeckIndexRef.current = standbyIdx;
          effectsControllerRef.current?.setActiveMediaElement(standbyEl, el);
          deckLoadedKeysRef.current[deckIndex] = null;
          el.pause();
          el.removeAttribute('src');
          el.load();
          syncDeckVolumes();
          setQueue(advanceRes.state);
          setIsPlaying(true);
          void safePlayElement(standbyEl);
          return;
        }
      }

      setQueue(advanceRes.state);
      setIsPlaying(true);
    },
    [
      buildTrackStreamUrl,
      flushPlaybackProgress,
      getDeckElement,
      getStandbyDeckIndex,
      platformCaps.backgroundAudioContextRisk,
      pushToast,
      recordScrobble,
      safePlayElement,
      setPositionSec,
      syncDeckVolumes,
    ],
  );

  speakerEventsRef.current = {
    onTick: (seconds) => {
      const cur = currentItemRef.current;
      if (!cur || activeRadioStationRef.current) return;
      if (seconds >= Math.min(30, durationSecRef.current * 0.5)) {
        recordScrobble(cur, false, seconds * 1000);
      }
      if (
        seconds >= 2 &&
        Date.now() - lastProgressSavedAtRef.current >= 10_000
      ) {
        flushPlaybackProgress(cur, seconds * 1000, false);
      }
    },
    onTitleEnded: (item) => {
      recordScrobble(item, true, item.track.durationMs);
      flushPlaybackProgress(item, item.track.durationMs, true);
    },
    onQueueEnded: () => {
      isPlayingRef.current = false;
      setIsPlaying(false);
      setIsRunOut(true);
    },
    onSleepTimer: (mode, remainingSec) => {
      if (mode !== sleepTimerModeRef.current) setSleepTimerMode(mode);
      if (mode !== 'timed' || remainingSec === null) {
        setSleepTimerEndsAtMs(null);
        setSleepTimerSnapshotSec(null);
        setSleepTimerRemainingSec(null);
        return;
      }
      const endsAtMs = Date.now() + remainingSec * 1000;
      setSleepTimerSnapshotSec((prev) => prev ?? remainingSec);
      setSleepTimerEndsAtMs((prev) =>
        prev !== null && Math.abs(prev - endsAtMs) < 2500 ? prev : endsAtMs,
      );
    },
    readSleepTimer: () => ({
      mode: sleepTimerModeRef.current,
      minutes:
        sleepTimerEndsAtMs === null
          ? null
          : Math.max(0, sleepTimerEndsAtMs - Date.now()) / 60_000,
    }),
    onTakeOver: () => {
      leaveJamSync();
      cancelActiveCrossfade();
      queueStartedByUserRef.current = true;
      hasHydratedPlayerStateRef.current = true;
    },
  };

  const renderDeckElement = (deckIndex: 0 | 1) => (
    <audio
      ref={deckIndex === 0 ? deck0Ref : deck1Ref}
      preload="auto"
      playsInline
      className="hidden"
      onTimeUpdate={(e) => {
        if (isRemoteRef.current) return;
        handleDeckTimeUpdate(deckIndex, e.currentTarget);
      }}
      onLoadedMetadata={(e) => {
        if (deckIndex !== activeDeckIndexRef.current || isRemoteRef.current) {
          return;
        }
        if (activeRadioStationRef.current) return;
        const el = e.currentTarget;
        if (Number.isFinite(el.duration) && el.duration > 0) {
          setDurationSec(Math.max(1, Math.round(el.duration)));
        }
        reapplyActiveEffectsRef.current();
        syncDeckVolumes();
        applyPendingSeekToElement(el);
        syncMediaSessionPosition(el);
      }}
      onDurationChange={(e) => {
        if (deckIndex !== activeDeckIndexRef.current || isRemoteRef.current) {
          return;
        }
        if (activeRadioStationRef.current) return;
        const el = e.currentTarget;
        if (Number.isFinite(el.duration) && el.duration > 0) {
          setDurationSec(Math.max(1, Math.round(el.duration)));
        }
        applyPendingSeekToElement(el);
      }}
      onCanPlay={(e) => {
        if (deckIndex !== activeDeckIndexRef.current || isRemoteRef.current) {
          return;
        }
        if (activeRadioStationRef.current) return;
        applyPendingSeekToElement(e.currentTarget);
        if (!activeDeckReadyRef.current) {
          activeDeckReadyRef.current = true;
          setActiveDeckReadyVersion((v) => v + 1);
        }
      }}
      onError={(e) => {
        const el = e.currentTarget;
        if (!el.getAttribute('src')) return;
        if (deckIndex !== activeDeckIndexRef.current) {
          deckLoadedKeysRef.current[deckIndex] = null;
          el.removeAttribute('src');
          el.load();
          return;
        }
        const radioStation = activeRadioStationRef.current;
        if (radioStation) {
          deckLoadedKeysRef.current[deckIndex] = null;
          el.removeAttribute('src');
          el.load();
          if (isPlayingRef.current) {
            setIsPlaying(false);
            pushToast(
              `Radio-Stream „${radioStation.name}“ konnte nicht geladen werden`,
              'danger',
            );
          }
          return;
        }
        const cur = currentItemRef.current;
        if (!cur) return;
        if (
          el.src.includes('format=raw') &&
          el.error?.code !== MediaError.MEDIA_ERR_NETWORK &&
          fallbackTranscodeAttemptedRef.current !== cur.queueItemId
        ) {
          if (
            pendingSeekSecRef.current === null &&
            positionSecRef.current > 1
          ) {
            pendingSeekSecRef.current = positionSecRef.current;
          }
          fallbackTranscodeAttemptedRef.current = cur.queueItemId;
          const aacUrl = sonoraApi.getStreamUrl(cur.track.id, {
            format: 'aac',
            maxBitrate: 320,
          });
          deckLoadedKeysRef.current[deckIndex] = `${cur.queueItemId}:${aacUrl}`;
          el.src = aacUrl;
          el.load();
          if (isPlayingRef.current) {
            void safePlayElement(el);
          }
          return;
        }
        if (isPlayingRef.current) {
          if (streamGuard.retry(cur.queueItemId)) return;
          setIsPlaying(false);
          pushToast(
            `„${cur.track.title}“ konnte nicht geladen werden`,
            'danger',
          );
        }
      }}
      onPlay={(e) => {
        if (deckIndex !== activeDeckIndexRef.current || isRemoteRef.current) {
          return;
        }
        setIsPlaying(true);
        reapplyActiveEffectsRef.current();
        syncDeckVolumes();
        void effectsControllerRef.current?.resumeOnGesture();
        syncMediaSessionPosition(e.currentTarget);
      }}
      onPause={(e) => {
        // Ein ausgetauschter Abspieler hat nichts mehr zu melden.
        if (e.currentTarget !== getDeckElement(deckIndex)) return;
        if (deckIndex !== activeDeckIndexRef.current || isRemoteRef.current) {
          return;
        }
        if (crossfadeInProgressRef.current) return;
        // Ein Ladefehler hält auch an, um den kümmert sich onError.
        if (e.currentTarget.error) return;
        setIsPlaying(false);
        if (activeRadioStationRef.current) return;
        syncMediaSessionPosition(e.currentTarget);
        const cur = currentItemRef.current;
        if (cur && !jamSyncActiveRef.current) {
          const posMs = Math.max(
            0,
            Math.round(e.currentTarget.currentTime * 1000),
          );
          if (posMs >= 1000) {
            flushPlaybackProgress(cur, posMs, true);
          }
          persistPlayerQueueState(true);
        }
      }}
      onEnded={(e) => {
        if (isRemoteRef.current) return;
        handleDeckEnded(deckIndex, e.currentTarget);
      }}
    />
  );

  const shownVolumePercent = isRemote ? link.volumePercent : volumePercent;
  const shownMuted = isRemote ? link.isMuted : isMuted;
  const value = useMemo<PlayerContextValue>(
    () => ({
      queue,
      currentItem,
      activeRadioStation,
      isPlaying,
      getPositionSec,
      volumePercent: shownVolumePercent,
      isMuted: shownMuted,
      streamFormat,
      replayGainEnabled,
      replayGainMode,
      setReplayGainMode,
      replayGainPreampDb,
      setReplayGainPreampDb,
      playbackSpeed,
      setPlaybackSpeed,
      tenBandEq,
      setTenBandEq,
      applyTenBandEqPreset,
      crossfadeSeconds,
      setCrossfadeSeconds,
      automixEnabled,
      setAutomixEnabled,
      sleepTimerMode,
      sleepTimerRemainingSec: sleepTimerSnapshotSec,
      setSleepTimer,
      coverPalette,
      isPlayerSheetOpen,
      setPlayerSheetOpen,
      openFullscreenAtTab,
      isSignalPathOpen,
      setSignalPathOpen,
      playTrack,
      playTrackAtPosition,
      playTrackList,
      playRadioStation,
      stopRadio,
      enqueue,
      enqueueMany,
      playNext,
      togglePlayPause,
      nextTrack,
      prevTrack,
      seekToSeconds,
      setVolumePercent,
      toggleMute,
      selectQueueIndex,
      removeFromQueue,
      moveInQueue,
      clearQueue,
      toggleShuffle,
      cycleRepeat,
      setStreamFormat,
      setReplayGainEnabled,
      activePreset,
      activeCustomPresetId,
      effectIntensityPercent,
      isEffectBypassed: isEffectBypassed || isRemote,
      resolvedEffectSpec,
      customPresets,
      selectBuiltInPreset,
      selectCustomPreset,
      updatePresetParameter,
      borrowSound,
      resetPresetParameters,
      setEffectIntensityPercent,
      toggleEffectBypass,
      sampleSpectrumBars,
      syncFromJamState,
      setJamRemote,
      speaker: link.speaker,
      playOn: link.playOn,
      playHere: link.playHere,
    }),
    [
      activeCustomPresetId,
      activePreset,
      activeRadioStation,
      applyTenBandEqPreset,
      clearQueue,
      coverPalette,
      automixEnabled,
      crossfadeSeconds,
      currentItem,
      customPresets,
      cycleRepeat,
      effectIntensityPercent,
      enqueue,
      enqueueMany,
      getPositionSec,
      isEffectBypassed,
      isRemote,
      link.playHere,
      link.playOn,
      link.speaker,
      shownMuted,
      shownVolumePercent,
      isPlayerSheetOpen,
      isPlaying,
      isSignalPathOpen,
      moveInQueue,
      nextTrack,
      openFullscreenAtTab,
      playbackSpeed,
      playNext,
      playRadioStation,
      playTrack,
      playTrackAtPosition,
      playTrackList,
      prevTrack,
      queue,
      removeFromQueue,
      replayGainEnabled,
      replayGainMode,
      replayGainPreampDb,
      resetPresetParameters,
      resolvedEffectSpec,
      sampleSpectrumBars,
      seekToSeconds,
      selectBuiltInPreset,
      selectCustomPreset,
      selectQueueIndex,
      setAutomixEnabled,
      setCrossfadeSeconds,
      setEffectIntensityPercent,
      setPlaybackSpeed,
      setReplayGainEnabled,
      setReplayGainMode,
      setReplayGainPreampDb,
      setSleepTimer,
      setVolumePercent,
      sleepTimerMode,
      sleepTimerSnapshotSec,
      stopRadio,
      streamFormat,
      setJamRemote,
      syncFromJamState,
      tenBandEq,
      toggleEffectBypass,
      toggleMute,
      togglePlayPause,
      toggleShuffle,
      updatePresetParameter,
      borrowSound,
    ],
  );

  const timeValue = useMemo<PlayerTimeValue>(
    () => ({ positionSec, durationSec, sleepTimerRemainingSec }),
    [positionSec, durationSec, sleepTimerRemainingSec],
  );

  const isCurrentStarred = currentItem
    ? favoriteTrackIds.has(currentItem.track.id)
    : false;
  const activeCustomPresetName = activeCustomPresetId
    ? (customPresets.find((c) => c.id === activeCustomPresetId)?.name ?? null)
    : null;

  const handleOpenAlbum = useMemo(
    () =>
      onOpenAlbum
        ? (albumId: string) => {
            setPlayerSheetOpen(false);
            onOpenAlbum(albumId);
          }
        : undefined,
    [onOpenAlbum],
  );
  const handleOpenArtist = useMemo(
    () =>
      onOpenArtist
        ? (artistId: string) => {
            setPlayerSheetOpen(false);
            onOpenArtist(artistId);
          }
        : undefined,
    [onOpenArtist],
  );

  return (
    <PlayerContext.Provider value={value}>
      <PlayerTimeContext.Provider value={timeValue}>
        <Fragment key={deckGeneration}>
          {renderDeckElement(0)}
          {renderDeckElement(1)}
        </Fragment>

        {children}

        <AnimatePresence>
          {isPlayerSheetOpen && currentItem && !activeRadioStation ? (
            <FullscreenPlayer
              key="fullscreen-player"
              open={isPlayerSheetOpen}
              isRunOut={isRunOut}
              onClose={() => {
                setPlayerSheetOpen(false);
              }}
              sheetTab={sheetTab}
              onChangeSheetTab={setSheetTab}
              onOpenSignalPath={() => {
                setSignalPathOpen(true);
              }}
              onOpenAlbum={handleOpenAlbum}
              onOpenArtist={handleOpenArtist}
              currentItem={currentItem}
              nextItem={nextItem}
              queue={queue}
              isPlaying={isPlaying}
              positionSec={positionSec}
              durationSec={durationSec}
              volumePercent={shownVolumePercent}
              isMuted={shownMuted}
              speaker={link.speaker}
              streamFormat={streamFormat}
              coverPalette={coverPalette}
              isCurrentStarred={isCurrentStarred}
              crossfadeSeconds={crossfadeSeconds}
              sleepTimerMode={sleepTimerMode}
              sleepTimerRemainingSec={sleepTimerRemainingSec}
              trackLyrics={trackLyrics}
              isLoadingLyrics={isLoadingLyrics}
              activeLyricIndex={activeLyricIndex}
              activeLyricLineRef={activeLyricLineRef}
              lyricsOffsetMs={lyricsOffsetMs}
              onAdjustLyricsOffset={adjustLyricsOffset}
              activePreset={activePreset}
              activeCustomPresetId={activeCustomPresetId}
              customPresets={customPresets}
              effectIntensityPercent={effectIntensityPercent}
              isEffectBypassed={isEffectBypassed || isRemote}
              resolvedEffectSpec={resolvedEffectSpec}
              platformCaps={platformCaps}
              sampleSpectrumBars={sampleSpectrumBars}
              tenBandEq={tenBandEq}
              onSetTenBandEq={setTenBandEq}
              onApplyTenBandEqPreset={applyTenBandEqPreset}
              onToggleFavoriteTrack={onToggleFavoriteTrack}
              onTogglePlayPause={togglePlayPause}
              onNextTrack={nextTrack}
              onPrevTrack={prevTrack}
              onToggleShuffle={toggleShuffle}
              onCycleRepeat={cycleRepeat}
              onSeekToSeconds={seekToSeconds}
              onSetVolumePercent={setVolumePercent}
              onToggleMute={toggleMute}
              onRefreshLyrics={() => {
                loadCurrentTrackLyrics(currentItem.track.id, true);
              }}
              onSelectQueueIndex={selectQueueIndex}
              onMoveQueueItem={moveInQueue}
              onRemoveQueueItem={removeFromQueue}
              onClearQueue={clearQueue}
              onSelectBuiltInPreset={selectBuiltInPreset}
              onSelectCustomPreset={selectCustomPreset}
              onUpdatePresetParameter={updatePresetParameter}
              onNudgeEqNode={nudgeEqNode}
              onApplyEqStageNorm={applyEqStageNorm}
              onResetPresetParameters={resetPresetParameters}
              onSetEffectIntensityPercent={setEffectIntensityPercent}
              onToggleEffectBypass={toggleEffectBypass}
              onCreateCustomPreset={handleSaveCustomPreset}
              onUpdateCustomPreset={handleUpdateCustomPreset}
              onDeleteCustomPreset={handleDeleteCustomPreset}
            />
          ) : null}
        </AnimatePresence>

        <SignalPathSheet
          open={isSignalPathOpen}
          onClose={() => {
            setSignalPathOpen(false);
          }}
          currentItem={currentItem}
          speakerName={link.speaker?.friendlyName ?? null}
          isPlaying={isPlaying}
          streamFormat={streamFormat}
          onChangeStreamFormat={setStreamFormat}
          replayGainEnabled={replayGainEnabled}
          onToggleReplayGain={() => {
            setReplayGainEnabled(!replayGainEnabled);
          }}
          replayGainMode={replayGainMode}
          onChangeReplayGainMode={setReplayGainMode}
          replayGainPreampDb={replayGainPreampDb}
          onChangeReplayGainPreampDb={setReplayGainPreampDb}
          playbackSpeed={playbackSpeed}
          onChangePlaybackSpeed={setPlaybackSpeed}
          onSkipSeconds={(deltaSeconds) => {
            seekToSeconds(getPositionSec() + deltaSeconds);
          }}
          crossfadeSeconds={crossfadeSeconds}
          onChangeCrossfadeSeconds={setCrossfadeSeconds}
          automixEnabled={automixEnabled}
          onToggleAutomix={setAutomixEnabled}
          transitionsSupported={!platformCaps.backgroundAudioContextRisk}
          sleepTimerMode={sleepTimerMode}
          sleepTimerRemainingSec={sleepTimerRemainingSec}
          onSetSleepTimer={setSleepTimer}
          resolvedEffectSpec={resolvedEffectSpec}
          activeCustomPresetName={activeCustomPresetName}
          audioContextState={
            effectsControllerRef.current?.getAudioContextState() ??
            'uninitialized'
          }
        />
      </PlayerTimeContext.Provider>
    </PlayerContext.Provider>
  );
}
