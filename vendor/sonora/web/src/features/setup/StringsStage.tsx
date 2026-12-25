import { useReducedMotion } from 'motion/react';
import { type Ref, useEffect, useImperativeHandle, useRef } from 'react';
import type { ThemeMode } from '../../design-system/theme.js';
import {
  advanceString,
  createString,
  isStringAtRest,
  pluckString,
  STRING_COUNT,
  type StringBand,
  stringBlur,
  stringHeight,
  stringOffset,
  stringsCrossed,
} from './strings-model.js';

export interface StringsStageHandle {
  /** Zupft eine Saite; ohne Angabe eine zufällige. */
  pluck: (index?: number, strength?: number) => void;
  /** Ein Akkord über alle sechs Saiten. */
  strum: () => void;
  /** Schnarren bei einem Fehler. */
  buzz: () => void;
}

export interface StringsStageProps {
  ref?: Ref<StringsStageHandle>;
  theme: ThemeMode;
  /** Wie viele Saiten von oben leuchten. */
  litCount: number;
  /** Lage der Saiten abhängig von der Fläche. */
  band: (width: number, height: number) => StringBand;
}

/** Elemente mit diesem Attribut zupfen nicht, wenn der Zeiger darüberfährt. */
export const MUTE_STRINGS = { 'data-strings-mute': 'true' } as const;

interface StringLook {
  thickness: number;
  frequency: number;
  damping: number;
  dark: string;
  light: string;
}

/** Oben umwickelte Bass-Saiten in Bronze, unten dünner blanker Stahl. */
const LOOKS: readonly StringLook[] = [
  {
    thickness: 3.4,
    frequency: 5.2,
    damping: 0.8,
    dark: '#b98549',
    light: '#8c5f2c',
  },
  {
    thickness: 2.8,
    frequency: 6.4,
    damping: 0.9,
    dark: '#c1935c',
    light: '#94693a',
  },
  {
    thickness: 2.3,
    frequency: 7.6,
    damping: 1.05,
    dark: '#c9a576',
    light: '#9a7650',
  },
  {
    thickness: 1.8,
    frequency: 9.1,
    damping: 1.2,
    dark: '#c3c6cc',
    light: '#7d828b',
  },
  {
    thickness: 1.4,
    frequency: 10.6,
    damping: 1.4,
    dark: '#d2d5da',
    light: '#747982',
  },
  {
    thickness: 1.1,
    frequency: 12.2,
    damping: 1.6,
    dark: '#e2e4e8',
    light: '#6b7079',
  },
];

const SEGMENTS = 64;
const MAX_FRAME_SECONDS = 0.05;

/**
 * Sechs Saiten quer durch das Bild. Tasten, Zeiger und Ereignisse zupfen sie;
 * sind sie verklungen, ruht die Zeichenschleife bis zum nächsten Anschlag.
 */
export function StringsStage({
  ref,
  theme,
  litCount,
  band,
}: StringsStageProps) {
  const reduceMotion = useReducedMotion() ?? false;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const actionsRef = useRef<StringsStageHandle | null>(null);
  const wakeRef = useRef<() => void>(() => undefined);
  const targetRef = useRef({ litCount, band, theme });
  targetRef.current = { litCount, band, theme };

  useImperativeHandle(ref, () => ({
    pluck: (index, strength) => actionsRef.current?.pluck(index, strength),
    strum: () => actionsRef.current?.strum(),
    buzz: () => actionsRef.current?.buzz(),
  }));

  useEffect(() => {
    wakeRef.current();
  }, [litCount, band, theme]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;

    const strings = LOOKS.map(() => createString());
    const glow = LOOKS.map(() => 0);
    const timers = new Set<number>();
    let width = 0;
    let height = 0;
    let current: StringBand | null = null;
    let frame = 0;
    let lastTime = 0;
    let lastPointerY: number | null = null;

    const draw = (time: number) => {
      const seconds = lastTime
        ? Math.min(MAX_FRAME_SECONDS, (time - lastTime) / 1000)
        : 1 / 60;
      lastTime = time;
      const target = targetRef.current;
      const goal = target.band(width, height);
      const ease = reduceMotion ? 1 : 1 - Math.exp(-seconds * 6);
      current ??= goal;
      current = {
        top: current.top + (goal.top - current.top) * ease,
        bottom: current.bottom + (goal.bottom - current.bottom) * ease,
      };
      let settled =
        Math.abs(goal.top - current.top) < 0.3 &&
        Math.abs(goal.bottom - current.bottom) < 0.3;

      const accent = getComputedStyle(canvas)
        .getPropertyValue('--st-accent')
        .trim();
      const gap = (current.bottom - current.top) / (STRING_COUNT - 1);
      const reach = Math.min(26, gap * 0.42);
      context.clearRect(0, 0, width, height);

      LOOKS.forEach((look, index) => {
        const string = strings[index];
        if (!string || !current) return;
        advanceString(string, seconds, look.frequency, look.damping);
        const lit = index < target.litCount ? 1 : 0;
        const level = (glow[index] ?? 0) + (lit - (glow[index] ?? 0)) * ease;
        glow[index] = level;
        if (Math.abs(level - lit) > 0.01 || !isStringAtRest(string)) {
          settled = false;
        }

        const y = stringHeight(index, current);
        const metal = target.theme === 'light' ? look.light : look.dark;
        const at = (step: number) => step / SEGMENTS;

        // Verwischte Fläche der Schwingung
        context.beginPath();
        for (let step = 0; step <= SEGMENTS; step += 1) {
          const blur = stringBlur(string, at(step)) * reach;
          context.lineTo(at(step) * width, y - blur);
        }
        for (let step = SEGMENTS; step >= 0; step -= 1) {
          const blur = stringBlur(string, at(step)) * reach;
          context.lineTo(at(step) * width, y + blur);
        }
        context.closePath();
        context.fillStyle = level > 0.5 ? accent : metal;
        context.globalAlpha = 0.12;
        context.fill();

        // Die Saite selbst, dazu ein Schatten und der Leuchtsaum
        const path = new Path2D();
        for (let step = 0; step <= SEGMENTS; step += 1) {
          path.lineTo(
            at(step) * width,
            y + stringOffset(string, at(step)) * reach,
          );
        }
        context.lineJoin = 'round';
        context.globalAlpha = target.theme === 'light' ? 0.1 : 0.4;
        context.strokeStyle = '#000000';
        context.lineWidth = look.thickness;
        context.save();
        context.translate(0, look.thickness * 1.6);
        context.stroke(path);
        context.restore();

        context.globalAlpha = 0.55 + level * 0.1;
        context.strokeStyle = metal;
        context.stroke(path);
        if (level > 0.01) {
          context.strokeStyle = accent;
          context.globalAlpha = level * 0.16;
          context.lineWidth = look.thickness + 9;
          context.stroke(path);
          context.globalAlpha = level;
          context.lineWidth = look.thickness;
          context.stroke(path);
        }
        // Lichtkante auf dem Metall
        context.globalAlpha = 0.35;
        context.strokeStyle = '#ffffff';
        context.lineWidth = Math.max(0.5, look.thickness * 0.22);
        context.save();
        context.translate(0, -look.thickness * 0.24);
        context.stroke(path);
        context.restore();
      });
      context.globalAlpha = 1;

      if (settled) {
        frame = 0;
        lastTime = 0;
      } else {
        frame = requestAnimationFrame(draw);
      }
    };

    const wake = () => {
      if (frame === 0) frame = requestAnimationFrame(draw);
    };
    wakeRef.current = wake;

    const pluckAt = (index: number, position: number, strength: number) => {
      const string = strings[index];
      if (!string || reduceMotion) return;
      pluckString(string, position, strength);
      wake();
    };
    const later = (callback: () => void, delayMs: number) => {
      const timer = window.setTimeout(() => {
        timers.delete(timer);
        callback();
      }, delayMs);
      timers.add(timer);
    };

    actionsRef.current = {
      pluck: (
        index = Math.floor(Math.random() * STRING_COUNT),
        strength = 0.55,
      ) => {
        pluckAt(index, 0.15 + Math.random() * 0.7, strength);
      },
      strum: () => {
        strings.forEach((_, index) => {
          later(() => {
            pluckAt(index, 0.32, 1);
          }, index * 46);
        });
      },
      buzz: () => {
        for (let round = 0; round < 4; round += 1) {
          later(() => {
            strings.forEach((_, index) => {
              pluckAt(index, 0.86, (round + index) % 2 === 0 ? 0.55 : -0.55);
            });
          }, round * 55);
        }
      },
    };

    const resize = () => {
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      current = null;
      wake();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);

    const onPointerMove = (event: PointerEvent) => {
      const y = event.clientY - canvas.getBoundingClientRect().top;
      const previous = lastPointerY;
      lastPointerY = y;
      const overPanel =
        event.target instanceof Element &&
        event.target.closest('[data-strings-mute]') !== null;
      if (previous === null || overPanel || !current || width === 0) return;
      const strength = Math.min(0.9, 0.25 + Math.abs(y - previous) / 90);
      for (const index of stringsCrossed(previous, y, current)) {
        pluckAt(index, event.clientX / width, strength);
      }
    };
    window.addEventListener('pointermove', onPointerMove, { passive: true });

    // Ab und zu klingt eine Saite von selbst an, damit das Bild nie einfriert.
    const idle = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        actionsRef.current?.pluck(undefined, 0.22);
      }
    }, 3400);

    if (!reduceMotion) later(() => actionsRef.current?.strum(), 260);

    return () => {
      cancelAnimationFrame(frame);
      window.clearInterval(idle);
      for (const timer of timers) window.clearTimeout(timer);
      observer.disconnect();
      window.removeEventListener('pointermove', onPointerMove);
      actionsRef.current = null;
      wakeRef.current = () => undefined;
    };
  }, [reduceMotion]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 top-0 h-[100dvh] w-full lg:fixed"
    />
  );
}
