import type { TrackMixPoints } from '@sonora/core';

/** Seconds of audio decoded from the end of a file for outro detection. */
export const MIX_TAIL_SECONDS = 40;
/** Bump when the mix point algorithm changes so tracks get re-measured. */
export const MIX_POINTS_VERSION = 1;

const LEVEL_FRAME_SEC = 0.05;
const ONSET_FRAME_SEC = 0.01;
const MAX_INTRO_SEC = 20;
/** Outro begins where the music falls this far below its loud body. */
const OUTRO_DROP_DB = 6;
/** Silence lies this far below the loud body. */
const SILENCE_DROP_DB = 40;

export const NEUTRAL_MIX_POINTS: TrackMixPoints = {
  introSec: 0,
  outroLeadSec: 0,
  endLeadSec: 0,
  firstBeatSec: null,
  tailBeatLeadSec: null,
};

function frameLevelsDb(
  samples: Float32Array,
  sampleRate: number,
  frameSec: number,
): Float64Array {
  const hop = Math.max(1, Math.round(sampleRate * frameSec));
  const count = Math.floor(samples.length / hop);
  const levels = new Float64Array(count);
  for (let f = 0; f < count; f += 1) {
    let sum = 0;
    const base = f * hop;
    for (let i = 0; i < hop; i += 1) {
      const v = samples[base + i] ?? 0;
      sum += v * v;
    }
    levels[f] = 10 * Math.log10(Math.max(1e-10, sum / hop));
  }
  return levels;
}

/** Moving average over linear power, returned in dB. */
function smoothLevelsDb(
  levelsDb: Float64Array,
  windowFrames: number,
): Float64Array {
  const n = levelsDb.length;
  const power = levelsDb.map((db) => 10 ** (db / 10));
  const out = new Float64Array(n);
  const half = Math.floor(windowFrames / 2);
  for (let i = 0; i < n; i += 1) {
    let sum = 0;
    let count = 0;
    for (
      let j = Math.max(0, i - half);
      j <= Math.min(n - 1, i + half);
      j += 1
    ) {
      sum += power[j] ?? 0;
      count += 1;
    }
    out[i] = 10 * Math.log10(Math.max(1e-10, sum / Math.max(1, count)));
  }
  return out;
}

function percentile(values: Float64Array, p: number): number {
  if (values.length === 0) return -100;
  const sorted = Array.from(values).sort((a, b) => a - b);
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.round((sorted.length - 1) * p)),
  );
  return sorted[idx] ?? -100;
}

function onsetEnvelope(
  samples: Float32Array,
  sampleRate: number,
): Float64Array {
  const rms = frameLevelsDb(samples, sampleRate, ONSET_FRAME_SEC).map((db) =>
    Math.sqrt(10 ** (db / 10)),
  );
  const env = new Float64Array(rms.length);
  for (let i = 1; i < rms.length; i += 1) {
    const prev = rms[i - 1] ?? 0;
    const diff = (rms[i] ?? 0) - prev;
    // Ignore frame-to-frame jitter of steady sounds: only real attacks count.
    env[i] = diff > 0.1 * prev + 1e-4 ? diff : 0;
  }
  return env;
}

/**
 * Strongest beat phase (in onset frames, 0 ≤ phase < period) between two frame
 * indices, or null when the signal has no clear pulse at this tempo.
 */
function findBeatPhase(
  env: Float64Array,
  periodFrames: number,
  fromFrame: number,
  toFrame: number,
): number | null {
  const period = Math.round(periodFrames);
  if (period < 2 || toFrame - fromFrame < period * 4) return null;
  let best = -1;
  let bestPhase = 0;
  let total = 0;
  for (let phase = 0; phase < period; phase += 1) {
    let sum = 0;
    // Sum a small window around each beat to tolerate tempo rounding.
    for (let pos = fromFrame + phase; pos < toFrame; pos += periodFrames) {
      const i = Math.round(pos);
      sum += (env[i] ?? 0) + 0.5 * ((env[i - 1] ?? 0) + (env[i + 1] ?? 0));
    }
    total += sum;
    if (sum > best) {
      best = sum;
      bestPhase = phase;
    }
  }
  const mean = total / period;
  // No clear pulse: the best phase barely stands out.
  if (mean <= 1e-12 || best / mean < 1.25) return null;
  return bestPhase;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Measures where the music starts, where the outro begins, and where the beats
 * lie, from the first and the last seconds of a track. Times in the tail are
 * returned relative to the file end so the player needs no duration from here.
 */
export function computeMixPoints(
  head: Float32Array,
  tail: Float32Array,
  sampleRate: number,
  bpm: number | null,
): TrackMixPoints {
  if (sampleRate <= 0 || head.length === 0 || tail.length === 0) {
    return NEUTRAL_MIX_POINTS;
  }
  const headLevels = frameLevelsDb(head, sampleRate, LEVEL_FRAME_SEC);
  const tailLevels = frameLevelsDb(tail, sampleRate, LEVEL_FRAME_SEC);
  const smoothWindow = Math.round(1 / LEVEL_FRAME_SEC);
  const headSmooth = smoothLevelsDb(headLevels, smoothWindow);
  const tailSmooth = smoothLevelsDb(tailLevels, smoothWindow);

  const all = new Float64Array(headSmooth.length + tailSmooth.length);
  all.set(headSmooth);
  all.set(tailSmooth, headSmooth.length);
  const bodyDb = percentile(all, 0.8);
  if (bodyDb < -60) {
    return NEUTRAL_MIX_POINTS;
  }
  const silenceDb = Math.max(bodyDb - SILENCE_DROP_DB, -70);

  // Music start: first frame above the silence floor.
  let introFrame = headLevels.findIndex((db) => db > silenceDb);
  if (introFrame < 0) introFrame = 0;
  const introSec = Math.min(MAX_INTRO_SEC, introFrame * LEVEL_FRAME_SEC);

  const tailDurationSec = tail.length / sampleRate;
  let musicEndFrame = -1;
  for (let i = tailLevels.length - 1; i >= 0; i -= 1) {
    if ((tailLevels[i] ?? -100) > silenceDb) {
      musicEndFrame = i;
      break;
    }
  }
  if (musicEndFrame < 0) {
    return { ...NEUTRAL_MIX_POINTS, introSec: round2(introSec) };
  }
  const musicEndSec = (musicEndFrame + 1) * LEVEL_FRAME_SEC;
  const endLeadSec = Math.max(0, tailDurationSec - musicEndSec);

  // Outro: from the last moment the music was still at full body.
  let outroFrame = 0;
  for (let i = Math.min(musicEndFrame, tailSmooth.length - 1); i >= 0; i -= 1) {
    if ((tailSmooth[i] ?? -100) >= bodyDb - OUTRO_DROP_DB) {
      outroFrame = i;
      break;
    }
  }
  const outroLeadSec = Math.max(
    endLeadSec,
    tailDurationSec - (outroFrame + 1) * LEVEL_FRAME_SEC,
  );

  let firstBeatSec: number | null = null;
  let tailBeatLeadSec: number | null = null;
  if (bpm !== null && bpm >= 60 && bpm <= 200) {
    const periodFrames = 60 / bpm / ONSET_FRAME_SEC;
    const headEnv = onsetEnvelope(head, sampleRate);
    const introOnsetFrame = Math.round(introSec / ONSET_FRAME_SEC);
    const headPhase = findBeatPhase(
      headEnv,
      periodFrames,
      introOnsetFrame,
      headEnv.length,
    );
    if (headPhase !== null) {
      firstBeatSec = (introOnsetFrame + headPhase) * ONSET_FRAME_SEC;
    }
    const tailEnv = onsetEnvelope(tail, sampleRate);
    const musicEndOnsetFrame = Math.min(
      tailEnv.length,
      Math.round(musicEndSec / ONSET_FRAME_SEC),
    );
    const tailPhase = findBeatPhase(
      tailEnv,
      periodFrames,
      0,
      musicEndOnsetFrame,
    );
    if (tailPhase !== null) {
      let lastBeat = tailPhase;
      while (lastBeat + periodFrames < musicEndOnsetFrame) {
        lastBeat += periodFrames;
      }
      tailBeatLeadSec = Math.max(
        0,
        tailDurationSec - lastBeat * ONSET_FRAME_SEC,
      );
    }
  }

  return {
    introSec: round2(introSec),
    outroLeadSec: round2(outroLeadSec),
    endLeadSec: round2(endLeadSec),
    firstBeatSec: firstBeatSec === null ? null : round2(firstBeatSec),
    tailBeatLeadSec: tailBeatLeadSec === null ? null : round2(tailBeatLeadSec),
  };
}
