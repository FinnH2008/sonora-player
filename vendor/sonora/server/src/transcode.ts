import { type ChildProcess, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { PassThrough, type Readable } from 'node:stream';
import { z } from 'zod';
import { RateLimitError, SonoraError, ValidationError } from '@sonora/core';
import { sha256Hex } from './crypto.js';
import { GrowingFileReader } from './growing-file.js';

export const TranscodeFormatSchema = z.enum(['opus', 'mp3', 'aac']);
export type TranscodeFormat = z.infer<typeof TranscodeFormatSchema>;

export const ALLOWED_TRANSCODE_BITRATES = [
  32, 48, 64, 96, 128, 160, 192, 256, 320, 512,
] as const;

export interface TranscodeProfile {
  format: TranscodeFormat;
  contentType: string;
  extension: string;
  defaultBitrateKbps: number;
  maxBitrateKbps: number;
}

export const TRANSCODE_PROFILES: Record<TranscodeFormat, TranscodeProfile> = {
  opus: {
    format: 'opus',
    contentType: 'audio/ogg; codecs=opus',
    extension: 'ogg',
    defaultBitrateKbps: 256,
    maxBitrateKbps: 512,
  },
  mp3: {
    format: 'mp3',
    contentType: 'audio/mpeg',
    extension: 'mp3',
    defaultBitrateKbps: 320,
    maxBitrateKbps: 320,
  },
  aac: {
    format: 'aac',
    contentType: 'audio/mp4',
    extension: 'm4a',
    defaultBitrateKbps: 256,
    maxBitrateKbps: 512,
  },
};

export function normalizeTranscodeBitrate(
  format: TranscodeFormat,
  requestedKbps?: number,
): number {
  const profile = TRANSCODE_PROFILES[format];
  if (
    requestedKbps === undefined ||
    !Number.isFinite(requestedKbps) ||
    requestedKbps <= 0
  ) {
    return profile.defaultBitrateKbps;
  }
  const clamped = Math.max(
    32,
    Math.min(profile.maxBitrateKbps, Math.round(requestedKbps)),
  );
  // Snap to nearest allowed bitrate not exceeding the codec's maxBitrateKbps
  let best: number = ALLOWED_TRANSCODE_BITRATES[0];
  let bestDiff = Math.abs(clamped - best);
  for (const candidate of ALLOWED_TRANSCODE_BITRATES) {
    if (candidate > profile.maxBitrateKbps) continue;
    const diff = Math.abs(clamped - candidate);
    if (diff < bestDiff) {
      best = candidate;
      bestDiff = diff;
    }
  }
  return best;
}

/**
 * Builds an explicit argument array for `ffmpeg` (`shell: false`).
 * Never interpolates user input into a shell command string.
 */
export function buildFfmpegArgs(
  inputPath: string,
  format: TranscodeFormat,
  bitrateKbps: number,
): string[] {
  // libopus caps stereo bitrate at 510k in ffmpeg
  const effectiveKbps =
    format === 'opus'
      ? Math.min(510, bitrateKbps)
      : format === 'mp3'
        ? Math.min(320, bitrateKbps)
        : Math.min(512, bitrateKbps);
  const rateArg = `${String(effectiveKbps)}k`;
  const baseArgs = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-nostdin',
    '-i',
    inputPath,
    '-vn',
    '-map_metadata',
    '-1',
  ];

  switch (format) {
    case 'opus':
      return [
        ...baseArgs,
        '-c:a',
        'libopus',
        '-b:a',
        rateArg,
        '-vbr',
        'on',
        '-f',
        'ogg',
        'pipe:1',
      ];
    case 'mp3':
      return [
        ...baseArgs,
        '-c:a',
        'libmp3lame',
        '-b:a',
        rateArg,
        '-f',
        'mp3',
        'pipe:1',
      ];
    case 'aac':
      return [
        ...baseArgs,
        '-c:a',
        'aac',
        '-b:a',
        rateArg,
        '-movflags',
        'frag_keyframe+empty_moov+default_base_moof',
        // Sonst kommt der erste Ton erst, wenn das ganze Lied fertig ist.
        '-frag_duration',
        '1000000',
        '-f',
        'mp4',
        'pipe:1',
      ];
  }
}

export class AsyncSemaphore {
  private readonly maxConcurrency: number;
  private readonly maxQueueSize: number;
  private active = 0;
  private readonly queue: Array<{
    grant: () => void;
    cancel: () => void;
  }> = [];

  constructor(maxConcurrency: number, maxQueueSize = 64) {
    this.maxConcurrency = Math.max(1, maxConcurrency);
    this.maxQueueSize = Math.max(0, maxQueueSize);
  }

  public activeCount(): number {
    return this.active;
  }

  public waitingCount(): number {
    return this.queue.length;
  }

  public acquire(signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) {
      return Promise.reject(
        new ValidationError('Transcode request aborted while queued'),
      );
    }

    if (
      this.active >= this.maxConcurrency &&
      this.queue.length >= this.maxQueueSize
    ) {
      return Promise.reject(
        new RateLimitError(
          'Der Server wandelt gerade viele Titel um. Versuch es gleich noch einmal.',
        ),
      );
    }

    return new Promise<() => void>((resolve, reject) => {
      const createRelease = (): (() => void) => {
        let released = false;
        return () => {
          if (released) return;
          released = true;
          this.active--;
          const next = this.queue.shift();
          if (next) {
            this.active++;
            next.grant();
          }
        };
      };

      if (this.active < this.maxConcurrency) {
        this.active++;
        resolve(createRelease());
        return;
      }

      const waiter: { grant: () => void; cancel: () => void } = {
        grant: () => {
          signal?.removeEventListener('abort', onAbort);
          resolve(createRelease());
        },
        cancel: () => {
          const idx = this.queue.indexOf(waiter);
          if (idx !== -1) {
            this.queue.splice(idx, 1);
          }
          reject(new ValidationError('Transcode request aborted while queued'));
        },
      };

      const onAbort = (): void => {
        waiter.cancel();
      };

      signal?.addEventListener('abort', onAbort, { once: true });
      this.queue.push(waiter);
    });
  }
}

/** So lange wird nach einem Schreibfehler ohne Datei umgewandelt. */
const WRITE_FAILURE_PAUSE_MS = 10 * 60_000;

interface CacheEntry {
  key: string;
  format: TranscodeFormat;
  filePath: string;
  sizeBytes: number;
  mtimeMs: number;
  lastAccessedMs: number;
}

export interface TranscodeCacheHit {
  key: string;
  filePath: string;
  sizeBytes: number;
  mtimeMs: number;
}

export class TranscodeCache {
  private readonly cacheDir: string;
  private readonly maxBytes: number;
  private readonly entries = new Map<string, CacheEntry>();
  private totalSizeBytes = 0;
  private unwritableUntilMs = 0;

  constructor(cacheDir: string, maxBytes: number) {
    this.cacheDir = path.resolve(cacheDir);
    this.maxBytes = Math.max(0, maxBytes);
    if (this.maxBytes > 0) {
      fs.mkdirSync(this.cacheDir, { recursive: true });
      this.hydrateExistingFiles();
    }
  }

  private hydrateExistingFiles(): void {
    let dirEntries: fs.Dirent[];
    try {
      dirEntries = fs.readdirSync(this.cacheDir, { withFileTypes: true });
    } catch {
      return;
    }

    const discovered: CacheEntry[] = [];
    for (const dirent of dirEntries) {
      if (!dirent.isFile()) continue;
      const fullPath = path.join(this.cacheDir, dirent.name);
      if (dirent.name.endsWith('.tmp')) {
        try {
          fs.unlinkSync(fullPath);
        } catch {
          // Ignore stale temp cleanup errors
        }
        continue;
      }

      const match = /^([0-9a-f]{64})\.(ogg|mp3|m4a)$/.exec(dirent.name);
      if (!match) continue;
      const key = match[1];
      const ext = match[2];
      if (!key || !ext) continue;

      const format: TranscodeFormat =
        ext === 'ogg' ? 'opus' : ext === 'mp3' ? 'mp3' : 'aac';

      try {
        const stat = fs.statSync(fullPath);
        if (stat.size > 0) {
          discovered.push({
            key,
            format,
            filePath: fullPath,
            sizeBytes: stat.size,
            mtimeMs: stat.mtimeMs,
            lastAccessedMs: stat.atimeMs || stat.mtimeMs,
          });
        }
      } catch {
        // Ignore unreadable file
      }
    }

    // Sort oldest access first so Map iteration order reflects LRU -> MRU
    discovered.sort((a, b) => a.lastAccessedMs - b.lastAccessedMs);
    for (const entry of discovered) {
      this.entries.set(entry.key, entry);
      this.totalSizeBytes += entry.sizeBytes;
    }
    this.evictIfNeeded();
  }

  public computeKey(
    fileSha256: string,
    format: TranscodeFormat,
    bitrateKbps: number,
  ): string {
    return sha256Hex(`${fileSha256}:${format}:${String(bitrateKbps)}`);
  }

  public get(key: string): TranscodeCacheHit | null {
    if (this.maxBytes <= 0) return null;
    const existing = this.entries.get(key);
    if (!existing) return null;

    try {
      const stat = fs.statSync(existing.filePath);
      if (!stat.isFile() || stat.size <= 0) {
        this.removeEntry(key);
        return null;
      }
      // Move to MRU tail of Map and keep totalSizeBytes accurate
      this.totalSizeBytes = Math.max(
        0,
        this.totalSizeBytes + (stat.size - existing.sizeBytes),
      );
      this.entries.delete(key);
      existing.lastAccessedMs = Date.now();
      existing.sizeBytes = stat.size;
      existing.mtimeMs = stat.mtimeMs;
      this.entries.set(key, existing);

      return {
        key: existing.key,
        filePath: existing.filePath,
        sizeBytes: existing.sizeBytes,
        mtimeMs: existing.mtimeMs,
      };
    } catch {
      this.removeEntry(key);
      return null;
    }
  }

  /** Volle oder schreibgeschützte Platte: eine Weile ohne Datei auskommen. */
  public noteWriteFailure(): void {
    this.unwritableUntilMs = Date.now() + WRITE_FAILURE_PAUSE_MS;
  }

  public canWrite(): boolean {
    return this.maxBytes > 0 && Date.now() >= this.unwritableUntilMs;
  }

  public createTempFilePath(key: string, format: TranscodeFormat): string {
    fs.mkdirSync(this.cacheDir, { recursive: true });
    const ext = TRANSCODE_PROFILES[format].extension;
    const rand = crypto.randomBytes(6).toString('hex');
    return path.join(this.cacheDir, `${key}.${ext}.${rand}.tmp`);
  }

  public commitTempFile(
    key: string,
    format: TranscodeFormat,
    tempFilePath: string,
  ): TranscodeCacheHit | null {
    if (this.maxBytes <= 0) {
      this.safeUnlink(tempFilePath);
      return null;
    }

    let stat: fs.Stats;
    try {
      stat = fs.statSync(tempFilePath);
    } catch {
      return null;
    }

    if (stat.size <= 0 || stat.size > this.maxBytes) {
      this.safeUnlink(tempFilePath);
      return null;
    }

    const ext = TRANSCODE_PROFILES[format].extension;
    const targetPath = path.join(this.cacheDir, `${key}.${ext}`);

    try {
      fs.renameSync(tempFilePath, targetPath);
    } catch {
      this.safeUnlink(tempFilePath);
      return null;
    }

    const prev = this.entries.get(key);
    if (prev) {
      this.totalSizeBytes -= prev.sizeBytes;
      this.entries.delete(key);
    }

    const finalStat = fs.statSync(targetPath);
    const entry: CacheEntry = {
      key,
      format,
      filePath: targetPath,
      sizeBytes: finalStat.size,
      mtimeMs: finalStat.mtimeMs,
      lastAccessedMs: Date.now(),
    };
    this.entries.set(key, entry);
    this.totalSizeBytes += entry.sizeBytes;

    this.evictIfNeeded();

    return {
      key: entry.key,
      filePath: entry.filePath,
      sizeBytes: entry.sizeBytes,
      mtimeMs: entry.mtimeMs,
    };
  }

  private evictIfNeeded(): void {
    for (const [oldestKey] of this.entries) {
      if (this.totalSizeBytes <= this.maxBytes) {
        break;
      }
      this.removeEntry(oldestKey);
    }
  }

  private removeEntry(key: string): void {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.entries.delete(key);
    this.totalSizeBytes = Math.max(0, this.totalSizeBytes - entry.sizeBytes);
    this.safeUnlink(entry.filePath);
  }

  private safeUnlink(targetPath: string): void {
    try {
      if (fs.existsSync(targetPath)) {
        fs.unlinkSync(targetPath);
      }
    } catch {
      // Ignore cleanup errors
    }
  }

  public getStats(): {
    entryCount: number;
    totalSizeBytes: number;
    maxBytes: number;
  } {
    return {
      entryCount: this.entries.size,
      totalSizeBytes: this.totalSizeBytes,
      maxBytes: this.maxBytes,
    };
  }
}

export interface LiveTranscodeHandle {
  stream: Readable;
  childProcess: ChildProcess;
  abort: () => void;
}

export interface StartLiveTranscodeOptions {
  inputPath: string;
  fileSha256: string;
  format: TranscodeFormat;
  bitrateKbps: number;
  semaphore: AsyncSemaphore;
  cache: TranscodeCache;
  ffmpegBinary?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
}

const DEFAULT_LIVE_TRANSCODE_TIMEOUT_MS = 300_000;

export async function startLiveTranscode(
  options: StartLiveTranscodeOptions,
): Promise<LiveTranscodeHandle> {
  const {
    inputPath,
    fileSha256,
    format,
    bitrateKbps,
    semaphore,
    cache,
    ffmpegBinary = 'ffmpeg',
    signal,
    timeoutMs = DEFAULT_LIVE_TRANSCODE_TIMEOUT_MS,
  } = options;

  const releaseSlot = await semaphore.acquire(signal);
  if (signal?.aborted) {
    releaseSlot();
    throw new ValidationError('Transcode request aborted before start');
  }

  const cacheKey = cache.computeKey(fileSha256, format, bitrateKbps);
  const temp = await openTempFile(cache, cacheKey, format);
  if (signal?.aborted) {
    temp?.stream.destroy();
    if (temp) removeQuietly(temp.path);
    releaseSlot();
    throw new ValidationError('Transcode request aborted before start');
  }

  const child = spawn(
    ffmpegBinary,
    buildFfmpegArgs(inputPath, format, bitrateKbps),
    {
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
      windowsHide: true,
    },
  );

  // Mit Datei hängt ffmpeg nie am Hörer: Wer langsam abholt oder pausiert,
  // belegt so keinen der wenigen Plätze zum Umwandeln.
  const follower = temp ? new GrowingFileReader(temp.path) : null;
  const direct = new PassThrough();
  const outputStream: Readable = follower ?? direct;
  let aborted = false;
  let cleanedUp = false;
  let waitsForListener = false;
  let timeoutTimer: NodeJS.Timeout | null = null;

  const discardTemp = (): void => {
    if (!temp) return;
    temp.stream.destroy();
    removeQuietly(temp.path);
  };

  const finalizeOnce = (): void => {
    if (cleanedUp) return;
    cleanedUp = true;
    if (timeoutTimer) {
      clearTimeout(timeoutTimer);
      timeoutTimer = null;
    }
    signal?.removeEventListener('abort', abort);
    releaseSlot();
  };

  const abort = (): void => {
    if (aborted) return;
    aborted = true;
    if (!cleanedUp) discardTemp();
    if (child.exitCode === null && !child.killed) {
      child.kill('SIGTERM');
      const killTimer = setTimeout(() => {
        if (child.exitCode === null) {
          child.kill('SIGKILL');
        }
      }, 500);
      killTimer.unref();
    }
    outputStream.destroy();
    finalizeOnce();
  };

  const armTimeout = (): void => {
    if (timeoutMs <= 0) return;
    timeoutTimer = setTimeout(() => {
      // Nur ein festsitzendes ffmpeg abbrechen, nicht einen langsamen Hörer.
      if (waitsForListener) armTimeout();
      else abort();
    }, timeoutMs);
    timeoutTimer.unref();
  };
  armTimeout();
  signal?.addEventListener('abort', abort, { once: true });

  temp?.stream.on('error', () => {
    if (aborted || cleanedUp) return;
    cache.noteWriteFailure();
    abort();
  });

  child.stdout.on('data', (chunk: Buffer) => {
    if (aborted) return;
    if (temp && follower) {
      const hasRoom = temp.stream.write(chunk, (error) => {
        if (!error) follower.grow(chunk.length);
      });
      if (!hasRoom) {
        child.stdout.pause();
        temp.stream.once('drain', () => {
          child.stdout.resume();
        });
      }
      return;
    }
    if (!direct.write(chunk)) {
      waitsForListener = true;
      child.stdout.pause();
      direct.once('drain', () => {
        waitsForListener = false;
        child.stdout.resume();
      });
    }
  });

  let stderrBuf = '';
  child.stderr.on('data', (chunk: Buffer) => {
    if (stderrBuf.length < 2048) {
      stderrBuf += chunk.toString('utf8');
    }
  });

  child.on('error', (err) => {
    discardTemp();
    outputStream.destroy(err);
    finalizeOnce();
  });

  child.on('close', (code) => {
    if (aborted || cleanedUp) return;
    if (code !== 0) {
      discardTemp();
      outputStream.destroy(
        new SonoraError(
          `ffmpeg transcode exited with code ${String(code)}: ${stderrBuf.trim()}`,
          'INTERNAL_ERROR',
          500,
        ),
      );
      finalizeOnce();
      return;
    }
    if (!temp || !follower) {
      direct.end();
      finalizeOnce();
      return;
    }
    temp.stream.end(() => {
      if (aborted) return;
      cache.commitTempFile(cacheKey, format, temp.path);
      finalizeOnce();
      follower.finish();
    });
  });

  outputStream.on('close', () => {
    if (!cleanedUp) abort();
  });

  return {
    stream: outputStream,
    childProcess: child,
    abort,
  };
}

function removeQuietly(filePath: string): void {
  fs.rm(filePath, { force: true }, () => {
    // Eine übrig gebliebene Zwischendatei räumt der Cache beim Start weg.
  });
}

/** Zwischendatei für das Ergebnis, oder `null`, wenn sie nicht möglich ist. */
async function openTempFile(
  cache: TranscodeCache,
  cacheKey: string,
  format: TranscodeFormat,
): Promise<{ path: string; stream: fs.WriteStream } | null> {
  if (!cache.canWrite()) return null;
  try {
    const tempPath = cache.createTempFilePath(cacheKey, format);
    const stream = fs.createWriteStream(tempPath);
    await once(stream, 'open');
    return { path: tempPath, stream };
  } catch {
    cache.noteWriteFailure();
    return null;
  }
}
