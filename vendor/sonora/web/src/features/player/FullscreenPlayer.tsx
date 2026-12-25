import {
  type AudioEffectPresetDefinition,
  type BuiltInAudioPresetId,
  type CustomAudioPreset,
  type TenBandEqState,
  type TrackLyrics,
  type UpnpRendererDevice,
} from '@sonora/core';
import {
  AnimatePresence,
  motion,
  type MotionStyle,
  useReducedMotion,
} from 'motion/react';
import {
  type CSSProperties,
  type ReactNode,
  type RefObject,
  type TouchEvent,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { sonoraApi } from '../../client.js';
import { PlayerLinkText, resolvePlayerLinkHandlers } from './PlayerLinkText.js';
import {
  DOCK_COVER_FLIGHT,
  launchCoverFlight,
  peekCoverFlightKey,
  PLAYER_COVER_FLIGHT,
  useCoverFlightTarget,
} from '../../components/CoverFlight.js';
import {
  clampElasticOffset,
  resolveSwipeAxis,
  shouldTriggerSwipe,
  type SwipeAxis,
  triggerHapticFeedback,
} from '../../utils/gestures.js';
import { HeartIcon, MoonIcon } from '../../components/StudioIcons.js';
import { Cover } from '../../design-system/components.js';
import { lockPageScroll } from '../../design-system/Sheet.js';
import { formatDurationSeconds } from '../../design-system/theme.js';
import type { ResolvedAudioGraphSpec } from '../../player/effects-engine.js';
import {
  resolveInteractiveEqNode,
  type PlatformAudioCapabilities,
} from '../../player/effects-engine.js';
import type {
  QueueItem,
  QueueState,
  StreamFormatProfile,
} from '../../player/queue.js';
import { loadUiPrefs } from '../../prefs.js';
import {
  resolveAdaptiveDeviceTheme,
  SPEAKER_STYLES,
} from '../remote/speaker-styles.js';
import { useUpnpCast } from '../remote/UpnpCastContext.js';
import type { ExtractedCoverPalette } from './cover-colors.js';
import { EffectsStudioPanel } from './EffectsStudioPanel.js';
import { SpeakerArrival } from '../remote/SpeakerArrival.js';
import { DeviceLook } from './looks/DeviceLook.js';
import { RidgeLook } from './looks/RidgeLook.js';
import { SeasonScene } from '../../studio/SeasonScene.js';
import { CoverDepth } from './CoverDepth.js';
import { TurntableLook } from './looks/TurntableLook.js';
import { LyricsPanel } from './LyricsPanel.js';
import { ShareSheet, type ShareSubject } from '../share/ShareSheet.js';
import { PlayerLookSheet } from './PlayerLookSheet.js';
import { QueuePanel } from './QueuePanel.js';
import {
  type ArtworkStageViewMode,
  type FullscreenStageTab,
  resolveFullscreenStageLayout,
  type SleepTimerMode,
} from './types.js';
import { WaveformSeekbar } from './WaveformSeekbar.js';
import { resolveFilterWorld } from '../../studio/filter-worlds.js';
import {
  ChevronDownIcon,
  DiscIcon,
  LyricsIcon,
  NextIcon,
  PauseIcon,
  PlayIcon,
  PreviousIcon,
  QueueIcon,
  RemoteIcon,
  RepeatIcon,
  ShareIcon,
  ShuffleIcon,
  SoundIcon,
  VolumeIcon,
} from '../../studio/icons.js';
import { EASE, LAYOUT_ID, SPRING } from '../../studio/motion.js';
import { SoundPuck } from '../../studio/SoundPuck.js';
import { WorldAtmosphere } from '../../studio/WorldAtmosphere.js';
import { WorldCover } from '../../studio/WorldCover.js';
import { StudioAura } from '../../studio/StudioAura.js';

export interface FullscreenPlayerProps {
  open: boolean;
  onClose: () => void;
  sheetTab: FullscreenStageTab;
  onChangeSheetTab: (tab: FullscreenStageTab) => void;
  onOpenSignalPath: () => void;
  /** Jump to the album page of the current track (title link). */
  onOpenAlbum?: ((albumId: string) => void) | undefined;
  /** Jump to the artist page of the current track (artist link). */
  onOpenArtist?: ((artistId: string) => void) | undefined;
  currentItem: QueueItem;
  nextItem: QueueItem | null;
  queue: QueueState;
  isPlaying: boolean;
  positionSec: number;
  durationSec: number;
  volumePercent: number;
  /** Die Warteschlange ist gerade von selbst zu Ende gegangen. */
  isRunOut: boolean;
  isMuted: boolean;
  /** Verbundener Lautsprecher. Dann ist dieser Player seine Fernbedienung. */
  speaker: UpnpRendererDevice | null;
  streamFormat: StreamFormatProfile;
  coverPalette?: ExtractedCoverPalette | undefined;
  isCurrentStarred: boolean;
  crossfadeSeconds: number;
  sleepTimerMode: SleepTimerMode;
  sleepTimerRemainingSec: number | null;
  trackLyrics: TrackLyrics | null;
  isLoadingLyrics: boolean;
  activeLyricIndex: number;
  activeLyricLineRef: RefObject<HTMLButtonElement | null>;
  lyricsOffsetMs?: number | undefined;
  onAdjustLyricsOffset?: ((deltaMs: number | 'reset') => void) | undefined;
  activePreset: AudioEffectPresetDefinition;
  activeCustomPresetId: string | null;
  customPresets: readonly CustomAudioPreset[];
  effectIntensityPercent: number;
  isEffectBypassed: boolean;
  resolvedEffectSpec: ResolvedAudioGraphSpec;
  platformCaps: PlatformAudioCapabilities;
  sampleSpectrumBars: (barCount?: number) => Float32Array;
  tenBandEq: TenBandEqState;
  onSetTenBandEq: (
    next: TenBandEqState | ((prev: TenBandEqState) => TenBandEqState),
  ) => void;
  onApplyTenBandEqPreset: (presetId: string) => void;
  onToggleFavoriteTrack: (trackId: string) => void;
  onTogglePlayPause: () => void;
  onNextTrack: () => void;
  onPrevTrack: () => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onSeekToSeconds: (seconds: number) => void;
  onSetVolumePercent: (percent: number) => void;
  onToggleMute: () => void;
  onRefreshLyrics: () => void;
  onSelectQueueIndex: (index: number) => void;
  onMoveQueueItem: (fromIndex: number, toIndex: number) => void;
  onRemoveQueueItem: (queueItemId: string) => void;
  onClearQueue: () => void;
  onSelectBuiltInPreset: (presetId: BuiltInAudioPresetId) => void;
  onSelectCustomPreset: (preset: CustomAudioPreset) => void;
  onUpdatePresetParameter: (key: string, value: number) => void;
  onNudgeEqNode: (deltaX: number, deltaY: number) => void;
  onApplyEqStageNorm: (normX: number, normY: number) => void;
  onResetPresetParameters: () => void;
  onSetEffectIntensityPercent: (percent: number) => void;
  onToggleEffectBypass: () => void;
  onCreateCustomPreset: (name: string) => Promise<void>;
  onUpdateCustomPreset: (id: string, name: string) => Promise<void>;
  onDeleteCustomPreset: (preset: CustomAudioPreset) => Promise<void>;
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  );
}

/** Umriss der Studio-Leiste als `clip-path`, damit der Player aus ihr aufklappt. */
function measureDockClip(): string {
  const fallback = 'inset(100% 10px 14px 10px round 28px)';
  if (typeof document === 'undefined') return fallback;
  const dock = document.querySelector('[data-studio-dock]');
  if (!dock) return fallback;
  const rect = dock.getBoundingClientRect();
  const top = Math.max(0, rect.top);
  const right = Math.max(0, window.innerWidth - rect.right);
  const bottom = Math.max(0, window.innerHeight - rect.bottom);
  const left = Math.max(0, rect.left);
  return `inset(${top.toFixed(1)}px ${right.toFixed(1)}px ${bottom.toFixed(1)}px ${left.toFixed(1)}px round 28px)`;
}

const WIDE_STAGE_QUERY = '(min-width: 1024px)';

function subscribeWideStage(onChange: () => void): () => void {
  const query = window.matchMedia(WIDE_STAGE_QUERY);
  query.addEventListener('change', onChange);
  return () => {
    query.removeEventListener('change', onChange);
  };
}

/** Ab 1024 px stehen Cover und Panel nebeneinander. */
function useIsWideStage(): boolean {
  return useSyncExternalStore(
    subscribeWideStage,
    () => window.matchMedia(WIDE_STAGE_QUERY).matches,
    () => false,
  );
}

/** Kurzform der Qualität, z. B. „FLAC 24/96“ oder „MP3 320“. */
export function formatSignalQuality(
  streamFormat: StreamFormatProfile,
  track: {
    codec: string;
    bitsPerSample?: number | null | undefined;
    sampleRateHz?: number | null | undefined;
  },
): string {
  if (streamFormat === 'opus') return 'Opus 512';
  if (streamFormat !== 'raw') return `${streamFormat.toUpperCase()} 320`;
  const codec = track.codec.toUpperCase();
  if (!track.sampleRateHz) return codec;
  const khz = String(Math.round(track.sampleRateHz / 100) / 10).replace(
    '.',
    ',',
  );
  return track.bitsPerSample
    ? `${codec} ${String(track.bitsPerSample)}/${khz}`
    : `${codec} ${khz} kHz`;
}

function ModeButton({
  label,
  active,
  badge,
  onClick,
  children,
}: {
  label: string;
  active: boolean;
  badge?: string | undefined;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <motion.button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      onClick={onClick}
      whileTap={{ scale: 0.84 }}
      transition={SPRING.bouncy}
      className="st-focus relative flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full"
      style={{
        color: active ? 'var(--st-accent)' : 'rgba(244,244,242,0.65)',
        transition: 'color 240ms ease',
      }}
    >
      {children}
      {badge ? (
        <span
          aria-hidden="true"
          className="absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-[var(--st-accent)] text-[10px] font-bold text-[var(--sn-accent-contrast)]"
        >
          {badge}
        </span>
      ) : null}
    </motion.button>
  );
}

const KaraokeStage = lazy(async () => ({
  default: (await import('../karaoke/KaraokeStage.js')).KaraokeStage,
}));

export function FullscreenPlayer({
  open,
  onClose,
  sheetTab: requestedTab,
  onChangeSheetTab,
  onOpenSignalPath,
  onOpenAlbum,
  onOpenArtist,
  currentItem,
  nextItem,
  queue,
  isPlaying,
  positionSec,
  durationSec,
  volumePercent,
  isRunOut,
  isMuted,
  speaker,
  streamFormat,
  coverPalette,
  isCurrentStarred,
  crossfadeSeconds,
  sleepTimerMode,
  sleepTimerRemainingSec,
  trackLyrics,
  isLoadingLyrics,
  activeLyricIndex,
  activeLyricLineRef,
  lyricsOffsetMs = 0,
  onAdjustLyricsOffset,
  activePreset,
  activeCustomPresetId,
  customPresets,
  effectIntensityPercent,
  isEffectBypassed,
  resolvedEffectSpec,
  platformCaps,
  sampleSpectrumBars,
  tenBandEq,
  onSetTenBandEq,
  onApplyTenBandEqPreset,
  onToggleFavoriteTrack,
  onTogglePlayPause,
  onNextTrack,
  onPrevTrack,
  onToggleShuffle,
  onCycleRepeat,
  onSeekToSeconds,
  onSetVolumePercent,
  onToggleMute,
  onRefreshLyrics,
  onSelectQueueIndex,
  onMoveQueueItem,
  onRemoveQueueItem,
  onClearQueue,
  onSelectBuiltInPreset,
  onSelectCustomPreset,
  onUpdatePresetParameter,
  onNudgeEqNode,
  onApplyEqStageNorm,
  onResetPresetParameters,
  onSetEffectIntensityPercent,
  onToggleEffectBypass,
  onCreateCustomPreset,
  onUpdateCustomPreset,
  onDeleteCustomPreset,
}: FullscreenPlayerProps) {
  // Filter und Equalizer rechnet dieses Gerät, am Lautsprecher gibt es sie nicht.
  const sheetTab =
    speaker && requestedTab === 'effects' ? 'now-playing' : requestedTab;
  const playerLinks = resolvePlayerLinkHandlers(
    currentItem.track,
    onOpenAlbum,
    onOpenArtist,
  );
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const closePlayerRef = useRef(onClose);

  const [chosenStageMode, setStageViewMode] =
    useState<ArtworkStageViewMode>('cover');
  // Der Rundgang führt den Plattenspieler vor, die eigene Wahl bleibt.
  const [isTurntableShown, setIsTurntableShown] = useState(false);
  const stageViewMode = isTurntableShown ? 'turntable' : chosenStageMode;
  useEffect(() => {
    const onShow = (event: Event) => {
      setIsTurntableShown(
        event instanceof CustomEvent && event.detail === true,
      );
    };
    window.addEventListener('sonora:show-turntable', onShow);
    return () => {
      window.removeEventListener('sonora:show-turntable', onShow);
    };
  }, []);
  const [isSinging, setIsSinging] = useState(false);
  const stopSinging = useCallback(() => {
    setIsSinging(false);
  }, []);
  const [isLookOpen, setIsLookOpen] = useState(false);
  const [shareSubject, setShareSubject] = useState<ShareSubject | null>(null);
  const remainingSec = Math.max(0, durationSec - positionSec);

  // Die Seite dahinter steht still, solange der Player alles verdeckt.
  useEffect(() => (open ? lockPageScroll() : undefined), [open]);

  // Focus Trap, Escape Handling & Focus Restoration
  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    const focusTimer = window.setTimeout(() => {
      dialogRef.current?.focus();
    }, 0);

    const handleKeyDown = (e: globalThis.KeyboardEvent) => {
      const hasOverlayModal = Array.from(
        document.querySelectorAll('[aria-modal="true"]'),
      ).some((el) => el !== dialogRef.current);
      if (hasOverlayModal) {
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        closePlayerRef.current();
        return;
      }
      if (e.key === 'Tab' && dialogRef.current) {
        const focusable = getFocusableElements(dialogRef.current);
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (!first || !last) return;
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', handleKeyDown);
      previousFocusRef.current?.focus();
    };
  }, [open]);

  const { openCastDrawer } = useUpnpCast();
  const [adaptiveDeviceUi, setAdaptiveDeviceUi] = useState(
    () => loadUiPrefs().adaptiveDeviceUi,
  );
  const [deviceThemePref, setDeviceThemePref] = useState(
    () => loadUiPrefs().deviceTheme,
  );
  useEffect(() => {
    const sync = () => {
      const next = loadUiPrefs();
      setAdaptiveDeviceUi(next.adaptiveDeviceUi);
      setDeviceThemePref(next.deviceTheme);
    };
    window.addEventListener('sonora:ui-prefs-changed', sync);
    return () => {
      window.removeEventListener('sonora:ui-prefs-changed', sync);
    };
  }, []);

  const prefersReducedMotion = useReducedMotion();
  // Kommt der Player per Cover-Flug aus der Studio-Leiste, fliegt das Cover und
  // die Fläche blendet nur ein; die Bedienelemente gleiten danach herein.
  const [arrivedByFlight] = useState(
    () => peekCoverFlightKey() === PLAYER_COVER_FLIGHT,
  );
  const followIn = arrivedByFlight ? 'sn-follow-in' : '';
  const followDelay = (step: number): CSSProperties | undefined =>
    arrivedByFlight
      ? { animationDelay: `${String(90 + step * 45)}ms` }
      : undefined;
  const stageCoverRef = useCoverFlightTarget<HTMLDivElement>(
    stageViewMode === 'cover' ? PLAYER_COVER_FLIGHT : null,
  );
  const stageCoverElRef = useRef<HTMLDivElement | null>(null);
  const setStageCover = useCallback(
    (el: HTMLDivElement | null) => {
      stageCoverElRef.current = el;
      return stageCoverRef(el);
    },
    [stageCoverRef],
  );
  const isWide = useIsWideStage();
  // Der Player klappt aus der Studio-Leiste auf und wieder in sie zurück.
  const [dockClip] = useState(measureDockClip);
  const [trackDirection, setTrackDirection] = useState<1 | -1>(1);
  const [sheetPullY, setSheetPullY] = useState(0);
  const [coverSwipeX, setCoverSwipeX] = useState(0);
  const [showHeartBurst, setShowHeartBurst] = useState(false);
  const lastCoverTapRef = useRef(0);
  const heartBurstTimerRef = useRef<number | null>(null);
  const sheetSwipeRef = useRef<{
    startX: number;
    startY: number;
    startTime: number;
    axis: SwipeAxis | null;
    dy: number;
  } | null>(null);
  const coverSwipeRef = useRef<{
    startX: number;
    startY: number;
    startTime: number;
    axis: SwipeAxis | null;
    dx: number;
    dy: number;
  } | null>(null);

  useEffect(() => {
    return () => {
      if (heartBurstTimerRef.current !== null) {
        window.clearTimeout(heartBurstTimerRef.current);
      }
    };
  }, []);

  if (!open) return null;

  const closePlayer = () => {
    if (
      stageViewMode === 'cover' &&
      stageCoverElRef.current?.isConnected === true
    ) {
      launchCoverFlight(DOCK_COVER_FLIGHT, stageCoverElRef.current);
    }
    onClose();
  };
  closePlayerRef.current = closePlayer;

  const handlePrevTrack = () => {
    setTrackDirection(-1);
    onPrevTrack();
  };
  const handleNextTrack = () => {
    setTrackDirection(1);
    onNextTrack();
  };

  const stage = resolveFullscreenStageLayout(sheetTab);
  const activeEffectBadge =
    activePreset.presetId !== 'off'
      ? isEffectBypassed
        ? 'Aus'
        : resolveFilterWorld(activePreset.presetId).shortName
      : tenBandEq.enabled
        ? 'EQ'
        : undefined;
  const sleepActive = sleepTimerMode !== 'off';
  const coverSrc512 = currentItem.track.coverArtPath
    ? sonoraApi.getCoverUrl(currentItem.track.id, '512')
    : null;

  const brandTheme = resolveAdaptiveDeviceTheme(
    speaker?.profile,
    adaptiveDeviceUi,
    deviceThemePref,
  );
  const togglePanelTab = (panel: 'lyrics' | 'queue' | 'effects') => {
    onChangeSheetTab(sheetTab === panel ? 'now-playing' : panel);
  };
  const showVolumeControl = speaker
    ? speaker.supportsVolume
    : !platformCaps.backgroundAudioContextRisk;

  const handleSheetTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    const touch = e.touches[0];
    if (!touch) return;
    const target = e.target as HTMLElement | null;
    if (
      target?.closest(
        'input[type="range"], [role="slider"], [role="application"], [data-no-sheet-swipe="true"], [data-cover-swipe-zone="true"], .sn-lyrics-viewport',
      )
    ) {
      return;
    }
    const scrollableParent = target?.closest<HTMLElement>('.overflow-y-auto');
    if (scrollableParent && scrollableParent.scrollTop > 4) {
      return;
    }
    sheetSwipeRef.current = {
      startX: touch.clientX,
      startY: touch.clientY,
      startTime: Date.now(),
      axis: null,
      dy: 0,
    };
  };

  const handleSheetTouchMove = (e: TouchEvent<HTMLDivElement>) => {
    const state = sheetSwipeRef.current;
    const touch = e.touches[0];
    if (!state || !touch) return;
    const dx = touch.clientX - state.startX;
    const dy = touch.clientY - state.startY;
    if (!state.axis) {
      const nextAxis = resolveSwipeAxis(dx, dy, 12);
      if (!nextAxis) return;
      state.axis = nextAxis;
    }
    if (state.axis !== 'vertical' || dy <= 0) {
      return;
    }
    const clampedY = clampElasticOffset(dy, 220, 0.78);
    state.dy = clampedY;
    setSheetPullY(clampedY);
  };

  const handleSheetTouchEnd = () => {
    const state = sheetSwipeRef.current;
    sheetSwipeRef.current = null;
    setSheetPullY(0);
    if (!state || state.axis !== 'vertical' || state.dy <= 0) return;
    if (shouldTriggerSwipe(state.dy, Date.now() - state.startTime, 92, 0.55)) {
      triggerHapticFeedback(10);
      closePlayer();
    }
  };

  const handleSheetTouchCancel = () => {
    sheetSwipeRef.current = null;
    setSheetPullY(0);
  };

  const handleCoverTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    const touch = e.touches[0];
    if (!touch) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button')) return;
    coverSwipeRef.current = {
      startX: touch.clientX,
      startY: touch.clientY,
      startTime: Date.now(),
      axis: null,
      dx: 0,
      dy: 0,
    };
  };

  const handleCoverTouchMove = (e: TouchEvent<HTMLDivElement>) => {
    const state = coverSwipeRef.current;
    const touch = e.touches[0];
    if (!state || !touch) return;
    const dx = touch.clientX - state.startX;
    const dy = touch.clientY - state.startY;
    if (!state.axis) {
      const nextAxis = resolveSwipeAxis(dx, dy, 10);
      if (!nextAxis) return;
      state.axis = nextAxis;
    }
    if (state.axis === 'horizontal') {
      const clampedX = clampElasticOffset(dx, 96, 0.8);
      state.dx = clampedX;
      state.dy = 0;
      setCoverSwipeX(clampedX);
    } else {
      state.dx = 0;
      state.dy = dy;
      if (dy > 0) {
        setSheetPullY(clampElasticOffset(dy, 220, 0.78));
      }
    }
  };

  const handleCoverTouchEnd = () => {
    const state = coverSwipeRef.current;
    coverSwipeRef.current = null;
    setCoverSwipeX(0);
    setSheetPullY(0);
    if (!state) return;
    const elapsed = Date.now() - state.startTime;
    if (!state.axis) {
      // Quick double-tap on cover toggles favorite with heart burst feedback
      const now = Date.now();
      if (now - lastCoverTapRef.current <= 300) {
        lastCoverTapRef.current = 0;
        triggerHapticFeedback(14);
        onToggleFavoriteTrack(currentItem.track.id);
        setShowHeartBurst(true);
        if (heartBurstTimerRef.current !== null) {
          window.clearTimeout(heartBurstTimerRef.current);
        }
        heartBurstTimerRef.current = window.setTimeout(() => {
          setShowHeartBurst(false);
        }, 550);
      } else {
        lastCoverTapRef.current = now;
      }
      return;
    }
    if (state.axis === 'horizontal') {
      if (shouldTriggerSwipe(state.dx, elapsed, 48)) {
        triggerHapticFeedback(12);
        if (state.dx < 0) {
          handleNextTrack();
        } else {
          handlePrevTrack();
        }
      }
    } else if (state.axis === 'vertical') {
      if (state.dy > 0 && shouldTriggerSwipe(state.dy, elapsed, 92, 0.55)) {
        triggerHapticFeedback(10);
        closePlayer();
      } else if (
        state.dy < 0 &&
        !stage.hasSidePanel &&
        shouldTriggerSwipe(state.dy, elapsed, 56, 0.5)
      ) {
        triggerHapticFeedback(10);
        onChangeSheetTab('queue');
      }
    }
  };

  const handleCoverTouchCancel = () => {
    coverSwipeRef.current = null;
    setCoverSwipeX(0);
    setSheetPullY(0);
  };

  const world = resolveFilterWorld(activePreset.presetId, isEffectBypassed);
  const showStage = !stage.hasSidePanel || isWide;
  const isLabOpen = stage.activePanel === 'effects';
  const stageTint =
    world.presetId === 'off'
      ? (coverPalette?.accentHex ?? '#ff8a5c')
      : world.tint;
  const labOwnsCover = isLabOpen && !isWide;
  const worldLyrics = {
    lines: trackLyrics?.isSynced ? trackLyrics.lines : [],
    activeIndex: activeLyricIndex,
    isLoading: isLoadingLyrics,
  };
  const puckNode = resolveInteractiveEqNode(activePreset, resolvedEffectSpec);
  const soundPuck =
    isLabOpen && world.presetId !== 'off' ? (
      <SoundPuck
        normX={puckNode.normX}
        normY={puckNode.normY}
        xLabel={puckNode.xLabel}
        yLabel={puckNode.yLabel}
        valueText={puckNode.hudText}
        tint={world.tint}
        onMove={onApplyEqStageNorm}
        onNudge={onNudgeEqNode}
        onReset={onResetPresetParameters}
      />
    ) : null;
  const artistName = currentItem.artistCredit ?? 'Unbekannter Künstler';
  const outputName = speaker?.friendlyName ?? 'Dieses Gerät';
  const qualityLabel = formatSignalQuality(streamFormat, currentItem.track);

  const panelTabs: {
    id: 'lyrics' | 'effects' | 'queue';
    label: string;
    icon: ReactNode;
    tint?: string | undefined;
  }[] = [
    { id: 'lyrics', label: 'Songtext', icon: <LyricsIcon size={21} /> },
    {
      id: 'effects',
      label: activeEffectBadge ?? 'Klang',
      icon: <SoundIcon size={21} />,
      tint: activeEffectBadge && !isEffectBypassed ? world.tint : undefined,
    },
    { id: 'queue', label: 'Als Nächstes', icon: <QueueIcon size={21} /> },
  ];
  const leadingTabs = panelTabs.filter(
    ({ id }) => id === 'lyrics' || (id === 'effects' && !speaker),
  );

  const renderPanelTab = (tab: (typeof panelTabs)[number]) => {
    const active = sheetTab === tab.id;
    return (
      <motion.button
        key={tab.id}
        type="button"
        data-tour={`player-${tab.id}`}
        aria-pressed={active}
        layout
        exit={{ opacity: 0, scale: 0.4 }}
        initial={{ opacity: 0, scale: 0.4 }}
        animate={{ opacity: 1, scale: 1 }}
        whileTap={{ scale: 0.92 }}
        transition={SPRING.snappy}
        onClick={() => {
          togglePanelTab(tab.id);
        }}
        className="st-focus relative flex h-[52px] min-w-0 flex-1 cursor-pointer flex-col items-center justify-center gap-1 rounded-2xl text-[11px] font-medium"
        style={{
          color:
            tab.tint ?? (active ? 'var(--st-text)' : 'rgba(244,244,242,0.72)'),
          transition: 'color 300ms ease',
        }}
      >
        {active ? (
          <motion.span
            layoutId={LAYOUT_ID.playerTab}
            layoutDependency={sheetTab}
            transition={SPRING.snappy}
            aria-hidden="true"
            className="absolute inset-x-1 inset-y-0 bg-white/14"
            style={{ borderRadius: 16 }}
          />
        ) : null}
        <span className="relative">{tab.icon}</span>
        <span className="relative max-w-full truncate px-1">{tab.label}</span>
      </motion.button>
    );
  };

  const favoriteButton = (
    <motion.button
      type="button"
      whileTap={{ scale: 0.82 }}
      transition={SPRING.bouncy}
      aria-label={
        isCurrentStarred ? 'Aus Favoriten entfernen' : 'Zu Favoriten hinzufügen'
      }
      aria-pressed={isCurrentStarred}
      data-tour="player-heart"
      onClick={() => {
        onToggleFavoriteTrack(currentItem.track.id);
      }}
      className="st-focus flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full bg-white/12"
      style={{
        color: isCurrentStarred ? 'var(--st-accent)' : 'var(--st-text)',
      }}
    >
      <span
        className={`flex ${isCurrentStarred ? 'st-pulse sn-heart-beat' : ''}`}
      >
        <HeartIcon
          filled={isCurrentStarred}
          className={`h-5 w-5 ${isCurrentStarred ? 'sn-heart-pop' : ''}`}
        />
      </span>
    </motion.button>
  );

  const transportButton = (
    label: string,
    icon: ReactNode,
    onClick: () => void,
    nudge: number,
    size: string,
  ) => (
    <motion.button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      whileTap={{ scale: 0.84, x: nudge }}
      transition={SPRING.bouncy}
      className={`st-focus flex shrink-0 cursor-pointer items-center justify-center rounded-full text-[var(--st-text)] ${size}`}
    >
      {icon}
    </motion.button>
  );

  const playButton = (compact: boolean) => (
    <motion.button
      type="button"
      aria-label={isPlaying ? 'Pause' : 'Wiedergabe'}
      onClick={onTogglePlayPause}
      whileTap={{ scale: 0.84 }}
      transition={SPRING.bouncy}
      className={`st-focus flex shrink-0 cursor-pointer items-center justify-center rounded-full text-[var(--st-text)] ${
        compact ? 'h-11 w-11' : 'h-[76px] w-[76px]'
      }`}
    >
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={isPlaying ? 'pause' : 'play'}
          initial={{ scale: 0.4, opacity: 0, rotate: -30 }}
          animate={{ scale: 1, opacity: 1, rotate: 0 }}
          exit={{ scale: 0.4, opacity: 0, rotate: 30 }}
          transition={SPRING.bouncy}
          className="flex"
        >
          {isPlaying ? (
            <PauseIcon size={compact ? 24 : 52} />
          ) : (
            <PlayIcon size={compact ? 24 : 52} />
          )}
        </motion.span>
      </AnimatePresence>
    </motion.button>
  );

  return (
    <motion.div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={`${currentItem.track.title} — Wiedergabe`}
      tabIndex={-1}
      data-theme="dark"
      data-device-theme={brandTheme}
      onTouchStart={handleSheetTouchStart}
      onTouchMove={handleSheetTouchMove}
      onTouchEnd={handleSheetTouchEnd}
      onTouchCancel={handleSheetTouchCancel}
      initial={
        prefersReducedMotion ? { opacity: 0 } : { clipPath: dockClip, y: 0 }
      }
      animate={
        prefersReducedMotion
          ? { opacity: 1 }
          : sheetPullY > 0
            ? {
                opacity: 1,
                y: sheetPullY,
                scale: Math.max(0.92, 1 - sheetPullY / 2000),
                clipPath: 'inset(0px 0px 0px 0px round 32px)',
              }
            : {
                opacity: 1,
                y: 0,
                scale: 1,
                clipPath: 'inset(0px 0px 0px 0px round 0px)',
              }
      }
      exit={
        prefersReducedMotion
          ? { opacity: 0 }
          : {
              clipPath: dockClip,
              y: 0,
              scale: 1,
              opacity: 0,
              transition: {
                default: { duration: 0.42, ease: EASE.out },
                opacity: { duration: 0.16, delay: 0.24 },
              },
            }
      }
      transition={
        prefersReducedMotion
          ? { duration: 0.15 }
          : sheetPullY > 0
            ? { duration: 0 }
            : { duration: 0.5, ease: EASE.out }
      }
      className="fixed inset-0 z-[var(--sn-z-fullscreen)] flex flex-col overflow-hidden text-[var(--st-text)] outline-none"
      style={
        {
          '--st-wave-played':
            world.presetId === 'off' ? 'var(--st-text)' : world.tint,
          '--st-wave-hover': 'rgba(244,244,242,0.45)',
          '--st-wave-rest': 'rgba(244,244,242,0.26)',
        } as MotionStyle
      }
    >
      <StudioAura
        colorA="var(--st-aura-a)"
        colorB="var(--st-aura-b)"
        intensity={1}
        coverOpacity={world.presetId === 'off' ? 0.6 : 0.2}
        coverSrc={
          currentItem.track.coverArtPath
            ? sonoraApi.getCoverUrl(currentItem.track.id, '128')
            : null
        }
      />
      <SeasonScene />
      <WorldAtmosphere
        world={world}
        sound={resolvedEffectSpec}
        isPlaying={isPlaying}
      />

      <header
        className="relative z-10 flex shrink-0 items-center gap-2 px-3 sm:px-6"
        style={{ paddingTop: 'calc(6px + env(safe-area-inset-top, 0px))' }}
      >
        <motion.button
          type="button"
          aria-label="Player schließen"
          title="Player schließen"
          onClick={closePlayer}
          whileTap={{ scale: 0.86, y: 3 }}
          transition={SPRING.snappy}
          className="st-focus flex h-11 w-11 cursor-pointer items-center justify-center rounded-full"
        >
          <ChevronDownIcon size={24} />
        </motion.button>
        <div className="flex min-w-0 flex-1 justify-center">
          <span
            aria-hidden="true"
            className="h-[5px] w-10 rounded-full bg-white/30"
          />
        </div>
        <motion.button
          type="button"
          onClick={() => {
            setShareSubject({
              kind: 'track',
              track: currentItem.track,
              artist: currentItem.artistCredit ?? 'Unbekannter Künstler',
              lineIndex: activeLyricIndex,
            });
          }}
          aria-label="Lied teilen"
          data-tour="player-share"
          title="Lied teilen"
          aria-haspopup="dialog"
          whileTap={{ scale: 0.86, y: -3 }}
          transition={SPRING.snappy}
          className="st-focus flex h-11 w-11 cursor-pointer items-center justify-center rounded-full"
        >
          <ShareIcon size={22} />
        </motion.button>
        <motion.button
          type="button"
          onClick={() => {
            setIsLookOpen(true);
          }}
          aria-label="Aussehen des Players ändern"
          title="Aussehen des Players ändern"
          data-tour="player-look"
          aria-haspopup="dialog"
          whileTap={{ scale: 0.86, rotate: 90 }}
          transition={SPRING.snappy}
          className="st-focus flex h-11 w-11 cursor-pointer items-center justify-center rounded-full"
        >
          <DiscIcon size={22} />
        </motion.button>
      </header>
      {/* Wischen im Blatt darf den Player dahinter nicht bewegen. */}
      <div
        onTouchStart={(event) => {
          event.stopPropagation();
        }}
        onTouchMove={(event) => {
          event.stopPropagation();
        }}
        onTouchEnd={(event) => {
          event.stopPropagation();
        }}
      >
        <Suspense fallback={null}>
          <AnimatePresence>
            {isSinging ? (
              <KaraokeStage
                key="karaoke"
                trackLyrics={trackLyrics}
                isLoadingLyrics={isLoadingLyrics}
                lyricsOffsetMs={lyricsOffsetMs}
                onClose={stopSinging}
              />
            ) : null}
          </AnimatePresence>
        </Suspense>
        <ShareSheet
          subject={shareSubject}
          onClose={() => {
            setShareSubject(null);
          }}
        />
        <PlayerLookSheet
          open={isLookOpen}
          look={brandTheme === 'sonora' ? stageViewMode : brandTheme}
          title={currentItem.track.title}
          coverSrc={coverSrc512}
          onChooseStage={(mode) => {
            setStageViewMode(mode);
            if (stage.hasSidePanel && !isWide) onChangeSheetTab('now-playing');
          }}
          onClose={() => {
            setIsLookOpen(false);
          }}
        />
      </div>

      {/* Schmale Kopfzeile, in die das Cover schrumpft, sobald ein Panel offen ist */}
      {stage.hasSidePanel && !isWide ? (
        <div className="relative z-10 flex shrink-0 items-center gap-3 px-5 pb-2 pt-1">
          <button
            type="button"
            onClick={() => {
              onChangeSheetTab('now-playing');
            }}
            aria-label="Zurück zur Cover-Ansicht"
            className="st-focus flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-xl text-left"
          >
            {labOwnsCover ? null : (
              <motion.div
                layoutId={LAYOUT_ID.playerCover}
                layoutDependency={stage.activePanel}
                transition={SPRING.soft}
                className="h-14 w-14 shrink-0 overflow-hidden"
                style={{ borderRadius: 10 }}
              >
                <Cover
                  title={currentItem.track.title}
                  subtitle={artistName}
                  src={coverSrc512}
                  size="fill"
                  className="rounded-none border-0"
                />
              </motion.div>
            )}
            <motion.div
              initial={{ opacity: 0, x: 12 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ ...SPRING.soft, delay: 0.08 }}
              className="min-w-0 flex-1"
            >
              <p className="truncate text-[15px] font-semibold">
                {currentItem.track.title}
              </p>
              <p className="truncate text-[13px] text-white/65">{artistName}</p>
            </motion.div>
          </button>
          {playButton(true)}
          {transportButton(
            'Nächster Titel',
            <NextIcon size={24} />,
            handleNextTrack,
            3,
            'h-11 w-11',
          )}
        </div>
      ) : null}

      <div
        className={`relative z-10 flex min-h-0 flex-1 flex-col px-6 sm:px-10 ${
          stage.hasSidePanel && !isWide ? 'overflow-hidden' : 'overflow-y-auto'
        }`}
      >
        {brandTheme !== 'sonora' && !stage.hasSidePanel ? (
          <DeviceLook
            brand={brandTheme}
            title={currentItem.track.title}
            subtitle={
              currentItem.albumTitle
                ? `${artistName} — ${currentItem.albumTitle}`
                : artistName
            }
            coverUrl={coverSrc512}
            isPlaying={isPlaying}
            isFavorite={isCurrentStarred}
            onToggleFavorite={() => onToggleFavoriteTrack(currentItem.track.id)}
            qualityLabel={speaker?.friendlyName ?? qualityLabel}
            canSetVolume={showVolumeControl}
            isRemote={speaker !== null}
            world={
              world.presetId === 'off'
                ? null
                : { name: world.shortName, tint: world.tint }
            }
            onOpenSignalPath={onOpenSignalPath}
            currentTimeSec={positionSec}
            durationSec={durationSec}
            onSeekSeconds={onSeekToSeconds}
            volumePercent={volumePercent}
            isMuted={isMuted}
            onSetVolumePercent={onSetVolumePercent}
            onToggleMute={onToggleMute}
            onTogglePlay={onTogglePlayPause}
            onPrevious={handlePrevTrack}
            onNext={handleNextTrack}
            onStop={() => {
              if (isPlaying) onTogglePlayPause();
            }}
          />
        ) : (
          <div
            className={`mx-auto flex w-full min-h-0 flex-1 ${
              stage.hasSidePanel && isWide
                ? 'max-w-6xl items-center gap-14'
                : 'max-w-[440px] flex-col'
            }`}
          >
            {showStage ? (
              <div
                className={`flex flex-col justify-evenly gap-3 ${
                  stage.hasSidePanel
                    ? 'w-[340px] shrink-0 xl:w-[380px]'
                    : 'w-full flex-1 lg:justify-center lg:gap-7'
                }`}
              >
                <motion.div
                  layoutId={LAYOUT_ID.playerCover}
                  layoutDependency={stage.activePanel}
                  transition={SPRING.soft}
                  data-tour="player-stage"
                  className="mx-auto aspect-square"
                  style={{
                    borderRadius: 16,
                    width: stage.hasSidePanel
                      ? '100%'
                      : `min(100%, max(180px, calc(100dvh - ${showVolumeControl ? '492px' : '404px'})))`,
                  }}
                >
                  <motion.div
                    initial={false}
                    animate={{
                      scale: stageViewMode === 'cover' && !isPlaying ? 0.86 : 1,
                    }}
                    transition={SPRING.bouncy}
                    className="relative h-full w-full"
                  >
                    <SpeakerArrival speaker={speaker} />
                    <CoverDepth active={stageViewMode === 'cover'}>
                      <WorldCover
                        world={
                          stageViewMode === 'cover'
                            ? world
                            : resolveFilterWorld('off')
                        }
                        sound={resolvedEffectSpec}
                        isPlaying={isPlaying}
                        coverSrc={coverSrc512}
                        lyrics={worldLyrics}
                      >
                        <div
                          ref={setStageCover}
                          data-flight="true"
                          data-cover-swipe-zone="true"
                          onTouchStart={handleCoverTouchStart}
                          onTouchMove={handleCoverTouchMove}
                          onTouchEnd={handleCoverTouchEnd}
                          onTouchCancel={handleCoverTouchCancel}
                          style={{
                            transform:
                              coverSwipeX !== 0
                                ? `translate3d(${String(coverSwipeX)}px, 0, 0) rotate(${String(coverSwipeX * 0.04)}deg)`
                                : 'scale(calc(1 + var(--st-beat) * 0.014))',
                            transition:
                              coverSwipeX !== 0
                                ? 'none'
                                : 'transform 110ms ease-out',
                            boxShadow:
                              stageViewMode === 'cover'
                                ? '0 36px 70px -22px rgba(0,0,0,0.7), 0 0 0 0.5px rgba(255,255,255,0.14)'
                                : undefined,
                          }}
                          className={`st-pulse relative h-full w-full ${stageViewMode === 'cover' ? 'overflow-hidden rounded-2xl' : ''}`}
                        >
                          {showHeartBurst ? (
                            <div
                              aria-hidden="true"
                              className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center bg-black/20"
                            >
                              <HeartIcon
                                filled
                                className="sn-heart-burst relative w-16 h-16 text-brand drop-shadow-[0_8px_20px_rgba(0,0,0,0.45)]"
                              />
                            </div>
                          ) : null}

                          <AnimatePresence
                            mode="popLayout"
                            initial={false}
                            custom={trackDirection}
                          >
                            <motion.div
                              key={`${stageViewMode}-${currentItem.track.id}`}
                              custom={trackDirection}
                              variants={
                                prefersReducedMotion
                                  ? {
                                      enter: { opacity: 0 },
                                      center: { opacity: 1 },
                                      exit: { opacity: 0 },
                                    }
                                  : {
                                      enter: (dir: number) => ({
                                        opacity: 0,
                                        x: dir * 56,
                                        rotate: dir * 2.5,
                                        scale: 0.94,
                                      }),
                                      center: {
                                        opacity: 1,
                                        x: 0,
                                        rotate: 0,
                                        scale: 1,
                                      },
                                      exit: (dir: number) => ({
                                        opacity: 0,
                                        x: -dir * 56,
                                        rotate: -dir * 2.5,
                                        scale: 0.94,
                                      }),
                                    }
                              }
                              initial="enter"
                              animate="center"
                              exit="exit"
                              transition={
                                prefersReducedMotion
                                  ? { duration: 0.15 }
                                  : {
                                      type: 'spring',
                                      stiffness: 340,
                                      damping: 30,
                                      mass: 0.85,
                                    }
                              }
                              className="w-full h-full"
                            >
                              {stageViewMode === 'cover' ? (
                                <Cover
                                  title={currentItem.track.title}
                                  subtitle={
                                    currentItem.artistCredit ??
                                    'Unbekannter Künstler'
                                  }
                                  src={coverSrc512}
                                  size="fill"
                                  className="cover-depth__image border-0 rounded-none"
                                />
                              ) : stageViewMode === 'turntable' ? (
                                <TurntableLook
                                  title={currentItem.track.title}
                                  subtitle={artistName}
                                  coverSrc={coverSrc512}
                                  isPlaying={isPlaying}
                                  positionSec={positionSec}
                                  durationSec={durationSec}
                                  playbackRate={resolvedEffectSpec.playbackRate}
                                  waveformPeaks={
                                    currentItem.track.waveformPeaks
                                  }
                                  tint={stageTint}
                                  isRunOut={isRunOut}
                                  runOutVolume={
                                    isMuted || speaker ? 0 : volumePercent / 100
                                  }
                                  onSeekSeconds={onSeekToSeconds}
                                />
                              ) : (
                                <RidgeLook
                                  title={currentItem.track.title}
                                  isPlaying={isPlaying}
                                  sampleSpectrumBars={sampleSpectrumBars}
                                  colorNear={stageTint}
                                  colorFar={
                                    world.presetId === 'off'
                                      ? (coverPalette?.mesh2Hex ?? stageTint)
                                      : world.auraB
                                  }
                                />
                              )}
                            </motion.div>
                          </AnimatePresence>
                        </div>
                      </WorldCover>
                    </CoverDepth>
                    {soundPuck}
                  </motion.div>
                </motion.div>

                <div
                  className={`flex items-center gap-3 ${followIn}`}
                  style={followDelay(0)}
                >
                  <div className="min-w-0 flex-1 overflow-hidden">
                    <AnimatePresence
                      mode="popLayout"
                      initial={false}
                      custom={trackDirection}
                    >
                      <motion.div
                        key={currentItem.track.id}
                        initial={
                          prefersReducedMotion
                            ? { opacity: 0 }
                            : {
                                opacity: 0,
                                x: trackDirection * 36,
                                filter: 'blur(6px)',
                              }
                        }
                        animate={{ opacity: 1, x: 0, filter: 'blur(0px)' }}
                        exit={
                          prefersReducedMotion
                            ? { opacity: 0 }
                            : {
                                opacity: 0,
                                x: trackDirection * -36,
                                filter: 'blur(6px)',
                              }
                        }
                        transition={SPRING.soft}
                      >
                        <h2 className="st-display text-[22px] font-bold leading-tight sm:text-[26px]">
                          <PlayerLinkText
                            onClick={playerLinks.openAlbum}
                            label={`Zum Album ${currentItem.albumTitle ?? currentItem.track.title}`}
                          >
                            {currentItem.track.title}
                          </PlayerLinkText>
                        </h2>
                        <div className="mt-0.5 text-[17px] text-white/70">
                          <PlayerLinkText
                            onClick={playerLinks.openArtist}
                            label={`Zum Künstler ${artistName}`}
                          >
                            {artistName}
                          </PlayerLinkText>
                        </div>
                      </motion.div>
                    </AnimatePresence>
                  </div>
                  {favoriteButton}
                </div>

                <div
                  data-tour="player-wave"
                  className={followIn}
                  style={followDelay(1)}
                >
                  <WaveformSeekbar
                    positionSec={positionSec}
                    durationSec={durationSec}
                    waveformPeaks={currentItem.track.waveformPeaks}
                    onSeekToSeconds={onSeekToSeconds}
                  />
                  <div className="st-tabular mt-1.5 grid grid-cols-[1fr_auto_1fr] items-center gap-2 text-[12px] font-medium text-white/65">
                    <span>{formatDurationSeconds(positionSec)}</span>
                    <motion.button
                      type="button"
                      onClick={onOpenSignalPath}
                      data-tour="player-signal"
                      whileTap={{ scale: 0.94 }}
                      transition={SPRING.snappy}
                      aria-label={`Signalweg, Qualität und Schlaf-Timer öffnen (${qualityLabel}, ${outputName})`}
                      className="st-focus relative flex h-7 min-w-0 cursor-pointer items-center gap-1.5 rounded-full bg-white/12 px-3 text-[11px] font-semibold text-white/90 after:absolute after:-inset-2"
                    >
                      {speaker ? (
                        <span
                          aria-hidden="true"
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{
                            background: SPEAKER_STYLES[speaker.profile].light,
                            boxShadow: `0 0 8px ${SPEAKER_STYLES[speaker.profile].light}`,
                          }}
                        />
                      ) : (
                        <>
                          <span className="shrink-0">{qualityLabel}</span>
                          <span aria-hidden="true">→</span>
                        </>
                      )}
                      <span className="max-w-[150px] truncate">
                        {outputName}
                      </span>
                      {sleepActive ? (
                        <span className="flex shrink-0 items-center gap-1 border-l border-white/25 pl-1.5">
                          <MoonIcon className="h-3 w-3" />
                          {sleepTimerRemainingSec !== null
                            ? formatDurationSeconds(sleepTimerRemainingSec)
                            : 'Ende'}
                        </span>
                      ) : null}
                    </motion.button>
                    <span className="text-right">
                      −{formatDurationSeconds(remainingSec)}
                    </span>
                  </div>
                </div>

                <div
                  data-tour="player-buttons"
                  className={`flex items-center justify-between ${followIn}`}
                  style={followDelay(2)}
                >
                  <ModeButton
                    label="Zufallswiedergabe umschalten"
                    active={queue.shuffle}
                    onClick={onToggleShuffle}
                  >
                    <ShuffleIcon size={21} />
                  </ModeButton>
                  {transportButton(
                    'Vorheriger Titel',
                    <PreviousIcon size={40} />,
                    handlePrevTrack,
                    -4,
                    'h-16 w-16',
                  )}
                  {playButton(false)}
                  {transportButton(
                    'Nächster Titel',
                    <NextIcon size={40} />,
                    handleNextTrack,
                    4,
                    'h-16 w-16',
                  )}
                  <ModeButton
                    label={`Wiederholen: ${
                      queue.repeat === 'one'
                        ? 'ein Titel'
                        : queue.repeat === 'all'
                          ? 'alle'
                          : 'aus'
                    }`}
                    active={queue.repeat !== 'off'}
                    onClick={onCycleRepeat}
                    badge={queue.repeat === 'one' ? '1' : undefined}
                  >
                    <RepeatIcon size={21} />
                  </ModeButton>
                </div>

                {/* Am iPhone regeln die Tasten die Lautstärke, ein Lautsprecher
                    bekommt hier seinen Regler. */}
                <AnimatePresence initial={false}>
                  {showVolumeControl ? (
                    <motion.div
                      key="volume"
                      initial={{ opacity: 0, height: 0, y: 24 }}
                      animate={{ opacity: 1, height: 40, y: 0 }}
                      exit={{ opacity: 0, height: 0, y: 24 }}
                      transition={SPRING.glide}
                    >
                      <div
                        className={`flex items-center gap-2 text-white/65 ${followIn}`}
                        style={followDelay(3)}
                      >
                        <button
                          type="button"
                          aria-label={
                            isMuted ? 'Ton einschalten' : 'Stummschalten'
                          }
                          aria-pressed={isMuted}
                          onClick={onToggleMute}
                          className="st-focus -ml-2.5 flex h-10 w-10 cursor-pointer items-center justify-center rounded-full"
                        >
                          <VolumeIcon
                            size={19}
                            level={isMuted ? 0 : volumePercent}
                          />
                        </button>
                        <input
                          type="range"
                          aria-label={
                            speaker
                              ? `Lautstärke von ${speaker.friendlyName}`
                              : 'Lautstärke'
                          }
                          min={0}
                          max={100}
                          step={1}
                          value={isMuted ? 0 : volumePercent}
                          style={
                            {
                              '--sn-slider-pct': `${String(isMuted ? 0 : volumePercent)}%`,
                            } as CSSProperties
                          }
                          onChange={(e) => {
                            onSetVolumePercent(Number(e.target.value));
                          }}
                          className="sn-slider st-slider flex-1"
                        />
                      </div>
                    </motion.div>
                  ) : null}
                </AnimatePresence>
              </div>
            ) : null}

            <AnimatePresence mode="wait">
              {stage.hasSidePanel ? (
                <motion.div
                  key={stage.activePanel}
                  initial={
                    prefersReducedMotion || isLabOpen
                      ? { opacity: isLabOpen ? 1 : 0 }
                      : { opacity: 0, y: 28, filter: 'blur(6px)' }
                  }
                  animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                  exit={{ opacity: 0, transition: { duration: 0.12 } }}
                  transition={SPRING.soft}
                  className={`min-h-0 flex-1 lg:max-h-[calc(100dvh-10.5rem)] ${
                    stage.activePanel === 'lyrics'
                      ? 'relative flex w-full flex-col'
                      : stage.activePanel === 'effects'
                        ? '-mx-6 overflow-y-auto lg:self-stretch overflow-x-hidden overscroll-contain px-6 pb-6 pt-1 [scrollbar-width:none]'
                        : '-mx-2 overflow-y-auto overscroll-contain px-2 pb-6 pt-2'
                  }`}
                >
                  {stage.activePanel === 'lyrics' ? (
                    <LyricsPanel
                      trackId={currentItem.track.id}
                      trackTitle={currentItem.track.title}
                      trackLyrics={trackLyrics}
                      isLoadingLyrics={isLoadingLyrics}
                      activeLyricIndex={activeLyricIndex}
                      activeLyricLineRef={activeLyricLineRef}
                      lyricsOffsetMs={lyricsOffsetMs}
                      onAdjustLyricsOffset={onAdjustLyricsOffset}
                      onRefreshLyrics={onRefreshLyrics}
                      onSeekToSeconds={onSeekToSeconds}
                      onOpenKaraoke={() => {
                        setIsSinging(true);
                      }}
                    />
                  ) : stage.activePanel === 'queue' ? (
                    <QueuePanel
                      queue={queue}
                      nextItem={nextItem}
                      crossfadeSeconds={crossfadeSeconds}
                      onSelectIndex={onSelectQueueIndex}
                      onMoveItem={onMoveQueueItem}
                      onRemoveItem={onRemoveQueueItem}
                      onClearQueue={onClearQueue}
                      onToggleShuffle={onToggleShuffle}
                      onCycleRepeat={onCycleRepeat}
                    />
                  ) : (
                    <EffectsStudioPanel
                      isPlaying={isPlaying}
                      activePreset={activePreset}
                      activeCustomPresetId={activeCustomPresetId}
                      customPresets={customPresets}
                      effectIntensityPercent={effectIntensityPercent}
                      isEffectBypassed={isEffectBypassed}
                      resolvedEffectSpec={resolvedEffectSpec}
                      platformCaps={platformCaps}
                      sampleSpectrumBars={sampleSpectrumBars}
                      tenBandEq={tenBandEq}
                      coverStage={
                        labOwnsCover ? (
                          <div className="flex justify-center pb-2 pt-3">
                            <motion.div
                              layoutId={LAYOUT_ID.playerCover}
                              layoutDependency={stage.activePanel}
                              transition={SPRING.soft}
                              className="relative aspect-square"
                              style={{ width: 'min(60vw, max(170px, 27dvh))' }}
                            >
                              <WorldCover
                                world={world}
                                sound={resolvedEffectSpec}
                                isPlaying={isPlaying}
                                coverSrc={coverSrc512}
                                lyrics={worldLyrics}
                              >
                                <div className="h-full w-full overflow-hidden rounded-2xl shadow-[var(--st-shadow-hero)]">
                                  <Cover
                                    title={currentItem.track.title}
                                    subtitle={artistName}
                                    src={coverSrc512}
                                    size="fill"
                                    className="rounded-none border-0"
                                  />
                                </div>
                              </WorldCover>
                              {soundPuck}
                            </motion.div>
                          </div>
                        ) : undefined
                      }
                      onSetTenBandEq={onSetTenBandEq}
                      onApplyTenBandEqPreset={onApplyTenBandEqPreset}
                      onSelectBuiltInPreset={onSelectBuiltInPreset}
                      onSelectCustomPreset={onSelectCustomPreset}
                      onUpdatePresetParameter={onUpdatePresetParameter}
                      onResetPresetParameters={onResetPresetParameters}
                      onSetEffectIntensityPercent={onSetEffectIntensityPercent}
                      onToggleEffectBypass={onToggleEffectBypass}
                      onCreateCustomPreset={onCreateCustomPreset}
                      onUpdateCustomPreset={onUpdateCustomPreset}
                      onDeleteCustomPreset={onDeleteCustomPreset}
                    />
                  )}
                </motion.div>
              ) : null}
            </AnimatePresence>
          </div>
        )}
      </div>

      <footer
        className={`relative z-10 mx-auto flex w-full max-w-[480px] shrink-0 px-4 pt-1 ${followIn}`}
        style={{
          ...followDelay(4),
          paddingBottom: 'calc(8px + env(safe-area-inset-bottom, 0px))',
        }}
      >
        <AnimatePresence initial={false} mode="popLayout">
          {leadingTabs.map(renderPanelTab)}
        </AnimatePresence>
        <motion.button
          layout
          transition={SPRING.soft}
          type="button"
          data-testid="hardware-themed-cast-button"
          data-tour="player-device"
          aria-label={`Ausgabegerät wählen (aktuell: ${outputName})`}
          onClick={() => {
            openCastDrawer();
          }}
          className="st-focus relative flex h-[52px] min-w-0 flex-1 cursor-pointer flex-col items-center justify-center gap-1 rounded-2xl text-[11px] font-medium"
          style={{
            color: speaker ? 'var(--st-accent)' : 'rgba(244,244,242,0.72)',
          }}
        >
          <RemoteIcon size={21} />
          <span className="max-w-full truncate px-1">
            {speaker ? outputName : 'Gerät'}
          </span>
        </motion.button>
        {panelTabs.slice(2).map(renderPanelTab)}
      </footer>
    </motion.div>
  );
}
