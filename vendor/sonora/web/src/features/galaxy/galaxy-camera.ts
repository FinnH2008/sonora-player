import type { GalaxyStar } from '@sonora/core';

/**
 * Kamera über der Galaxie. Sie schaut geradeaus nach unten: `z` ist die Höhe,
 * je tiefer sie sinkt, desto näher ziehen die Sterne vorbei.
 */
export interface GalaxyCamera {
  x: number;
  y: number;
  z: number;
}

export interface GalaxyViewport {
  width: number;
  height: number;
}

export interface ScreenPoint {
  x: number;
  y: number;
}

export interface PlacedStar extends GalaxyStar {
  /** Höhe über (+) oder unter (-) der Scheibe, gibt der Karte Tiefe. */
  z: number;
}

/** Etwas unter der Mitte, damit die Leisten am unteren Rand nichts verdecken. */
export const HOME_CAMERA: GalaxyCamera = { x: 0, y: 0.16, z: 1 };
export const MIN_ALTITUDE = 0.035;
export const MAX_ALTITUDE = 1.5;
/** Ab hier zeigen Sterne ihr Cover. */
export const COVER_ALTITUDE = 0.42;
/** Sterne näher als das liegen hinter der Kamera. */
export const NEAR_PLANE = 0.012;
const DISC_THICKNESS = 0.16;

function hashUnit(id: string): number {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i += 1) {
    hash = Math.imul(hash ^ id.charCodeAt(i), 16777619);
  }
  return ((hash >>> 0) % 10_000) / 10_000;
}

/** In der Mitte dicker als am Rand, wie bei einer echten Galaxie. */
export function placeStars(stars: readonly GalaxyStar[]): PlacedStar[] {
  return stars.map((star) => ({
    ...star,
    z:
      (hashUnit(star.id) - 0.5) *
      DISC_THICKNESS *
      (1.15 - Math.min(1, Math.hypot(star.x, star.y))),
  }));
}

/** Bildpunkte je Welteinheit in Kamerahöhe 1. */
export function viewScale({ width, height }: GalaxyViewport): number {
  const portrait = height > width;
  return portrait
    ? Math.min(width * 0.54, height * 0.42)
    : Math.min(height * 0.42, width * 0.42);
}

/** Bildschirmort eines Punkts, `null` hinter der Kamera. */
export function projectPoint(
  point: { x: number; y: number; z: number },
  camera: GalaxyCamera,
  view: GalaxyViewport,
): (ScreenPoint & { depth: number }) | null {
  const depth = camera.z - point.z;
  if (depth < NEAR_PLANE) return null;
  const scale = viewScale(view) / depth;
  return {
    x: view.width / 2 + (point.x - camera.x) * scale,
    y: view.height / 2 + (point.y - camera.y) * scale,
    depth,
  };
}

export function clampCamera(camera: GalaxyCamera): GalaxyCamera {
  const reach = 1.15;
  const distance = Math.hypot(camera.x, camera.y);
  const pull = distance > reach ? reach / distance : 1;
  return {
    x: camera.x * pull,
    y: camera.y * pull,
    z: Math.min(MAX_ALTITUDE, Math.max(MIN_ALTITUDE, camera.z)),
  };
}

export function panCamera(
  camera: GalaxyCamera,
  view: GalaxyViewport,
  dx: number,
  dy: number,
): GalaxyCamera {
  const perPixel = camera.z / viewScale(view);
  return clampCamera({
    x: camera.x - dx * perPixel,
    y: camera.y - dy * perPixel,
    z: camera.z,
  });
}

/** Zoomt so, dass die Stelle unter dem Finger liegen bleibt. */
export function zoomCamera(
  camera: GalaxyCamera,
  view: GalaxyViewport,
  anchor: ScreenPoint,
  factor: number,
): GalaxyCamera {
  const z = Math.min(MAX_ALTITUDE, Math.max(MIN_ALTITUDE, camera.z / factor));
  const shift = (camera.z - z) / viewScale(view);
  return clampCamera({
    x: camera.x + (anchor.x - view.width / 2) * shift,
    y: camera.y + (anchor.y - view.height / 2) * shift,
    z,
  });
}

/** Flug von A nach B. Weite Strecken steigen erst auf und sinken dann. */
export function flightAt(
  from: GalaxyCamera,
  to: GalaxyCamera,
  progress: number,
): GalaxyCamera {
  const t = Math.min(1, Math.max(0, progress));
  const eased = t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2;
  const distance = Math.hypot(to.x - from.x, to.y - from.y);
  const cruise = Math.max(from.z, to.z, Math.min(1, distance * 0.8));
  const base = from.z + (to.z - from.z) * eased;
  const lift = Math.max(0, cruise - Math.max(from.z, to.z));
  return {
    x: from.x + (to.x - from.x) * eased,
    y: from.y + (to.y - from.y) * eased,
    z: base + lift * Math.sin(Math.PI * eased),
  };
}

export function flightDurationMs(from: GalaxyCamera, to: GalaxyCamera): number {
  const distance = Math.hypot(to.x - from.x, to.y - from.y);
  const climb = Math.abs(Math.log(to.z / from.z));
  return Math.min(2200, 700 + distance * 700 + climb * 260);
}

/** Kamera, die alle Punkte zwischen Kopfleiste und Karte ins Bild rückt. */
export function frameCamera(
  points: readonly { x: number; y: number }[],
  view: GalaxyViewport,
  inset: { top: number; bottom: number; left: number },
): GalaxyCamera {
  if (points.length === 0) return HOME_CAMERA;
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const [left, right] = [Math.min(...xs), Math.max(...xs)];
  const [top, bottom] = [Math.min(...ys), Math.max(...ys)];
  const freeWidth = Math.max(80, view.width - inset.left - 72);
  const freeHeight = Math.max(80, view.height - inset.top - inset.bottom);
  const scale = viewScale(view);
  const z = Math.min(
    MAX_ALTITUDE,
    Math.max(
      0.2,
      ((right - left) * scale) / freeWidth,
      ((bottom - top) * scale) / freeHeight,
    ),
  );
  return clampCamera({
    x: (left + right) / 2 - (inset.left / 2) * (z / scale),
    y: (top + bottom) / 2 + ((inset.bottom - inset.top) / 2) * (z / scale),
    z,
  });
}

/** Nächster Stern am Finger, höchstens `radius` Bildpunkte entfernt. */
export function pickStar(
  stars: readonly PlacedStar[],
  camera: GalaxyCamera,
  view: GalaxyViewport,
  at: ScreenPoint,
  radius = 30,
): number {
  let best = -1;
  let bestDistance = radius;
  stars.forEach((star, index) => {
    const point = projectPoint(star, camera, view);
    if (!point) return;
    const distance = Math.hypot(point.x - at.x, point.y - at.y);
    if (distance < bestDistance) {
      best = index;
      bestDistance = distance;
    }
  });
  return best;
}

export const MIN_ROUTE_STARS = 5;
export const MAX_ROUTE_STARS = 30;
const ROUTE_SPACING_PX = 34;

export function pathLength(path: readonly ScreenPoint[]): number {
  let length = 0;
  for (let i = 1; i < path.length; i += 1) {
    const a = path[i - 1];
    const b = path[i];
    if (a && b) length += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return length;
}

/** Gleichmäßig verteilte Punkte auf einer gezogenen Linie. */
export function samplePath(
  path: readonly ScreenPoint[],
  count: number,
): ScreenPoint[] {
  const first = path[0];
  const total = pathLength(path);
  if (!first || count < 1) return [];
  if (total === 0 || count === 1) return [first];
  const result: ScreenPoint[] = [];
  let segment = 1;
  let walked = 0;
  for (let i = 0; i < count; i += 1) {
    const target = (total * i) / (count - 1);
    for (;;) {
      const a = path[segment - 1];
      const b = path[segment];
      if (!a || !b) break;
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      if (walked + length >= target || segment === path.length - 1) {
        const t = length > 0 ? Math.min(1, (target - walked) / length) : 0;
        result.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
        break;
      }
      walked += length;
      segment += 1;
    }
  }
  return result;
}

/** Macht aus einer gezogenen Linie eine Reihe von Sternen, jeder nur einmal. */
export function routeAlongPath(
  stars: readonly PlacedStar[],
  camera: GalaxyCamera,
  view: GalaxyViewport,
  path: readonly ScreenPoint[],
): number[] {
  const wanted = Math.min(
    MAX_ROUTE_STARS,
    Math.max(MIN_ROUTE_STARS, Math.round(pathLength(path) / ROUTE_SPACING_PX)),
  );
  const projected: { index: number; x: number; y: number }[] = [];
  stars.forEach((star, index) => {
    const point = projectPoint(star, camera, view);
    if (
      point &&
      point.x > -40 &&
      point.y > -40 &&
      point.x < view.width + 40 &&
      point.y < view.height + 40
    ) {
      projected.push({ index, x: point.x, y: point.y });
    }
  });
  const used = new Set<number>();
  const route: number[] = [];
  for (const sample of samplePath(path, wanted)) {
    let best = -1;
    let bestDistance = Infinity;
    for (const candidate of projected) {
      if (used.has(candidate.index)) continue;
      const distance =
        (candidate.x - sample.x) ** 2 + (candidate.y - sample.y) ** 2;
      if (distance < bestDistance) {
        best = candidate.index;
        bestDistance = distance;
      }
    }
    if (best >= 0) {
      used.add(best);
      route.push(best);
    }
  }
  return route;
}

/** Die nächsten Nachbarn eines Sterns, der Stern selbst zuerst. */
export function neighboursOf(
  stars: readonly PlacedStar[],
  index: number,
  count: number,
): number[] {
  const center = stars[index];
  if (!center) return [];
  return stars
    .map((star, i) => ({
      i,
      distance: (star.x - center.x) ** 2 + (star.y - center.y) ** 2,
    }))
    .sort((a, b) =>
      a.i === index ? -1 : b.i === index ? 1 : a.distance - b.distance,
    )
    .slice(0, count)
    .map((entry) => entry.i);
}

/** Beschreibt in einfachen Worten, wohin eine Route führt. */
export function describeRoute(route: readonly PlacedStar[]): string {
  const third = Math.max(1, Math.floor(route.length / 3));
  const mean = (part: readonly PlacedStar[]) =>
    part.reduce((sum, star) => sum + star.x, 0) / Math.max(1, part.length);
  const start = mean(route.slice(0, third));
  const end = mean(route.slice(-third));
  if (end - start > 0.25) return 'Von ruhig zu wild';
  if (start - end > 0.25) return 'Von wild zu ruhig';
  const level = mean(route);
  if (level < -0.3) return 'Ganz in Ruhe';
  if (level > 0.3) return 'Durchgehend wild';
  return 'Durch die Mitte';
}

const STAR_COLORS: readonly (readonly [number, number, number])[] = [
  [0.32, 0.5, 1],
  [0.66, 0.8, 1],
  [1, 0.96, 0.88],
  [1, 0.72, 0.38],
  [1, 0.36, 0.2],
];

/** Sternfarbe: ruhig ist kühles Blau, wild ist glühendes Orange. */
export function starColor(energy: number): [number, number, number] {
  const position = Math.min(1, Math.max(0, energy)) * (STAR_COLORS.length - 1);
  const index = Math.min(STAR_COLORS.length - 2, Math.floor(position));
  const from = STAR_COLORS[index] ?? [1, 1, 1];
  const to = STAR_COLORS[index + 1] ?? from;
  const t = position - index;
  return [
    from[0] + (to[0] - from[0]) * t,
    from[1] + (to[1] - from[1]) * t,
    from[2] + (to[2] - from[2]) * t,
  ];
}

export function starCss(energy: number, alpha = 1): string {
  const [r, g, b] = starColor(energy).map((part) => Math.round(part * 255));
  return `rgba(${String(r)}, ${String(g)}, ${String(b)}, ${String(alpha)})`;
}
