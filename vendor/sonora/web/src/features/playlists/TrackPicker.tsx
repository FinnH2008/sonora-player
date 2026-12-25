import type { Track } from '@sonora/core';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useState } from 'react';
import { sonoraApi } from '../../client.js';
import { CheckIcon, PlusIcon } from '../../components/StudioIcons.js';
import {
  Cover,
  ErrorState,
  Sheet,
  Skeleton,
} from '../../design-system/components.js';
import { SearchIcon } from '../../studio/icons.js';
import { SPRING } from '../../studio/motion.js';
import { trackCoverUrl, type TrackMetaMap } from './playlist-helpers.js';

const PAGE_SIZE = 40;

export function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebounced(value);
    }, delayMs);
    return () => {
      window.clearTimeout(timer);
    };
  }, [value, delayMs]);
  return debounced;
}

/** Blatt zum Aussuchen von Titeln; sucht auf dem Server in der ganzen Mediathek. */
export function TrackPickerSheet({
  open,
  title,
  libraryId,
  pickedIds,
  buildMeta,
  onPick,
  onClose,
}: {
  open: boolean;
  title: string;
  libraryId?: string | undefined;
  /** Schon gewählte Titel tragen einen Haken. */
  pickedIds: ReadonlySet<string>;
  buildMeta: (tracks: readonly Track[]) => TrackMetaMap;
  onPick: (track: Track) => void;
  onClose: () => void;
}) {
  return (
    <Sheet open={open} onClose={onClose} title={title}>
      <TrackPicker
        libraryId={libraryId}
        pickedIds={pickedIds}
        buildMeta={buildMeta}
        onPick={onPick}
      />
    </Sheet>
  );
}

export function TrackPicker({
  libraryId,
  pickedIds,
  buildMeta,
  onPick,
}: {
  libraryId?: string | undefined;
  pickedIds: ReadonlySet<string>;
  buildMeta: (tracks: readonly Track[]) => TrackMetaMap;
  onPick: (track: Track) => void;
}) {
  const [query, setQuery] = useState('');
  const needle = useDebouncedValue(query.trim(), 220);
  const tracksQuery = useQuery({
    queryKey: ['catalog', 'track-picker', libraryId ?? 'all', needle],
    queryFn: () =>
      sonoraApi.listTracks({
        limit: PAGE_SIZE,
        q: needle || undefined,
        libraryId,
      }),
    placeholderData: keepPreviousData,
  });
  const tracks = tracksQuery.data?.items ?? [];
  const meta = buildMeta(tracks);

  return (
    <div className="space-y-3">
      <div className="relative">
        <SearchIcon
          size={18}
          className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--st-text-2)]"
        />
        <input
          type="search"
          aria-label="Titel suchen"
          placeholder="Titel suchen"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
          }}
          className="sn-input h-12 rounded-full pl-10 text-[16px]"
        />
      </div>
      {tracksQuery.isLoading ? (
        <Skeleton variant="row" count={6} />
      ) : tracksQuery.isError ? (
        <ErrorState
          title="Titel konnten nicht geladen werden"
          onRetry={() => {
            void tracksQuery.refetch();
          }}
        />
      ) : tracks.length === 0 ? (
        <p className="py-8 text-center text-[15px] text-[var(--st-text-2)]">
          Nichts gefunden.
        </p>
      ) : (
        <ul aria-label="Gefundene Titel">
          {tracks.map((track) => {
            const picked = pickedIds.has(track.id);
            const artist =
              meta[track.id]?.artistCredit ?? 'Unbekannter Künstler';
            return (
              <li key={track.id}>
                <motion.button
                  type="button"
                  disabled={picked}
                  onClick={() => {
                    onPick(track);
                  }}
                  whileTap={{ scale: 0.98 }}
                  transition={SPRING.snappy}
                  aria-label={
                    picked
                      ? `${track.title} von ${artist}, schon gewählt`
                      : `${track.title} von ${artist} wählen`
                  }
                  className="st-focus flex min-h-[60px] w-full cursor-pointer items-center gap-3 rounded-xl px-1 text-left hover:bg-[var(--st-fill)] disabled:cursor-default disabled:hover:bg-transparent"
                >
                  <Cover
                    title={track.title}
                    subtitle={artist}
                    src={trackCoverUrl(track, '128')}
                    size="sm"
                    className="h-11 w-11 rounded-lg"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-medium">
                      {track.title}
                    </span>
                    <span className="block truncate text-[13px] text-[var(--st-text-2)]">
                      {artist}
                    </span>
                  </span>
                  <span className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--st-fill)]">
                    <AnimatePresence initial={false}>
                      <motion.span
                        key={picked ? 'check' : 'plus'}
                        initial={{ scale: 0.3, opacity: 0, rotate: -45 }}
                        animate={{ scale: 1, opacity: 1, rotate: 0 }}
                        exit={{ scale: 0.3, opacity: 0, rotate: 45 }}
                        transition={SPRING.bouncy}
                        className={`absolute ${picked ? 'text-[var(--st-accent)]' : ''}`}
                      >
                        {picked ? (
                          <CheckIcon className="h-4 w-4" />
                        ) : (
                          <PlusIcon className="h-4 w-4" />
                        )}
                      </motion.span>
                    </AnimatePresence>
                  </span>
                </motion.button>
              </li>
            );
          })}
        </ul>
      )}
      {tracksQuery.data?.nextCursor ? (
        <p className="pb-2 text-center text-[13px] text-[var(--st-text-2)]">
          Es gibt noch mehr. Tippe einen Namen ein, um sie zu finden.
        </p>
      ) : null}
    </div>
  );
}
