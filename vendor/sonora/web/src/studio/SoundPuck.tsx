import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useRef,
  useState,
} from 'react';

/** Anteil des Covers, der rundum frei bleibt, damit der Punkt greifbar ist. */
const INSET = 0.11;

/** Zeigerposition auf dem Cover → Klangfeld 0–1 (ohne Rand). */
export function pointToSoundField(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number },
): { normX: number; normY: number } {
  const toNorm = (value: number, start: number, size: number) => {
    if (size <= 0) return 0.5;
    const raw = ((value - start) / size - INSET) / (1 - 2 * INSET);
    return Math.min(1, Math.max(0, raw));
  };
  return {
    normX: toNorm(clientX, rect.left, rect.width),
    normY: toNorm(clientY, rect.top, rect.height),
  };
}

/**
 * Klangpunkt auf dem Cover: Waagerecht und senkrecht liegen die beiden
 * prägenden Werte des Filters. Nur der Punkt selbst fängt Berührungen ab,
 * damit sich die Seite über dem Cover weiter scrollen lässt.
 */
export function SoundPuck({
  normX,
  normY,
  xLabel,
  yLabel,
  valueText,
  tint,
  onMove,
  onNudge,
  onReset,
}: {
  normX: number;
  normY: number;
  xLabel: string;
  yLabel: string;
  valueText: string;
  tint: string;
  onMove: (normX: number, normY: number) => void;
  onNudge: (deltaX: number, deltaY: number) => void;
  onReset: () => void;
}) {
  const fieldRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);

  const moveTo = (event: ReactPointerEvent<HTMLElement>) => {
    const rect = fieldRef.current?.getBoundingClientRect();
    if (!rect) return;
    const next = pointToSoundField(event.clientX, event.clientY, rect);
    onMove(next.normX, next.normY);
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    const step = event.shiftKey ? 0.08 : 0.025;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const move = moves[event.key];
    if (!move && event.key !== 'Home') return;
    event.preventDefault();
    event.stopPropagation();
    if (move) onNudge(move[0], move[1]);
    else onReset();
  };

  const place = (norm: number) =>
    `${((INSET + Math.min(1, Math.max(0, norm)) * (1 - 2 * INSET)) * 100).toFixed(2)}%`;

  return (
    <div
      data-tour="lab-pad"
      ref={fieldRef}
      className="sp"
      data-dragging={dragging ? 'true' : 'false'}
      style={
        {
          '--sp-x': place(normX),
          '--sp-y': place(normY),
          '--wc-tint': tint,
        } as CSSProperties
      }
    >
      <span aria-hidden="true" className="st-pulse sp-light" />
      <span aria-hidden="true" className="sp-line sp-line--x" />
      <span aria-hidden="true" className="sp-line sp-line--y" />
      <button
        type="button"
        role="slider"
        data-no-sheet-swipe="true"
        aria-label={`Klangpunkt: waagerecht ${xLabel}, senkrecht ${yLabel}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(normX * 100)}
        aria-valuetext={valueText}
        onKeyDown={handleKeyDown}
        onTouchStart={(event) => {
          event.stopPropagation();
        }}
        onPointerDown={(event) => {
          event.stopPropagation();
          event.currentTarget.setPointerCapture(event.pointerId);
          setDragging(true);
        }}
        onPointerMove={(event) => {
          if (dragging) moveTo(event);
        }}
        onPointerUp={() => {
          setDragging(false);
        }}
        onPointerCancel={() => {
          setDragging(false);
        }}
        className="st-pulse sp-knob"
      />
      <span aria-hidden="true" className="sp-hud st-tabular">
        {valueText}
      </span>
    </div>
  );
}
