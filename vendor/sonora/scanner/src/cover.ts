import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { type IPicture } from 'music-metadata';
import { ValidationError } from '@sonora/core';
import {
  type FolderEntryIndex,
  getCachedFolderEntries,
  readSafeBinaryFile,
} from './metadata-utils.js';

const COVER_STEM_RANK: ReadonlyArray<string> = [
  'cover',
  'folder',
  'front',
  'album',
  'artwork',
  'poster',
  'thumb',
  'default',
];
const COVER_SUBFOLDER_CANDIDATES: ReadonlyArray<string> = [
  'artwork',
  'covers',
  'cover',
  'scans',
  'art',
];
const COVER_EXT_RANK: Record<string, number> = {
  '.jpg': 0,
  '.jpeg': 1,
  '.png': 2,
  '.webp': 3,
};
const FFMPEG_RESIZE_TIMEOUT_MS = 45_000;
const MAX_CONCURRENT_COVER_RESIZES = 2;

class AsyncConcurrencyQueue {
  private active = 0;
  private readonly waiters: Array<() => void> = [];

  constructor(private readonly maxConcurrent: number) {}

  async run<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (signal?.aborted) {
      throw new ValidationError('Cover art processing aborted');
    }
    if (this.active >= this.maxConcurrent) {
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => {
          const idx = this.waiters.indexOf(wake);
          if (idx !== -1) {
            this.waiters.splice(idx, 1);
          }
          reject(new ValidationError('Cover art processing aborted'));
        };
        const wake = () => {
          if (signal) {
            signal.removeEventListener('abort', onAbort);
          }
          resolve();
        };
        if (signal) {
          signal.addEventListener('abort', onAbort, { once: true });
        }
        this.waiters.push(wake);
      });
    }

    this.active += 1;
    try {
      return await task();
    } finally {
      this.active -= 1;
      const next = this.waiters.shift();
      if (next) {
        next();
      }
    }
  }
}

const coverFfmpegQueue = new AsyncConcurrencyQueue(
  MAX_CONCURRENT_COVER_RESIZES,
);
const inFlightCoverJobs = new Map<string, Promise<string | null>>();

function extensionForMime(mimeType: string): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes('png')) return '.png';
  if (lower.includes('webp')) return '.webp';
  return '.jpg';
}

async function fileExistsAsync(targetPath: string): Promise<boolean> {
  try {
    await fs.promises.access(targetPath, fs.constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

function runFfmpegCoverCommand(
  args: string[],
  checkOutputs: string[],
  signal?: AbortSignal,
): Promise<boolean> {
  if (signal?.aborted) {
    return Promise.resolve(false);
  }

  return new Promise((resolve) => {
    const child = spawn('ffmpeg', args, {
      shell: false,
      stdio: 'ignore',
      windowsHide: true,
    });

    let settled = false;
    let forceKillTimer: ReturnType<typeof setTimeout> | undefined;

    const cleanup = () => {
      clearTimeout(timer);
      if (forceKillTimer) {
        clearTimeout(forceKillTimer);
        forceKillTimer = undefined;
      }
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
    };

    const killChild = () => {
      if (!child.killed) {
        child.kill('SIGTERM');
        forceKillTimer = setTimeout(() => {
          if (child.exitCode === null && child.signalCode === null) {
            child.kill('SIGKILL');
          }
        }, 1000);
        forceKillTimer.unref();
      }
    };

    const finish = (ok: boolean): void => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(ok);
    };

    const onAbort = () => {
      killChild();
      finish(false);
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    const timer = setTimeout(() => {
      killChild();
      finish(false);
    }, FFMPEG_RESIZE_TIMEOUT_MS);
    timer.unref();

    child.on('error', () => {
      finish(false);
    });
    child.on('close', (code) => {
      if (code !== 0 || signal?.aborted) {
        finish(false);
        return;
      }
      void Promise.all(checkOutputs.map((p) => fileExistsAsync(p))).then(
        (existsList) => {
          finish(existsList.every(Boolean));
        },
        () => {
          finish(false);
        },
      );
    });
  });
}

async function resizeCoverDualWithFfmpeg(
  sourcePath: string,
  thumb256Path: string,
  thumb512Path: string,
  signal?: AbortSignal,
): Promise<boolean> {
  const suffix = `${String(process.pid)}.${crypto.randomUUID()}.tmp.jpg`;
  const temp256 = `${thumb256Path}.${suffix}`;
  const temp512 = `${thumb512Path}.${suffix}`;
  const ok = await runFfmpegCoverCommand(
    [
      '-y',
      '-loglevel',
      'error',
      '-i',
      sourcePath,
      '-filter_complex',
      '[0:v]split=2[s256][s512];[s256]scale=256:256:force_original_aspect_ratio=decrease[o256];[s512]scale=512:512:force_original_aspect_ratio=decrease[o512]',
      '-map',
      '[o256]',
      '-frames:v',
      '1',
      temp256,
      '-map',
      '[o512]',
      '-frames:v',
      '1',
      temp512,
    ],
    [temp256, temp512],
    signal,
  );
  if (!ok) {
    await Promise.all([
      fs.promises.unlink(temp256).catch(() => undefined),
      fs.promises.unlink(temp512).catch(() => undefined),
    ]);
    return false;
  }
  try {
    await Promise.all([
      fs.promises.rename(temp256, thumb256Path),
      fs.promises.rename(temp512, thumb512Path),
    ]);
    return true;
  } catch {
    await Promise.all([
      fs.promises.unlink(temp256).catch(() => undefined),
      fs.promises.unlink(temp512).catch(() => undefined),
    ]);
    return false;
  }
}

async function resizeCoverSingleWithFfmpeg(
  sourcePath: string,
  targetPath: string,
  sizePx: number,
  signal?: AbortSignal,
): Promise<boolean> {
  const tempTarget = `${targetPath}.${String(process.pid)}.${crypto.randomUUID()}.tmp.jpg`;
  const ok = await runFfmpegCoverCommand(
    [
      '-y',
      '-loglevel',
      'error',
      '-i',
      sourcePath,
      '-vf',
      `scale=${String(sizePx)}:${String(sizePx)}:force_original_aspect_ratio=decrease`,
      '-frames:v',
      '1',
      tempTarget,
    ],
    [tempTarget],
    signal,
  );
  if (!ok) {
    await fs.promises.unlink(tempTarget).catch(() => undefined);
    return false;
  }
  try {
    await fs.promises.rename(tempTarget, targetPath);
    return true;
  } catch {
    await fs.promises.unlink(tempTarget).catch(() => undefined);
    return false;
  }
}

export function hasValidImageMagicBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 4) {
    return false;
  }
  const b0 = bytes[0];
  const b1 = bytes[1];
  const b2 = bytes[2];
  const b3 = bytes[3];
  // JPEG: FF D8 FF
  if (b0 === 0xff && b1 === 0xd8 && b2 === 0xff) {
    return true;
  }
  // PNG: 89 50 4E 47
  if (b0 === 0x89 && b1 === 0x50 && b2 === 0x4e && b3 === 0x47) {
    return true;
  }
  // GIF: 47 49 46 38 (GIF8)
  if (b0 === 0x47 && b1 === 0x49 && b2 === 0x46 && b3 === 0x38) {
    return true;
  }
  // BMP: 42 4D (BM)
  if (b0 === 0x42 && b1 === 0x4d) {
    return true;
  }
  // WebP: RIFF....WEBP
  if (
    bytes.byteLength >= 12 &&
    b0 === 0x52 &&
    b1 === 0x49 &&
    b2 === 0x46 &&
    b3 === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return true;
  }
  // ISO BMFF (AVIF/HEIF): ....ftyp
  if (
    bytes.byteLength >= 8 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  ) {
    return true;
  }
  return false;
}

async function writeFileAtomic(
  targetPath: string,
  bytes: Uint8Array,
): Promise<void> {
  const tempPath = `${targetPath}.${String(process.pid)}.${crypto.randomUUID()}.tmp`;
  try {
    await fs.promises.writeFile(tempPath, bytes);
    await fs.promises.rename(tempPath, targetPath);
  } catch (err) {
    await fs.promises.unlink(tempPath).catch(() => undefined);
    throw err;
  }
}

async function copyFileAtomic(
  sourcePath: string,
  targetPath: string,
): Promise<void> {
  const tempPath = `${targetPath}.${String(process.pid)}.${crypto.randomUUID()}.tmp`;
  try {
    await fs.promises.copyFile(sourcePath, tempPath);
    await fs.promises.rename(tempPath, targetPath);
  } catch (err) {
    await fs.promises.unlink(tempPath).catch(() => undefined);
    throw err;
  }
}

export async function cacheCoverImageBytes(options: {
  imageBytes: Uint8Array;
  ext: string;
  coverCacheDir: string;
  generatedHashes?: Set<string> | undefined;
  signal?: AbortSignal | undefined;
}): Promise<string | null> {
  const { imageBytes, ext, coverCacheDir, generatedHashes, signal } = options;

  if (
    !imageBytes ||
    imageBytes.byteLength === 0 ||
    signal?.aborted ||
    !hasValidImageMagicBytes(imageBytes)
  ) {
    return null;
  }

  const hash = crypto.createHash('sha256').update(imageBytes).digest('hex');
  const originalFilename = `${hash}-orig${ext}`;

  if (generatedHashes?.has(hash)) {
    return originalFilename;
  }

  const jobKey = `${coverCacheDir}\0${hash}`;
  const existingJob = inFlightCoverJobs.get(jobKey);
  if (existingJob) {
    const result = await existingJob;
    if (result && !signal?.aborted) {
      generatedHashes?.add(hash);
    }
    return result;
  }

  const jobPromise = (async (): Promise<string | null> => {
    if (signal?.aborted) {
      return null;
    }

    await fs.promises.mkdir(coverCacheDir, { recursive: true });

    const originalPath = path.join(coverCacheDir, originalFilename);
    const thumb256Path = path.join(coverCacheDir, `${hash}-256.jpg`);
    const thumb512Path = path.join(coverCacheDir, `${hash}-512.jpg`);

    if (!(await fileExistsAsync(originalPath))) {
      await writeFileAtomic(originalPath, imageBytes);
    }

    const [has256, has512] = await Promise.all([
      fileExistsAsync(thumb256Path),
      fileExistsAsync(thumb512Path),
    ]);

    if (!has256 || !has512) {
      await coverFfmpegQueue.run(async () => {
        if (signal?.aborted) {
          return;
        }
        const [recheck256, recheck512] = await Promise.all([
          fileExistsAsync(thumb256Path),
          fileExistsAsync(thumb512Path),
        ]);
        let ok256 = recheck256;
        let ok512 = recheck512;

        if (!ok256 && !ok512) {
          const dualOk = await resizeCoverDualWithFfmpeg(
            originalPath,
            thumb256Path,
            thumb512Path,
            signal,
          );
          if (dualOk) {
            ok256 = true;
            ok512 = true;
          }
        }

        if (!ok256 && !signal?.aborted) {
          const resized256 = await resizeCoverSingleWithFfmpeg(
            originalPath,
            thumb256Path,
            256,
            signal,
          );
          if (
            !resized256 &&
            !signal?.aborted &&
            imageBytes.byteLength <= 1024 * 1024
          ) {
            await copyFileAtomic(originalPath, thumb256Path);
          }
        }

        if (!ok512 && !signal?.aborted) {
          const resized512 = await resizeCoverSingleWithFfmpeg(
            originalPath,
            thumb512Path,
            512,
            signal,
          );
          if (
            !resized512 &&
            !signal?.aborted &&
            imageBytes.byteLength <= 1024 * 1024
          ) {
            await copyFileAtomic(originalPath, thumb512Path);
          }
        }
      }, signal);
    }

    if (!signal?.aborted) {
      generatedHashes?.add(hash);
    }
    return originalFilename;
  })().finally(() => {
    inFlightCoverJobs.delete(jobKey);
  });

  inFlightCoverJobs.set(jobKey, jobPromise);
  return jobPromise;
}

interface CoverCandidate {
  name: string;
  relDir: string;
  stemRank: number;
  extRank: number;
  ext: string;
}

function collectCoverCandidatesFromIndex(
  relDir: string,
  dirIdx: number,
  folderIndex: FolderEntryIndex,
  normalizedTrackStem: string,
): CoverCandidate[] {
  const candidates: CoverCandidate[] = [];
  const folderStem = path.posix.basename(relDir).trim().toLowerCase();

  for (const actualName of folderIndex.lowerToActual.values()) {
    const rawExt = path.extname(actualName).toLowerCase();
    const extRank = COVER_EXT_RANK[rawExt];
    if (extRank === undefined) {
      continue;
    }
    const stem = path
      .basename(actualName, path.extname(actualName))
      .trim()
      .toLowerCase();
    if (!stem) {
      continue;
    }

    let stemRank = -1;
    if (
      dirIdx === 0 &&
      normalizedTrackStem.length > 0 &&
      stem === normalizedTrackStem
    ) {
      stemRank = 0;
    } else {
      const exactIdx = COVER_STEM_RANK.indexOf(stem);
      if (exactIdx !== -1) {
        stemRank = exactIdx + 1;
      } else if (folderStem.length > 0 && stem === folderStem) {
        stemRank = 20;
      } else if (
        stem.startsWith('cover') ||
        stem.startsWith('folder') ||
        stem.startsWith('front') ||
        stem.startsWith('albumart') ||
        stem.startsWith('artwork')
      ) {
        stemRank = stem.includes('small') ? 35 : 25;
      } else if (
        relDir !== '' &&
        !stem.startsWith('back') &&
        !stem.startsWith('inlay') &&
        !stem.startsWith('booklet') &&
        stem !== 'artist'
      ) {
        // Any image file inside a dedicated album subfolder (excluding artist portrait)
        stemRank = 50;
      }
    }

    if (stemRank === -1) {
      continue;
    }

    candidates.push({
      name: actualName,
      relDir,
      stemRank,
      extRank,
      ext: rawExt === '.jpeg' ? '.jpg' : rawExt,
    });
  }

  candidates.sort((a, b) => {
    if (a.stemRank !== b.stemRank) return a.stemRank - b.stemRank;
    if (a.extRank !== b.extRank) return a.extRank - b.extRank;
    return a.name.localeCompare(b.name);
  });

  return candidates;
}

async function findTrackSpecificCover(
  mediaRoot: string,
  cleanRel: string,
  trackBasename: string | undefined,
  folderEntriesCache: Map<string, FolderEntryIndex>,
): Promise<{ bytes: Uint8Array; ext: string } | null> {
  const normalizedStem = trackBasename?.trim().toLowerCase() ?? '';
  if (!normalizedStem) {
    return null;
  }

  const folderIndex = await getCachedFolderEntries(
    mediaRoot,
    cleanRel,
    folderEntriesCache,
  );
  for (const rawExt of ['.jpg', '.jpeg', '.png', '.webp']) {
    const actualName = folderIndex.lowerToActual.get(
      `${normalizedStem}${rawExt}`,
    );
    if (!actualName) continue;
    const candidateRel =
      cleanRel === '' ? actualName : path.posix.join(cleanRel, actualName);
    const bytes = await readSafeBinaryFile(mediaRoot, candidateRel);
    if (bytes) {
      return {
        bytes,
        ext: rawExt === '.jpeg' ? '.jpg' : rawExt,
      };
    }
  }
  return null;
}

async function resolveFolderCoverCached(options: {
  mediaRoot: string;
  cleanRel: string;
  trackBasename?: string | undefined;
  coverCacheDir: string;
  folderCoverCache?: Map<string, string | null> | undefined;
  folderEntriesCache: Map<string, FolderEntryIndex>;
  generatedHashes?: Set<string> | undefined;
  signal?: AbortSignal | undefined;
}): Promise<string | null> {
  const {
    mediaRoot,
    cleanRel,
    trackBasename,
    coverCacheDir,
    folderCoverCache,
    folderEntriesCache,
    generatedHashes,
    signal,
  } = options;

  // Check per-track image file in O(1) via cached folder entry map
  if (trackBasename) {
    const trackCover = await findTrackSpecificCover(
      mediaRoot,
      cleanRel,
      trackBasename,
      folderEntriesCache,
    );
    if (trackCover) {
      return cacheCoverImageBytes({
        imageBytes: trackCover.bytes,
        ext: trackCover.ext,
        coverCacheDir,
        generatedHashes,
        signal,
      });
    }
  }

  // Check cached folder-level cover discovery (including negative null hits)
  if (folderCoverCache?.has(cleanRel)) {
    return folderCoverCache.get(cleanRel) ?? null;
  }

  const primaryDirs: string[] = [cleanRel];
  if (cleanRel !== '') {
    const parent = path.posix.dirname(cleanRel);
    primaryDirs.push(parent === '.' ? '' : parent);
  }

  const tryCandidatesInDir = async (
    relDir: string,
    dirIdx: number,
    folderIndex: FolderEntryIndex,
  ): Promise<string | null> => {
    const candidates = collectCoverCandidatesFromIndex(
      relDir,
      dirIdx,
      folderIndex,
      '',
    );
    for (const candidate of candidates) {
      const candidateRel =
        relDir === ''
          ? candidate.name
          : path.posix.join(relDir, candidate.name);
      const bytes = await readSafeBinaryFile(mediaRoot, candidateRel);
      if (bytes) {
        const cached = await cacheCoverImageBytes({
          imageBytes: bytes,
          ext: candidate.ext,
          coverCacheDir,
          generatedHashes,
          signal,
        });
        if (cached) {
          return cached;
        }
      }
    }
    return null;
  };

  let resolvedCover: string | null = null;
  const loadedDirIndexes: Array<{
    relDir: string;
    folderIndex: FolderEntryIndex;
  }> = [];

  for (let dirIdx = 0; dirIdx < primaryDirs.length; dirIdx += 1) {
    const relDir = primaryDirs[dirIdx] ?? '';
    const folderIndex = await getCachedFolderEntries(
      mediaRoot,
      relDir,
      folderEntriesCache,
    );
    if (
      folderIndex.lowerSet.size === 0 &&
      folderIndex.dirLowerToActual.size === 0
    ) {
      continue;
    }
    loadedDirIndexes.push({ relDir, folderIndex });

    if (folderIndex.lowerSet.size > 0) {
      resolvedCover = await tryCandidatesInDir(relDir, dirIdx, folderIndex);
      if (resolvedCover) {
        break;
      }
    }
  }

  if (!resolvedCover) {
    for (const { relDir, folderIndex } of loadedDirIndexes) {
      for (const subCandidate of COVER_SUBFOLDER_CANDIDATES) {
        const actualSub = folderIndex.dirLowerToActual.get(subCandidate);
        if (!actualSub) {
          continue;
        }
        const subRel =
          relDir === '' ? actualSub : path.posix.join(relDir, actualSub);
        const subIndex = await getCachedFolderEntries(
          mediaRoot,
          subRel,
          folderEntriesCache,
        );
        if (subIndex.lowerSet.size === 0) {
          continue;
        }
        resolvedCover = await tryCandidatesInDir(subRel, 1, subIndex);
        if (resolvedCover) {
          break;
        }
      }
      if (resolvedCover) {
        break;
      }
    }
  }

  folderCoverCache?.set(cleanRel, resolvedCover);
  return resolvedCover;
}

async function cacheBestEmbeddedCover(options: {
  embeddedPictures: IPicture[] | undefined;
  coverCacheDir: string;
  generatedHashes?: Set<string> | undefined;
  signal?: AbortSignal | undefined;
}): Promise<string | null> {
  const candidates = (options.embeddedPictures ?? [])
    .filter((pic) => pic.data.byteLength > 0)
    .sort((a, b) => {
      const aFront = (a.type ?? '').toLowerCase().includes('front') ? 0 : 1;
      const bFront = (b.type ?? '').toLowerCase().includes('front') ? 0 : 1;
      return aFront - bFront;
    });

  for (const pic of candidates) {
    const cached = await cacheCoverImageBytes({
      imageBytes: pic.data,
      ext: extensionForMime(pic.format),
      coverCacheDir: options.coverCacheDir,
      generatedHashes: options.generatedHashes,
      signal: options.signal,
    });
    if (cached) {
      return cached;
    }
  }

  return null;
}

export async function extractAndCacheCoverArt(options: {
  mediaRoot: string;
  trackRelativeDir: string;
  trackBasename?: string | undefined;
  embeddedPictures: IPicture[] | undefined;
  coverCacheDir: string;
  preferEmbeddedArt?: boolean | undefined;
  folderCoverCache?: Map<string, string | null> | undefined;
  folderEntriesCache?: Map<string, FolderEntryIndex> | undefined;
  generatedHashes?: Set<string> | undefined;
  signal?: AbortSignal | undefined;
}): Promise<string | null> {
  const {
    mediaRoot,
    trackRelativeDir,
    trackBasename,
    embeddedPictures,
    coverCacheDir,
    preferEmbeddedArt = true,
    folderCoverCache,
    folderEntriesCache = new Map<string, FolderEntryIndex>(),
    generatedHashes,
    signal,
  } = options;

  const normalizedRel = trackRelativeDir
    .replace(/\\/g, '/')
    .replace(/\/+$/, '');
  const cleanRel = normalizedRel === '.' ? '' : normalizedRel;

  if (preferEmbeddedArt) {
    const embeddedCover = await cacheBestEmbeddedCover({
      embeddedPictures,
      coverCacheDir,
      generatedHashes,
      signal,
    });
    if (embeddedCover) {
      return embeddedCover;
    }
    return resolveFolderCoverCached({
      mediaRoot,
      cleanRel,
      trackBasename,
      coverCacheDir,
      folderCoverCache,
      folderEntriesCache,
      generatedHashes,
      signal,
    });
  }

  const folderCover = await resolveFolderCoverCached({
    mediaRoot,
    cleanRel,
    trackBasename,
    coverCacheDir,
    folderCoverCache,
    folderEntriesCache,
    generatedHashes,
    signal,
  });
  if (folderCover) {
    return folderCover;
  }

  return cacheBestEmbeddedCover({
    embeddedPictures,
    coverCacheDir,
    generatedHashes,
    signal,
  });
}
