import { useQueryClient } from '@tanstack/react-query';
import { useReducedMotion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { triggerHapticFeedback } from '../utils/gestures.js';
import { PULL_DROP_PX, pullArmDeg, pullDistance } from './needle-pull-model.js';
import { useUiPrefs } from './ui-prefs.js';

/** Bereiche mit eigener Wischgeste. */
const OWN_GESTURE =
  '[role="dialog"], [data-studio-dock], [data-no-sheet-swipe], canvas, input';
const MIN_SPIN_MS = 900;

/** Wer es mag: Seite nach unten ziehen, Nadel auflegen, neu laden. */
export function NeedlePull() {
  return useUiPrefs().needlePull ? <NeedleRecord /> : null;
}

function NeedleRecord() {
  const queryClient = useQueryClient();
  const reduceMotion = useReducedMotion() ?? false;
  const [distance, setDistance] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const isLoadingRef = useRef(false);

  useEffect(() => {
    const root = document.documentElement;
    const previous = root.style.overscrollBehaviorY;
    root.style.overscrollBehaviorY = 'contain';
    let start: { x: number; y: number } | null = null;
    let current = 0;

    const onStart = (event: TouchEvent) => {
      const touch = event.touches[0];
      const target = event.target;
      start =
        touch &&
        event.touches.length === 1 &&
        window.scrollY <= 0 &&
        !isLoadingRef.current &&
        !(target instanceof Element && target.closest(OWN_GESTURE))
          ? { x: touch.clientX, y: touch.clientY }
          : null;
    };
    const onMove = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (!start || !touch) return;
      const dy = touch.clientY - start.y;
      if (current === 0 && Math.abs(touch.clientX - start.x) > dy) {
        if (Math.abs(touch.clientX - start.x) > 12) start = null;
        return;
      }
      const next = pullDistance(dy - 12);
      if (next >= PULL_DROP_PX && current < PULL_DROP_PX) {
        triggerHapticFeedback(12);
      }
      current = next;
      setDistance(next);
    };
    const onEnd = () => {
      const isDown = start !== null && current >= PULL_DROP_PX;
      start = null;
      current = 0;
      if (!isDown) {
        setDistance(0);
        return;
      }
      isLoadingRef.current = true;
      setIsLoading(true);
      setDistance(PULL_DROP_PX);
      void Promise.allSettled([
        queryClient.invalidateQueries(),
        new Promise((resolve) => setTimeout(resolve, MIN_SPIN_MS)),
      ]).then(() => {
        isLoadingRef.current = false;
        setIsLoading(false);
        setDistance(0);
      });
    };
    const passive = { passive: true } as const;
    window.addEventListener('touchstart', onStart, passive);
    window.addEventListener('touchmove', onMove, passive);
    window.addEventListener('touchend', onEnd, passive);
    window.addEventListener('touchcancel', onEnd, passive);
    return () => {
      root.style.overscrollBehaviorY = previous;
      window.removeEventListener('touchstart', onStart);
      window.removeEventListener('touchmove', onMove);
      window.removeEventListener('touchend', onEnd);
      window.removeEventListener('touchcancel', onEnd);
    };
  }, [queryClient]);

  return (
    <div
      className="needle-pull"
      style={{
        transform: `translate3d(-50%, ${String(distance)}px, 0)`,
        opacity: Math.min(1, distance / 40),
      }}
    >
      <span role="status" className="sr-only">
        {isLoading ? 'Wird neu geladen' : ''}
      </span>
      <svg viewBox="0 0 64 64" aria-hidden="true">
        <g
          className={isLoading && !reduceMotion ? 'needle-pull__spin' : ''}
          style={{
            transformOrigin: '28px 34px',
            rotate: isLoading ? undefined : `${String(distance * 2)}deg`,
          }}
        >
          <circle
            cx="28"
            cy="34"
            r="25"
            fill="#1b1b1f"
            stroke="rgba(255,255,255,0.28)"
          />
          <path
            d="M28 14a20 20 0 0 1 20 20M28 54a20 20 0 0 1-20-20"
            fill="none"
            stroke="#fff"
            strokeOpacity="0.4"
            strokeWidth="1.5"
          />
          <circle cx="28" cy="34" r="9" fill="var(--st-accent)" />
          <circle cx="28" cy="34" r="1.6" fill="#111113" />
        </g>
        <g
          style={{
            transformOrigin: '56px 10px',
            rotate: `${String(pullArmDeg(distance))}deg`,
          }}
        >
          <circle cx="56" cy="10" r="4" fill="#d6d8dc" />
          <path
            d="M56 10 L46 38 L41 43"
            fill="none"
            stroke="#d6d8dc"
            strokeWidth="2.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      </svg>
    </div>
  );
}
