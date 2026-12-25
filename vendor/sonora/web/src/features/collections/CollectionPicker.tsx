import type { CollectionEntityType } from '@sonora/core';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { motion } from 'motion/react';
import { useState } from 'react';
import { sonoraApi } from '../../client.js';
import { CheckIcon, PlusIcon } from '../../components/StudioIcons.js';
import {
  Cover,
  ErrorState,
  Input,
  Sheet,
  Skeleton,
} from '../../design-system/components.js';
import { FilterChips } from '../../studio/CatalogToolbar.js';
import { SPRING } from '../../studio/motion.js';
import { trackCoverUrl } from '../playlists/playlist-helpers.js';
import { useDebouncedValue } from '../playlists/TrackPicker.js';

const PAGE_SIZE = 40;

export interface PickerEntry {
  type: CollectionEntityType;
  id: string;
  title: string;
  src: string | null;
}

async function loadEntries(
  type: CollectionEntityType,
  params: { q?: string | undefined; libraryId?: string | undefined },
): Promise<PickerEntry[]> {
  const query = { ...params, limit: PAGE_SIZE };
  if (type === 'album') {
    const { items } = await sonoraApi.listAlbums(query);
    return items.map((album) => ({
      type,
      id: album.id,
      title: album.title,
      src: album.coverArtPath ? sonoraApi.getCoverUrl(album.id, '128') : null,
    }));
  }
  if (type === 'artist') {
    const { items } = await sonoraApi.listArtists(query);
    return items.map((artist) => ({
      type,
      id: artist.id,
      title: artist.name,
      src: sonoraApi.getCoverUrl(artist.id, '128'),
    }));
  }
  const { items } = await sonoraApi.listTracks(query);
  return items.map((track) => ({
    type,
    id: track.id,
    title: track.title,
    src: trackCoverUrl(track, '128'),
  }));
}

/** Blatt zum Hinzufügen von Alben, Künstlern und Titeln. */
export function CollectionPickerSheet({
  open,
  libraryId,
  pickedIds,
  onPick,
  onClose,
}: {
  open: boolean;
  libraryId?: string | undefined;
  pickedIds: ReadonlySet<string>;
  onPick: (entry: PickerEntry) => void;
  onClose: () => void;
}) {
  return (
    <Sheet open={open} onClose={onClose} title="Zur Sammlung hinzufügen">
      <CollectionPicker
        libraryId={libraryId}
        pickedIds={pickedIds}
        onPick={onPick}
      />
    </Sheet>
  );
}

function CollectionPicker({
  libraryId,
  pickedIds,
  onPick,
}: {
  libraryId?: string | undefined;
  pickedIds: ReadonlySet<string>;
  onPick: (entry: PickerEntry) => void;
}) {
  const [type, setType] = useState<CollectionEntityType>('album');
  const [query, setQuery] = useState('');
  const needle = useDebouncedValue(query.trim(), 220);
  const entriesQuery = useQuery({
    queryKey: [
      'catalog',
      'collection-picker',
      type,
      libraryId ?? 'all',
      needle,
    ],
    queryFn: () => loadEntries(type, { q: needle || undefined, libraryId }),
    placeholderData: keepPreviousData,
  });
  const entries = entriesQuery.data ?? [];

  return (
    <div className="space-y-4">
      <FilterChips<CollectionEntityType>
        label="Was suchst du?"
        value={type}
        onChange={setType}
        options={[
          { id: 'album', label: 'Alben' },
          { id: 'artist', label: 'Künstler' },
          { id: 'track', label: 'Titel' },
        ]}
      />
      <Input
        label="Suchen"
        hideLabel
        type="search"
        placeholder="Suchen"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
        }}
      />
      {entriesQuery.isLoading ? (
        <Skeleton variant="row" count={5} />
      ) : entriesQuery.isError ? (
        <ErrorState
          title="Die Suche klappt gerade nicht"
          onRetry={() => {
            void entriesQuery.refetch();
          }}
        />
      ) : entries.length === 0 ? (
        <p className="py-6 text-center text-[15px] text-[var(--st-text-2)]">
          Dazu gibt es nichts in deiner Mediathek.
        </p>
      ) : (
        <ul>
          {entries.map((entry) => {
            const isPicked = pickedIds.has(entry.id);
            return (
              <li key={`${entry.type}-${entry.id}`}>
                <motion.button
                  type="button"
                  disabled={isPicked}
                  aria-label={
                    isPicked
                      ? `${entry.title} ist schon dabei`
                      : `${entry.title} hinzufügen`
                  }
                  onClick={() => {
                    onPick(entry);
                  }}
                  whileTap={{ scale: 0.97 }}
                  transition={SPRING.snappy}
                  className="st-focus flex min-h-[60px] w-full cursor-pointer items-center gap-3 rounded-xl px-2 text-left disabled:cursor-default"
                >
                  <Cover
                    title={entry.title}
                    src={entry.src}
                    size="sm"
                    className={`h-11 w-11 ${
                      entry.type === 'artist' ? 'rounded-full' : 'rounded-lg'
                    }`}
                  />
                  <span className="min-w-0 flex-1 truncate text-[15px] font-medium">
                    {entry.title}
                  </span>
                  <motion.span
                    key={isPicked ? 'picked' : 'open'}
                    aria-hidden="true"
                    initial={{ scale: 0.4 }}
                    animate={{ scale: 1 }}
                    transition={SPRING.bouncy}
                    className={
                      isPicked
                        ? 'text-[var(--st-accent)]'
                        : 'text-[var(--st-text-2)]'
                    }
                  >
                    {isPicked ? (
                      <CheckIcon className="h-5 w-5" />
                    ) : (
                      <PlusIcon className="h-5 w-5" />
                    )}
                  </motion.span>
                </motion.button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
