import { useCallback, useRef, useState } from 'react';

const STEP = 60;
/** So weit vor dem Ende wird nachgelegt, damit beim Scrollen nichts fehlt. */
const LOOKAHEAD = '1200px';

/** Wie viele Einträge nach dem nächsten Schritt sichtbar sind. */
export function nextVisibleCount(visible: number, total: number): number {
  return Math.min(total, visible + STEP);
}

/**
 * Zeichnet lange Raster stückweise. Tausende Kacheln auf einmal blockieren das
 * Handy sekundenlang; so entstehen immer nur die nächsten 60.
 *
 * `viewKey` beschreibt Ansicht samt Filtern: Ändert er sich, beginnt die Liste
 * wieder oben.
 */
export function useGrowingList<T>(
  items: readonly T[],
  viewKey: string,
): { visible: readonly T[]; endRef: (node: HTMLElement | null) => void } {
  const [state, setState] = useState({ viewKey, count: STEP });
  const count = state.viewKey === viewKey ? state.count : STEP;
  const observerRef = useRef<IntersectionObserver | null>(null);
  const total = items.length;

  // Der Wächter wird mit jedem Schritt neu gesetzt, damit er auch dann wieder
  // meldet, wenn er nach dem Nachlegen noch immer im Bild ist.
  const endRef = useCallback(
    (node: HTMLElement | null) => {
      observerRef.current?.disconnect();
      observerRef.current = null;
      if (!node || count >= total) return;
      const observer = new IntersectionObserver(
        (entries) => {
          if (!entries.some((entry) => entry.isIntersecting)) return;
          setState({ viewKey, count: nextVisibleCount(count, total) });
        },
        { rootMargin: LOOKAHEAD },
      );
      observer.observe(node);
      observerRef.current = observer;
    },
    [count, total, viewKey],
  );

  return { visible: items.slice(0, count), endRef };
}
