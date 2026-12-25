import type { PlaylistDetailResponse } from '@sonora/core';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { sonoraApi } from '../../client.js';
import { Input, useToast } from '../../design-system/components.js';
import { EditableList, sortByIds } from '../../studio/EditableList.js';
import { trackCoverUrl, type TrackMetaMap } from './playlist-helpers.js';
import { VisibilitySwitch } from './VisibilitySwitch.js';

type DetailEntry = PlaylistDetailResponse['entries'][number];

export function playlistDetailKey(id: string) {
  return ['playlists', 'detail', id] as const;
}

/**
 * Änderungen an der Titelliste. Sie erscheinen sofort und laufen
 * nacheinander zum Server, damit schnelle Folgen sich nicht überholen.
 */
export function usePlaylistEntryActions(playlistId: string) {
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const chainRef = useRef<Promise<void>>(Promise.resolve());

  function setEntries(update: (entries: DetailEntry[]) => DetailEntry[]) {
    void queryClient.cancelQueries({ queryKey: playlistDetailKey(playlistId) });
    queryClient.setQueryData<PlaylistDetailResponse>(
      playlistDetailKey(playlistId),
      (prev) => (prev ? { ...prev, entries: update(prev.entries) } : prev),
    );
  }

  function enqueue(task: () => Promise<unknown>, message: string) {
    chainRef.current = chainRef.current
      .then(async () => {
        await task();
        await queryClient.invalidateQueries({
          queryKey: ['playlists'],
          exact: true,
        });
      })
      .catch(() => {
        pushToast(message, 'danger');
        void queryClient.invalidateQueries({
          queryKey: playlistDetailKey(playlistId),
        });
      });
    return chainRef.current;
  }

  return {
    reorder(entries: DetailEntry[]) {
      setEntries(() => entries);
      return enqueue(
        () =>
          sonoraApi.reorderPlaylistTracks(
            playlistId,
            entries.map((row) => row.entry.id),
          ),
        'Die Reihenfolge konnte nicht gesichert werden',
      );
    },
    remove(entryId: string) {
      setEntries((prev) => prev.filter((row) => row.entry.id !== entryId));
      return enqueue(
        () => sonoraApi.removePlaylistTrack(playlistId, entryId),
        'Der Titel konnte nicht entfernt werden',
      );
    },
  };
}

/** Bearbeiten-Modus einer eigenen Playlist. Alles wird sofort gesichert. */
export function PlaylistEditor({
  detail,
  meta,
}: {
  detail: PlaylistDetailResponse;
  meta: TrackMetaMap;
}) {
  const { playlist, entries } = detail;
  const queryClient = useQueryClient();
  const { pushToast } = useToast();
  const { reorder, remove } = usePlaylistEntryActions(playlist.id);
  const [name, setName] = useState(playlist.name);
  const [description, setDescription] = useState(playlist.description ?? '');

  async function saveMeta(patch: {
    name?: string;
    description?: string | null;
    isPublic?: boolean;
  }) {
    try {
      const res = await sonoraApi.updatePlaylist(playlist.id, patch);
      queryClient.setQueryData<PlaylistDetailResponse>(
        playlistDetailKey(playlist.id),
        (prev) => (prev ? { ...prev, playlist: res.playlist } : prev),
      );
      await queryClient.invalidateQueries({
        queryKey: ['playlists'],
        exact: true,
      });
    } catch {
      pushToast('Die Änderung konnte nicht gesichert werden', 'danger');
    }
  }

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2">
        <Input
          label="Name"
          value={name}
          onChange={(event) => {
            setName(event.target.value);
          }}
          onBlur={() => {
            const next = name.trim();
            if (!next) setName(playlist.name);
            else if (next !== playlist.name) void saveMeta({ name: next });
          }}
        />
        <Input
          label="Beschreibung"
          value={description}
          onChange={(event) => {
            setDescription(event.target.value);
          }}
          onBlur={() => {
            const next = description.trim() || null;
            if (next !== playlist.description) {
              void saveMeta({ description: next });
            }
          }}
        />
      </div>
      <VisibilitySwitch
        checked={playlist.isPublic}
        onChange={(isPublic) => {
          void saveMeta({ isPublic });
        }}
      />
      <EditableList
        label="Titel sortieren"
        rows={entries.map((row) => ({
          id: row.entry.id,
          title: row.track.title,
          subtitle: meta[row.track.id]?.artistCredit ?? 'Unbekannter Künstler',
          src: trackCoverUrl(row.track, '128'),
        }))}
        onRemove={(id) => {
          void remove(id);
        }}
        onReorder={(ids) => {
          void reorder(sortByIds(entries, ids, (row) => row.entry.id));
        }}
      />
    </div>
  );
}
