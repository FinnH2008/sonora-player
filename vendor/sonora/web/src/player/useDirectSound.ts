import { type RefObject, useEffect, useRef } from 'react';
import type { WebAudioEffectsController } from './effects-engine.js';
import { claimPlaybackSession, SoundWatch } from './sound-watch.js';

export interface DirectSoundOptions {
  /** Nur iPhone und iPad brauchen das. */
  isEnabled: boolean;
  isPlaying: boolean;
  /** Ist ein Filter oder der Equalizer gewählt? */
  needsEffects: boolean;
  /** Stumm gestellt klingt absichtlich nichts. */
  isSilentOnPurpose: boolean;
  controllerRef: RefObject<WebAudioEffectsController | null>;
  getDeck: () => HTMLAudioElement | null;
  /** Setzt frische Abspieler ein, die wieder direkt am Lautsprecher hängen. */
  renewDecks: () => void;
}

/**
 * Hält die Musik auf iPhones hörbar: Ohne Filter läuft sie direkt, und ein
 * verstummter Klang-Teil wird ersetzt. Ein Abspieler, der einmal durch den
 * Klang-Teil lief, kommt davon nie wieder los, deshalb braucht es einen neuen.
 */
export function useDirectSound(options: DirectSoundOptions): void {
  const optionsRef = useRef(options);
  useEffect(() => {
    optionsRef.current = options;
  });
  const { isEnabled, isPlaying } = options;
  const watchRef = useRef(new SoundWatch());

  useEffect(() => {
    if (isEnabled) claimPlaybackSession();
  }, [isEnabled]);

  // Neue Abspieler dürfen auf iPhones nur während einer Berührung starten.
  const hasTriedAloneRef = useRef(false);
  useEffect(() => {
    if (!isEnabled) return;
    const onClick = () => {
      const { controllerRef, needsEffects, renewDecks } = optionsRef.current;
      hasTriedAloneRef.current = false;
      if (!controllerRef.current?.hasInitializedGraph()) return;
      const watch = watchRef.current;
      if (needsEffects && !watch.isDead(performance.now())) return;
      watch.reset();
      renewDecks();
    };
    window.addEventListener('click', onClick);
    return () => {
      window.removeEventListener('click', onClick);
    };
  }, [isEnabled]);

  useEffect(() => {
    if (!isEnabled || !isPlaying) return;
    const watch = watchRef.current;
    const timer = window.setInterval(() => {
      const { controllerRef, getDeck, isSilentOnPurpose, renewDecks } =
        optionsRef.current;
      const controller = controllerRef.current;
      const deck = getDeck();
      const shouldSound = deck !== null && !deck.paused && deck.readyState >= 3;
      if (
        !controller?.hasInitializedGraph() ||
        isSilentOnPurpose ||
        document.visibilityState === 'hidden'
      ) {
        watch.reset();
        return;
      }
      const hasSignal = controller.hasSignal();
      if (!hasSignal) void controller.resumeOnGesture();
      const isDead = watch.check({ shouldSound, hasSignal }, performance.now());
      if (isDead && !hasTriedAloneRef.current) {
        hasTriedAloneRef.current = true;
        watch.reset();
        renewDecks();
      }
    }, 500);
    return () => {
      window.clearInterval(timer);
      watch.reset();
    };
  }, [isEnabled, isPlaying]);
}
