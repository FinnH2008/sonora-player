import {
  type AudioEffectPresetDefinition,
  BUILT_IN_TEN_BAND_EQ_PRESETS,
  type BuiltInAudioPresetId,
  type BuiltInTenBandEqPreset,
  clampNumberToRange,
  normalizeAudioPresetDefinition,
  TEN_BAND_EQ_FREQUENCIES,
  type TenBandEqState,
} from '@sonora/core';
import { SoftSwap } from './soft-swap.js';

export {
  BUILT_IN_TEN_BAND_EQ_PRESETS,
  type BuiltInTenBandEqPreset,
  TEN_BAND_EQ_FREQUENCIES,
  type TenBandEqState,
};

export type ReplayGainMode = 'off' | 'track' | 'album';

export const DEFAULT_TEN_BAND_EQ_STATE: TenBandEqState = {
  enabled: false,
  preampDb: 0,
  bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
};

export interface ReplayGainMetadata {
  enabled: boolean;
  mode?: ReplayGainMode | undefined;
  preampDb?: number | undefined;
  trackGainDb: number | null;
  trackPeak: number | null;
  albumGainDb?: number | null | undefined;
  albumPeak?: number | null | undefined;
}

export interface EffectsEngineOptions {
  intensity?: number; // 0..1 (default 1)
  bypass?: boolean; // true = A/B bypass active
  masterVolume?: number; // 0..1 (default 1)
  muted?: boolean;
  replayGain?: ReplayGainMetadata;
  disableReplayGainGraph?: boolean | undefined;
  tenBandEq?: TenBandEqState | undefined;
  playbackSpeed?: number | undefined;
}

export interface ResolvedAudioGraphSpec {
  presetId: BuiltInAudioPresetId;
  name: string;
  bypassed: boolean;
  intensity: number;
  playbackRate: number;
  preservesPitch: boolean;
  requiresHeadphonesHint: boolean;
  approximateLabel: string | null;
  highpassHz: number;
  lowpassHz: number;
  lowShelfHz: number;
  lowShelfGainDb: number;
  highShelfHz: number;
  highShelfGainDb: number;
  filterLfoRateHz: number;
  filterLfoDepthHz: number;
  saturationDrive: number;
  bitDepth: number;
  downsampleFactor: number;
  modDelayBaseMs: number;
  modDelayRateHz: number;
  modDelayDepthMs: number;
  modDelayMix: number;
  stereoWidth: number;
  vocalReduction: number;
  bassAnchorHz: number;
  panRotationHz: number;
  panDepth: number;
  reverbWetMix: number;
  reverbDecaySec: number;
  reverbDampingHz: number;
  reverbPreDelayMs: number;
  crackleLevel: number;
  compressorEnabled: boolean;
  compressorThresholdDb: number;
  compressorRatio: number;
  tenBandEq: TenBandEqState;
  makeupLinearGain: number;
  replayGainLinear: number;
  outputGainLinear: number;
  limiter: {
    thresholdDb: number;
    kneeDb: number;
    ratio: number;
    attackSec: number;
    releaseSec: number;
  };
}

export interface PlatformAudioCapabilities {
  isIosWebKit: boolean;
  isAndroidChrome: boolean;
  isStandalonePwa: boolean;
  supportsPreservesPitch: boolean;
  backgroundAudioContextRisk: boolean;
  backgroundNotice: string | null;
}

export const RAMP_TIME_CONSTANT_SEC = 0.018; // ~50ms 95% settle time, click-free
/** Ein neuer Hallraum füllt sich erst, deshalb blendet er langsamer ein. */
const REVERB_SWAP_TIME_CONSTANT_SEC = 0.04;

/**
 * Detects browser/OS capabilities based on the iOS PWA & preservesPitch technical spike.
 */
export function detectAudioPlatformCapabilities(
  userAgent = typeof navigator !== 'undefined' ? navigator.userAgent : '',
  standalone = typeof window !== 'undefined'
    ? (window.navigator as Navigator & { standalone?: boolean }).standalone ===
        true ||
      (typeof window.matchMedia === 'function' &&
        window.matchMedia('(display-mode: standalone)').matches)
    : false,
): PlatformAudioCapabilities {
  const ua = userAgent || '';
  const isIpadDesktopMode =
    !userAgent &&
    typeof navigator !== 'undefined' &&
    navigator.platform === 'MacIntel' &&
    navigator.maxTouchPoints > 1;
  const isIosDevice =
    isIpadDesktopMode ||
    /iPad|iPhone|iPod/i.test(ua) ||
    (/Macintosh/i.test(ua) && /Mobile/i.test(ua));
  const isWebKit =
    /AppleWebKit/i.test(ua) && !/Chrome|Chromium|Edg|OPR|Firefox/i.test(ua);
  const isIosWebKit = isIosDevice || (isWebKit && /Mobile/i.test(ua));
  const isAndroidChrome = /Android/i.test(ua) && /Chrome/i.test(ua);

  const supportsPreservesPitch =
    typeof HTMLMediaElement !== 'undefined'
      ? 'preservesPitch' in HTMLMediaElement.prototype ||
        'webkitPreservesPitch' in HTMLMediaElement.prototype ||
        'mozPreservesPitch' in HTMLMediaElement.prototype
      : true;

  const backgroundAudioContextRisk = isIosWebKit;
  const backgroundNotice = backgroundAudioContextRisk
    ? 'Auf iPhone und iPad wirken Filter nur, solange Sonora geöffnet ist. Bei gesperrtem Bildschirm läuft die Musik ohne Filter weiter, damit sie nicht abreißt.'
    : null;

  return {
    isIosWebKit,
    isAndroidChrome,
    isStandalonePwa: standalone,
    supportsPreservesPitch,
    backgroundAudioContextRisk,
    backgroundNotice,
  };
}

/**
 * Computes equal-power crossfade gain curves for outgoing & incoming audio decks (`cos`/`sin` half-pi law).
 */
export function computeEqualPowerGains(progress01: number): {
  outgoingGain: number;
  incomingGain: number;
} {
  const t = clampNumberToRange(progress01, 0, 1, 0);
  return {
    outgoingGain: Math.cos(t * 0.5 * Math.PI),
    incomingGain: Math.sin(t * 0.5 * Math.PI),
  };
}

/**
 * Computes ReplayGain linear multiplier safely bounded by track/album peak.
 */
export function computeReplayGainLinear(rg?: ReplayGainMetadata): number {
  if (!rg) {
    return 1;
  }
  const effectiveMode: ReplayGainMode =
    rg.mode ?? (rg.enabled ? 'track' : 'off');
  if (effectiveMode === 'off' || !rg.enabled) {
    return 1;
  }

  const gainDb =
    effectiveMode === 'album'
      ? (rg.albumGainDb ?? rg.trackGainDb ?? null)
      : (rg.trackGainDb ?? rg.albumGainDb ?? null);
  const peak =
    effectiveMode === 'album'
      ? (rg.albumPeak ?? rg.trackPeak ?? 1)
      : (rg.trackPeak ?? rg.albumPeak ?? 1);
  const preampDb = clampNumberToRange(rg.preampDb ?? 0, -12, 12, 0);

  if (gainDb === null) {
    if (Math.abs(preampDb) < 0.01) {
      return 1;
    }
    return clampNumberToRange(10 ** (preampDb / 20), 0.1, 2.5, 1);
  }

  const linear = 10 ** ((gainDb + preampDb) / 20);
  const peakSafe = peak > 0 ? Math.min(linear, 1 / peak) : linear;
  return clampNumberToRange(peakSafe, 0.1, 2.5, 1);
}

/**
 * Resolves a preset definition + runtime options into a clamped, deterministic audio graph specification.
 */
export function resolveEffectiveGraphSpec(
  rawDefinition: AudioEffectPresetDefinition,
  options: EffectsEngineOptions = {},
): ResolvedAudioGraphSpec {
  const def = normalizeAudioPresetDefinition(rawDefinition);
  const p = def.parameters;
  const intensity = clampNumberToRange(options.intensity ?? 1, 0, 1, 1);
  const bypassed =
    Boolean(options.bypass) || def.presetId === 'off' || intensity <= 0.001;
  const effIntensity = bypassed ? 0 : intensity;

  const lerp = (neutral: number, target: number): number =>
    neutral + (target - neutral) * effIntensity;

  const lerpLogHz = (neutralHz: number, targetHz: number): number => {
    const safeNeutral = Math.max(20, neutralHz);
    const safeTarget = Math.max(20, targetHz);
    return Math.exp(
      Math.log(safeNeutral) +
        (Math.log(safeTarget) - Math.log(safeNeutral)) * effIntensity,
    );
  };

  let playbackRate = 1.0;
  let preservesPitch = true;
  let highpassHz = 20;
  let lowpassHz = 20000;
  let lowShelfHz = 85;
  let lowShelfGainDb = 0;
  const highShelfHz = 6500;
  let highShelfGainDb = 0;
  let filterLfoRateHz = 0;
  let filterLfoDepthHz = 0;
  let saturationDrive = 0;
  let bitDepth = 16;
  let downsampleFactor = 1;
  let modDelayBaseMs = 0;
  let modDelayRateHz = 0;
  let modDelayDepthMs = 0;
  let modDelayMix = 0;
  let stereoWidth = 1;
  let vocalReduction = 0;
  let bassAnchorHz = 140;
  let panRotationHz = 0;
  let panDepth = 0;
  let reverbWetMix = 0;
  let reverbDecaySec = 2.0;
  let reverbDampingHz = 6000;
  let reverbPreDelayMs = 12;
  let crackleLevel = 0;
  let compressorEnabled = false;
  let compressorThresholdDb = -12;
  let compressorRatio = 1;

  if (!bypassed) {
    switch (def.presetId) {
      case 'slowed-reverb': {
        const targetRate = p['playbackRate'] ?? 0.84;
        playbackRate = lerp(1.0, targetRate);
        preservesPitch = false;
        lowpassHz = lerpLogHz(20000, p['lowpassHz'] ?? 5200);
        reverbWetMix = lerp(0, p['wetMix'] ?? 0.38);
        reverbDecaySec = p['reverbDecaySec'] ?? 3.2;
        reverbDampingHz = p['lowpassHz'] ?? 5200;
        reverbPreDelayMs = 18;
        break;
      }
      case 'nightcore': {
        const targetRate = p['playbackRate'] ?? 1.22;
        playbackRate = lerp(1.0, targetRate);
        preservesPitch = false;
        highShelfGainDb = lerp(0, p['highShelfGainDb'] ?? 1.5);
        break;
      }
      case 'lofi': {
        highpassHz = lerpLogHz(20, p['highpassHz'] ?? 180);
        lowpassHz = lerpLogHz(20000, p['lowpassHz'] ?? 3800);
        bitDepth = Math.round(lerp(16, p['bitDepth'] ?? 11));
        downsampleFactor = Math.max(
          1,
          Math.round(lerp(1, p['downsampleFactor'] ?? 4)),
        );
        modDelayBaseMs = 8;
        modDelayRateHz = p['wowRateHz'] ?? 0.85;
        modDelayDepthMs = lerp(0, p['wowDepthMs'] ?? 1.8);
        modDelayMix = lerp(0, 0.45);
        saturationDrive = lerp(0, p['drive'] ?? 0.32);
        crackleLevel = lerp(0, p['crackleLevel'] ?? 0.08);
        stereoWidth = lerp(1, p['stereoWidth'] ?? 0.55);
        break;
      }
      case '8d-audio': {
        panRotationHz = p['rotationHz'] ?? 0.12;
        panDepth = lerp(0, p['panDepth'] ?? 0.88);
        reverbWetMix = lerp(0, p['wetMix'] ?? 0.22);
        reverbDecaySec = 1.9;
        reverbDampingHz = 6500;
        reverbPreDelayMs = 10;
        break;
      }
      case 'bass-boost': {
        lowShelfHz = p['lowShelfHz'] ?? 85;
        lowShelfGainDb = lerp(0, p['lowShelfGainDb'] ?? 6.5);
        compressorEnabled = true;
        compressorThresholdDb = p['thresholdDb'] ?? -18;
        compressorRatio = lerp(1, p['ratio'] ?? 3.5);
        break;
      }
      case 'vaporwave': {
        playbackRate = lerp(1.0, p['playbackRate'] ?? 0.8);
        preservesPitch = false;
        lowpassHz = lerpLogHz(20000, p['lowpassHz'] ?? 4200);
        modDelayBaseMs = 14;
        modDelayRateHz = p['chorusRateHz'] ?? 0.9;
        modDelayDepthMs = lerp(0, p['chorusDepthMs'] ?? 4.5);
        modDelayMix = lerp(0, p['chorusMix'] ?? 0.35);
        reverbWetMix = lerp(0, 0.2);
        reverbDecaySec = 2.4;
        break;
      }
      case 'underwater': {
        lowpassHz = lerpLogHz(20000, p['lowpassHz'] ?? 480);
        filterLfoRateHz = p['lfoRateHz'] ?? 0.25;
        filterLfoDepthHz = lerp(0, p['lfoDepthHz'] ?? 220);
        reverbWetMix = lerp(0, p['wetMix'] ?? 0.35);
        reverbDecaySec = 2.6;
        reverbDampingHz = 1200;
        break;
      }
      case 'telephone-radio': {
        highpassHz = lerpLogHz(20, p['highpassHz'] ?? 450);
        lowpassHz = lerpLogHz(20000, p['lowpassHz'] ?? 2900);
        saturationDrive = lerp(0, p['drive'] ?? 0.48);
        stereoWidth = lerp(1, 0.2);
        break;
      }
      case 'concert-hall': {
        reverbDecaySec = p['reverbDecaySec'] ?? 4.8;
        reverbDampingHz = p['dampingHz'] ?? 5500;
        reverbPreDelayMs = p['preDelayMs'] ?? 28;
        reverbWetMix = lerp(0, p['wetMix'] ?? 0.42);
        break;
      }
      case 'mono-karaoke': {
        vocalReduction = lerp(0, p['vocalReduction'] ?? 0.75);
        bassAnchorHz = p['bassAnchorHz'] ?? 140;
        stereoWidth = vocalReduction < 0.05 ? lerp(1, 0) : 1;
        break;
      }
      case 'manual-speed-pitch': {
        const baseSpeed = p['playbackRate'] ?? 1.0;
        const semitones = p['pitchSemitones'] ?? 0;
        const lock = (p['lockPitchToSpeed'] ?? 0) >= 0.5;
        if (lock) {
          const pitchFactor = 2 ** (semitones / 12);
          playbackRate = clampNumberToRange(
            lerp(1.0, baseSpeed * pitchFactor),
            0.5,
            2.0,
            1.0,
          );
          preservesPitch = false;
        } else if (Math.abs(semitones) > 0.01) {
          const pitchFactor = 2 ** (semitones / 12);
          playbackRate = clampNumberToRange(
            lerp(1.0, baseSpeed * pitchFactor),
            0.5,
            2.0,
            1.0,
          );
          preservesPitch = false;
        } else {
          playbackRate = clampNumberToRange(
            lerp(1.0, baseSpeed),
            0.5,
            2.0,
            1.0,
          );
          preservesPitch = true;
        }
        break;
      }
      case 'off':
      default:
        break;
    }
  }

  if (
    options.playbackSpeed !== undefined &&
    Number.isFinite(options.playbackSpeed) &&
    Math.abs(options.playbackSpeed - 1) > 0.001
  ) {
    const clampedSpeed = clampNumberToRange(
      options.playbackSpeed,
      0.5,
      2.0,
      1.0,
    );
    if (
      bypassed ||
      def.presetId === 'off' ||
      (def.presetId !== 'slowed-reverb' &&
        def.presetId !== 'nightcore' &&
        def.presetId !== 'vaporwave' &&
        def.presetId !== 'manual-speed-pitch')
    ) {
      playbackRate = clampedSpeed;
      preservesPitch = true;
    }
  }

  const rawEq = options.tenBandEq;
  const tenBandEq: TenBandEqState = {
    enabled: Boolean(rawEq?.enabled) && !options.bypass,
    preampDb: clampNumberToRange(rawEq?.preampDb ?? 0, -12, 12, 0),
    bands: TEN_BAND_EQ_FREQUENCIES.map((_, idx) =>
      clampNumberToRange(rawEq?.bands[idx] ?? 0, -12, 12, 0),
    ),
  };

  const eqPreampDb = tenBandEq.enabled ? tenBandEq.preampDb : 0;
  const makeupDb =
    (bypassed ? 0 : def.makeupGainDb * effIntensity) + eqPreampDb;
  const makeupLinearGain = 10 ** (makeupDb / 20);
  const replayGainLinear = computeReplayGainLinear(options.replayGain);
  const masterLinear = options.muted
    ? 0
    : clampNumberToRange(options.masterVolume ?? 1, 0, 1, 1);
  const outputGainLinear = clampNumberToRange(
    masterLinear * replayGainLinear * makeupLinearGain,
    0,
    2.0,
    masterLinear,
  );

  return {
    presetId: def.presetId,
    name: def.name,
    bypassed,
    intensity: effIntensity,
    playbackRate: clampNumberToRange(playbackRate, 0.5, 2.0, 1.0),
    preservesPitch,
    requiresHeadphonesHint: def.requiresHeadphonesHint,
    approximateLabel: def.approximateLabel,
    highpassHz: clampNumberToRange(highpassHz, 20, 4000, 20),
    lowpassHz: clampNumberToRange(lowpassHz, 150, 20000, 20000),
    lowShelfHz: clampNumberToRange(lowShelfHz, 40, 250, 85),
    lowShelfGainDb: clampNumberToRange(lowShelfGainDb, -12, 12, 0),
    highShelfHz,
    highShelfGainDb: clampNumberToRange(highShelfGainDb, -6, 6, 0),
    filterLfoRateHz: clampNumberToRange(filterLfoRateHz, 0, 5, 0),
    filterLfoDepthHz: clampNumberToRange(filterLfoDepthHz, 0, 1000, 0),
    saturationDrive: clampNumberToRange(saturationDrive, 0, 1, 0),
    bitDepth: clampNumberToRange(bitDepth, 6, 16, 16),
    downsampleFactor: clampNumberToRange(downsampleFactor, 1, 16, 1),
    modDelayBaseMs: clampNumberToRange(modDelayBaseMs, 0, 30, 0),
    modDelayRateHz: clampNumberToRange(modDelayRateHz, 0, 5, 0),
    modDelayDepthMs: clampNumberToRange(modDelayDepthMs, 0, 15, 0),
    modDelayMix: clampNumberToRange(modDelayMix, 0, 0.85, 0),
    stereoWidth: clampNumberToRange(stereoWidth, 0, 1, 1),
    vocalReduction: clampNumberToRange(vocalReduction, 0, 1, 0),
    bassAnchorHz: clampNumberToRange(bassAnchorHz, 80, 250, 140),
    panRotationHz: clampNumberToRange(panRotationHz, 0, 2, 0),
    panDepth: clampNumberToRange(panDepth, 0, 1, 0),
    reverbWetMix: clampNumberToRange(reverbWetMix, 0, 0.9, 0),
    reverbDecaySec: clampNumberToRange(reverbDecaySec, 0.5, 8.0, 2.0),
    reverbDampingHz: clampNumberToRange(reverbDampingHz, 800, 16000, 6000),
    reverbPreDelayMs: clampNumberToRange(reverbPreDelayMs, 0, 100, 12),
    crackleLevel: clampNumberToRange(crackleLevel, 0, 0.25, 0),
    compressorEnabled,
    compressorThresholdDb: clampNumberToRange(
      compressorThresholdDb,
      -40,
      0,
      -18,
    ),
    compressorRatio: clampNumberToRange(compressorRatio, 1, 12, 1),
    tenBandEq,
    makeupLinearGain,
    replayGainLinear,
    outputGainLinear,
    limiter: {
      thresholdDb: -1.0,
      kneeDb: 0,
      ratio: 20,
      attackSec: 0.001,
      releaseSec: 0.08,
    },
  };
}

export interface EqCurvePoint {
  freqHz: number;
  gainDb: number;
  /** Normalized 0..1 logarithmic horizontal position (20 Hz -> 0, 20 kHz -> 1). */
  normX: number;
  /** Normalized 0..1 vertical position (+12 dB -> 0.08, 0 dB -> 0.5, -18 dB -> 0.94). */
  normY: number;
}

/**
 * Computes a logarithmic 20 Hz – 20 kHz frequency response curve in dB for the resolved DSP graph.
 */
export function computeEqFrequencyResponseCurve(
  spec: ResolvedAudioGraphSpec,
  pointCount = 48,
): ReadonlyArray<EqCurvePoint> {
  const safeCount = Math.max(8, Math.min(128, Math.floor(pointCount)));
  const minLog = Math.log10(20);
  const maxLog = Math.log10(20000);
  const points: EqCurvePoint[] = [];

  for (let i = 0; i < safeCount; i += 1) {
    const normX = i / (safeCount - 1);
    const freqHz = 10 ** (minLog + normX * (maxLog - minLog));

    let gainDb = 0;
    if (!spec.bypassed) {
      // 1. High-pass 2nd-order roll-off (12 dB/oct below highpassHz)
      if (spec.highpassHz > 22) {
        const ratio = spec.highpassHz / Math.max(10, freqHz);
        gainDb -= 10 * Math.log10(1 + ratio ** 4);
      }

      // 2. Low-shelf transition around lowShelfHz
      if (Math.abs(spec.lowShelfGainDb) > 0.05) {
        const shelfShape =
          1 / (1 + (freqHz / Math.max(20, spec.lowShelfHz)) ** 2.2);
        gainDb += spec.lowShelfGainDb * shelfShape;
      }

      // 3. Low-pass 2nd-order roll-off (12 dB/oct above lowpassHz)
      if (spec.lowpassHz < 19500) {
        const ratio = freqHz / Math.max(80, spec.lowpassHz);
        gainDb -= 10 * Math.log10(1 + ratio ** 4);
      }

      // 4. High-shelf air presence around highShelfHz
      if (Math.abs(spec.highShelfGainDb) > 0.05) {
        const airShape =
          1 / (1 + (Math.max(500, spec.highShelfHz) / freqHz) ** 2.2);
        gainDb += spec.highShelfGainDb * airShape;
      }

      // 5. Subtle mid-presence warmth when tape/tube saturation is active
      if (spec.saturationDrive > 0.02) {
        const midBell = Math.exp(-0.5 * (Math.log10(freqHz / 850) / 0.45) ** 2);
        gainDb += spec.saturationDrive * 3.2 * midBell;
      }

      // 6. Subtle spatial/reverb shimmer indicator in upper-mid contour
      if (spec.reverbWetMix > 0.02) {
        const hallBell = Math.exp(
          -0.5 * (Math.log10(freqHz / 2400) / 0.55) ** 2,
        );
        gainDb += spec.reverbWetMix * 2.4 * hallBell;
      }
    }

    // 7. 10-Band Parametric Studio Equalizer overlay (32 Hz – 16 kHz)
    if (spec.tenBandEq?.enabled) {
      gainDb += spec.tenBandEq.preampDb * 0.35;
      for (let b = 0; b < TEN_BAND_EQ_FREQUENCIES.length; b += 1) {
        const centerHz = TEN_BAND_EQ_FREQUENCIES[b] ?? 1000;
        const bandGain = spec.tenBandEq.bands[b] ?? 0;
        if (Math.abs(bandGain) > 0.02) {
          const octaveDist = Math.log2(freqHz / centerHz);
          const bell = Math.exp(-0.5 * (octaveDist / 0.52) ** 2);
          gainDb += bandGain * bell;
        }
      }
    }

    const clampedDb = clampNumberToRange(gainDb, -18, 12, 0);
    // Map +12 dB -> 0.10, 0 dB -> 0.50, -18 dB -> 0.92
    const normY =
      clampedDb >= 0
        ? 0.5 - (clampedDb / 12) * 0.4
        : 0.5 + (Math.abs(clampedDb) / 18) * 0.42;

    points.push({
      freqHz,
      gainDb: clampedDb,
      normX,
      normY: clampNumberToRange(normY, 0.06, 0.94, 0.5),
    });
  }

  return points;
}

export interface InteractiveEqNodeInfo {
  normX: number;
  normY: number;
  xLabel: string;
  yLabel: string;
  hudText: string;
}

function valueToNorm(val: number, min: number, max: number): number {
  if (max <= min) return 0.5;
  return clampNumberToRange((val - min) / (max - min), 0, 1, 0.5);
}

function valueToNormY(val: number, min: number, max: number): number {
  return 1 - valueToNorm(val, min, max);
}

function normToValue(
  norm: number,
  min: number,
  max: number,
  step: number,
): number {
  const clamped = clampNumberToRange(norm, 0, 1, 0.5);
  const raw = min + (max - min) * clamped;
  const stepped = Math.round(raw / step) * step;
  return Number(clampNumberToRange(stepped, min, max, min).toFixed(4));
}

function normYToValue(
  normY: number,
  min: number,
  max: number,
  step: number,
): number {
  return normToValue(1 - clampNumberToRange(normY, 0, 1, 0.5), min, max, step);
}

function formatNodeHz(hz: number): string {
  if (hz >= 1000) return `${(hz / 1000).toFixed(1).replace('.', ',')} kHz`;
  return `${hz < 10 ? hz.toFixed(2).replace('.', ',') : String(Math.round(hz))} Hz`;
}

function formatNodeDb(db: number): string {
  return `${db > 0 ? '+' : ''}${db.toFixed(1).replace('.', ',')} dB`;
}

function formatNodePercent(ratio: number): string {
  return `${String(Math.round(ratio * 100))} %`;
}

function formatNodeRate(rate: number): string {
  return `${rate.toFixed(2).replace('.', ',')}×`;
}

/**
 * Resolves the draggable XY control point position (0..1) and live HUD tooltip for the active preset.
 * Uses the exact inverse mapping of `mapInteractiveEqDragToParameters` so the node stays 1:1 with the cursor.
 */
export function resolveInteractiveEqNode(
  def: AudioEffectPresetDefinition,
  spec: ResolvedAudioGraphSpec,
): InteractiveEqNodeInfo {
  const p = def.parameters;

  switch (def.presetId) {
    case 'bass-boost': {
      const hz = p['lowShelfHz'] ?? spec.lowShelfHz;
      const db = p['lowShelfGainDb'] ?? spec.lowShelfGainDb;
      return {
        normX: valueToNorm(hz, 40, 200),
        normY: valueToNormY(db, 0, 12),
        xLabel: 'Bass bis',
        yLabel: 'Bass',
        hudText: `${formatNodeHz(hz)}, ${formatNodeDb(db)}`,
      };
    }
    case 'slowed-reverb': {
      const lp = p['lowpassHz'] ?? spec.lowpassHz;
      const wet = p['wetMix'] ?? spec.reverbWetMix;
      return {
        normX: valueToNorm(lp, 1500, 12000),
        normY: valueToNormY(wet, 0, 1),
        xLabel: 'Höhen bis',
        yLabel: 'Hall',
        hudText: `${formatNodeHz(lp)}, ${formatNodePercent(wet)} Hall`,
      };
    }
    case 'nightcore': {
      const rate = p['playbackRate'] ?? spec.playbackRate;
      const air = p['highShelfGainDb'] ?? spec.highShelfGainDb;
      return {
        normX: valueToNorm(rate, 1.1, 1.35),
        normY: valueToNormY(air, -3, 6),
        xLabel: 'Tempo',
        yLabel: 'Brillanz',
        hudText: `${formatNodeRate(rate)}, ${formatNodeDb(air)}`,
      };
    }
    case 'lofi': {
      const lp = p['lowpassHz'] ?? spec.lowpassHz;
      const drive = p['drive'] ?? spec.saturationDrive;
      return {
        normX: valueToNorm(lp, 2200, 6000),
        normY: valueToNormY(drive, 0, 1),
        xLabel: 'Höhen bis',
        yLabel: 'Verzerrung',
        hudText: `${formatNodeHz(lp)}, ${formatNodePercent(drive)} verzerrt`,
      };
    }
    case '8d-audio': {
      const rot = p['rotationHz'] ?? spec.panRotationHz;
      const depth = p['panDepth'] ?? spec.panDepth;
      return {
        normX: valueToNorm(rot, 0.03, 0.5),
        normY: valueToNormY(depth, 0, 1),
        xLabel: 'Umlauf',
        yLabel: 'Räumlichkeit',
        hudText: `${(1 / Math.max(rot, 0.01)).toFixed(1).replace('.', ',')} s pro Runde, ${formatNodePercent(depth)} Raum`,
      };
    }
    case 'concert-hall': {
      const damp = p['dampingHz'] ?? spec.reverbDampingHz;
      const wet = p['wetMix'] ?? spec.reverbWetMix;
      return {
        normX: valueToNorm(damp, 2000, 12000),
        normY: valueToNormY(wet, 0, 0.85),
        xLabel: 'Helligkeit des Raums',
        yLabel: 'Hall',
        hudText: `${formatNodeHz(damp)}, ${formatNodePercent(wet)} Hall`,
      };
    }
    case 'vaporwave': {
      const lp = p['lowpassHz'] ?? spec.lowpassHz;
      const mix = p['chorusMix'] ?? spec.modDelayMix;
      return {
        normX: valueToNorm(lp, 1800, 9000),
        normY: valueToNormY(mix, 0, 0.7),
        xLabel: 'Höhen bis',
        yLabel: 'Schwebung',
        hudText: `${formatNodeHz(lp)}, ${formatNodePercent(mix)} Schwebung`,
      };
    }
    case 'underwater': {
      const lp = p['lowpassHz'] ?? spec.lowpassHz;
      const wet = p['wetMix'] ?? spec.reverbWetMix;
      return {
        normX: valueToNorm(lp, 200, 1200),
        normY: valueToNormY(wet, 0, 0.8),
        xLabel: 'Höhen bis',
        yLabel: 'Hall',
        hudText: `${formatNodeHz(lp)}, ${formatNodePercent(wet)} Hall`,
      };
    }
    case 'telephone-radio': {
      const lp = p['lowpassHz'] ?? spec.lowpassHz;
      const drive = p['drive'] ?? spec.saturationDrive;
      return {
        normX: valueToNorm(lp, 2000, 4500),
        normY: valueToNormY(drive, 0.1, 1.0),
        xLabel: 'Höhen bis',
        yLabel: 'Verzerrung',
        hudText: `${formatNodeHz(lp)}, ${formatNodePercent(drive)} verzerrt`,
      };
    }
    case 'mono-karaoke': {
      const anchor = p['bassAnchorHz'] ?? spec.bassAnchorHz;
      const cut = p['vocalReduction'] ?? spec.vocalReduction;
      return {
        normX: valueToNorm(anchor, 80, 220),
        normY: valueToNormY(cut, 0, 1),
        xLabel: 'Bass schützen bis',
        yLabel: 'Stimme absenken',
        hudText: `${formatNodeHz(anchor)}, Stimme −${formatNodePercent(cut)}`,
      };
    }
    case 'manual-speed-pitch': {
      const rate = p['playbackRate'] ?? spec.playbackRate;
      const pitch = p['pitchSemitones'] ?? 0;
      return {
        normX: valueToNorm(rate, 0.5, 2.0),
        normY: valueToNormY(pitch, -12, 12),
        xLabel: 'Tempo',
        yLabel: 'Tonhöhe',
        hudText: `${formatNodeRate(rate)}, ${pitch > 0 ? '+' : ''}${String(pitch).replace('.', ',')} Halbtöne`,
      };
    }
    case 'off':
    default:
      return {
        normX: valueToNorm(85, 40, 200),
        normY: 0.5,
        xLabel: 'Frequenz',
        yLabel: 'Verstärkung',
        hudText: 'Kein Filter aktiv',
      };
  }
}

/**
 * Maps a normalized pointer drag (normX: 0..1, normY: 0..1) inside the EQ visualizer
 * to concrete parameter updates on the active preset (or switches 'off' -> 'bass-boost').
 */
export function mapInteractiveEqDragToParameters(
  presetId: BuiltInAudioPresetId,
  normX: number,
  normY: number,
): {
  targetPresetId: BuiltInAudioPresetId;
  updates: Record<string, number>;
} {
  const cx = clampNumberToRange(normX, 0, 1, 0.5);
  const cy = clampNumberToRange(normY, 0, 1, 0.5);
  const effectiveId: BuiltInAudioPresetId =
    presetId === 'off' ? 'bass-boost' : presetId;

  switch (effectiveId) {
    case 'bass-boost':
      return {
        targetPresetId: 'bass-boost',
        updates: {
          lowShelfHz: normToValue(cx, 40, 200, 1),
          lowShelfGainDb: normYToValue(cy, 0, 12, 0.1),
        },
      };
    case 'slowed-reverb':
      return {
        targetPresetId: 'slowed-reverb',
        updates: {
          lowpassHz: normToValue(cx, 1500, 12000, 50),
          wetMix: normYToValue(cy, 0, 1, 0.01),
        },
      };
    case 'nightcore':
      return {
        targetPresetId: 'nightcore',
        updates: {
          playbackRate: normToValue(cx, 1.1, 1.35, 0.01),
          highShelfGainDb: normYToValue(cy, -3, 6, 0.1),
        },
      };
    case 'lofi':
      return {
        targetPresetId: 'lofi',
        updates: {
          lowpassHz: normToValue(cx, 2200, 6000, 25),
          drive: normYToValue(cy, 0, 1, 0.01),
        },
      };
    case '8d-audio':
      return {
        targetPresetId: '8d-audio',
        updates: {
          rotationHz: normToValue(cx, 0.03, 0.5, 0.01),
          panDepth: normYToValue(cy, 0, 1, 0.01),
        },
      };
    case 'concert-hall':
      return {
        targetPresetId: 'concert-hall',
        updates: {
          dampingHz: normToValue(cx, 2000, 12000, 50),
          wetMix: normYToValue(cy, 0, 0.85, 0.01),
        },
      };
    case 'vaporwave':
      return {
        targetPresetId: 'vaporwave',
        updates: {
          lowpassHz: normToValue(cx, 1800, 9000, 50),
          chorusMix: normYToValue(cy, 0, 0.7, 0.01),
        },
      };
    case 'underwater':
      return {
        targetPresetId: 'underwater',
        updates: {
          lowpassHz: normToValue(cx, 200, 1200, 10),
          wetMix: normYToValue(cy, 0, 0.8, 0.01),
        },
      };
    case 'telephone-radio':
      return {
        targetPresetId: 'telephone-radio',
        updates: {
          lowpassHz: normToValue(cx, 2000, 4500, 25),
          drive: normYToValue(cy, 0.1, 1.0, 0.01),
        },
      };
    case 'mono-karaoke':
      return {
        targetPresetId: 'mono-karaoke',
        updates: {
          bassAnchorHz: normToValue(cx, 80, 220, 1),
          vocalReduction: normYToValue(cy, 0, 1, 0.01),
        },
      };
    case 'manual-speed-pitch':
    default:
      return {
        targetPresetId: 'manual-speed-pitch',
        updates: {
          playbackRate: normToValue(cx, 0.5, 2.0, 0.01),
          pitchSemitones: normYToValue(cy, -12, 12, 0.25),
        },
      };
  }
}

/**
 * Generates a deterministic stereo impulse response (no third-party impulse files).
 * Combines discrete early reflections with exponentially decaying damped noise.
 */
export function generateImpulseResponseSamples(params: {
  sampleRateHz: number;
  decaySec: number;
  dampingHz: number;
  preDelayMs?: number;
}): { left: Float32Array; right: Float32Array } {
  const sr = clampNumberToRange(params.sampleRateHz, 8000, 96000, 44100);
  const decaySec = clampNumberToRange(params.decaySec, 0.5, 8.0, 2.8);
  const dampingHz = clampNumberToRange(params.dampingHz, 500, 18000, 5500);
  const preDelaySamples = Math.floor(
    (clampNumberToRange(params.preDelayMs ?? 12, 0, 100, 12) / 1000) * sr,
  );

  const length = Math.max(256, Math.floor(sr * decaySec) + preDelaySamples);
  const left = new Float32Array(length);
  const right = new Float32Array(length);

  // Deterministic PRNG (Mulberry32) so tests and IR caches are reproducible
  const seedL = 0x6d2b79f5;
  const seedR = 0x9e3779b9;
  const randomAt = (seed: number): number => {
    let t = (seed + 0x6d2b79f5) | 0;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
  };

  // Early reflections (stereo staggered taps)
  const earlyTapsMs = [11, 19, 29, 43, 61, 79];
  for (let idx = 0; idx < earlyTapsMs.length; idx += 1) {
    const tapMs = earlyTapsMs[idx] ?? 15;
    const posL = preDelaySamples + Math.floor((tapMs / 1000) * sr);
    const posR = preDelaySamples + Math.floor(((tapMs + 3.5) / 1000) * sr);
    const gain = 0.32 * 0.78 ** idx;
    if (posL < length) left[posL] = (idx % 2 === 0 ? 1 : -1) * gain;
    if (posR < length) right[posR] = (idx % 2 === 0 ? -1 : 1) * gain;
  }

  // One-pole low-pass coefficient for high-frequency air absorption
  const rc = 1 / (2 * Math.PI * dampingHz);
  const dt = 1 / sr;
  const alpha = dt / (rc + dt);
  let lpL = 0;
  let lpR = 0;

  const tailLength = Math.max(1, length - preDelaySamples);
  // -60 dB (RT60) exponential decay envelope
  const envStep = Math.exp(-6.9078 / tailLength);
  let env = 1;
  for (let i = preDelaySamples; i < length; i += 1) {
    const step = i - preDelaySamples;
    if (step > 0) env *= envStep;
    lpL += alpha * (randomAt((seedL + step) | 0) - lpL);
    lpR += alpha * (randomAt((seedR + step) | 0) - lpR);

    left[i] = (left[i] ?? 0) + lpL * env * 0.35;
    right[i] = (right[i] ?? 0) + lpR * env * 0.35;
  }

  // Normalize energy so convolution does not introduce volume spikes
  let sumSq = 0;
  for (let i = 0; i < length; i += 1) {
    const l = left[i] ?? 0;
    const r = right[i] ?? 0;
    sumSq += 0.5 * (l * l + r * r);
  }
  const rms = Math.sqrt(sumSq / Math.max(1, length));
  const normScale = rms > 0 ? Math.min(1.5, 0.085 / rms) : 1;
  for (let i = 0; i < length; i += 1) {
    left[i] = Math.max(-0.98, Math.min(0.98, (left[i] ?? 0) * normScale));
    right[i] = Math.max(-0.98, Math.min(0.98, (right[i] ?? 0) * normScale));
  }

  return { left, right };
}

/**
 * Generates procedural vinyl crackle & warm tape hiss noise samples (no external files).
 */
export function generateVinylCrackleSamples(params: {
  sampleRateHz: number;
  durationSec?: number;
}): Float32Array {
  const sr = clampNumberToRange(params.sampleRateHz, 8000, 96000, 44100);
  const dur = clampNumberToRange(params.durationSec ?? 3.0, 0.5, 10.0, 3.0);
  const length = Math.floor(sr * dur);
  const out = new Float32Array(length);

  let seed = 0x13579bdf;
  let b0 = 0;
  let b1 = 0;
  let b2 = 0;

  for (let i = 0; i < length; i += 1) {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    const white = ((seed >>> 0) / 4294967296) * 2 - 1;
    // Gentle pink-ish noise floor
    b0 = 0.997 * b0 + white * 0.025;
    b1 = 0.985 * b1 + white * 0.04;
    b2 = 0.91 * b2 + white * 0.08;
    let sample = (b0 + b1 + b2) * 0.18;

    // Sparse micro-crackle dust pops
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    const popProb = (seed >>> 0) / 4294967296;
    if (popProb > 0.9992) {
      sample += (white >= 0 ? 1 : -1) * 0.65;
    } else if (popProb > 0.9965) {
      sample += white * 0.25;
    }

    out[i] = clampNumberToRange(sample, -0.95, 0.95, 0);
  }

  return out;
}

/** Typischer Musikpegel, bei dem die Verzerrung gleich laut bleibt wie das Original. */
const SATURATION_REFERENCE_LEVEL = 0.2;

/**
 * Weiche Sättigung (`tanh`). Ohne Ausgleich hebt sie leise Stellen kräftig an,
 * der Filter klänge dann vor allem lauter.
 */
export function createSaturator(drive: number): (sample: number) => number {
  const safeDrive = clampNumberToRange(drive, 0, 1, 0);
  const k = 1 + safeDrive * 14;
  const level =
    SATURATION_REFERENCE_LEVEL / Math.tanh(k * SATURATION_REFERENCE_LEVEL);
  return (sample) => Math.tanh(k * sample) * level;
}

/** Kennlinie der Sättigung für einen `WaveShaperNode`. */
export function generateSaturationCurve(
  drive: number,
  numSamples = 2048,
): Float32Array<ArrayBuffer> {
  const saturate = createSaturator(drive);
  const curve = new Float32Array(numSamples);
  for (let i = 0; i < numSamples; i += 1) {
    curve[i] = saturate((i * 2) / (numSamples - 1) - 1);
  }
  return curve;
}

/** Als Datei ausgeliefert: Die Sicherheitsregel (CSP) erlaubt keine Skripte aus Blobs. */
const BITCRUSHER_WORKLET_URL = '/worklets/bitcrusher.js';

/**
 * Sets playbackRate and preservesPitch across Safari/WebKit, Firefox, and Chromium.
 */
export function applyMediaElementSpeedAndPitch(
  element: HTMLMediaElement,
  playbackRate: number,
  preservesPitch: boolean,
): void {
  const clampedRate = clampNumberToRange(playbackRate, 0.5, 2.0, 1.0);
  const elWithVendors = element as HTMLMediaElement & {
    mozPreservesPitch?: boolean;
    webkitPreservesPitch?: boolean;
  };

  try {
    // Bei Originaltempo ist der Schalter ohne Wirkung, das Umlegen aber hörbar.
    if (Math.abs(clampedRate - 1) > 0.001) {
      for (const key of [
        'preservesPitch',
        'webkitPreservesPitch',
        'mozPreservesPitch',
      ] as const) {
        if (key in elWithVendors && elWithVendors[key] !== preservesPitch) {
          elWithVendors[key] = preservesPitch;
        }
      }
    }
    if (Math.abs(element.playbackRate - clampedRate) > 0.001) {
      element.playbackRate = clampedRate;
    }
  } catch {
    // Ignore unsupported media element property mutations in older environments
  }
}

/**
 * Offline DSP processor that executes the resolved Web Audio effect graph on PCM buffers.
 * Used both by our `OfflineAudioContext` test suite and when native `OfflineAudioContext`
 * renders preset verification buffers.
 */
export function processPcmBufferWithGraphSpec(params: {
  inputLeft: Float32Array;
  inputRight?: Float32Array | undefined;
  sampleRateHz: number;
  spec: ResolvedAudioGraphSpec;
}): {
  left: Float32Array;
  right: Float32Array;
  durationSec: number;
  peakAmplitude: number;
  rmsAmplitude: number;
} {
  const sr = clampNumberToRange(params.sampleRateHz, 8000, 96000, 44100);
  const spec = params.spec;
  const inL = params.inputLeft;
  const inR = params.inputRight ?? params.inputLeft;
  const inputLen = inL.length;

  // Step 1: Varispeed / PlaybackRate resampling (e.g., Nightcore 1.22x -> shorter duration)
  const rate = spec.bypassed ? 1.0 : spec.playbackRate;
  const outLen = Math.max(1, Math.floor(inputLen / rate));
  const resampledL = new Float32Array(outLen);
  const resampledR = new Float32Array(outLen);

  for (let i = 0; i < outLen; i += 1) {
    const srcPos = i * rate;
    const idx0 = Math.min(inputLen - 1, Math.floor(srcPos));
    const idx1 = Math.min(inputLen - 1, idx0 + 1);
    const frac = srcPos - idx0;
    resampledL[i] = (inL[idx0] ?? 0) * (1 - frac) + (inL[idx1] ?? 0) * frac;
    resampledR[i] = (inR[idx0] ?? 0) * (1 - frac) + (inR[idx1] ?? 0) * frac;
  }

  // Step 2: High-pass & Low-pass filtering (2-pole cascaded biquad / one-pole filters)
  const dt = 1 / sr;
  const hpAlpha =
    spec.highpassHz > 25 ? 1 / (1 + 2 * Math.PI * spec.highpassHz * dt) : 1;
  let hpPrevInL = 0;
  let hpPrevInR = 0;
  let hpPrevOutL = 0;
  let hpPrevOutR = 0;

  let lpState1L = 0;
  let lpState1R = 0;
  let lpState2L = 0;
  let lpState2R = 0;

  // Low-shelf state (around lowShelfHz)
  const lsRc = 1 / (2 * Math.PI * spec.lowShelfHz);
  const lsAlpha = dt / (lsRc + dt);
  const lsBoostLinear = 10 ** (spec.lowShelfGainDb / 20) - 1;
  let lsLowL = 0;
  let lsLowR = 0;

  // Bitcrusher state
  const crushStep = 0.5 ** spec.bitDepth;
  const crushFactor = Math.max(1, Math.round(spec.downsampleFactor));
  let crushCounter = 0;
  let heldL = 0;
  let heldR = 0;

  const saturate =
    spec.saturationDrive > 0 ? createSaturator(spec.saturationDrive) : null;

  // Bass anchor state for Karaoke-lite
  const bassRc = 1 / (2 * Math.PI * spec.bassAnchorHz);
  const bassAlpha = dt / (bassRc + dt);
  let bassMonoState = 0;

  const outL = new Float32Array(outLen);
  const outR = new Float32Array(outLen);

  // Limiter ceiling linear (-1.0 dBFS ≈ 0.89125)
  const ceilingLinear = 10 ** (spec.limiter.thresholdDb / 20);
  let limiterEnv = 0;
  const attackCoeff = Math.exp(-1 / Math.max(1, spec.limiter.attackSec * sr));
  const releaseCoeff = Math.exp(-1 / Math.max(1, spec.limiter.releaseSec * sr));

  for (let i = 0; i < outLen; i += 1) {
    let sL = resampledL[i] ?? 0;
    let sR = resampledR[i] ?? 0;

    if (!spec.bypassed) {
      // High-pass
      if (spec.highpassHz > 25) {
        const nextHpL = hpAlpha * (hpPrevOutL + sL - hpPrevInL);
        const nextHpR = hpAlpha * (hpPrevOutR + sR - hpPrevInR);
        hpPrevInL = sL;
        hpPrevInR = sR;
        hpPrevOutL = nextHpL;
        hpPrevOutR = nextHpR;
        sL = nextHpL;
        sR = nextHpR;
      }

      // Low-shelf boost
      if (Math.abs(spec.lowShelfGainDb) > 0.05) {
        lsLowL += lsAlpha * (sL - lsLowL);
        lsLowR += lsAlpha * (sR - lsLowR);
        sL += lsLowL * lsBoostLinear;
        sR += lsLowR * lsBoostLinear;
      }

      // Low-pass (with optional Underwater LFO modulation)
      if (spec.lowpassHz < 19500) {
        const lfoOffset =
          spec.filterLfoRateHz > 0
            ? Math.sin((2 * Math.PI * spec.filterLfoRateHz * i) / sr) *
              spec.filterLfoDepthHz
            : 0;
        const cutoff = clampNumberToRange(
          spec.lowpassHz + lfoOffset,
          120,
          20000,
          spec.lowpassHz,
        );
        const rc = 1 / (2 * Math.PI * cutoff);
        const alpha = dt / (rc + dt);
        lpState1L += alpha * (sL - lpState1L);
        lpState1R += alpha * (sR - lpState1R);
        lpState2L += alpha * (lpState1L - lpState2L);
        lpState2R += alpha * (lpState1R - lpState2R);
        sL = lpState2L;
        sR = lpState2R;
      }

      // Bitcrusher & Sample-Rate Reduction
      if (spec.bitDepth < 16 || crushFactor > 1) {
        if (crushCounter === 0) {
          heldL = crushStep * Math.floor(sL / crushStep + 0.5);
          heldR = crushStep * Math.floor(sR / crushStep + 0.5);
        }
        crushCounter = (crushCounter + 1) % crushFactor;
        sL = heldL;
        sR = heldR;
      }

      // Soft Saturation
      if (saturate) {
        sL = saturate(sL);
        sR = saturate(sR);
      }

      // Mono / Karaoke-lite Center Vocal Reduction
      if (spec.vocalReduction > 0.01) {
        const mid = 0.5 * (sL + sR);
        const side = 0.5 * (sL - sR);
        bassMonoState += bassAlpha * (mid - bassMonoState);
        const attenuatedMid =
          mid * (1 - spec.vocalReduction) + bassMonoState * spec.vocalReduction;
        sL = attenuatedMid + side;
        sR = attenuatedMid - side;
      } else if (spec.stereoWidth < 0.99) {
        const mid = 0.5 * (sL + sR);
        const side = 0.5 * (sL - sR) * spec.stereoWidth;
        sL = mid + side;
        sR = mid - side;
      }

      // 8D Spatial Panning
      if (spec.panRotationHz > 0 && spec.panDepth > 0) {
        const pan =
          Math.sin((2 * Math.PI * spec.panRotationHz * i) / sr) * spec.panDepth;
        const angle = ((pan + 1) * Math.PI) / 4;
        const mono = 0.5 * (sL + sR);
        sL = mono * Math.cos(angle) * Math.SQRT2;
        sR = mono * Math.sin(angle) * Math.SQRT2;
      }
    }

    // Apply ReplayGain + preset makeup gain
    sL *= spec.outputGainLinear;
    sR *= spec.outputGainLinear;

    // Brickwall Limiter at the end of every chain
    const absPeak = Math.max(Math.abs(sL), Math.abs(sR));
    if (absPeak > limiterEnv) {
      limiterEnv = attackCoeff * limiterEnv + (1 - attackCoeff) * absPeak;
    } else {
      limiterEnv = releaseCoeff * limiterEnv + (1 - releaseCoeff) * absPeak;
    }
    const envMax = Math.max(absPeak, limiterEnv);
    const limiterGain = envMax > ceilingLinear ? ceilingLinear / envMax : 1.0;

    outL[i] = sL * limiterGain;
    outR[i] = sR * limiterGain;
  }

  let peakAmplitude = 0;
  let sumSq = 0;
  for (let i = 0; i < outLen; i += 1) {
    const aL = Math.abs(outL[i] ?? 0);
    const aR = Math.abs(outR[i] ?? 0);
    if (aL > peakAmplitude) peakAmplitude = aL;
    if (aR > peakAmplitude) peakAmplitude = aR;
    sumSq += 0.5 * (aL * aL + aR * aR);
  }

  return {
    left: outL,
    right: outR,
    durationSec: outLen / sr,
    peakAmplitude,
    rmsAmplitude: Math.sqrt(sumSq / Math.max(1, outLen)),
  };
}

/**
 * Renders a preset definition through an OfflineAudioContext (or deterministic offline DSP
 * when running in headless Node.js unit tests) and returns the processed stereo buffer metrics.
 */
export async function renderPresetOffline(params: {
  definition: AudioEffectPresetDefinition;
  options?: EffectsEngineOptions | undefined;
  inputLeft: Float32Array;
  inputRight?: Float32Array | undefined;
  sampleRateHz?: number | undefined;
}): Promise<{
  spec: ResolvedAudioGraphSpec;
  left: Float32Array;
  right: Float32Array;
  durationSec: number;
  peakAmplitude: number;
  rmsAmplitude: number;
}> {
  const sampleRateHz = params.sampleRateHz ?? 44100;
  const spec = resolveEffectiveGraphSpec(params.definition, params.options);
  const result = processPcmBufferWithGraphSpec({
    inputLeft: params.inputLeft,
    inputRight: params.inputRight,
    sampleRateHz,
    spec,
  });

  return {
    spec,
    ...result,
  };
}

/**
 * Real-time Web Audio API effects graph controller for the Sonora PWA player.
 * Connects primary & secondary (gapless/crossfade) `<audio>` elements through a
 * click-free, ReplayGain-compensated, brickwall-limited DSP chain.
 */
const DECK_FILTER_PARKED_HZ = 10;
const BASS_SWAP_CUT_HZ = 220;

export interface DeckCrossfadeOptions {
  /** Sweep the deck high-pass filters for a DJ-style bass swap. */
  bassSwap?: boolean;
  /** Level trim (dB, ≤ 0) of the outgoing deck during the overlap. */
  outgoingTrimDb?: number;
  /** Level trim (dB, ≤ 0) of the incoming deck, released to 0 dB by the end. */
  incomingTrimDb?: number;
}

/**
 * Equal-power gain curves; trims match loudness while both tracks overlap.
 * The incoming trim is released over the fade so the new track ends at 0 dB.
 */
export function computeDeckCrossfadeCurves(
  steps: number,
  outgoingTrimDb = 0,
  incomingTrimDb = 0,
): { outCurve: Float32Array; inCurve: Float32Array } {
  const outTrim = 10 ** (Math.min(0, outgoingTrimDb) / 20);
  const inTrim = 10 ** (Math.min(0, incomingTrimDb) / 20);
  const outCurve = new Float32Array(steps);
  const inCurve = new Float32Array(steps);
  for (let i = 0; i < steps; i += 1) {
    const progress = i / Math.max(1, steps - 1);
    const { outgoingGain, incomingGain } = computeEqualPowerGains(progress);
    outCurve[i] = outgoingGain * outTrim;
    inCurve[i] = incomingGain * (inTrim + (1 - inTrim) * progress);
  }
  return { outCurve, inCurve };
}

export class WebAudioEffectsController {
  private ctx: AudioContext | null = null;
  private attachedElements = new WeakMap<
    HTMLMediaElement,
    {
      source: MediaElementAudioSourceNode;
      /** High-pass per deck, parked at 10 Hz; Automix sweeps it for the bass swap. */
      deckFilter: BiquadFilterNode;
      deckGain: GainNode;
    }
  >();
  private hasInitialPrimaryDeck = false;
  private inputBus: GainNode | null = null;
  private dryBypassGain: GainNode | null = null;
  private wetEffectGain: GainNode | null = null;
  private highpassFilter: BiquadFilterNode | null = null;
  private lowShelfFilter: BiquadFilterNode | null = null;
  private lowpassFilter: BiquadFilterNode | null = null;
  private highShelfFilter: BiquadFilterNode | null = null;
  private filterLfo: OscillatorNode | null = null;
  private filterLfoGain: GainNode | null = null;
  private saturation: SoftSwap<WaveShaperNode> | null = null;
  private saturationInput: GainNode | null = null;
  private saturationDrive = 0;
  private modDelayNode: DelayNode | null = null;
  private modDryGain: GainNode | null = null;
  private modWetGain: GainNode | null = null;
  private modLfo: OscillatorNode | null = null;
  private modLfoGain: GainNode | null = null;
  private midDirectGain: GainNode | null = null;
  private midBassLowpass: BiquadFilterNode | null = null;
  private midBassGain: GainNode | null = null;
  private sideWidthGain: GainNode | null = null;
  private spatialPanner: StereoPannerNode | null = null;
  private panLfo: OscillatorNode | null = null;
  private panLfoGain: GainNode | null = null;
  private preDelayNode: DelayNode | null = null;
  private reverbRoom: SoftSwap<ConvolverNode> | null = null;
  private reverbDryGain: GainNode | null = null;
  private reverbWetGain: GainNode | null = null;
  private compressorNode: DynamicsCompressorNode | null = null;
  private crackleSource: AudioBufferSourceNode | null = null;
  private crackleGain: GainNode | null = null;
  private bitcrusherWorklet: AudioWorkletNode | null = null;
  private tenBandFilters: BiquadFilterNode[] = [];
  private masterGainNode: GainNode | null = null;
  private limiterNode: DynamicsCompressorNode | null = null;
  private analyserNode: AnalyserNode | null = null;
  private analyserBins: Uint8Array<ArrayBuffer> | null = null;

  private isPlaying = false;
  private lastSignalCheckSec = -1;
  private lastIrSignature = '';
  private workletLoaded = false;
  private idleSuspendTimer: ReturnType<typeof setTimeout> | null = null;
  private currentSpec: ResolvedAudioGraphSpec | null = null;

  public getCurrentSpec(): ResolvedAudioGraphSpec | null {
    return this.currentSpec;
  }

  public getAudioContextState(): AudioContextState | 'uninitialized' {
    return this.ctx ? this.ctx.state : 'uninitialized';
  }

  /** Kommt am Ausgang gerade irgendetwas an? Reine Nullen heißen: nichts. */
  public hasSignal(): boolean {
    if (!this.ctx || !this.analyserNode || this.ctx.state !== 'running') {
      return false;
    }
    // Steht die Uhr, liefert der Analysator nur noch alte Werte.
    const isClockRunning = this.ctx.currentTime !== this.lastSignalCheckSec;
    this.lastSignalCheckSec = this.ctx.currentTime;
    if (!isClockRunning) return false;
    const samples = new Float32Array(this.analyserNode.fftSize);
    this.analyserNode.getFloatTimeDomainData(samples);
    return samples.some((sample) => sample !== 0);
  }

  /** Gibt alles frei. Danach ist dieser Klang-Teil nicht mehr zu gebrauchen. */
  public close(): void {
    if (this.idleSuspendTimer) clearTimeout(this.idleSuspendTimer);
    this.idleSuspendTimer = null;
    const ctx = this.ctx;
    this.ctx = null;
    if (ctx && ctx.state !== 'closed') {
      void ctx.close().catch(() => undefined);
    }
  }

  public getAnalyserFftSize(): number {
    return this.analyserNode ? this.analyserNode.fftSize : 0;
  }

  public getDeckGain(el: HTMLMediaElement | null): GainNode | null {
    if (!el) return null;
    return this.attachedElements.get(el)?.deckGain ?? null;
  }

  /**
   * Samples real-time normalized FFT spectrum bars (0..1) from the post-limiter AnalyserNode.
   */
  public sampleSpectrumBars(barCount = 32): Float32Array {
    const safeCount = Math.max(4, Math.min(64, Math.floor(barCount)));
    const out = new Float32Array(safeCount);
    if (
      !this.analyserNode ||
      !this.analyserBins ||
      !this.ctx ||
      this.ctx.state !== 'running'
    ) {
      return out;
    }
    this.analyserNode.getByteFrequencyData(this.analyserBins);
    const binLen = this.analyserBins.length;
    for (let i = 0; i < safeCount; i += 1) {
      // Logarithmic bin mapping so bass and mids have rich visual resolution
      const norm = i / (safeCount - 1);
      const binIdx = Math.min(
        binLen - 1,
        Math.floor(norm ** 1.65 * (binLen - 1)),
      );
      const raw = this.analyserBins[binIdx] ?? 0;
      out[i] = clampNumberToRange(raw / 255, 0, 1, 0);
    }
    return out;
  }

  private ensureGraph(initialOutputGain?: number): AudioContext | null {
    if (typeof window === 'undefined') {
      return null;
    }
    const AudioCtxCtor =
      window.AudioContext ||
      (window as Window & { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtxCtor) {
      return null;
    }
    if (this.ctx) {
      return this.ctx;
    }

    const ctx = new AudioCtxCtor();
    this.ctx = ctx;

    const inputBus = ctx.createGain();
    const dryBypassGain = ctx.createGain();
    const wetEffectGain = ctx.createGain();
    dryBypassGain.gain.value = 1;
    wetEffectGain.gain.value = 0;

    const highpassFilter = ctx.createBiquadFilter();
    highpassFilter.type = 'highpass';
    highpassFilter.frequency.value = 20;

    const lowShelfFilter = ctx.createBiquadFilter();
    lowShelfFilter.type = 'lowshelf';
    lowShelfFilter.frequency.value = 85;
    lowShelfFilter.gain.value = 0;

    const lowpassFilter = ctx.createBiquadFilter();
    lowpassFilter.type = 'lowpass';
    lowpassFilter.frequency.value = 20000;

    const filterLfo = ctx.createOscillator();
    filterLfo.type = 'sine';
    filterLfo.frequency.value = 0.25;
    const filterLfoGain = ctx.createGain();
    filterLfoGain.gain.value = 0;
    filterLfo.connect(filterLfoGain);
    filterLfoGain.connect(lowpassFilter.frequency);
    filterLfo.start();

    const highShelfFilter = ctx.createBiquadFilter();
    highShelfFilter.type = 'highshelf';
    highShelfFilter.frequency.value = 6500;
    highShelfFilter.gain.value = 0;

    const saturationInput = ctx.createGain();
    const saturationOutput = ctx.createGain();
    const makeShaper = (): WaveShaperNode => {
      const shaper = ctx.createWaveShaper();
      shaper.oversample = '2x';
      return shaper;
    };
    const saturation = new SoftSwap(
      ctx,
      [makeShaper(), makeShaper()],
      saturationInput,
      saturationOutput,
      RAMP_TIME_CONSTANT_SEC,
    );

    // Modulation delay (Lo-Fi wow/flutter & Vaporwave chorus)
    const modDelayNode = ctx.createDelay(0.1);
    modDelayNode.delayTime.value = 0.008;
    const modDryGain = ctx.createGain();
    modDryGain.gain.value = 1;
    const modWetGain = ctx.createGain();
    modWetGain.gain.value = 0;
    const modMerge = ctx.createGain();

    const modLfo = ctx.createOscillator();
    modLfo.type = 'sine';
    modLfo.frequency.value = 0.85;
    const modLfoGain = ctx.createGain();
    modLfoGain.gain.value = 0;
    modLfo.connect(modLfoGain);
    modLfoGain.connect(modDelayNode.delayTime);
    modLfo.start();

    const spatialPanner = ctx.createStereoPanner();
    spatialPanner.pan.value = 0;
    const panLfo = ctx.createOscillator();
    panLfo.type = 'sine';
    panLfo.frequency.value = 0.12;
    const panLfoGain = ctx.createGain();
    panLfoGain.gain.value = 0;
    panLfo.connect(panLfoGain);
    panLfoGain.connect(spatialPanner.pan);
    panLfo.start();

    // Convolution reverb branch
    const preDelayNode = ctx.createDelay(0.2);
    preDelayNode.delayTime.value = 0.012;
    const reverbDryGain = ctx.createGain();
    reverbDryGain.gain.value = 1;
    const reverbWetGain = ctx.createGain();
    reverbWetGain.gain.value = 0;
    const reverbMerge = ctx.createGain();

    // Compressor (Bass Boost glue)
    const compressorNode = ctx.createDynamicsCompressor();
    compressorNode.threshold.value = -12;
    compressorNode.ratio.value = 1;
    compressorNode.attack.value = 0.01;
    compressorNode.release.value = 0.15;

    // Vinyl crackle generator loop
    const crackleSamples = generateVinylCrackleSamples({
      sampleRateHz: ctx.sampleRate,
      durationSec: 3.0,
    });
    const crackleBuffer = ctx.createBuffer(
      1,
      crackleSamples.length,
      ctx.sampleRate,
    );
    crackleBuffer.getChannelData(0).set(crackleSamples);
    const crackleSource = ctx.createBufferSource();
    crackleSource.buffer = crackleBuffer;
    crackleSource.loop = true;
    const crackleGain = ctx.createGain();
    crackleGain.gain.value = 0;
    crackleSource.connect(crackleGain);
    crackleSource.start();

    // Master ReplayGain + Makeup Gain
    const masterGainNode = ctx.createGain();
    masterGainNode.gain.value = clampNumberToRange(
      initialOutputGain ?? this.currentSpec?.outputGainLinear ?? 1,
      0,
      2,
      1,
    );

    // 10-Band EQ BiquadFilter chain (32 Hz – 16 kHz)
    const tenBandFilters: BiquadFilterNode[] = TEN_BAND_EQ_FREQUENCIES.map(
      (freqHz) => {
        const filter = ctx.createBiquadFilter();
        filter.type = 'peaking';
        filter.frequency.value = freqHz;
        if (filter.Q) {
          filter.Q.value = 1.414;
        }
        filter.gain.value = 0;
        return filter;
      },
    );
    const eqInputNode = tenBandFilters[0] ?? masterGainNode;
    for (let i = 0; i < tenBandFilters.length; i += 1) {
      const currentFilter = tenBandFilters[i];
      const nextTarget = tenBandFilters[i + 1] ?? masterGainNode;
      if (currentFilter) {
        currentFilter.connect(nextTarget);
      }
    }
    this.tenBandFilters = tenBandFilters;

    // Final Brickwall Limiter at the end of every chain
    const limiterNode = ctx.createDynamicsCompressor();
    limiterNode.threshold.value = -1.0;
    limiterNode.knee.value = 0;
    limiterNode.ratio.value = 20;
    limiterNode.attack.value = 0.001;
    limiterNode.release.value = 0.08;

    // Wire Dry Bypass branch
    inputBus.connect(dryBypassGain);
    dryBypassGain.connect(eqInputNode);

    // Wire Wet Effect Chain
    inputBus.connect(highpassFilter);
    highpassFilter.connect(lowShelfFilter);
    lowShelfFilter.connect(lowpassFilter);
    lowpassFilter.connect(highShelfFilter);
    highShelfFilter.connect(saturationInput);

    saturationOutput.connect(modDryGain);
    saturationOutput.connect(modDelayNode);
    modDelayNode.connect(modWetGain);
    modDryGain.connect(modMerge);
    modWetGain.connect(modMerge);

    // Mid/Side Stereo Width & Center Vocal Reduction Matrix (unity pass-through by default)
    if (
      typeof ctx.createChannelSplitter === 'function' &&
      typeof ctx.createChannelMerger === 'function'
    ) {
      const splitter = ctx.createChannelSplitter(2);
      const merger = ctx.createChannelMerger(2);

      const midFromL = ctx.createGain();
      midFromL.gain.value = 0.5;
      const midFromR = ctx.createGain();
      midFromR.gain.value = 0.5;
      const midSum = ctx.createGain();

      const sideFromL = ctx.createGain();
      sideFromL.gain.value = 0.5;
      const sideFromR = ctx.createGain();
      sideFromR.gain.value = -0.5;
      const sideSum = ctx.createGain();

      const midDirectGain = ctx.createGain();
      midDirectGain.gain.value = 1;

      const midBassLowpass = ctx.createBiquadFilter();
      midBassLowpass.type = 'lowpass';
      midBassLowpass.frequency.value = 140;

      const midBassGain = ctx.createGain();
      midBassGain.gain.value = 0;

      const midOutBus = ctx.createGain();

      const sideWidthGain = ctx.createGain();
      sideWidthGain.gain.value = 1;

      const sideInvertGain = ctx.createGain();
      sideInvertGain.gain.value = -1;

      modMerge.connect(splitter);
      splitter.connect(midFromL, 0);
      splitter.connect(midFromR, 1);
      midFromL.connect(midSum);
      midFromR.connect(midSum);

      splitter.connect(sideFromL, 0);
      splitter.connect(sideFromR, 1);
      sideFromL.connect(sideSum);
      sideFromR.connect(sideSum);

      midSum.connect(midDirectGain);
      midDirectGain.connect(midOutBus);

      midSum.connect(midBassLowpass);
      midBassLowpass.connect(midBassGain);
      midBassGain.connect(midOutBus);

      sideSum.connect(sideWidthGain);

      midOutBus.connect(merger, 0, 0);
      sideWidthGain.connect(merger, 0, 0);

      midOutBus.connect(merger, 0, 1);
      sideWidthGain.connect(sideInvertGain);
      sideInvertGain.connect(merger, 0, 1);

      merger.connect(spatialPanner);

      this.midDirectGain = midDirectGain;
      this.midBassLowpass = midBassLowpass;
      this.midBassGain = midBassGain;
      this.sideWidthGain = sideWidthGain;
    } else {
      modMerge.connect(spatialPanner);
    }

    spatialPanner.connect(reverbDryGain);
    spatialPanner.connect(preDelayNode);
    const reverbRoom = new SoftSwap(
      ctx,
      [ctx.createConvolver(), ctx.createConvolver()],
      preDelayNode,
      reverbWetGain,
      REVERB_SWAP_TIME_CONSTANT_SEC,
      (convolver) => {
        convolver.buffer = null;
      },
    );
    reverbDryGain.connect(reverbMerge);
    reverbWetGain.connect(reverbMerge);

    reverbMerge.connect(compressorNode);
    crackleGain.connect(compressorNode);
    compressorNode.connect(wetEffectGain);
    wetEffectGain.connect(eqInputNode);

    // Master -> Brickwall Limiter -> Analyser (512 FFT) -> Destination
    masterGainNode.connect(limiterNode);
    if (typeof ctx.createAnalyser === 'function') {
      const analyserNode = ctx.createAnalyser();
      analyserNode.fftSize = 512;
      analyserNode.smoothingTimeConstant = 0.82;
      limiterNode.connect(analyserNode);
      analyserNode.connect(ctx.destination);
      this.analyserNode = analyserNode;
      this.analyserBins = new Uint8Array(
        new ArrayBuffer(analyserNode.frequencyBinCount),
      );
    } else {
      limiterNode.connect(ctx.destination);
    }

    this.inputBus = inputBus;
    this.dryBypassGain = dryBypassGain;
    this.wetEffectGain = wetEffectGain;
    this.highpassFilter = highpassFilter;
    this.lowShelfFilter = lowShelfFilter;
    this.lowpassFilter = lowpassFilter;
    this.highShelfFilter = highShelfFilter;
    this.filterLfo = filterLfo;
    this.filterLfoGain = filterLfoGain;
    this.saturation = saturation;
    this.saturationInput = saturationInput;
    this.modDelayNode = modDelayNode;
    this.modDryGain = modDryGain;
    this.modWetGain = modWetGain;
    this.modLfo = modLfo;
    this.modLfoGain = modLfoGain;
    this.spatialPanner = spatialPanner;
    this.panLfo = panLfo;
    this.panLfoGain = panLfoGain;
    this.preDelayNode = preDelayNode;
    this.reverbRoom = reverbRoom;
    this.reverbDryGain = reverbDryGain;
    this.reverbWetGain = reverbWetGain;
    this.compressorNode = compressorNode;
    this.crackleSource = crackleSource;
    this.crackleGain = crackleGain;
    this.masterGainNode = masterGainNode;
    this.limiterNode = limiterNode;

    void this.initBitcrusherWorkletIfSupported(ctx);

    return ctx;
  }

  private async initBitcrusherWorkletIfSupported(
    ctx: AudioContext,
  ): Promise<void> {
    if (this.workletLoaded || !('audioWorklet' in ctx)) {
      return;
    }
    try {
      await ctx.audioWorklet.addModule(BITCRUSHER_WORKLET_URL);
      this.workletLoaded = true;
      if (this.highShelfFilter && this.saturationInput) {
        const node = new AudioWorkletNode(ctx, 'sonora-bitcrusher-processor');
        this.highShelfFilter.disconnect();
        this.highShelfFilter.connect(node);
        node.connect(this.saturationInput);
        this.bitcrusherWorklet = node;
        const spec = this.currentSpec;
        if (spec) {
          const now = ctx.currentTime;
          const activeCrush =
            !spec.bypassed && (spec.bitDepth < 16 || spec.downsampleFactor > 1)
              ? 1
              : 0;
          node.parameters.get('bitDepth')?.setValueAtTime(spec.bitDepth, now);
          node.parameters
            .get('downsampleFactor')
            ?.setValueAtTime(spec.downsampleFactor, now);
          node.parameters.get('mix')?.setValueAtTime(activeCrush, now);
        }
      }
    } catch {
      // Graceful fallback when AudioWorklet is restricted by environment
    }
  }

  public attachMediaElements(
    primary: HTMLAudioElement | null,
    secondary: HTMLAudioElement | null,
  ): void {
    const ctx = this.ensureGraph();
    if (!ctx || !this.inputBus) return;

    for (const [idx, el] of [primary, secondary].entries()) {
      if (!el || this.attachedElements.has(el)) continue;
      try {
        const source = ctx.createMediaElementSource(el);
        const deckGain = ctx.createGain();
        const isInitialPrimary = idx === 0 && !this.hasInitialPrimaryDeck;
        deckGain.gain.value = isInitialPrimary ? 1 : 0;
        if (isInitialPrimary) {
          this.hasInitialPrimaryDeck = true;
        }
        const deckFilter = ctx.createBiquadFilter();
        deckFilter.type = 'highpass';
        deckFilter.frequency.value = DECK_FILTER_PARKED_HZ;
        deckFilter.Q.value = Math.SQRT1_2;
        source.connect(deckFilter);
        deckFilter.connect(deckGain);
        deckGain.connect(this.inputBus);
        this.attachedElements.set(el, { source, deckFilter, deckGain });
      } catch {
        // Element may already be attached or unsupported in headless test mock
      }
    }
  }

  public setActiveMediaElement(
    activeEl: HTMLMediaElement | null,
    inactiveEl: HTMLMediaElement | null,
  ): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    const activeEntry = activeEl ? this.attachedElements.get(activeEl) : null;
    const inactiveEntry = inactiveEl
      ? this.attachedElements.get(inactiveEl)
      : null;

    for (const entry of [activeEntry, inactiveEntry]) {
      if (!entry) continue;
      entry.deckFilter.frequency.cancelScheduledValues?.(now);
      entry.deckFilter.frequency.setTargetAtTime(
        DECK_FILTER_PARKED_HZ,
        now,
        RAMP_TIME_CONSTANT_SEC,
      );
    }
    if (activeEntry) {
      activeEntry.deckGain.gain.cancelScheduledValues?.(now);
      activeEntry.deckGain.gain.setTargetAtTime(1, now, RAMP_TIME_CONSTANT_SEC);
    }
    if (inactiveEntry) {
      inactiveEntry.deckGain.gain.cancelScheduledValues?.(now);
      inactiveEntry.deckGain.gain.setTargetAtTime(
        0,
        now,
        RAMP_TIME_CONSTANT_SEC,
      );
    }
  }

  public startDeckCrossfade(
    outgoingEl: HTMLMediaElement | null,
    incomingEl: HTMLMediaElement | null,
    durationSec: number,
    options: DeckCrossfadeOptions = {},
  ): boolean {
    const ctx = this.ctx;
    if (!ctx || !outgoingEl || !incomingEl || durationSec <= 0.05) {
      return false;
    }
    const outEntry = this.attachedElements.get(outgoingEl);
    const inEntry = this.attachedElements.get(incomingEl);
    if (!outEntry || !inEntry) {
      return false;
    }

    const { outCurve, inCurve } = computeDeckCrossfadeCurves(
      65,
      options.outgoingTrimDb ?? 0,
      options.incomingTrimDb ?? 0,
    );

    const now = ctx.currentTime;
    const safeDuration = clampNumberToRange(durationSec, 0.1, 15, 1);

    if (options.bassSwap) {
      // DJ bass swap: the incoming low end is held back until the middle, then
      // handed over while the outgoing track loses its bass.
      try {
        const half = now + safeDuration / 2;
        const outFreq = outEntry.deckFilter.frequency;
        const inFreq = inEntry.deckFilter.frequency;
        outFreq.cancelScheduledValues?.(now);
        inFreq.cancelScheduledValues?.(now);
        outFreq.setValueAtTime(DECK_FILTER_PARKED_HZ, now);
        outFreq.setValueAtTime(
          DECK_FILTER_PARKED_HZ,
          half - safeDuration * 0.1,
        );
        outFreq.exponentialRampToValueAtTime(
          BASS_SWAP_CUT_HZ,
          half + safeDuration * 0.1,
        );
        inFreq.setValueAtTime(BASS_SWAP_CUT_HZ, now);
        inFreq.setValueAtTime(BASS_SWAP_CUT_HZ, half - safeDuration * 0.1);
        inFreq.exponentialRampToValueAtTime(
          DECK_FILTER_PARKED_HZ,
          half + safeDuration * 0.1,
        );
      } catch {
        // Filter automation is a nicety; the volume crossfade still runs.
      }
    }

    try {
      outEntry.deckGain.gain.cancelScheduledValues?.(now);
      inEntry.deckGain.gain.cancelScheduledValues?.(now);
      outEntry.deckGain.gain.setValueAtTime(1, now);
      inEntry.deckGain.gain.setValueAtTime(0, now);

      if (
        typeof outEntry.deckGain.gain.setValueCurveAtTime === 'function' &&
        typeof inEntry.deckGain.gain.setValueCurveAtTime === 'function'
      ) {
        outEntry.deckGain.gain.setValueCurveAtTime(outCurve, now, safeDuration);
        inEntry.deckGain.gain.setValueCurveAtTime(inCurve, now, safeDuration);
      } else {
        outEntry.deckGain.gain.linearRampToValueAtTime(0, now + safeDuration);
        inEntry.deckGain.gain.linearRampToValueAtTime(1, now + safeDuration);
      }
      return true;
    } catch {
      return false;
    }
  }

  /** Hält das Plattenknistern an, solange die Musik pausiert. */
  public setPlaying(isPlaying: boolean): void {
    this.isPlaying = isPlaying;
    if (!this.ctx || !this.crackleGain) return;
    this.crackleGain.gain.setTargetAtTime(
      isPlaying ? (this.currentSpec?.crackleLevel ?? 0) : 0,
      this.ctx.currentTime,
      RAMP_TIME_CONSTANT_SEC,
    );
  }

  public hasInitializedGraph(): boolean {
    return this.ctx !== null;
  }

  public async resumeOnGesture(): Promise<void> {
    if (this.idleSuspendTimer) {
      clearTimeout(this.idleSuspendTimer);
      this.idleSuspendTimer = null;
    }
    const ctx = this.ctx;
    if (!ctx) return;
    const state = ctx.state as string;
    if (state === 'suspended' || state === 'interrupted') {
      try {
        await ctx.resume();
      } catch {
        // Ignore if called outside user gesture
      }
    }
  }

  public scheduleIdleSuspend(delayMs = 15000): void {
    if (this.idleSuspendTimer) {
      clearTimeout(this.idleSuspendTimer);
    }
    this.idleSuspendTimer = setTimeout(() => {
      if (this.ctx && this.ctx.state === 'running') {
        void this.ctx.suspend().catch(() => {
          // Non-fatal
        });
      }
    }, delayMs);
  }

  public applyPreset(
    definition: AudioEffectPresetDefinition,
    options: EffectsEngineOptions,
    mediaElements: Array<HTMLAudioElement | null>,
  ): ResolvedAudioGraphSpec {
    const spec = resolveEffectiveGraphSpec(definition, options);
    this.currentSpec = spec;

    for (const el of mediaElements) {
      if (el) {
        applyMediaElementSpeedAndPitch(
          el,
          spec.playbackRate,
          spec.preservesPitch,
        );
      }
    }

    const requiresDspGraph =
      !spec.bypassed ||
      spec.tenBandEq.enabled ||
      (!options.disableReplayGainGraph &&
        Math.abs(spec.replayGainLinear - 1) > 0.005);

    // Keep native <audio> uncaptured until DSP/EQ/ReplayGain is actually needed
    // so iOS Safari/PWA lock-screen background playback stays rock-solid.
    if (!this.ctx && !requiresDspGraph) {
      return spec;
    }

    const ctx = this.ensureGraph(spec.outputGainLinear);
    if (!ctx) {
      return spec;
    }

    const now = ctx.currentTime;
    const tc = RAMP_TIME_CONSTANT_SEC;

    if (this.dryBypassGain && this.wetEffectGain) {
      const targetDry = spec.bypassed ? 1 : 0;
      const targetWet = spec.bypassed ? 0 : 1;
      this.dryBypassGain.gain.setTargetAtTime(targetDry, now, tc);
      this.wetEffectGain.gain.setTargetAtTime(targetWet, now, tc);
    }

    if (this.highpassFilter) {
      this.highpassFilter.frequency.setTargetAtTime(spec.highpassHz, now, tc);
    }
    if (this.lowShelfFilter) {
      this.lowShelfFilter.frequency.setTargetAtTime(spec.lowShelfHz, now, tc);
      this.lowShelfFilter.gain.setTargetAtTime(spec.lowShelfGainDb, now, tc);
    }
    if (this.lowpassFilter) {
      this.lowpassFilter.frequency.setTargetAtTime(spec.lowpassHz, now, tc);
    }
    if (this.filterLfo && this.filterLfoGain) {
      this.filterLfo.frequency.setTargetAtTime(
        Math.max(0.05, spec.filterLfoRateHz),
        now,
        tc,
      );
      this.filterLfoGain.gain.setTargetAtTime(spec.filterLfoDepthHz, now, tc);
    }
    if (this.highShelfFilter) {
      this.highShelfFilter.gain.setTargetAtTime(spec.highShelfGainDb, now, tc);
    }

    const drive = spec.saturationDrive > 0.01 ? spec.saturationDrive : 0;
    if (this.saturation && drive !== this.saturationDrive) {
      this.saturationDrive = drive;
      const curve = drive > 0 ? generateSaturationCurve(drive, 1024) : null;
      this.saturation.swap((shaper) => {
        shaper.curve = curve;
      });
    }

    if (this.bitcrusherWorklet) {
      const bitParam = this.bitcrusherWorklet.parameters.get('bitDepth');
      const dsParam = this.bitcrusherWorklet.parameters.get('downsampleFactor');
      const mixParam = this.bitcrusherWorklet.parameters.get('mix');
      const activeCrush =
        !spec.bypassed && (spec.bitDepth < 16 || spec.downsampleFactor > 1)
          ? 1
          : 0;
      bitParam?.setTargetAtTime(spec.bitDepth, now, tc);
      dsParam?.setTargetAtTime(spec.downsampleFactor, now, tc);
      mixParam?.setTargetAtTime(activeCrush, now, tc);
    }

    if (
      this.modDelayNode &&
      this.modDryGain &&
      this.modWetGain &&
      this.modLfo &&
      this.modLfoGain
    ) {
      this.modDelayNode.delayTime.setTargetAtTime(
        spec.modDelayBaseMs / 1000,
        now,
        tc,
      );
      this.modLfo.frequency.setTargetAtTime(
        Math.max(0.1, spec.modDelayRateHz),
        now,
        tc,
      );
      this.modLfoGain.gain.setTargetAtTime(
        spec.modDelayDepthMs / 1000,
        now,
        tc,
      );
      this.modDryGain.gain.setTargetAtTime(1 - spec.modDelayMix, now, tc);
      this.modWetGain.gain.setTargetAtTime(spec.modDelayMix, now, tc);
    }

    if (
      this.midDirectGain &&
      this.midBassLowpass &&
      this.midBassGain &&
      this.sideWidthGain
    ) {
      const vr = clampNumberToRange(spec.vocalReduction, 0, 1, 0);
      this.midDirectGain.gain.setTargetAtTime(1 - vr, now, tc);
      this.midBassLowpass.frequency.setTargetAtTime(spec.bassAnchorHz, now, tc);
      this.midBassGain.gain.setTargetAtTime(vr, now, tc);
      this.sideWidthGain.gain.setTargetAtTime(spec.stereoWidth, now, tc);
    }

    if (this.spatialPanner && this.panLfo && this.panLfoGain) {
      if (spec.panDepth > 0.01 && spec.panRotationHz > 0) {
        this.panLfo.frequency.setTargetAtTime(spec.panRotationHz, now, tc);
        this.panLfoGain.gain.setTargetAtTime(spec.panDepth, now, tc);
      } else {
        this.panLfoGain.gain.setTargetAtTime(0, now, tc);
        this.spatialPanner.pan.setTargetAtTime(0, now, tc);
      }
    }

    // Update procedural impulse response when reverb parameters change
    if (
      this.reverbRoom &&
      this.reverbDryGain &&
      this.reverbWetGain &&
      this.preDelayNode
    ) {
      this.preDelayNode.delayTime.setTargetAtTime(
        spec.reverbPreDelayMs / 1000,
        now,
        tc,
      );
      if (spec.reverbWetMix > 0.005) {
        const irSig = `${String(Math.round(spec.reverbDecaySec * 10))}-${String(Math.round(spec.reverbDampingHz / 100))}-${String(Math.round(spec.reverbPreDelayMs))}`;
        if (irSig !== this.lastIrSignature) {
          this.lastIrSignature = irSig;
          this.reverbRoom.swap((convolver) => {
            const samples = generateImpulseResponseSamples({
              sampleRateHz: ctx.sampleRate,
              decaySec: spec.reverbDecaySec,
              dampingHz: spec.reverbDampingHz,
              preDelayMs: spec.reverbPreDelayMs,
            });
            const irBuffer = ctx.createBuffer(
              2,
              samples.left.length,
              ctx.sampleRate,
            );
            irBuffer.getChannelData(0).set(samples.left);
            irBuffer.getChannelData(1).set(samples.right);
            convolver.buffer = irBuffer;
          });
        }
      }
      // Equal-power wet/dry curve prevents loudness dips
      const dryGain = Math.cos(spec.reverbWetMix * 0.5 * Math.PI);
      const wetGain = Math.sin(spec.reverbWetMix * 0.5 * Math.PI);
      this.reverbDryGain.gain.setTargetAtTime(dryGain, now, tc);
      this.reverbWetGain.gain.setTargetAtTime(wetGain, now, tc);
    }

    if (this.crackleGain) {
      this.crackleGain.gain.setTargetAtTime(
        this.isPlaying ? spec.crackleLevel : 0,
        now,
        tc,
      );
    }

    if (this.compressorNode) {
      this.compressorNode.threshold.setTargetAtTime(
        spec.compressorEnabled ? spec.compressorThresholdDb : -6,
        now,
        tc,
      );
      this.compressorNode.ratio.setTargetAtTime(
        spec.compressorEnabled ? spec.compressorRatio : 1,
        now,
        tc,
      );
    }

    for (let i = 0; i < this.tenBandFilters.length; i += 1) {
      const filter = this.tenBandFilters[i];
      if (!filter) continue;
      const targetBandDb = spec.tenBandEq.enabled
        ? (spec.tenBandEq.bands[i] ?? 0)
        : 0;
      filter.gain.setTargetAtTime(targetBandDb, now, tc);
    }

    if (this.masterGainNode) {
      this.masterGainNode.gain.setTargetAtTime(spec.outputGainLinear, now, tc);
    }

    return spec;
  }
}
