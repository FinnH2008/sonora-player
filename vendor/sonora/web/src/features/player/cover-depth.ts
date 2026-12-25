import { type RefObject, useEffect } from 'react';
import { detectAudioPlatformCapabilities } from '../../player/effects-engine.js';

const MAX_TILT = 1;
/** So viel Neigung in Grad entspricht dem vollen Ausschlag. */
const FULL_TILT_DEG = 22;

function clamp(value: number): number {
  return Math.min(MAX_TILT, Math.max(-MAX_TILT, value));
}

/** Zeiger über dem Cover → −1 bis 1 je Achse, Mitte ist 0. */
export function pointerTilt(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number },
): { x: number; y: number } {
  if (rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };
  return {
    x: clamp(((clientX - rect.left) / rect.width) * 2 - 1),
    y: clamp(((clientY - rect.top) / rect.height) * 2 - 1),
  };
}

export interface TiltBase {
  beta: number;
  gamma: number;
}

/**
 * Neigung des Handys im Verhältnis zur Haltung. Die Ruhelage wandert langsam
 * mit, damit es im Sitzen wie im Liegen stimmt.
 */
export function deviceTilt(
  beta: number,
  gamma: number,
  base: TiltBase,
): { x: number; y: number; base: TiltBase } {
  const next = {
    beta: base.beta + (beta - base.beta) * 0.02,
    gamma: base.gamma + (gamma - base.gamma) * 0.02,
  };
  return {
    x: clamp((gamma - next.gamma) / FULL_TILT_DEG),
    y: clamp((beta - next.beta) / FULL_TILT_DEG),
    base: next,
  };
}

interface OrientationPermission {
  requestPermission: () => Promise<string>;
}

function orientationPermission(): OrientationPermission | null {
  const source: unknown =
    typeof window === 'undefined' || !('DeviceOrientationEvent' in window)
      ? null
      : window.DeviceOrientationEvent;
  return typeof source === 'function' && 'requestPermission' in source
    ? (source as unknown as OrientationPermission)
    : null;
}

/** iPhone und iPad geben den Neigungssensor erst nach einer Frage frei. */
export function needsTiltPermission(): boolean {
  return detectAudioPlatformCapabilities().isIosWebKit;
}

/** Muss direkt aus einem Fingertipp heraus aufgerufen werden. */
export async function askForTilt(): Promise<boolean> {
  const permission = orientationPermission();
  if (!permission) return true;
  try {
    return (await permission.requestPermission()) === 'granted';
  } catch {
    return false;
  }
}

/** Setzt --depth-x und --depth-y; die Tiefe selbst entsteht im CSS. */
export function useCoverDepth(
  ref: RefObject<HTMLElement | null>,
  options: { isEnabled: boolean; useMotion: boolean },
): void {
  const { isEnabled, useMotion } = options;
  useEffect(() => {
    const element = ref.current;
    if (!element || !isEnabled) return undefined;
    const target = { x: 0, y: 0 };
    const shown = { x: 0, y: 0 };
    let base: TiltBase | null = null;
    let frame = 0;

    const step = () => {
      shown.x += (target.x - shown.x) * 0.14;
      shown.y += (target.y - shown.y) * 0.14;
      element.style.setProperty('--depth-x', shown.x.toFixed(3));
      element.style.setProperty('--depth-y', shown.y.toFixed(3));
      const isMoving =
        Math.abs(target.x - shown.x) + Math.abs(target.y - shown.y) > 0.004;
      frame = isMoving ? requestAnimationFrame(step) : 0;
    };
    const aim = (x: number, y: number) => {
      target.x = x;
      target.y = y;
      if (frame === 0) frame = requestAnimationFrame(step);
    };

    const onPointer = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') return;
      const next = pointerTilt(
        event.clientX,
        event.clientY,
        element.getBoundingClientRect(),
      );
      aim(next.x, next.y);
    };
    const onLeave = () => {
      aim(0, 0);
    };
    const onOrientation = (event: DeviceOrientationEvent) => {
      if (event.beta === null || event.gamma === null) return;
      const next = deviceTilt(
        event.beta,
        event.gamma,
        base ?? { beta: event.beta, gamma: event.gamma },
      );
      base = next.base;
      aim(next.x, next.y);
    };
    // Nach jedem Neustart will iOS noch einmal einen Fingertipp sehen.
    const onTap = () => {
      void askForTilt();
    };

    element.addEventListener('pointermove', onPointer);
    element.addEventListener('pointerleave', onLeave);
    if (useMotion) {
      window.addEventListener('deviceorientation', onOrientation);
      if (needsTiltPermission()) {
        element.addEventListener('click', onTap, { once: true });
      }
    }
    return () => {
      cancelAnimationFrame(frame);
      element.removeEventListener('pointermove', onPointer);
      element.removeEventListener('pointerleave', onLeave);
      element.removeEventListener('click', onTap);
      window.removeEventListener('deviceorientation', onOrientation);
      element.style.removeProperty('--depth-x');
      element.style.removeProperty('--depth-y');
    };
  }, [isEnabled, ref, useMotion]);
}
