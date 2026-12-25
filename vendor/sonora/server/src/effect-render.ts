import { type ChildProcess, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  type AudioEffectPresetDefinition,
  type BuiltInAudioPresetId,
  BuiltInAudioPresetIdSchema,
  clampNumberToRange,
  getBuiltInAudioPresetEntry,
  NotFoundError,
  normalizeAudioPresetDefinition,
  RateLimitError,
  type RenderTrackFormat,
  SonoraError,
  type Track,
  ValidationError,
} from '@sonora/core';
import type { SonoraRepositories } from '@sonora/db';
import { sha256Hex } from './crypto.js';
import {
  ALLOWED_TRANSCODE_BITRATES,
  normalizeTranscodeBitrate,
} from './transcode.js';

export type { RenderTrackFormat };

export interface RenderFormatProfile {
  format: RenderTrackFormat;
  contentType: string;
  extension: string;
  defaultBitrateKbps: number | null;
}

export const RENDER_FORMAT_PROFILES: Record<
  RenderTrackFormat,
  RenderFormatProfile
> = {
  mp3: {
    format: 'mp3',
    contentType: 'audio/mpeg',
    extension: 'mp3',
    defaultBitrateKbps: 192,
  },
  opus: {
    format: 'opus',
    contentType: 'audio/ogg; codecs=opus',
    extension: 'ogg',
    defaultBitrateKbps: 128,
  },
  aac: {
    format: 'aac',
    contentType: 'audio/mp4',
    extension: 'm4a',
    defaultBitrateKbps: 160,
  },
  flac: {
    format: 'flac',
    contentType: 'audio/flac',
    extension: 'flac',
    defaultBitrateKbps: null,
  },
  wav: {
    format: 'wav',
    contentType: 'audio/wav',
    extension: 'wav',
    defaultBitrateKbps: null,
  },
};

const BUILT_IN_PRESET_ALIASES: Record<string, BuiltInAudioPresetId> = {
  off: 'off',
  'slowed-reverb': 'slowed-reverb',
  slowed_reverb: 'slowed-reverb',
  slowed: 'slowed-reverb',
  nightcore: 'nightcore',
  lofi: 'lofi',
  'lo-fi': 'lofi',
  lo_fi: 'lofi',
  '8d-audio': '8d-audio',
  '8d_audio': '8d-audio',
  eight_d: '8d-audio',
  '8d': '8d-audio',
  'bass-boost': 'bass-boost',
  bass_boost: 'bass-boost',
  vaporwave: 'vaporwave',
  underwater: 'underwater',
  'telephone-radio': 'telephone-radio',
  telephone_radio: 'telephone-radio',
  telephone_am: 'telephone-radio',
  telephone: 'telephone-radio',
  'concert-hall': 'concert-hall',
  concert_hall: 'concert-hall',
  cathedral: 'concert-hall',
  'mono-karaoke': 'mono-karaoke',
  mono_karaoke: 'mono-karaoke',
  karaoke: 'mono-karaoke',
  mono: 'mono-karaoke',
  'manual-speed-pitch': 'manual-speed-pitch',
  manual_speed_pitch: 'manual-speed-pitch',
  free_speed_pitch: 'manual-speed-pitch',
};

const SAFE_PRESET_IDENTIFIER_RE = /^[a-zA-Z0-9_:-]{1,100}$/;

export interface ResolvedRenderPreset {
  presetKey: string;
  isCustom: boolean;
  customPresetId: string | null;
  definition: AudioEffectPresetDefinition;
}

/**
 * Resolves a built-in preset ID (including underscore/short aliases) or a user-scoped
 * custom preset UUID owned by `userId`. Never allows one user to access another user's custom preset.
 */
export function resolveRenderPresetForUser(
  rawPresetParam: string,
  userId: string,
  repos: SonoraRepositories,
): ResolvedRenderPreset {
  const trimmed = rawPresetParam.trim();
  if (!SAFE_PRESET_IDENTIFIER_RE.test(trimmed)) {
    throw new ValidationError('Diesen Klang gibt es nicht.');
  }

  const lower = trimmed.toLowerCase();
  if (!lower.startsWith('custom:')) {
    const aliasMatch = BUILT_IN_PRESET_ALIASES[lower];
    if (aliasMatch) {
      const entry = getBuiltInAudioPresetEntry(aliasMatch);
      return {
        presetKey: entry.presetId,
        isCustom: false,
        customPresetId: null,
        definition: entry.defaultDefinition,
      };
    }

    const directBuiltIn = BuiltInAudioPresetIdSchema.safeParse(lower);
    if (directBuiltIn.success) {
      const entry = getBuiltInAudioPresetEntry(directBuiltIn.data);
      return {
        presetKey: entry.presetId,
        isCustom: false,
        customPresetId: null,
        definition: entry.defaultDefinition,
      };
    }
  }

  const customId = trimmed.startsWith('custom:')
    ? trimmed.slice('custom:'.length)
    : trimmed.startsWith('CUSTOM:')
      ? trimmed.slice('CUSTOM:'.length)
      : trimmed;

  if (!customId || !/^[a-zA-Z0-9_-]{1,80}$/.test(customId)) {
    throw new NotFoundError('Diesen Klang gibt es nicht mehr.');
  }

  const customPreset = repos.audioPresets.getByIdForUser(customId, userId);
  return {
    presetKey: `custom:${customPreset.id}`,
    isCustom: true,
    customPresetId: customPreset.id,
    definition: normalizeAudioPresetDefinition(customPreset.definition),
  };
}

export function normalizeRenderBitrateKbps(
  format: RenderTrackFormat,
  requestedBitrate?: number,
): number | null {
  const profile = RENDER_FORMAT_PROFILES[format];
  if (profile.defaultBitrateKbps === null) {
    return null;
  }
  if (format === 'mp3' || format === 'opus' || format === 'aac') {
    return normalizeTranscodeBitrate(format, requestedBitrate);
  }
  const fallback = profile.defaultBitrateKbps;
  if (requestedBitrate === undefined || !Number.isFinite(requestedBitrate)) {
    return fallback;
  }
  const clamped = clampNumberToRange(
    Math.round(requestedBitrate),
    32,
    320,
    fallback,
  );
  let best: number = ALLOWED_TRANSCODE_BITRATES[0];
  let bestDiff = Math.abs(clamped - best);
  for (const candidate of ALLOWED_TRANSCODE_BITRATES) {
    const diff = Math.abs(clamped - candidate);
    if (diff < bestDiff) {
      best = candidate;
      bestDiff = diff;
    }
  }
  return best;
}

function fmtSafeNumber(value: number, decimals = 3): string {
  if (!Number.isFinite(value)) {
    throw new ValidationError('Dieser Klang enthält ungültige Werte.');
  }
  const fixed = value.toFixed(decimals);
  if (decimals === 0) {
    return fixed;
  }
  return fixed.replace(/\.?0+$/, '');
}

/**
 * Decomposes an arbitrary tempo ratio (0.25x..4.0x) into a chain of `atempo` filters,
 * each strictly within ffmpeg's `[0.5, 2.0]` range.
 */
export function buildAtempoFilterStages(targetTempoRatio: number): string[] {
  const safeRatio = clampNumberToRange(targetTempoRatio, 0.25, 4.0, 1.0);
  if (Math.abs(safeRatio - 1.0) < 0.005) {
    return [];
  }

  const stages: string[] = [];
  let remaining = safeRatio;
  while (remaining < 0.5) {
    stages.push('atempo=0.5');
    remaining /= 0.5;
  }
  while (remaining > 2.0) {
    stages.push('atempo=2.0');
    remaining /= 2.0;
  }
  if (Math.abs(remaining - 1.0) >= 0.005) {
    stages.push(`atempo=${fmtSafeNumber(remaining, 4)}`);
  }
  return stages;
}

export interface BuildPresetFilterOptions {
  intensity?: number | undefined;
  sampleRateHz?: number | null | undefined;
  replayGainDb?: number | null | undefined;
}

export interface BuiltFfmpegFilterPlan {
  filterChain: string;
  stages: string[];
  effectivePlaybackRate: number;
  preservesPitch: boolean;
  usesImpulseReverb: boolean;
}

/**
 * Pure, shell-safe builder that translates a normalized `AudioEffectPresetDefinition`
 * into an `ffmpeg -af` filtergraph string.
 *
 * Security invariants:
 * - All parameters are clamped to their catalog `[min, max]` ranges before formatting.
 * - Only validated finite numbers and static filter identifiers are emitted.
 * - Never includes user-provided names, descriptions, or file paths.
 */
export function buildPresetFfmpegFilterChain(
  rawDefinition: AudioEffectPresetDefinition,
  options?: BuildPresetFilterOptions,
): BuiltFfmpegFilterPlan {
  const normalized = normalizeAudioPresetDefinition(rawDefinition);
  const intensity = clampNumberToRange(options?.intensity ?? 1, 0, 1, 1);
  const sampleRate = Math.round(
    clampNumberToRange(options?.sampleRateHz ?? 44100, 8000, 192000, 44100),
  );
  const replayGainDb = clampNumberToRange(
    options?.replayGainDb ?? 0,
    -18,
    12,
    0,
  );

  const stages: string[] = [];
  let effectivePlaybackRate = 1.0;
  let preservesPitch = normalized.preservesPitch;
  let usesImpulseReverb = false;

  if (normalized.presetId !== 'off' && intensity > 0.001) {
    const p = normalized.parameters;

    switch (normalized.presetId) {
      case 'slowed-reverb': {
        const targetRate = clampNumberToRange(
          p['playbackRate'] ?? 0.84,
          0.75,
          0.95,
          0.84,
        );
        effectivePlaybackRate = 1 + (targetRate - 1) * intensity;
        preservesPitch = false;
        usesImpulseReverb = true;

        const shiftedSr = Math.max(
          4000,
          Math.round(sampleRate * effectivePlaybackRate),
        );
        if (shiftedSr !== sampleRate) {
          stages.push(
            `asetrate=${String(shiftedSr)}`,
            `aresample=${String(sampleRate)}`,
          );
        }

        const targetLp = clampNumberToRange(
          p['lowpassHz'] ?? 5200,
          1500,
          12000,
          5200,
        );
        const cutoffHz = Math.round(20000 - (20000 - targetLp) * intensity);
        if (cutoffHz < 19500) {
          stages.push(`lowpass=f=${String(cutoffHz)}:poles=2`);
        }

        const wetMix =
          clampNumberToRange(p['wetMix'] ?? 0.38, 0, 1, 0.38) * intensity;
        const decaySec = clampNumberToRange(
          p['reverbDecaySec'] ?? 3.2,
          1.0,
          6.0,
          3.2,
        );
        if (wetMix >= 0.02) {
          const delay1 = Math.round(48 + decaySec * 12);
          const delay2 = Math.round(105 + decaySec * 24);
          const decay1 = clampNumberToRange(
            wetMix * (0.45 + decaySec * 0.05),
            0.05,
            0.85,
            0.35,
          );
          const decay2 = clampNumberToRange(decay1 * 0.72, 0.04, 0.75, 0.25);
          stages.push(
            `aecho=0.82:0.88:${String(delay1)}|${String(delay2)}:${fmtSafeNumber(decay1, 3)}|${fmtSafeNumber(decay2, 3)}`,
          );
        }
        break;
      }

      case 'nightcore': {
        const targetRate = clampNumberToRange(
          p['playbackRate'] ?? 1.22,
          1.1,
          1.35,
          1.22,
        );
        effectivePlaybackRate = 1 + (targetRate - 1) * intensity;
        preservesPitch = false;

        const shiftedSr = Math.max(
          8000,
          Math.round(sampleRate * effectivePlaybackRate),
        );
        if (shiftedSr !== sampleRate) {
          stages.push(
            `asetrate=${String(shiftedSr)}`,
            `aresample=${String(sampleRate)}`,
          );
        }

        const highShelfDb =
          clampNumberToRange(p['highShelfGainDb'] ?? 1.5, -3, 6, 1.5) *
          intensity;
        if (Math.abs(highShelfDb) >= 0.1) {
          stages.push(`treble=g=${fmtSafeNumber(highShelfDb, 2)}:f=6500`);
        }
        break;
      }

      case 'lofi': {
        const targetHp = clampNumberToRange(
          p['highpassHz'] ?? 180,
          80,
          600,
          180,
        );
        const hpHz = Math.round(20 + (targetHp - 20) * intensity);
        if (hpHz > 25) {
          stages.push(`highpass=f=${String(hpHz)}:poles=2`);
        }

        const targetLp = clampNumberToRange(
          p['lowpassHz'] ?? 3800,
          2200,
          6000,
          3800,
        );
        const lpHz = Math.round(20000 - (20000 - targetLp) * intensity);
        if (lpHz < 19500) {
          stages.push(`lowpass=f=${String(lpHz)}:poles=2`);
        }

        const bitDepth = clampNumberToRange(p['bitDepth'] ?? 11, 6, 16, 11);
        const downsample = clampNumberToRange(
          p['downsampleFactor'] ?? 4,
          1,
          12,
          4,
        );
        const effectiveBits = Math.round(16 - (16 - bitDepth) * intensity);
        const crushMix = clampNumberToRange(0.45 * intensity, 0, 1, 0.45);
        if (effectiveBits < 16 || downsample > 1) {
          const samplesReduction = Math.max(
            1,
            Math.round(1 + (downsample - 1) * intensity),
          );
          stages.push(
            `acrusher=bits=${String(effectiveBits)}:mix=${fmtSafeNumber(crushMix, 2)}:mode=lin:samples=${String(samplesReduction)}`,
          );
        }

        const wowDepthMs =
          clampNumberToRange(p['wowDepthMs'] ?? 1.8, 0, 6, 1.8) * intensity;
        const wowRateHz = clampNumberToRange(
          p['wowRateHz'] ?? 0.85,
          0.2,
          3.0,
          0.85,
        );
        if (wowDepthMs >= 0.1) {
          const vibratoDepth = clampNumberToRange(
            wowDepthMs / 10,
            0.01,
            0.6,
            0.18,
          );
          stages.push(
            `vibrato=f=${fmtSafeNumber(wowRateHz, 2)}:d=${fmtSafeNumber(vibratoDepth, 3)}`,
          );
        }

        const drive =
          clampNumberToRange(p['drive'] ?? 0.32, 0, 1, 0.32) * intensity;
        if (drive >= 0.05) {
          const driveGainDb = fmtSafeNumber(drive * 4.5, 2);
          stages.push(`volume=${driveGainDb}dB`);
        }

        const stereoWidth = clampNumberToRange(
          p['stereoWidth'] ?? 0.55,
          0,
          1,
          0.55,
        );
        const effectiveWidth = 1 - (1 - stereoWidth) * intensity;
        if (effectiveWidth < 0.98) {
          stages.push(
            `stereotools=mlev=1:slev=${fmtSafeNumber(effectiveWidth, 2)}`,
          );
        }
        break;
      }

      case '8d-audio': {
        const rotationHz = clampNumberToRange(
          p['rotationHz'] ?? 0.12,
          0.03,
          0.5,
          0.12,
        );
        const panDepth =
          clampNumberToRange(p['panDepth'] ?? 0.88, 0, 1, 0.88) * intensity;
        if (panDepth >= 0.02) {
          stages.push(
            `apulsator=mode=sine:hz=${fmtSafeNumber(rotationHz, 3)}:amount=${fmtSafeNumber(panDepth, 2)}`,
          );
        }

        const wetMix =
          clampNumberToRange(p['wetMix'] ?? 0.22, 0, 0.6, 0.22) * intensity;
        if (wetMix >= 0.02) {
          const d1 = fmtSafeNumber(
            clampNumberToRange(wetMix * 0.6, 0.03, 0.5, 0.15),
            3,
          );
          const d2 = fmtSafeNumber(
            clampNumberToRange(wetMix * 0.4, 0.02, 0.4, 0.1),
            3,
          );
          stages.push(`aecho=0.85:0.84:42|88:${d1}|${d2}`);
        }
        break;
      }

      case 'bass-boost': {
        const lowShelfHz = Math.round(
          clampNumberToRange(p['lowShelfHz'] ?? 85, 40, 200, 85),
        );
        const lowShelfGainDb =
          clampNumberToRange(p['lowShelfGainDb'] ?? 6.5, 0, 12, 6.5) *
          intensity;
        if (lowShelfGainDb >= 0.1) {
          stages.push(
            `bass=g=${fmtSafeNumber(lowShelfGainDb, 2)}:f=${String(lowShelfHz)}:w=0.6`,
          );
        }

        const thresholdDb = clampNumberToRange(
          p['thresholdDb'] ?? -18,
          -36,
          -6,
          -18,
        );
        const ratio = clampNumberToRange(p['ratio'] ?? 3.5, 1.5, 8, 3.5);
        const effectiveRatio = 1 + (ratio - 1) * intensity;
        if (effectiveRatio >= 1.1) {
          stages.push(
            `acompressor=threshold=${fmtSafeNumber(thresholdDb, 1)}dB:ratio=${fmtSafeNumber(effectiveRatio, 2)}:attack=12:release=140`,
          );
        }
        break;
      }

      case 'vaporwave': {
        const targetRate = clampNumberToRange(
          p['playbackRate'] ?? 0.8,
          0.7,
          0.95,
          0.8,
        );
        effectivePlaybackRate = 1 + (targetRate - 1) * intensity;
        preservesPitch = false;

        const shiftedSr = Math.max(
          4000,
          Math.round(sampleRate * effectivePlaybackRate),
        );
        if (shiftedSr !== sampleRate) {
          stages.push(
            `asetrate=${String(shiftedSr)}`,
            `aresample=${String(sampleRate)}`,
          );
        }

        const chorusRateHz = clampNumberToRange(
          p['chorusRateHz'] ?? 0.9,
          0.2,
          3.0,
          0.9,
        );
        const chorusDepthMs = clampNumberToRange(
          p['chorusDepthMs'] ?? 4.5,
          1.0,
          12.0,
          4.5,
        );
        const chorusMix =
          clampNumberToRange(p['chorusMix'] ?? 0.35, 0, 0.7, 0.35) * intensity;
        if (chorusMix >= 0.02) {
          const vibratoD = clampNumberToRange(
            (chorusDepthMs / 25) * intensity,
            0.02,
            0.45,
            0.15,
          );
          stages.push(
            `vibrato=f=${fmtSafeNumber(chorusRateHz, 2)}:d=${fmtSafeNumber(vibratoD, 3)}`,
          );
          const echoDecay = fmtSafeNumber(
            clampNumberToRange(chorusMix * 0.65, 0.05, 0.6, 0.25),
            3,
          );
          stages.push(`aecho=0.85:0.86:24|52:${echoDecay}|${echoDecay}`);
        }

        const targetLp = clampNumberToRange(
          p['lowpassHz'] ?? 4200,
          1800,
          9000,
          4200,
        );
        const lpHz = Math.round(20000 - (20000 - targetLp) * intensity);
        if (lpHz < 19500) {
          stages.push(`lowpass=f=${String(lpHz)}:poles=2`);
        }
        break;
      }

      case 'underwater': {
        const targetLp = clampNumberToRange(
          p['lowpassHz'] ?? 480,
          200,
          1200,
          480,
        );
        const lfoDepthHz =
          clampNumberToRange(p['lfoDepthHz'] ?? 220, 0, 600, 220) * intensity;
        const lfoRateHz = clampNumberToRange(
          p['lfoRateHz'] ?? 0.25,
          0.05,
          1.5,
          0.25,
        );
        const effectiveCutoff = Math.max(
          180,
          Math.round(
            20000 - (20000 - (targetLp + lfoDepthHz * 0.25)) * intensity,
          ),
        );
        stages.push(`lowpass=f=${String(effectiveCutoff)}:poles=2`);
        stages.push(
          `lowpass=f=${String(Math.round(effectiveCutoff * 1.15))}:poles=2`,
        );

        if (lfoDepthHz >= 10) {
          stages.push(
            `vibrato=f=${fmtSafeNumber(lfoRateHz, 2)}:d=${fmtSafeNumber(clampNumberToRange(lfoDepthHz / 2000, 0.02, 0.35, 0.1), 3)}`,
          );
        }

        const wetMix =
          clampNumberToRange(p['wetMix'] ?? 0.35, 0, 0.8, 0.35) * intensity;
        if (wetMix >= 0.02) {
          const d1 = fmtSafeNumber(
            clampNumberToRange(wetMix * 0.6, 0.05, 0.65, 0.22),
            3,
          );
          const d2 = fmtSafeNumber(
            clampNumberToRange(wetMix * 0.42, 0.04, 0.55, 0.15),
            3,
          );
          stages.push(`aecho=0.8:0.86:64|138:${d1}|${d2}`);
        }
        break;
      }

      case 'telephone-radio': {
        const targetHp = clampNumberToRange(
          p['highpassHz'] ?? 450,
          300,
          900,
          450,
        );
        const hpHz = Math.round(20 + (targetHp - 20) * intensity);
        stages.push(`highpass=f=${String(hpHz)}:poles=2`);

        const targetLp = clampNumberToRange(
          p['lowpassHz'] ?? 2900,
          2000,
          4500,
          2900,
        );
        const lpHz = Math.round(20000 - (20000 - targetLp) * intensity);
        stages.push(`lowpass=f=${String(lpHz)}:poles=2`);

        const drive =
          clampNumberToRange(p['drive'] ?? 0.48, 0.1, 1.0, 0.48) * intensity;
        if (drive >= 0.05) {
          const driveDb = fmtSafeNumber(drive * 7.5, 2);
          stages.push(
            `volume=${driveDb}dB`,
            'acompressor=threshold=-16dB:ratio=4.5:attack=4:release=60',
          );
        }
        break;
      }

      case 'concert-hall': {
        usesImpulseReverb = true;
        const dampingHz = Math.round(
          clampNumberToRange(p['dampingHz'] ?? 5500, 2000, 12000, 5500),
        );
        const preDelayMs = Math.round(
          clampNumberToRange(p['preDelayMs'] ?? 28, 0, 80, 28),
        );
        const decaySec = clampNumberToRange(
          p['reverbDecaySec'] ?? 4.8,
          2.0,
          8.0,
          4.8,
        );
        const wetMix =
          clampNumberToRange(p['wetMix'] ?? 0.42, 0.1, 0.85, 0.42) * intensity;

        if (dampingHz < 12000) {
          stages.push(`lowpass=f=${String(dampingHz)}:poles=1`);
        }
        if (wetMix >= 0.02) {
          const tap1 = Math.max(15, Math.round(preDelayMs + 55));
          const tap2 = Math.max(35, Math.round(preDelayMs + 130));
          const tap3 = Math.max(65, Math.round(preDelayMs + 225));
          const dec1 = fmtSafeNumber(
            clampNumberToRange(
              wetMix * (0.48 + decaySec * 0.03),
              0.05,
              0.78,
              0.32,
            ),
            3,
          );
          const dec2 = fmtSafeNumber(
            clampNumberToRange(
              wetMix * (0.36 + decaySec * 0.025),
              0.04,
              0.68,
              0.24,
            ),
            3,
          );
          const dec3 = fmtSafeNumber(
            clampNumberToRange(
              wetMix * (0.25 + decaySec * 0.02),
              0.03,
              0.55,
              0.16,
            ),
            3,
          );
          stages.push(
            `aecho=0.8:0.9:${String(tap1)}|${String(tap2)}|${String(tap3)}:${dec1}|${dec2}|${dec3}`,
          );
        }
        break;
      }

      case 'mono-karaoke': {
        const vocalReduction =
          clampNumberToRange(p['vocalReduction'] ?? 0.75, 0, 1, 0.75) *
          intensity;
        const bassAnchorHz = Math.round(
          clampNumberToRange(p['bassAnchorHz'] ?? 140, 80, 220, 140),
        );
        if (vocalReduction < 0.05) {
          stages.push('pan=stereo|c0=0.5*c0+0.5*c1|c1=0.5*c0+0.5*c1');
        } else {
          const midLevel = clampNumberToRange(
            1 - vocalReduction * 0.88,
            0.05,
            1.0,
            0.25,
          );
          stages.push(
            `stereotools=mlev=${fmtSafeNumber(midLevel, 3)}:slev=1`,
            `bass=g=2.0:f=${String(bassAnchorHz)}:w=0.5`,
          );
        }
        break;
      }

      case 'manual-speed-pitch': {
        const rawRate = clampNumberToRange(
          p['playbackRate'] ?? 1.0,
          0.5,
          2.0,
          1.0,
        );
        const rawSemitones = clampNumberToRange(
          p['pitchSemitones'] ?? 0,
          -12,
          12,
          0,
        );
        const lockPitch = (p['lockPitchToSpeed'] ?? 0) >= 0.5;

        effectivePlaybackRate = 1 + (rawRate - 1) * intensity;

        if (lockPitch) {
          preservesPitch = false;
          const shiftedSr = Math.max(
            4000,
            Math.round(sampleRate * effectivePlaybackRate),
          );
          if (shiftedSr !== sampleRate) {
            stages.push(
              `asetrate=${String(shiftedSr)}`,
              `aresample=${String(sampleRate)}`,
            );
          }
        } else {
          const effectiveSemitones = rawSemitones * intensity;
          const pitchRatio = Math.pow(2, effectiveSemitones / 12);
          preservesPitch = Math.abs(effectiveSemitones) < 0.01;

          if (Math.abs(pitchRatio - 1.0) >= 0.005) {
            const pitchedSr = Math.max(
              4000,
              Math.round(sampleRate * pitchRatio),
            );
            stages.push(
              `asetrate=${String(pitchedSr)}`,
              `aresample=${String(sampleRate)}`,
            );
          }

          const compensatedTempo = effectivePlaybackRate / pitchRatio;
          const atempoStages = buildAtempoFilterStages(compensatedTempo);
          stages.push(...atempoStages);
        }
        break;
      }
    }
  }

  // Loudness compensation (makeupGainDb * intensity + ReplayGain)
  const makeupGainDb =
    normalized.presetId === 'off' ? 0 : normalized.makeupGainDb * intensity;
  const totalGainDb = clampNumberToRange(
    makeupGainDb + replayGainDb,
    -18,
    12,
    0,
  );
  if (Math.abs(totalGainDb) >= 0.05) {
    stages.push(`volume=${fmtSafeNumber(totalGainDb, 2)}dB`);
  }

  // Mandatory end-of-chain brickwall ceiling limiter (-1.0 dBFS ≈ 0.891 linear ceiling)
  stages.push('alimiter=limit=0.891:attack=5:release=50:level=disabled');

  return {
    filterChain: stages.join(','),
    stages,
    effectivePlaybackRate,
    preservesPitch,
    usesImpulseReverb,
  };
}

export interface ProceduralImpulseOptions {
  sampleRateHz?: number | undefined;
  decaySec?: number | undefined;
  dampingHz?: number | undefined;
  preDelayMs?: number | undefined;
}

/**
 * Generates a deterministic 16-bit stereo WAV impulse response in memory (no third-party files)
 * suitable for `ffmpeg`'s `afir` convolution reverb filter.
 */
export function generateProceduralImpulseResponseWav(
  options?: ProceduralImpulseOptions,
): Buffer {
  const sampleRate = Math.round(
    clampNumberToRange(options?.sampleRateHz ?? 44100, 8000, 96000, 44100),
  );
  const decaySec = clampNumberToRange(options?.decaySec ?? 2.8, 0.4, 8.0, 2.8);
  const dampingHz = clampNumberToRange(
    options?.dampingHz ?? 5200,
    1200,
    16000,
    5200,
  );
  const preDelayMs = clampNumberToRange(options?.preDelayMs ?? 18, 0, 80, 18);

  const totalFrames = Math.max(256, Math.floor(sampleRate * decaySec));
  const preDelayFrames = Math.floor((preDelayMs / 1000) * sampleRate);
  const channels = 2;
  const bytesPerSample = 2;
  const dataSize = totalFrames * channels * bytesPerSample;
  const buffer = Buffer.alloc(44 + dataSize);

  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(channels, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * channels * bytesPerSample, 28);
  buffer.writeUInt16LE(channels * bytesPerSample, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(dataSize, 40);

  const rc = 1 / (2 * Math.PI * dampingHz);
  const dt = 1 / sampleRate;
  const alpha = dt / (rc + dt);

  let seedL = 0x13579bdf;
  let seedR = 0x2468ace0;
  const nextRand = (s: number): [number, number] => {
    let x = s | 0;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    const norm = ((x >>> 0) / 0xffffffff) * 2 - 1;
    return [x, norm];
  };

  let lpL = 0;
  let lpR = 0;
  let offset = 44;

  for (let i = 0; i < totalFrames; i++) {
    if (i < preDelayFrames) {
      buffer.writeInt16LE(0, offset);
      buffer.writeInt16LE(0, offset + 2);
      offset += 4;
      continue;
    }

    const rel =
      (i - preDelayFrames) / Math.max(1, totalFrames - preDelayFrames);
    const env = Math.pow(1 - rel, 2.4) * Math.exp(-3.8 * rel);

    const [nSeedL, whiteL] = nextRand(seedL);
    const [nSeedR, whiteR] = nextRand(seedR);
    seedL = nSeedL;
    seedR = nSeedR;

    lpL = lpL + alpha * (whiteL - lpL);
    lpR = lpR + alpha * (whiteR - lpR);

    let earlyL = 0;
    let earlyR = 0;
    if (i === preDelayFrames + Math.floor(0.011 * sampleRate)) earlyL += 0.45;
    if (i === preDelayFrames + Math.floor(0.017 * sampleRate)) earlyR += 0.42;
    if (i === preDelayFrames + Math.floor(0.029 * sampleRate)) earlyL -= 0.28;
    if (i === preDelayFrames + Math.floor(0.037 * sampleRate)) earlyR -= 0.25;

    const sampleL = Math.max(
      -1,
      Math.min(1, (lpL * env * 0.55 + earlyL) * 0.8),
    );
    const sampleR = Math.max(
      -1,
      Math.min(1, (lpR * env * 0.55 + earlyR) * 0.8),
    );

    buffer.writeInt16LE(Math.round(sampleL * 32767), offset);
    buffer.writeInt16LE(Math.round(sampleR * 32767), offset + 2);
    offset += 4;
  }

  return buffer;
}

/**
 * Builds an explicit argument array for `ffmpeg` (`shell: false`) that renders
 * the input audio file through the computed `-af` filter chain into a seekable output file.
 *Optionally convolves with a generated impulse response WAV via `afir` when `impulseResponsePath` is provided.
 */
export function buildEffectRenderFfmpegArgs(params: {
  inputPath: string;
  outputPath: string;
  filterChain: string;
  format: RenderTrackFormat;
  bitrateKbps: number | null;
  impulseResponsePath?: string | null | undefined;
  wetMix?: number | undefined;
}): string[] {
  const {
    inputPath,
    outputPath,
    filterChain,
    format,
    bitrateKbps,
    impulseResponsePath,
    wetMix = 0.35,
  } = params;

  const baseArgs: string[] = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-nostdin',
    '-y',
    '-i',
    inputPath,
  ];

  if (impulseResponsePath) {
    const clampedWet = clampNumberToRange(wetMix, 0.05, 0.85, 0.35);
    const dryWeight = fmtSafeNumber(1 - clampedWet * 0.55, 3);
    const wetWeight = fmtSafeNumber(clampedWet * 0.75, 3);
    const complexGraph = [
      '[0:a]aformat=sample_rates=44100:channel_layouts=stereo,asplit=2[dry][wet_in]',
      '[1:a]aformat=sample_rates=44100:channel_layouts=stereo[ir]',
      '[wet_in][ir]afir=dry=10:wet=10[wet]',
      `[dry][wet]amix=inputs=2:duration=first:dropout_transition=0:weights=${dryWeight} ${wetWeight},${filterChain}[out]`,
    ].join(';');

    baseArgs.push(
      '-i',
      impulseResponsePath,
      '-filter_complex',
      complexGraph,
      '-map',
      '[out]',
    );
  } else {
    baseArgs.push('-af', filterChain);
  }

  baseArgs.push('-vn', '-map_metadata', '-1');

  const rateArg = `${String(bitrateKbps ?? 192)}k`;
  switch (format) {
    case 'mp3':
      return [
        ...baseArgs,
        '-c:a',
        'libmp3lame',
        '-b:a',
        rateArg,
        '-f',
        'mp3',
        outputPath,
      ];
    case 'opus':
      return [
        ...baseArgs,
        '-c:a',
        'libopus',
        '-b:a',
        rateArg,
        '-vbr',
        'on',
        '-f',
        'ogg',
        outputPath,
      ];
    case 'aac':
      return [
        ...baseArgs,
        '-c:a',
        'aac',
        '-b:a',
        rateArg,
        '-movflags',
        '+faststart',
        '-f',
        'mp4',
        outputPath,
      ];
    case 'flac':
      return [...baseArgs, '-c:a', 'flac', '-f', 'flac', outputPath];
    case 'wav':
      return [...baseArgs, '-c:a', 'pcm_s16le', '-f', 'wav', outputPath];
  }
}

/**
 * Bounded job queue with maximum concurrency, maximum waiting depth, and
 * in-flight job deduplication by key.
 */
export class BoundedRenderQueue {
  private readonly maxConcurrent: number;
  private readonly maxQueueSize: number;
  private active = 0;
  private readonly waiting: Array<() => void> = [];
  private readonly inFlight = new Map<string, Promise<unknown>>();

  constructor(maxConcurrent: number, maxQueueSize: number) {
    this.maxConcurrent = Math.max(1, maxConcurrent);
    this.maxQueueSize = Math.max(1, maxQueueSize);
  }

  public activeCount(): number {
    return this.active;
  }

  public waitingCount(): number {
    return this.waiting.length;
  }

  public inFlightCount(): number {
    return this.inFlight.size;
  }

  public async runDeduplicated<T>(
    jobKey: string,
    task: () => Promise<T>,
  ): Promise<T> {
    const existing = this.inFlight.get(jobKey);
    if (existing) {
      return existing as Promise<T>;
    }

    const jobPromise = (async (): Promise<T> => {
      const release = await this.acquireSlot();
      try {
        return await task();
      } finally {
        release();
      }
    })();

    this.inFlight.set(jobKey, jobPromise);
    try {
      return await jobPromise;
    } finally {
      this.inFlight.delete(jobKey);
    }
  }

  private acquireSlot(): Promise<() => void> {
    if (this.active >= this.maxConcurrent) {
      if (this.waiting.length >= this.maxQueueSize) {
        throw new RateLimitError(
          'Der Server rechnet gerade an vielen Titeln. Versuch es gleich noch einmal.',
        );
      }
    }

    return new Promise<() => void>((resolve) => {
      const grant = (): void => {
        let released = false;
        resolve(() => {
          if (released) return;
          released = true;
          this.active--;
          const next = this.waiting.shift();
          if (next) {
            this.active++;
            next();
          }
        });
      };

      if (this.active < this.maxConcurrent) {
        this.active++;
        grant();
      } else {
        this.waiting.push(grant);
      }
    });
  }
}

interface RenderCacheEntry {
  key: string;
  format: RenderTrackFormat;
  filePath: string;
  sizeBytes: number;
  mtimeMs: number;
  lastAccessedMs: number;
}

export interface RenderCacheHit {
  key: string;
  format: RenderTrackFormat;
  filePath: string;
  sizeBytes: number;
  mtimeMs: number;
  ephemeral?: boolean;
}

/**
 * Size-limited on-disk LRU cache for rendered audio files.
 * Guarantees that only complete, seekable rendered files are committed.
 */
export class EffectRenderCache {
  private readonly cacheDir: string;
  private readonly maxBytes: number;
  private readonly entries = new Map<string, RenderCacheEntry>();
  private totalSizeBytes = 0;

  constructor(cacheDir: string, maxBytes: number) {
    this.cacheDir = path.resolve(cacheDir);
    this.maxBytes = Math.max(0, maxBytes);
    fs.mkdirSync(this.cacheDir, { recursive: true });
    if (this.maxBytes > 0) {
      this.hydrateExistingFiles();
    } else {
      this.cleanupStaleTempFiles();
    }
  }

  public getCacheDir(): string {
    return this.cacheDir;
  }

  private cleanupStaleTempFiles(): void {
    try {
      const dirEntries = fs.readdirSync(this.cacheDir, { withFileTypes: true });
      for (const dirent of dirEntries) {
        if (!dirent.isFile()) continue;
        if (
          dirent.name.includes('.tmp.') ||
          dirent.name.includes('.ephemeral.')
        ) {
          this.safeUnlink(path.join(this.cacheDir, dirent.name));
        }
      }
    } catch {
      // Ignore cleanup errors
    }
  }

  private hydrateExistingFiles(): void {
    let dirEntries: fs.Dirent[];
    try {
      dirEntries = fs.readdirSync(this.cacheDir, { withFileTypes: true });
    } catch {
      return;
    }

    const discovered: RenderCacheEntry[] = [];
    for (const dirent of dirEntries) {
      if (!dirent.isFile()) continue;
      const fullPath = path.join(this.cacheDir, dirent.name);
      if (
        dirent.name.includes('.tmp.') ||
        dirent.name.includes('.ephemeral.')
      ) {
        this.safeUnlink(fullPath);
        continue;
      }

      const match = /^([0-9a-f]{64})\.(mp3|ogg|m4a|flac|wav)$/.exec(
        dirent.name,
      );
      if (!match) continue;
      const key = match[1];
      const ext = match[2];
      if (!key || !ext) continue;

      const format: RenderTrackFormat =
        ext === 'ogg'
          ? 'opus'
          : ext === 'm4a'
            ? 'aac'
            : ext === 'flac'
              ? 'flac'
              : ext === 'wav'
                ? 'wav'
                : 'mp3';

      try {
        const stat = fs.statSync(fullPath);
        if (stat.size > 0) {
          discovered.push({
            key,
            format,
            filePath: fullPath,
            sizeBytes: stat.size,
            mtimeMs: stat.mtimeMs,
            lastAccessedMs: stat.atimeMs || stat.mtimeMs,
          });
        }
      } catch {
        // Ignore unreadable file
      }
    }

    discovered.sort((a, b) => a.lastAccessedMs - b.lastAccessedMs);
    for (const entry of discovered) {
      this.entries.set(entry.key, entry);
      this.totalSizeBytes += entry.sizeBytes;
    }
    this.evictIfNeeded();
  }

  public computeKey(params: {
    fileHashSha256: string;
    fileMtimeMs: number;
    fileSizeBytes: number;
    filterChain: string;
    format: RenderTrackFormat;
    bitrateKbps: number | null;
    useAfirImpulse: boolean;
  }): string {
    return sha256Hex(
      [
        'render-v1',
        params.fileHashSha256,
        String(params.fileMtimeMs),
        String(params.fileSizeBytes),
        params.filterChain,
        params.format,
        String(params.bitrateKbps ?? 'lossless'),
        params.useAfirImpulse ? 'afir1' : 'af0',
      ].join(':'),
    );
  }

  public get(key: string): RenderCacheHit | null {
    if (this.maxBytes <= 0) return null;
    const existing = this.entries.get(key);
    if (!existing) return null;

    try {
      const stat = fs.statSync(existing.filePath);
      if (!stat.isFile() || stat.size <= 0) {
        this.removeEntry(key);
        return null;
      }
      this.totalSizeBytes = Math.max(
        0,
        this.totalSizeBytes + (stat.size - existing.sizeBytes),
      );
      this.entries.delete(key);
      existing.lastAccessedMs = Date.now();
      existing.sizeBytes = stat.size;
      existing.mtimeMs = stat.mtimeMs;
      this.entries.set(key, existing);

      return {
        key: existing.key,
        format: existing.format,
        filePath: existing.filePath,
        sizeBytes: existing.sizeBytes,
        mtimeMs: existing.mtimeMs,
        ephemeral: false,
      };
    } catch {
      this.removeEntry(key);
      return null;
    }
  }

  public createTempFilePath(key: string, format: RenderTrackFormat): string {
    fs.mkdirSync(this.cacheDir, { recursive: true });
    const ext = RENDER_FORMAT_PROFILES[format].extension;
    const rand = crypto.randomBytes(6).toString('hex');
    return path.join(this.cacheDir, `${key}.tmp.${rand}.${ext}`);
  }

  public commitTempFile(
    key: string,
    format: RenderTrackFormat,
    tempFilePath: string,
  ): RenderCacheHit {
    let stat: fs.Stats;
    try {
      stat = fs.statSync(tempFilePath);
    } catch {
      throw new SonoraError(
        'Rendered temporary file is missing after ffmpeg exit',
        'INTERNAL_ERROR',
        500,
      );
    }

    if (stat.size <= 0) {
      this.safeUnlink(tempFilePath);
      throw new SonoraError(
        'Rendered audio file is empty',
        'INTERNAL_ERROR',
        500,
      );
    }

    const ext = RENDER_FORMAT_PROFILES[format].extension;
    const isEphemeral = this.maxBytes <= 0;
    const targetPath = isEphemeral
      ? path.join(
          this.cacheDir,
          `${key}.ephemeral.${crypto.randomBytes(6).toString('hex')}.${ext}`,
        )
      : path.join(this.cacheDir, `${key}.${ext}`);

    try {
      fs.renameSync(tempFilePath, targetPath);
    } catch (err) {
      this.safeUnlink(tempFilePath);
      throw err;
    }

    if (isEphemeral) {
      const finalStat = fs.statSync(targetPath);
      return {
        key,
        format,
        filePath: targetPath,
        sizeBytes: finalStat.size,
        mtimeMs: finalStat.mtimeMs,
        ephemeral: true,
      };
    }

    const prev = this.entries.get(key);
    if (prev) {
      this.totalSizeBytes = Math.max(0, this.totalSizeBytes - prev.sizeBytes);
      this.entries.delete(key);
    }

    const finalStat = fs.statSync(targetPath);
    const entry: RenderCacheEntry = {
      key,
      format,
      filePath: targetPath,
      sizeBytes: finalStat.size,
      mtimeMs: finalStat.mtimeMs,
      lastAccessedMs: Date.now(),
    };

    this.entries.set(key, entry);
    this.totalSizeBytes += entry.sizeBytes;
    this.evictIfNeeded(key);

    return {
      key: entry.key,
      format: entry.format,
      filePath: entry.filePath,
      sizeBytes: entry.sizeBytes,
      mtimeMs: entry.mtimeMs,
      ephemeral: false,
    };
  }

  private evictIfNeeded(protectedKey?: string): void {
    for (const [oldestKey] of this.entries) {
      if (this.totalSizeBytes <= this.maxBytes) {
        break;
      }
      if (
        protectedKey &&
        oldestKey === protectedKey &&
        this.entries.size === 1
      ) {
        break;
      }
      if (protectedKey && oldestKey === protectedKey) {
        continue;
      }
      this.removeEntry(oldestKey);
    }
  }

  private removeEntry(key: string): void {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.entries.delete(key);
    this.totalSizeBytes = Math.max(0, this.totalSizeBytes - entry.sizeBytes);
    this.safeUnlink(entry.filePath);
  }

  public safeUnlink(targetPath: string): void {
    try {
      if (fs.existsSync(targetPath)) {
        fs.unlinkSync(targetPath);
      }
    } catch {
      // Ignore cleanup errors
    }
  }

  public getStats(): {
    entryCount: number;
    totalSizeBytes: number;
    maxBytes: number;
  } {
    return {
      entryCount: this.entries.size,
      totalSizeBytes: this.totalSizeBytes,
      maxBytes: this.maxBytes,
    };
  }
}

export function sanitizeRenderedDownloadFilename(
  trackTitle: string,
  presetName: string,
  extension: string,
): string {
  const safeTitle =
    trackTitle
      .replace(/[^a-zA-Z0-9 _.-]/g, '')
      .trim()
      .slice(0, 80) || 'track';
  const safePreset =
    presetName
      .replace(/[^a-zA-Z0-9 _+-]/g, '')
      .trim()
      .slice(0, 40) || 'fx';
  const safeExt = extension.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'mp3';
  return `${safeTitle} (${safePreset}).${safeExt}`;
}

export interface RenderTrackWithPresetParams {
  track: Track;
  safeInputPath: string;
  userId: string;
  presetParam: string;
  format: RenderTrackFormat;
  requestedBitrateKbps?: number | undefined;
  intensity?: number | undefined;
  useAfirConvolution?: boolean | undefined;
}

export interface RenderTrackWithPresetResult {
  filePath: string;
  sizeBytes: number;
  mtimeMs: number;
  cacheKey: string;
  cacheStatus: 'HIT' | 'MISS';
  ephemeral: boolean;
  contentType: string;
  extension: string;
  bitrateKbps: number | null;
  resolvedPreset: ResolvedRenderPreset;
  filterPlan: BuiltFfmpegFilterPlan;
  downloadFilename: string;
}

export interface ProbeRenderResult {
  hit: RenderCacheHit | null;
  cacheKey: string;
  cacheStatus: 'HIT' | 'MISS';
  contentType: string;
  extension: string;
  bitrateKbps: number | null;
  resolvedPreset: ResolvedRenderPreset;
  filterPlan: BuiltFfmpegFilterPlan;
  downloadFilename: string;
}

export interface EffectRenderManagerOptions {
  cache: EffectRenderCache;
  queue: BoundedRenderQueue;
  repos: SonoraRepositories;
  ffmpegBinary?: string | undefined;
  renderTimeoutMs?: number | undefined;
}

const MAX_CACHED_IMPULSE_FILES = 64;

export class EffectRenderManager {
  private readonly cache: EffectRenderCache;
  private readonly queue: BoundedRenderQueue;
  private readonly repos: SonoraRepositories;
  private readonly ffmpegBinary: string;
  private readonly renderTimeoutMs: number;
  private readonly activeChildren = new Set<ChildProcess>();

  constructor(options: EffectRenderManagerOptions) {
    this.cache = options.cache;
    this.queue = options.queue;
    this.repos = options.repos;
    this.ffmpegBinary = options.ffmpegBinary ?? 'ffmpeg';
    this.renderTimeoutMs = options.renderTimeoutMs ?? 60_000;
  }

  public getCache(): EffectRenderCache {
    return this.cache;
  }

  public getQueue(): BoundedRenderQueue {
    return this.queue;
  }

  public releaseEphemeralFile(result: {
    ephemeral?: boolean | undefined;
    filePath: string;
  }): void {
    if (result.ephemeral) {
      this.cache.safeUnlink(result.filePath);
    }
  }

  public async shutdown(timeoutMs = 2000): Promise<void> {
    const children = [...this.activeChildren];
    if (children.length === 0) {
      return;
    }

    const exitPromises = children.map(
      (child) =>
        new Promise<void>((resolve) => {
          if (child.exitCode !== null || child.signalCode !== null) {
            resolve();
            return;
          }
          child.once('close', () => resolve());
          child.once('error', () => resolve());
          if (!child.killed) {
            child.kill('SIGTERM');
            const forceTimer = setTimeout(() => {
              if (child.exitCode === null && child.signalCode === null) {
                child.kill('SIGKILL');
              }
            }, 500);
            forceTimer.unref();
          }
        }),
    );

    const timeoutPromise = new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, timeoutMs);
      timer.unref();
    });

    await Promise.race([Promise.allSettled(exitPromises), timeoutPromise]);
    this.activeChildren.clear();
  }

  private pruneOldImpulseFiles(keepPath: string): void {
    try {
      const cacheDir = this.cache.getCacheDir();
      const entries = fs
        .readdirSync(cacheDir, { withFileTypes: true })
        .filter((d) => d.isFile() && /^ir-[0-9a-f]+\.wav$/i.test(d.name))
        .map((d) => {
          const full = path.join(cacheDir, d.name);
          try {
            return { full, mtimeMs: fs.statSync(full).mtimeMs };
          } catch {
            return null;
          }
        })
        .filter((x): x is { full: string; mtimeMs: number } => x !== null)
        .sort((a, b) => a.mtimeMs - b.mtimeMs);

      while (entries.length > MAX_CACHED_IMPULSE_FILES) {
        const oldest = entries.shift();
        if (oldest && oldest.full !== keepPath) {
          this.cache.safeUnlink(oldest.full);
        }
      }
    } catch {
      // Ignore impulse pruning errors
    }
  }

  private ensureImpulseFile(definition: AudioEffectPresetDefinition): string {
    const p = definition.parameters;
    const decaySec = clampNumberToRange(
      p['reverbDecaySec'] ?? 3.2,
      0.8,
      8.0,
      3.2,
    );
    const dampingHz = clampNumberToRange(
      p['dampingHz'] ?? p['lowpassHz'] ?? 5200,
      1500,
      12000,
      5200,
    );
    const preDelayMs = clampNumberToRange(p['preDelayMs'] ?? 20, 0, 80, 20);
    const irHash = sha256Hex(
      `ir-v1:${decaySec.toFixed(2)}:${Math.round(dampingHz)}:${Math.round(preDelayMs)}`,
    ).slice(0, 24);
    const irPath = path.join(this.cache.getCacheDir(), `ir-${irHash}.wav`);

    if (!fs.existsSync(irPath)) {
      fs.mkdirSync(this.cache.getCacheDir(), { recursive: true });
      const wavBuf = generateProceduralImpulseResponseWav({
        sampleRateHz: 44100,
        decaySec,
        dampingHz,
        preDelayMs,
      });
      const tmpIr = `${irPath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
      fs.writeFileSync(tmpIr, wavBuf);
      fs.renameSync(tmpIr, irPath);
      this.pruneOldImpulseFiles(irPath);
    }

    return irPath;
  }

  private prepareRenderPlan(params: {
    track: Track;
    userId: string;
    presetParam: string;
    format: RenderTrackFormat;
    requestedBitrateKbps?: number | undefined;
    intensity?: number | undefined;
    useAfirConvolution?: boolean | undefined;
  }): {
    resolvedPreset: ResolvedRenderPreset;
    intensity: number;
    filterPlan: BuiltFfmpegFilterPlan;
    profile: (typeof RENDER_FORMAT_PROFILES)[RenderTrackFormat];
    bitrateKbps: number | null;
    useAfirImpulse: boolean;
    cacheKey: string;
    downloadFilename: string;
  } {
    const resolvedPreset = resolveRenderPresetForUser(
      params.presetParam,
      params.userId,
      this.repos,
    );

    const intensity = clampNumberToRange(params.intensity ?? 1, 0, 1, 1);
    const filterPlan = buildPresetFfmpegFilterChain(resolvedPreset.definition, {
      intensity,
      sampleRateHz: params.track.sampleRateHz,
      replayGainDb: params.track.replaygainTrackGain,
    });

    const profile = RENDER_FORMAT_PROFILES[params.format];
    const bitrateKbps = normalizeRenderBitrateKbps(
      params.format,
      params.requestedBitrateKbps,
    );
    const useAfirImpulse = Boolean(
      params.useAfirConvolution &&
      filterPlan.usesImpulseReverb &&
      intensity > 0.02,
    );

    const cacheKey = this.cache.computeKey({
      fileHashSha256: params.track.fileHashSha256,
      fileMtimeMs: params.track.fileMtimeMs,
      fileSizeBytes: params.track.fileSizeBytes,
      filterChain: filterPlan.filterChain,
      format: params.format,
      bitrateKbps,
      useAfirImpulse,
    });

    const downloadFilename = sanitizeRenderedDownloadFilename(
      params.track.title,
      resolvedPreset.definition.name,
      profile.extension,
    );

    return {
      resolvedPreset,
      intensity,
      filterPlan,
      profile,
      bitrateKbps,
      useAfirImpulse,
      cacheKey,
      downloadFilename,
    };
  }

  public probeCachedRender(params: {
    track: Track;
    userId: string;
    presetParam: string;
    format: RenderTrackFormat;
    requestedBitrateKbps?: number | undefined;
    intensity?: number | undefined;
    useAfirConvolution?: boolean | undefined;
  }): ProbeRenderResult {
    const {
      resolvedPreset,
      filterPlan,
      profile,
      bitrateKbps,
      cacheKey,
      downloadFilename,
    } = this.prepareRenderPlan(params);
    const hit = this.cache.get(cacheKey);
    return {
      hit,
      cacheKey,
      cacheStatus: hit ? 'HIT' : 'MISS',
      contentType: profile.contentType,
      extension: profile.extension,
      bitrateKbps,
      resolvedPreset,
      filterPlan,
      downloadFilename,
    };
  }

  public async renderTrack(
    params: RenderTrackWithPresetParams,
  ): Promise<RenderTrackWithPresetResult> {
    const {
      resolvedPreset,
      intensity,
      filterPlan,
      profile,
      bitrateKbps,
      useAfirImpulse,
      cacheKey,
      downloadFilename,
    } = this.prepareRenderPlan(params);

    const existingHit = this.cache.get(cacheKey);
    if (existingHit) {
      return {
        filePath: existingHit.filePath,
        sizeBytes: existingHit.sizeBytes,
        mtimeMs: existingHit.mtimeMs,
        cacheKey,
        cacheStatus: 'HIT',
        ephemeral: Boolean(existingHit.ephemeral),
        contentType: profile.contentType,
        extension: profile.extension,
        bitrateKbps,
        resolvedPreset,
        filterPlan,
        downloadFilename,
      };
    }

    const renderedHit = await this.queue.runDeduplicated(
      cacheKey,
      async (): Promise<RenderCacheHit> => {
        const recheckHit = this.cache.get(cacheKey);
        if (recheckHit) {
          return recheckHit;
        }

        const tempFilePath = this.cache.createTempFilePath(
          cacheKey,
          params.format,
        );
        const impulsePath = useAfirImpulse
          ? this.ensureImpulseFile(resolvedPreset.definition)
          : null;
        const wetMix =
          (resolvedPreset.definition.parameters['wetMix'] ?? 0.38) * intensity;

        const args = buildEffectRenderFfmpegArgs({
          inputPath: params.safeInputPath,
          outputPath: tempFilePath,
          filterChain: filterPlan.filterChain,
          format: params.format,
          bitrateKbps,
          impulseResponsePath: impulsePath,
          wetMix,
        });

        try {
          await this.spawnFfmpegToFile(args);
          return this.cache.commitTempFile(
            cacheKey,
            params.format,
            tempFilePath,
          );
        } catch (err) {
          this.cache.safeUnlink(tempFilePath);
          throw err;
        }
      },
    );

    return {
      filePath: renderedHit.filePath,
      sizeBytes: renderedHit.sizeBytes,
      mtimeMs: renderedHit.mtimeMs,
      cacheKey,
      cacheStatus: 'MISS',
      ephemeral: Boolean(renderedHit.ephemeral),
      contentType: profile.contentType,
      extension: profile.extension,
      bitrateKbps,
      resolvedPreset,
      filterPlan,
      downloadFilename,
    };
  }

  private spawnFfmpegToFile(args: string[]): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const child = spawn(this.ffmpegBinary, args, {
        shell: false,
        stdio: ['ignore', 'ignore', 'pipe'],
        windowsHide: true,
      });
      this.activeChildren.add(child);

      let stderrBuf = '';
      let settled = false;

      const cleanupChild = (): void => {
        this.activeChildren.delete(child);
      };

      const timeoutTimer = setTimeout(() => {
        if (!settled) {
          settled = true;
          cleanupChild();
          child.kill('SIGKILL');
          reject(
            new SonoraError(
              'ffmpeg effect render timed out',
              'INTERNAL_ERROR',
              504,
            ),
          );
        }
      }, this.renderTimeoutMs);
      timeoutTimer.unref();

      child.stderr.on('data', (chunk: Buffer) => {
        if (stderrBuf.length < 2048) {
          stderrBuf += chunk.toString('utf8');
        }
      });

      child.on('error', (err) => {
        clearTimeout(timeoutTimer);
        cleanupChild();
        if (settled) return;
        settled = true;
        reject(
          new SonoraError(
            `Failed to execute ffmpeg effect render: ${err.message}`,
            'INTERNAL_ERROR',
            500,
          ),
        );
      });

      child.on('close', (code) => {
        clearTimeout(timeoutTimer);
        cleanupChild();
        if (settled) return;
        settled = true;
        if (code === 0) {
          resolve();
        } else {
          reject(
            new SonoraError(
              `ffmpeg effect render exited with code ${String(code)}: ${stderrBuf.trim()}`,
              'INTERNAL_ERROR',
              500,
            ),
          );
        }
      });
    });
  }
}
