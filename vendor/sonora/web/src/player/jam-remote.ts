import type { Track } from '@sonora/core';

/**
 * Solange der Player einer Party folgt, gehen Bedienbefehle an die Party statt
 * an die lokale Warteschlange. Sonst würde der nächste Abgleich sie sofort
 * wieder überschreiben.
 */
export interface JamPlaybackRemote {
  toggle: () => void;
  next: () => void;
  previous: () => void;
  seekTo: (seconds: number) => void;
  selectIndex: (index: number) => void;
  removeIndex: (index: number) => void;
  move: (fromIndex: number, toIndex: number) => void;
  add: (tracks: readonly Track[], playNext: boolean) => void;
  /** Dieses Gerät spielt jetzt eigene Musik und folgt der Party nicht mehr. */
  onDetach: () => void;
}
