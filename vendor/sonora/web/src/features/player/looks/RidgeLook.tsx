import './looks.css';
import { useReducedMotion } from 'motion/react';
import { useEffect, useRef } from 'react';
import { glowColor, ridgeProfile } from './look-model.js';

const ROWS = 21;
const POINTS = 65;
/** Alle so viele Millisekunden wandert eine Bergkette einen Schritt weiter. */
const STEP_MS = 62;

/** Ruhige Hügel, wenn kein Klangsignal da ist. */
function idleRidge(time: number, isPlaying: boolean): number[] {
  const height = isPlaying ? 0.3 : 0.1;
  return Array.from({ length: POINTS }, (_, index) => {
    const x = (index / (POINTS - 1)) * 2 - 1;
    const wave =
      0.5 +
      0.3 * Math.sin(x * 7 + time / 900) +
      0.2 * Math.sin(x * 15 - time / 620);
    return Math.max(0, wave) * height * Math.cos((x * Math.PI) / 2) ** 2;
  });
}

/**
 * Spektrum als Klanggebirge: Vorn entsteht jeden Augenblick eine neue Kette
 * aus dem, was man hört, und zieht nach hinten in die Ferne. Mit dem Finger
 * schwenkt man den Blick.
 */
export function RidgeLook({
  title,
  isPlaying,
  sampleSpectrumBars,
  colorNear,
  colorFar,
}: {
  title: string;
  isPlaying: boolean;
  sampleSpectrumBars: (barCount?: number) => Float32Array;
  colorNear: string;
  colorFar: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rowsRef = useRef<number[][]>([]);
  const view = useRef({ pan: 0, target: 0 });
  const reduceMotion = useReducedMotion() ?? false;

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return undefined;
    const peakColor = glowColor(colorNear);
    const farColor = glowColor(colorFar, 0.4);
    let frame = 0;
    let width = 0;
    let height = 0;
    let lastStep = 0;
    let quiet = 0;
    const live = new Array<number>(POINTS).fill(0);
    if (rowsRef.current.length === 0) {
      rowsRef.current = Array.from({ length: ROWS }, (_, row) =>
        idleRidge(row * 260, true),
      );
    }

    const draw = (phase: number) => {
      const rows = rowsRef.current;
      const pan = view.current.pan;
      ctx.clearRect(0, 0, width, height);
      ctx.lineJoin = 'round';
      for (let row = rows.length - 1; row >= -1; row -= 1) {
        const values = row < 0 ? live : (rows[row] ?? live);
        const depth = row < 0 ? 0 : Math.min(1, (row + phase) / (ROWS - 1));
        const near = (1 - depth) ** 1.7;
        const base = height * (0.36 + 0.6 * near);
        const span = width * (0.5 + 0.5 * near);
        const left = (width - span) / 2 + pan * width * 0.34 * (1 - near);
        const lift = height * (0.34 + 0.46 * near);
        const outline = new Path2D();
        for (let index = 0; index < POINTS; index += 1) {
          const x = left + (index / (POINTS - 1)) * span;
          const y = base - (values[index] ?? 0) * lift;
          if (index === 0) outline.moveTo(x, y);
          else outline.lineTo(x, y);
        }
        // Vordere Ketten verdecken hintere, der Hintergrund bleibt frei.
        const mountain = new Path2D(outline);
        mountain.lineTo(left + span, base + 3);
        mountain.lineTo(left, base + 3);
        mountain.closePath();
        ctx.globalCompositeOperation = 'destination-out';
        ctx.globalAlpha = 1;
        ctx.fillStyle = '#000';
        ctx.fill(mountain);
        ctx.globalCompositeOperation = 'source-over';
        if (row < 7) {
          const glow = ctx.createLinearGradient(0, base - lift, 0, base);
          glow.addColorStop(0, peakColor);
          glow.addColorStop(1, 'transparent');
          ctx.globalAlpha = 0.14 + near * 0.4;
          ctx.fillStyle = glow;
          ctx.fill(mountain);
        }
        ctx.globalAlpha = Math.min(1, 0.25 + near * 0.9) * (1 - depth ** 6);
        ctx.strokeStyle =
          row < 0 ? '#ffffff' : depth < 0.4 ? peakColor : farColor;
        ctx.lineWidth = row < 0 ? 2.6 : 0.8 + near * 1.1;
        ctx.stroke(outline);
      }
      ctx.globalAlpha = 1;
    };

    const resize = () => {
      const ratio = Math.min(1.5, window.devicePixelRatio || 1);
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      draw(0);
    };
    resize();
    const observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(resize);
    observer?.observe(canvas);

    if (!reduceMotion) {
      const tick = (now: number) => {
        frame = requestAnimationFrame(tick);
        if (document.hidden) return;
        const bars = sampleSpectrumBars(48);
        let energy = 0;
        for (const value of bars) energy = Math.max(energy, value);
        quiet = isPlaying && energy > 0.012 ? 0 : quiet + 1;
        const next =
          quiet > 30 ? idleRidge(now, isPlaying) : ridgeProfile(bars, POINTS);
        for (let index = 0; index < POINTS; index += 1) {
          const target = next[index] ?? 0;
          const value = live[index] ?? 0;
          live[index] =
            value + (target - value) * (target > value ? 0.5 : 0.14);
        }
        const step = isPlaying ? STEP_MS : STEP_MS * 3;
        if (now - lastStep > step) {
          lastStep = now;
          rowsRef.current = [[...live], ...rowsRef.current].slice(0, ROWS);
        }
        view.current.pan += (view.current.target - view.current.pan) * 0.08;
        draw((now - lastStep) / step);
      };
      frame = requestAnimationFrame(tick);
    }
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, [colorFar, colorNear, isPlaying, reduceMotion, sampleSpectrumBars]);

  return (
    <div className="ridge">
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={`Klanggebirge aus ${title}`}
        onPointerMove={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          view.current.target =
            ((event.clientX - rect.left) / rect.width) * 2 - 1;
        }}
        onPointerLeave={() => {
          view.current.target = 0;
        }}
      />
    </div>
  );
}
