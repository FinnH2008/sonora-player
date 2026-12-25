import fs from 'node:fs';
import path from 'node:path';
import {
  type ScanFileError,
  type ScanRun,
  ValidationError,
} from '@sonora/core';
import type {
  SonoraRepositories,
  TrackScanIndexEntry,
  UpsertSkeletonTrackInput,
} from '@sonora/db';
import {
  type BackgroundEnrichmentManager,
  enrichPendingTracksInline,
} from './enrichment.js';
import {
  classifyCodec,
  computeFileSha256,
  detectDjRemixAndSetTag,
  inferPathMetadataFallback,
  isIgnoredMediaEntryName,
  resolveRealMediaPath,
  resolveSafeMediaPath,
  SUPPORTED_AUDIO_EXTENSIONS,
  yieldEventLoop,
} from './metadata-utils.js';

export {
  isIgnoredMediaEntryName,
  resolveRealMediaPath,
  resolveSafeMediaPath,
  SUPPORTED_AUDIO_EXTENSIONS,
};

const DEFAULT_STREAM_BATCH_SIZE = 150;
const EVENT_LOOP_YIELD_INTERVAL = 64;

export interface DiscoveredAudioFile {
  relativePath: string;
  fullPath: string;
  sizeBytes: number;
  mtimeMs: number;
}

export interface StreamLibraryAudioFilesOptions {
  signal?: AbortSignal | undefined;
  batchSize?: number | undefined;
  onError?: ((error: ScanFileError) => void) | undefined;
}

/**
 * Streams batches of discovered audio files from mediaRoot using Dirent filtering
 * so non-audio files never trigger stat() and regular files inside canonicalized
 * directories never trigger redundant realpath().
 */
export async function* streamLibraryAudioFiles(
  mediaRoot: string,
  options: StreamLibraryAudioFilesOptions = {},
): AsyncGenerator<DiscoveredAudioFile[], void, undefined> {
  const resolvedRoot = path.resolve(mediaRoot);
  if (options.signal?.aborted) {
    return;
  }

  let rootStat: fs.Stats;
  try {
    rootStat = await fs.promises.stat(resolvedRoot);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code ?? 'ENOENT';
    const message =
      code === 'EACCES' || code === 'EPERM'
        ? `Keine Leseberechtigung für '${resolvedRoot}' (${code}) – bitte Dateirechte für den Container-Benutzer prüfen.`
        : `Ordnerpfad '${resolvedRoot}' existiert im Container/Server nicht (${code}) – in Docker wird dein Host-Musikordner normalerweise unter '/music' eingebunden.`;
    options.onError?.({ filePath: resolvedRoot, error: message });
    return;
  }

  if (!rootStat.isDirectory()) {
    options.onError?.({
      filePath: resolvedRoot,
      error: `Pfad '${resolvedRoot}' ist kein Verzeichnis.`,
    });
    return;
  }

  let canonicalRoot: string;
  try {
    canonicalRoot = await fs.promises.realpath(resolvedRoot);
  } catch (err) {
    options.onError?.({
      filePath: resolvedRoot,
      error: `Cannot resolve root realpath: ${err instanceof Error ? err.message : String(err)}`,
    });
    return;
  }

  const batchSize = Math.max(1, options.batchSize ?? DEFAULT_STREAM_BATCH_SIZE);
  const visitedDirectories = new Set<string>();
  const dirStack: Array<{ relDir: string; fullDir: string }> = [
    { relDir: '', fullDir: resolvedRoot },
  ];
  let batch: DiscoveredAudioFile[] = [];
  let entryCounter = 0;

  while (dirStack.length > 0) {
    if (options.signal?.aborted) {
      return;
    }

    const current = dirStack.pop();
    if (!current) {
      break;
    }

    let canonicalDir: string;
    try {
      canonicalDir = await fs.promises.realpath(current.fullDir);
    } catch (err) {
      options.onError?.({
        filePath: current.relDir || '.',
        error: `Cannot resolve realpath: ${err instanceof Error ? err.message : String(err)}`,
      });
      continue;
    }

    const relToRoot = path.relative(canonicalRoot, canonicalDir);
    if (
      relToRoot === '..' ||
      relToRoot.startsWith(`..${path.sep}`) ||
      path.isAbsolute(relToRoot)
    ) {
      options.onError?.({
        filePath: current.relDir || '.',
        error: 'Der Verweis zeigt aus dem Musikordner heraus.',
      });
      continue;
    }

    if (visitedDirectories.has(canonicalDir)) {
      // Symlink loop detected — skip silently without hanging
      continue;
    }
    visitedDirectories.add(canonicalDir);

    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(canonicalDir, {
        withFileTypes: true,
      });
    } catch (err) {
      options.onError?.({
        filePath: current.relDir || '.',
        error: `Failed to read directory: ${err instanceof Error ? err.message : String(err)}`,
      });
      continue;
    }

    entries.sort((a, b) => a.name.localeCompare(b.name));
    const subDirs: Array<{ relDir: string; fullDir: string }> = [];
    const statCandidates: Array<{
      entryRelPath: string;
      safeFullPath: string;
      isSymlink: boolean;
      name: string;
    }> = [];

    for (const entry of entries) {
      if (options.signal?.aborted) {
        return;
      }

      entryCounter += 1;
      if (entryCounter % EVENT_LOOP_YIELD_INTERVAL === 0) {
        await yieldEventLoop();
        if (options.signal?.aborted) {
          return;
        }
      }

      if (isIgnoredMediaEntryName(entry.name)) {
        continue;
      }

      const entryRelPath =
        current.relDir === ''
          ? entry.name
          : path.posix.join(current.relDir, entry.name);
      let safeFullPath: string;
      try {
        safeFullPath = resolveSafeMediaPath(resolvedRoot, entryRelPath);
      } catch (err) {
        options.onError?.({
          filePath: entryRelPath,
          error: err instanceof Error ? err.message : String(err),
        });
        continue;
      }

      if (entry.isDirectory()) {
        subDirs.push({ relDir: entryRelPath, fullDir: safeFullPath });
        continue;
      }

      if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (!SUPPORTED_AUDIO_EXTENSIONS.has(ext)) {
          continue;
        }
        statCandidates.push({
          entryRelPath,
          safeFullPath,
          isSymlink: false,
          name: entry.name,
        });
        continue;
      }

      if (entry.isSymbolicLink()) {
        statCandidates.push({
          entryRelPath,
          safeFullPath,
          isSymlink: true,
          name: entry.name,
        });
        continue;
      }

      // DT_UNKNOWN fallback on NFS/CIFS/XFS/overlayfs mounts where readdir does not populate entry type
      try {
        const lstat = await fs.promises.lstat(safeFullPath);
        if (lstat.isDirectory()) {
          subDirs.push({ relDir: entryRelPath, fullDir: safeFullPath });
        } else if (lstat.isFile()) {
          const ext = path.extname(entry.name).toLowerCase();
          if (SUPPORTED_AUDIO_EXTENSIONS.has(ext)) {
            statCandidates.push({
              entryRelPath,
              safeFullPath,
              isSymlink: false,
              name: entry.name,
            });
          }
        } else if (lstat.isSymbolicLink()) {
          statCandidates.push({
            entryRelPath,
            safeFullPath,
            isSymlink: true,
            name: entry.name,
          });
        }
      } catch (err) {
        options.onError?.({
          filePath: entryRelPath,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    // Resolve stat() calls in bounded parallel chunks (16) for fast NAS/Docker mounts while keeping sorted order
    const STAT_CONCURRENCY = 16;
    for (
      let offset = 0;
      offset < statCandidates.length;
      offset += STAT_CONCURRENCY
    ) {
      if (options.signal?.aborted) {
        return;
      }
      const chunk = statCandidates.slice(offset, offset + STAT_CONCURRENCY);
      const settled = await Promise.all(
        chunk.map(async (candidate) => {
          try {
            const stat = await fs.promises.stat(candidate.safeFullPath);
            if (!candidate.isSymlink) {
              return {
                kind: 'file' as const,
                file: {
                  relativePath: candidate.entryRelPath,
                  fullPath: candidate.safeFullPath,
                  sizeBytes: stat.size,
                  mtimeMs: Math.trunc(stat.mtimeMs),
                },
              };
            }
            if (stat.isDirectory()) {
              return {
                kind: 'dir' as const,
                dir: {
                  relDir: candidate.entryRelPath,
                  fullDir: candidate.safeFullPath,
                },
              };
            }
            if (stat.isFile()) {
              const ext = path.extname(candidate.name).toLowerCase();
              if (!SUPPORTED_AUDIO_EXTENSIONS.has(ext)) {
                return { kind: 'skip' as const };
              }
              const canonicalFile = await fs.promises.realpath(
                candidate.safeFullPath,
              );
              const fileRelToRoot = path.relative(canonicalRoot, canonicalFile);
              if (
                fileRelToRoot === '..' ||
                fileRelToRoot.startsWith(`..${path.sep}`) ||
                path.isAbsolute(fileRelToRoot)
              ) {
                return {
                  kind: 'error' as const,
                  error: {
                    filePath: candidate.entryRelPath,
                    error: 'Der Verweis zeigt aus dem Musikordner heraus.',
                  },
                };
              }
              return {
                kind: 'file' as const,
                file: {
                  relativePath: candidate.entryRelPath,
                  fullPath: candidate.safeFullPath,
                  sizeBytes: stat.size,
                  mtimeMs: Math.trunc(stat.mtimeMs),
                },
              };
            }
            return { kind: 'skip' as const };
          } catch (err) {
            return {
              kind: 'error' as const,
              error: {
                filePath: candidate.entryRelPath,
                error: `Filesystem stat failed: ${err instanceof Error ? err.message : String(err)}`,
              },
            };
          }
        }),
      );

      for (const result of settled) {
        if (result.kind === 'dir') {
          subDirs.push(result.dir);
        } else if (result.kind === 'error') {
          options.onError?.(result.error);
        } else if (result.kind === 'file') {
          batch.push(result.file);
          if (batch.length >= batchSize) {
            yield batch;
            batch = [];
          }
        }
      }
      await yieldEventLoop();
    }

    // Push subdirectories in reverse sorted order so DFS pops in sorted order
    subDirs.sort((a, b) => a.relDir.localeCompare(b.relDir));
    for (let i = subDirs.length - 1; i >= 0; i -= 1) {
      const subDir = subDirs[i];
      if (subDir) {
        dirStack.push(subDir);
      }
    }
  }

  if (batch.length > 0 && !options.signal?.aborted) {
    yield batch;
  }
}

/** Zählt nur Namen, ohne Dateien zu öffnen. `null`, wenn abgebrochen. */
async function countAudioFiles(
  rootPath: string,
  signal: AbortSignal,
): Promise<number | null> {
  const open = [rootPath];
  let total = 0;
  for (let dir = open.pop(); dir !== undefined; dir = open.pop()) {
    if (signal.aborted) return null;
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (isIgnoredMediaEntryName(entry.name)) continue;
      if (entry.isDirectory()) {
        open.push(path.join(dir, entry.name));
      } else if (
        SUPPORTED_AUDIO_EXTENSIONS.has(path.extname(entry.name).toLowerCase())
      ) {
        total += 1;
      }
    }
  }
  return total;
}

export interface ScanProgressSnapshot {
  scanRunId: string;
  libraryId: string;
  status: 'running' | 'completed' | 'failed';
  filesScanned: number;
  totalFilesDiscovered: number;
  /** Erwartete Dateien insgesamt; `null`, solange noch gezählt wird. */
  totalFilesExpected: number | null;
  tracksAdded: number;
  tracksUpdated: number;
  tracksMoved: number;
  tracksSoftDeleted: number;
  errors: ScanFileError[];
}

export interface ScanLibraryOptions {
  triggeredByUserId?: string | null | undefined;
  coverCacheDir?: string | undefined;
  forceRescan?: boolean | undefined;
  enrichInline?: boolean | undefined;
  signal?: AbortSignal | undefined;
  onProgress?: ((progress: ScanProgressSnapshot) => void) | undefined;
}

export async function scanLibrary(
  repos: SonoraRepositories,
  libraryId: string,
  options: ScanLibraryOptions = {},
): Promise<ScanRun> {
  const retryDbWrite = async <T>(fn: () => T): Promise<T> => {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      try {
        return fn();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const isBusy =
          /SQLITE_BUSY|database is locked|database table is locked/i.test(msg);
        if (!isBusy || attempt === 3) {
          throw err;
        }
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 120 * (attempt + 1));
        });
      }
    }
    return fn();
  };

  const library = await retryDbWrite(() =>
    repos.libraries.getLibraryById(libraryId),
  );
  const coverCacheDir = options.coverCacheDir ?? path.resolve('./data/covers');
  const enrichInline = options.enrichInline ?? true;

  const scanRun = await retryDbWrite(() =>
    repos.scanRuns.startScanRun({
      libraryId,
      triggeredByUserId: options.triggeredByUserId ?? null,
    }),
  );

  const stats = {
    filesScanned: 0,
    tracksAdded: 0,
    tracksUpdated: 0,
    tracksMoved: 0,
    tracksSoftDeleted: 0,
    errors: [] as ScanFileError[],
  };

  let totalDiscoveredSoFar = 0;
  let totalExpected: number | null = null;
  const counting = new AbortController();

  const emitProgress = (status: ScanProgressSnapshot['status'] = 'running') => {
    if (options.onProgress) {
      options.onProgress({
        scanRunId: scanRun.id,
        libraryId,
        status,
        filesScanned: stats.filesScanned,
        totalFilesDiscovered: Math.max(
          stats.filesScanned,
          totalDiscoveredSoFar,
        ),
        totalFilesExpected:
          status === 'completed' ? stats.filesScanned : totalExpected,
        tracksAdded: stats.tracksAdded,
        tracksUpdated: stats.tracksUpdated,
        tracksMoved: stats.tracksMoved,
        tracksSoftDeleted: stats.tracksSoftDeleted,
        errors: [...stats.errors],
      });
    }
  };

  const safeFinishScanRun = async (
    status: 'completed' | 'failed',
  ): Promise<ScanRun> => {
    return retryDbWrite(() =>
      repos.scanRuns.finishScanRun(scanRun.id, status, stats),
    );
  };

  try {
    const scanIndex = await retryDbWrite(() =>
      repos.catalog.listTrackScanIndex(libraryId),
    );
    const existingByPath = new Map<string, TrackScanIndexEntry>();
    const existingByFoldedPath = new Map<string, TrackScanIndexEntry>();
    const existingBySize = new Map<number, TrackScanIndexEntry[]>();

    for (const entry of scanIndex) {
      existingByPath.set(entry.filePath, entry);
      const folded = entry.filePath.normalize('NFC').toLowerCase();
      if (!existingByFoldedPath.has(folded) || entry.deletedAt === null) {
        existingByFoldedPath.set(folded, entry);
      }
      const bucket = existingBySize.get(entry.fileSizeBytes);
      if (bucket) {
        bucket.push(entry);
      } else {
        existingBySize.set(entry.fileSizeBytes, [entry]);
      }
    }

    const seenRelativePaths = new Set<string>();
    const claimedMoveTrackIds = new Set<string>();
    const activeSeenTrackIds = new Set<string>();
    const newlyAddedTrackIds = new Set<string>();
    const diskPresenceCache = new Map<string, boolean>();
    const walkErrors: ScanFileError[] = [];

    const isMissingForMove = async (
      candidate: TrackScanIndexEntry,
    ): Promise<boolean> => {
      if (
        claimedMoveTrackIds.has(candidate.id) ||
        activeSeenTrackIds.has(candidate.id)
      ) {
        return false;
      }
      if (candidate.deletedAt !== null) {
        return true;
      }
      if (seenRelativePaths.has(candidate.filePath)) {
        return false;
      }
      const cached = diskPresenceCache.get(candidate.filePath);
      if (cached !== undefined) {
        return !cached;
      }
      try {
        const candidatePath = resolveSafeMediaPath(
          library.rootPath,
          candidate.filePath,
        );
        await fs.promises.access(candidatePath, fs.constants.F_OK);
        diskPresenceCache.set(candidate.filePath, true);
        return false;
      } catch {
        diskPresenceCache.set(candidate.filePath, false);
        return true;
      }
    };

    const knownCount = scanIndex.filter((entry) => !entry.deletedAt).length;
    if (knownCount > 0) {
      totalExpected = knownCount;
    } else if (options.onProgress) {
      // Beim ersten Einlesen zählt ein zweiter, leichter Durchgang voraus.
      const signal = options.signal
        ? AbortSignal.any([options.signal, counting.signal])
        : counting.signal;
      void countAudioFiles(library.rootPath, signal).then((total) => {
        if (total !== null) totalExpected = total;
      });
    }
    emitProgress('running');

    for await (const batch of streamLibraryAudioFiles(library.rootPath, {
      batchSize: DEFAULT_STREAM_BATCH_SIZE,
      ...(options.signal ? { signal: options.signal } : {}),
      onError: (err) => {
        walkErrors.push(err);
        stats.errors.push(err);
      },
    })) {
      if (options.signal?.aborted) {
        stats.errors.push({
          filePath: '.',
          error: 'Scan aborted due to server shutdown',
        });
        emitProgress('failed');
        return await safeFinishScanRun('failed');
      }

      totalDiscoveredSoFar += batch.length;
      const skeletonBatch: UpsertSkeletonTrackInput[] = [];
      const batchExistingActivePaths = new Set<string>();

      for (const file of batch) {
        if (options.signal?.aborted) {
          stats.errors.push({
            filePath: '.',
            error: 'Scan aborted due to server shutdown',
          });
          emitProgress('failed');
          return await safeFinishScanRun('failed');
        }

        stats.filesScanned += 1;
        seenRelativePaths.add(file.relativePath);

        try {
          const existingAtPath = existingByPath.get(file.relativePath);
          if (existingAtPath && existingAtPath.deletedAt === null) {
            activeSeenTrackIds.add(existingAtPath.id);
          }

          if (file.sizeBytes === 0) {
            throw new ValidationError('Die Datei ist leer.');
          }

          // Case-insensitive / NFD-vs-NFC path normalization check on SMB/NTFS/APFS shares
          if (!existingAtPath) {
            const foldedCandidate = existingByFoldedPath.get(
              file.relativePath.normalize('NFC').toLowerCase(),
            );
            if (
              foldedCandidate &&
              !claimedMoveTrackIds.has(foldedCandidate.id) &&
              !activeSeenTrackIds.has(foldedCandidate.id) &&
              foldedCandidate.fileSizeBytes === file.sizeBytes
            ) {
              let sameUnderlyingFile = foldedCandidate.deletedAt !== null;
              if (!sameUnderlyingFile) {
                try {
                  const oldAbs = path.resolve(
                    library.rootPath,
                    foldedCandidate.filePath,
                  );
                  const [oldReal, newReal] = await Promise.all([
                    fs.promises.realpath(oldAbs),
                    fs.promises.realpath(file.fullPath),
                  ]);
                  sameUnderlyingFile = oldReal === newReal;
                } catch {
                  sameUnderlyingFile = true;
                }
              }
              if (sameUnderlyingFile) {
                claimedMoveTrackIds.add(foldedCandidate.id);
                activeSeenTrackIds.add(foldedCandidate.id);
                await retryDbWrite(() =>
                  repos.catalog.moveTrackPath(
                    foldedCandidate.id,
                    file.relativePath,
                    file.mtimeMs,
                  ),
                );
                stats.tracksMoved += 1;
                continue;
              }
            }
          }

          // Fast incremental skip check BEFORE inferPathMetadataFallback
          if (
            existingAtPath &&
            existingAtPath.deletedAt === null &&
            existingAtPath.fileSizeBytes === file.sizeBytes &&
            existingAtPath.fileMtimeMs === file.mtimeMs &&
            !options.forceRescan
          ) {
            if (
              existingAtPath.metadataStatus === 'enriched' ||
              existingAtPath.metadataStatus === 'discovered'
            ) {
              continue;
            }
          }

          let fileHashSha256 =
            existingAtPath &&
            !existingAtPath.fileHashSha256.startsWith('pending:') &&
            existingAtPath.fileSizeBytes === file.sizeBytes &&
            existingAtPath.fileMtimeMs === file.mtimeMs
              ? existingAtPath.fileHashSha256
              : `pending:${String(file.sizeBytes)}:${String(file.mtimeMs)}`;

          // Move detection: compute full SHA-256 ONLY when !existingAtPath AND a missing/soft-deleted track shares the exact fileSizeBytes
          if (!existingAtPath) {
            const sizeCandidates = existingBySize.get(file.sizeBytes);
            if (sizeCandidates && sizeCandidates.length > 0) {
              const missingCandidates: TrackScanIndexEntry[] = [];
              for (const candidate of sizeCandidates) {
                if (await isMissingForMove(candidate)) {
                  missingCandidates.push(candidate);
                }
              }

              if (missingCandidates.length > 0) {
                fileHashSha256 = await computeFileSha256(
                  file.fullPath,
                  options.signal,
                );
                const pendingKey = `pending:${String(file.sizeBytes)}:${String(file.mtimeMs)}`;
                const movedCandidate = missingCandidates.find(
                  (candidate) =>
                    !claimedMoveTrackIds.has(candidate.id) &&
                    (candidate.fileHashSha256 === fileHashSha256 ||
                      candidate.fileHashSha256 === pendingKey),
                );
                if (movedCandidate) {
                  claimedMoveTrackIds.add(movedCandidate.id);
                  activeSeenTrackIds.add(movedCandidate.id);
                  await retryDbWrite(() =>
                    repos.catalog.moveTrackPath(
                      movedCandidate.id,
                      file.relativePath,
                      file.mtimeMs,
                    ),
                  );
                  stats.tracksMoved += 1;
                  continue;
                }
              }
            }
          }

          const pathFallback = inferPathMetadataFallback(file.relativePath);
          const ext = path.extname(file.relativePath);
          const { codec, container } = classifyCodec(ext, undefined);
          const djDetection = detectDjRemixAndSetTag({
            title: pathFallback.title,
            albumTitle: pathFallback.album,
            filePath: file.relativePath,
            libraryName: library.name,
          });

          if (existingAtPath && existingAtPath.deletedAt === null) {
            batchExistingActivePaths.add(file.relativePath);
          }

          skeletonBatch.push({
            libraryId,
            filePath: file.relativePath,
            fileSizeBytes: file.sizeBytes,
            fileMtimeMs: file.mtimeMs,
            fileHashSha256,
            codec,
            container,
            title: pathFallback.title,
            artistName: pathFallback.artist ?? 'Unknown Artist',
            albumTitle: pathFallback.album ?? 'Unknown Album',
            albumArtistName: pathFallback.artist,
            trackNumber: pathFallback.trackNumber,
            discNumber: pathFallback.discNumber ?? 1,
            releaseYear: pathFallback.year,
            isDjRemix: djDetection.isDjRemix,
            setTag: djDetection.setTag,
          });
        } catch (err) {
          stats.errors.push({
            filePath: file.relativePath,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }

      if (skeletonBatch.length > 0) {
        let batchRes: ReturnType<
          typeof repos.catalog.ingestSkeletonTracksBatch
        > | null = null;
        let lastBatchErr: unknown = null;
        for (let attempt = 0; attempt < 3; attempt += 1) {
          try {
            batchRes = repos.catalog.ingestSkeletonTracksBatch(skeletonBatch);
            lastBatchErr = null;
            break;
          } catch (err) {
            lastBatchErr = err;
            const msg = err instanceof Error ? err.message : String(err);
            const isBusy =
              /SQLITE_BUSY|database is locked|database table is locked/i.test(
                msg,
              );
            if (!isBusy) {
              break;
            }
            await new Promise<void>((resolve) => {
              setTimeout(resolve, 150 * (attempt + 1));
            });
          }
        }

        if (batchRes) {
          stats.tracksAdded += batchRes.added;
          stats.tracksUpdated += batchRes.updated;
          for (const t of batchRes.tracks) {
            activeSeenTrackIds.add(t.id);
            if (!batchExistingActivePaths.has(t.filePath)) {
              newlyAddedTrackIds.add(t.id);
            }
          }
        } else if (lastBatchErr !== null) {
          // Isolate any single bad record instead of failing the entire scan run
          for (const singleItem of skeletonBatch) {
            try {
              const singleRes = await retryDbWrite(() =>
                repos.catalog.ingestSkeletonTracksBatch([singleItem]),
              );
              stats.tracksAdded += singleRes.added;
              stats.tracksUpdated += singleRes.updated;
              for (const t of singleRes.tracks) {
                activeSeenTrackIds.add(t.id);
                if (!batchExistingActivePaths.has(t.filePath)) {
                  newlyAddedTrackIds.add(t.id);
                }
              }
            } catch (singleErr) {
              stats.errors.push({
                filePath: singleItem.filePath,
                error:
                  singleErr instanceof Error
                    ? singleErr.message
                    : String(singleErr),
              });
            }
            await yieldEventLoop();
          }
        }
      }

      try {
        repos.scanRuns.updateProgress(scanRun.id, stats);
      } catch {
        // Non-fatal progress tick error — next batch will update progress
      }
      emitProgress('running');
      await yieldEventLoop();
    }

    if (options.signal?.aborted) {
      stats.errors.push({
        filePath: '.',
        error: 'Scan aborted due to server shutdown',
      });
      emitProgress('failed');
      return await safeFinishScanRun('failed');
    }

    const activeExistingCount = scanIndex.reduce(
      (sum, t) => (t.deletedAt === null ? sum + 1 : sum),
      0,
    );
    if (totalDiscoveredSoFar === 0 && walkErrors.length > 0) {
      emitProgress('failed');
      return await safeFinishScanRun('failed');
    }
    if (totalDiscoveredSoFar === 0 && activeExistingCount >= 10) {
      stats.errors.push({
        filePath: '.',
        error:
          'Medienordner enthält aktuell 0 Audiodateien bei aktiver Mediathek (Schutz vor getrenntem NAS-/Volume-Mount — keine Titel gelöscht)',
      });
      emitProgress('failed');
      return await safeFinishScanRun('failed');
    }

    const erroredDirPrefixes = walkErrors
      .map((e) => e.filePath.replace(/\/+$/, ''))
      .filter((p) => p.length > 0 && p !== '.');
    const isUnderErroredDir = (relPath: string): boolean =>
      erroredDirPrefixes.some(
        (prefix) => relPath === prefix || relPath.startsWith(`${prefix}/`),
      );

    // Soft-delete any previously active track that is no longer present and was not moved
    const toSoftDeleteIds: string[] = [];
    for (const track of scanIndex) {
      if (
        track.deletedAt === null &&
        !activeSeenTrackIds.has(track.id) &&
        !claimedMoveTrackIds.has(track.id) &&
        !isUnderErroredDir(track.filePath)
      ) {
        toSoftDeleteIds.push(track.id);
      }
    }

    if (toSoftDeleteIds.length > 0) {
      stats.tracksSoftDeleted += await retryDbWrite(() =>
        repos.catalog.softDeleteTracksBatch(toSoftDeleteIds),
      );
    }

    let prunedOrphans = false;
    if (enrichInline && !options.signal?.aborted) {
      const failedNewIds: string[] = [];
      await enrichPendingTracksInline({
        repos,
        libraryId,
        coverCacheDir,
        ...(options.signal ? { signal: options.signal } : {}),
        onTrackFailed: (track, errorMessage) => {
          stats.errors.push({
            filePath: track.filePath,
            error: errorMessage,
          });
          if (newlyAddedTrackIds.has(track.id)) {
            failedNewIds.push(track.id);
            if (stats.tracksAdded > 0) {
              stats.tracksAdded -= 1;
            }
          }
        },
      });

      if (failedNewIds.length > 0) {
        await retryDbWrite(() =>
          repos.catalog.softDeleteTracksBatch(failedNewIds),
        );
        await retryDbWrite(() => repos.catalog.pruneOrphanedEntities());
        prunedOrphans = true;
      }
      await retryDbWrite(() => repos.catalog.mergeSplitAlbums());
    }

    if (options.signal?.aborted) {
      stats.errors.push({
        filePath: '.',
        error: 'Scan aborted due to server shutdown',
      });
      emitProgress('failed');
      return await safeFinishScanRun('failed');
    }

    if (!prunedOrphans && stats.tracksSoftDeleted > 0) {
      await retryDbWrite(() => repos.catalog.pruneOrphanedEntities());
    }

    await retryDbWrite(() => repos.libraries.markScanned(libraryId));
    const finished = await safeFinishScanRun('completed');

    emitProgress('completed');
    return finished;
  } catch (err) {
    stats.errors.push({
      filePath: '.',
      error: err instanceof Error ? err.message : String(err),
    });
    try {
      emitProgress('failed');
      return await safeFinishScanRun('failed');
    } catch {
      throw err;
    }
  } finally {
    counting.abort();
  }
}

export interface BackgroundScanManagerOptions {
  coverCacheDir?: string | undefined;
  enrichmentManager?: BackgroundEnrichmentManager | undefined;
  onScanCompleted?: ((run: ScanRun) => void) | undefined;
}

export class BackgroundScanManager {
  private readonly coverCacheDir: string | undefined;
  private readonly enrichmentManager: BackgroundEnrichmentManager | undefined;
  private readonly onScanCompleted: ((run: ScanRun) => void) | undefined;
  private readonly activeScans = new Map<string, Promise<ScanRun>>();
  private readonly pendingForceRescans = new Set<string>();
  private readonly abortControllers = new Map<string, AbortController>();
  private readonly latestProgress = new Map<string, ScanProgressSnapshot>();

  constructor(
    repos: SonoraRepositories,
    coverCacheDir?: string,
    options?: BackgroundScanManagerOptions,
  );
  constructor(
    repos: SonoraRepositories,
    options?: BackgroundScanManagerOptions,
  );
  constructor(
    private readonly repos: SonoraRepositories,
    coverCacheDirOrOptions?: string | BackgroundScanManagerOptions,
    maybeOptions?: BackgroundScanManagerOptions,
  ) {
    if (typeof coverCacheDirOrOptions === 'string') {
      this.coverCacheDir = coverCacheDirOrOptions;
      this.enrichmentManager = maybeOptions?.enrichmentManager;
      this.onScanCompleted = maybeOptions?.onScanCompleted;
    } else {
      const opts = coverCacheDirOrOptions ?? maybeOptions;
      this.coverCacheDir = opts?.coverCacheDir;
      this.enrichmentManager = opts?.enrichmentManager;
      this.onScanCompleted = opts?.onScanCompleted;
    }
  }

  public isScanning(libraryId: string): boolean {
    return this.activeScans.has(libraryId);
  }

  public getProgress(libraryId: string): ScanProgressSnapshot | null {
    return this.latestProgress.get(libraryId) ?? null;
  }

  public stopAll(): void {
    this.pendingForceRescans.clear();
    for (const controller of this.abortControllers.values()) {
      controller.abort();
    }
  }

  public async shutdown(timeoutMs = 5000): Promise<void> {
    this.stopAll();
    if (this.activeScans.size === 0) {
      return;
    }
    await Promise.race([
      Promise.allSettled(Array.from(this.activeScans.values())),
      new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, timeoutMs);
        timer.unref();
      }),
    ]);
  }

  public triggerScan(
    libraryId: string,
    triggeredByUserId?: string | null,
    options?: { forceRescan?: boolean; waitForCompletion?: boolean },
  ): Promise<ScanRun> {
    const existing = this.activeScans.get(libraryId);
    if (existing) {
      if (options?.forceRescan) {
        this.pendingForceRescans.add(libraryId);
        return existing.then(() =>
          this.triggerScan(libraryId, triggeredByUserId, options),
        );
      }
      return existing;
    }

    this.pendingForceRescans.delete(libraryId);
    const controller = new AbortController();
    this.abortControllers.set(libraryId, controller);
    const enrichInline = Boolean(options?.waitForCompletion);

    const scanOptions: ScanLibraryOptions = {
      triggeredByUserId: triggeredByUserId ?? null,
      ...(options?.forceRescan ? { forceRescan: true } : {}),
      enrichInline,
      signal: controller.signal,
      onProgress: (snapshot) => {
        this.latestProgress.set(libraryId, snapshot);
      },
    };
    if (this.coverCacheDir !== undefined) {
      scanOptions.coverCacheDir = this.coverCacheDir;
    }

    const promise = scanLibrary(this.repos, libraryId, scanOptions)
      .then((run) => {
        if (
          !enrichInline &&
          run.status === 'completed' &&
          !controller.signal.aborted
        ) {
          this.enrichmentManager?.start(libraryId);
        }
        if (this.onScanCompleted) {
          try {
            this.onScanCompleted(run);
          } catch {
            // Ignore completion callback errors
          }
        }
        return run;
      })
      .finally(() => {
        this.abortControllers.delete(libraryId);
        this.activeScans.delete(libraryId);
      });

    this.activeScans.set(libraryId, promise);
    return promise;
  }
}
