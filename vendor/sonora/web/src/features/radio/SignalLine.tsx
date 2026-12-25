import type { MotionValue } from 'motion/react';
import { useReducedMotion } from 'motion/react';
import { useEffect, useRef } from 'react';
import { readPulse } from '../../studio/audio-pulse.js';
import { detuning } from './radio-helpers.js';

const STEP = 3;

/**
 * Das Signal als Linie: genau auf dem Sender eine klare Welle, die mit der
 * Musik wächst, dazwischen Rauschen.
 */
export function SignalLine({
  position,
  count,
  isPlaying,
}: {
  position: MotionValue<number>;
  count: number;
  isPlaying: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const reduceMotion = useReducedMotion() ?? false;

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return undefined;
    let frame = 0;
    let noise = detuning(position.get(), count);
    let width = 0;
    let height = 0;

    const draw = (time: number) => {
      const target = detuning(position.get(), count);
      noise = reduceMotion ? target : noise + (target - noise) * 0.16;
      const level = readPulse('--st-level');
      const swing = isPlaying ? 10 + level * 40 : 5;
      const t = reduceMotion ? 0 : time / 1000;
      context.clearRect(0, 0, width, height);
      context.beginPath();
      for (let x = 0; x <= width; x += STEP) {
        const u = x / width;
        const envelope = Math.sin(u * Math.PI);
        const wave =
          Math.sin(u * 13 + t * 2.6) * 0.65 + Math.sin(u * 29 - t * 3.7) * 0.35;
        const hiss = reduceMotion
          ? Math.sin(x * 12.9898) * Math.sin(x * 4.1)
          : Math.random() * 2 - 1;
        const y =
          height / 2 +
          envelope * (wave * swing * (1 - noise) + hiss * 38 * noise);
        if (x === 0) context.moveTo(x, y);
        else context.lineTo(x, y);
      }
      context.stroke();
    };
    const resize = () => {
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      context.scale(ratio, ratio);
      context.strokeStyle = '#ffffff';
      context.lineWidth = 2;
      context.lineJoin = 'round';
      draw(0);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);

    if (reduceMotion) {
      const stop = position.on('change', () => {
        draw(0);
      });
      return () => {
        stop();
        observer.disconnect();
      };
    }
    const loop = (time: number) => {
      frame = requestAnimationFrame(loop);
      if (!document.hidden && width > 0) draw(time);
    };
    frame = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [position, count, isPlaying, reduceMotion]);

  return <canvas ref={canvasRef} aria-hidden="true" className="rd-signal" />;
}
