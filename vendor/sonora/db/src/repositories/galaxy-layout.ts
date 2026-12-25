/** Input for one star: what the analyzer measured for a track. */
export interface GalaxyLayoutInput {
  id: string;
  energy: number;
  embedding: readonly number[];
}

export interface GalaxyPoint {
  /** -1 (calm) to 1 (wild). */
  x: number;
  /** -1 to 1: neighbours sound alike. */
  y: number;
}

const POWER_ITERATIONS = 24;
/** Enough tracks to find the main direction of any library. */
const AXIS_SAMPLE = 3000;

function dot(a: readonly number[], b: readonly number[]): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += (a[i] ?? 0) * (b[i] ?? 0);
  return sum;
}

function standardize(values: readonly number[]): number[] {
  const count = Math.max(1, values.length);
  const mean = values.reduce((sum, value) => sum + value, 0) / count;
  const variance =
    values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / count;
  const deviation = Math.sqrt(variance);
  return values.map((value) =>
    deviation > 1e-9 ? (value - mean) / deviation : 0,
  );
}

/** Stable pseudo-random value in [-1, 1) derived from the track id. */
function jitter(id: string, salt: number): number {
  let hash = 2166136261 ^ salt;
  for (let i = 0; i < id.length; i++) {
    hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
  }
  hash ^= hash >>> 15;
  hash = Math.imul(hash, 2246822507);
  hash ^= hash >>> 13;
  return ((hash >>> 0) / 4294967296) * 2 - 1;
}

/** Strongest direction in which the rows differ (power iteration). */
function principalAxis(rows: readonly (readonly number[])[]): number[] {
  const size = rows[0]?.length ?? 0;
  const covariance = Array.from({ length: size }, () =>
    new Array<number>(size).fill(0),
  );
  for (const row of rows) {
    for (let i = 0; i < size; i++) {
      const target = covariance[i];
      const value = row[i] ?? 0;
      if (!target || value === 0) continue;
      for (let j = 0; j < size; j++) {
        target[j] = (target[j] ?? 0) + value * (row[j] ?? 0);
      }
    }
  }
  let axis = Array.from({ length: size }, (_, i) => 1 + (i % 5) * 0.21);
  for (let step = 0; step < POWER_ITERATIONS; step++) {
    const next = covariance.map((line) => dot(line, axis));
    const length = Math.sqrt(dot(next, next));
    if (length < 1e-12) return new Array<number>(size).fill(0);
    axis = next.map((value) => value / length);
  }
  return axis;
}

/**
 * Spreads values over [-1, 1]. Half of the position is the rank, so a few
 * outliers cannot squeeze the rest of the library into one bright dot.
 */
function spread(values: readonly number[]): number[] {
  const standardized = standardize(values);
  const order = standardized
    .map((value, index) => ({ value, index }))
    .sort((a, b) => a.value - b.value);
  const result = new Array<number>(values.length).fill(0);
  const last = Math.max(1, order.length - 1);
  let start = 0;
  while (start < order.length) {
    // Equal values share one rank, otherwise ties would form a line.
    let end = start;
    while (
      end + 1 < order.length &&
      (order[end + 1]?.value ?? 0) - (order[start]?.value ?? 0) < 1e-9
    ) {
      end++;
    }
    const rank = ((start + end) / 2 / last) * 2 - 1;
    for (let i = start; i <= end; i++) {
      const entry = order[i];
      if (!entry) continue;
      const shape = Math.tanh(entry.value * 0.7);
      result[entry.index] = order.length > 1 ? 0.5 * rank + 0.5 * shape : 0;
    }
    start = end + 1;
  }
  return result;
}

/**
 * Lays tracks out as a round star map: left is calm, right is wild, and what
 * sounds alike lies close together. The same library always gives the same map.
 */
export function layoutGalaxy(
  inputs: readonly GalaxyLayoutInput[],
): GalaxyPoint[] {
  const size = inputs.reduce(
    (max, input) => Math.max(max, input.embedding.length),
    0,
  );
  const energy = standardize(inputs.map((input) => input.energy));
  const columns = Array.from({ length: size }, (_, column) => {
    const values = inputs.map((input) => input.embedding[column] ?? 0);
    const mean =
      values.reduce((sum, value) => sum + value, 0) /
      Math.max(1, values.length);
    const centered = values.map((value) => value - mean);
    // Energy already sets the horizontal position; the rest goes vertical.
    const slope = dot(centered, energy) / Math.max(1, values.length);
    return centered.map((value, row) => value - slope * (energy[row] ?? 0));
  });
  const rows = inputs.map((_, row) =>
    columns.map((column) => column[row] ?? 0),
  );
  const stride = Math.max(1, Math.ceil(rows.length / AXIS_SAMPLE));
  const axis = principalAxis(rows.filter((_, row) => row % stride === 0));
  const xs = spread(energy);
  const ys = spread(rows.map((row) => dot(row, axis)));
  const scatter = Math.min(0.12, 0.5 / Math.sqrt(Math.max(1, inputs.length)));

  return inputs.map((input, row) => {
    const u = clampUnit((xs[row] ?? 0) + jitter(input.id, 1) * scatter);
    const v = clampUnit((ys[row] ?? 0) + jitter(input.id, 2) * scatter);
    // Square to disc, so the map ends in a round rim instead of corners.
    return {
      x: round(u * Math.sqrt(1 - (v * v) / 2)),
      y: round(v * Math.sqrt(1 - (u * u) / 2)),
    };
  });
}

function clampUnit(value: number): number {
  return Math.max(-1, Math.min(1, value));
}

function round(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}
