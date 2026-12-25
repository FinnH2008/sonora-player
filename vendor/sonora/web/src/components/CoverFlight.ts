import { type RefCallback, useCallback } from 'react';
import { MOTION } from './MotionPrimitives.js';

/* ==========================================================================
   Cover-Flug — ein eigener FLIP-Übergang für gemeinsame Elemente.
   Beim Antippen eines Covers merken wir Position und Inhalt; sobald das Ziel
   (z. B. das große Cover der Album-Ansicht) erscheint, fliegt eine Kopie von
   der alten an die neue Stelle. Nur transform/opacity, keine Layout-Arbeit
   pro Frame, und bei „Bewegung reduzieren“ wird nichts animiert.
   ========================================================================== */

interface PendingFlight {
  key: string;
  rect: DOMRect;
  ghost: HTMLElement;
  /** Eckenrundung am Startpunkt in px. */
  radius: number;
  startedAt: number;
}

let pendingFlight: PendingFlight | null = null;

/** Flug vom Cover der Studio-Leiste zur Bühne des Vollbildplayers. */
export const PLAYER_COVER_FLIGHT = 'player-cover';

/** Rückflug vom Vollbildplayer in die Studio-Leiste. */
export const DOCK_COVER_FLIGHT = 'dock-cover';

/** Wie lange ein gestarteter Flug auf sein Ziel wartet. */
export const COVER_FLIGHT_MAX_WAIT_MS = 1200;
const FLIGHT_DURATION_MS = 460;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function readRadius(element: HTMLElement): number {
  const value = Number.parseFloat(getComputedStyle(element).borderRadius);
  return Number.isFinite(value) ? value : 0;
}

/**
 * Merkt sich das angetippte Cover als Startpunkt.
 * `source` darf das Cover selbst oder ein Element sein, das es enthält.
 */
export function launchCoverFlight(key: string, source: Element | null): void {
  if (!source || prefersReducedMotion()) {
    pendingFlight = null;
    return;
  }
  const cover =
    source.classList.contains('sn-cover') || source.hasAttribute('data-flight')
      ? source
      : (source.querySelector('[data-flight]') ??
        source.querySelector('.sn-cover'));
  if (!(cover instanceof HTMLElement)) {
    pendingFlight = null;
    return;
  }
  const rect = cover.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) {
    pendingFlight = null;
    return;
  }
  const ghost = cover.cloneNode(true);
  if (!(ghost instanceof HTMLElement)) return;
  pendingFlight = {
    key,
    rect,
    ghost,
    radius: readRadius(cover),
    startedAt: performance.now(),
  };
}

/** Verwirft einen noch nicht gelandeten Flug (z. B. bei Abbruch). */
export function cancelCoverFlight(): void {
  pendingFlight = null;
}

/** Schlüssel des wartenden Flugs, solange er nicht abgelaufen ist. */
export function peekCoverFlightKey(): string | null {
  if (!pendingFlight) return null;
  if (performance.now() - pendingFlight.startedAt > COVER_FLIGHT_MAX_WAIT_MS) {
    pendingFlight = null;
    return null;
  }
  return pendingFlight.key;
}

function flyGhostTo(target: HTMLElement, flight: PendingFlight): () => void {
  const to = target.getBoundingClientRect();
  if (to.width === 0 || to.height === 0) return () => undefined;
  const from = flight.rect;

  const ghost = flight.ghost;
  ghost.setAttribute('aria-hidden', 'true');
  ghost.removeAttribute('role');
  // Die Kopie bekommt die größere der beiden Flächen, damit das Bild in
  // beiden Richtungen scharf bleibt und nur verkleinert wird.
  const base = to.width >= from.width ? to : from;
  Object.assign(ghost.style, {
    position: 'fixed',
    left: `${String(base.left)}px`,
    top: `${String(base.top)}px`,
    width: `${String(base.width)}px`,
    height: `${String(base.height)}px`,
    maxWidth: 'none',
    maxHeight: 'none',
    opacity: '1',
    margin: '0',
    zIndex: '90', // über Vollbildplayer (70), unter Toasts (95)
    pointerEvents: 'none',
    transformOrigin: '0 0',
    willChange: 'transform',
  });
  document.body.appendChild(ghost);
  target.style.opacity = '0';

  const frameFor = (rect: DOMRect, radius: number): Keyframe => {
    const sx = rect.width / base.width;
    const sy = rect.height / base.height;
    return {
      transform: `translate(${String(rect.left - base.left)}px, ${String(rect.top - base.top)}px) scale(${String(sx)}, ${String(sy)})`,
      borderRadius: `${String(radius / sx)}px`,
    };
  };
  const [x1, y1, x2, y2] = MOTION.easeGlide;
  const animation = ghost.animate(
    [frameFor(from, flight.radius), frameFor(to, readRadius(target))],
    {
      duration: FLIGHT_DURATION_MS,
      easing: `cubic-bezier(${String(x1)}, ${String(y1)}, ${String(x2)}, ${String(y2)})`,
      fill: 'both',
    },
  );

  let landed = false;
  const land = () => {
    if (landed) return;
    landed = true;
    target.style.opacity = '';
    ghost.remove();
  };
  animation.addEventListener('finish', land);
  animation.addEventListener('cancel', land);
  return () => {
    animation.cancel();
    land();
  };
}

/** Landet einen wartenden Flug auf einem Element, das schon im DOM steht. */
export function landCoverFlight(
  key: string,
  target: HTMLElement | null,
): (() => void) | undefined {
  const flight = pendingFlight;
  if (!target || !flight || flight.key !== key) return undefined;
  pendingFlight = null;
  if (performance.now() - flight.startedAt > COVER_FLIGHT_MAX_WAIT_MS) {
    return undefined;
  }
  return flyGhostTo(target, flight);
}

/**
 * Ziel eines Cover-Flugs als Callback-Ref: greift auch dann, wenn das Ziel
 * erst nach einem Seitenwechsel in den DOM kommt. Das Element bleibt
 * unsichtbar, bis die Kopie gelandet ist, und erscheint dann ohne Sprung.
 */
export function useCoverFlightTarget<T extends HTMLElement>(
  key: string | null,
): RefCallback<T> {
  return useCallback(
    (target: T | null) => (key ? landCoverFlight(key, target) : undefined),
    [key],
  );
}
