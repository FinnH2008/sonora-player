import {
  clampNumberToRange,
  TEN_BAND_EQ_FREQUENCIES,
  type TenBandEqState,
} from '@sonora/core';
import { useReducedMotion } from 'motion/react';
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  computeEqFrequencyResponseCurve,
  type ResolvedAudioGraphSpec,
} from '../../player/effects-engine.js';

/* ==========================================================================
   Klangbühne — Live-Spektrum der laufenden Musik, darüber die gesamte
   Frequenzkurve (Klangprofil + 10-Band-EQ) mit zehn ziehbaren Punkten.
   Die Kurve gleitet bei jedem Profilwechsel federnd in die neue Form;
   gezeichnet wird pro Frame direkt in den DOM, ohne React-Renders.
   ========================================================================== */

/** Darstellbarer Pegelbereich der Bühne in dB. */
export const STAGE_DB_RANGE = { min: -15, max: 15 } as const;
const BAND_DB_LIMIT = 12;
const CURVE_POINTS = 64;
const SPECTRUM_BARS = 40;
const FREQ_MIN = 20;
const FREQ_MAX = 20000;
const PAD = { top: 30, right: 14, bottom: 22, left: 14 } as const;
const FREQ_TICKS: readonly { hz: number; label: string }[] = [
  { hz: 32, label: '32' },
  { hz: 125, label: '125' },
  { hz: 500, label: '500' },
  { hz: 2000, label: '2k' },
  { hz: 8000, label: '8k' },
];

/** Logarithmische Position einer Frequenz (20 Hz → 0, 20 kHz → 1). */
export function frequencyToNorm(freqHz: number): number {
  const minLog = Math.log10(FREQ_MIN);
  const maxLog = Math.log10(FREQ_MAX);
  const clamped = clampNumberToRange(freqHz, FREQ_MIN, FREQ_MAX, 1000);
  return (Math.log10(clamped) - minLog) / (maxLog - minLog);
}

/** dB → 0..1 von oben (+15 dB) nach unten (−15 dB). */
export function dbToNorm(db: number): number {
  const clamped = clampNumberToRange(
    db,
    STAGE_DB_RANGE.min,
    STAGE_DB_RANGE.max,
    0,
  );
  return (
    (STAGE_DB_RANGE.max - clamped) / (STAGE_DB_RANGE.max - STAGE_DB_RANGE.min)
  );
}

export function normToDb(norm: number): number {
  const clamped = clampNumberToRange(norm, 0, 1, 0.5);
  return (
    STAGE_DB_RANGE.max - clamped * (STAGE_DB_RANGE.max - STAGE_DB_RANGE.min)
  );
}

/**
 * Neuer Bandpegel, damit die Gesamtkurve an der Bandmitte möglichst auf
 * `targetDb` liegt: der Beitrag der übrigen Glieder bleibt erhalten.
 */
export function resolveBandGainForTarget(params: {
  targetDb: number;
  combinedDbAtBand: number;
  currentBandDb: number;
}): number {
  const baseline = params.combinedDbAtBand - params.currentBandDb;
  const next = params.targetDb - baseline;
  return (
    Math.round(clampNumberToRange(next, -BAND_DB_LIMIT, BAND_DB_LIMIT, 0) * 2) /
    2
  );
}

/** Gesamtpegel in dB an beliebigen Frequenzen (Profil + 10-Band-EQ). */
export function sampleCombinedResponseDb(
  spec: ResolvedAudioGraphSpec,
  tenBandEq: TenBandEqState,
): Float64Array {
  const curve = computeEqFrequencyResponseCurve(
    { ...spec, tenBandEq },
    CURVE_POINTS,
  );
  return Float64Array.from(curve, (point) => point.gainDb);
}

function interpolateDbAt(curveDb: Float64Array, norm: number): number {
  const pos = clampNumberToRange(norm, 0, 1, 0) * (curveDb.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(curveDb.length - 1, lo + 1);
  const t = pos - lo;
  return (curveDb[lo] ?? 0) * (1 - t) + (curveDb[hi] ?? 0) * t;
}

function stageGeometry(width: number, height: number) {
  const plotW = Math.max(1, width - PAD.left - PAD.right);
  const plotH = Math.max(1, height - PAD.top - PAD.bottom);
  return {
    plotW,
    plotH,
    xAt: (norm: number) => PAD.left + norm * plotW,
    yAt: (db: number) => PAD.top + dbToNorm(db) * plotH,
  };
}

function formatDb(db: number): string {
  const rounded = Math.round(db * 2) / 2;
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(1).replace('.', ',')} dB`;
}

function formatHz(hz: number): string {
  return hz >= 1000 ? `${String(hz / 1000)} kHz` : `${String(hz)} Hz`;
}

export interface EqCurveStageProps {
  spec: ResolvedAudioGraphSpec;
  tenBandEq: TenBandEqState;
  isPlaying: boolean;
  isBypassed: boolean;
  profileLabel: string;
  /** Farbe von Kurve und Spektrum. */
  tint: string;
  sampleSpectrumBars: (barCount?: number) => Float32Array;
  onSetBand: (bandIndex: number, gainDb: number) => void;
}

export function EqCurveStage({
  spec,
  tenBandEq,
  isPlaying,
  isBypassed,
  profileLabel,
  tint,
  sampleSpectrumBars,
  onSetBand,
}: EqCurveStageProps) {
  const prefersReducedMotion = useReducedMotion() ?? false;
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const linePathRef = useRef<SVGPathElement | null>(null);
  const areaPathRef = useRef<SVGPathElement | null>(null);
  const handleRefs = useRef<(SVGGElement | null)[]>([]);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [activeBand, setActiveBand] = useState<number | null>(null);

  const targetDb = sampleCombinedResponseDb(spec, tenBandEq);
  const targetKey = targetDb.join(',');
  const targetRef = useRef(targetDb);
  useEffect(() => {
    targetRef.current = targetDb;
  });
  const shownRef = useRef<Float64Array | null>(null);
  const velocityRef = useRef<Float64Array>(new Float64Array(CURVE_POINTS));
  const isEffective = !isBypassed;

  // Größe beobachten — Kurve und Spektrum zeichnen in echten Pixeln.
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return undefined;
    const measure = () => {
      const rect = wrap.getBoundingClientRect();
      setSize((prev) =>
        Math.abs(prev.width - rect.width) < 0.5 &&
        Math.abs(prev.height - rect.height) < 0.5
          ? prev
          : { width: rect.width, height: rect.height },
      );
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(wrap);
    return () => {
      observer.disconnect();
    };
  }, []);

  const { plotW, plotH, xAt, yAt } = stageGeometry(size.width, size.height);

  // Kurve federnd an das Ziel heranführen (eigene Feder, kritisch gedämpft).
  useEffect(() => {
    if (size.width === 0) return undefined;
    const geo = stageGeometry(size.width, size.height);
    let rafId = 0;
    let last = performance.now();

    const paint = (shown: Float64Array) => {
      let line = '';
      for (let i = 0; i < shown.length; i += 1) {
        const x = geo.xAt(i / (shown.length - 1));
        const y = geo.yAt(shown[i] ?? 0);
        line += `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)} `;
      }
      linePathRef.current?.setAttribute('d', line);
      areaPathRef.current?.setAttribute(
        'd',
        `${line}L${geo.xAt(1).toFixed(1)} ${geo.yAt(0).toFixed(1)} L${geo.xAt(0).toFixed(1)} ${geo.yAt(0).toFixed(1)} Z`,
      );
      TEN_BAND_EQ_FREQUENCIES.forEach((hz, idx) => {
        const handle = handleRefs.current[idx];
        if (!handle) return;
        const norm = frequencyToNorm(hz);
        const db = interpolateDbAt(shown, norm);
        handle.setAttribute(
          'transform',
          `translate(${geo.xAt(norm).toFixed(1)} ${geo.yAt(db).toFixed(1)})`,
        );
      });
    };

    const step = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const target = targetRef.current;
      let shown = shownRef.current;
      if (!shown || shown.length !== target.length || prefersReducedMotion) {
        shown = Float64Array.from(target);
        shownRef.current = shown;
        paint(shown);
        return;
      }
      const velocity = velocityRef.current;
      const stiffness = 210;
      const damping = 2 * Math.sqrt(stiffness) * 0.82;
      let moving = false;
      for (let i = 0; i < shown.length; i += 1) {
        const delta = (target[i] ?? 0) - (shown[i] ?? 0);
        const v =
          (velocity[i] ?? 0) +
          (stiffness * delta - damping * (velocity[i] ?? 0)) * dt;
        velocity[i] = v;
        shown[i] = (shown[i] ?? 0) + v * dt;
        if (Math.abs(delta) > 0.01 || Math.abs(v) > 0.01) moving = true;
      }
      paint(shown);
      if (moving) rafId = window.requestAnimationFrame(step);
    };

    rafId = window.requestAnimationFrame(step);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [targetKey, size.width, size.height, prefersReducedMotion]);

  // Live-Spektrum hinter der Kurve; fällt beim Pausieren sanft in sich zusammen.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || size.width === 0) return undefined;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(size.width * dpr);
    canvas.height = Math.round(size.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const { plotW: barsW, plotH: barsH } = stageGeometry(
      size.width,
      size.height,
    );
    const levels = new Float32Array(SPECTRUM_BARS);
    let rafId = 0;
    let lastTick = 0;

    const draw = (now: number) => {
      if (now - lastTick >= 33) {
        lastTick = now;
        const bars = isPlaying ? sampleSpectrumBars(SPECTRUM_BARS) : null;
        let energy = 0;
        for (let i = 0; i < SPECTRUM_BARS; i += 1) {
          const next = bars ? (bars[i] ?? 0) : 0;
          const prev = levels[i] ?? 0;
          // schnell steigen, langsam fallen
          levels[i] = next > prev ? prev + (next - prev) * 0.6 : prev * 0.88;
          energy += levels[i] ?? 0;
        }
        ctx.clearRect(0, 0, size.width, size.height);
        const barW = barsW / SPECTRUM_BARS;
        ctx.fillStyle = tint;
        for (let i = 0; i < SPECTRUM_BARS; i += 1) {
          const level = levels[i] ?? 0;
          if (level < 0.005) continue;
          const h = Math.max(1.5, level * barsH);
          ctx.globalAlpha = 0.1 + level * 0.22;
          const x = PAD.left + i * barW + 1;
          const y = PAD.top + barsH - h;
          ctx.beginPath();
          if (typeof ctx.roundRect === 'function') {
            ctx.roundRect(x, y, Math.max(1.5, barW - 2), h, 2);
          } else {
            ctx.rect(x, y, Math.max(1.5, barW - 2), h);
          }
          ctx.fill();
        }
        ctx.globalAlpha = 1;
        if (!isPlaying && energy < 0.01) return;
      }
      rafId = window.requestAnimationFrame(draw);
    };

    rafId = window.requestAnimationFrame(draw);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [isPlaying, sampleSpectrumBars, size.width, size.height, tint]);

  const bandFromPointer = (clientX: number): number => {
    const wrap = wrapRef.current;
    if (!wrap) return 0;
    const rect = wrap.getBoundingClientRect();
    const norm = (clientX - rect.left - PAD.left) / plotW;
    let best = 0;
    let bestDist = Number.POSITIVE_INFINITY;
    TEN_BAND_EQ_FREQUENCIES.forEach((hz, idx) => {
      const dist = Math.abs(frequencyToNorm(hz) - norm);
      if (dist < bestDist) {
        bestDist = dist;
        best = idx;
      }
    });
    return best;
  };

  const applyPointerToBand = (bandIndex: number, clientY: number) => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const rect = wrap.getBoundingClientRect();
    const db = normToDb((clientY - rect.top - PAD.top) / plotH);
    const hz = TEN_BAND_EQ_FREQUENCIES[bandIndex] ?? 1000;
    onSetBand(
      bandIndex,
      resolveBandGainForTarget({
        targetDb: db,
        combinedDbAtBand: interpolateDbAt(
          targetRef.current,
          frequencyToNorm(hz),
        ),
        currentBandDb: tenBandEq.enabled
          ? (tenBandEq.bands[bandIndex] ?? 0)
          : 0,
      }),
    );
  };

  const handlePointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    const band = bandFromPointer(event.clientX);
    event.currentTarget.setPointerCapture(event.pointerId);
    setActiveBand(band);
    applyPointerToBand(band, event.clientY);
  };

  const handlePointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (activeBand === null) return;
    applyPointerToBand(activeBand, event.clientY);
  };

  const endDrag = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setActiveBand(null);
  };

  const handleBandKeyDown = (
    event: ReactKeyboardEvent<SVGGElement>,
    bandIndex: number,
  ) => {
    const current = tenBandEq.enabled ? (tenBandEq.bands[bandIndex] ?? 0) : 0;
    const stepDb = event.shiftKey ? 3 : 0.5;
    let next: number | null = null;
    if (event.key === 'ArrowUp' || event.key === 'ArrowRight')
      next = current + stepDb;
    if (event.key === 'ArrowDown' || event.key === 'ArrowLeft')
      next = current - stepDb;
    if (event.key === 'Home') next = 0;
    if (next === null) return;
    event.preventDefault();
    onSetBand(
      bandIndex,
      clampNumberToRange(next, -BAND_DB_LIMIT, BAND_DB_LIMIT, 0),
    );
  };

  const draggingHz =
    activeBand !== null ? (TEN_BAND_EQ_FREQUENCIES[activeBand] ?? null) : null;
  const draggingDb =
    activeBand !== null && tenBandEq.enabled
      ? (tenBandEq.bands[activeBand] ?? 0)
      : 0;

  return (
    <div
      ref={wrapRef}
      data-no-sheet-swipe="true"
      data-testid="eq-curve-stage"
      className={`sn-eq-curve-stage relative h-52 sm:h-60 w-full overflow-hidden rounded-[20px] ${
        isEffective ? '' : 'sn-eq-curve-stage--bypassed'
      }`}
    >
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 h-full w-full"
      />

      {size.width > 0 ? (
        <svg
          width={size.width}
          height={size.height}
          viewBox={`0 0 ${String(size.width)} ${String(size.height)}`}
          role="group"
          aria-label="Frequenzkurve mit zehn ziehbaren EQ-Punkten"
          className="absolute inset-0 select-none touch-none cursor-ns-resize"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
        >
          {[12, 0, -12].map((db) => (
            <g key={db}>
              <line
                x1={PAD.left}
                x2={PAD.left + plotW}
                y1={yAt(db)}
                y2={yAt(db)}
                className={db === 0 ? 'sn-eq-grid-zero' : 'sn-eq-grid'}
              />
              <text
                x={PAD.left + 2}
                y={yAt(db) - 4}
                className="sn-eq-axis-label"
              >
                {db > 0 ? `+${String(db)}` : String(db)}
              </text>
            </g>
          ))}
          {FREQ_TICKS.map((tick) => (
            <text
              key={tick.hz}
              x={xAt(frequencyToNorm(tick.hz))}
              y={size.height - 6}
              textAnchor="middle"
              className="sn-eq-axis-label"
            >
              {tick.label}
            </text>
          ))}

          <path ref={areaPathRef} className="sn-eq-curve-area" />
          <path ref={linePathRef} className="sn-eq-curve-line" />

          {TEN_BAND_EQ_FREQUENCIES.map((hz, idx) => {
            const bandDb = tenBandEq.enabled ? (tenBandEq.bands[idx] ?? 0) : 0;
            const isActive = activeBand === idx;
            return (
              <g
                key={hz}
                ref={(node) => {
                  handleRefs.current[idx] = node;
                }}
                role="slider"
                tabIndex={0}
                aria-label={`EQ-Punkt ${formatHz(hz)}`}
                aria-valuemin={-BAND_DB_LIMIT}
                aria-valuemax={BAND_DB_LIMIT}
                aria-valuenow={bandDb}
                aria-valuetext={formatDb(bandDb)}
                onKeyDown={(event) => {
                  handleBandKeyDown(event, idx);
                }}
                className={`sn-eq-handle ${isActive ? 'sn-eq-handle--active' : ''} ${
                  Math.abs(bandDb) >= 0.25 ? 'sn-eq-handle--set' : ''
                }`}
              >
                <circle r={18} className="sn-eq-handle-hit" />
                <circle r={isActive ? 9 : 6.5} className="sn-eq-handle-ring" />
                <circle r={3} className="sn-eq-handle-dot" />
              </g>
            );
          })}
        </svg>
      ) : null}

      <div className="pointer-events-none absolute left-3 top-2.5 flex items-center gap-2 text-[12px] font-medium text-[var(--sn-text-secondary)]">
        <span
          aria-hidden="true"
          className={`sn-live-dot ${isPlaying ? 'sn-live-dot--on' : ''}`}
        />
        <span className="truncate">{profileLabel}</span>
      </div>
      <div
        aria-live="polite"
        className="pointer-events-none absolute right-3 top-2.5 sn-tabular text-[12px] font-semibold text-[var(--sn-text-primary)]"
      >
        {draggingHz !== null
          ? `${formatHz(draggingHz)} · ${formatDb(draggingDb)}`
          : isBypassed
            ? 'Original'
            : ''}
      </div>
    </div>
  );
}
