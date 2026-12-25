import './folders.css';
import type { FolderEntry } from '@sonora/core';
import { useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useRef, useState } from 'react';
import { sonoraApi } from '../../client.js';
import { ChevronLeftIcon, PlusIcon } from '../../components/StudioIcons.js';
import {
  Cover,
  EmptyState,
  ErrorState,
  Skeleton,
} from '../../design-system/components.js';
import { usePlayer } from '../../player/PlayerContext.js';
import {
  HeroPlayButton,
  HeroRoundButton,
  useCoverPalette,
} from '../../studio/CatalogParts.js';
import { PlayIcon, ShuffleIcon } from '../../studio/icons.js';
import { SPRING, staggerDelay } from '../../studio/motion.js';
import type { CatalogSharedProps } from '../catalog/catalogTypes.js';
import { useCatalogLookup } from '../catalog/useCatalogLookup.js';
import {
  describeTracks,
  type PlaylistUi,
  shuffleTracks,
} from '../playlists/playlist-helpers.js';
import { PlaylistTrackList } from '../playlists/PlaylistParts.js';
import { folderAncestors, folderDepth } from './folder-path.js';

type Direction = 'in' | 'out';

const levelVariants = {
  enter: (direction: Direction) => ({
    opacity: 0,
    scale: direction === 'in' ? 0.55 : 1.7,
  }),
  center: { opacity: 1, scale: 1 },
  exit: (direction: Direction) => ({
    opacity: 0,
    scale: direction === 'in' ? 2.1 : 0.55,
  }),
};

function FolderTile({
  folder,
  index,
  onOpen,
}: {
  folder: FolderEntry;
  index: number;
  onOpen: (tile: HTMLElement) => void;
}) {
  const covers = folder.coverIds.map((id) => sonoraApi.getCoverUrl(id, '128'));
  const palette = useCoverPalette(covers[0], folder.name);
  return (
    <motion.button
      type="button"
      onClick={(event) => {
        onOpen(event.currentTarget);
      }}
      initial={{ opacity: 0, y: 26 }}
      animate={{ opacity: 1, y: 0 }}
      whileTap={{ scale: 0.95 }}
      transition={{ ...SPRING.soft, delay: staggerDelay(index) }}
      className="fd-tile st-focus min-w-0 cursor-pointer rounded-[18px] text-left"
      style={{ ['--fd-tint' as string]: palette.mesh1Hex }}
    >
      <span aria-hidden="true" className="fd-folder">
        <span className="fd-folder__back" />
        {covers.map((src, position) => (
          <span
            key={src}
            className="fd-folder__sheet"
            style={{
              ['--fd-i' as string]: String(
                // Ein einzelnes Cover sitzt mittig.
                covers.length === 1 ? 1 : position,
              ),
            }}
          >
            <Cover
              title={folder.name}
              src={src}
              size="fill"
              className="rounded-none"
            />
          </span>
        ))}
        <span className="st-pulse fd-folder__front" />
      </span>
      <span className="mt-2.5 block truncate text-[15px] font-semibold">
        {folder.name}
      </span>
      <span className="block truncate text-[13px] text-[var(--st-text-2)]">
        {[
          folder.subdirectoryCount > 0
            ? `${String(folder.subdirectoryCount)} Ordner`
            : null,
          `${String(folder.trackCount)} Titel`,
        ]
          .filter(Boolean)
          .join(', ')}
      </span>
    </motion.button>
  );
}

function FolderLevel({
  path,
  shared,
  onOpenFolder,
}: {
  path: string;
  shared: CatalogSharedProps;
  onOpenFolder: (path: string, tile: HTMLElement) => void;
}) {
  const player = usePlayer();
  const { buildTrackMetaMap } = useCatalogLookup(shared.libraryId, {
    includeTracks: false,
  });
  const foldersQuery = useFolder(path, shared.libraryId);
  const data = foldersQuery.data;

  if (foldersQuery.isLoading) {
    return (
      <div className="fd-grid">
        <Skeleton className="aspect-[1.22] w-full rounded-[18px]" count={6} />
      </div>
    );
  }
  if (!data) {
    return (
      <ErrorState
        title="Dieser Ordner lässt sich gerade nicht öffnen"
        onRetry={() => {
          void foldersQuery.refetch();
        }}
      />
    );
  }
  if (data.libraries.length === 0) {
    return (
      <EmptyState
        title="Noch keine Musikordner"
        description="Sobald in der Verwaltung ein Musikordner eingebunden ist, kannst du hier hineinsehen."
        action={
          shared.isAdmin && shared.onOpenAdmin
            ? { label: 'Verwaltung öffnen', onClick: shared.onOpenAdmin }
            : undefined
        }
      />
    );
  }

  const { directories, tracks } = data;
  const meta = buildTrackMetaMap(tracks);
  const ui: PlaylistUi = {
    playlists: shared.playlists,
    favoriteTrackIds: shared.favoriteTrackIds,
    buildMeta: buildTrackMetaMap,
    onToggleFavoriteTrack: (trackId) => {
      shared.onToggleFavorite('track', trackId);
    },
    onAddTrackToPlaylist: shared.onAddTrackToPlaylist,
    onSelectAlbum: shared.onSelectAlbum,
    onSelectArtist: shared.onSelectArtist,
  };

  return (
    <div className="space-y-9">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="st-display break-words text-[30px] font-bold leading-[1.1] sm:text-[42px]">
            {path.split('/').at(-1) || (data.selectedLibrary?.name ?? 'Ordner')}
          </h1>
          <p className="st-tabular mt-1 text-[14px] text-[var(--st-text-2)]">
            {tracks.length > 0
              ? describeTracks(tracks)
              : `${String(directories.length)} Ordner`}
          </p>
        </div>
        {tracks.length > 0 ? (
          <div className="flex w-full items-center gap-2 sm:w-auto">
            <HeroPlayButton
              label="Abspielen"
              icon={<PlayIcon size={19} />}
              onClick={() => {
                player.playTrackList(tracks, 0, meta);
              }}
            />
            <HeroPlayButton
              label="Zufall"
              tone="soft"
              icon={<ShuffleIcon size={19} />}
              onClick={() => {
                player.playTrackList(shuffleTracks(tracks), 0, meta);
              }}
            />
            <HeroRoundButton
              label="Alle an die Warteschlange hängen"
              onClick={() => {
                player.enqueueMany(tracks, meta);
              }}
            >
              <PlusIcon className="h-5 w-5" />
            </HeroRoundButton>
          </div>
        ) : null}
      </div>
      {directories.length > 0 ? (
        <div className="fd-grid">
          {directories.map((folder, index) => (
            <FolderTile
              key={folder.relativePath}
              folder={folder}
              index={index}
              onOpen={(tile) => {
                onOpenFolder(folder.relativePath, tile);
              }}
            />
          ))}
        </div>
      ) : null}
      {tracks.length > 0 ? (
        <PlaylistTrackList label="Titel im Ordner" tracks={tracks} ui={ui} />
      ) : null}
      {directories.length === 0 && tracks.length === 0 ? (
        <EmptyState
          title="Hier ist nichts"
          description="In diesem Ordner liegt keine Musik mehr."
        />
      ) : null}
    </div>
  );
}

function useFolder(path: string, libraryId: string | undefined) {
  return useQuery({
    queryKey: ['catalog', 'folders', { libraryId: libraryId ?? 'auto', path }],
    queryFn: () =>
      sonoraApi.browseFolders({ libraryId, path: path || undefined }),
  });
}

/**
 * Ordner: Öffnen taucht vom getippten Ordner aus in die Tiefe, die Ebenen
 * darüber bleiben als Karteikarten stehen und führen wieder hinaus.
 */
export function FoldersView({
  path,
  onOpenPath,
  ...shared
}: CatalogSharedProps & {
  path: string;
  onOpenPath: (path: string) => void;
}) {
  const reduceMotion = useReducedMotion() ?? false;
  const levelRef = useRef<HTMLDivElement | null>(null);
  const [origin, setOrigin] = useState('50% 120px');
  const [level, setLevel] = useState<{ path: string; direction: Direction }>({
    path,
    direction: 'in',
  });
  if (level.path !== path) {
    setLevel({
      path,
      direction: folderDepth(path) >= folderDepth(level.path) ? 'in' : 'out',
    });
  }
  const rootQuery = useFolder('', shared.libraryId);
  const ancestors = folderAncestors(
    path,
    rootQuery.data?.selectedLibrary?.name ?? 'Ordner',
  );

  return (
    <div>
      <nav aria-label="Übergeordnete Ordner">
        <AnimatePresence initial={false}>
          {ancestors.map((ancestor, index) => {
            const behind = ancestors.length - index;
            return (
              <motion.div
                key={ancestor.path}
                initial={{ height: 0, opacity: 0, y: 30 }}
                animate={{ height: 46, opacity: 1, y: 0 }}
                exit={{ height: 0, opacity: 0, y: 30 }}
                transition={SPRING.soft}
                style={{
                  marginInline: Math.min(4, behind) * 9,
                  filter: `brightness(${String(1 - Math.min(4, behind) * 0.07)})`,
                }}
              >
                <button
                  type="button"
                  onClick={() => {
                    onOpenPath(ancestor.path);
                  }}
                  className="fd-card st-focus flex h-[58px] w-full cursor-pointer items-start gap-2 px-4 pt-2.5 text-left text-[15px] font-medium"
                >
                  <ChevronLeftIcon className="mt-1 h-4 w-4 shrink-0" />
                  <span className="truncate leading-6">{ancestor.name}</span>
                </button>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </nav>
      <div
        ref={levelRef}
        className={`relative overflow-x-clip ${
          ancestors.length > 0
            ? 'fd-card fd-card--front -mx-1 min-h-[60vh] px-4 pt-6 sm:px-7'
            : ''
        }`}
      >
        <AnimatePresence
          mode="popLayout"
          initial={false}
          custom={level.direction}
        >
          <motion.div
            key={path}
            custom={level.direction}
            variants={levelVariants}
            initial="enter"
            animate="center"
            exit="exit"
            transition={
              reduceMotion
                ? { duration: 0 }
                : { ...SPRING.glide, opacity: { duration: 0.24 } }
            }
            style={{ transformOrigin: origin }}
            className="w-full"
          >
            <FolderLevel
              path={path}
              shared={shared}
              onOpenFolder={(next, tile) => {
                const frame = levelRef.current?.getBoundingClientRect();
                const box = tile.getBoundingClientRect();
                if (frame) {
                  setOrigin(
                    `${(box.left + box.width / 2 - frame.left).toFixed(0)}px ${(box.top + box.height / 2 - frame.top).toFixed(0)}px`,
                  );
                }
                onOpenPath(next);
              }}
            />
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}
