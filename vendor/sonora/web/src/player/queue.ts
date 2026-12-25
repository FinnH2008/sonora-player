import type { Track } from '@sonora/core';
import { localizeCatalogLabel } from '../utils/i18n.js';

export type RepeatMode = 'off' | 'all' | 'one';
export type StreamFormatProfile = 'raw' | 'opus' | 'mp3' | 'aac';

export interface QueueItem {
  queueItemId: string;
  track: Track;
  artistCredit?: string | undefined;
  albumTitle?: string | undefined;
}

export interface QueueState {
  items: QueueItem[];
  currentIndex: number;
  repeat: RepeatMode;
  shuffle: boolean;
  upcomingShuffleIndex?: number | null | undefined;
}

let queueItemCounter = 0;

export function createQueueItem(
  track: Track,
  meta?: { artistCredit?: string; albumTitle?: string },
): QueueItem {
  queueItemCounter += 1;
  const fallbackArtist =
    typeof track.artistName === 'string' && track.artistName.trim().length > 0
      ? localizeCatalogLabel(track.artistName)
      : undefined;
  const fallbackAlbum =
    typeof track.albumTitle === 'string' && track.albumTitle.trim().length > 0
      ? localizeCatalogLabel(track.albumTitle)
      : undefined;
  return {
    queueItemId: `qi-${track.id}-${String(queueItemCounter)}`,
    track,
    artistCredit: meta?.artistCredit ?? fallbackArtist,
    albumTitle: meta?.albumTitle ?? fallbackAlbum,
  };
}

export function createEmptyQueueState(): QueueState {
  return {
    items: [],
    currentIndex: -1,
    repeat: 'off',
    shuffle: false,
    upcomingShuffleIndex: null,
  };
}

export function computeNextShuffleIndex(
  itemsLength: number,
  currentIndex: number,
  randomFloat?: number,
): number | null {
  if (itemsLength <= 1 || currentIndex < 0 || currentIndex >= itemsLength) {
    return null;
  }
  const rawRand = randomFloat ?? Math.random();
  const clampedRand = Number.isFinite(rawRand)
    ? Math.min(0.999999, Math.max(0, rawRand))
    : 0;
  const candidateIndices: number[] = [];
  for (let i = 0; i < itemsLength; i += 1) {
    if (i !== currentIndex) candidateIndices.push(i);
  }
  return (
    candidateIndices[Math.floor(clampedRand * candidateIndices.length)] ?? null
  );
}

function resolveValidUpcomingShuffleIndex(state: QueueState): number | null {
  if (!state.shuffle || state.items.length <= 1 || state.currentIndex < 0) {
    return null;
  }
  const candidate = state.upcomingShuffleIndex;
  if (
    typeof candidate === 'number' &&
    candidate >= 0 &&
    candidate < state.items.length &&
    candidate !== state.currentIndex
  ) {
    return candidate;
  }
  return (state.currentIndex + 1) % state.items.length;
}

export function setQueueShuffle(
  state: QueueState,
  shuffle: boolean,
  randomFloat?: number,
): QueueState {
  return {
    ...state,
    shuffle,
    upcomingShuffleIndex: shuffle
      ? computeNextShuffleIndex(
          state.items.length,
          state.currentIndex,
          randomFloat,
        )
      : null,
  };
}

export function getCurrentQueueItem(state: QueueState): QueueItem | null {
  if (state.currentIndex < 0 || state.currentIndex >= state.items.length) {
    return null;
  }
  return state.items[state.currentIndex] ?? null;
}

export function peekNextQueueItem(state: QueueState): QueueItem | null {
  if (state.items.length === 0 || state.currentIndex < 0) {
    return null;
  }
  if (state.repeat === 'one') {
    return state.items[state.currentIndex] ?? null;
  }
  if (state.shuffle && state.items.length > 1) {
    const shuffleIdx = resolveValidUpcomingShuffleIndex(state);
    return shuffleIdx !== null ? (state.items[shuffleIdx] ?? null) : null;
  }
  const nextIndex = state.currentIndex + 1;
  if (nextIndex < state.items.length) {
    return state.items[nextIndex] ?? null;
  }
  if (state.repeat === 'all') {
    return state.items[0] ?? null;
  }
  return null;
}

export function setQueueTracks(
  state: QueueState,
  tracks: Track[],
  startIndex = 0,
  metaByTrackId?: Record<
    string,
    { artistCredit?: string; albumTitle?: string }
  >,
): QueueState {
  if (tracks.length === 0) {
    return {
      ...state,
      items: [],
      currentIndex: -1,
      upcomingShuffleIndex: null,
    };
  }
  const items = tracks.map((t) => createQueueItem(t, metaByTrackId?.[t.id]));
  const clampedStart = Math.max(0, Math.min(tracks.length - 1, startIndex));
  return {
    ...state,
    items,
    currentIndex: clampedStart,
    upcomingShuffleIndex: state.shuffle
      ? computeNextShuffleIndex(items.length, clampedStart)
      : null,
  };
}

export function enqueueTrack(
  state: QueueState,
  track: Track,
  meta?: { artistCredit?: string; albumTitle?: string },
): QueueState {
  const newItem = createQueueItem(track, meta);
  const items = [...state.items, newItem];
  const currentIndex = state.currentIndex === -1 ? 0 : state.currentIndex;
  const existingUpcoming =
    typeof state.upcomingShuffleIndex === 'number' &&
    state.upcomingShuffleIndex >= 0 &&
    state.upcomingShuffleIndex < items.length &&
    state.upcomingShuffleIndex !== currentIndex
      ? state.upcomingShuffleIndex
      : computeNextShuffleIndex(items.length, currentIndex);
  return {
    ...state,
    items,
    currentIndex,
    upcomingShuffleIndex: state.shuffle ? existingUpcoming : null,
  };
}

export function playNextInQueue(
  state: QueueState,
  track: Track,
  meta?: { artistCredit?: string; albumTitle?: string },
): QueueState {
  const newItem = createQueueItem(track, meta);
  if (state.items.length === 0 || state.currentIndex < 0) {
    return {
      ...state,
      items: [newItem],
      currentIndex: 0,
      upcomingShuffleIndex: null,
    };
  }
  const insertAt = state.currentIndex + 1;
  const items = [
    ...state.items.slice(0, insertAt),
    newItem,
    ...state.items.slice(insertAt),
  ];
  return {
    ...state,
    items,
    upcomingShuffleIndex: state.shuffle ? insertAt : null,
  };
}

export function removeQueueItem(
  state: QueueState,
  queueItemId: string,
): QueueState {
  const removeIdx = state.items.findIndex(
    (item) => item.queueItemId === queueItemId,
  );
  if (removeIdx === -1) {
    return state;
  }

  const items = state.items.filter((item) => item.queueItemId !== queueItemId);
  if (items.length === 0) {
    return {
      ...state,
      items: [],
      currentIndex: -1,
      upcomingShuffleIndex: null,
    };
  }

  let currentIndex = state.currentIndex;
  if (removeIdx < state.currentIndex) {
    currentIndex -= 1;
  } else if (removeIdx === state.currentIndex) {
    currentIndex = Math.min(state.currentIndex, items.length - 1);
  }

  let nextUpcoming: number | null = null;
  if (state.shuffle && items.length > 1) {
    const prevUpcoming = state.upcomingShuffleIndex;
    if (
      typeof prevUpcoming === 'number' &&
      prevUpcoming !== removeIdx &&
      prevUpcoming !== state.currentIndex
    ) {
      const adjusted =
        prevUpcoming > removeIdx ? prevUpcoming - 1 : prevUpcoming;
      nextUpcoming =
        adjusted >= 0 && adjusted < items.length && adjusted !== currentIndex
          ? adjusted
          : computeNextShuffleIndex(items.length, currentIndex);
    } else {
      nextUpcoming = computeNextShuffleIndex(items.length, currentIndex);
    }
  }

  return {
    ...state,
    items,
    currentIndex,
    upcomingShuffleIndex: nextUpcoming,
  };
}

export function moveQueueItem(
  state: QueueState,
  fromIndex: number,
  toIndex: number,
): QueueState {
  if (
    fromIndex < 0 ||
    fromIndex >= state.items.length ||
    toIndex < 0 ||
    toIndex >= state.items.length ||
    fromIndex === toIndex
  ) {
    return state;
  }

  const currentItem = getCurrentQueueItem(state);
  const upcomingItem =
    state.shuffle &&
    typeof state.upcomingShuffleIndex === 'number' &&
    state.upcomingShuffleIndex >= 0
      ? (state.items[state.upcomingShuffleIndex] ?? null)
      : null;

  const items = [...state.items];
  const moved = items[fromIndex];
  if (!moved) {
    return state;
  }
  items.splice(fromIndex, 1);
  items.splice(toIndex, 0, moved);

  const nextCurrentIndex = currentItem
    ? items.findIndex((i) => i.queueItemId === currentItem.queueItemId)
    : -1;
  const nextUpcomingIndex =
    state.shuffle && upcomingItem
      ? items.findIndex((i) => i.queueItemId === upcomingItem.queueItemId)
      : state.shuffle
        ? computeNextShuffleIndex(items.length, nextCurrentIndex)
        : null;

  return {
    ...state,
    items,
    currentIndex: nextCurrentIndex,
    upcomingShuffleIndex:
      state.shuffle &&
      typeof nextUpcomingIndex === 'number' &&
      nextUpcomingIndex >= 0 &&
      nextUpcomingIndex !== nextCurrentIndex
        ? nextUpcomingIndex
        : null,
  };
}

export function advanceQueueTrack(
  state: QueueState,
  direction: 'next' | 'prev',
  options?: { autoEnded?: boolean; randomFloat?: number },
): { state: QueueState; wrappedOrStopped: boolean } {
  if (state.items.length === 0 || state.currentIndex < 0) {
    return { state, wrappedOrStopped: true };
  }

  if (options?.autoEnded && state.repeat === 'one') {
    return { state, wrappedOrStopped: false };
  }

  if (direction === 'prev') {
    const prevIndex =
      state.currentIndex > 0
        ? state.currentIndex - 1
        : state.repeat === 'all'
          ? state.items.length - 1
          : 0;
    return {
      state: {
        ...state,
        currentIndex: prevIndex,
        upcomingShuffleIndex:
          state.shuffle && state.items.length > 1
            ? state.currentIndex !== prevIndex
              ? state.currentIndex
              : computeNextShuffleIndex(
                  state.items.length,
                  prevIndex,
                  options?.randomFloat,
                )
            : null,
      },
      wrappedOrStopped: false,
    };
  }

  // direction === 'next'
  if (state.shuffle && state.items.length > 1) {
    const chosen =
      options?.randomFloat !== undefined
        ? (computeNextShuffleIndex(
            state.items.length,
            state.currentIndex,
            options.randomFloat,
          ) ?? 0)
        : (resolveValidUpcomingShuffleIndex(state) ?? 0);
    return {
      state: {
        ...state,
        currentIndex: chosen,
        upcomingShuffleIndex: computeNextShuffleIndex(
          state.items.length,
          chosen,
        ),
      },
      wrappedOrStopped: false,
    };
  }

  if (state.currentIndex + 1 < state.items.length) {
    return {
      state: {
        ...state,
        currentIndex: state.currentIndex + 1,
        upcomingShuffleIndex: null,
      },
      wrappedOrStopped: false,
    };
  }

  if (state.repeat === 'all') {
    return {
      state: { ...state, currentIndex: 0, upcomingShuffleIndex: null },
      wrappedOrStopped: false,
    };
  }

  return {
    state,
    wrappedOrStopped: true,
  };
}

export function cycleRepeatMode(current: RepeatMode): RepeatMode {
  if (current === 'off') return 'all';
  if (current === 'all') return 'one';
  return 'off';
}
