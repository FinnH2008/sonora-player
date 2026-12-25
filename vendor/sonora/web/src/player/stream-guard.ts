import { type RefObject, useEffect, useMemo, useRef } from 'react';

/** So viel darf ein Titel trödeln, bevor neu geladen wird, je Versuch. */
const STALL_LIMITS_MS = [8000, 9000, 14000, 20000] as const;
/** Pausen nach einem gemeldeten Ladefehler. */
const ERROR_DELAYS_MS = [700, 2500, 6000] as const;
const CHECK_INTERVAL_MS = 1000;
/** Kurz still ist normal, etwa mitten im Titelwechsel. */
const PAUSED_LIMIT_MS = 2500;
const MAX_NUDGES = 3;

export type GuardVerdict = 'ok' | 'reload' | 'resume' | 'give-up';

export interface DeckSnapshot {
  src: string;
  currentTime: number;
  bufferedEnd: number;
  readyState: number;
  paused: boolean;
}

export function readDeck(el: HTMLMediaElement): DeckSnapshot {
  const ranges = el.buffered;
  return {
    src: el.src,
    currentTime: el.currentTime,
    bufferedEnd: ranges.length > 0 ? ranges.end(ranges.length - 1) : 0,
    readyState: el.readyState,
    paused: el.paused,
  };
}

/**
 * Merkt, wenn ein Titel laufen sollte, aber nichts mehr passiert. Browser
 * melden eine tote Verbindung oft gar nicht, sie warten einfach weiter.
 */
export class StallWatch {
  private last: DeckSnapshot | null = null;
  private lastProgressMs = 0;
  private attempts = 0;
  private nudges = 0;

  public check(deck: DeckSnapshot, nowMs: number): GuardVerdict {
    const last = this.last;
    this.last = deck;
    if (!last || last.src !== deck.src) {
      this.attempts = 0;
      this.nudges = 0;
      this.lastProgressMs = nowMs;
      return 'ok';
    }
    const isPlayingOn = deck.currentTime > last.currentTime;
    if (
      isPlayingOn ||
      deck.currentTime < last.currentTime ||
      deck.bufferedEnd > last.bufferedEnd
    ) {
      this.lastProgressMs = nowMs;
      if (isPlayingOn) {
        this.attempts = 0;
        this.nudges = 0;
      }
      return 'ok';
    }
    const idleMs = nowMs - this.lastProgressMs;
    if (deck.readyState >= 3) {
      // Daten sind da, es läuft nur nicht: neu anstoßen statt neu laden.
      if (idleMs < PAUSED_LIMIT_MS) return 'ok';
      this.lastProgressMs = nowMs;
      this.nudges += 1;
      if (this.nudges <= MAX_NUDGES) return 'resume';
      this.nudges = 0;
    } else if (idleMs < (STALL_LIMITS_MS[this.attempts] ?? 0)) {
      return 'ok';
    }
    this.attempts += 1;
    this.lastProgressMs = nowMs;
    return this.attempts >= STALL_LIMITS_MS.length ? 'give-up' : 'reload';
  }

  /** Wartet dieses Deck schon spürbar auf Daten? */
  public isStuck(nowMs: number): boolean {
    return (
      this.last !== null &&
      this.last.readyState < 3 &&
      nowMs - this.lastProgressMs > PAUSED_LIMIT_MS
    );
  }

  /** Vergisst alles, sobald nicht mehr gespielt werden soll. */
  public reset(): void {
    this.last = null;
    this.attempts = 0;
    this.nudges = 0;
  }
}

/** Wartezeit vor dem nächsten Versuch, `null` heißt aufgeben. */
export function retryDelayMs(attempt: number): number | null {
  return ERROR_DELAYS_MS[attempt] ?? null;
}

export interface StreamGuardOptions {
  isActive: boolean;
  getDeck: () => HTMLMediaElement | null;
  /** Übergänge steuern beide Decks selbst. */
  isBusyRef: RefObject<boolean>;
  onReload: () => void;
  onResume: () => void;
  onGiveUp: () => void;
}

export interface StreamGuard {
  isStuck: () => boolean;
  /** Plant einen neuen Versuch nach einem Fehler. `false`: genug probiert. */
  retry: (key: string) => boolean;
}

export function useStreamGuard(options: StreamGuardOptions): StreamGuard {
  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  });
  const watch = useMemo(() => new StallWatch(), []);
  const retryRef = useRef<{ key: string; count: number; timer: number }>({
    key: '',
    count: 0,
    timer: 0,
  });
  const { isActive } = options;

  useEffect(() => {
    if (!isActive) return;
    const tick = () => {
      const { getDeck, isBusyRef, onGiveUp, onReload, onResume } =
        optionsRef.current;
      const deck = getDeck();
      if (!deck || isBusyRef.current || !deck.getAttribute('src')) return;
      // Nach einem gemeldeten Fehler läuft schon ein eigener Versuch.
      if (deck.error) return;
      const verdict = watch.check(readDeck(deck), performance.now());
      if (verdict === 'reload') onReload();
      else if (verdict === 'resume') onResume();
      else if (verdict === 'give-up') onGiveUp();
    };
    const timer = window.setInterval(tick, CHECK_INTERVAL_MS);
    const retryState = retryRef.current;
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(retryState.timer);
      retryState.key = '';
      watch.reset();
    };
  }, [isActive, watch]);

  return useMemo(
    () => ({
      isStuck: () => watch.isStuck(performance.now()),
      retry: (key) => {
        const state = retryRef.current;
        if (state.key !== key) {
          state.key = key;
          state.count = 0;
        }
        const delay = retryDelayMs(state.count);
        if (delay === null) {
          state.key = '';
          return false;
        }
        state.count += 1;
        window.clearTimeout(state.timer);
        state.timer = window.setTimeout(() => {
          if (state.key === key) optionsRef.current.onReload();
        }, delay);
        return true;
      },
    }),
    [watch],
  );
}
