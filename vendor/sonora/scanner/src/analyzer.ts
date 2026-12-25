import { type ChildProcess, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type AdminAnalysisStatus,
  ForbiddenError,
  type MusicalKey,
  MusicalKeySchema,
  type MusicalScale,
  type TrackAudioFeatures,
  type TrackMixPoints,
  ValidationError,
} from '@sonora/core';
import type { SonoraRepositories } from '@sonora/db';
import {
  computeMixPoints,
  MIX_POINTS_VERSION,
  MIX_TAIL_SECONDS,
  NEUTRAL_MIX_POINTS,
} from './mix-points.js';

export interface AudioFeatureTagHints {
  bpm?: number | string | null | undefined;
  initialKey?: string | null | undefined;
}

export interface ExtractedAudioFeatures {
  analyzerBackend: 'sonora-dsp-v1' | 'essentia-cli';
  bpm: number;
  musicalKey: MusicalKey;
  musicalScale: MusicalScale;
  keyStrength: number;
  loudnessLufs: number;
  dynamicRangeDb: number;
  danceability: number;
  energy: number;
  valence: number;
  acousticness: number;
  spectralCentroidHz: number;
  spectralCutoffHz?: number | null | undefined;
  isUpsampledSuspect?: boolean | undefined;
  embedding: number[];
  waveformPeaks: number[];
  /** Automix transition points (measured from the first and last seconds). */
  mix?: TrackMixPoints | undefined;
}

const MAX_HANN_WINDOW_LEN = 4096;
const HANN_WINDOW_4096 = new Float32Array(MAX_HANN_WINDOW_LEN);
for (let i = 0; i < MAX_HANN_WINDOW_LEN; i += 1) {
  HANN_WINDOW_4096[i] =
    0.5 * (1 - Math.cos((2 * Math.PI * i) / (MAX_HANN_WINDOW_LEN - 1)));
}
const HANN_WINDOW_CACHE = new Map<number, Float32Array>([
  [MAX_HANN_WINDOW_LEN, HANN_WINDOW_4096],
]);

function getHannWindow(length: number): Float32Array {
  const cached = HANN_WINDOW_CACHE.get(length);
  if (cached) {
    return cached;
  }
  const win = new Float32Array(length);
  const denom = Math.max(1, length - 1);
  for (let i = 0; i < length; i += 1) {
    win[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / denom));
  }
  if (HANN_WINDOW_CACHE.size < 16) {
    HANN_WINDOW_CACHE.set(length, win);
  }
  return win;
}

const WAVEFORM_BIN_COUNT = 64;

const CAMELOT_MAP: Record<string, { key: MusicalKey; scale: MusicalScale }> = {
  '1A': { key: 'G#', scale: 'minor' },
  '2A': { key: 'D#', scale: 'minor' },
  '3A': { key: 'A#', scale: 'minor' },
  '4A': { key: 'F', scale: 'minor' },
  '5A': { key: 'C', scale: 'minor' },
  '6A': { key: 'G', scale: 'minor' },
  '7A': { key: 'D', scale: 'minor' },
  '8A': { key: 'A', scale: 'minor' },
  '9A': { key: 'E', scale: 'minor' },
  '10A': { key: 'B', scale: 'minor' },
  '11A': { key: 'F#', scale: 'minor' },
  '12A': { key: 'C#', scale: 'minor' },
  '1B': { key: 'B', scale: 'major' },
  '2B': { key: 'F#', scale: 'major' },
  '3B': { key: 'C#', scale: 'major' },
  '4B': { key: 'G#', scale: 'major' },
  '5B': { key: 'D#', scale: 'major' },
  '6B': { key: 'A#', scale: 'major' },
  '7B': { key: 'F', scale: 'major' },
  '8B': { key: 'C', scale: 'major' },
  '9B': { key: 'G', scale: 'major' },
  '10B': { key: 'D', scale: 'major' },
  '11B': { key: 'A', scale: 'major' },
  '12B': { key: 'E', scale: 'major' },
};

const FLAT_TO_SHARP: Record<string, MusicalKey> = {
  DB: 'C#',
  EB: 'D#',
  FB: 'E',
  GB: 'F#',
  AB: 'G#',
  BB: 'A#',
  CB: 'B',
};

function parseValidBpmHint(
  raw: number | string | null | undefined,
): number | null {
  if (raw === null || raw === undefined) {
    return null;
  }
  const num = typeof raw === 'number' ? raw : Number.parseFloat(raw);
  if (!Number.isFinite(num) || num < 20 || num > 300) {
    return null;
  }
  return Number(num.toFixed(1));
}

function parseMusicalKeyHint(
  raw: string | null | undefined,
): { key: MusicalKey; scale: MusicalScale } | null {
  if (!raw || typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }

  const camelot = CAMELOT_MAP[trimmed.toUpperCase()];
  if (camelot) {
    return camelot;
  }

  const match =
    /^([A-Ga-g])\s*([#b♯♭]?)\s*(?:[-_\s]*(m|min|minor|maj|major))?$/i.exec(
      trimmed,
    );
  if (!match?.[1]) {
    return null;
  }

  const letter = match[1].toUpperCase();
  const accidentalRaw = match[2] ?? '';
  const accidental =
    accidentalRaw === '♯'
      ? '#'
      : accidentalRaw === '♭' || accidentalRaw.toLowerCase() === 'b'
        ? 'b'
        : accidentalRaw;

  let normalizedNote: string;
  if (accidental === 'b') {
    const mapped = FLAT_TO_SHARP[`${letter}B`];
    if (!mapped) return null;
    normalizedNote = mapped;
  } else {
    normalizedNote = `${letter}${accidental}`;
  }

  const parsedKey = MusicalKeySchema.safeParse(normalizedNote);
  if (!parsedKey.success) {
    return null;
  }

  const modeRaw = (match[3] ?? '').toLowerCase();
  const scale: MusicalScale =
    modeRaw === 'm' || modeRaw === 'min' || modeRaw === 'minor'
      ? 'minor'
      : 'major';

  return { key: parsedKey.data, scale };
}

function computeWaveformPeaks(samples: Float32Array): number[] {
  const n = samples.length;
  if (n === 0) {
    return new Array<number>(WAVEFORM_BIN_COUNT).fill(0);
  }

  const rawBins = new Float64Array(WAVEFORM_BIN_COUNT);
  let maxBinVal = 0;

  for (let b = 0; b < WAVEFORM_BIN_COUNT; b += 1) {
    const start = Math.min(n - 1, Math.floor((b * n) / WAVEFORM_BIN_COUNT));
    const end = Math.min(
      n,
      Math.max(start + 1, Math.floor(((b + 1) * n) / WAVEFORM_BIN_COUNT)),
    );
    let binPeak = 0;
    let binSumSq = 0;
    const count = end - start;
    for (let i = start; i < end; i += 1) {
      const s = samples[i] ?? 0;
      const abs = s < 0 ? -s : s;
      if (abs > binPeak) {
        binPeak = abs;
      }
      binSumSq += s * s;
    }
    const binRms = Math.sqrt(binSumSq / Math.max(1, count));
    const envelope = 0.55 * binPeak + 0.45 * binRms;
    rawBins[b] = envelope;
    if (envelope > maxBinVal) {
      maxBinVal = envelope;
    }
  }

  if (maxBinVal <= 1e-9) {
    return new Array<number>(WAVEFORM_BIN_COUNT).fill(0);
  }

  const peaks: number[] = new Array<number>(WAVEFORM_BIN_COUNT);
  for (let b = 0; b < WAVEFORM_BIN_COUNT; b += 1) {
    const normalized = Math.max(0, Math.min(1, (rawBins[b] ?? 0) / maxBinVal));
    peaks[b] = Number(normalized.toFixed(3));
  }
  return peaks;
}

const PITCH_CLASSES: readonly MusicalKey[] = [
  'C',
  'C#',
  'D',
  'D#',
  'E',
  'F',
  'F#',
  'G',
  'G#',
  'A',
  'A#',
  'B',
];

// Krumhansl-Schmuckler key profiles (normalized)
const KRUMHANSL_MAJOR = [
  6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88,
];
const KRUMHANSL_MINOR = [
  6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17,
];

function clamp01(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Number(Math.max(0, Math.min(1, val)).toFixed(4));
}

function l2Normalize(vec: number[]): number[] {
  let sumSq = 0;
  for (const v of vec) {
    sumSq += v * v;
  }
  const norm = Math.sqrt(sumSq);
  if (norm <= 1e-12) {
    const uniform = 1 / Math.sqrt(vec.length || 1);
    return vec.map(() => Number(uniform.toFixed(6)));
  }
  return vec.map((v) => Number((v / norm).toFixed(6)));
}

function pearsonCorrelation(
  a: readonly number[],
  b: readonly number[],
): number {
  const n = Math.min(a.length, b.length);
  if (n === 0) return 0;
  let meanA = 0;
  let meanB = 0;
  for (let i = 0; i < n; i++) {
    meanA += a[i] ?? 0;
    meanB += b[i] ?? 0;
  }
  meanA /= n;
  meanB /= n;
  let num = 0;
  let denA = 0;
  let denB = 0;
  for (let i = 0; i < n; i++) {
    const da = (a[i] ?? 0) - meanA;
    const db = (b[i] ?? 0) - meanB;
    num += da * db;
    denA += da * da;
    denB += db * db;
  }
  const den = Math.sqrt(denA * denB);
  return den <= 1e-12 ? 0 : num / den;
}

function goertzelMagnitude(
  samples: Float32Array,
  start: number,
  length: number,
  targetFreqHz: number,
  sampleRateHz: number,
  hannWindow: Float32Array,
): number {
  const omega = (2 * Math.PI * targetFreqHz) / sampleRateHz;
  const coeff = 2 * Math.cos(omega);
  let s1 = 0;
  let s2 = 0;
  const end = Math.min(samples.length, start + length);
  for (let i = start; i < end; i++) {
    const w = hannWindow[i - start] ?? 0;
    const s0 = (samples[i] ?? 0) * w + coeff * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  const power = s1 * s1 + s2 * s2 - coeff * s1 * s2;
  return Math.sqrt(Math.max(0, power)) / Math.max(1, length);
}

/**
 * Pure deterministic DSP feature extractor operating on mono Float32 PCM samples.
 */
export function extractAudioFeaturesFromPcm(
  samples: Float32Array,
  sampleRateHz: number,
  hints?: AudioFeatureTagHints,
): ExtractedAudioFeatures {
  const hintBpm = parseValidBpmHint(hints?.bpm);
  const hintKey = parseMusicalKeyHint(hints?.initialKey);
  const n = samples.length;
  if (n === 0 || sampleRateHz <= 0) {
    return {
      analyzerBackend: 'sonora-dsp-v1',
      bpm: hintBpm ?? 120,
      musicalKey: hintKey?.key ?? 'C',
      musicalScale: hintKey?.scale ?? 'major',
      keyStrength: hintKey ? 0.75 : 0.5,
      loudnessLufs: -24,
      dynamicRangeDb: 6,
      danceability: 0.5,
      energy: 0.5,
      valence: 0.5,
      acousticness: 0.5,
      spectralCentroidHz: 1000,
      embedding: l2Normalize(new Array<number>(24).fill(1)),
      waveformPeaks: new Array<number>(WAVEFORM_BIN_COUNT).fill(0),
    };
  }

  const waveformPeaks = computeWaveformPeaks(samples);

  // 1. Loudness (gated RMS LUFS approximation), Peak, Dynamic Range, Zero-Crossing Rate
  let sumSq = 0;
  let peak = 0;
  let zeroCrossings = 0;
  let prevSample = samples[0] ?? 0;

  for (let i = 0; i < n; i++) {
    const s = samples[i] ?? 0;
    sumSq += s * s;
    const abs = Math.abs(s);
    if (abs > peak) {
      peak = abs;
    }
    if ((s >= 0 && prevSample < 0) || (s < 0 && prevSample >= 0)) {
      zeroCrossings++;
    }
    prevSample = s;
  }

  const rms = Math.sqrt(sumSq / n);
  const loudnessLufs = Number(
    Math.max(
      -70,
      Math.min(0, -0.691 + 20 * Math.log10(Math.max(1e-5, rms))),
    ).toFixed(2),
  );
  const peakDb = 20 * Math.log10(Math.max(1e-5, peak));
  const rmsDb = 20 * Math.log10(Math.max(1e-5, rms));
  const dynamicRangeDb = Number(
    Math.max(0, Math.min(40, peakDb - rmsDb)).toFixed(2),
  );
  const zcr = zeroCrossings / n;
  // Estimate spectral centroid from zero-crossing rate and harmonic probe
  const estimatedCentroidHz = Number(
    Math.max(80, Math.min(sampleRateHz / 2, (zcr * sampleRateHz) / 2)).toFixed(
      1,
    ),
  );

  // 2. Onset Envelope & Autocorrelation Tempo (BPM) + Danceability
  const hopSize = Math.max(64, Math.round(sampleRateHz / 100)); // ~100 Hz envelope rate
  const envRate = sampleRateHz / hopSize;
  const numFrames = Math.floor(n / hopSize);
  const frameRms = new Float32Array(numFrames);
  const onsetEnv = new Float32Array(numFrames);

  for (let f = 0; f < numFrames; f++) {
    let fSum = 0;
    const base = f * hopSize;
    for (let i = 0; i < hopSize; i++) {
      const v = samples[base + i] ?? 0;
      fSum += v * v;
    }
    frameRms[f] = Math.sqrt(fSum / hopSize);
    if (f > 0) {
      const diff = (frameRms[f] ?? 0) - (frameRms[f - 1] ?? 0);
      onsetEnv[f] = diff > 0 ? diff : 0;
    }
  }

  let bestBpm = 120;
  let bestCorr = 0;

  if (numFrames >= 25) {
    let envEnergy = 0;
    for (let f = 0; f < numFrames; f++) {
      const v = onsetEnv[f] ?? 0;
      envEnergy += v * v;
    }

    if (envEnergy > 1e-9) {
      for (let candidateBpm = 60; candidateBpm <= 190; candidateBpm += 2) {
        const lag = Math.round((60 * envRate) / candidateBpm);
        if (lag < 2 || lag >= numFrames - 2) continue;

        let corr = 0;
        for (let f = 0; f < numFrames - lag; f++) {
          corr += (onsetEnv[f] ?? 0) * (onsetEnv[f + lag] ?? 0);
        }
        const normCorr = corr / envEnergy;
        if (normCorr > bestCorr) {
          bestCorr = normCorr;
          bestBpm = candidateBpm;
        }
      }
    }
  }

  // 3. 12-Pitch-Class Chroma Profile (Goertzel across C3..B5, 3 octaves)
  const chroma = new Array<number>(12).fill(0);
  const windowLen = Math.min(
    n,
    Math.min(MAX_HANN_WINDOW_LEN, Math.max(512, Math.floor(n / 2))),
  );
  const hannWindow = getHannWindow(windowLen);
  const numSlices = Math.min(8, Math.max(1, Math.floor(n / windowLen)));

  for (let slice = 0; slice < numSlices; slice++) {
    const sliceOffset = Math.floor(
      ((n - windowLen) * slice) / Math.max(1, numSlices - 1),
    );
    for (let oct = 3; oct <= 5; oct++) {
      for (let pc = 0; pc < 12; pc++) {
        // MIDI note: C4 = 60, A4 = 69 (440 Hz)
        const midi = (oct + 1) * 12 + pc;
        const freq = 440 * Math.pow(2, (midi - 69) / 12);
        if (freq < sampleRateHz * 0.45) {
          chroma[pc] =
            (chroma[pc] ?? 0) +
            goertzelMagnitude(
              samples,
              sliceOffset,
              windowLen,
              freq,
              sampleRateHz,
              hannWindow,
            );
        }
      }
    }
  }

  const normChroma = l2Normalize(chroma);

  // Correlate rotated chroma against Krumhansl-Schmuckler Major and Minor profiles
  let bestKey: MusicalKey = 'C';
  let bestScale: MusicalScale = 'major';
  let bestKeyCorr = -2;

  for (let pc = 0; pc < 12; pc++) {
    const rotated: number[] = [];
    for (let i = 0; i < 12; i++) {
      rotated.push(normChroma[(pc + i) % 12] ?? 0);
    }
    const majCorr = pearsonCorrelation(rotated, KRUMHANSL_MAJOR);
    if (majCorr > bestKeyCorr) {
      bestKeyCorr = majCorr;
      bestKey = PITCH_CLASSES[pc] ?? 'C';
      bestScale = 'major';
    }
    const minCorr = pearsonCorrelation(rotated, KRUMHANSL_MINOR);
    if (minCorr > bestKeyCorr) {
      bestKeyCorr = minCorr;
      bestKey = PITCH_CLASSES[pc] ?? 'C';
      bestScale = 'minor';
    }
  }

  const rawKeyStrength = clamp01((bestKeyCorr + 1) / 2);
  const resolvedBpm = hintBpm ?? bestBpm;
  const resolvedKey = hintKey?.key ?? bestKey;
  const resolvedScale = hintKey?.scale ?? bestScale;
  const keyStrength = hintKey ? Math.max(rawKeyStrength, 0.75) : rawKeyStrength;

  // 4. 6 Octave Sub-Band Energies (65 Hz, 130 Hz, 260 Hz, 520 Hz, 1040 Hz, 2080 Hz)
  const bandFreqs = [65, 130, 260, 520, 1040, 2080];
  const bandEnergies = bandFreqs.map((freq) =>
    freq < sampleRateHz * 0.45
      ? goertzelMagnitude(samples, 0, windowLen, freq, sampleRateHz, hannWindow)
      : 0,
  );
  const normBands = l2Normalize(bandEnergies);

  // 5. Mood & Danceability Descriptors in [0, 1]
  const pulseClarity = clamp01(bestCorr * 1.6);
  const tempoSweetSpot = clamp01(1 - Math.abs(resolvedBpm - 122) / 95);
  const danceability = clamp01(0.65 * pulseClarity + 0.35 * tempoSweetSpot);

  const loudnessNorm = clamp01((loudnessLufs + 45) / 42);
  const highBandRatio = clamp01(
    ((normBands[3] ?? 0) + (normBands[4] ?? 0) + (normBands[5] ?? 0)) / 1.75,
  );
  const energy = clamp01(0.7 * loudnessNorm + 0.3 * highBandRatio);

  const scaleValence = resolvedScale === 'major' ? 0.72 : 0.32;
  const tempoValence = clamp01((resolvedBpm - 60) / 130);
  const valence = clamp01(
    0.55 * scaleValence + 0.3 * tempoValence + 0.15 * highBandRatio,
  );

  const crestNorm = clamp01(dynamicRangeDb / 18);
  const lowZcrSmoothness = clamp01(1 - zcr * 2.5);
  const acousticness = clamp01(0.5 * crestNorm + 0.5 * lowZcrSmoothness);

  // 6. 24-Dimensional Unit-Normalized Embedding Vector
  // [0..11]: 12 pitch-class chroma profile
  // [12..17]: 6 spectral sub-band ratios
  // [18..23]: normalized tempo, loudness, danceability, energy, valence, acousticness
  const rawEmbedding: number[] = [
    ...normChroma,
    ...normBands,
    clamp01((resolvedBpm - 50) / 150),
    loudnessNorm,
    danceability,
    energy,
    valence,
    acousticness,
  ];
  const embedding = l2Normalize(rawEmbedding);

  return {
    analyzerBackend: 'sonora-dsp-v1',
    bpm: resolvedBpm,
    musicalKey: resolvedKey,
    musicalScale: resolvedScale,
    keyStrength,
    loudnessLufs,
    dynamicRangeDb,
    danceability,
    energy,
    valence,
    acousticness,
    spectralCentroidHz: estimatedCentroidHz,
    embedding,
    waveformPeaks,
  };
}

const SPECTRUM_FFT_SIZE = 4096;
const LOSSLESS_SPECTRAL_EXTENSIONS = new Set([
  '.flac',
  '.wav',
  '.aiff',
  '.aif',
  '.alac',
  '.wv',
]);

function fftPowerSpectrumInPlace(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1;
    while ((j & bit) !== 0) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;
    if (i < j) {
      const tmpRe = re[i] ?? 0;
      const tmpIm = im[i] ?? 0;
      re[i] = re[j] ?? 0;
      im[i] = im[j] ?? 0;
      re[j] = tmpRe;
      im[j] = tmpIm;
    }
  }

  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const angle = (-2 * Math.PI) / len;
    const wStepRe = Math.cos(angle);
    const wStepIm = Math.sin(angle);
    for (let start = 0; start < n; start += len) {
      let wRe = 1;
      let wIm = 0;
      for (let k = 0; k < half; k += 1) {
        const evenIdx = start + k;
        const oddIdx = evenIdx + half;
        const oddRe = re[oddIdx] ?? 0;
        const oddIm = im[oddIdx] ?? 0;
        const tRe = oddRe * wRe - oddIm * wIm;
        const tIm = oddRe * wIm + oddIm * wRe;
        const evenRe = re[evenIdx] ?? 0;
        const evenIm = im[evenIdx] ?? 0;
        re[oddIdx] = evenRe - tRe;
        im[oddIdx] = evenIm - tIm;
        re[evenIdx] = evenRe + tRe;
        im[evenIdx] = evenIm + tIm;
        const nextWRe = wRe * wStepRe - wIm * wStepIm;
        wIm = wRe * wStepIm + wIm * wStepRe;
        wRe = nextWRe;
      }
    }
  }
}

/**
 * Analyzes high-frequency spectral energy on native >=40 kHz PCM audio to detect
 * sharp lossy-transcode brickwall cutoffs (e.g. 16 kHz MP3-128 or ~19 kHz MP3-320)
 * inside lossless containers.
 */
export function analyzeSpectralCutoffFromPcm(
  samples: Float32Array,
  sampleRateHz: number,
): { spectralCutoffHz: number | null; isUpsampledSuspect: boolean } {
  if (sampleRateHz < 40000 || samples.length < SPECTRUM_FFT_SIZE) {
    return { spectralCutoffHz: null, isUpsampledSuspect: false };
  }

  const n = SPECTRUM_FFT_SIZE;
  const halfBins = n >> 1;
  const hop = n >> 1;
  const hann = getHannWindow(n);
  let windowSum = 0;
  for (let i = 0; i < n; i += 1) {
    windowSum += hann[i] ?? 0;
  }
  const normFactor = 4 / (windowSum * windowSum);

  const maxFrames = 48;
  const totalPossible = Math.max(1, Math.floor((samples.length - n) / hop) + 1);
  const frameStep = Math.max(1, Math.floor(totalPossible / maxFrames));
  const avgPower = new Float64Array(halfBins);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  let frameCount = 0;

  for (
    let frameIdx = 0;
    frameIdx < totalPossible && frameCount < maxFrames;
    frameIdx += frameStep
  ) {
    const start = frameIdx * hop;
    for (let i = 0; i < n; i += 1) {
      re[i] = (samples[start + i] ?? 0) * (hann[i] ?? 0);
      im[i] = 0;
    }
    fftPowerSpectrumInPlace(re, im);
    for (let b = 0; b < halfBins; b += 1) {
      const r = re[b] ?? 0;
      const imVal = im[b] ?? 0;
      avgPower[b] = (avgPower[b] ?? 0) + (r * r + imVal * imVal) * normFactor;
    }
    frameCount += 1;
  }

  if (frameCount === 0) {
    return { spectralCutoffHz: null, isUpsampledSuspect: false };
  }
  for (let b = 0; b < halfBins; b += 1) {
    avgPower[b] = (avgPower[b] ?? 0) / frameCount;
  }

  const binHz = sampleRateHz / n;
  const bandMeanDb = (fromHz: number, toHz: number): number => {
    const startBin = Math.max(1, Math.floor(fromHz / binHz));
    const endBin = Math.min(halfBins - 1, Math.ceil(toHz / binHz));
    if (endBin < startBin) {
      return -120;
    }
    let sum = 0;
    for (let b = startBin; b <= endBin; b += 1) {
      sum += avgPower[b] ?? 0;
    }
    const mean = sum / (endBin - startBin + 1);
    return 10 * Math.log10(mean + 1e-16);
  };

  const bodyDb = bandMeanDb(1000, 8000);
  const upperMidDb = bandMeanDb(9000, 13500);
  // Protect quiet / low-bandwidth acoustic or bass recordings against false positives
  if (upperMidDb < -76 || bodyDb - upperMidDb > 38) {
    return { spectralCutoffHz: null, isUpsampledSuspect: false };
  }

  const upperScanLimit = Math.min(19800, sampleRateHz * 0.46);
  const nyquistBound = Math.min(21500, sampleRateHz * 0.485);

  let detectedCutoffHz: number | null = null;

  for (let fc = 14500; fc <= upperScanLimit; fc += 250) {
    const belowDb = bandMeanDb(Math.max(10000, fc - 2000), fc - 300);
    const aboveDb = bandMeanDb(fc + 500, nyquistBound);
    const farAboveDb = bandMeanDb(
      Math.max(fc + 1000, nyquistBound - 2500),
      nyquistBound,
    );
    const dropDb = belowDb - aboveDb;
    const isLowBitrateBand = fc < 18000;
    const maxAboveDb = isLowBitrateBand
      ? Math.min(-68, upperMidDb - 22)
      : Math.min(-78, upperMidDb - 26);
    const minDropDb = isLowBitrateBand ? 20 : 24;

    if (
      belowDb >= -76 &&
      upperMidDb - belowDb <= 18 &&
      aboveDb <= maxAboveDb &&
      farAboveDb <= -76 &&
      dropDb >= minDropDb &&
      upperMidDb - aboveDb >= 22
    ) {
      detectedCutoffHz = fc;
      break;
    }
  }

  if (detectedCutoffHz !== null) {
    return {
      spectralCutoffHz: Math.round(detectedCutoffHz),
      isUpsampledSuspect: true,
    };
  }

  return {
    spectralCutoffHz: Math.round(sampleRateHz / 2),
    isUpsampledSuspect: false,
  };
}

const ANALYSIS_SUBPROCESS_TIMEOUT_MS = 45_000;
const MAX_ANALYSIS_TEXT_BYTES = 2 * 1024 * 1024;
const MAX_ANALYSIS_STDERR_BYTES = 64 * 1024;

function killChildWithEscalation(child: ChildProcess): void {
  if (!child.killed) {
    child.kill('SIGTERM');
    const forceTimer = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL');
      }
    }, 1000);
    forceTimer.unref();
  }
}

interface BoundedSubprocessOptions {
  command: string;
  args: string[];
  label: string;
  stdinPayload?: string;
  maxStdoutBytes: number;
  maxStderrBytes?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  onChildSpawn?: (child: ChildProcess) => void;
}

function runBoundedSubprocess(
  options: BoundedSubprocessOptions,
): Promise<Buffer> {
  const maxStderrBytes = options.maxStderrBytes ?? MAX_ANALYSIS_STDERR_BYTES;
  const timeoutMs = options.timeoutMs ?? ANALYSIS_SUBPROCESS_TIMEOUT_MS;

  if (options.signal?.aborted) {
    return Promise.reject(
      new ValidationError(`${options.label} aborted before start`),
    );
  }

  return new Promise<Buffer>((resolve, reject) => {
    const hasStdin = options.stdinPayload !== undefined;
    const child = spawn(options.command, options.args, {
      shell: false,
      stdio: [hasStdin ? 'pipe' : 'ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    options.onChildSpawn?.(child);

    const stdoutChunks: Buffer[] = [];
    let stdoutBytes = 0;
    const stderrChunks: Buffer[] = [];
    let stderrBytes = 0;
    let settled = false;

    const cleanup = () => {
      clearTimeout(timer);
      if (options.signal) {
        options.signal.removeEventListener('abort', onAbort);
      }
    };

    const fail = (err: Error) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      killChildWithEscalation(child);
      reject(err);
    };

    const onAbort = () => {
      fail(new ValidationError(`${options.label} aborted`));
    };

    if (options.signal) {
      options.signal.addEventListener('abort', onAbort, { once: true });
    }

    const timer = setTimeout(() => {
      fail(
        new ValidationError(`${options.label} timed out after ${timeoutMs}ms`),
      );
    }, timeoutMs);
    timer.unref();

    child.stdout?.on('data', (chunk: Buffer) => {
      if (settled) {
        return;
      }
      stdoutBytes += chunk.byteLength;
      if (stdoutBytes > options.maxStdoutBytes) {
        fail(
          new ValidationError(
            `${options.label} exceeded maximum stdout size (${options.maxStdoutBytes} bytes)`,
          ),
        );
        return;
      }
      stdoutChunks.push(chunk);
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      if (settled || stderrBytes >= maxStderrBytes) {
        return;
      }
      const remaining = maxStderrBytes - stderrBytes;
      const sliced =
        chunk.byteLength > remaining ? chunk.subarray(0, remaining) : chunk;
      stderrChunks.push(sliced);
      stderrBytes += sliced.byteLength;
    });

    child.on('error', (err) => {
      fail(
        new ValidationError(`Failed to spawn ${options.label}: ${err.message}`),
      );
    });

    child.on('close', (code) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      if (code !== 0) {
        const stderrText = Buffer.concat(stderrChunks).toString('utf8').trim();
        reject(
          new ValidationError(
            `${options.label} exited with code ${String(code)}: ${stderrText}`,
          ),
        );
        return;
      }
      resolve(Buffer.concat(stdoutChunks));
    });

    if (hasStdin && child.stdin) {
      child.stdin.on('error', () => {
        // Ignore EPIPE when child terminates before consuming stdin
      });
      child.stdin.end(options.stdinPayload);
    }
  });
}

/**
 * Decodes an audio file on disk to 16 kHz mono 16-bit PCM using ffmpeg (shell: false)
 * and extracts audio features.
 */
const MIX_SAMPLE_RATE = 16000;
const MIX_HEAD_SECONDS = 30;

async function decodeMonoPcm(
  filePath: string,
  options: {
    seconds: number;
    fromEnd: boolean;
    sampleRate: number;
    signal?: AbortSignal | undefined;
    onChildSpawn?: ((child: ChildProcess) => void) | undefined;
  },
): Promise<Float32Array> {
  const pcm = await runBoundedSubprocess({
    command: 'ffmpeg',
    args: [
      '-v',
      'error',
      ...(options.fromEnd
        ? ['-sseof', `-${String(options.seconds)}`]
        : ['-t', String(options.seconds)]),
      '-i',
      filePath,
      '-vn',
      '-ac',
      '1',
      '-ar',
      String(options.sampleRate),
      '-f',
      's16le',
      'pipe:1',
    ],
    label: options.fromEnd
      ? 'ffmpeg mix tail decode'
      : 'ffmpeg mix head decode',
    maxStdoutBytes: options.seconds * options.sampleRate * 2 + 65536,
    ...(options.signal ? { signal: options.signal } : {}),
    ...(options.onChildSpawn ? { onChildSpawn: options.onChildSpawn } : {}),
  });
  const count = Math.floor(pcm.length / 2);
  const samples = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    samples[i] = pcm.readInt16LE(i * 2) / 32768;
  }
  return samples;
}

/**
 * Measures Automix transition points. Best-effort: a file ffmpeg cannot seek
 * from the end still gets neutral points, so it is not re-measured forever.
 */
async function measureMixPoints(
  filePath: string,
  bpm: number | null,
  options: {
    signal?: AbortSignal | undefined;
    onChildSpawn?: ((child: ChildProcess) => void) | undefined;
  },
  head?: { samples: Float32Array; sampleRate: number },
): Promise<TrackMixPoints> {
  try {
    const sampleRate = head?.sampleRate ?? MIX_SAMPLE_RATE;
    const headSamples =
      head?.samples ??
      (await decodeMonoPcm(filePath, {
        seconds: MIX_HEAD_SECONDS,
        fromEnd: false,
        sampleRate,
        signal: options.signal,
        onChildSpawn: options.onChildSpawn,
      }));
    const tailSamples = await decodeMonoPcm(filePath, {
      seconds: MIX_TAIL_SECONDS,
      fromEnd: true,
      sampleRate,
      signal: options.signal,
      onChildSpawn: options.onChildSpawn,
    });
    return computeMixPoints(headSamples, tailSamples, sampleRate, bpm);
  } catch (err) {
    if (options.signal?.aborted) throw err;
    return NEUTRAL_MIX_POINTS;
  }
}

export async function decodeAndExtractAudioFeatures(
  filePath: string,
  options: {
    essentiaBinaryPath?: string;
    maxDurationSeconds?: number;
    hints?: AudioFeatureTagHints;
    signal?: AbortSignal;
    onChildSpawn?: (child: ChildProcess) => void;
  } = {},
): Promise<ExtractedAudioFeatures> {
  if (filePath.includes('\0')) {
    throw new ValidationError('Audio file path must not contain null bytes');
  }

  // Optional native AGPL-3.0 Essentia binary integration when configured and executable
  if (
    options.essentiaBinaryPath &&
    options.essentiaBinaryPath.trim().length > 0
  ) {
    const binPath = options.essentiaBinaryPath.trim();
    if (fs.existsSync(binPath)) {
      const tmpJsonPath = path.join(
        os.tmpdir(),
        `sonora-essentia-${String(process.pid)}-${crypto.randomUUID()}.json`,
      );
      try {
        await runBoundedSubprocess({
          command: binPath,
          args: [filePath, tmpJsonPath],
          label: 'Essentia extractor',
          maxStdoutBytes: MAX_ANALYSIS_TEXT_BYTES,
          ...(options.signal ? { signal: options.signal } : {}),
          ...(options.onChildSpawn
            ? { onChildSpawn: options.onChildSpawn }
            : {}),
        });
        if (!fs.existsSync(tmpJsonPath)) {
          throw new ValidationError(
            'Essentia extractor completed without writing output JSON',
          );
        }

        const rawJson = JSON.parse(fs.readFileSync(tmpJsonPath, 'utf8')) as {
          rhythm?: { bpm?: number; danceability?: number };
          tonal?: {
            key_key?: string;
            key_scale?: string;
            key_strength?: number;
            hpcp?: { mean?: number[] };
          };
          lowlevel?: {
            loudness_ebu128?: { integrated?: number; loudness_range?: number };
            spectral_centroid?: { mean?: number };
            spectral_energy?: { mean?: number };
          };
        };

        const hintBpm = parseValidBpmHint(options.hints?.bpm);
        const hintKey = parseMusicalKeyHint(options.hints?.initialKey);
        const bpm = hintBpm ?? Number(rawJson.rhythm?.bpm ?? 120);
        const parsedKey = MusicalKeySchema.safeParse(rawJson.tonal?.key_key);
        const musicalKey: MusicalKey =
          hintKey?.key ?? (parsedKey.success ? parsedKey.data : 'C');
        const musicalScale: MusicalScale =
          hintKey?.scale ??
          (rawJson.tonal?.key_scale === 'minor' ? 'minor' : 'major');
        const keyStrength = clamp01(rawJson.tonal?.key_strength ?? 0.7);
        const loudnessLufs = Number(
          (rawJson.lowlevel?.loudness_ebu128?.integrated ?? -18).toFixed(2),
        );
        const dynamicRangeDb = Number(
          (rawJson.lowlevel?.loudness_ebu128?.loudness_range ?? 8).toFixed(2),
        );
        const danceability = clamp01((rawJson.rhythm?.danceability ?? 1) / 3);
        const energy = clamp01((loudnessLufs + 45) / 42);
        const valence = clamp01(musicalScale === 'major' ? 0.7 : 0.35);
        const acousticness = clamp01(dynamicRangeDb / 20);
        const spectralCentroidHz = Number(
          (rawJson.lowlevel?.spectral_centroid?.mean ?? 1200).toFixed(1),
        );
        const hpcp = (rawJson.tonal?.hpcp?.mean ?? []).slice(0, 12);
        while (hpcp.length < 12) hpcp.push(0.1);
        const embedding = l2Normalize([
          ...l2Normalize(hpcp),
          energy,
          danceability,
          valence,
          acousticness,
          keyStrength,
          clamp01(spectralCentroidHz / 8000),
          clamp01((bpm - 50) / 150),
          clamp01((loudnessLufs + 45) / 42),
          musicalScale === 'major' ? 1 : 0,
          0.5,
          0.5,
          0.5,
        ]);

        const mix = await measureMixPoints(filePath, bpm, options);
        return {
          analyzerBackend: 'essentia-cli',
          mix,
          bpm: Number(bpm.toFixed(1)),
          musicalKey,
          musicalScale,
          keyStrength,
          loudnessLufs,
          dynamicRangeDb,
          danceability,
          energy,
          valence,
          acousticness,
          spectralCentroidHz,
          embedding,
          waveformPeaks: new Array<number>(WAVEFORM_BIN_COUNT).fill(
            Number(clamp01(energy).toFixed(3)),
          ),
        };
      } finally {
        if (fs.existsSync(tmpJsonPath)) {
          fs.rmSync(tmpJsonPath, { force: true });
        }
      }
    }
  }

  const targetSampleRate = 16000;
  const maxDurationSec = options.maxDurationSeconds ?? 45;
  const maxPcmBytes = Math.max(
    4 * 1024 * 1024,
    maxDurationSec * targetSampleRate * 2 + 65536,
  );

  const pcmBuffer = await runBoundedSubprocess({
    command: 'ffmpeg',
    args: [
      '-v',
      'error',
      '-t',
      String(maxDurationSec),
      '-i',
      filePath,
      '-vn',
      '-ac',
      '1',
      '-ar',
      String(targetSampleRate),
      '-f',
      's16le',
      'pipe:1',
    ],
    label: 'ffmpeg audio decode',
    maxStdoutBytes: maxPcmBytes,
    ...(options.signal ? { signal: options.signal } : {}),
    ...(options.onChildSpawn ? { onChildSpawn: options.onChildSpawn } : {}),
  });

  const sampleCount = Math.floor(pcmBuffer.length / 2);
  if (sampleCount === 0) {
    throw new ValidationError('Decoded audio file produced 0 PCM samples');
  }

  const floatSamples = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    floatSamples[i] = pcmBuffer.readInt16LE(i * 2) / 32768;
  }

  const features = extractAudioFeaturesFromPcm(
    floatSamples,
    targetSampleRate,
    options.hints,
  );
  features.mix = await measureMixPoints(filePath, features.bpm, options, {
    samples: floatSamples,
    sampleRate: targetSampleRate,
  });

  const ext = path.extname(filePath).toLowerCase();
  if (LOSSLESS_SPECTRAL_EXTENSIONS.has(ext) && !options.signal?.aborted) {
    try {
      const spectralSampleRate = 44100;
      const spectralSeconds = Math.min(8, maxDurationSec);
      const spectralPcm = await runBoundedSubprocess({
        command: 'ffmpeg',
        args: [
          '-v',
          'error',
          '-t',
          String(spectralSeconds),
          '-i',
          filePath,
          '-vn',
          '-ac',
          '1',
          '-ar',
          String(spectralSampleRate),
          '-f',
          's16le',
          'pipe:1',
        ],
        label: 'ffmpeg spectral cutoff decode',
        maxStdoutBytes: spectralSeconds * spectralSampleRate * 2 + 65536,
        ...(options.signal ? { signal: options.signal } : {}),
        ...(options.onChildSpawn ? { onChildSpawn: options.onChildSpawn } : {}),
      });
      const specCount = Math.floor(spectralPcm.length / 2);
      if (specCount >= SPECTRUM_FFT_SIZE) {
        const specSamples = new Float32Array(specCount);
        for (let i = 0; i < specCount; i += 1) {
          specSamples[i] = spectralPcm.readInt16LE(i * 2) / 32768;
        }
        const cutoffResult = analyzeSpectralCutoffFromPcm(
          specSamples,
          spectralSampleRate,
        );
        features.spectralCutoffHz = cutoffResult.spectralCutoffHz;
        features.isUpsampledSuspect = cutoffResult.isUpsampledSuspect;
      }
    } catch {
      // Non-fatal: spectral cutoff analysis is best-effort on lossless files
    }
  }

  return features;
}

/**
 * Executes audio feature extraction inside an isolated OS worker subprocess
 * (`analyzer-worker`) so CPU-intensive DSP or native Essentia execution never
 * blocks the main Fastify event loop.
 */
export async function analyzeAudioFileInWorkerProcess(
  filePath: string,
  options: {
    essentiaBinaryPath?: string;
    hints?: AudioFeatureTagHints;
    useSubprocess?: boolean;
    signal?: AbortSignal;
    onChildSpawn?: (child: ChildProcess) => void;
  } = {},
): Promise<ExtractedAudioFeatures> {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const jsWorkerPath = path.join(currentDir, 'analyzer-worker.js');

  if (options.useSubprocess !== false && fs.existsSync(jsWorkerPath)) {
    const stdoutBuf = await runBoundedSubprocess({
      command: process.execPath,
      args: [jsWorkerPath],
      label: 'Analyzer worker process',
      stdinPayload: JSON.stringify({
        filePath,
        essentiaBinaryPath: options.essentiaBinaryPath ?? '',
        ...(options.hints ? { hints: options.hints } : {}),
      }),
      maxStdoutBytes: MAX_ANALYSIS_TEXT_BYTES,
      ...(options.signal ? { signal: options.signal } : {}),
      ...(options.onChildSpawn ? { onChildSpawn: options.onChildSpawn } : {}),
    });

    try {
      const parsed = JSON.parse(stdoutBuf.toString('utf8')) as
        | { ok: true; features: ExtractedAudioFeatures }
        | { ok: false; error: string };
      if (!parsed.ok) {
        throw new ValidationError(parsed.error);
      }
      return parsed.features;
    } catch (err) {
      if (err instanceof ValidationError) {
        throw err;
      }
      throw new ValidationError(
        `Invalid JSON from analyzer worker: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  // Fallback when running unbuilt TypeScript directly under Vitest where ffmpeg is already an external process
  return decodeAndExtractAudioFeatures(filePath, {
    ...(options.essentiaBinaryPath !== undefined
      ? { essentiaBinaryPath: options.essentiaBinaryPath }
      : {}),
    ...(options.hints !== undefined ? { hints: options.hints } : {}),
    ...(options.signal ? { signal: options.signal } : {}),
    ...(options.onChildSpawn ? { onChildSpawn: options.onChildSpawn } : {}),
  });
}

function sleepMs(ms: number): Promise<void> {
  if (ms <= 0) {
    return new Promise((resolve) => setImmediate(resolve));
  }
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface BackgroundAnalysisManagerOptions {
  enabled?: boolean;
  throttleMs?: number;
  essentiaBinaryPath?: string;
  concurrency?: number;
}

export class BackgroundAnalysisManager {
  private enabled: boolean;
  private paused = false;
  private closed = false;
  private runningPromise: Promise<number> | null = null;
  private abortController: AbortController | null = null;
  private throttleMs: number;
  private progress: { done: number; total: number; startedAt: number } | null =
    null;
  private readonly concurrency: number;
  private readonly essentiaBinaryPath: string;
  private readonly activeChildren = new Set<ChildProcess>();

  constructor(
    private readonly repos: SonoraRepositories,
    options: BackgroundAnalysisManagerOptions = {},
  ) {
    this.enabled = options.enabled ?? true;
    this.throttleMs = options.throttleMs ?? 50;
    this.concurrency = Math.max(
      1,
      Math.min(4, Math.round(options.concurrency ?? 2)),
    );
    this.essentiaBinaryPath = options.essentiaBinaryPath ?? '';
  }

  public isEnabled(): boolean {
    try {
      const setting = this.repos.settings.getSetting('analysis.enabled');
      if (typeof setting.value === 'boolean') {
        return setting.value;
      }
    } catch {
      // Setting not set in DB; fall back to constructor default
    }
    return this.enabled;
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.pause();
    }
  }

  public setThrottleMs(throttleMs: number): void {
    this.throttleMs = Math.max(0, Math.min(60000, Math.round(throttleMs)));
  }

  public pause(): void {
    this.paused = true;
    this.abortController?.abort();
    for (const child of this.activeChildren) {
      killChildWithEscalation(child);
    }
  }

  public async shutdown(timeoutMs = 5000): Promise<void> {
    this.closed = true;
    this.pause();
    if (!this.runningPromise) {
      return;
    }
    await Promise.race([
      this.runningPromise.then(
        () => undefined,
        () => undefined,
      ),
      new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, timeoutMs);
        timer.unref();
      }),
    ]);
  }

  public getStatus(): AdminAnalysisStatus {
    const counts = this.repos.audioFeatures.getCounts();
    const hasEssentia =
      this.essentiaBinaryPath.length > 0 &&
      fs.existsSync(this.essentiaBinaryPath);
    return {
      enabled: this.isEnabled(),
      running: this.runningPromise !== null,
      paused: this.paused,
      throttleMs: this.throttleMs,
      analyzerBackend: hasEssentia ? 'essentia-cli' : 'sonora-dsp-v1',
      ...counts,
      progress: this.progress
        ? {
            kind: 'analysis',
            done: this.progress.done,
            total: this.progress.total,
            elapsedMs: Date.now() - this.progress.startedAt,
          }
        : null,
    };
  }

  /**
   * Analyzes a single track immediately and persists its features & 24-D embedding.
   */
  public async analyzeTrackById(
    trackId: string,
    options: { signal?: AbortSignal } = {},
  ): Promise<TrackAudioFeatures> {
    const track = this.repos.catalog.getTrackById(trackId);

    try {
      const library = this.repos.libraries.getLibraryById(track.libraryId);
      const [realRoot, realTarget] = await Promise.all([
        fs.promises.realpath(library.rootPath),
        fs.promises.realpath(path.resolve(library.rootPath, track.filePath)),
      ]);
      const rel = path.relative(realRoot, realTarget);
      if (rel.startsWith('..') || path.isAbsolute(rel)) {
        throw new ForbiddenError('Track path escapes library root');
      }
      const fullFilePath = realTarget;

      const rawBpm = track.rawTags.bpm;
      const rawKey = track.rawTags.initialKey;
      const hints: AudioFeatureTagHints | undefined =
        rawBpm !== undefined || rawKey !== undefined
          ? {
              ...(typeof rawBpm === 'number' || typeof rawBpm === 'string'
                ? { bpm: rawBpm }
                : {}),
              ...(typeof rawKey === 'string' ? { initialKey: rawKey } : {}),
            }
          : undefined;

      const extracted = await analyzeAudioFileInWorkerProcess(fullFilePath, {
        essentiaBinaryPath: this.essentiaBinaryPath,
        ...(hints ? { hints } : {}),
        ...(options.signal ? { signal: options.signal } : {}),
        onChildSpawn: (child) => {
          this.activeChildren.add(child);
          const cleanupChild = (): void => {
            this.activeChildren.delete(child);
          };
          child.once('close', cleanupChild);
          child.once('error', cleanupChild);
        },
      });

      if (extracted.waveformPeaks && extracted.waveformPeaks.length > 0) {
        this.repos.catalog.updateTrackWaveformPeaks(
          track.id,
          extracted.waveformPeaks,
        );
      }

      return this.repos.audioFeatures.upsertFeatures({
        trackId: track.id,
        fileHashSha256: track.fileHashSha256,
        status: 'completed',
        analyzerBackend: extracted.analyzerBackend,
        bpm: extracted.bpm,
        musicalKey: extracted.musicalKey,
        musicalScale: extracted.musicalScale,
        keyStrength: extracted.keyStrength,
        loudnessLufs: extracted.loudnessLufs,
        dynamicRangeDb: extracted.dynamicRangeDb,
        danceability: extracted.danceability,
        energy: extracted.energy,
        valence: extracted.valence,
        acousticness: extracted.acousticness,
        spectralCentroidHz: extracted.spectralCentroidHz,
        spectralCutoffHz: extracted.spectralCutoffHz ?? null,
        isUpsampledSuspect: extracted.isUpsampledSuspect ?? false,
        embedding: extracted.embedding,
        mix: extracted.mix ?? NEUTRAL_MIX_POINTS,
        mixVersion: MIX_POINTS_VERSION,
        errorMessage: null,
      });
    } catch (err) {
      if (options.signal?.aborted || err instanceof ForbiddenError) {
        throw err;
      }
      const msg = err instanceof Error ? err.message : String(err);
      return this.repos.audioFeatures.markFailed(
        track.id,
        track.fileHashSha256,
        msg,
      );
    }
  }

  /**
   * Starts or resumes the throttled background analysis loop over all unanalyzed
   * or modified tracks (`file_hash_sha256` mismatch). Returns the number of tracks analyzed.
   */
  public start(options: { forceWhenDisabled?: boolean } = {}): Promise<number> {
    if (this.closed) {
      return Promise.resolve(0);
    }
    if (!options.forceWhenDisabled && !this.isEnabled()) {
      return Promise.resolve(0);
    }
    this.paused = false;
    if (this.runningPromise) {
      return this.runningPromise;
    }

    const controller = new AbortController();
    this.abortController = controller;

    this.runningPromise = this.runLoop(controller.signal).finally(() => {
      if (this.abortController === controller) {
        this.abortController = null;
      }
      this.runningPromise = null;
      this.progress = null;
    });

    return this.runningPromise;
  }

  private async runLoop(signal: AbortSignal): Promise<number> {
    let processedCount = 0;
    const progress = { done: 0, total: 0, startedAt: Date.now() };
    this.progress = progress;

    while (!this.paused && !signal.aborted) {
      const pendingBatch = this.repos.audioFeatures.listTracksNeedingAnalysis(
        25,
        MIX_POINTS_VERSION,
      );
      if (pendingBatch.length === 0) {
        break;
      }
      // Während der Analyse kann neue Musik dazukommen.
      progress.total =
        progress.done +
        this.repos.audioFeatures.countTracksNeedingAnalysis(MIX_POINTS_VERSION);

      let cursor = 0;
      const workerCount = Math.min(this.concurrency, pendingBatch.length);
      const worker = async (): Promise<void> => {
        while (!this.paused && !signal.aborted) {
          const idx = cursor;
          cursor += 1;
          const track = pendingBatch[idx];
          if (!track) {
            return;
          }

          try {
            await this.analyzeTrackById(track.id, { signal });
            processedCount += 1;
          } catch (err) {
            if (this.paused || signal.aborted) {
              return;
            }
            // Sonst stünde der Titel sofort wieder in der Warteschlange.
            this.repos.audioFeatures.markFailed(
              track.id,
              track.fileHashSha256,
              err instanceof Error ? err.message : String(err),
            );
          }
          progress.done += 1;

          if (!this.paused && !signal.aborted && this.throttleMs > 0) {
            await sleepMs(this.throttleMs);
          }
        }
      };

      await Promise.all(Array.from({ length: workerCount }, () => worker()));
    }

    return processedCount;
  }
}
