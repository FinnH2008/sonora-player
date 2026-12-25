import type {
  MusicalKey,
  MusicalScale,
  TrackAudioFeatures,
} from '@sonora/core';

export interface CamelotPosition {
  hour: number;
  letter: 'A' | 'B';
  code: string;
}

const MINOR_CAMELOT_HOUR: Record<MusicalKey, number> = {
  'G#': 1,
  'D#': 2,
  'A#': 3,
  F: 4,
  C: 5,
  G: 6,
  D: 7,
  A: 8,
  E: 9,
  B: 10,
  'F#': 11,
  'C#': 12,
};

const MAJOR_CAMELOT_HOUR: Record<MusicalKey, number> = {
  B: 1,
  'F#': 2,
  'C#': 3,
  'G#': 4,
  'D#': 5,
  'A#': 6,
  F: 7,
  C: 8,
  G: 9,
  D: 10,
  A: 11,
  E: 12,
};

export function toCamelotPosition(
  key: MusicalKey | null | undefined,
  scale: MusicalScale | null | undefined,
): CamelotPosition | null {
  if (!key || !scale) return null;
  if (scale === 'minor') {
    const hour = MINOR_CAMELOT_HOUR[key];
    return { hour, letter: 'A', code: `${String(hour)}A` };
  }
  const hour = MAJOR_CAMELOT_HOUR[key];
  return { hour, letter: 'B', code: `${String(hour)}B` };
}

export function computeHarmonicTransitionCost(
  a: TrackAudioFeatures,
  b: TrackAudioFeatures,
): number {
  let cost = 0;

  const camA = toCamelotPosition(a.musicalKey, a.musicalScale);
  const camB = toCamelotPosition(b.musicalKey, b.musicalScale);
  if (camA && camB) {
    const rawDiff = Math.abs(camA.hour - camB.hour);
    const circularStep = Math.min(rawDiff, 12 - rawDiff);
    const sameRing = camA.letter === camB.letter;
    if (circularStep === 0 && sameRing) {
      cost += 0;
    } else if (
      (circularStep === 1 && sameRing) ||
      (circularStep === 0 && !sameRing)
    ) {
      cost += 0.25;
    } else {
      cost += (circularStep / 6) * 1.8 + (sameRing ? 0 : 0.45);
    }
  } else {
    cost += 0.6;
  }

  if (a.bpm !== null && a.bpm > 0 && b.bpm !== null && b.bpm > 0) {
    const directDiff = Math.abs(a.bpm - b.bpm);
    const doubleDiff = Math.abs(a.bpm * 2 - b.bpm);
    const halfDiff = Math.abs(a.bpm - b.bpm * 2);
    const bestBpmDelta = Math.min(directDiff, doubleDiff, halfDiff);
    cost += Math.min(2.5, bestBpmDelta / 22);
  } else {
    cost += 0.4;
  }

  if (
    a.energy !== null &&
    a.energy !== undefined &&
    b.energy !== null &&
    b.energy !== undefined
  ) {
    cost += Math.abs(a.energy - b.energy) * 0.65;
  }

  return cost;
}

export interface SortablePlaylistEntry {
  entryId: string;
  trackId: string;
}

function hasUsableHarmonicMetrics(
  features: TrackAudioFeatures | undefined,
): features is TrackAudioFeatures {
  if (!features || features.status !== 'completed') return false;
  return (
    (features.bpm !== null && features.bpm > 0) ||
    (features.musicalKey !== null && features.musicalScale !== null) ||
    features.energy !== null
  );
}

/**
 * Reorders playlist entries via nearest-neighbor Camelot wheel + BPM + energy continuity.
 * Entries without completed audio features remain cleanly appended in their original order.
 */
export function sortPlaylistEntriesHarmonically<
  T extends SortablePlaylistEntry,
>(
  entries: readonly T[],
  featuresByTrackId: Readonly<Record<string, TrackAudioFeatures | undefined>>,
): T[] {
  if (entries.length <= 2) {
    return [...entries];
  }

  const analyzed: Array<{ entry: T; features: TrackAudioFeatures }> = [];
  const unanalyzed: T[] = [];

  for (const entry of entries) {
    const feat = featuresByTrackId[entry.trackId];
    if (hasUsableHarmonicMetrics(feat)) {
      analyzed.push({ entry, features: feat });
    } else {
      unanalyzed.push(entry);
    }
  }

  if (analyzed.length <= 1) {
    return [...entries];
  }

  // Start with calmest analyzed track (lowest BPM or energy) so the set builds naturally.
  let startIdx = 0;
  let bestStartScore = Number.POSITIVE_INFINITY;
  for (let i = 0; i < analyzed.length; i += 1) {
    const item = analyzed[i];
    if (!item) continue;
    const bpmScore = item.features.bpm ?? 110;
    const energyScore = (item.features.energy ?? 0.5) * 40;
    const score = bpmScore + energyScore;
    if (score < bestStartScore) {
      bestStartScore = score;
      startIdx = i;
    }
  }

  const remaining = [...analyzed];
  const firstItem = remaining.splice(startIdx, 1)[0];
  if (!firstItem) {
    return [...entries];
  }

  const ordered: T[] = [firstItem.entry];
  let currentFeatures = firstItem.features;

  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestCost = Number.POSITIVE_INFINITY;
    for (let i = 0; i < remaining.length; i += 1) {
      const candidate = remaining[i];
      if (!candidate) continue;
      const cost = computeHarmonicTransitionCost(
        currentFeatures,
        candidate.features,
      );
      if (cost < bestCost) {
        bestCost = cost;
        bestIdx = i;
      }
    }
    const chosen = remaining.splice(bestIdx, 1)[0];
    if (!chosen) break;
    ordered.push(chosen.entry);
    currentFeatures = chosen.features;
  }

  return [...ordered, ...unanalyzed];
}

export interface PlaylistFlowPoint {
  index: number;
  /** Ohne Analyse ist `energy` nur ein Platzhalter. */
  analyzed: boolean;
  energy: number;
  bpm: number | null;
  camelotCode: string | null;
}

export function buildPlaylistFlowProfile(
  trackIds: readonly string[],
  featuresByTrackId: Readonly<Record<string, TrackAudioFeatures | undefined>>,
): {
  points: PlaylistFlowPoint[];
  analyzedCount: number;
  minBpm: number | null;
  maxBpm: number | null;
  distinctKeys: number;
} {
  let analyzedCount = 0;
  let minBpm: number | null = null;
  let maxBpm: number | null = null;
  const keySet = new Set<string>();

  const points: PlaylistFlowPoint[] = trackIds.map((trackId, index) => {
    const f = featuresByTrackId[trackId];
    if (f && f.status === 'completed') {
      analyzedCount += 1;
      if (f.bpm !== null && f.bpm > 0) {
        const roundedBpm = Math.round(f.bpm);
        minBpm = minBpm === null ? roundedBpm : Math.min(minBpm, roundedBpm);
        maxBpm = maxBpm === null ? roundedBpm : Math.max(maxBpm, roundedBpm);
      }
      const cam = toCamelotPosition(f.musicalKey, f.musicalScale);
      if (cam) keySet.add(cam.code);
      return {
        index,
        analyzed: true,
        energy:
          f.energy !== null && f.energy !== undefined
            ? Math.min(1, Math.max(0.08, f.energy))
            : 0.45,
        bpm: f.bpm !== null && f.bpm > 0 ? Math.round(f.bpm) : null,
        camelotCode: cam?.code ?? null,
      };
    }
    return {
      index,
      analyzed: false,
      energy: 0.35,
      bpm: null,
      camelotCode: null,
    };
  });

  return {
    points,
    analyzedCount,
    minBpm,
    maxBpm,
    distinctKeys: keySet.size,
  };
}

/** Unter diesem Unterschied wäre die Kurve nur ein Strich ohne Aussage. */
const MIN_VISIBLE_SPREAD = 0.08;

export function hasVisibleFlow(points: readonly PlaylistFlowPoint[]): boolean {
  const energies = points.filter((p) => p.analyzed).map((p) => p.energy);
  return (
    energies.length >= 2 &&
    Math.max(...energies) - Math.min(...energies) >= MIN_VISIBLE_SPREAD
  );
}
