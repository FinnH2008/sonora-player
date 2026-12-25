export type PlayerShortcutAction =
  | 'toggle-play'
  | 'toggle-mute'
  | 'seek-back'
  | 'seek-forward'
  | 'open-shortcuts-help';

const INTERACTIVE_TAGS = new Set([
  'INPUT',
  'TEXTAREA',
  'SELECT',
  'BUTTON',
  'A',
  'SUMMARY',
]);

interface ShortcutTargetLike {
  tagName?: unknown;
  isContentEditable?: unknown;
  getAttribute?: (name: string) => string | null;
  closest?: (selector: string) => unknown;
}

/** True when the key event originates from a control that handles keys itself. */
export function isInteractiveShortcutTarget(target: unknown): boolean {
  if (typeof target !== 'object' || target === null) return false;
  const el = target as ShortcutTargetLike;
  if (el.isContentEditable === true) return true;
  if (typeof el.tagName === 'string' && INTERACTIVE_TAGS.has(el.tagName)) {
    return true;
  }
  const role = el.getAttribute?.('role');
  if (
    role === 'slider' ||
    role === 'textbox' ||
    role === 'combobox' ||
    role === 'application'
  ) {
    return true;
  }
  return Boolean(el.closest?.('[role="application"]'));
}

/** Maps a plain key press to a global player or help action, or null if it should be ignored. */
export function resolvePlayerShortcut(
  key: string,
  target: unknown,
): PlayerShortcutAction | null {
  if (isInteractiveShortcutTarget(target)) return null;
  switch (key) {
    case ' ':
      return 'toggle-play';
    case 'm':
    case 'M':
      return 'toggle-mute';
    case 'ArrowLeft':
      return 'seek-back';
    case 'ArrowRight':
      return 'seek-forward';
    case '?':
      return 'open-shortcuts-help';
    default:
      return null;
  }
}
