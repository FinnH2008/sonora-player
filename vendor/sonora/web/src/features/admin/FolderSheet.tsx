import type { FsMountRoot } from '@sonora/core';
import { useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { type FormEvent, useState } from 'react';
import { sonoraApi } from '../../client.js';
import { ChevronUpIcon, FolderIcon } from '../../components/StudioIcons.js';
import {
  Button,
  Disclosure,
  ErrorState,
  FormAlert,
  Input,
  Sheet,
  Skeleton,
  Switch,
} from '../../design-system/components.js';
import { FilterChips } from '../../studio/CatalogToolbar.js';
import { SPRING, staggerDelay } from '../../studio/motion.js';
import { rootName, titles } from './admin-model.js';
import { useAdminAction } from './useAdminAction.js';

/** Ordner auf dem Server durchsehen und als Mediathek verbinden. */
export function FolderSheet({
  open,
  roots,
  startRootId,
  onClose,
}: {
  open: boolean;
  roots: readonly FsMountRoot[];
  startRootId: string | null;
  onClose: () => void;
}) {
  const readable = roots.filter((root) => root.exists && root.readable);
  const [chosenRootId, setChosenRootId] = useState<string | null>(null);
  const rootId = chosenRootId ?? startRootId ?? readable[0]?.id ?? 'media_root';
  const [subpath, setSubpath] = useState('');
  const [name, setName] = useState('');
  const [typedPath, setTypedPath] = useState('');
  const [readsNow, setReadsNow] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { busy, run } = useAdminAction();
  const browseQuery = useQuery({
    queryKey: ['admin', 'fs-browse', rootId, subpath],
    queryFn: () => sonoraApi.adminBrowseFs(subpath, rootId),
    enabled: open,
  });
  const folder = browseQuery.data;
  const parent = folder?.parentRelativePath ?? null;
  const currentRoot = roots.find((root) => root.id === rootId);
  const folderName =
    folder?.relativePath.split('/').pop() ||
    (currentRoot ? rootName(currentRoot) : 'Musik');

  const go = (next: string) => {
    setSubpath(next);
    setName('');
    setError(null);
  };

  const close = () => {
    setChosenRootId(null);
    go('');
    setTypedPath('');
    onClose();
  };

  async function connect(event: FormEvent) {
    event.preventDefault();
    const rootPath = typedPath.trim() || folder?.currentPath;
    if (!rootPath) {
      setError('Wähle zuerst einen Ordner.');
      return;
    }
    const ok = await run(
      'connect',
      () =>
        sonoraApi.adminCreateLibrary({
          name: name.trim() || folderName,
          rootPath,
          isEnabled: true,
          autoScan: readsNow,
        }),
      [['admin'], ['catalog']],
      setError,
    );
    if (ok) close();
  }

  return (
    <Sheet open={open} onClose={close} title="Musikordner verbinden">
      <form
        noValidate
        className="space-y-5"
        onSubmit={(event) => {
          void connect(event);
        }}
      >
        {readable.length > 1 ? (
          <FilterChips
            label="Speicherort"
            value={rootId}
            onChange={(next) => {
              setChosenRootId(next);
              go('');
            }}
            options={readable.map((root) => ({
              id: root.id,
              label: rootName(root),
            }))}
          />
        ) : null}
        <div>
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className="break-words text-[20px] font-bold leading-tight">
                {folderName}
              </p>
              <p className="[overflow-wrap:anywhere] text-[14px] text-[var(--st-text-2)]">
                {folder
                  ? `${folder.currentPath}, ${titles(folder.audioFileCount)}`
                  : ' '}
              </p>
            </div>
            {parent !== null ? (
              <Button
                variant="secondary"
                onClick={() => {
                  go(parent);
                }}
              >
                <ChevronUpIcon className="h-4 w-4" />
                Eine Ebene hoch
              </Button>
            ) : null}
          </div>
          <div className="mt-3 max-h-[34dvh] overflow-y-auto">
            {browseQuery.isError ? (
              <ErrorState
                title="Dieser Ordner lässt sich nicht öffnen"
                message={browseQuery.error.message}
                onRetry={() => {
                  void browseQuery.refetch();
                }}
              />
            ) : !folder ? (
              <Skeleton variant="row" count={3} />
            ) : folder.directories.length === 0 ? (
              <p className="py-3 text-[15px] text-[var(--st-text-2)]">
                {folder.audioFileCount > 0
                  ? 'Hier gibt es keine Unterordner. Du kannst diesen Ordner verbinden.'
                  : 'Hier liegt keine Musik. Läuft Sonora in Docker, muss dein Musikordner als /music eingebunden sein.'}
              </p>
            ) : (
              <AnimatePresence mode="wait" initial={false}>
                <motion.ul key={`${rootId}:${subpath}`}>
                  {folder.directories.map((directory, index) => (
                    <motion.li
                      key={directory.relativePath}
                      initial={{ opacity: 0, x: 34 }}
                      animate={{ opacity: 1, x: 0 }}
                      transition={{
                        ...SPRING.soft,
                        delay: staggerDelay(index),
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          go(directory.relativePath);
                        }}
                        className="st-focus flex min-h-[52px] w-full cursor-pointer items-center gap-3 rounded-xl text-left"
                      >
                        <FolderIcon className="h-6 w-6 shrink-0 text-[var(--st-accent)]" />
                        <span className="min-w-0 flex-1 break-words text-[16px] font-medium">
                          {directory.name}
                        </span>
                        <span className="shrink-0 text-[14px] text-[var(--st-text-2)]">
                          {titles(directory.audioFileCount)}
                        </span>
                      </button>
                    </motion.li>
                  ))}
                </motion.ul>
              </AnimatePresence>
            )}
          </div>
        </div>
        <Input
          label="Name der Mediathek"
          placeholder={folderName}
          value={name}
          onChange={(event) => {
            setName(event.target.value);
          }}
        />
        <Disclosure title="Pfad selbst eingeben">
          <Input
            label="Pfad auf dem Server"
            placeholder={folder?.mediaRoot ?? '/music'}
            hint="Ersetzt den oben gewählten Ordner."
            value={typedPath}
            onChange={(event) => {
              setTypedPath(event.target.value);
            }}
          />
        </Disclosure>
        <Switch
          checked={readsNow}
          onChange={setReadsNow}
          label="Gleich einlesen"
        />
        {error ? <FormAlert message={error} /> : null}
        <Button type="submit" fullWidth disabled={busy !== null}>
          {busy
            ? 'Wird verbunden'
            : `${typedPath.trim() ? 'Pfad' : `„${folderName}“`} verbinden`}
        </Button>
      </form>
    </Sheet>
  );
}
