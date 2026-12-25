import type { GalaxyRegion } from '@sonora/core';
import { useReducedMotion } from 'motion/react';
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type Ref,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { sonoraApi } from '../../client.js';
import { Cover } from '../../design-system/components.js';
import { readPulse } from '../../studio/audio-pulse.js';
import { triggerHapticFeedback } from '../../utils/gestures.js';
import {
  COVER_ALTITUDE,
  flightAt,
  flightDurationMs,
  frameCamera,
  type GalaxyCamera,
  type GalaxyViewport,
  HOME_CAMERA,
  panCamera,
  pickStar,
  type PlacedStar,
  projectPoint,
  routeAlongPath,
  type ScreenPoint,
  viewScale,
  zoomCamera,
} from './galaxy-camera.js';
import { createGalaxyRenderer } from './galaxy-renderer.js';
import { drawSkyLines } from './sky-lines.js';

export interface GalaxyStageHandle {
  flyToStar: (index: number, altitude?: number) => void;
  /** Folgt dem laufenden Titel, außer jemand bewegt gerade die Karte. */
  followStar: (index: number) => void;
  flyHome: () => void;
  zoomBy: (factor: number) => void;
}

interface GalaxyStageProps {
  ref?: Ref<GalaxyStageHandle>;
  stars: readonly PlacedStar[];
  regions: readonly GalaxyRegion[];
  playingIndex: number;
  selectedIndex: number;
  route: readonly number[];
  /** Finger zieht eine Linie, statt die Karte zu bewegen. */
  isDrawing: boolean;
  onPick: (index: number) => void;
  onRoute: (route: number[]) => void;
  onAltitude: (isHome: boolean) => void;
}

const MAX_COVERS = 12;
const COVER_SPACING_PX = 92;
const REVEAL_MS = 2600;
const ROUTE_DRAW_MS = 1400;
const TAP_SLOP_PX = 9;
const DOUBLE_TAP_MS = 280;
/** Ab hier steht die Karte links statt unten in der Mitte (galaxy.css). */
const WIDE_LAYOUT_PX = 1000;
const FRICTION = 0.93;
const CARD_LIFT_PX = 130;
const FOLLOW_PAUSE_MS = 8000;

interface Flight {
  from: GalaxyCamera;
  to: GalaxyCamera;
  startedAt: number;
  duration: number;
}

/** Sterne in der Bildmitte, die ihr Cover zeigen, mit Abstand zueinander. */
function pickCovers(
  stars: readonly PlacedStar[],
  camera: GalaxyCamera,
  view: GalaxyViewport,
  always: readonly number[],
): number[] {
  const chosen: { index: number; x: number; y: number }[] = [];
  const add = (index: number, isPinned: boolean): void => {
    const star = stars[index];
    const point = star ? projectPoint(star, camera, view) : null;
    if (!point || chosen.some((other) => other.index === index)) return;
    if (
      !isPinned &&
      chosen.some(
        (other) =>
          Math.hypot(other.x - point.x, other.y - point.y) < COVER_SPACING_PX,
      )
    ) {
      return;
    }
    chosen.push({ index, x: point.x, y: point.y });
  };
  for (const index of always) if (index >= 0) add(index, true);
  if (camera.z < COVER_ALTITUDE) {
    const near: { index: number; distance: number }[] = [];
    stars.forEach((star, index) => {
      const point = projectPoint(star, camera, view);
      if (!point || point.depth < 0.03) return;
      const dx = Math.abs(point.x - view.width / 2);
      const dy = Math.abs(point.y - view.height / 2);
      if (dx > view.width / 2 || dy > view.height / 2 - 60) return;
      near.push({ index, distance: Math.hypot(dx, dy) });
    });
    near.sort((a, b) => a.distance - b.distance);
    for (const candidate of near) {
      if (chosen.length >= MAX_COVERS) break;
      add(candidate.index, false);
    }
  }
  return chosen.map((entry) => entry.index);
}

function sameList(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((value, i) => value === b[i]);
}

export function GalaxyStage({
  ref,
  stars,
  regions,
  playingIndex,
  selectedIndex,
  route,
  isDrawing,
  onPick,
  onRoute,
  onAltitude,
}: GalaxyStageProps) {
  const reduceMotion = useReducedMotion() ?? false;
  const boxRef = useRef<HTMLDivElement | null>(null);
  const skyRef = useRef<HTMLCanvasElement | null>(null);
  const linesRef = useRef<HTMLCanvasElement | null>(null);
  const coverRefs = useRef(new Map<number, HTMLDivElement>());
  const regionRefs = useRef(new Map<string, HTMLSpanElement>());
  const poleRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<GalaxyViewport>({ width: 1, height: 1 });
  const cameraRef = useRef<GalaxyCamera>(HOME_CAMERA);
  const flightRef = useRef<Flight | null>(null);
  const inertiaRef = useRef({ x: 0, y: 0 });
  const trailRef = useRef<ScreenPoint[]>([]);
  const pointersRef = useRef(new Map<number, ScreenPoint>());
  const gestureRef = useRef({ moved: 0, hadPinch: false });
  const tapRef = useRef<{ at: number; point: ScreenPoint } | null>(null);
  const routeStartedRef = useRef(0);
  const touchedAtRef = useRef(-FOLLOW_PAUSE_MS);
  const [covers, setCovers] = useState<number[]>([]);
  const [contextKey, setContextKey] = useState(0);

  const latest = useRef({ playingIndex, selectedIndex, route, onAltitude });
  latest.current = { playingIndex, selectedIndex, route, onAltitude };
  const routeKey = route.join();
  useEffect(() => {
    routeStartedRef.current = routeKey ? performance.now() : 0;
  }, [routeKey]);

  function fly(to: GalaxyCamera): void {
    inertiaRef.current = { x: 0, y: 0 };
    if (reduceMotion) {
      cameraRef.current = to;
      return;
    }
    const from = cameraRef.current;
    flightRef.current = {
      from,
      to,
      startedAt: performance.now(),
      duration: flightDurationMs(from, to),
    };
  }

  useImperativeHandle(ref, () => ({
    flyToStar(index, altitude = 0.16) {
      const star = stars[index];
      if (!star) return;
      // Auf dem Handy liegt die Karte unten, der Stern gehört darüber.
      const view = viewRef.current;
      const lift =
        view.width < WIDE_LAYOUT_PX
          ? (CARD_LIFT_PX * altitude) / viewScale(view)
          : 0;
      fly({ x: star.x, y: star.y + lift, z: star.z + altitude });
    },
    followStar(index) {
      const star = stars[index];
      if (!star || performance.now() - touchedAtRef.current < FOLLOW_PAUSE_MS) {
        return;
      }
      fly({ x: star.x, y: star.y, z: star.z + 0.3 });
    },
    flyHome() {
      fly(HOME_CAMERA);
    },
    zoomBy(factor) {
      const { width, height } = viewRef.current;
      fly(
        zoomCamera(
          cameraRef.current,
          viewRef.current,
          { x: width / 2, y: height / 2 },
          factor,
        ),
      );
    },
  }));

  useEffect(() => {
    const box = boxRef.current;
    const sky = skyRef.current;
    const lines = linesRef.current;
    const pen = lines?.getContext('2d');
    if (!box || !sky || !lines || !pen) return undefined;
    const renderer = createGalaxyRenderer(sky, stars);
    const startedAt = performance.now();
    let frameId = 0;
    let coversAt = 0;
    let lastIsHome: boolean | null = null;
    let dim = 0;

    const measure = () => {
      const view = { width: box.clientWidth, height: box.clientHeight };
      if (view.width === 0 || view.height === 0) return;
      viewRef.current = view;
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      renderer.resize(view, ratio);
      lines.width = Math.round(view.width * ratio);
      lines.height = Math.round(view.height * ratio);
      pen.setTransform(ratio, 0, 0, ratio, 0, 0);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);

    const paint = (now: number) => {
      frameId = window.requestAnimationFrame(paint);
      const view = viewRef.current;
      const props = latest.current;
      const flight = flightRef.current;
      if (flight) {
        const progress = (now - flight.startedAt) / flight.duration;
        cameraRef.current = flightAt(flight.from, flight.to, progress);
        if (progress >= 1) flightRef.current = null;
      } else if (pointersRef.current.size === 0) {
        const speed = inertiaRef.current;
        if (Math.hypot(speed.x, speed.y) > 0.1) {
          cameraRef.current = panCamera(
            cameraRef.current,
            view,
            speed.x,
            speed.y,
          );
          inertiaRef.current = { x: speed.x * FRICTION, y: speed.y * FRICTION };
        }
      }

      const seconds = now / 1000;
      const camera = reduceMotion
        ? cameraRef.current
        : {
            // Die Kamera schwebt immer ein wenig, damit der Raum Tiefe zeigt.
            x:
              cameraRef.current.x +
              Math.sin(seconds * 0.23) * 0.012 * cameraRef.current.z,
            y:
              cameraRef.current.y +
              Math.cos(seconds * 0.19) * 0.012 * cameraRef.current.z,
            z: cameraRef.current.z,
          };
      const opening = Math.min(1, (now - startedAt) / REVEAL_MS);
      const reveal = reduceMotion ? 1 : 1 - (1 - opening) ** 4;
      const beat = readPulse('--st-beat');
      const routeStars = props.route.flatMap((index) => {
        const star = stars[index];
        return star ? [star] : [];
      });
      dim += ((routeStars.length > 0 ? 1 : 0) - dim) * 0.06;

      renderer.draw({
        camera,
        view,
        timeSec: reduceMotion ? 0 : seconds,
        reveal,
        beat,
        dim,
      });
      drawSkyLines(pen, {
        camera,
        view,
        timeSec: seconds,
        beat,
        trail: trailRef.current,
        route: routeStars,
        routeProgress: reduceMotion
          ? 1
          : Math.min(1, (now - routeStartedRef.current) / ROUTE_DRAW_MS),
        routeCurrent: props.route.indexOf(props.playingIndex),
        playing: reveal > 0.9 ? (stars[props.playingIndex] ?? null) : null,
        selected: stars[props.selectedIndex] ?? null,
        calm: reduceMotion,
      });

      const far = Math.min(1, Math.max(0, (camera.z - 0.3) / 0.35));
      for (const region of regions) {
        const node = regionRefs.current.get(region.name);
        const point = projectPoint({ ...region, z: 0 }, camera, view);
        if (!node) continue;
        node.style.opacity = point
          ? String(far * 0.9 * (1 - dim) * Math.max(0, reveal * 4 - 3))
          : '0';
        if (point) {
          node.style.transform = `translate(${String(point.x)}px, ${String(point.y)}px) translate(-50%, -50%)`;
        }
      }
      if (poleRef.current) {
        poleRef.current.style.opacity = String(
          far * Math.max(0, reveal * 4 - 3),
        );
      }

      for (const [index, node] of coverRefs.current) {
        const star = stars[index];
        const point = star ? projectPoint(star, camera, view) : null;
        if (!point) {
          node.style.opacity = '0';
          continue;
        }
        const size = Math.min(84, Math.max(22, 9 / point.depth));
        const isPinned =
          index === props.selectedIndex || index === props.playingIndex;
        const near = isPinned
          ? 1
          : Math.min(1, Math.max(0, (COVER_ALTITUDE - camera.z) / 0.1));
        const fade = Math.min(1, Math.max(0, (point.depth - 0.02) / 0.03));
        node.style.opacity = String(near * fade * (reveal > 0.95 ? 1 : 0));
        node.style.setProperty(
          '--galaxy-name',
          String(Math.min(1, Math.max(0, (size - 44) / 14))),
        );
        node.style.transform = `translate(${String(point.x)}px, ${String(point.y)}px) scale(${String(size / 84)})`;
      }

      if (now - coversAt > 180) {
        coversAt = now;
        const next = pickCovers(stars, camera, view, [
          props.selectedIndex,
          props.playingIndex,
        ]);
        setCovers((current) => (sameList(current, next) ? current : next));
        const isHome =
          camera.z > 0.85 &&
          Math.hypot(camera.x - HOME_CAMERA.x, camera.y - HOME_CAMERA.y) < 0.15;
        if (isHome !== lastIsHome) {
          lastIsHome = isHome;
          props.onAltitude(isHome);
        }
      }
    };
    frameId = window.requestAnimationFrame(paint);

    const onLost = (event: Event) => {
      event.preventDefault();
    };
    const onRestored = () => {
      setContextKey((key) => key + 1);
    };
    sky.addEventListener('webglcontextlost', onLost);
    sky.addEventListener('webglcontextrestored', onRestored);
    // React hört auf das Mausrad nur passiv, hier darf die Seite nicht scrollen.
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const bounds = box.getBoundingClientRect();
      flightRef.current = null;
      cameraRef.current = zoomCamera(
        cameraRef.current,
        viewRef.current,
        { x: event.clientX - bounds.left, y: event.clientY - bounds.top },
        Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0016)),
      );
    };
    box.addEventListener('wheel', onWheel, { passive: false });

    return () => {
      window.cancelAnimationFrame(frameId);
      observer.disconnect();
      box.removeEventListener('wheel', onWheel);
      sky.removeEventListener('webglcontextlost', onLost);
      sky.removeEventListener('webglcontextrestored', onRestored);
      renderer.dispose();
    };
  }, [stars, regions, reduceMotion, contextKey]);

  function localPoint(event: ReactPointerEvent): ScreenPoint {
    const bounds = boxRef.current?.getBoundingClientRect();
    return {
      x: event.clientX - (bounds?.left ?? 0),
      y: event.clientY - (bounds?.top ?? 0),
    };
  }

  function handleDown(event: ReactPointerEvent<HTMLDivElement>): void {
    if (event.button > 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = localPoint(event);
    pointersRef.current.set(event.pointerId, point);
    flightRef.current = null;
    touchedAtRef.current = performance.now();
    inertiaRef.current = { x: 0, y: 0 };
    if (pointersRef.current.size === 1) {
      gestureRef.current = { moved: 0, hadPinch: false };
      trailRef.current = isDrawing ? [point] : [];
    } else {
      gestureRef.current.hadPinch = true;
      trailRef.current = [];
    }
  }

  function handleMove(event: ReactPointerEvent<HTMLDivElement>): void {
    const previous = pointersRef.current.get(event.pointerId);
    if (!previous) return;
    const point = localPoint(event);
    const dx = point.x - previous.x;
    const dy = point.y - previous.y;
    gestureRef.current.moved += Math.hypot(dx, dy);
    const other = [...pointersRef.current].find(
      ([id]) => id !== event.pointerId,
    )?.[1];
    pointersRef.current.set(event.pointerId, point);
    if (other) {
      const before = Math.hypot(previous.x - other.x, previous.y - other.y);
      const after = Math.hypot(point.x - other.x, point.y - other.y);
      const middle = {
        x: (point.x + other.x) / 2,
        y: (point.y + other.y) / 2,
      };
      cameraRef.current = zoomCamera(
        panCamera(cameraRef.current, viewRef.current, dx / 2, dy / 2),
        viewRef.current,
        middle,
        before > 0 ? after / before : 1,
      );
    } else if (isDrawing) {
      if (!gestureRef.current.hadPinch) trailRef.current.push(point);
    } else if (gestureRef.current.moved > TAP_SLOP_PX) {
      cameraRef.current = panCamera(cameraRef.current, viewRef.current, dx, dy);
      inertiaRef.current = {
        x: inertiaRef.current.x * 0.5 + dx * 0.5,
        y: inertiaRef.current.y * 0.5 + dy * 0.5,
      };
    }
  }

  function handleUp(event: ReactPointerEvent<HTMLDivElement>): void {
    const point = pointersRef.current.get(event.pointerId);
    pointersRef.current.delete(event.pointerId);
    if (!point || pointersRef.current.size > 0) return;
    const { moved, hadPinch } = gestureRef.current;
    if (reduceMotion || hadPinch) inertiaRef.current = { x: 0, y: 0 };
    if (hadPinch) return;
    if (isDrawing && moved > 60) {
      const found = routeAlongPath(
        stars,
        cameraRef.current,
        viewRef.current,
        trailRef.current,
      );
      trailRef.current = [];
      if (found.length > 1) {
        triggerHapticFeedback(18);
        const { width } = viewRef.current;
        const isWide = width >= WIDE_LAYOUT_PX;
        fly(
          frameCamera(
            found.flatMap((index) => stars[index] ?? []),
            viewRef.current,
            isWide
              ? { top: 110, bottom: 170, left: 500 }
              : { top: 130, bottom: 440, left: 0 },
          ),
        );
        onRoute(found);
      }
      return;
    }
    trailRef.current = [];
    if (moved > TAP_SLOP_PX) return;
    const now = performance.now();
    const lastTap = tapRef.current;
    if (
      lastTap &&
      now - lastTap.at < DOUBLE_TAP_MS &&
      Math.hypot(lastTap.point.x - point.x, lastTap.point.y - point.y) < 40
    ) {
      tapRef.current = null;
      fly(zoomCamera(cameraRef.current, viewRef.current, point, 2.6));
      return;
    }
    tapRef.current = { at: now, point };
    const picked = pickStar(
      stars,
      cameraRef.current,
      viewRef.current,
      point,
      cameraRef.current.z < 0.25 ? 44 : 30,
    );
    if (picked >= 0) triggerHapticFeedback(8);
    onPick(picked);
  }

  function handleKey(event: ReactKeyboardEvent<HTMLDivElement>): void {
    const view = viewRef.current;
    const center = { x: view.width / 2, y: view.height / 2 };
    const step = 70;
    const moves: Record<string, () => GalaxyCamera> = {
      ArrowLeft: () => panCamera(cameraRef.current, view, step, 0),
      ArrowRight: () => panCamera(cameraRef.current, view, -step, 0),
      ArrowUp: () => panCamera(cameraRef.current, view, 0, step),
      ArrowDown: () => panCamera(cameraRef.current, view, 0, -step),
      '+': () => zoomCamera(cameraRef.current, view, center, 1.35),
      '-': () => zoomCamera(cameraRef.current, view, center, 1 / 1.35),
    };
    const move = moves[event.key];
    if (move) {
      event.preventDefault();
      event.stopPropagation();
      flightRef.current = null;
      cameraRef.current = move();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      onPick(pickStar(stars, cameraRef.current, view, center, view.width));
    }
  }

  return (
    <div
      ref={boxRef}
      role="application"
      aria-label="Sternenkarte deiner Musik. Pfeiltasten bewegen, Plus und Minus zoomen, Enter wählt den Stern in der Mitte."
      tabIndex={0}
      onPointerDown={handleDown}
      onPointerMove={handleMove}
      onPointerUp={handleUp}
      onPointerCancel={handleUp}
      onKeyDown={handleKey}
      className="galaxy-stage__space"
      data-drawing={isDrawing}
    >
      <canvas key={contextKey} ref={skyRef} aria-hidden="true" />
      <div aria-hidden="true" className="galaxy-stage__layer">
        {regions.map((region) => (
          <span
            key={region.name}
            ref={(node) => {
              if (node) regionRefs.current.set(region.name, node);
              else regionRefs.current.delete(region.name);
            }}
            className="galaxy-region st-display"
          >
            {region.name}
          </span>
        ))}
      </div>
      <canvas ref={linesRef} aria-hidden="true" />
      <div aria-hidden="true" className="galaxy-stage__layer">
        {covers.map((index) => {
          const star = stars[index];
          if (!star) return null;
          return (
            <div
              key={star.id}
              ref={(node) => {
                if (node) coverRefs.current.set(index, node);
                else coverRefs.current.delete(index);
              }}
              className="galaxy-cover"
              data-active={index === selectedIndex || index === playingIndex}
            >
              <Cover
                title={star.title}
                subtitle={star.artist ?? undefined}
                src={
                  star.hasCover ? sonoraApi.getCoverUrl(star.id, '128') : null
                }
                size="fill"
                className="rounded-[20px]"
              />
              <span className="galaxy-cover__name">{star.title}</span>
            </div>
          );
        })}
      </div>
      <div ref={poleRef} aria-hidden="true" className="galaxy-poles">
        <span>Ruhig</span>
        <span>Wild</span>
      </div>
    </div>
  );
}
