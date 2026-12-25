import type { TrackMixPoints } from '@sonora/core';

/** What the Automix planner needs to know about one track. */
export interface AutomixTrackInfo {
  durationSec: number;
  albumId: string | null;
  discNumber: number;
  trackNumber: number | null;
  bpm: number | null;
  loudnessLufs: number | null;
  mix: TrackMixPoints | null;
}

export interface AutomixPlan {
  /** Outgoing playback position at which the transition starts. */
  startAtSec: number;
  fadeSec: number;
  /** Where the incoming track starts when no beat alignment is possible. */
  incomingStartSec: number;
  /** Incoming playback rate during the transition (tempo match), glides back to 1 afterwards. */
  incomingRate: number;
  /** Beat-align the incoming start (both tracks have a beat grid and matching tempo). */
  beatAlign: boolean;
  /** Bass swap: cut the outgoing low end while the incoming one comes in. */
  bassSwap: boolean;
  /** Level trims (≤ 0 dB) that match loudness during the overlap only. */
  outgoingTrimDb: number;
  incomingTrimDb: number;
}

export const AUTOMIX_MIN_FADE_SEC = 3;
export const AUTOMIX_MAX_FADE_SEC = 12;
const FALLBACK_FADE_SEC = 6;
/** Largest tempo change Automix applies (6 %, barely audible with pitch kept). */
export const AUTOMIX_MAX_TEMPO_SHIFT = 0.06;
const MAX_TRIM_DB = 6;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Consecutive titles of one album stay gapless: live albums, classical works
 * and DJ mixes must not be cut up by transitions.
 */
export function shouldKeepAlbumGapless(
  outgoing: AutomixTrackInfo,
  incoming: AutomixTrackInfo,
): boolean {
  if (!outgoing.albumId || outgoing.albumId !== incoming.albumId) {
    return false;
  }
  if (outgoing.trackNumber === null || incoming.trackNumber === null) {
    return false;
  }
  if (incoming.discNumber === outgoing.discNumber) {
    return incoming.trackNumber === outgoing.trackNumber + 1;
  }
  return (
    incoming.discNumber === outgoing.discNumber + 1 &&
    incoming.trackNumber === 1
  );
}

/**
 * Playback rate that brings the incoming tempo to the outgoing one (also across
 * half/double time). `matched` is false when the tempos are too far apart.
 */
export function computeTempoMatch(
  outgoingBpm: number | null,
  incomingBpm: number | null,
): { rate: number; matched: boolean } {
  if (!outgoingBpm || !incomingBpm || outgoingBpm <= 0 || incomingBpm <= 0) {
    return { rate: 1, matched: false };
  }
  let best = 1;
  let bestShift = Number.POSITIVE_INFINITY;
  for (const factor of [0.5, 1, 2]) {
    const rate = outgoingBpm / (incomingBpm * factor);
    const shift = Math.abs(rate - 1);
    if (shift < bestShift) {
      bestShift = shift;
      best = rate;
    }
  }
  return bestShift <= AUTOMIX_MAX_TEMPO_SHIFT
    ? { rate: best, matched: true }
    : { rate: 1, matched: false };
}

/** Plans the transition from `outgoing` into `incoming`, or null to play gapless. */
export function planAutomixTransition(
  outgoing: AutomixTrackInfo,
  incoming: AutomixTrackInfo,
): AutomixPlan | null {
  if (shouldKeepAlbumGapless(outgoing, incoming)) {
    return null;
  }
  const duration = outgoing.durationSec;
  if (!Number.isFinite(duration) || duration < 20) {
    return null;
  }

  const outMix = outgoing.mix;
  const musicEnd = duration - (outMix?.endLeadSec ?? 0);
  const outroLength = outMix ? outMix.outroLeadSec - outMix.endLeadSec : 0;
  let fadeSec = outMix
    ? clamp(outroLength, AUTOMIX_MIN_FADE_SEC + 1, AUTOMIX_MAX_FADE_SEC)
    : FALLBACK_FADE_SEC;

  const { rate, matched: tempoMatched } = computeTempoMatch(
    outgoing.bpm,
    incoming.bpm,
  );
  if (tempoMatched && outgoing.bpm) {
    // Whole bars sound like a DJ: round the transition to 4-beat bars.
    const barSec = (4 * 60) / outgoing.bpm;
    const bars = Math.max(1, Math.round(fadeSec / barSec));
    fadeSec = bars * barSec;
    while (
      fadeSec > AUTOMIX_MAX_FADE_SEC &&
      fadeSec - barSec >= AUTOMIX_MIN_FADE_SEC
    ) {
      fadeSec -= barSec;
    }
  }
  fadeSec = clamp(fadeSec, AUTOMIX_MIN_FADE_SEC, AUTOMIX_MAX_FADE_SEC);

  const startAtSec = musicEnd - fadeSec;
  if (startAtSec < duration * 0.5) {
    return null;
  }

  let outgoingTrimDb = 0;
  let incomingTrimDb = 0;
  if (outgoing.loudnessLufs !== null && incoming.loudnessLufs !== null) {
    const diff = incoming.loudnessLufs - outgoing.loudnessLufs;
    if (diff > 0) incomingTrimDb = -Math.min(diff, MAX_TRIM_DB);
    else outgoingTrimDb = -Math.min(-diff, MAX_TRIM_DB);
  }

  return {
    startAtSec,
    fadeSec,
    incomingStartSec: incoming.mix?.introSec ?? 0,
    incomingRate: rate,
    beatAlign:
      tempoMatched &&
      outMix?.tailBeatLeadSec != null &&
      incoming.mix?.firstBeatSec != null,
    bassSwap: true,
    outgoingTrimDb: Math.round(outgoingTrimDb * 10) / 10,
    incomingTrimDb: Math.round(incomingTrimDb * 10) / 10,
  };
}

/**
 * Start position of the incoming track so its beat lands on the next beat of
 * the outgoing track. `nowSec` is the outgoing position at the start.
 */
export function computeBeatAlignedStart(
  plan: AutomixPlan,
  outgoing: AutomixTrackInfo,
  incoming: AutomixTrackInfo,
  nowSec: number,
): number {
  const outBpm = outgoing.bpm;
  const tailLead = outgoing.mix?.tailBeatLeadSec;
  const firstBeat = incoming.mix?.firstBeatSec;
  if (!plan.beatAlign || !outBpm || tailLead == null || firstBeat == null) {
    return plan.incomingStartSec;
  }
  const outPeriod = 60 / outBpm;
  const referenceBeat = outgoing.durationSec - tailLead;
  // Wall-clock seconds until the outgoing track's next beat.
  const untilBeat =
    (((referenceBeat - nowSec) % outPeriod) + outPeriod) % outPeriod;
  // The incoming track runs at `incomingRate`, so it covers rate × wall time.
  let start = firstBeat - plan.incomingRate * untilBeat;
  const inPeriod = outPeriod * plan.incomingRate;
  while (start < 0) start += inPeriod;
  return Math.round(start * 1000) / 1000;
}
