import { spawn, type ChildProcess } from 'node:child_process';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import type { FastifyBaseLogger, FastifyReply, FastifyRequest } from 'fastify';
import {
  type InternetRadioStation,
  type RadioDirectorySearchQuery,
  type RadioDirectorySearchResponse,
  type RadioDirectoryStation,
  type RadioStreamCodec,
  RateLimitError,
  validateExternalServiceUrl,
  UpstreamError,
  ValidationError,
} from '@sonora/core';
import { z } from 'zod';
import { validateAndResolveExternalUrl } from './url-guard.js';

const DLNA_SERVER_HEADER = 'Sonora/1.0 UPnP/1.0 DLNADOC/1.50';
const DLNA_ORG_FLAGS_LIVE = '01700000000000000000000000000000';
const MAX_REDIRECT_HOPS = 5;
const MAX_PLAYLIST_BYTES = 64 * 1024;
const RADIO_BROWSER_MIRRORS = [
  'https://de1.api.radio-browser.info',
  'https://all.api.radio-browser.info',
] as const;

export const KNOWN_RADIO_EXTENSIONS = [
  '.flac',
  '.mp3',
  '.aac',
  '.ogg',
  '.opus',
  '.m4a',
] as const;

export function normalizeRadioCodec(raw?: string | null): RadioStreamCodec {
  const value = (raw ?? '').trim().toLowerCase();
  if (!value) return 'unknown';
  if (value.includes('flac')) return 'flac';
  if (value.includes('opus')) return 'opus';
  if (value.includes('ogg') || value.includes('vorbis')) return 'ogg';
  if (value.includes('aac') || value.includes('mp4') || value.includes('m4a')) {
    return 'aac';
  }
  if (value.includes('mp3') || value.includes('mpeg')) return 'mp3';
  return 'unknown';
}

/**
 * Hardware UPnP renderers such as Devialet Phantom II play FLAC, MP3, and AAC
 * reliably, while raw OGG/Opus broadcasts frequently stall or fail to start.
 */
export function shouldTranscodeRadioForDlna(codec: RadioStreamCodec): boolean {
  return codec === 'ogg' || codec === 'opus';
}

export function resolveRadioContentType(
  codec: RadioStreamCodec,
  upstreamContentType?: string | null,
): string {
  // Prefer the actual upstream audio MIME type when available so mismatched
  // Radio Browser directory tags never break strict UPnP renderer decoders.
  const cleaned = (upstreamContentType ?? '')
    .split(';')[0]
    ?.trim()
    .toLowerCase();
  if (
    cleaned &&
    cleaned !== 'application/octet-stream' &&
    (cleaned.startsWith('audio/') || cleaned === 'application/ogg')
  ) {
    return cleaned;
  }

  switch (codec) {
    case 'flac':
      return 'audio/flac';
    case 'mp3':
      return 'audio/mpeg';
    case 'aac':
      return 'audio/aac';
    case 'ogg':
      return 'audio/ogg';
    case 'opus':
      return 'audio/opus';
    default:
      return 'audio/mpeg';
  }
}

export function resolveRadioStreamExtension(codec: RadioStreamCodec): string {
  switch (codec) {
    case 'flac':
      return '.flac';
    case 'aac':
      return '.aac';
    case 'ogg':
      return '.ogg';
    case 'opus':
      return '.opus';
    case 'mp3':
    case 'unknown':
    default:
      return '.mp3';
  }
}

export function resolveRadioDlnaContentFeatures(
  codec: RadioStreamCodec,
  transcodedToMp3 = false,
): string {
  // Live broadcasts MUST advertise DLNA.ORG_OP=00 (non-seekable) so UPnP renderers
  // such as Devialet Phantom II never attempt Range seeks on infinite HTTP streams.
  if (transcodedToMp3) {
    return `DLNA.ORG_PN=MP3;DLNA.ORG_OP=00;DLNA.ORG_CI=1;DLNA.ORG_FLAGS=${DLNA_ORG_FLAGS_LIVE}`;
  }
  if (codec === 'mp3') {
    return `DLNA.ORG_PN=MP3;DLNA.ORG_OP=00;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=${DLNA_ORG_FLAGS_LIVE}`;
  }
  if (codec === 'aac') {
    return `DLNA.ORG_PN=AAC_ADTS;DLNA.ORG_OP=00;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=${DLNA_ORG_FLAGS_LIVE}`;
  }
  return `DLNA.ORG_OP=00;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=${DLNA_ORG_FLAGS_LIVE}`;
}

export function isHlsPlaylist(
  body: string,
  contentType: string,
  sourceUrl: string,
): boolean {
  const mime = contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (
    mime === 'application/vnd.apple.mpegurl' ||
    sourceUrl.toLowerCase().split('?')[0]?.endsWith('.m3u8')
  ) {
    return true;
  }
  return (
    body.includes('#EXT-X-TARGETDURATION') ||
    body.includes('#EXT-X-STREAM-INF') ||
    body.includes('#EXT-X-MEDIA-SEQUENCE')
  );
}

export function extractPlaylistStreamUrl(
  body: string,
  contentType: string,
  sourceUrl: string,
): string | null {
  if (isHlsPlaylist(body, contentType, sourceUrl)) {
    throw new ValidationError(
      'Diesen Sender (HLS) kann der Lautsprecher nicht direkt spielen. Nimm eine Adresse, die MP3, AAC, FLAC oder OGG liefert.',
    );
  }

  const mime = contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  const pathLower = sourceUrl.toLowerCase().split('?')[0] ?? '';
  const isPls =
    mime === 'audio/x-scpls' ||
    mime === 'application/pls+xml' ||
    pathLower.endsWith('.pls') ||
    /\[playlist\]/i.test(body);

  const lines = body.split(/\r?\n/);
  if (isPls) {
    for (const rawLine of lines) {
      const line = rawLine.trim();
      const match = /^File\d+\s*=\s*(.+)$/i.exec(line);
      if (match?.[1]) {
        const candidate = match[1].trim();
        try {
          const resolved = new URL(candidate, sourceUrl).toString();
          if (/^https?:\/\//i.test(resolved)) {
            return resolved;
          }
        } catch {
          // Ignore malformed entry and try next FileN line
        }
      }
    }
    return null;
  }

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }
    try {
      const resolved = new URL(line, sourceUrl).toString();
      if (/^https?:\/\//i.test(resolved)) {
        return resolved;
      }
    } catch {
      // Ignore malformed line
    }
  }
  return null;
}

function looksLikePlaylistResponse(
  contentType: string,
  sourceUrl: string,
): boolean {
  const mime = contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  const pathLower = sourceUrl.toLowerCase().split('?')[0] ?? '';
  if (
    mime === 'audio/x-mpegurl' ||
    mime === 'audio/mpegurl' ||
    mime === 'audio/x-scpls' ||
    mime === 'application/pls+xml' ||
    mime === 'application/vnd.apple.mpegurl'
  ) {
    return true;
  }
  if (
    pathLower.endsWith('.m3u8') ||
    pathLower.endsWith('.m3u') ||
    pathLower.endsWith('.pls')
  ) {
    return (
      mime === '' ||
      mime.startsWith('text/') ||
      mime === 'application/octet-stream'
    );
  }
  return false;
}

async function readResponseTextCapped(
  response: Response,
  maxBytes: number,
): Promise<string> {
  if (!response.body) {
    return '';
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        const remaining = maxBytes - total;
        const slice =
          value.byteLength > remaining ? value.subarray(0, remaining) : value;
        chunks.push(slice);
        total += slice.byteLength;
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return Buffer.concat(chunks).toString('utf8');
}

const RawRadioBrowserItemSchema = z.object({
  stationuuid: z.string().min(1),
  name: z.string().optional().default(''),
  url: z.string().optional().default(''),
  url_resolved: z.string().optional().default(''),
  homepage: z.string().optional().default(''),
  favicon: z.string().optional().default(''),
  country: z.string().optional().default(''),
  countrycode: z.string().optional().default(''),
  language: z.string().optional().default(''),
  tags: z.string().optional().default(''),
  codec: z.string().optional().default(''),
  bitrate: z.number().optional().default(0),
  votes: z.number().optional().default(0),
  clickcount: z.number().optional().default(0),
  hls: z.number().optional().default(0),
});

function sanitizeOptionalExternalUrl(
  raw: string,
  label: string,
): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    return validateExternalServiceUrl(trimmed, {
      allowHttp: true,
      allowPrivateNetwork: false,
      label,
    });
  } catch {
    return null;
  }
}

export interface RadioRelayManagerOptions {
  maxConcurrentStreams?: number | undefined;
  connectTimeoutMs?: number | undefined;
  ffmpegBinary?: string | undefined;
  fetchImpl?: typeof fetch | undefined;
  validateUrl?: ((rawUrl: string) => Promise<string>) | undefined;
  logger?: FastifyBaseLogger | undefined;
}

export interface StreamRadioStationParams {
  request: FastifyRequest;
  reply: FastifyReply;
  station: InternetRadioStation;
  includeDlnaHeaders: boolean;
  forceMp3Transcode?: boolean | undefined;
}

export interface RadioRelayManager {
  streamRadioStation(params: StreamRadioStationParams): Promise<FastifyReply>;
  searchDirectory(
    query: RadioDirectorySearchQuery,
  ): Promise<RadioDirectorySearchResponse>;
  close(): void;
  getActiveStreamCount(): number;
}

function sanitizeHeaderValue(raw: string): string {
  return raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[^\x20-\x7e]/g, '')
    .trim()
    .slice(0, 180);
}

export function createRadioRelayManager(
  options: RadioRelayManagerOptions = {},
): RadioRelayManager {
  const maxConcurrentStreams = options.maxConcurrentStreams ?? 16;
  const connectTimeoutMs = options.connectTimeoutMs ?? 10_000;
  const ffmpegBinary = options.ffmpegBinary ?? 'ffmpeg';
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const validateUrl =
    options.validateUrl ??
    ((rawUrl: string) =>
      validateAndResolveExternalUrl(rawUrl, {
        allowHttp: true,
        allowPrivateNetwork: false,
        label: 'Adresse des Senders',
      }));
  const activeControllers = new Set<AbortController>();
  const activeTranscoders = new Set<ChildProcess>();
  let closed = false;

  async function openUpstreamAudioStream(
    initialUrl: string,
    signal: AbortSignal,
  ): Promise<{ response: Response; finalUrl: string }> {
    let currentUrl = initialUrl;
    let playlistResolved = false;

    for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
      const safeUrl = await validateUrl(currentUrl);
      let response: Response;
      try {
        response = await fetchImpl(safeUrl, {
          method: 'GET',
          redirect: 'manual',
          signal,
          headers: {
            'Icy-MetaData': '0',
            'User-Agent': 'VLC/3.0.20 LibVLC/3.0.20 Sonora/1.0',
            Accept: 'audio/*, application/ogg, */*',
          },
        });
      } catch (err) {
        throw new UpstreamError('Der Sender ist gerade nicht erreichbar.', {
          cause: err,
        });
      }

      if (
        response.status === 301 ||
        response.status === 302 ||
        response.status === 303 ||
        response.status === 307 ||
        response.status === 308
      ) {
        await response.body?.cancel().catch(() => undefined);
        const location = response.headers.get('location');
        if (!location) {
          throw new UpstreamError('Der Sender leitet ins Leere weiter.');
        }
        currentUrl = new URL(location, safeUrl).toString();
        continue;
      }

      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new UpstreamError(
          `Der Sender hat mit einem Fehler geantwortet (HTTP ${String(response.status)}).`,
        );
      }

      const upstreamContentType = response.headers.get('content-type') ?? '';
      const mimeLower =
        upstreamContentType.split(';')[0]?.trim().toLowerCase() ?? '';
      if (mimeLower === 'text/html' || mimeLower === 'application/xhtml+xml') {
        await response.body?.cancel().catch(() => undefined);
        throw new UpstreamError(
          'Unter dieser Adresse liegt eine Webseite und kein Radiostream.',
        );
      }

      if (
        !playlistResolved &&
        looksLikePlaylistResponse(upstreamContentType, safeUrl)
      ) {
        const playlistText = await readResponseTextCapped(
          response,
          MAX_PLAYLIST_BYTES,
        );
        const extractedUrl = extractPlaylistStreamUrl(
          playlistText,
          upstreamContentType,
          safeUrl,
        );
        if (!extractedUrl) {
          throw new UpstreamError(
            'In der Playlist des Senders steht keine gültige Adresse.',
          );
        }
        playlistResolved = true;
        currentUrl = extractedUrl;
        continue;
      }

      if (!response.body) {
        throw new UpstreamError('Der Sender schickt gerade nichts.');
      }

      return { response, finalUrl: safeUrl };
    }

    throw new UpstreamError('Der Sender leitet zu oft weiter.');
  }

  return {
    async streamRadioStation({
      request,
      reply,
      station,
      includeDlnaHeaders,
      forceMp3Transcode,
    }: StreamRadioStationParams): Promise<FastifyReply> {
      const transcodeToMp3 =
        Boolean(forceMp3Transcode) ||
        (includeDlnaHeaders && shouldTranscodeRadioForDlna(station.codec));
      const fallbackContentType = transcodeToMp3
        ? 'audio/mpeg'
        : resolveRadioContentType(station.codec);

      if (request.method === 'HEAD') {
        reply.header('Content-Type', fallbackContentType);
        reply.header('Accept-Ranges', 'none');
        reply.header('Cache-Control', 'no-store');
        const safeName = sanitizeHeaderValue(station.name);
        if (safeName) {
          reply.header('icy-name', safeName);
        }
        if (includeDlnaHeaders) {
          reply.header('transferMode.dlna.org', 'Streaming');
          reply.header(
            'contentFeatures.dlna.org',
            resolveRadioDlnaContentFeatures(station.codec, transcodeToMp3),
          );
          reply.header('SERVER', DLNA_SERVER_HEADER);
        }
        return reply.status(200).send();
      }

      if (closed) {
        throw new UpstreamError('Der Server fährt gerade herunter.');
      }

      if (activeControllers.size >= maxConcurrentStreams) {
        throw new RateLimitError(
          'Gerade laufen zu viele Sender gleichzeitig. Versuch es gleich noch einmal.',
        );
      }

      const controller = new AbortController();
      activeControllers.add(controller);

      let connectTimer: NodeJS.Timeout | undefined = setTimeout(() => {
        controller.abort();
      }, connectTimeoutMs);

      let cleaned = false;
      let nodeReadable: Readable | undefined;
      let ffmpegProc: ChildProcess | undefined;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        if (connectTimer !== undefined) {
          clearTimeout(connectTimer);
          connectTimer = undefined;
        }
        activeControllers.delete(controller);
        if (!controller.signal.aborted) {
          controller.abort();
        }
        if (nodeReadable && !nodeReadable.destroyed) {
          nodeReadable.destroy();
        }
        if (ffmpegProc) {
          activeTranscoders.delete(ffmpegProc);
          if (!ffmpegProc.killed && ffmpegProc.exitCode === null) {
            try {
              ffmpegProc.kill('SIGTERM');
            } catch {
              // ignore already exited
            }
          }
        }
      };

      const onReplyClose = () => {
        if (!reply.raw.writableEnded) {
          cleanup();
        }
      };
      reply.raw.once('close', onReplyClose);

      try {
        const { response } = await openUpstreamAudioStream(
          station.streamUrl,
          controller.signal,
        );

        // Upstream headers arrived: stop connect timeout so live playback runs indefinitely.
        if (connectTimer !== undefined) {
          clearTimeout(connectTimer);
          connectTimer = undefined;
        }

        const contentType = transcodeToMp3
          ? 'audio/mpeg'
          : resolveRadioContentType(
              station.codec,
              response.headers.get('content-type'),
            );

        if (!response.body) {
          throw new UpstreamError('Der Sender schickt gerade nichts.');
        }

        const webStream =
          response.body as unknown as NodeReadableStream<Uint8Array>;
        nodeReadable = Readable.fromWeb(webStream);

        // Disable socket timeouts & Nagle delay so hardware UPnP renderers
        // (e.g. Devialet Phantom II + mconnect) stay connected indefinitely.
        if (typeof request.raw.socket?.setTimeout === 'function') {
          request.raw.socket.setTimeout(0);
        }
        if (typeof request.raw.socket?.setNoDelay === 'function') {
          request.raw.socket.setNoDelay(true);
        }

        const responseHeaders: Record<string, string> = {
          'Content-Type': contentType,
          'Accept-Ranges': 'none',
          'Cache-Control': 'no-store',
        };
        const icyName = sanitizeHeaderValue(
          response.headers.get('icy-name') ?? station.name,
        );
        if (icyName) {
          responseHeaders['icy-name'] = icyName;
        }
        if (includeDlnaHeaders) {
          responseHeaders['transferMode.dlna.org'] = 'Streaming';
          responseHeaders['contentFeatures.dlna.org'] =
            resolveRadioDlnaContentFeatures(station.codec, transcodeToMp3);
          responseHeaders['SERVER'] = DLNA_SERVER_HEADER;
        }

        reply.hijack();
        reply.raw.writeHead(200, responseHeaders);
        if (typeof reply.raw.flushHeaders === 'function') {
          reply.raw.flushHeaders();
        }

        const releaseListeners = () => {
          reply.raw.removeListener('close', onReplyClose);
          cleanup();
          if (!reply.raw.writableEnded) {
            reply.raw.end();
          }
        };

        if (transcodeToMp3) {
          ffmpegProc = spawn(
            ffmpegBinary,
            [
              '-hide_banner',
              '-loglevel',
              'error',
              '-i',
              'pipe:0',
              '-vn',
              '-c:a',
              'libmp3lame',
              '-b:a',
              '320k',
              '-f',
              'mp3',
              'pipe:1',
            ],
            {
              shell: false,
              stdio: ['pipe', 'pipe', 'ignore'],
              windowsHide: true,
            },
          );
          activeTranscoders.add(ffmpegProc);

          ffmpegProc.once('error', (err) => {
            options.logger?.debug(
              { err, stationId: station.id },
              'Radio ffmpeg live transcode failed',
            );
            releaseListeners();
          });
          ffmpegProc.once('close', releaseListeners);
          nodeReadable.once('error', releaseListeners);
          if (ffmpegProc.stdin && ffmpegProc.stdout) {
            ffmpegProc.stdin.on('error', () => undefined);
            nodeReadable.pipe(ffmpegProc.stdin);
            ffmpegProc.stdout.pipe(reply.raw);
          } else {
            releaseListeners();
          }
          return reply;
        }

        nodeReadable.once('end', releaseListeners);
        nodeReadable.once('close', releaseListeners);
        nodeReadable.once('error', (err) => {
          options.logger?.debug(
            { err, stationId: station.id },
            'Radio stream upstream readable ended with error',
          );
          releaseListeners();
        });
        nodeReadable.pipe(reply.raw);

        return reply;
      } catch (err) {
        reply.raw.removeListener('close', onReplyClose);
        cleanup();
        throw err;
      }
    },

    async searchDirectory(
      query: RadioDirectorySearchQuery,
    ): Promise<RadioDirectorySearchResponse> {
      const searchParams = new URLSearchParams({
        hidebroken: 'true',
        order: 'clickcount',
        reverse: 'true',
        limit: String(Math.min(50, Math.max(1, query.limit ?? 25))),
      });
      if (query.q && query.q.trim().length > 0) {
        searchParams.set('name', query.q.trim());
      }
      if (query.tag && query.tag.trim().length > 0) {
        searchParams.set('tag', query.tag.trim());
      }
      if (query.countryCode && query.countryCode.trim().length > 0) {
        searchParams.set('countrycode', query.countryCode.trim().toUpperCase());
      }
      if (query.codec && query.codec !== 'unknown') {
        searchParams.set('codec', query.codec.toLowerCase());
      }

      let rawPayload: unknown = null;
      let lastError: unknown = null;

      for (const mirror of RADIO_BROWSER_MIRRORS) {
        const controller = new AbortController();
        const timer = setTimeout(() => {
          controller.abort();
        }, 8_000);
        try {
          const targetUrl = `${mirror}/json/stations/search?${searchParams.toString()}`;
          const response = await fetchImpl(targetUrl, {
            method: 'GET',
            signal: controller.signal,
            headers: {
              Accept: 'application/json',
              'User-Agent':
                'Sonora/1.0 (+https://github.com/sonora-audio/sonora)',
            },
          });
          if (!response.ok) {
            lastError = new UpstreamError(
              `Das Senderverzeichnis hat mit einem Fehler geantwortet (HTTP ${String(response.status)}).`,
            );
            continue;
          }
          rawPayload = await response.json();
          break;
        } catch (err) {
          lastError = err;
        } finally {
          clearTimeout(timer);
        }
      }

      if (rawPayload === null) {
        options.logger?.warn(
          { err: lastError },
          'Radio Browser directory search failed on all mirrors',
        );
        throw new UpstreamError(
          'Das Senderverzeichnis ist gerade nicht erreichbar.',
        );
      }

      const parsedArray = z
        .array(RawRadioBrowserItemSchema)
        .safeParse(rawPayload);
      if (!parsedArray.success) {
        throw new UpstreamError(
          'Das Senderverzeichnis hat etwas Unlesbares geschickt.',
        );
      }

      const items: RadioDirectoryStation[] = [];
      for (const entry of parsedArray.data) {
        if (entry.hls === 1) continue;
        const name = entry.name.trim();
        if (!name) continue;
        const rawCandidate = (entry.url_resolved || entry.url).trim();
        if (!rawCandidate) continue;
        if (rawCandidate.toLowerCase().split('?')[0]?.endsWith('.m3u8')) {
          continue;
        }

        const safeStreamUrl = sanitizeOptionalExternalUrl(
          rawCandidate,
          'Adresse des Senders',
        );
        if (!safeStreamUrl) continue;

        const tags = entry.tags
          .split(',')
          .map((t) => t.trim())
          .filter((t) => t.length > 0)
          .slice(0, 8);
        const codec = normalizeRadioCodec(entry.codec);
        const bitrateKbps =
          Number.isFinite(entry.bitrate) && entry.bitrate > 0
            ? Math.round(entry.bitrate)
            : null;
        const country = entry.country.trim() || null;
        const countryCode = entry.countrycode.trim().toUpperCase() || null;
        const language = entry.language.trim() || null;
        const genre = tags[0] ?? null;

        items.push({
          stationUuid: entry.stationuuid,
          name,
          streamUrl: safeStreamUrl,
          homepageUrl: sanitizeOptionalExternalUrl(
            entry.homepage,
            'Homepage URL',
          ),
          faviconUrl: sanitizeOptionalExternalUrl(entry.favicon, 'Favicon URL'),
          country,
          countryCode,
          language,
          genre,
          tags,
          codec,
          bitrateKbps,
          votes: Math.max(0, Math.round(entry.votes)),
          clickCount: Math.max(0, Math.round(entry.clickcount)),
        });
      }

      return {
        items,
        source: 'radio-browser',
      };
    },

    close(): void {
      closed = true;
      for (const controller of activeControllers) {
        controller.abort();
      }
      activeControllers.clear();
      for (const proc of activeTranscoders) {
        if (!proc.killed && proc.exitCode === null) {
          try {
            proc.kill('SIGTERM');
          } catch {
            // ignore already exited
          }
        }
      }
      activeTranscoders.clear();
    },

    getActiveStreamCount(): number {
      return activeControllers.size;
    },
  };
}
