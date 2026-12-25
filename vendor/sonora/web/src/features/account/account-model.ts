import type { DeviceThemePreference, TrackSwipeAction } from '../../prefs.js';

export interface SwipeActionInfo {
  value: TrackSwipeAction;
  label: string;
  /** Was nach dem Wischen passiert ist, für die Probezeile. */
  done: string;
  color: string;
}

export const SWIPE_ACTIONS: readonly SwipeActionInfo[] = [
  {
    value: 'queue_next',
    label: 'Als Nächstes abspielen',
    done: 'Kommt als Nächstes',
    color: '#ff7a52',
  },
  {
    value: 'queue_end',
    label: 'Ans Ende der Warteschlange',
    done: 'Steht am Ende der Warteschlange',
    color: '#5b9dff',
  },
  {
    value: 'favorite',
    label: 'Zu den Favoriten',
    done: 'Ist jetzt ein Favorit',
    color: '#ff5a7d',
  },
  {
    value: 'playlist',
    label: 'Zu einer Playlist',
    done: 'Playlist wird ausgesucht',
    color: '#4cc38a',
  },
  { value: 'off', label: 'Nichts', done: '', color: '#77767c' },
];

const NO_SWIPE: SwipeActionInfo = {
  value: 'off',
  label: 'Nichts',
  done: '',
  color: '#77767c',
};

export function swipeActionInfo(value: TrackSwipeAction): SwipeActionInfo {
  return SWIPE_ACTIONS.find((action) => action.value === value) ?? NO_SWIPE;
}

/**
 * Früher gab es neben „Automatisch“ einen zweiten Schalter dafür. Steht er
 * aus, sieht der Player aus wie „Standard“.
 */
export function shownPlayerStyle(prefs: {
  deviceTheme: DeviceThemePreference;
  adaptiveDeviceUi: boolean;
}): DeviceThemePreference {
  return prefs.deviceTheme === 'auto' && !prefs.adaptiveDeviceUi
    ? 'sonora'
    : prefs.deviceTheme;
}

export type AppAccess = 'password' | 'app-password';

export interface CompatibleApp {
  name: string;
  platform: string;
  /** Manche Apps kennen nur das ältere Verfahren mit eigenem App-Passwort. */
  access: AppAccess;
}

export const COMPATIBLE_APPS: readonly CompatibleApp[] = [
  { name: 'Symfonium', platform: 'Android', access: 'password' },
  { name: 'Amperfy', platform: 'iPhone', access: 'password' },
  { name: 'Arpeggi', platform: 'iPhone', access: 'app-password' },
  { name: 'Feishin', platform: 'Computer', access: 'password' },
  { name: 'Supersonic', platform: 'Computer', access: 'password' },
];

/** Zacken eines Schlüsselbarts, je Schlüssel eigen und immer gleich. */
export function keyTeeth(seed: string, count = 5): number[] {
  let hash = 2166136261;
  return Array.from({ length: count }, (_, index) => {
    const code = seed.charCodeAt(index % Math.max(1, seed.length)) || 0;
    hash = Math.imul(hash ^ (code + index * 17), 16777619) >>> 0;
    return 3 + (hash % 6);
  });
}

const SCRAMBLE = 'abcdefghjkmnpqrstuvwxyz23456789';

/** Zwischenstand beim Aufdecken: vorn steht schon Text, hinten noch Zufall. */
export function scramble(text: string, progress: number, tick: number): string {
  const settled = Math.floor(text.length * Math.min(1, Math.max(0, progress)));
  let out = text.slice(0, settled);
  for (let index = settled; index < text.length; index += 1) {
    out += SCRAMBLE[(index * 7 + tick * 5) % SCRAMBLE.length] ?? 'x';
  }
  return out;
}

/** „vor 5 Minuten“, „gestern“, sonst das Datum. */
export function describeWhen(iso: string, nowMs: number): string {
  const then = new Date(iso);
  const minutes = Math.floor((nowMs - then.getTime()) / 60_000);
  if (minutes < 1) return 'gerade eben';
  if (minutes < 60) {
    return minutes === 1
      ? 'vor einer Minute'
      : `vor ${String(minutes)} Minuten`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return hours === 1 ? 'vor einer Stunde' : `vor ${String(hours)} Stunden`;
  }
  const days = Math.floor(hours / 24);
  if (days === 1) return 'gestern';
  if (days < 7) return `vor ${String(days)} Tagen`;
  return `am ${then.toLocaleDateString('de-DE', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })}`;
}
