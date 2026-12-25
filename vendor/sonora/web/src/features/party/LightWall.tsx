import { useReducedMotion } from 'motion/react';
import {
  type Ref,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
} from 'react';
import { encodeQrMatrix } from '../../design-system/qrcode.js';
import { readPulse, syntheticBreath } from '../../studio/audio-pulse.js';
import {
  ART_SCALE,
  cellNoise,
  cellProgress,
  codeGrid,
  DEFAULT_GRID,
  gradientGrid,
  hexToRgb,
  lightUp,
  MORPH_MS,
  type Rgb,
  weaveCode,
} from './light-wall.js';
import { createWallPainter } from './wall-painter.js';

export interface LightWallHandle {
  /** Eine Lichtwelle in der Farbe einer Person, Start in Anteilen 0–1. */
  ripple: (color: string, x?: number, y?: number) => void;
}

interface Ripple {
  color: Rgb;
  x: number;
  y: number;
  startedAt: number;
}

const RIPPLE_MS = 1500;
const COVER_FADE_MS = 1100;
/** Ruhige Phasen brauchen keine volle Bildrate, das schont den Akku. */
const CALM_FRAME_MS = 32;

/** Cover oder Farbverlauf, auf Wandgröße gebracht und mit dem Code verwebt. */
function paintCode(
  grid: { size: number; dark: Uint8Array },
  image: HTMLImageElement | null,
  colorA: string,
  colorB: string,
): HTMLCanvasElement | null {
  const side = grid.size * ART_SCALE;
  const canvas = document.createElement('canvas');
  canvas.width = side;
  canvas.height = side;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  if (image) {
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, 0, 0, side, side);
  } else {
    const gradient = context.createLinearGradient(0, 0, side, side);
    gradient.addColorStop(0, colorA);
    gradient.addColorStop(1, colorB);
    context.fillStyle = gradient;
    context.fillRect(0, 0, side, side);
  }
  const { data } = context.getImageData(0, 0, side, side);
  context.putImageData(new ImageData(weaveCode(data, grid), side, side), 0, 0);
  return canvas;
}

/**
 * Die Lichtwand der Party: Aus vielen Lichtpunkten entsteht das Cover, das im
 * Takt atmet. Zum Einladen bauen sich dieselben Punkte zum QR-Code um, durch
 * den das Cover scharf hindurchscheint.
 */
export function LightWall({
  code,
  showCode,
  coverSrc,
  colorA,
  colorB,
  isPlaying,
  label,
  className = '',
  ref,
}: {
  /** Inhalt des QR-Codes; ohne ihn bleibt die Wand reines Licht. */
  code: string | null;
  showCode: boolean;
  coverSrc: string | null;
  colorA: string;
  colorB: string;
  isPlaying: boolean;
  label: string;
  className?: string;
  ref?: Ref<LightWallHandle>;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const reduceMotion = useReducedMotion() ?? false;
  const grid = useMemo(
    () => (code ? codeGrid(encodeQrMatrix(code, 'Q')) : null),
    [code],
  );
  const size = grid?.size ?? DEFAULT_GRID;

  const ripplesRef = useRef<Ripple[]>([]);
  const colorsRef = useRef<{
    from: Uint8Array;
    to: Uint8Array;
    startedAt: number;
  } | null>(null);
  const codeRef = useRef<{
    from: HTMLCanvasElement;
    to: HTMLCanvasElement;
  } | null>(null);
  const morphRef = useRef({ value: 0, target: 0 });
  const wakeRef = useRef<() => void>(() => {});
  const isPlayingRef = useRef(isPlaying);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
    wakeRef.current();
  }, [isPlaying]);

  useEffect(() => {
    const target = showCode && grid ? 1 : 0;
    morphRef.current.target = target;
    if (reduceMotion) morphRef.current.value = target;
    wakeRef.current();
  }, [showCode, grid, reduceMotion]);

  // Farben: erst der Verlauf, dann das auf die Wand verkleinerte Cover.
  useEffect(() => {
    let isGone = false;
    const swap = (next: Uint8Array, image: HTMLImageElement | null) => {
      const woven = grid ? paintCode(grid, image, colorA, colorB) : null;
      const before = codeRef.current?.to;
      codeRef.current = woven
        ? { from: before?.width === woven.width ? before : woven, to: woven }
        : null;
      const previous = colorsRef.current?.to;
      colorsRef.current = {
        from: previous?.length === next.length ? previous : next,
        to: next,
        startedAt: performance.now(),
      };
      wakeRef.current();
    };
    const fallback = gradientGrid(size, hexToRgb(colorA), hexToRgb(colorB));
    if (!coverSrc) {
      swap(fallback, null);
      return undefined;
    }
    if (colorsRef.current?.to.length !== fallback.length) swap(fallback, null);
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => {
      if (isGone) return;
      const small = document.createElement('canvas');
      small.width = size;
      small.height = size;
      const context = small.getContext('2d', { willReadFrequently: true });
      if (!context) return;
      context.imageSmoothingQuality = 'high';
      context.drawImage(image, 0, 0, size, size);
      const { data } = context.getImageData(0, 0, size, size);
      const next = new Uint8Array(size * size * 3);
      for (let i = 0; i < size * size; i += 1) {
        for (let c = 0; c < 3; c += 1) {
          next[i * 3 + c] = data[i * 4 + c] ?? 0;
        }
      }
      swap(lightUp(next), image);
    };
    image.onerror = () => {
      if (!isGone) swap(fallback, null);
    };
    image.src = coverSrc;
    return () => {
      isGone = true;
    };
  }, [coverSrc, colorA, colorB, size, grid]);

  useImperativeHandle(
    ref,
    () => ({
      ripple: (color, x = 0.5, y = 0.5) => {
        if (reduceMotion) return;
        ripplesRef.current = [
          ...ripplesRef.current.slice(-4),
          { color: hexToRgb(color), x, y, startedAt: performance.now() },
        ];
        wakeRef.current();
      },
    }),
    [reduceMotion],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const painter = createWallPainter(canvas, size, () => {
      wakeRef.current();
    });
    if (!painter) return undefined;
    // Einmal gerechnet statt in jedem Bild neu.
    const middle = (size - 1) / 2;
    const reach = Math.hypot(middle, middle);
    const distances = new Float32Array(size * size);
    const noises = new Float32Array(size * size);
    for (let index = 0; index < size * size; index += 1) {
      distances[index] =
        Math.hypot((index % size) - middle, Math.floor(index / size) - middle) /
        reach;
      noises[index] = cellNoise(index);
    }
    const cells = new Uint8ClampedArray(size * size * 4);
    const solid = new Uint8ClampedArray(size * size);
    const blend = new Uint8ClampedArray(size * size);
    let shownCode: typeof codeRef.current = null;
    let width = 0;
    let frame = 0;
    let isRunning = false;
    let drawnAt = 0;
    let lastTime = performance.now();
    let swell = 0;

    const draw = (time: number) => {
      const colors = colorsRef.current;
      if (!colors || width === 0) return;
      const code = codeRef.current;
      if (code && code !== shownCode) {
        painter.setCode(code.from, code.to);
        shownCode = code;
      }
      const morph = code ? morphRef.current.value : 0;
      const seconds = reduceMotion ? 0 : time / 1000;
      const measured = readPulse('--st-level');
      const breath = syntheticBreath(time);
      const level = !isPlayingRef.current
        ? 0.12
        : measured > 0.02
          ? measured
          : 0.3 + breath.level * 0.8;
      const beat =
        isPlayingRef.current && measured > 0.02
          ? readPulse('--st-beat')
          : breath.beat;
      swell += ((isPlayingRef.current ? 1 : 0.35) - swell) * 0.06;
      const fade = reduceMotion
        ? 1
        : Math.min(1, (time - colors.startedAt) / COVER_FADE_MS);

      for (let y = 0; y < size; y += 1) {
        for (let x = 0; x < size; x += 1) {
          const index = y * size + x;
          const distance = distances[index] ?? 0;
          const noise = noises[index] ?? 0;
          const p = cellProgress(morph, distance, noise);

          // Licht: Cover-Farbe, darüber laufen Wellen aus der Mitte.
          const mix = cellProgress(fade, (x + y) / (2 * size), noise);
          const wave =
            Math.sin(distance * 15 - seconds * 3.4) * 0.5 +
            Math.sin(x * 0.34 + seconds * 1.3) *
              Math.cos(y * 0.29 - seconds * 1.1) *
              0.5;
          const glow =
            0.72 +
            wave * (0.2 + level * 0.5) * swell +
            beat * 0.3 * (1 - distance);
          let r = 0;
          let g = 0;
          let b = 0;
          const at = index * 3;
          const lit = Math.max(0.16, glow);
          for (let c = 0; c < 3; c += 1) {
            const old = colors.from[at + c] ?? 0;
            const now = colors.to[at + c] ?? 0;
            const value = Math.min(255, (old + (now - old) * mix) * lit + 10);
            if (c === 0) r = value;
            else if (c === 1) g = value;
            else b = value;
          }
          let scale = 0.5 + Math.min(1.1, lit) * 0.36;

          let spark = 0;
          for (const ripple of ripplesRef.current) {
            const age = (time - ripple.startedAt) / RIPPLE_MS;
            if (age < 0 || age > 1) continue;
            const radius = age * size * 1.25;
            const offset = Math.abs(
              Math.hypot(x - ripple.x * size, y - ripple.y * size) - radius,
            );
            const strength = Math.max(0, 1 - offset / 3.2) * (1 - age);
            if (strength <= 0) continue;
            spark = Math.max(spark, strength);
            const [rr, rg, rb] = ripple.color;
            r += (rr - r) * strength;
            g += (rg - g) * strength;
            b += (rb - b) * strength;
          }
          scale = Math.min(0.96, scale + spark * 0.3);

          if (p > 0) {
            // Im fertigen Code füllt jeder Punkt sein Feld mit dem Bild.
            scale = scale + (1 - scale) * p - Math.sin(p * Math.PI) * 0.42;
          }
          cells[index * 4] = r;
          cells[index * 4 + 1] = g;
          cells[index * 4 + 2] = b;
          cells[index * 4 + 3] = scale * 255;
          solid[index] = p * 255;
          blend[index] = mix * 255;
        }
      }
      painter.paint(cells, solid, blend);
    };

    const loop = (time: number) => {
      const { value, target } = morphRef.current;
      const elapsed = Math.min(64, time - lastTime);
      lastTime = time;
      if (value !== target) {
        const step = elapsed / MORPH_MS;
        morphRef.current.value =
          target > value
            ? Math.min(target, value + step)
            : Math.max(target, value - step);
      }
      ripplesRef.current = ripplesRef.current.filter(
        (ripple) => time - ripple.startedAt < RIPPLE_MS,
      );
      const isMorphing = morphRef.current.value !== target;
      const isFading =
        time - (colorsRef.current?.startedAt ?? 0) < COVER_FADE_MS;
      const isBusy = isMorphing || isFading || ripplesRef.current.length > 0;
      if (!document.hidden && (isBusy || time - drawnAt >= CALM_FRAME_MS)) {
        drawnAt = time;
        draw(time);
      }
      // Der fertige Code steht still, dann ruht auch die Schleife.
      if (!isBusy && morphRef.current.value === 1 && target === 1) {
        draw(time);
        isRunning = false;
        return;
      }
      frame = requestAnimationFrame(loop);
    };
    const wake = () => {
      if (reduceMotion) {
        draw(performance.now());
        return;
      }
      if (isRunning) return;
      isRunning = true;
      lastTime = performance.now();
      frame = requestAnimationFrame(loop);
    };
    wakeRef.current = wake;

    const observer = new ResizeObserver(() => {
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      width = Math.round(canvas.clientWidth * ratio);
      canvas.width = width;
      canvas.height = width;
      draw(performance.now());
      wake();
    });
    observer.observe(canvas);
    return () => {
      wakeRef.current = () => {};
      cancelAnimationFrame(frame);
      observer.disconnect();
      painter.dispose();
    };
  }, [size, reduceMotion]);

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={label}
      data-wall={showCode && grid ? 'code' : 'light'}
      className={`party-wall ${className}`.trim()}
    />
  );
}
