import fs from 'node:fs';
import path from 'node:path';
import type { FastifyBaseLogger } from 'fastify';
import {
  type EnvConfig,
  ForbiddenError,
  type FsMountRoot,
  type Library,
  NotFoundError,
  parseExtraMediaRoots,
  ValidationError,
} from '@sonora/core';
import type { SonoraRepositories } from '@sonora/db';
import {
  type BackgroundAnalysisManager,
  type BackgroundEnrichmentManager,
  type BackgroundScanManager,
  isIgnoredMediaEntryName,
  SUPPORTED_AUDIO_EXTENSIONS,
} from '@sonora/scanner';
import { sha256Hex } from './crypto.js';

export const FORBIDDEN_SYSTEM_PREFIXES = [
  '/etc',
  '/proc',
  '/sys',
  '/dev',
  '/root',
  '/bin',
  '/sbin',
  '/lib',
  '/lib64',
  '/usr',
  '/boot',
  '/run',
  '/var/log',
  '/var/cache',
  '/var/run',
  '/windows',
  '/system32',
] as const;

const SYSTEM_MOUNT_CANDIDATES = ['/music', '/media', '/mnt'] as const;
const MAX_WATCHED_DIRS_PER_LIBRARY = 512;
const MAX_WATCH_DEPTH = 8;

export interface DirectoryAccessStatus {
  exists: boolean;
  readable: boolean;
  errorCode: string | null;
  canonicalPath: string | null;
}

function yieldEventLoop(): Promise<void> {
  return new Promise((resolve) => {
    setImmediate(resolve);
  });
}

export function assertAllowedMediaDirectoryPath(targetPath: string): void {
  const normalizedPosix = targetPath
    .replace(/\\/g, '/')
    .replace(/^[a-zA-Z]:/, '')
    .replace(/\/+$/, '')
    .toLowerCase();
  if (normalizedPosix === '') {
    throw new ForbiddenError(
      'Das ganze System lässt sich nicht als Musikordner verbinden. Wähle einen Unterordner.',
    );
  }
  for (const prefix of FORBIDDEN_SYSTEM_PREFIXES) {
    const lowerPrefix = prefix.toLowerCase();
    if (
      normalizedPosix === lowerPrefix ||
      normalizedPosix.startsWith(`${lowerPrefix}/`)
    ) {
      throw new ForbiddenError(
        `${targetPath} gehört zum System und lässt sich nicht verbinden.`,
      );
    }
  }
}

export function isForbiddenSystemPath(targetPath: string): boolean {
  try {
    assertAllowedMediaDirectoryPath(targetPath);
    return false;
  } catch {
    return true;
  }
}

export function checkDirectoryAccess(dirPath: string): DirectoryAccessStatus {
  let stat: fs.Stats;
  try {
    stat = fs.statSync(dirPath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code ?? 'ENOENT';
    if (code === 'EACCES' || code === 'EPERM') {
      return {
        exists: true,
        readable: false,
        errorCode: code,
        canonicalPath: null,
      };
    }
    return {
      exists: false,
      readable: false,
      errorCode: code,
      canonicalPath: null,
    };
  }

  if (!stat.isDirectory()) {
    return {
      exists: true,
      readable: false,
      errorCode: 'ENOTDIR',
      canonicalPath: null,
    };
  }

  let canonicalPath: string;
  try {
    canonicalPath = fs.realpathSync(dirPath);
  } catch {
    canonicalPath = path.resolve(dirPath);
  }

  try {
    const dir = fs.opendirSync(dirPath);
    dir.closeSync();
    return {
      exists: true,
      readable: true,
      errorCode: null,
      canonicalPath,
    };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code ?? 'EACCES';
    return {
      exists: true,
      readable: false,
      errorCode: code,
      canonicalPath,
    };
  }
}

export async function checkDirectoryAccessAsync(
  dirPath: string,
): Promise<DirectoryAccessStatus> {
  let stat: fs.Stats;
  try {
    stat = await fs.promises.stat(dirPath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code ?? 'ENOENT';
    if (code === 'EACCES' || code === 'EPERM') {
      return {
        exists: true,
        readable: false,
        errorCode: code,
        canonicalPath: null,
      };
    }
    return {
      exists: false,
      readable: false,
      errorCode: code,
      canonicalPath: null,
    };
  }

  if (!stat.isDirectory()) {
    return {
      exists: true,
      readable: false,
      errorCode: 'ENOTDIR',
      canonicalPath: null,
    };
  }

  let canonicalPath: string;
  try {
    canonicalPath = await fs.promises.realpath(dirPath);
  } catch {
    canonicalPath = path.resolve(dirPath);
  }

  try {
    const dir = await fs.promises.opendir(dirPath);
    await dir.close();
    return {
      exists: true,
      readable: true,
      errorCode: null,
      canonicalPath,
    };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code ?? 'EACCES';
    return {
      exists: true,
      readable: false,
      errorCode: code,
      canonicalPath,
    };
  }
}

export async function countAudioFilesDetailsAsync(
  dirPath: string,
  maxDepth = 6,
  maxCount = 5000,
  maxDirs = 600,
): Promise<{ directAudioFileCount: number; audioFileCount: number }> {
  let rootReal: string;
  try {
    rootReal = await fs.promises.realpath(dirPath);
  } catch {
    return { directAudioFileCount: 0, audioFileCount: 0 };
  }
  if (isForbiddenSystemPath(rootReal)) {
    return { directAudioFileCount: 0, audioFileCount: 0 };
  }

  const isContainedAllowedRealPath = (targetReal: string): boolean => {
    if (isForbiddenSystemPath(targetReal)) {
      return false;
    }
    const rel = path.relative(rootReal, targetReal);
    return (
      rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel)
    );
  };

  let directAudioFileCount = 0;
  let audioFileCount = 0;
  let visitedDirsCount = 0;
  let processedEntries = 0;
  const visitedRealDirs = new Set<string>();
  const stack: Array<{ dir: string; depth: number }> = [
    { dir: dirPath, depth: 0 },
  ];

  while (
    stack.length > 0 &&
    audioFileCount < maxCount &&
    visitedDirsCount < maxDirs
  ) {
    const current = stack.pop();
    if (!current || current.depth > maxDepth) {
      continue;
    }

    let realDir: string;
    try {
      realDir = await fs.promises.realpath(current.dir);
    } catch {
      continue;
    }
    if (!isContainedAllowedRealPath(realDir) || visitedRealDirs.has(realDir)) {
      continue;
    }
    visitedRealDirs.add(realDir);
    visitedDirsCount += 1;

    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(realDir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (audioFileCount >= maxCount) {
        break;
      }
      processedEntries += 1;
      if (processedEntries % 64 === 0) {
        await yieldEventLoop();
      }
      if (isIgnoredMediaEntryName(entry.name)) {
        continue;
      }
      const entryPath = path.join(realDir, entry.name);
      let isFile = entry.isFile();
      let isDirectory = entry.isDirectory();
      let isSymbolicLink = entry.isSymbolicLink();
      if (!isFile && !isDirectory && !isSymbolicLink) {
        try {
          const entryStat = await fs.promises.lstat(entryPath);
          isFile = entryStat.isFile();
          isDirectory = entryStat.isDirectory();
          isSymbolicLink = entryStat.isSymbolicLink();
        } catch {
          continue;
        }
      }
      if (isFile) {
        const ext = path.extname(entry.name).toLowerCase();
        if (SUPPORTED_AUDIO_EXTENSIONS.has(ext)) {
          audioFileCount += 1;
          if (current.depth === 0) {
            directAudioFileCount += 1;
          }
        }
      } else if (isDirectory && current.depth < maxDepth) {
        stack.push({ dir: entryPath, depth: current.depth + 1 });
      } else if (isSymbolicLink) {
        try {
          const targetReal = await fs.promises.realpath(entryPath);
          if (!isContainedAllowedRealPath(targetReal)) {
            continue;
          }
          const stat = await fs.promises.stat(targetReal);
          if (stat.isFile()) {
            const ext = path.extname(entry.name).toLowerCase();
            if (SUPPORTED_AUDIO_EXTENSIONS.has(ext)) {
              audioFileCount += 1;
              if (current.depth === 0) {
                directAudioFileCount += 1;
              }
            }
          } else if (stat.isDirectory() && current.depth < maxDepth) {
            stack.push({ dir: targetReal, depth: current.depth + 1 });
          }
        } catch {
          // Ignore broken symlink
        }
      }
    }
  }

  return { directAudioFileCount, audioFileCount };
}

export async function countAudioFilesRecursiveAsync(
  dirPath: string,
  maxDepth = 5,
  maxCount = 10000,
): Promise<number> {
  const details = await countAudioFilesDetailsAsync(
    dirPath,
    maxDepth,
    maxCount,
    1000,
  );
  return details.audioFileCount;
}

export async function discoverAudioMountCandidatesAsync(
  config: EnvConfig,
  existingLibraries: readonly Library[],
): Promise<FsMountRoot[]> {
  const roots: FsMountRoot[] = [];
  const seenKeys = new Set<string>();
  const registeredByPath = new Map<string, string>();

  for (const lib of existingLibraries) {
    registeredByPath.set(path.resolve(lib.rootPath), lib.id);
    try {
      registeredByPath.set(await fs.promises.realpath(lib.rootPath), lib.id);
    } catch {
      // Ignore missing lib path on disk
    }
  }

  const addCandidate = async (params: {
    id?: string;
    rawPath: string;
    label: string;
    source: FsMountRoot['source'];
    alwaysInclude: boolean;
  }): Promise<void> => {
    const resolvedPath = path.resolve(params.rawPath);
    if (isForbiddenSystemPath(resolvedPath)) {
      return;
    }

    const access = await checkDirectoryAccessAsync(resolvedPath);
    const keyPath = access.canonicalPath ?? resolvedPath;
    if (isForbiddenSystemPath(keyPath) || seenKeys.has(keyPath)) {
      return;
    }

    const counts = access.readable
      ? await countAudioFilesDetailsAsync(keyPath)
      : { directAudioFileCount: 0, audioFileCount: 0 };
    const alreadyRegisteredLibraryId =
      registeredByPath.get(keyPath) ??
      registeredByPath.get(resolvedPath) ??
      null;

    if (
      !params.alwaysInclude &&
      (!access.exists ||
        (access.readable &&
          counts.audioFileCount === 0 &&
          alreadyRegisteredLibraryId === null))
    ) {
      return;
    }

    seenKeys.add(keyPath);
    const id =
      params.id ?? `${params.source}_${sha256Hex(keyPath).slice(0, 12)}`;

    roots.push({
      id,
      label: params.label,
      path: keyPath,
      source: params.source,
      exists: access.exists,
      readable: access.readable,
      errorCode: access.errorCode,
      directAudioFileCount: counts.directAudioFileCount,
      audioFileCount: counts.audioFileCount,
      alreadyRegisteredLibraryId,
    });
  };

  await addCandidate({
    id: 'media_root',
    rawPath: config.MEDIA_ROOT,
    label: 'Musik',
    source: 'media_root',
    alwaysInclude: true,
  });

  for (const extraRoot of parseExtraMediaRoots(config.EXTRA_MEDIA_ROOTS)) {
    const resolvedExtra = path.resolve(extraRoot);
    await addCandidate({
      rawPath: resolvedExtra,
      label: path.basename(resolvedExtra) || resolvedExtra,
      source: 'extra_media_root',
      alwaysInclude: true,
    });
  }

  for (const sysRoot of SYSTEM_MOUNT_CANDIDATES) {
    const parentAccess = await checkDirectoryAccessAsync(sysRoot);
    if (!parentAccess.exists) {
      continue;
    }

    await addCandidate({
      rawPath: sysRoot,
      label: path.basename(sysRoot),
      source: 'system_mount',
      alwaysInclude: false,
    });

    if ((sysRoot === '/media' || sysRoot === '/mnt') && parentAccess.readable) {
      try {
        const parentStat = await fs.promises.stat(sysRoot);
        const children = await fs.promises.readdir(sysRoot, {
          withFileTypes: true,
        });
        for (const child of children) {
          if (isIgnoredMediaEntryName(child.name)) {
            continue;
          }
          if (child.isFile()) {
            continue;
          }
          const childPath = path.join(sysRoot, child.name);
          try {
            const childStat = await fs.promises.stat(childPath);
            if (!childStat.isDirectory()) {
              continue;
            }
            if (childStat.dev !== parentStat.dev || child.name.length > 0) {
              await addCandidate({
                rawPath: childPath,
                label: child.name,
                source: 'system_mount',
                alwaysInclude: true,
              });
            }
          } catch {
            await addCandidate({
              rawPath: childPath,
              label: child.name,
              source: 'system_mount',
              alwaysInclude: true,
            });
          }
        }
      } catch {
        // Ignore directory listing errors
      }
    }
  }

  return roots;
}

export async function resolveBrowseRootPath(params: {
  config: EnvConfig;
  existingLibraries: readonly Library[];
  rootIdOrPath?: string | undefined;
}): Promise<{ rootId: string; rootPath: string }> {
  const candidates = await discoverAudioMountCandidatesAsync(
    params.config,
    params.existingLibraries,
  );
  const rawParam = params.rootIdOrPath?.trim();
  if (!rawParam) {
    const primary =
      candidates.find((c) => c.id === 'media_root') ?? candidates[0];
    if (!primary) {
      return {
        rootId: 'media_root',
        rootPath: path.resolve(params.config.MEDIA_ROOT),
      };
    }
    return { rootId: primary.id, rootPath: primary.path };
  }

  const byId = candidates.find((c) => c.id === rawParam);
  if (byId) {
    return { rootId: byId.id, rootPath: byId.path };
  }

  const byPath = candidates.find(
    (c) => path.resolve(c.path) === path.resolve(rawParam),
  );
  if (byPath) {
    return { rootId: byPath.id, rootPath: byPath.path };
  }

  const byLib = params.existingLibraries.find(
    (lib) =>
      lib.id === rawParam ||
      path.resolve(lib.rootPath) === path.resolve(rawParam),
  );
  if (byLib) {
    return { rootId: byLib.id, rootPath: path.resolve(byLib.rootPath) };
  }

  throw new NotFoundError(`Den Musikordner ${rawParam} gibt es nicht.`);
}

export interface LibrarySyncServiceOptions {
  config: EnvConfig;
  repos: SonoraRepositories;
  scanManager: BackgroundScanManager;
  enrichmentManager?: BackgroundEnrichmentManager | undefined;
  analysisManager?: BackgroundAnalysisManager | undefined;
  logger?:
    Pick<FastifyBaseLogger, 'info' | 'warn' | 'debug' | 'error'> | undefined;
}

export class LibrarySyncService {
  private readonly watchers = new Map<string, fs.FSWatcher[]>();
  private readonly debounceTimers = new Map<
    string,
    ReturnType<typeof setTimeout>
  >();
  private readonly dirtyLibraries = new Set<string>();
  private readonly activeSyncLibraries = new Set<string>();
  private scheduleTimer: ReturnType<typeof setInterval> | null = null;
  private refreshGeneration = 0;
  private closed = false;

  constructor(private readonly options: LibrarySyncServiceOptions) {}

  public isWatcherEnabled(): boolean {
    try {
      const setting = this.options.repos.settings.getSetting(
        'scan.watcher_enabled',
      );
      if (typeof setting.value === 'boolean') {
        return setting.value;
      }
      if (setting.value === 'true' || setting.value === 'false') {
        return setting.value === 'true';
      }
    } catch {
      // Setting not explicitly stored; use env default
    }
    return this.options.config.FS_WATCHER_ENABLED;
  }

  public getScheduleIntervalMinutes(): number {
    try {
      const setting = this.options.repos.settings.getSetting(
        'scan.schedule_interval_minutes',
      );
      if (typeof setting.value === 'number' && Number.isFinite(setting.value)) {
        return Math.max(0, Math.min(10_080, Math.round(setting.value)));
      }
      if (typeof setting.value === 'string' && setting.value.trim() !== '') {
        const parsed = Number(setting.value);
        if (Number.isFinite(parsed)) {
          return Math.max(0, Math.min(10_080, Math.round(parsed)));
        }
      }
    } catch {
      // Setting not set
    }
    return 0;
  }

  public getStatus(): {
    watcherEnabled: boolean;
    watchedLibrariesCount: number;
    watchedDirectoryCount: number;
    scheduleIntervalMinutes: number;
  } {
    let watchedDirectoryCount = 0;
    for (const list of this.watchers.values()) {
      watchedDirectoryCount += list.length;
    }
    return {
      watcherEnabled: this.isWatcherEnabled(),
      watchedLibrariesCount: this.watchers.size,
      watchedDirectoryCount,
      scheduleIntervalMinutes: this.getScheduleIntervalMinutes(),
    };
  }

  public start(): void {
    this.closed = false;
    this.refresh();
  }

  public refresh(): void {
    if (this.closed) {
      return;
    }
    this.refreshGeneration += 1;
    const currentGeneration = this.refreshGeneration;
    this.teardownWatchersAndTimers();

    const enabledLibraries =
      this.options.repos.libraries.listEnabledLibraries();
    if (this.isWatcherEnabled()) {
      for (const library of enabledLibraries) {
        void this.attachWatchersForLibrary(library, currentGeneration).catch(
          (err: unknown) => {
            this.options.logger?.warn(
              { err, libraryId: library.id },
              'Failed to attach filesystem watchers for library',
            );
          },
        );
      }
    }

    const scheduleMinutes = this.getScheduleIntervalMinutes();
    if (scheduleMinutes > 0) {
      const intervalMs = scheduleMinutes * 60_000;
      this.scheduleTimer = setInterval(() => {
        if (this.closed) return;
        try {
          const libs = this.options.repos.libraries.listEnabledLibraries();
          for (const lib of libs) {
            void this.runLibraryScanAndAnalysis(lib.id);
          }
        } catch (err) {
          this.options.logger?.warn(
            { err },
            'Scheduled library sync check failed',
          );
        }
      }, intervalMs);
      this.scheduleTimer.unref();
    }
  }

  public close(): void {
    this.closed = true;
    this.refreshGeneration += 1;
    this.teardownWatchersAndTimers();
  }

  private teardownWatchersAndTimers(): void {
    if (this.scheduleTimer !== null) {
      clearInterval(this.scheduleTimer);
      this.scheduleTimer = null;
    }
    for (const timer of this.debounceTimers.values()) {
      clearTimeout(timer);
    }
    this.debounceTimers.clear();
    this.dirtyLibraries.clear();

    for (const list of this.watchers.values()) {
      for (const watcher of list) {
        try {
          watcher.close();
        } catch {
          // Ignore close errors
        }
      }
    }
    this.watchers.clear();
  }

  private scheduleDebouncedScan(libraryId: string): void {
    if (this.closed) {
      return;
    }
    if (
      this.activeSyncLibraries.has(libraryId) ||
      this.options.scanManager.isScanning(libraryId)
    ) {
      this.dirtyLibraries.add(libraryId);
    }

    const existing = this.debounceTimers.get(libraryId);
    if (existing) {
      clearTimeout(existing);
    }

    const debounceMs = Math.max(
      100,
      this.options.config.FS_WATCHER_DEBOUNCE_MS,
    );
    const timer = setTimeout(() => {
      this.debounceTimers.delete(libraryId);
      if (this.closed) {
        return;
      }
      void this.runLibraryScanAndAnalysis(libraryId);
    }, debounceMs);
    timer.unref();
    this.debounceTimers.set(libraryId, timer);
  }

  private async runLibraryScanAndAnalysis(libraryId: string): Promise<void> {
    if (this.closed) {
      return;
    }
    if (this.activeSyncLibraries.has(libraryId)) {
      this.dirtyLibraries.add(libraryId);
      return;
    }

    this.activeSyncLibraries.add(libraryId);
    try {
      do {
        this.dirtyLibraries.delete(libraryId);
        if (this.closed) {
          break;
        }

        if (this.options.analysisManager?.getStatus().running) {
          this.options.analysisManager.pause();
        }

        const run = await this.options.scanManager.triggerScan(libraryId);
        if (this.closed) {
          break;
        }

        if (this.options.enrichmentManager && run.status === 'completed') {
          this.options.enrichmentManager.start(libraryId);
          await this.options.enrichmentManager.waitForIdle();
        }

        if (
          !this.closed &&
          this.options.analysisManager?.isEnabled() &&
          (run.tracksAdded > 0 ||
            run.tracksUpdated > 0 ||
            this.options.repos.audioFeatures.getCounts().pendingTracks > 0)
        ) {
          void this.options.analysisManager.start().catch((err: unknown) => {
            this.options.logger?.warn(
              { err, libraryId },
              'Post-sync background audio analysis failed',
            );
          });
        }
      } while (!this.closed && this.dirtyLibraries.has(libraryId));
    } catch (err) {
      this.options.logger?.warn(
        { err, libraryId },
        'Automatic library sync scan failed',
      );
    } finally {
      this.activeSyncLibraries.delete(libraryId);
    }
  }

  private async attachWatchersForLibrary(
    library: Library,
    generation: number,
  ): Promise<void> {
    const access = await checkDirectoryAccessAsync(library.rootPath);
    if (
      !access.exists ||
      !access.readable ||
      this.closed ||
      generation !== this.refreshGeneration
    ) {
      return;
    }

    const libraryWatchers: fs.FSWatcher[] = [];
    const queue: Array<{ dir: string; depth: number }> = [
      { dir: library.rootPath, depth: 0 },
    ];
    const visited = new Set<string>();

    const closeOpenedWatchers = (): void => {
      for (const w of libraryWatchers) {
        try {
          w.close();
        } catch {
          // Ignore close error
        }
      }
    };

    while (
      queue.length > 0 &&
      libraryWatchers.length < MAX_WATCHED_DIRS_PER_LIBRARY
    ) {
      if (this.closed || generation !== this.refreshGeneration) {
        closeOpenedWatchers();
        return;
      }

      const current = queue.shift();
      if (!current) {
        break;
      }

      let realDir: string;
      try {
        realDir = await fs.promises.realpath(current.dir);
      } catch {
        continue;
      }
      if (this.closed || generation !== this.refreshGeneration) {
        closeOpenedWatchers();
        return;
      }
      if (visited.has(realDir)) {
        continue;
      }
      visited.add(realDir);

      try {
        const watcher = fs.watch(
          realDir,
          { persistent: false },
          (_eventType, filename) => {
            if (this.closed) {
              return;
            }
            if (
              typeof filename === 'string' &&
              (filename.startsWith('.') || filename.endsWith('.tmp'))
            ) {
              return;
            }
            this.scheduleDebouncedScan(library.id);
          },
        );
        watcher.on('error', (err) => {
          this.options.logger?.warn(
            { err, libraryId: library.id, dir: realDir },
            'Filesystem watcher error on library directory',
          );
        });
        libraryWatchers.push(watcher);
      } catch (err) {
        const code = (err as NodeJS.ErrnoException | undefined)?.code;
        if (code === 'ENOSPC' || code === 'EMFILE') {
          this.options.logger?.warn(
            { err, libraryId: library.id, code },
            'Inotify/file descriptor watch limit reached; stopping deeper watchers for library',
          );
          break;
        }
      }

      if (current.depth < MAX_WATCH_DEPTH) {
        try {
          const entries = await fs.promises.readdir(realDir, {
            withFileTypes: true,
          });
          for (const entry of entries) {
            if (isIgnoredMediaEntryName(entry.name)) {
              continue;
            }
            let isDir = entry.isDirectory();
            if (!isDir && !entry.isFile() && !entry.isSymbolicLink()) {
              try {
                const entryStat = await fs.promises.lstat(
                  path.join(realDir, entry.name),
                );
                isDir = entryStat.isDirectory();
              } catch {
                continue;
              }
            }
            if (isDir) {
              queue.push({
                dir: path.join(realDir, entry.name),
                depth: current.depth + 1,
              });
            }
          }
        } catch {
          // Ignore unreadable subdirectories
        }
      }

      if (libraryWatchers.length % 32 === 0) {
        await yieldEventLoop();
      }
    }

    if (
      libraryWatchers.length >= MAX_WATCHED_DIRS_PER_LIBRARY &&
      queue.length > 0
    ) {
      this.options.logger?.warn(
        {
          libraryId: library.id,
          maxWatchedDirs: MAX_WATCHED_DIRS_PER_LIBRARY,
          remainingDirectories: queue.length,
        },
        'Directory watcher limit (>512 directories) reached for library; deeper subdirectories will sync on scheduled scans',
      );
    }

    if (this.closed || generation !== this.refreshGeneration) {
      closeOpenedWatchers();
      return;
    }

    if (libraryWatchers.length > 0) {
      this.watchers.set(library.id, libraryWatchers);
    }
  }
}

export function validatePositiveIntSetting(
  raw: unknown,
  min: number,
  max: number,
  label: string,
): number {
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isInteger(num) || num < min || num > max) {
    throw new ValidationError(
      `${label} muss zwischen ${String(min)} und ${String(max)} liegen.`,
    );
  }
  return num;
}
