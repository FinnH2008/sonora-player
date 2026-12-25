import { useEffect } from 'react';

/** Hält den Bildschirm an, wo der Browser es erlaubt (nur über HTTPS). */
export function useScreenAwake(): void {
  useEffect(() => {
    if (!('wakeLock' in navigator)) return undefined;
    let lock: WakeLockSentinel | null = null;
    let isGone = false;
    const request = () => {
      if (document.hidden) return;
      navigator.wakeLock.request('screen').then(
        (next) => {
          if (isGone) void next.release();
          else lock = next;
        },
        () => {
          // Ohne Sperre dimmt das Gerät eben wie gewohnt.
        },
      );
    };
    request();
    document.addEventListener('visibilitychange', request);
    return () => {
      isGone = true;
      document.removeEventListener('visibilitychange', request);
      void lock?.release();
    };
  }, []);
}
