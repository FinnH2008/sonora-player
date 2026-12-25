import { useCallback, useEffect, useRef, useState } from 'react';
import { clampRatio } from './look-model.js';

/** So lange gilt der gewählte Wert, bis der Player ihn selbst meldet. */
const HOLD_MS = 900;

export interface DragValue {
  /** Angezeigter Wert, 0–1. */
  value: number;
  isDragging: boolean;
  preview: (next: number) => void;
  commit: () => void;
  cancel: () => void;
  /** Direkt setzen, für Tastatur und Tipptasten. */
  set: (next: number) => void;
}

/**
 * Ein Regler mit Vorschau: Beim Ziehen folgt die Anzeige sofort, übernommen
 * wird beim Loslassen (oder laufend mit `live`).
 */
export function useDragValue(
  current: number,
  onCommit: (next: number) => void,
  { live = false }: { live?: boolean } = {},
): DragValue {
  const [draft, setDraft] = useState<number | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const draftRef = useRef<number | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const commitRef = useRef(onCommit);
  useEffect(() => {
    commitRef.current = onCommit;
  });

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    timerRef.current = null;
  }, []);
  useEffect(() => clearTimer, [clearTimer]);

  const cancel = useCallback(() => {
    clearTimer();
    draftRef.current = null;
    setDraft(null);
    setIsDragging(false);
  }, [clearTimer]);

  const preview = useCallback(
    (next: number) => {
      clearTimer();
      const value = clampRatio(next);
      draftRef.current = value;
      setDraft(value);
      setIsDragging(true);
      if (live) commitRef.current(value);
    },
    [clearTimer, live],
  );

  const commit = useCallback(() => {
    if (draftRef.current === null) return;
    commitRef.current(draftRef.current);
    draftRef.current = null;
    setIsDragging(false);
    clearTimer();
    timerRef.current = setTimeout(() => {
      setDraft(null);
    }, HOLD_MS);
  }, [clearTimer]);

  const set = useCallback(
    (next: number) => {
      preview(next);
      commit();
    },
    [commit, preview],
  );

  return {
    value: draft ?? clampRatio(current),
    isDragging,
    preview,
    commit,
    cancel,
    set,
  };
}
