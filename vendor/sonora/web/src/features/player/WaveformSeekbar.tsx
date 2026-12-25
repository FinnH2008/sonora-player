import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  clampSliderValue,
  formatDurationAccessible,
  formatDurationSeconds,
} from '../../design-system/theme.js';

export interface WaveformSeekbarProps {
  positionSec: number;
  durationSec: number;
  waveformPeaks?: readonly number[] | undefined;
  onSeekToSeconds: (seconds: number) => void;
  compact?: boolean | undefined;
  ariaLabel?: string | undefined;
  className?: string | undefined;
}

const TARGET_BIN_COUNT = 64;

function normalizePeaksToBins(
  peaks: readonly number[] | undefined,
  binCount = TARGET_BIN_COUNT,
): number[] {
  if (!peaks || peaks.length === 0) {
    return [];
  }
  const hasNonZero = peaks.some((v) => Number.isFinite(v) && v > 0.001);
  if (!hasNonZero) {
    return [];
  }
  const bins: number[] = [];
  for (let i = 0; i < binCount; i += 1) {
    const srcIdx = Math.min(
      peaks.length - 1,
      Math.floor((i / binCount) * peaks.length),
    );
    const raw = peaks[srcIdx] ?? 0;
    const clamped = Number.isFinite(raw)
      ? Math.max(0.12, Math.min(1, raw))
      : 0.2;
    bins.push(clamped);
  }
  return bins;
}

export function WaveformSeekbar({
  positionSec,
  durationSec,
  waveformPeaks,
  onSeekToSeconds,
  compact = false,
  ariaLabel = 'Wiedergabeposition',
  className = '',
}: WaveformSeekbarProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingSeekRef = useRef(false);
  const hoverRafRef = useRef<number | null>(null);
  const pendingClientXRef = useRef<number | null>(null);
  const [draftSeekSec, setDraftSeekSec] = useState<number | null>(null);
  const [hoverNorm, setHoverNorm] = useState<number | null>(null);

  useEffect(() => {
    return () => {
      if (hoverRafRef.current !== null && typeof window !== 'undefined') {
        window.cancelAnimationFrame(hoverRafRef.current);
      }
    };
  }, []);

  const safeDuration = Math.max(1, durationSec);
  const displayedPosSec = clampSliderValue(
    draftSeekSec ?? positionSec,
    0,
    safeDuration,
  );
  const progressRatio = Math.max(
    0,
    Math.min(1, displayedPosSec / safeDuration),
  );

  const bins = useMemo(
    () => normalizePeaksToBins(waveformPeaks, TARGET_BIN_COUNT),
    [waveformPeaks],
  );

  const commitSeek = useCallback(
    (overrideValue?: number) => {
      const target = overrideValue ?? draftSeekSec;
      draggingSeekRef.current = false;
      setDraftSeekSec(null);
      if (target !== null) {
        onSeekToSeconds(clampSliderValue(target, 0, safeDuration));
      }
    },
    [draftSeekSec, onSeekToSeconds, safeDuration],
  );

  const updateHoverFromClientX = useCallback((clientX: number) => {
    pendingClientXRef.current = clientX;
    if (typeof window === 'undefined') return;
    if (hoverRafRef.current !== null) return;
    hoverRafRef.current = window.requestAnimationFrame(() => {
      hoverRafRef.current = null;
      const latestX = pendingClientXRef.current;
      const el = trackRef.current;
      if (latestX === null || !el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return;
      const norm = Math.max(0, Math.min(1, (latestX - rect.left) / rect.width));
      setHoverNorm(norm);
    });
  }, []);

  const hoverPreviewSec =
    hoverNorm !== null ? Math.round(hoverNorm * safeDuration) : null;
  const activePreviewSec =
    draftSeekSec !== null ? Math.round(draftSeekSec) : hoverPreviewSec;
  const activePreviewNorm = draftSeekSec !== null ? progressRatio : hoverNorm;

  return (
    <div
      ref={trackRef}
      onPointerMove={(e) => {
        if (e.pointerType === 'mouse' || draggingSeekRef.current) {
          updateHoverFromClientX(e.clientX);
        }
      }}
      onPointerLeave={() => {
        if (hoverRafRef.current !== null && typeof window !== 'undefined') {
          window.cancelAnimationFrame(hoverRafRef.current);
          hoverRafRef.current = null;
        }
        setHoverNorm(null);
      }}
      className={`group relative flex w-full items-center select-none touch-none rounded-lg has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-[var(--sn-focus-ring)] has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-[var(--sn-bg-canvas)] ${
        compact ? 'h-7' : 'h-10'
      } ${className}`.trim()}
    >
      {/* Hover / Drag Timestamp Preview Tooltip */}
      {activePreviewSec !== null && activePreviewNorm !== null ? (
        <div
          aria-hidden="true"
          style={{
            left: `${String(Math.max(8, Math.min(92, activePreviewNorm * 100)))}%`,
          }}
          className="pointer-events-none bg-[var(--st-raised)] absolute -top-7 -translate-x-1/2 z-20 rounded-md px-2 py-0.5 text-[10px] font-bold sn-tabular text-[var(--sn-text-primary)] shadow-lg"
        >
          {formatDurationSeconds(activePreviewSec)}
        </div>
      ) : null}

      {/* Visual Waveform or Smooth Crimson Progress Track */}
      {bins.length > 0 ? (
        <div
          aria-hidden="true"
          className={`pointer-events-none flex w-full items-center justify-between gap-[2px] ${
            compact ? 'h-5' : 'h-7'
          }`}
        >
          {bins.map((amp, idx) => {
            const binNorm = (idx + 0.5) / bins.length;
            const isPlayed = binNorm <= progressRatio;
            const isHovered =
              hoverNorm !== null &&
              binNorm <= hoverNorm &&
              binNorm > progressRatio;
            const heightPct = Math.round(22 + amp * 78);
            const headDistance = Math.abs(
              idx + 0.5 - progressRatio * bins.length,
            );
            return (
              <span
                key={idx}
                style={{
                  height: `${String(heightPct)}%`,
                  transform:
                    headDistance < 4
                      ? `scaleY(calc(1 + var(--st-level, 0) * ${String((4 - headDistance) * 0.22)}))`
                      : undefined,
                }}
                className={`${headDistance < 4 ? 'st-pulse ' : ''}flex-1 rounded-full transition-[background-color,transform] duration-150 ${
                  isPlayed
                    ? 'bg-[var(--st-wave-played,var(--sn-accent))]'
                    : isHovered
                      ? 'bg-[var(--st-wave-hover,var(--sn-accent-border))]'
                      : 'bg-[var(--st-wave-rest,var(--sn-border-strong))]'
                }`}
              />
            );
          })}
        </div>
      ) : (
        <div aria-hidden="true" className="pointer-events-none relative w-full">
          <div
            className={`relative w-full overflow-hidden rounded-full bg-[var(--st-wave-rest,var(--sn-border-strong))] ${
              compact
                ? 'h-1.5 group-hover:h-2 transition-all'
                : 'h-2 group-hover:h-2.5 transition-all'
            }`}
          >
            {hoverNorm !== null && hoverNorm > progressRatio ? (
              <div
                style={{
                  width: `${String(Math.round(hoverNorm * 1000) / 10)}%`,
                }}
                className="absolute inset-y-0 left-0 bg-[var(--st-wave-hover,var(--sn-accent-border))]"
              />
            ) : null}
            <div
              style={{
                width: `${String(Math.round(progressRatio * 1000) / 10)}%`,
              }}
              className="absolute inset-y-0 left-0 rounded-full bg-[var(--st-wave-played,var(--sn-accent))] transition-[width] duration-100"
            />
          </div>
          <span
            style={{
              left: `${String(Math.round(progressRatio * 1000) / 10)}%`,
            }}
            className={`pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-3 h-3 rounded-full bg-[var(--sn-text-primary)] shadow-md transition-opacity ${
              draftSeekSec !== null
                ? 'opacity-100'
                : 'opacity-0 group-hover:opacity-100'
            }`}
          />
        </div>
      )}

      {/* Native Accessible Range Input Overlay (Keyboard + Screen Reader + Pointer Drag) */}
      <input
        type="range"
        aria-label={ariaLabel}
        aria-valuemin={0}
        aria-valuemax={safeDuration}
        aria-valuenow={Math.round(displayedPosSec)}
        aria-valuetext={`${formatDurationAccessible(displayedPosSec)} von ${formatDurationAccessible(safeDuration)}`}
        min={0}
        max={safeDuration}
        step={1}
        value={displayedPosSec}
        onPointerDown={(e) => {
          draggingSeekRef.current = true;
          setDraftSeekSec(positionSec);
          updateHoverFromClientX(e.clientX);
        }}
        onChange={(e) => {
          const nextVal = Number(e.target.value);
          if (draggingSeekRef.current) {
            setDraftSeekSec(nextVal);
          } else {
            onSeekToSeconds(nextVal);
          }
        }}
        onPointerUp={(e) => {
          setHoverNorm(null);
          if (draggingSeekRef.current) {
            commitSeek(Number(e.currentTarget.value));
          }
        }}
        onPointerCancel={() => {
          draggingSeekRef.current = false;
          setDraftSeekSec(null);
          setHoverNorm(null);
        }}
        onBlur={() => {
          setHoverNorm(null);
          if (draggingSeekRef.current) {
            commitSeek();
          }
        }}
        className="absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0 touch-none"
      />
    </div>
  );
}
