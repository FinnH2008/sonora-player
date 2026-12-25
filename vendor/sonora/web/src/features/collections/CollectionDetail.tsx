import { fetchAllPaginated } from '../../utils/pagination.js';
import type { CollectionDetailResponse, Track } from '@sonora/core';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useRef, useState } from 'react';
import { sonoraApi } from '../../client.js';
import { TabPanelTransition } from '../../components/MotionPrimitives.js';
import {
  CheckIcon,
  EditIcon,
  MoreHorizontalIcon,
  PlusIcon,
  QueueListIcon,
  TrashIcon,
} from '../../components/StudioIcons.js';
import {
  ConfirmDialog,
  ErrorState,
  Sheet,
  Skeleton,
  useToast,
} from '../../design-system/components.js';
import { usePlayer } from '../../player/PlayerContext.js';
import {
  CoverTile,
  HeroPlayButton,
  HeroRoundButton,
  Shelf,
  useCoverPalette,
} from '../../studio/CatalogParts.js';
import { EditableList, sortByIds } from '../../studio/EditableList.js';
import { PlayIcon, ShuffleIcon } from '../../studio/icons.js';
import { useCatalogLookup } from '../catalog/useCatalogLookup.js';
import {
  type PlaylistUi,
  shuffleTracks,
} from '../playlists/playlist-helpers.js';
import { SheetAction } from '../../design-system/Sheet.js';
import { PlaylistTrackList } from '../playlists/PlaylistParts.js';
import {
  collectPlayableTracks,
  toCollectionCard,
} from './collection-helpers.js';
import { CollectionFan } from './CollectionFan.js';
import { CollectionFormSheet } from './CollectionForm.js';
import { CollectionPickerSheet, type PickerEntry } from './CollectionPicker.js';
import { collectionDetailKey, describeItemCount } from './CollectionTile.js';

export function CollectionDetail({
  collectionId,
  currentUserId,
  libraryId,
  ui,
  onDeleted,
}: {
  collectionId: string;
  currentUserId: string;
  libraryId?: string | undefined;
  ui: Omit<PlaylistUi, 'buildMeta'>;
  onDeleted: () => void;
}) {
  const player = usePlayer();
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const catalog = useCatalogLookup(libraryId, { includeTracks: false });
  const chainRef = useRef<Promise<void>>(Promise.resolve());
  const [editing, setEditing] = useState(false);
  const [open, setOpen] = useState<'more' | 'form' | 'picker' | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const detailKey = collectionDetailKey(collectionId);
  const detailQuery = useQuery({
    queryKey: detailKey,
    queryFn: () => sonoraApi.getCollection(collectionId),
  });
  const detail = detailQuery.data;
  const items = useMemo(() => detail?.items ?? [], [detail]);
  // Nur die Titel der Alben und Künstler dieser Sammlung, nicht alle
  const memberTracks = useQueries({
    queries: items.flatMap(({ album, artist }) => {
      const filter = album
        ? { albumId: album.id }
        : artist
          ? { artistId: artist.id }
          : null;
      if (!filter) return [];
      return [
        {
          queryKey: ['catalog', 'member-tracks', libraryId ?? 'all', filter],
          staleTime: 60_000,
          queryFn: () =>
            fetchAllPaginated((cursor) =>
              sonoraApi.listTracks({
                limit: 500,
                cursor,
                libraryId,
                ...filter,
              }),
            ),
        },
      ];
    }),
    combine: (results) => results.flatMap((result) => result.data?.items ?? []),
  });
  const playable = useMemo(
    () => collectPlayableTracks(items, memberTracks),
    [items, memberTracks],
  );
  const cards = items.flatMap((entry) => {
    const card = toCollectionCard(entry);
    return card ? [card] : [];
  });
  const palette = useCoverPalette(
    cards[0]?.src,
    detail?.collection.name ?? collectionId,
  );
  const close = () => {
    setOpen(null);
  };

  if (detailQuery.isLoading) {
    return (
      <div className="space-y-8">
        <Skeleton className="mx-auto aspect-[1.35] w-full max-w-[420px] rounded-[28px]" />
        <Skeleton variant="row" count={4} />
      </div>
    );
  }
  if (!detail) {
    return (
      <ErrorState
        title="Diese Sammlung lässt sich nicht öffnen"
        message="Sie wurde gelöscht oder ist nicht für dich freigegeben."
        onRetry={() => {
          void detailQuery.refetch();
        }}
      />
    );
  }

  const { collection } = detail;
  const isOwner = collection.ownerUserId === currentUserId;
  const meta = catalog.buildTrackMetaMap(playable);
  const tracks = items.flatMap((entry) => (entry.track ? [entry.track] : []));
  const albums = items.flatMap((entry) => (entry.album ? [entry.album] : []));
  const artists = items.flatMap((entry) =>
    entry.artist ? [entry.artist] : [],
  );

  /** Zeigt die Änderung sofort und schickt sie der Reihe nach zum Server. */
  function change(
    update: (prev: CollectionDetailResponse) => CollectionDetailResponse,
    send: () => Promise<unknown>,
    message: string,
  ) {
    void queryClient.cancelQueries({ queryKey: detailKey });
    queryClient.setQueryData<CollectionDetailResponse>(detailKey, (prev) =>
      prev ? update(prev) : prev,
    );
    chainRef.current = chainRef.current
      .then(async () => {
        await send();
        await queryClient.invalidateQueries({
          queryKey: ['collections'],
          exact: true,
        });
      })
      .catch(() => {
        pushToast(message, 'danger');
        void queryClient.invalidateQueries({ queryKey: detailKey });
      });
  }

  async function add(entry: PickerEntry) {
    try {
      await sonoraApi.addCollectionItem(collectionId, {
        entityType: entry.type,
        entityId: entry.id,
      });
      await queryClient.invalidateQueries({ queryKey: ['collections'] });
    } catch {
      pushToast(`„${entry.title}“ konnte nicht hinzugefügt werden`, 'danger');
    }
  }

  async function deleteCollection() {
    setDeleting(true);
    try {
      await sonoraApi.deleteCollection(collectionId);
      onDeleted();
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ['collections'],
          exact: true,
        }),
        queryClient.invalidateQueries({ queryKey: ['catalog', 'discover'] }),
      ]);
    } catch {
      pushToast('Die Sammlung konnte nicht gelöscht werden', 'danger');
      setDeleting(false);
    }
  }

  function openCard(itemId: string) {
    const entry = items.find((candidate) => candidate.item.id === itemId);
    if (entry?.album) ui.onSelectAlbum(entry.album.id);
    else if (entry?.artist) ui.onSelectArtist(entry.artist.id);
    else if (entry?.track) {
      player.playTrack(entry.track, meta[entry.track.id]);
    }
  }

  const play = (list: Track[]) => {
    player.playTrackList(list, 0, meta);
  };

  return (
    <div className="space-y-10">
      <section className="relative flex flex-col items-center sm:flex-row sm:gap-10">
        <div
          aria-hidden="true"
          className="st-hero-wash"
          style={{
            background: `radial-gradient(80% 70% at 30% 10%, ${palette.mesh1Hex}, transparent 72%), radial-gradient(70% 70% at 85% 0%, ${palette.mesh2Hex}, transparent 70%)`,
          }}
        />
        <div className="relative w-full max-w-[400px] shrink-0 sm:max-w-[440px]">
          <CollectionFan
            cards={cards}
            max={7}
            spread={58}
            onOpenCard={openCard}
          />
        </div>
        <div className="relative w-full min-w-0 text-center sm:text-left">
          <h1 className="st-display text-balance break-words text-[32px] font-bold leading-[1.08] sm:text-[46px]">
            {collection.name}
          </h1>
          <p className="st-tabular mt-1.5 text-[14px] text-[var(--st-text-2)]">
            {[
              describeItemCount(items.length),
              playable.length > 0
                ? `${String(playable.length)} Titel zum Hören`
                : null,
              isOwner && !collection.isPublic ? 'Nur für dich' : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          {collection.description ? (
            <p className="mx-auto mt-3 max-w-[56ch] text-[15px] leading-relaxed text-[var(--st-text-2)] sm:mx-0">
              {collection.description}
            </p>
          ) : null}
          <div className="mt-5 flex items-center justify-center gap-2 sm:justify-start">
            <HeroPlayButton
              label="Abspielen"
              icon={<PlayIcon size={19} />}
              disabled={playable.length === 0}
              onClick={() => {
                play(playable);
              }}
            />
            <HeroPlayButton
              label="Zufall"
              tone="soft"
              icon={<ShuffleIcon size={19} />}
              disabled={playable.length === 0}
              onClick={() => {
                play(shuffleTracks(playable));
              }}
            />
            {isOwner && items.length > 0 ? (
              <HeroRoundButton
                label={editing ? 'Bearbeiten beenden' : 'Sammlung bearbeiten'}
                active={editing}
                onClick={() => {
                  setEditing((prev) => !prev);
                }}
              >
                {editing ? (
                  <CheckIcon className="h-5 w-5" />
                ) : (
                  <EditIcon className="h-5 w-5" />
                )}
              </HeroRoundButton>
            ) : null}
            <HeroRoundButton
              label="Weitere Aktionen"
              onClick={() => {
                setOpen('more');
              }}
            >
              <MoreHorizontalIcon className="h-5 w-5" />
            </HeroRoundButton>
          </div>
        </div>
      </section>

      <TabPanelTransition activeKey={editing ? 'edit' : 'browse'}>
        {editing ? (
          <EditableList
            label="Einträge sortieren"
            rows={cards}
            onRemove={(id) => {
              change(
                (prev) => ({
                  ...prev,
                  items: prev.items.filter((entry) => entry.item.id !== id),
                }),
                () => sonoraApi.removeCollectionItem(collectionId, id),
                'Der Eintrag konnte nicht entfernt werden',
              );
            }}
            onReorder={(ids) => {
              change(
                (prev) => ({
                  ...prev,
                  items: sortByIds(prev.items, ids, (entry) => entry.item.id),
                }),
                () =>
                  sonoraApi.reorderCollectionItems(collectionId, {
                    itemIds: ids,
                  }),
                'Die Reihenfolge konnte nicht gesichert werden',
              );
            }}
          />
        ) : (
          <div className="space-y-10">
            {albums.length > 0 ? (
              <Shelf title="Alben">
                {albums.map((album, index) => (
                  <CoverTile
                    key={album.id}
                    title={album.title}
                    subtitle={
                      album.releaseYear ? String(album.releaseYear) : undefined
                    }
                    src={
                      album.coverArtPath
                        ? sonoraApi.getCoverUrl(album.id, '256')
                        : null
                    }
                    openLabel={`${album.title} öffnen`}
                    quality={album.quality}
                    flightKey={`album-${album.id}`}
                    index={index}
                    glow
                    onOpen={() => {
                      ui.onSelectAlbum(album.id);
                    }}
                  />
                ))}
              </Shelf>
            ) : null}
            {artists.length > 0 ? (
              <Shelf title="Künstler">
                {artists.map((artist, index) => (
                  <CoverTile
                    key={artist.id}
                    title={artist.name}
                    src={sonoraApi.getCoverUrl(artist.id, '256')}
                    openLabel={`${artist.name} öffnen`}
                    round
                    index={index}
                    onOpen={() => {
                      ui.onSelectArtist(artist.id);
                    }}
                  />
                ))}
              </Shelf>
            ) : null}
            {tracks.length > 0 ? (
              <section>
                <h2 className="st-display mb-3 text-[22px] font-bold">Titel</h2>
                <PlaylistTrackList
                  label={`Titel in ${collection.name}`}
                  tracks={tracks}
                  ui={{ ...ui, buildMeta: catalog.buildTrackMetaMap }}
                />
              </section>
            ) : null}
            {items.length === 0 ? (
              <p className="text-center text-[15px] text-[var(--st-text-2)] sm:text-left">
                {isOwner
                  ? 'Leg Alben, Künstler oder einzelne Titel hinein.'
                  : 'Hier liegt noch nichts.'}
              </p>
            ) : null}
          </div>
        )}
      </TabPanelTransition>

      {isOwner ? (
        <button
          type="button"
          onClick={() => {
            setOpen('picker');
          }}
          className="st-focus flex min-h-[60px] w-full cursor-pointer items-center gap-3 rounded-xl px-2 text-left text-[15px] font-medium hover:bg-[var(--st-fill)]"
        >
          <span className="flex h-11 w-11 items-center justify-center rounded-lg bg-[var(--st-fill)]">
            <PlusIcon className="h-5 w-5" />
          </span>
          Etwas hinzufügen
        </button>
      ) : null}

      <CollectionPickerSheet
        open={open === 'picker'}
        libraryId={libraryId}
        pickedIds={
          new Set([...albums, ...artists, ...tracks].map((entry) => entry.id))
        }
        onPick={(entry) => {
          void add(entry);
        }}
        onClose={close}
      />
      <CollectionFormSheet
        open={open === 'form'}
        collection={collection}
        onClose={close}
        onSaved={close}
      />
      <Sheet open={open === 'more'} onClose={close} title={collection.name}>
        <SheetAction
          icon={<QueueListIcon className="h-5 w-5" />}
          label="An die Warteschlange hängen"
          disabled={playable.length === 0}
          onClick={() => {
            close();
            player.enqueueMany(playable, meta);
          }}
        />
        {isOwner ? (
          <>
            <SheetAction
              icon={<EditIcon className="h-5 w-5" />}
              label="Name und Sichtbarkeit ändern"
              onClick={() => {
                setOpen('form');
              }}
            />
            <SheetAction
              danger
              icon={<TrashIcon className="h-5 w-5" />}
              label="Sammlung löschen"
              onClick={() => {
                close();
                setDeleteOpen(true);
              }}
            />
          </>
        ) : null}
      </Sheet>
      <ConfirmDialog
        open={deleteOpen}
        title={`„${collection.name}“ löschen?`}
        description="Die Musik selbst bleibt in deiner Mediathek."
        confirmLabel="Löschen"
        busy={deleting}
        onConfirm={() => {
          void deleteCollection();
        }}
        onCancel={() => {
          setDeleteOpen(false);
        }}
      />
    </div>
  );
}
