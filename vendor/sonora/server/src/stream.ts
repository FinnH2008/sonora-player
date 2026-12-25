import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  type AudioCodec,
  type EnvConfig,
  ForbiddenError,
  NotFoundError,
  RangeNotSatisfiableError,
  RenderTrackQuerySchema,
  type Track,
  ValidationError,
} from '@sonora/core';
import type { SonoraRepositories } from '@sonora/db';
import type { BackgroundEnrichmentManager } from '@sonora/scanner';
import type { AuthContext } from './auth.js';
import {
  BoundedRenderQueue,
  EffectRenderCache,
  EffectRenderManager,
  type RenderTrackFormat,
} from './effect-render.js';
import {
  AsyncSemaphore,
  type LiveTranscodeHandle,
  normalizeTranscodeBitrate,
  startLiveTranscode,
  TRANSCODE_PROFILES,
  TranscodeCache,
  type TranscodeFormat,
} from './transcode.js';

export function buildAttachmentContentDisposition(rawFilename: string): string {
  const cleaned = Array.from(rawFilename, (ch) => {
    const code = ch.charCodeAt(0);
    return code < 32 || code === 127 ? ' ' : ch;
  })
    .join('')
    .trim();
  const safeName = cleaned.length > 0 ? cleaned : 'download';
  const asciiFallback = safeName
    .replace(/["\\]/g, '_')
    .replace(/[^\x20-\x7e]/g, '_');
  const encoded = encodeURIComponent(safeName).replace(
    /['()*!]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

export interface ByteRange {
  start: number;
  end: number;
}

/**
 * Parses a single-part HTTP `Range: bytes=...` header per RFC 9110 Section 14.1.2.
 * Throws `RangeNotSatisfiableError` (HTTP 416) if the range is invalid or out of bounds.
 */
export function parseHttpByteRange(
  rangeHeader: string,
  totalSizeBytes: number,
): ByteRange {
  if (totalSizeBytes <= 0 || !rangeHeader.startsWith('bytes=')) {
    throw new RangeNotSatisfiableError(totalSizeBytes);
  }

  const spec = rangeHeader.slice('bytes='.length).trim();
  // Reject multi-range specifications
  if (spec.includes(',') || spec.length === 0) {
    throw new RangeNotSatisfiableError(totalSizeBytes);
  }

  const dashIdx = spec.indexOf('-');
  if (dashIdx === -1) {
    throw new RangeNotSatisfiableError(totalSizeBytes);
  }

  const startPart = spec.slice(0, dashIdx).trim();
  const endPart = spec.slice(dashIdx + 1).trim();

  // Suffix byte-range-spec: "bytes=-500"
  if (startPart === '') {
    if (!/^\d+$/.test(endPart)) {
      throw new RangeNotSatisfiableError(totalSizeBytes);
    }
    const suffixLength = Number(endPart);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) {
      throw new RangeNotSatisfiableError(totalSizeBytes);
    }
    const start = Math.max(0, totalSizeBytes - suffixLength);
    return {
      start,
      end: totalSizeBytes - 1,
    };
  }

  if (!/^\d+$/.test(startPart)) {
    throw new RangeNotSatisfiableError(totalSizeBytes);
  }
  const start = Number(startPart);
  if (!Number.isSafeInteger(start) || start < 0 || start >= totalSizeBytes) {
    throw new RangeNotSatisfiableError(totalSizeBytes);
  }

  if (endPart === '') {
    return {
      start,
      end: totalSizeBytes - 1,
    };
  }

  if (!/^\d+$/.test(endPart)) {
    throw new RangeNotSatisfiableError(totalSizeBytes);
  }
  const parsedEnd = Number(endPart);
  if (!Number.isSafeInteger(parsedEnd) || parsedEnd < start) {
    throw new RangeNotSatisfiableError(totalSizeBytes);
  }

  return {
    start,
    end: Math.min(parsedEnd, totalSizeBytes - 1),
  };
}

export function resolveAudioContentType(
  codec: AudioCodec,
  filePath: string,
): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.dsf') return 'audio/dsf';
  if (ext === '.dff') return 'audio/dff';
  if (ext === '.aiff' || ext === '.aif') return 'audio/aiff';
  if (ext === '.wv') return 'audio/wavpack';
  if (ext === '.alac') return 'audio/mp4';

  switch (codec) {
    case 'flac':
      return 'audio/flac';
    case 'mp3':
      return 'audio/mpeg';
    case 'aac':
      return 'audio/mp4';
    case 'vorbis':
      return 'audio/ogg';
    case 'opus':
      return 'audio/opus';
    case 'wav':
      return 'audio/wav';
    default: {
      if (ext === '.flac') return 'audio/flac';
      if (ext === '.mp3') return 'audio/mpeg';
      if (ext === '.m4a' || ext === '.aac') return 'audio/mp4';
      if (ext === '.ogg') return 'audio/ogg';
      if (ext === '.opus') return 'audio/opus';
      return 'audio/wav';
    }
  }
}

function sendSeekableFileWithStat(
  request: FastifyRequest,
  reply: FastifyReply,
  filePath: string,
  stat: fs.Stats,
  contentType: string,
  etagValue: string,
  mtimeMs: number,
): FastifyReply {
  const totalSize = stat.size;
  const lastModifiedDate = new Date(Math.floor(mtimeMs));
  const lastModifiedHttp = lastModifiedDate.toUTCString();

  if (typeof request.raw.socket?.setTimeout === 'function') {
    request.raw.socket.setTimeout(0);
  }
  if (typeof request.raw.socket?.setNoDelay === 'function') {
    request.raw.socket.setNoDelay(true);
  }

  reply.header('Accept-Ranges', 'bytes');
  reply.header('ETag', etagValue);
  reply.header('Last-Modified', lastModifiedHttp);
  reply.header('Cache-Control', 'private, max-age=3600');

  const rangeHeader = request.headers.range;

  // Handle conditional requests when no Range header is sent
  if (!rangeHeader) {
    const ifNoneMatch = request.headers['if-none-match'];
    if (typeof ifNoneMatch === 'string') {
      const candidates = ifNoneMatch.split(',').map((s) => s.trim());
      if (candidates.includes(etagValue) || candidates.includes('*')) {
        return reply.status(304).send();
      }
    } else {
      const ifModifiedSince = request.headers['if-modified-since'];
      if (typeof ifModifiedSince === 'string') {
        const sinceMs = Date.parse(ifModifiedSince);
        if (
          Number.isFinite(sinceMs) &&
          Math.floor(mtimeMs / 1000) * 1000 <= sinceMs
        ) {
          return reply.status(304).send();
        }
      }
    }

    reply.header('Content-Type', contentType);
    reply.header('Content-Length', String(totalSize));

    if (request.method === 'HEAD') {
      return reply.status(200).send();
    }

    const fileStream = fs.createReadStream(filePath);
    return reply.status(200).send(fileStream);
  }

  // Parse single-part HTTP Range header
  const { start, end } = parseHttpByteRange(rangeHeader, totalSize);
  const chunkLength = end - start + 1;

  reply.header('Content-Type', contentType);
  reply.header(
    'Content-Range',
    `bytes ${String(start)}-${String(end)}/${String(totalSize)}`,
  );
  reply.header('Content-Length', String(chunkLength));

  if (request.method === 'HEAD') {
    return reply.status(206).send();
  }

  const sliceStream = fs.createReadStream(filePath, { start, end });
  return reply.status(206).send(sliceStream);
}

/**
 * Serves an audio file asynchronously with HTTP Range (206), conditional caching (304),
 * and HEAD support.
 */
export async function serveSeekableAudioFileAsync(
  request: FastifyRequest,
  reply: FastifyReply,
  filePath: string,
  contentType: string,
  etagValue: string,
  mtimeMs: number,
  onMissing?: () => never,
): Promise<FastifyReply> {
  let stat: fs.Stats;
  try {
    stat = await fs.promises.stat(filePath);
  } catch {
    if (onMissing) {
      onMissing();
    }
    throw new NotFoundError('Die Musikdatei ist nicht mehr da.');
  }

  return sendSeekableFileWithStat(
    request,
    reply,
    filePath,
    stat,
    contentType,
    etagValue,
    mtimeMs,
  );
}

export function verifySafeLibraryFilePath(
  filePath: string,
  libraryRootPath: string,
): string {
  const candidatePath = path.isAbsolute(filePath)
    ? filePath
    : path.resolve(libraryRootPath, filePath);

  let realFile: string;
  let realRoot: string;
  try {
    realFile = fs.realpathSync(candidatePath);
    realRoot = fs.realpathSync(libraryRootPath);
  } catch {
    throw new NotFoundError('Die Musikdatei ist nicht mehr da.');
  }

  const relative = path.relative(realRoot, realFile);
  if (
    relative === '' ||
    relative === '..' ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  ) {
    throw new ForbiddenError(
      'Die Musikdatei liegt außerhalb ihrer Bibliothek.',
    );
  }

  return realFile;
}

export function applyReplayGainHeaders(
  reply: FastifyReply,
  track: Track,
): void {
  reply.header(
    'X-Sonora-Duration-Seconds',
    (track.durationMs / 1000).toFixed(3),
  );
  if (track.replaygainTrackGain !== null) {
    reply.header(
      'X-ReplayGain-Track-Gain',
      `${track.replaygainTrackGain.toFixed(2)} dB`,
    );
  }
  if (track.replaygainTrackPeak !== null) {
    reply.header(
      'X-ReplayGain-Track-Peak',
      track.replaygainTrackPeak.toFixed(6),
    );
  }
  if (track.replaygainAlbumGain !== null) {
    reply.header(
      'X-ReplayGain-Album-Gain',
      `${track.replaygainAlbumGain.toFixed(2)} dB`,
    );
  }
  if (track.replaygainAlbumPeak !== null) {
    reply.header(
      'X-ReplayGain-Album-Peak',
      track.replaygainAlbumPeak.toFixed(6),
    );
  }
}

const StreamQuerySchema = z.object({
  format: z
    .enum(['raw', 'flac', 'hires', 'opus', 'mp3', 'aac'])
    .optional()
    .default('raw'),
  maxBitrate: z.coerce.number().int().min(32).max(9216).optional(),
  download: z
    .enum(['true', 'false', '1', '0', ''])
    .optional()
    .transform((val) => val === 'true' || val === '1'),
  apiKey: z.string().optional(),
});

function triggerPriorityEnrichment(
  enrichmentManager: BackgroundEnrichmentManager | undefined,
  track: Track,
): void {
  if (!enrichmentManager || track.metadataStatus !== 'discovered') {
    return;
  }
  try {
    void Promise.resolve(enrichmentManager.prioritizeTrack(track.id)).catch(
      () => {
        // Best-effort priority metadata enrichment
      },
    );
  } catch {
    // Best-effort priority metadata enrichment
  }
}

export interface ServeTrackStreamParams {
  request: FastifyRequest;
  reply: FastifyReply;
  track: Track;
  safeFilePath: string;
  requestedFormat: string;
  maxBitrate?: number | undefined;
  download?: boolean | undefined;
  transcodeCache: TranscodeCache;
  transcodeSemaphore: AsyncSemaphore;
  ffmpegBinary?: string | undefined;
  activeLiveTranscodes: Set<LiveTranscodeHandle>;
  enrichmentManager?: BackgroundEnrichmentManager | undefined;
  onFileMissing?: (() => never) | undefined;
}

export async function serveTrackStream(
  params: ServeTrackStreamParams,
): Promise<FastifyReply> {
  const {
    request,
    reply,
    track,
    safeFilePath,
    requestedFormat,
    maxBitrate,
    download = false,
    transcodeCache,
    transcodeSemaphore,
    ffmpegBinary = 'ffmpeg',
    activeLiveTranscodes,
    enrichmentManager,
    onFileMissing,
  } = params;

  if (request.method !== 'HEAD') {
    triggerPriorityEnrichment(enrichmentManager, track);
  }

  applyReplayGainHeaders(reply, track);

  const normalizedBitrate =
    maxBitrate !== undefined && maxBitrate > 0 ? maxBitrate : undefined;
  const hasLossyBitrateCap =
    normalizedBitrate !== undefined && normalizedBitrate < 1411;
  const upperContainer = (track.container ?? '').toUpperCase();
  const isSourceLossless =
    track.codec === 'flac' ||
    track.codec === 'wav' ||
    upperContainer === 'ALAC' ||
    upperContainer === 'DSF' ||
    upperContainer === 'DFF' ||
    upperContainer === 'DSD' ||
    upperContainer === 'APE' ||
    upperContainer === 'AIFF' ||
    upperContainer === 'WAVPACK';
  const isExplicitLossyFormat =
    requestedFormat === 'opus' ||
    requestedFormat === 'aac' ||
    requestedFormat === 'mp3';
  const isLossyWithinCap =
    !isSourceLossless &&
    hasLossyBitrateCap &&
    track.bitrateKbps !== null &&
    track.bitrateKbps > 0 &&
    track.bitrateKbps <= normalizedBitrate;
  const isDirectPassThrough =
    requestedFormat === 'flac' ||
    requestedFormat === 'hires' ||
    (requestedFormat === 'raw' && (!hasLossyBitrateCap || isLossyWithinCap)) ||
    (!isExplicitLossyFormat &&
      normalizedBitrate !== undefined &&
      normalizedBitrate >= 1411);

  if (isDirectPassThrough) {
    const contentType = resolveAudioContentType(track.codec, safeFilePath);
    const etag = `"${track.fileHashSha256}-${String(track.fileSizeBytes)}"`;
    reply.header(
      'X-Sonora-Stream-Quality',
      isSourceLossless ? 'Hi-Res-Lossless' : 'Direct-Play',
    );
    if (download) {
      reply.header(
        'Content-Disposition',
        buildAttachmentContentDisposition(path.basename(safeFilePath)),
      );
    }
    return serveSeekableAudioFileAsync(
      request,
      reply,
      safeFilePath,
      contentType,
      etag,
      track.fileMtimeMs,
      onFileMissing,
    );
  }

  const transcodeFormat: TranscodeFormat =
    requestedFormat === 'opus' ||
    requestedFormat === 'aac' ||
    requestedFormat === 'mp3'
      ? requestedFormat
      : 'mp3';
  const bitrateKbps = normalizeTranscodeBitrate(
    transcodeFormat,
    normalizedBitrate,
  );
  const profile = TRANSCODE_PROFILES[transcodeFormat];
  const cacheKey = transcodeCache.computeKey(
    track.fileHashSha256,
    transcodeFormat,
    bitrateKbps,
  );

  if (download) {
    const baseName =
      path.basename(safeFilePath, path.extname(safeFilePath)) || 'track';
    reply.header(
      'Content-Disposition',
      buildAttachmentContentDisposition(`${baseName}.${profile.extension}`),
    );
  }

  const cachedHit = transcodeCache.get(cacheKey);
  if (cachedHit) {
    reply.header('X-Sonora-Transcode-Cache', 'HIT');
    reply.header('X-Sonora-Transcode-Bitrate', String(bitrateKbps));
    const etag = `"tc-${cacheKey}-${String(cachedHit.sizeBytes)}"`;
    return serveSeekableAudioFileAsync(
      request,
      reply,
      cachedHit.filePath,
      profile.contentType,
      etag,
      cachedHit.mtimeMs,
      onFileMissing,
    );
  }

  reply.header('X-Sonora-Transcode-Cache', 'MISS');
  reply.header('X-Sonora-Transcode-Bitrate', String(bitrateKbps));
  reply.header('Content-Type', profile.contentType);
  reply.header('Cache-Control', 'no-store');

  if (request.method === 'HEAD') {
    return reply.status(200).send();
  }

  const abortController = new AbortController();
  const onDisconnect = (): void => {
    abortController.abort();
  };
  request.raw.once('aborted', onDisconnect);
  reply.raw.once('close', onDisconnect);

  let liveHandle: LiveTranscodeHandle;
  try {
    liveHandle = await startLiveTranscode({
      inputPath: safeFilePath,
      fileSha256: track.fileHashSha256,
      format: transcodeFormat,
      bitrateKbps,
      semaphore: transcodeSemaphore,
      cache: transcodeCache,
      ffmpegBinary,
      signal: abortController.signal,
    });
  } catch (err) {
    request.raw.removeListener('aborted', onDisconnect);
    reply.raw.removeListener('close', onDisconnect);
    throw err;
  }

  activeLiveTranscodes.add(liveHandle);
  liveHandle.stream.once('close', () => {
    activeLiveTranscodes.delete(liveHandle);
    request.raw.removeListener('aborted', onDisconnect);
    reply.raw.removeListener('close', onDisconnect);
  });

  return reply.status(200).send(liveHandle.stream);
}

export interface ServeTrackEffectRenderParams {
  request: FastifyRequest;
  reply: FastifyReply;
  track: Track;
  safeFilePath: string;
  userId: string;
  presetParam: string;
  format: RenderTrackFormat;
  bitrate?: number | undefined;
  intensity?: number | undefined;
  download?: boolean | undefined;
  effectRenderManager: EffectRenderManager;
  enrichmentManager?: BackgroundEnrichmentManager | undefined;
  onFileMissing?: (() => never) | undefined;
}

export async function serveTrackEffectRender(
  params: ServeTrackEffectRenderParams,
): Promise<FastifyReply> {
  const {
    request,
    reply,
    track,
    safeFilePath,
    userId,
    presetParam,
    format,
    bitrate,
    intensity = 1,
    download = false,
    effectRenderManager,
    enrichmentManager,
    onFileMissing,
  } = params;

  if (request.method === 'HEAD') {
    const probed = effectRenderManager.probeCachedRender({
      track,
      userId,
      presetParam,
      format,
      requestedBitrateKbps: bitrate,
      intensity,
    });

    const adjustedDurationSec =
      track.durationMs /
      1000 /
      Math.max(0.25, probed.filterPlan.effectivePlaybackRate);
    reply.header('X-Sonora-Duration-Seconds', adjustedDurationSec.toFixed(3));
    reply.header('X-Sonora-Render-Cache', probed.cacheStatus);
    reply.header('X-Sonora-Render-Preset', probed.resolvedPreset.presetKey);
    reply.header('X-Sonora-Render-Format', probed.extension);
    reply.header(
      'X-Sonora-Effective-Rate',
      probed.filterPlan.effectivePlaybackRate.toFixed(3),
    );
    if (probed.bitrateKbps !== null) {
      reply.header('X-Sonora-Render-Bitrate', String(probed.bitrateKbps));
    }
    if (download) {
      reply.header(
        'Content-Disposition',
        buildAttachmentContentDisposition(probed.downloadFilename),
      );
    }

    if (probed.hit) {
      const etag = `"fx-${probed.cacheKey}-${String(probed.hit.sizeBytes)}"`;
      return serveSeekableAudioFileAsync(
        request,
        reply,
        probed.hit.filePath,
        probed.contentType,
        etag,
        probed.hit.mtimeMs,
        onFileMissing,
      );
    }

    reply.header('Content-Type', probed.contentType);
    reply.header('Cache-Control', 'no-store');
    return reply.status(200).send();
  }

  triggerPriorityEnrichment(enrichmentManager, track);

  const rendered = await effectRenderManager.renderTrack({
    track,
    safeInputPath: safeFilePath,
    userId,
    presetParam,
    format,
    requestedBitrateKbps: bitrate,
    intensity,
  });

  if (rendered.ephemeral) {
    reply.raw.once('close', () => {
      effectRenderManager.releaseEphemeralFile(rendered);
    });
  }

  const adjustedDurationSec =
    track.durationMs /
    1000 /
    Math.max(0.25, rendered.filterPlan.effectivePlaybackRate);
  reply.header('X-Sonora-Duration-Seconds', adjustedDurationSec.toFixed(3));
  reply.header('X-Sonora-Render-Cache', rendered.cacheStatus);
  reply.header('X-Sonora-Render-Preset', rendered.resolvedPreset.presetKey);
  reply.header('X-Sonora-Render-Format', rendered.extension);
  reply.header(
    'X-Sonora-Effective-Rate',
    rendered.filterPlan.effectivePlaybackRate.toFixed(3),
  );
  if (rendered.bitrateKbps !== null) {
    reply.header('X-Sonora-Render-Bitrate', String(rendered.bitrateKbps));
  }
  if (download) {
    reply.header(
      'Content-Disposition',
      buildAttachmentContentDisposition(rendered.downloadFilename),
    );
  }

  const etag = `"fx-${rendered.cacheKey}-${String(rendered.sizeBytes)}"`;
  return serveSeekableAudioFileAsync(
    request,
    reply,
    rendered.filePath,
    rendered.contentType,
    etag,
    rendered.mtimeMs,
    onFileMissing,
  );
}

export interface RegisterStreamRoutesOptions {
  config: EnvConfig;
  repos: SonoraRepositories;
  requireAuth: (request: FastifyRequest) => Promise<void>;
  authenticateRequest?: (request: FastifyRequest) => AuthContext;
  transcodeCache?: TranscodeCache;
  transcodeSemaphore?: AsyncSemaphore;
  effectRenderCache?: EffectRenderCache;
  effectRenderQueue?: BoundedRenderQueue;
  effectRenderManager?: EffectRenderManager;
  enrichmentManager?: BackgroundEnrichmentManager;
  activeLiveTranscodes?: Set<LiveTranscodeHandle>;
  ffmpegBinary?: string;
}

export function registerStreamRoutes(
  app: FastifyInstance,
  options: RegisterStreamRoutesOptions,
): {
  transcodeCache: TranscodeCache;
  transcodeSemaphore: AsyncSemaphore;
  effectRenderManager: EffectRenderManager;
  activeLiveTranscodes: Set<LiveTranscodeHandle>;
} {
  const {
    config,
    repos,
    requireAuth,
    authenticateRequest,
    enrichmentManager,
    ffmpegBinary = 'ffmpeg',
  } = options;

  const transcodeCache =
    options.transcodeCache ??
    new TranscodeCache(
      config.TRANSCODE_CACHE_DIR,
      config.TRANSCODE_CACHE_MAX_BYTES,
    );
  const transcodeSemaphore =
    options.transcodeSemaphore ??
    new AsyncSemaphore(config.MAX_CONCURRENT_TRANSCODES);

  const effectRenderCache =
    options.effectRenderCache ??
    new EffectRenderCache(
      config.RENDER_CACHE_DIR,
      config.RENDER_CACHE_MAX_BYTES,
    );
  const effectRenderQueue =
    options.effectRenderQueue ??
    new BoundedRenderQueue(
      config.MAX_CONCURRENT_RENDERS,
      config.MAX_RENDER_QUEUE_SIZE,
    );
  const effectRenderManager =
    options.effectRenderManager ??
    new EffectRenderManager({
      cache: effectRenderCache,
      queue: effectRenderQueue,
      repos,
      ffmpegBinary,
    });

  const activeLiveTranscodes =
    options.activeLiveTranscodes ?? new Set<LiveTranscodeHandle>();

  app.addHook('preClose', async () => {
    for (const handle of activeLiveTranscodes) {
      handle.abort();
    }
    activeLiveTranscodes.clear();
    await effectRenderManager.shutdown();
  });

  async function handleStreamRequest(
    request: FastifyRequest<{ Params: { trackId: string } }>,
    reply: FastifyReply,
  ): Promise<FastifyReply> {
    const parsedQuery = StreamQuerySchema.safeParse(request.query ?? {});
    if (!parsedQuery.success) {
      throw new ValidationError(
        parsedQuery.error.issues.map((i) => i.message).join('; '),
      );
    }

    const authUser = authenticateRequest
      ? authenticateRequest(request).user
      : null;

    const track = repos.catalog.getActiveEnabledTrackById(
      request.params.trackId,
    );
    if (authUser) {
      const allowed = repos.users.getEffectiveAllowedLibraryIds(authUser);
      if (allowed !== null && !allowed.includes(track.libraryId)) {
        throw new ForbiddenError(
          'Für diese Bibliothek hast du keinen Zugriff.',
        );
      }
    }
    const library = repos.libraries.getLibraryById(track.libraryId);
    const safeFilePath = verifySafeLibraryFilePath(
      track.filePath,
      library.rootPath,
    );

    return serveTrackStream({
      request,
      reply,
      track,
      safeFilePath,
      requestedFormat: parsedQuery.data.format,
      maxBitrate: parsedQuery.data.maxBitrate,
      download: parsedQuery.data.download,
      transcodeCache,
      transcodeSemaphore,
      ffmpegBinary,
      activeLiveTranscodes,
      enrichmentManager,
    });
  }

  async function handleRenderTrackRequest(
    request: FastifyRequest<{ Params: { id: string } }>,
    reply: FastifyReply,
  ): Promise<FastifyReply> {
    const parsedQuery = RenderTrackQuerySchema.safeParse(request.query ?? {});
    if (!parsedQuery.success) {
      throw new ValidationError(
        parsedQuery.error.issues.map((i) => i.message).join('; '),
      );
    }

    const authUser = authenticateRequest
      ? authenticateRequest(request).user
      : null;
    const userId = authUser?.id ?? 'anonymous';

    const track = repos.catalog.getActiveEnabledTrackById(request.params.id);
    if (authUser) {
      const allowed = repos.users.getEffectiveAllowedLibraryIds(authUser);
      if (allowed !== null && !allowed.includes(track.libraryId)) {
        throw new ForbiddenError(
          'Für diese Bibliothek hast du keinen Zugriff.',
        );
      }
    }
    const library = repos.libraries.getLibraryById(track.libraryId);
    const safeFilePath = verifySafeLibraryFilePath(
      track.filePath,
      library.rootPath,
    );

    return serveTrackEffectRender({
      request,
      reply,
      track,
      safeFilePath,
      userId,
      presetParam: parsedQuery.data.preset,
      format: parsedQuery.data.format,
      bitrate: parsedQuery.data.bitrate,
      intensity: parsedQuery.data.intensity,
      download: parsedQuery.data.download,
      effectRenderManager,
      enrichmentManager,
    });
  }

  app.get<{ Params: { trackId: string } }>(
    '/api/stream/:trackId',
    { preHandler: requireAuth, exposeHeadRoute: false },
    handleStreamRequest,
  );

  app.head<{ Params: { trackId: string } }>(
    '/api/stream/:trackId',
    { preHandler: requireAuth },
    handleStreamRequest,
  );

  app.get<{ Params: { id: string } }>(
    '/api/v1/tracks/:id/render',
    { preHandler: requireAuth, exposeHeadRoute: false },
    handleRenderTrackRequest,
  );

  app.head<{ Params: { id: string } }>(
    '/api/v1/tracks/:id/render',
    { preHandler: requireAuth },
    handleRenderTrackRequest,
  );

  return {
    transcodeCache,
    transcodeSemaphore,
    effectRenderManager,
    activeLiveTranscodes,
  };
}
