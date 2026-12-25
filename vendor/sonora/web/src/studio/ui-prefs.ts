import { useEffect, useState } from 'react';
import { loadUiPrefs, type UiPrefs } from '../prefs.js';

/** Gespeicherte Vorlieben; jede Änderung kommt sofort überall an. */
export function useUiPrefs(): UiPrefs {
  const [prefs, setPrefs] = useState(() => loadUiPrefs());
  useEffect(() => {
    const sync = () => {
      setPrefs(loadUiPrefs());
    };
    window.addEventListener('sonora:ui-prefs-changed', sync);
    return () => {
      window.removeEventListener('sonora:ui-prefs-changed', sync);
    };
  }, []);
  return prefs;
}
