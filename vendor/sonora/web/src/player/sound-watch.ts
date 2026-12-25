/** So lange darf der Klang-Teil stumm sein, bevor er als kaputt gilt. */
export const DEAD_SOUND_LIMIT_MS = 2500;

export interface SoundProbe {
  /** Ist das Lied geladen und auf „Spielen“? */
  shouldSound: boolean;
  /** Kommt aus dem Klang-Teil gerade irgendein Signal? */
  hasSignal: boolean;
}

/**
 * Auf iPhones verstummt der Klang-Teil des Browsers manchmal, etwa nach dem
 * Sperren oder einem Anruf, während das Lied einfach weiterläuft. Der Browser
 * meldet das nicht zuverlässig, deshalb zählt nur, ob wirklich etwas ankommt.
 */
export class SoundWatch {
  private silentSinceMs: number | null = null;

  public check(probe: SoundProbe, nowMs: number): boolean {
    if (!probe.shouldSound || probe.hasSignal) {
      this.silentSinceMs = null;
      return false;
    }
    this.silentSinceMs ??= nowMs;
    return this.isDead(nowMs);
  }

  public isDead(nowMs: number): boolean {
    return (
      this.silentSinceMs !== null &&
      nowMs - this.silentSinceMs >= DEAD_SOUND_LIMIT_MS
    );
  }

  public reset(): void {
    this.silentSinceMs = null;
  }
}

/** Musik soll auch bei umgelegtem Stummschalter klingen, wie in jeder Musik-App. */
export function claimPlaybackSession(): void {
  const { audioSession } = navigator as Navigator & {
    audioSession?: { type: string };
  };
  if (!audioSession) return;
  try {
    audioSession.type = 'playback';
  } catch {
    // Ältere Fassungen kennen die Einstellung nicht.
  }
}
