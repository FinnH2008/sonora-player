import type { FsMountRoot, Library } from '@sonora/core';
import { motion } from 'motion/react';
import { type FormEvent, useEffect, useState } from 'react';
import type { AdminBrowseFsResponseDto } from '../../client.js';
import {
  CheckIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  FolderIcon,
  RefreshIcon,
} from '../../components/StudioIcons.js';
import {
  Button,
  Disclosure,
  FormAlert,
  IconButton,
  Input,
  Tabs,
} from '../../design-system/components.js';
import { FilterChips } from '../../studio/CatalogToolbar.js';
import { SPRING } from '../../studio/motion.js';
import { FolderGuide } from './FolderGuide.js';
import { RisingItem, StepFooter } from './SetupParts.js';

export interface MountDiscoveryStepProps {
  fsRoots: FsMountRoot[];
  selectedRootId: string | undefined;
  browseData: AdminBrowseFsResponseDto | null;
  isBrowsing: boolean;
  connectingRootPath: string | null;
  libraries: Library[];
  newLibName: string;
  newLibPath: string;
  stepError: string | null;
  onChangeLibName: (value: string) => void;
  onChangeLibPath: (value: string) => void;
  onReloadBrowser: (subpath: string, rootId?: string) => Promise<void>;
  onConnectCandidateMount: (root: FsMountRoot) => Promise<void>;
  onAddLibrary: (e: FormEvent) => Promise<void>;
  onBack: () => void;
  onContinue: () => void;
}

type DiscoveryMode = 'volumes' | 'browse';

/** Ordner mit Musik zuerst, bereits verbundene ganz oben. */
export function sortRootsByMusic(roots: readonly FsMountRoot[]): FsMountRoot[] {
  return [...roots].sort(
    (a, b) =>
      Number(Boolean(b.alreadyRegisteredLibraryId)) -
        Number(Boolean(a.alreadyRegisteredLibraryId)) ||
      b.audioFileCount - a.audioFileCount,
  );
}

export function MountDiscoveryStep({
  fsRoots,
  selectedRootId,
  browseData,
  isBrowsing,
  connectingRootPath,
  libraries,
  newLibName,
  newLibPath,
  stepError,
  onChangeLibName,
  onChangeLibPath,
  onReloadBrowser,
  onConnectCandidateMount,
  onAddLibrary,
  onBack,
  onContinue,
}: MountDiscoveryStepProps) {
  const [mode, setMode] = useState<DiscoveryMode>(
    fsRoots.length > 0 ? 'volumes' : 'browse',
  );
  const [userToggledMode, setUserToggledMode] = useState(false);
  const [isAddingManual, setIsAddingManual] = useState(false);

  useEffect(() => {
    if (!userToggledMode && fsRoots.length > 0 && mode !== 'volumes') {
      setMode('volumes');
    }
  }, [fsRoots.length, mode, userToggledMode]);

  const hasMusic = fsRoots.some((root) => root.audioFileCount > 0);
  const readableRoots = fsRoots.filter((r) => r.readable);
  const activeRootId = browseData?.rootId ?? selectedRootId;

  // Ordner, die oben schon als verbunden stehen, nicht doppelt zeigen.
  const listedIds = new Set(
    mode === 'volumes'
      ? fsRoots.map((root) => root.alreadyRegisteredLibraryId)
      : [],
  );
  const unlistedLibraries = libraries.filter(
    (library) => !listedIds.has(library.id),
  );

  async function handleManualSubmit(e: FormEvent) {
    setIsAddingManual(true);
    try {
      await onAddLibrary(e);
    } finally {
      setIsAddingManual(false);
    }
  }

  const browsedLabel =
    browseData?.relativePath.split('/').pop() ||
    (fsRoots.find((root) => root.id === browseData?.rootId)?.label ?? 'Musik');

  function openBrowser(rootId?: string) {
    setUserToggledMode(true);
    setMode('browse');
    if (rootId !== undefined) void onReloadBrowser('', rootId);
  }

  return (
    <div className="space-y-5">
      <div className="flex items-end justify-between gap-2">
        <div className="min-w-0 flex-1">
          {' '}
          <Tabs
            ariaLabel="Ordner wählen"
            activeId={mode}
            onChange={(id) => {
              setUserToggledMode(true);
              setMode(id === 'browse' ? 'browse' : 'volumes');
            }}
            items={[
              {
                id: 'volumes',
                label: 'Gefunden',
                badge: fsRoots.length > 0 ? String(fsRoots.length) : undefined,
              },
              { id: 'browse', label: 'Selbst suchen' },
            ]}
          />
        </div>
        <IconButton
          label="Ordner neu prüfen"
          onClick={() => {
            void onReloadBrowser(browseData?.relativePath ?? '', activeRootId);
          }}
        >
          <RefreshIcon
            className={`h-5 w-5 ${isBrowsing ? 'animate-spin motion-reduce:animate-none' : ''}`}
          />
        </IconButton>
      </div>

      {mode === 'volumes' ? (
        fsRoots.length === 0 ? (
          <div className="space-y-3 rounded-[20px] bg-[var(--st-fill)] p-5">
            <p className="text-[17px] font-semibold">
              {isBrowsing ? 'Suche nach Musik…' : 'Kein Ordner gefunden'}
            </p>
            {isBrowsing ? null : (
              <>
                <p className="text-[15px] leading-relaxed text-[var(--st-text-2)]">
                  Sonora sieht nur, was du ihm freigibst. So geht es:
                </p>
                <FolderGuide />
              </>
            )}
          </div>
        ) : (
          <ul className="flex flex-col gap-2.5">
            <li className={hasMusic ? 'order-last' : ''}>
              <Disclosure
                key={String(hasMusic)}
                title={
                  hasMusic
                    ? 'Deine Musik ist nicht dabei?'
                    : 'So findet Sonora deine Musik'
                }
                summary="Ordner auf dem Server freigeben"
                defaultOpen={!hasMusic}
              >
                <FolderGuide />
              </Disclosure>
            </li>
            {sortRootsByMusic(fsRoots).map((root, index) => (
              <li key={`${root.id}:${root.path}`}>
                <RisingItem index={index}>
                  <RootCard
                    root={root}
                    isConnecting={connectingRootPath === root.path}
                    onBrowse={() => {
                      openBrowser(root.id);
                    }}
                    onConnect={() => {
                      void onConnectCandidateMount(root);
                    }}
                  />
                </RisingItem>
              </li>
            ))}
          </ul>
        )
      ) : (
        <div className="space-y-5">
          {readableRoots.length > 1 ? (
            <FilterChips
              label="Laufwerk"
              options={readableRoots.map((root) => ({
                id: root.id,
                label: root.label,
              }))}
              value={activeRootId ?? ''}
              onChange={(rootId) => {
                void onReloadBrowser('', rootId);
              }}
            />
          ) : null}

          <div className="overflow-hidden rounded-[20px] bg-[var(--st-fill)]">
            <div className="flex items-center gap-2 border-b border-[var(--st-hairline)] py-2 pl-4 pr-2">
              <FolderIcon className="h-5 w-5 shrink-0 text-[var(--st-accent)]" />
              <span className="min-w-0 flex-1 break-all py-1.5 text-[15px] font-semibold">
                {browseData?.currentPath ?? 'Lade Ordner…'}
              </span>
              {typeof browseData?.parentRelativePath === 'string' ? (
                <IconButton
                  label="Eine Ebene höher"
                  onClick={() => {
                    void onReloadBrowser(
                      browseData.parentRelativePath ?? '',
                      browseData.rootId ?? selectedRootId,
                    );
                  }}
                >
                  <ChevronUpIcon className="h-5 w-5" />
                </IconButton>
              ) : null}
            </div>
            {browseData && browseData.directories.length > 0 ? (
              <ul className="max-h-[240px] overflow-y-auto">
                {browseData.directories.map((directory) => (
                  <li key={directory.relativePath}>
                    <button
                      type="button"
                      onClick={() => {
                        void onReloadBrowser(
                          directory.relativePath,
                          browseData.rootId ?? selectedRootId,
                        );
                      }}
                      className="st-focus flex min-h-12 w-full cursor-pointer items-center gap-3 px-4 py-2 text-left transition-colors hover:bg-[var(--st-fill)]"
                    >
                      <span className="min-w-0 flex-1 break-words text-[16px]">
                        {directory.name}
                      </span>
                      <span className="st-tabular shrink-0 text-[13px] text-[var(--st-text-2)]">
                        {describeAudioFiles(directory.audioFileCount)}
                      </span>
                      <ChevronRightIcon className="h-4 w-4 shrink-0 text-[var(--st-text-3)]" />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-4 py-3.5 text-[15px] text-[var(--st-text-2)]">
                {isBrowsing
                  ? 'Lade Ordner…'
                  : `Keine Unterordner, ${describeAudioFiles(browseData?.audioFileCount ?? 0)} direkt hier.`}
              </p>
            )}
            {browseData ? (
              <div className="border-t border-[var(--st-hairline)] p-3">
                <Button
                  variant="secondary"
                  fullWidth
                  onClick={() => {
                    onChangeLibPath(browseData.currentPath);
                    onChangeLibName(browsedLabel);
                  }}
                >
                  Diesen Ordner nehmen
                </Button>
              </div>
            ) : null}
          </div>

          <form
            onSubmit={(event) => {
              void handleManualSubmit(event);
            }}
            className="space-y-4"
            noValidate
          >
            <Input
              label="Ordnerpfad"
              autoCapitalize="none"
              placeholder={browseData?.mediaRoot ?? '/music'}
              value={newLibPath}
              onChange={(event) => {
                onChangeLibPath(event.target.value);
              }}
            />
            <Input
              label="Name in der Mediathek"
              placeholder="Meine Musik"
              value={newLibName}
              onChange={(event) => {
                onChangeLibName(event.target.value);
              }}
            />
            <Button type="submit" fullWidth disabled={isAddingManual}>
              {isAddingManual ? 'Verbinde…' : 'Ordner verbinden'}
            </Button>
          </form>
        </div>
      )}

      {unlistedLibraries.length > 0 ? (
        <section aria-label="Verbundene Ordner" className="space-y-2">
          <h2 className="text-[13px] text-[var(--st-text-2)]">Verbunden</h2>
          <ul className="space-y-2">
            {unlistedLibraries.map((library) => (
              <li
                key={library.id}
                className="flex items-start gap-3 rounded-[16px] bg-[var(--st-fill)] px-4 py-3"
              >
                <CheckIcon className="mt-0.5 h-5 w-5 shrink-0 text-[var(--sn-success)]" />
                <span className="min-w-0">
                  <span className="block break-words text-[16px] font-semibold">
                    {library.name}
                  </span>
                  <span className="block break-all text-[13px] text-[var(--st-text-2)]">
                    {library.rootPath}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {stepError ? <FormAlert tone="danger" message={stepError} /> : null}

      <StepFooter onBack={onBack}>
        <Button
          variant={libraries.length > 0 ? 'primary' : 'ghost'}
          onClick={onContinue}
        >
          {libraries.length > 0 ? 'Weiter' : 'Später verbinden'}
          <ChevronRightIcon className="h-4 w-4 shrink-0" />
        </Button>
      </StepFooter>
    </div>
  );
}

function describeAudioFiles(count: number): string {
  if (count === 0) return 'keine Musik';
  return count === 1 ? '1 Titel' : `${count.toLocaleString('de-DE')} Titel`;
}

function RootCard({
  root,
  isConnecting,
  onBrowse,
  onConnect,
}: {
  root: FsMountRoot;
  isConnecting: boolean;
  onBrowse: () => void;
  onConnect: () => void;
}) {
  const isConnected = Boolean(root.alreadyRegisteredLibraryId);
  const usable = root.exists && root.readable;
  return (
    <div className="rounded-[20px] bg-[var(--st-fill)] p-4">
      <div className="flex items-start gap-3.5">
        <span
          aria-hidden="true"
          className={`grid h-11 w-11 shrink-0 place-items-center rounded-full transition-colors duration-300 ${
            isConnected
              ? 'bg-[var(--st-accent)] text-[var(--sn-accent-contrast)]'
              : 'bg-[var(--st-fill)] text-[var(--st-text-2)]'
          }`}
        >
          <motion.span
            key={isConnected ? 'connected' : 'open'}
            initial={{ scale: 0.4, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={SPRING.bouncy}
          >
            {isConnected ? (
              <CheckIcon className="h-5 w-5" />
            ) : (
              <FolderIcon className="h-5 w-5" />
            )}
          </motion.span>
        </span>
        <div className="min-w-0 flex-1">
          <p className="break-words text-[17px] font-semibold">{root.label}</p>
          <p className="break-all text-[14px] text-[var(--st-text-2)]">
            {root.path}
          </p>
          {usable ? (
            <p className="st-tabular mt-0.5 text-[14px] text-[var(--st-text-2)]">
              {describeAudioFiles(root.audioFileCount)}
              {isConnected ? ', verbunden' : ''}
            </p>
          ) : (
            <p className="mt-1.5 text-[14px] text-[var(--sn-danger)]">
              {root.exists
                ? 'Der Server darf diesen Ordner nicht lesen. Prüfe die Rechte (PUID und PGID).'
                : 'Diesen Ordner gibt es nicht. Prüfe, ob er in Docker eingebunden ist.'}
            </p>
          )}
        </div>
      </div>
      {usable && !isConnected ? (
        <div className="mt-3.5 flex gap-2">
          <Button
            variant={root.audioFileCount > 0 ? 'primary' : 'secondary'}
            disabled={isConnecting}
            onClick={onConnect}
          >
            {isConnecting ? 'Verbinde…' : 'Verbinden'}
          </Button>
          <Button variant="ghost" onClick={onBrowse}>
            Öffnen
          </Button>
        </div>
      ) : null}
    </div>
  );
}
