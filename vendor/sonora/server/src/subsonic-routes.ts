import crypto from 'node:crypto';
import path from 'node:path';
import querystring from 'node:querystring';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  type Album,
  type ApiKey,
  type Artist,
  type AudioQualityFilter,
  AuthError,
  type EnvConfig,
  ForbiddenError,
  NotFoundError,
  RangeNotSatisfiableError,
  RateLimitError,
  SonoraError,
  type Track,
  type User,
  ValidationError,
} from '@sonora/core';
import type { SonoraRepositories } from '@sonora/db';
import type {
  BackgroundAnalysisManager,
  BackgroundEnrichmentManager,
  BackgroundScanManager,
} from '@sonora/scanner';
import {
  decodeSubsonicPassword,
  groupArtistsByIndex,
  IGNORED_ARTICLES,
  mapAlbumToSubsonic,
  mapArtistToSubsonic,
  mapPlaylistToSubsonic,
  mapTrackToSubsonicChild,
  mapUserToSubsonic,
  normalizeSubsonicFormat,
  serializeSubsonicError,
  serializeSubsonicResponse,
  type SubsonicAlbumID3,
  type SubsonicArtistID3,
  type SubsonicChild,
  type SubsonicDirectoryEntry,
  type SubsonicDirectoryFolder,
  type SubsonicEnvelopeOptions,
  type SubsonicErrorCode,
  SubsonicProtocolError,
} from '@sonora/subsonic';
import { triggerLibraryScanPipeline } from './api-v1/shared.js';
import { type AuthContext, getOrCreateSubsonicAppPasswordKek } from './auth.js';
import { type CoverSizeVariant, serveCoverArtReply } from './cover-http.js';
import {
  decryptSubsonicAppPassword,
  verifySubsonicMd5Token,
} from './crypto.js';
import {
  type EffectRenderManager,
  type RenderTrackFormat,
} from './effect-render.js';
import { resolveTrackLyrics } from './lyrics.js';
import {
  enqueueListenBrainzScrobbleIfEnabled,
  flushScrobbleQueue,
  submitListenBrainzPlayingNow,
} from './scrobbler.js';
import {
  buildAttachmentContentDisposition,
  resolveAudioContentType,
  serveSeekableAudioFileAsync,
  serveTrackEffectRender,
  serveTrackStream,
  verifySafeLibraryFilePath,
} from './stream.js';
import {
  type AsyncSemaphore,
  type LiveTranscodeHandle,
  type TranscodeCache,
} from './transcode.js';
import type { WebhookDispatcher } from './webhooks.js';

type SubsonicParamsDict = Record<string, unknown>;

const SUBSONIC_DIR_PREFIX = 'dir:';

function mergeSubsonicParams(request: FastifyRequest): SubsonicParamsDict {
  const merged: SubsonicParamsDict = {};
  if (typeof request.query === 'object' && request.query !== null) {
    Object.assign(merged, request.query as SubsonicParamsDict);
  }
  if (typeof request.body === 'object' && request.body !== null) {
    Object.assign(merged, request.body as SubsonicParamsDict);
  }
  return merged;
}

function getParamString(
  params: SubsonicParamsDict,
  key: string,
): string | undefined {
  const raw = params[key];
  if (typeof raw === 'string') {
    return raw;
  }
  if (Array.isArray(raw) && raw.length > 0 && typeof raw[0] === 'string') {
    return raw[0];
  }
  return undefined;
}

function getRequiredParamString(
  params: SubsonicParamsDict,
  key: string,
): string {
  const val = getParamString(params, key)?.trim();
  if (!val) {
    throw new SubsonicProtocolError(
      10,
      `Required parameter '${key}' is missing`,
    );
  }
  return val;
}

function getParamStringArray(
  params: SubsonicParamsDict,
  key: string,
): string[] {
  const raw = params[key];
  if (typeof raw === 'string') {
    return raw.trim() ? [raw.trim()] : [];
  }
  if (Array.isArray(raw)) {
    return raw
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter((item) => item.length > 0);
  }
  return [];
}

function getParamInt(
  params: SubsonicParamsDict,
  key: string,
  defaultValue: number,
): number {
  const raw = getParamString(params, key);
  if (raw === undefined || raw.trim() === '') {
    return defaultValue;
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed)) {
    throw new SubsonicProtocolError(10, `Invalid integer parameter '${key}'`);
  }
  return parsed;
}

function getOptionalIntInRange(
  params: SubsonicParamsDict,
  keys: readonly string[],
  min: number,
  max: number,
): number | undefined {
  for (const key of keys) {
    const raw = getParamString(params, key);
    if (raw === undefined || raw.trim() === '') {
      continue;
    }
    const parsed = Number(raw);
    if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
      throw new SubsonicProtocolError(
        10,
        `Invalid parameter '${key}': expected integer between ${String(min)} and ${String(max)}`,
      );
    }
    return parsed;
  }
  return undefined;
}

function getParamBool(
  params: SubsonicParamsDict,
  key: string,
  defaultValue: boolean,
): boolean {
  const raw = getParamString(params, key)?.trim().toLowerCase();
  if (!raw) return defaultValue;
  if (raw === 'true' || raw === '1') return true;
  if (raw === 'false' || raw === '0') return false;
  return defaultValue;
}

function stripEntityPrefix(rawId: string): string {
  if (
    rawId.startsWith('al-') ||
    rawId.startsWith('ar-') ||
    rawId.startsWith('tr-')
  ) {
    return rawId.slice(3);
  }
  return rawId;
}

function encodeSubsonicDirId(libraryId: string, relativePath: string): string {
  const encodedPath = Buffer.from(relativePath, 'utf8').toString('base64url');
  return `${SUBSONIC_DIR_PREFIX}${libraryId}:${encodedPath}`;
}

function decodeSubsonicDirId(
  rawId: string,
): { libraryId: string; relativePath: string } | null {
  if (!rawId.startsWith(SUBSONIC_DIR_PREFIX)) {
    return null;
  }
  const rest = rawId.slice(SUBSONIC_DIR_PREFIX.length);
  const sepIdx = rest.indexOf(':');
  if (sepIdx <= 0) {
    return null;
  }
  const libraryId = rest.slice(0, sepIdx);
  const encodedPath = rest.slice(sepIdx + 1);
  try {
    const relativePath = Buffer.from(encodedPath, 'base64url').toString('utf8');
    return { libraryId, relativePath };
  } catch {
    return null;
  }
}

function shuffleFisherYates<T>(items: readonly T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(i + 1);
    const left = copy[i];
    const right = copy[j];
    if (left !== undefined && right !== undefined) {
      copy[i] = right;
      copy[j] = left;
    }
  }
  return copy;
}

export interface RegisterSubsonicRoutesOptions {
  config: EnvConfig;
  repos: SonoraRepositories;
  authenticateRequest: (request: FastifyRequest) => AuthContext;
  authenticateApiKey: (
    rawApiKey: string,
    ipAddress: string,
  ) => { user: User; apiKey: ApiKey };
  checkAuthRateLimit?: (ip: string) => void;
  assertAuthRateLimitAllowed?: (ip: string) => void;
  recordAuthRateLimitFailure?: (ip: string) => void;
  verifyPasswordWithLockout: (
    user: User,
    candidatePassword: string,
    ipAddress: string,
  ) => User;
  transcodeCache: TranscodeCache;
  transcodeSemaphore: AsyncSemaphore;
  activeLiveTranscodes?: Set<LiveTranscodeHandle>;
  effectRenderManager?: EffectRenderManager;
  scanManager?: BackgroundScanManager;
  enrichmentManager?: BackgroundEnrichmentManager;
  analysisManager?: BackgroundAnalysisManager;
  webhookDispatcher?: WebhookDispatcher;
  ffmpegBinary?: string;
}

export function registerSubsonicRoutes(
  app: FastifyInstance,
  options: RegisterSubsonicRoutesOptions,
): void {
  const {
    config,
    repos,
    authenticateApiKey,
    checkAuthRateLimit,
    assertAuthRateLimitAllowed,
    recordAuthRateLimitFailure,
    verifyPasswordWithLockout,
    transcodeCache,
    transcodeSemaphore,
    effectRenderManager,
    scanManager,
    enrichmentManager,
    analysisManager,
    webhookDispatcher,
    ffmpegBinary = 'ffmpeg',
  } = options;

  const activeLiveTranscodes =
    options.activeLiveTranscodes ?? new Set<LiveTranscodeHandle>();

  if (!options.activeLiveTranscodes) {
    app.addHook('preClose', async () => {
      for (const handle of activeLiveTranscodes) {
        handle.abort();
      }
      activeLiveTranscodes.clear();
    });
  }

  if (!app.hasContentTypeParser('application/x-www-form-urlencoded')) {
    app.addContentTypeParser(
      'application/x-www-form-urlencoded',
      { parseAs: 'string' },
      (_req, body, done) => {
        try {
          const parsed = querystring.parse(
            typeof body === 'string' ? body : body.toString('utf8'),
          );
          done(null, parsed);
        } catch (err) {
          done(
            err instanceof Error
              ? err
              : new ValidationError('Die Anfrage ist unlesbar.'),
          );
        }
      },
    );
  }

  function assertSubsonicRateLimit(ipAddress: string): void {
    try {
      if (assertAuthRateLimitAllowed) {
        assertAuthRateLimitAllowed(ipAddress);
      } else if (checkAuthRateLimit) {
        checkAuthRateLimit(ipAddress);
      }
    } catch (err) {
      if (err instanceof RateLimitError) {
        throw new SubsonicProtocolError(50, err.message);
      }
      throw err;
    }
  }

  function authenticateSubsonic(
    request: FastifyRequest,
    params: SubsonicParamsDict,
  ): User {
    // 1. Legacy MD5 token + salt (`t` and `s`): ONLY accepted when the user has explicitly
    // generated a dedicated, revocable Subsonic App Password (never the user's Argon2id password).
    const legacyToken = getParamString(params, 't');
    const legacySalt = getParamString(params, 's');
    if (legacyToken !== undefined || legacySalt !== undefined) {
      const username = getParamString(params, 'u')?.trim();
      if (!username || !legacyToken || !legacySalt) {
        throw new SubsonicProtocolError(
          41,
          'Token authentication (t + s) is not supported because Sonora stores passwords with Argon2id. Use apiKey, password authentication, or generate a Subsonic App Password in Account Settings.',
        );
      }

      assertSubsonicRateLimit(request.ip);

      const user = repos.users.findUserByUsername(username);
      const appPasswordRecord =
        user && user.isActive
          ? repos.subsonicAppPasswords.getForUser(user.id)
          : null;

      if (!user || !user.isActive || !appPasswordRecord) {
        recordAuthRateLimitFailure?.(request.ip);
        throw new SubsonicProtocolError(
          41,
          'Token authentication (t + s) is not supported because Sonora stores passwords with Argon2id. Use apiKey, password authentication, or generate a Subsonic App Password in Account Settings.',
        );
      }

      if (
        user.lockedUntil &&
        new Date(user.lockedUntil).getTime() > Date.now()
      ) {
        throw new SubsonicProtocolError(
          50,
          'Account is temporarily locked due to failed login attempts',
        );
      }

      const kekHex = getOrCreateSubsonicAppPasswordKek(repos);
      const plaintextAppPassword = decryptSubsonicAppPassword(
        appPasswordRecord.encryptedSecret,
        kekHex,
      );
      if (
        !plaintextAppPassword ||
        !verifySubsonicMd5Token(plaintextAppPassword, legacySalt, legacyToken)
      ) {
        recordAuthRateLimitFailure?.(request.ip);
        throw new SubsonicProtocolError(40, 'Wrong username or password');
      }

      try {
        repos.subsonicAppPasswords.touchLastUsed(user.id);
      } catch {
        // Non-fatal telemetry update
      }
      return user;
    }

    // 2. Check OpenSubsonic `apiKey` parameter or Bearer/X-API-Key headers (no session cookies on /rest/*)
    const authHeader = request.headers.authorization;
    const bearerApiKey =
      typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
        ? authHeader.slice('Bearer '.length).trim()
        : undefined;
    const headerApiKey =
      typeof request.headers['x-api-key'] === 'string'
        ? request.headers['x-api-key'].trim()
        : undefined;
    const apiKeyParam =
      getParamString(params, 'apiKey')?.trim() || bearerApiKey || headerApiKey;
    if (apiKeyParam) {
      try {
        return authenticateApiKey(apiKeyParam, request.ip).user;
      } catch (err) {
        if (err instanceof RateLimitError || err instanceof ForbiddenError) {
          throw new SubsonicProtocolError(50, err.message);
        }
        if (err instanceof AuthError) {
          throw new SubsonicProtocolError(40, err.message);
        }
        throw err;
      }
    }

    // 3. Check `u` + `p` (`enc:<hex>` or plain password verified against Argon2id)
    const username = getParamString(params, 'u')?.trim();
    const rawPassword = getParamString(params, 'p');
    if (username && rawPassword !== undefined) {
      assertSubsonicRateLimit(request.ip);

      const decodedPassword = decodeSubsonicPassword(rawPassword);
      const user = repos.users.findUserByUsername(username);
      if (!user || !user.isActive) {
        recordAuthRateLimitFailure?.(request.ip);
        throw new SubsonicProtocolError(40, 'Wrong username or password');
      }

      try {
        return verifyPasswordWithLockout(user, decodedPassword, request.ip);
      } catch (err) {
        if (err instanceof RateLimitError) {
          throw new SubsonicProtocolError(
            50,
            'Account is temporarily locked due to failed login attempts',
          );
        }
        if (err instanceof AuthError) {
          recordAuthRateLimitFailure?.(request.ip);
          throw new SubsonicProtocolError(40, 'Wrong username or password');
        }
        throw err;
      }
    }

    throw new SubsonicProtocolError(
      10,
      'Required authentication parameters missing (provide apiKey or u + p)',
    );
  }

  const VIRTUAL_QUALITY_FOLDERS: ReadonlyArray<{
    id: number;
    quality: AudioQualityFilter;
    name: string;
  }> = [
    { id: 9001, quality: 'hires', name: 'Hi-Res Lossless' },
    { id: 9002, quality: 'lossless', name: 'Lossless (CD / FLAC)' },
    { id: 9003, quality: 'lossy', name: 'Komprimiert (MP3 / AAC / Opus)' },
  ];

  interface SubsonicMusicFolderScope {
    libraryId?: string | undefined;
    quality?: AudioQualityFilter | undefined;
  }

  function listSubsonicMusicFolders(
    allowedLibraryIds?: readonly string[] | null,
  ): Array<{ id: number; name: string }> {
    const allEnabled = repos.libraries.listEnabledLibraries();
    const realFolders = allEnabled
      .map((lib, idx) => ({ lib, numericId: idx + 1 }))
      .filter(
        ({ lib }) =>
          allowedLibraryIds === null ||
          allowedLibraryIds === undefined ||
          allowedLibraryIds.includes(lib.id),
      )
      .map(({ lib, numericId }) => ({
        id: numericId,
        name: lib.name,
      }));

    const counts = repos.catalog.countTracksByQualityTier(allowedLibraryIds);
    const virtualFolders = VIRTUAL_QUALITY_FOLDERS.filter(
      (vf) => counts[vf.quality] > 0,
    ).map((vf) => ({
      id: vf.id,
      name: vf.name,
    }));

    return [...realFolders, ...virtualFolders];
  }

  function resolveMusicFolderScope(
    params: SubsonicParamsDict,
    allowedLibraryIds?: readonly string[] | null,
  ): SubsonicMusicFolderScope {
    const raw = getParamString(params, 'musicFolderId')?.trim();
    if (!raw) {
      return {};
    }

    // OpenSubsonic 1.16.1 specifies integer musicFolder IDs (1..N for libraries, 9001..9003 for virtual quality folders).
    if (/^\d+$/.test(raw)) {
      const numericId = Number.parseInt(raw, 10);
      const virtualFolder = VIRTUAL_QUALITY_FOLDERS.find(
        (vf) => vf.id === numericId,
      );
      if (virtualFolder) {
        return { quality: virtualFolder.quality };
      }
      const allEnabled = repos.libraries.listEnabledLibraries();
      const targetLib =
        numericId >= 1 && numericId <= allEnabled.length
          ? allEnabled[numericId - 1]
          : undefined;
      if (!targetLib) {
        throw new SubsonicProtocolError(70, 'Music folder not found');
      }
      if (allowedLibraryIds !== null && allowedLibraryIds !== undefined) {
        if (!allowedLibraryIds.includes(targetLib.id)) {
          throw new SubsonicProtocolError(
            50,
            'User is not authorized for this library',
          );
        }
      }
      return { libraryId: targetLib.id };
    }

    try {
      const lib = repos.libraries.getLibraryById(raw);
      if (!lib.isEnabled) {
        throw new SubsonicProtocolError(70, 'Music folder not found');
      }
      if (allowedLibraryIds !== null && allowedLibraryIds !== undefined) {
        if (!allowedLibraryIds.includes(lib.id)) {
          throw new SubsonicProtocolError(
            50,
            'User is not authorized for this library',
          );
        }
      }
      return { libraryId: lib.id };
    } catch (err) {
      if (err instanceof SubsonicProtocolError) {
        throw err;
      }
      throw new SubsonicProtocolError(70, 'Music folder not found');
    }
  }

  function assertTrackLibraryAllowed(
    track: Track,
    allowedLibraryIds: readonly string[] | null,
  ): void {
    if (
      allowedLibraryIds !== null &&
      !allowedLibraryIds.includes(track.libraryId)
    ) {
      throw new SubsonicProtocolError(
        50,
        'User is not authorized for this library',
      );
    }
  }

  function matchesAudioQualityFilter(
    track: Track,
    quality: AudioQualityFilter,
  ): boolean {
    const upperContainer = (track.container ?? '').toUpperCase();
    const isDsd =
      upperContainer === 'DSF' ||
      upperContainer === 'DFF' ||
      upperContainer === 'DSD';
    const isLossless =
      track.codec === 'flac' ||
      track.codec === 'wav' ||
      upperContainer === 'ALAC' ||
      upperContainer === 'APE' ||
      upperContainer === 'AIFF' ||
      upperContainer === 'WAVPACK' ||
      isDsd;
    if (quality === 'lossless') {
      return isLossless;
    }
    if (quality === 'hires') {
      return (
        isLossless &&
        ((track.sampleRateHz ?? 0) > 48000 ||
          (track.bitsPerSample ?? 0) >= 24 ||
          isDsd)
      );
    }
    return !isLossless;
  }

  function assertAlbumVisible(
    album: Album,
    allowedLibraryIds?: readonly string[] | null,
  ): void {
    if (
      repos.catalog.hasAnyTracksForAlbum(album.id) &&
      !repos.catalog.hasActiveEnabledTracksForAlbum(album.id)
    ) {
      throw new SubsonicProtocolError(70, 'Album not found');
    }
    if (
      allowedLibraryIds !== undefined &&
      allowedLibraryIds !== null &&
      !repos.catalog.hasActiveEnabledTracksForAlbum(album.id, allowedLibraryIds)
    ) {
      throw new SubsonicProtocolError(
        50,
        'User is not authorized for this library',
      );
    }
  }

  function assertArtistVisible(
    artistId: string,
    allowedLibraryIds?: readonly string[] | null,
  ): void {
    if (!repos.catalog.hasActiveEnabledTracksForArtist(artistId)) {
      throw new SubsonicProtocolError(70, 'Artist not found');
    }
    if (
      allowedLibraryIds !== undefined &&
      allowedLibraryIds !== null &&
      !repos.catalog.hasActiveEnabledTracksForArtist(
        artistId,
        allowedLibraryIds,
      )
    ) {
      throw new SubsonicProtocolError(
        50,
        'User is not authorized for this library',
      );
    }
  }

  function buildFavoriteMaps(userId: string): {
    trackStars: Map<string, string>;
    albumStars: Map<string, string>;
    artistStars: Map<string, string>;
  } {
    const favs = repos.favorites.listForUser(userId);
    const trackStars = new Map<string, string>();
    const albumStars = new Map<string, string>();
    const artistStars = new Map<string, string>();

    for (const fav of favs) {
      if (fav.entityType === 'track' && fav.trackId) {
        trackStars.set(fav.trackId, fav.createdAt);
      } else if (fav.entityType === 'album' && fav.albumId) {
        albumStars.set(fav.albumId, fav.createdAt);
      } else if (fav.entityType === 'artist' && fav.artistId) {
        artistStars.set(fav.artistId, fav.createdAt);
      }
    }

    return { trackStars, albumStars, artistStars };
  }

  function enrichTracksBatch(
    tracks: readonly Track[],
    trackStars: Map<string, string>,
  ): SubsonicChild[] {
    if (tracks.length === 0) {
      return [];
    }

    const trackIds = tracks.map((t) => t.id);
    const albumIds = tracks
      .map((t) => t.albumId)
      .filter((id): id is string => id !== null);

    const albumsById = repos.catalog.getAlbumsByIds(albumIds);
    const creditsByTrackId = repos.catalog.getTrackArtistsBatch(trackIds);
    const genresByTrackId = repos.catalog.getTrackGenresBatch(trackIds);

    const fallbackArtistIds: string[] = [];
    for (const t of tracks) {
      const credits = creditsByTrackId.get(t.id);
      if ((!credits || credits.length === 0) && t.primaryArtistId) {
        fallbackArtistIds.push(t.primaryArtistId);
      }
    }
    const fallbackArtistsById =
      repos.catalog.getArtistsByIds(fallbackArtistIds);

    return tracks.map((track) => {
      const album = track.albumId
        ? (albumsById.get(track.albumId) ?? null)
        : null;
      const credits = creditsByTrackId.get(track.id) ?? [];
      let artistName =
        credits.length > 0
          ? credits.map((c) => c.artistName).join(', ')
          : undefined;
      if (!artistName && track.primaryArtistId) {
        artistName = fallbackArtistsById.get(track.primaryArtistId)?.name;
      }
      const genres = genresByTrackId.get(track.id) ?? [];
      const genreName = genres[0]?.name;

      return mapTrackToSubsonicChild(track, {
        album,
        artistName,
        genreName,
        starredAt: trackStars.get(track.id),
      });
    });
  }

  function enrichAlbumsBatch(
    albums: readonly Album[],
    albumStars: Map<string, string>,
    trackStars?: Map<string, string>,
    includeSongs = false,
    libraryId?: string,
    allowedLibraryIds?: readonly string[] | null,
  ): SubsonicAlbumID3[] {
    if (albums.length === 0) {
      return [];
    }

    const albumIds = albums.map((a) => a.id);
    const albumCreditsByAlbum = repos.catalog.getAlbumArtistsBatch(albumIds);
    const allowedSet =
      allowedLibraryIds !== undefined && allowedLibraryIds !== null
        ? new Set(allowedLibraryIds)
        : null;

    const fallbackArtistIds: string[] = [];
    for (const album of albums) {
      const credits = albumCreditsByAlbum.get(album.id);
      if ((!credits || credits.length === 0) && album.albumArtistId) {
        fallbackArtistIds.push(album.albumArtistId);
      }
    }

    const fallbackArtistsById =
      repos.catalog.getArtistsByIds(fallbackArtistIds);

    if (!includeSongs && allowedSet === null) {
      const durationMap = repos.catalog.getAlbumDurationMap(
        albumIds,
        libraryId,
      );
      const missingCoverAlbumIds = albums
        .filter((a) => !a.coverArtPath)
        .map((a) => a.id);
      const fallbackCoverAlbumIds = repos.catalog.findAlbumsWithTrackCoverBatch(
        missingCoverAlbumIds,
        libraryId,
      );

      return albums.map((album) => {
        const summary = durationMap[album.id] ?? {
          trackCount: 0,
          durationMs: 0,
        };
        const albumCredits = albumCreditsByAlbum.get(album.id) ?? [];
        let artistName =
          albumCredits.length > 0
            ? albumCredits.map((c) => c.artistName).join(', ')
            : undefined;
        if (!artistName && album.albumArtistId) {
          artistName = fallbackArtistsById.get(album.albumArtistId)?.name;
        }

        return mapAlbumToSubsonic(album, {
          artistName,
          songCount: summary.trackCount,
          durationSeconds: Math.round(summary.durationMs / 1000),
          starredAt: albumStars.get(album.id),
          hasFallbackCoverArt: fallbackCoverAlbumIds.has(album.id),
        });
      });
    }

    const tracksByAlbum = repos.catalog.listActiveTracksForAlbumsBatch(
      albumIds,
      libraryId,
    );

    if (!includeSongs) {
      return albums.map((album) => {
        const rawTracks = tracksByAlbum.get(album.id) ?? [];
        const albumTracks = allowedSet
          ? rawTracks.filter((t) => allowedSet.has(t.libraryId))
          : rawTracks;
        const durationSeconds = Math.round(
          albumTracks.reduce((sum, t) => sum + t.durationMs, 0) / 1000,
        );
        const albumCredits = albumCreditsByAlbum.get(album.id) ?? [];
        let artistName =
          albumCredits.length > 0
            ? albumCredits.map((c) => c.artistName).join(', ')
            : undefined;
        if (!artistName && album.albumArtistId) {
          artistName = fallbackArtistsById.get(album.albumArtistId)?.name;
        }

        return mapAlbumToSubsonic(album, {
          artistName,
          songCount: albumTracks.length,
          durationSeconds,
          starredAt: albumStars.get(album.id),
          hasFallbackCoverArt:
            !album.coverArtPath &&
            albumTracks.some((t) => t.coverArtPath !== null),
        });
      });
    }

    const firstTrackIds: string[] = [];
    const allAlbumTracks: Track[] = [];
    const filteredTracksByAlbum = new Map<string, Track[]>();

    for (const album of albums) {
      const rawTracks = tracksByAlbum.get(album.id) ?? [];
      const albumTracks = allowedSet
        ? rawTracks.filter((t) => allowedSet.has(t.libraryId))
        : rawTracks;
      filteredTracksByAlbum.set(album.id, albumTracks);
      const firstTrack = albumTracks[0];
      if (firstTrack) {
        firstTrackIds.push(firstTrack.id);
      }
      allAlbumTracks.push(...albumTracks);
    }

    const firstTrackGenresById =
      repos.catalog.getTrackGenresBatch(firstTrackIds);

    let enrichedSongsByTrackId: Map<string, SubsonicChild> | undefined;
    if (trackStars && allAlbumTracks.length > 0) {
      const enrichedChildren = enrichTracksBatch(allAlbumTracks, trackStars);
      enrichedSongsByTrackId = new Map<string, SubsonicChild>();
      for (const child of enrichedChildren) {
        enrichedSongsByTrackId.set(child.id, child);
      }
    }

    return albums.map((album) => {
      const albumTracks = filteredTracksByAlbum.get(album.id) ?? [];
      const durationSeconds = Math.round(
        albumTracks.reduce((sum, t) => sum + t.durationMs, 0) / 1000,
      );

      const albumCredits = albumCreditsByAlbum.get(album.id) ?? [];
      let artistName =
        albumCredits.length > 0
          ? albumCredits.map((c) => c.artistName).join(', ')
          : undefined;
      if (!artistName && album.albumArtistId) {
        artistName = fallbackArtistsById.get(album.albumArtistId)?.name;
      }

      const firstTrack = albumTracks[0];
      const genreName = firstTrack
        ? firstTrackGenresById.get(firstTrack.id)?.[0]?.name
        : undefined;

      const songs = enrichedSongsByTrackId
        ? albumTracks
            .map((t) => enrichedSongsByTrackId.get(t.id))
            .filter((c): c is SubsonicChild => c !== undefined)
        : undefined;

      return mapAlbumToSubsonic(album, {
        artistName,
        songCount: albumTracks.length,
        durationSeconds,
        genreName,
        starredAt: albumStars.get(album.id),
        songs,
        hasFallbackCoverArt:
          !album.coverArtPath &&
          albumTracks.some((t) => t.coverArtPath !== null),
      });
    });
  }

  function enrichArtistsBatch(
    artists: readonly Artist[],
    artistStars: Map<string, string>,
    libraryId?: string,
    allowedLibraryIds?: readonly string[] | null,
  ): SubsonicArtistID3[] {
    if (artists.length === 0) {
      return [];
    }
    if (allowedLibraryIds !== undefined && allowedLibraryIds !== null) {
      return artists.map((artist) => {
        const artistAlbums = repos.catalog.listAlbumsForArtist(
          artist.id,
          libraryId,
          allowedLibraryIds,
        );
        const firstCoverAlbum = artistAlbums.find(
          (a) => a.coverArtPath !== null,
        );
        return mapArtistToSubsonic(artist, {
          albumCount: artistAlbums.length,
          starredAt: artistStars.get(artist.id),
          coverArtId: artist.imagePath ? artist.id : firstCoverAlbum?.id,
        });
      });
    }
    const summaries = repos.catalog.getArtistAlbumSummaryBatch(
      artists.map((a) => a.id),
      libraryId,
    );

    return artists.map((artist) => {
      const summary = summaries.get(artist.id);
      return mapArtistToSubsonic(artist, {
        albumCount: summary?.albumCount ?? 0,
        starredAt: artistStars.get(artist.id),
        coverArtId: artist.imagePath ? artist.id : summary?.coverArtId,
      });
    });
  }

  function buildAlbumListSorted(
    listType: string,
    params: SubsonicParamsDict,
    userId: string,
    albumStars: Map<string, string>,
    folderScope: SubsonicMusicFolderScope,
    offset: number,
    size: number,
    allowedLibraryIds?: readonly string[] | null,
  ): Album[] {
    const musicFolderId = folderScope.libraryId;
    const qualityFilter = folderScope.quality;
    if (listType === 'alphabeticalByName') {
      return repos.catalog.listAlbums({
        libraryId: musicFolderId,
        quality: qualityFilter,
        allowedLibraryIds,
        sortBy: 'alphabetical',
        limit: size,
        offset,
      });
    }

    if (listType === 'newest') {
      return repos.catalog.listAlbums({
        libraryId: musicFolderId,
        quality: qualityFilter,
        allowedLibraryIds,
        sortBy: 'recent',
        limit: size,
        offset,
      });
    }

    if (listType === 'byGenre') {
      const targetGenre = getRequiredParamString(params, 'genre').trim();
      return repos.catalog.listAlbums({
        genreId: targetGenre,
        libraryId: musicFolderId,
        quality: qualityFilter,
        allowedLibraryIds,
        sortBy: 'alphabetical',
        limit: size,
        offset,
      });
    }

    if (listType === 'starred') {
      const starredIds = Array.from(albumStars.keys());
      if (starredIds.length === 0) {
        return [];
      }
      const albumsById = repos.catalog.getAlbumsByIds(starredIds);
      const tracksByAlbum = repos.catalog.listActiveTracksForAlbumsBatch(
        starredIds,
        musicFolderId,
      );
      const allowedSet =
        allowedLibraryIds !== undefined && allowedLibraryIds !== null
          ? new Set(allowedLibraryIds)
          : null;
      const visible: Album[] = [];
      for (const id of starredIds) {
        const album = albumsById.get(id);
        if (!album) continue;
        const albumTracks = tracksByAlbum.get(album.id) ?? [];
        const hasVisibleTrack = albumTracks.some(
          (t) =>
            (!allowedSet || allowedSet.has(t.libraryId)) &&
            (!qualityFilter || matchesAudioQualityFilter(t, qualityFilter)),
        );
        if (hasVisibleTrack) {
          visible.push(album);
        } else if (
          !musicFolderId &&
          !qualityFilter &&
          !allowedSet &&
          !repos.catalog.hasAnyTracksForAlbum(album.id)
        ) {
          visible.push(album);
        }
      }
      return visible.slice(offset, offset + size);
    }

    if (listType === 'recent' || listType === 'frequent') {
      const history = repos.playHistory.listForUser(userId, 500);
      const tracksById = repos.catalog.getActiveEnabledTracksByIds(
        history.map((h) => h.trackId),
      );
      const albumScores = new Map<string, number>();
      for (const entry of history) {
        const track = tracksById.get(entry.trackId);
        if (!track || !track.albumId) {
          continue;
        }
        if (musicFolderId && track.libraryId !== musicFolderId) {
          continue;
        }
        if (
          allowedLibraryIds !== undefined &&
          allowedLibraryIds !== null &&
          !allowedLibraryIds.includes(track.libraryId)
        ) {
          continue;
        }
        if (qualityFilter && !matchesAudioQualityFilter(track, qualityFilter)) {
          continue;
        }
        if (listType === 'recent') {
          const ts = new Date(entry.playedAt).getTime();
          const prev = albumScores.get(track.albumId) ?? 0;
          if (ts > prev) {
            albumScores.set(track.albumId, ts);
          }
        } else {
          albumScores.set(
            track.albumId,
            (albumScores.get(track.albumId) ?? 0) + 1,
          );
        }
      }
      const sortedAlbumIds = Array.from(albumScores.entries())
        .sort((a, b) => b[1] - a[1])
        .map(([albumId]) => albumId)
        .slice(offset, offset + size);
      const albumsById = repos.catalog.getAlbumsByIds(sortedAlbumIds);
      return sortedAlbumIds
        .map((id) => albumsById.get(id))
        .filter((a): a is Album => a !== undefined);
    }

    if (listType === 'byYear') {
      const fromYear = getParamInt(params, 'fromYear', 0);
      const toYear = getParamInt(params, 'toYear', 9999);
      if (fromYear === toYear) {
        return repos.catalog.listAlbums({
          libraryId: musicFolderId,
          quality: qualityFilter,
          allowedLibraryIds,
          year: fromYear,
          sortBy: 'alphabetical',
          limit: size,
          offset,
        });
      }
      const minYear = Math.min(fromYear, toYear);
      const maxYear = Math.max(fromYear, toYear);
      const albums = repos.catalog.listAlbums({
        ...(musicFolderId ? { libraryId: musicFolderId } : {}),
        ...(qualityFilter ? { quality: qualityFilter } : {}),
        ...(allowedLibraryIds !== undefined ? { allowedLibraryIds } : {}),
      });
      return albums
        .filter(
          (a) =>
            a.releaseYear !== null &&
            a.releaseYear >= minYear &&
            a.releaseYear <= maxYear,
        )
        .sort((a, b) =>
          fromYear <= toYear
            ? (a.releaseYear ?? 0) - (b.releaseYear ?? 0)
            : (b.releaseYear ?? 0) - (a.releaseYear ?? 0),
        )
        .slice(offset, offset + size);
    }

    const albums = repos.catalog.listAlbums({
      ...(musicFolderId ? { libraryId: musicFolderId } : {}),
      ...(qualityFilter ? { quality: qualityFilter } : {}),
      ...(allowedLibraryIds !== undefined ? { allowedLibraryIds } : {}),
    });

    if (listType === 'alphabeticalByArtist') {
      const artistIds = albums
        .map((a) => a.albumArtistId)
        .filter((id): id is string => id !== null);
      const artistsById = repos.catalog.getArtistsByIds(artistIds);
      return [...albums]
        .sort((a, b) => {
          const artistA = a.albumArtistId
            ? (artistsById.get(a.albumArtistId)?.name ?? '')
            : '';
          const artistB = b.albumArtistId
            ? (artistsById.get(b.albumArtistId)?.name ?? '')
            : '';
          const cmp = artistA.localeCompare(artistB);
          return cmp !== 0
            ? cmp
            : a.normalizedTitle.localeCompare(b.normalizedTitle);
        })
        .slice(offset, offset + size);
    }

    if (listType === 'random') {
      return shuffleFisherYates(albums).slice(offset, offset + size);
    }

    throw new SubsonicProtocolError(
      10,
      `Unsupported album list type '${listType}'`,
    );
  }

  function resolveActiveTrackIdsOrdered(trackIds: readonly string[]): string[] {
    if (trackIds.length === 0) {
      return [];
    }
    const tracksById = repos.catalog.getActiveEnabledTracksByIds(trackIds);
    for (const trackId of trackIds) {
      if (!tracksById.has(trackId)) {
        throw new NotFoundError('Diesen Titel gibt es nicht mehr.');
      }
    }
    return [...trackIds];
  }

  function sendSubsonicSuccess(
    reply: FastifyReply,
    bodyFields: Record<string, unknown>,
    envelopeOptions: SubsonicEnvelopeOptions,
  ): FastifyReply {
    const payload = serializeSubsonicResponse(bodyFields, envelopeOptions);
    reply.header('Content-Type', payload.contentType);
    return reply.status(200).send(payload.body);
  }

  function sendSubsonicFailure(
    reply: FastifyReply,
    code: SubsonicErrorCode,
    message: string,
    envelopeOptions: SubsonicEnvelopeOptions,
  ): FastifyReply {
    const payload = serializeSubsonicError(code, message, envelopeOptions);
    reply.header('Content-Type', payload.contentType);
    return reply.status(200).send(payload.body);
  }

  async function handleSubsonicEndpoint(
    request: FastifyRequest<{ Params: { rawMethod: string } }>,
    reply: FastifyReply,
  ): Promise<FastifyReply> {
    const params = mergeSubsonicParams(request);
    const format = normalizeSubsonicFormat(getParamString(params, 'f'));
    const callback = getParamString(params, 'callback');
    const envelopeOptions: SubsonicEnvelopeOptions = {
      format,
      callback,
      serverName: config.APP_NAME,
      serverVersion: '1.2.0',
    };

    const rawMethod = request.params.rawMethod;
    const method = rawMethod.endsWith('.view')
      ? rawMethod.slice(0, -'.view'.length)
      : rawMethod;

    try {
      const user = authenticateSubsonic(request, params);
      const allowedLibraryIds = repos.users.getEffectiveAllowedLibraryIds(user);

      switch (method) {
        case 'ping': {
          return sendSubsonicSuccess(reply, {}, envelopeOptions);
        }

        case 'getLicense': {
          return sendSubsonicSuccess(
            reply,
            {
              license: {
                valid: true,
                email: `${user.username}@sonora.local`,
                licenseExpires: '2099-12-31T23:59:59.000Z',
              },
            },
            envelopeOptions,
          );
        }

        case 'getOpenSubsonicExtensions': {
          return sendSubsonicSuccess(
            reply,
            {
              openSubsonicExtensions: [
                { name: 'apiKeyAuthentication', versions: [1] },
                { name: 'formPost', versions: [1] },
                { name: 'audioEffectPresets', versions: [1] },
                { name: 'songLyrics', versions: [1] },
              ],
            },
            envelopeOptions,
          );
        }

        case 'getMusicFolders': {
          return sendSubsonicSuccess(
            reply,
            {
              musicFolders: {
                musicFolder: listSubsonicMusicFolders(allowedLibraryIds),
              },
            },
            envelopeOptions,
          );
        }

        case 'getIndexes': {
          const folderScope = resolveMusicFolderScope(
            params,
            allowedLibraryIds,
          );
          const { artistStars } = buildFavoriteMaps(user.id);
          const artists = repos.catalog.listArtists({
            ...(folderScope.libraryId
              ? { libraryId: folderScope.libraryId }
              : {}),
            ...(folderScope.quality ? { quality: folderScope.quality } : {}),
            ...(allowedLibraryIds !== null ? { allowedLibraryIds } : {}),
          });
          const mapped = enrichArtistsBatch(
            artists,
            artistStars,
            folderScope.libraryId,
            allowedLibraryIds,
          );
          const indexGroups = groupArtistsByIndex(mapped);

          return sendSubsonicSuccess(
            reply,
            {
              indexes: {
                ignoredArticles: IGNORED_ARTICLES,
                lastModified: Date.now(),
                index: indexGroups,
              },
            },
            envelopeOptions,
          );
        }

        case 'getMusicDirectory': {
          const rawDirId = getRequiredParamString(params, 'id');
          const { trackStars, albumStars } = buildFavoriteMaps(user.id);

          // 1. Subfolder cursor (`dir:<libraryId>:<base64url>`)
          const decodedSubdir = decodeSubsonicDirId(rawDirId);
          if (decodedSubdir) {
            if (
              allowedLibraryIds !== null &&
              !allowedLibraryIds.includes(decodedSubdir.libraryId)
            ) {
              throw new SubsonicProtocolError(
                50,
                'User is not authorized for this library',
              );
            }
            const browse = repos.catalog.browseFolder({
              libraryId: decodedSubdir.libraryId,
              path: decodedSubdir.relativePath,
              allowedLibraryIds,
            });
            const parentId =
              browse.parentPath === null
                ? decodedSubdir.libraryId
                : browse.parentPath === ''
                  ? decodedSubdir.libraryId
                  : encodeSubsonicDirId(
                      decodedSubdir.libraryId,
                      browse.parentPath,
                    );
            const currentName = browse.currentPath
              ? path.posix.basename(browse.currentPath)
              : (browse.selectedLibrary?.name ?? decodedSubdir.libraryId);
            const dirEntries: SubsonicDirectoryFolder[] =
              browse.directories.map((dir) => ({
                id: encodeSubsonicDirId(
                  decodedSubdir.libraryId,
                  dir.relativePath,
                ),
                parent: rawDirId,
                title: dir.name,
                isDir: true,
              }));
            const trackEntries = enrichTracksBatch(browse.tracks, trackStars);
            const children: SubsonicDirectoryEntry[] = [
              ...dirEntries,
              ...trackEntries,
            ];
            return sendSubsonicSuccess(
              reply,
              {
                directory: {
                  id: rawDirId,
                  parent: parentId,
                  name: currentName,
                  child: children,
                },
              },
              envelopeOptions,
            );
          }

          // 2. Enabled Library root or Virtual Quality folder (`musicFolder.id`)
          const enabledLibs = repos.libraries.listEnabledLibraries();
          let matchingLib: (typeof enabledLibs)[number] | undefined;
          if (/^\d+$/.test(rawDirId)) {
            const numericId = Number.parseInt(rawDirId, 10);
            const virtualFolder = VIRTUAL_QUALITY_FOLDERS.find(
              (vf) => vf.id === numericId,
            );
            if (virtualFolder) {
              const albums = repos.catalog.listAlbums({
                quality: virtualFolder.quality,
                allowedLibraryIds,
                sortBy: 'alphabetical',
              });
              const mappedAlbums = enrichAlbumsBatch(
                albums,
                albumStars,
                undefined,
                false,
                undefined,
                allowedLibraryIds,
              );
              const childDirs: SubsonicDirectoryFolder[] = mappedAlbums.map(
                (al) => ({
                  id: al.id,
                  parent: rawDirId,
                  title: al.name,
                  isDir: true,
                  ...(al.artist ? { artist: al.artist } : {}),
                  ...(al.coverArt ? { coverArt: al.coverArt } : {}),
                  created: al.created,
                }),
              );
              return sendSubsonicSuccess(
                reply,
                {
                  directory: {
                    id: rawDirId,
                    name: virtualFolder.name,
                    child: childDirs,
                  },
                },
                envelopeOptions,
              );
            }
            matchingLib =
              numericId >= 1 && numericId <= enabledLibs.length
                ? enabledLibs[numericId - 1]
                : undefined;
          } else {
            matchingLib = enabledLibs.find((lib) => lib.id === rawDirId);
          }
          if (matchingLib) {
            if (
              allowedLibraryIds !== null &&
              !allowedLibraryIds.includes(matchingLib.id)
            ) {
              throw new SubsonicProtocolError(
                50,
                'User is not authorized for this library',
              );
            }
            const browse = repos.catalog.browseFolder({
              libraryId: matchingLib.id,
              path: '',
              allowedLibraryIds,
            });
            const dirEntries: SubsonicDirectoryFolder[] =
              browse.directories.map((dir) => ({
                id: encodeSubsonicDirId(matchingLib.id, dir.relativePath),
                parent: rawDirId,
                title: dir.name,
                isDir: true,
              }));
            const trackEntries = enrichTracksBatch(browse.tracks, trackStars);
            return sendSubsonicSuccess(
              reply,
              {
                directory: {
                  id: rawDirId,
                  name: matchingLib.name,
                  child: [...dirEntries, ...trackEntries],
                },
              },
              envelopeOptions,
            );
          }

          const entityId = stripEntityPrefix(rawDirId);

          // 3. Artist directory -> album folders
          try {
            const artist = repos.catalog.getArtistById(entityId);
            assertArtistVisible(artist.id, allowedLibraryIds);
            const artistAlbums = repos.catalog.listAlbumsForArtist(
              artist.id,
              undefined,
              allowedLibraryIds,
            );
            const mappedAlbums = enrichAlbumsBatch(
              artistAlbums,
              albumStars,
              undefined,
              false,
              undefined,
              allowedLibraryIds,
            );
            const childDirs: SubsonicDirectoryFolder[] = mappedAlbums.map(
              (al) => ({
                id: al.id,
                parent: artist.id,
                title: al.name,
                isDir: true,
                ...(al.artist ? { artist: al.artist } : {}),
                ...(al.coverArt ? { coverArt: al.coverArt } : {}),
                created: al.created,
              }),
            );
            return sendSubsonicSuccess(
              reply,
              {
                directory: {
                  id: artist.id,
                  name: artist.name,
                  child: childDirs,
                },
              },
              envelopeOptions,
            );
          } catch (err) {
            if (
              err instanceof SubsonicProtocolError &&
              err.subsonicCode !== 70
            ) {
              throw err;
            }
          }

          // 4. Album directory -> tracks
          try {
            const album = repos.catalog.getAlbumById(entityId);
            assertAlbumVisible(album, allowedLibraryIds);
            const tracks = repos.catalog.listTracksForAlbum(
              album.id,
              undefined,
              allowedLibraryIds,
            );
            const childTracks = enrichTracksBatch(tracks, trackStars);
            return sendSubsonicSuccess(
              reply,
              {
                directory: {
                  id: album.id,
                  ...(album.albumArtistId
                    ? { parent: album.albumArtistId }
                    : {}),
                  name: album.title,
                  child: childTracks,
                },
              },
              envelopeOptions,
            );
          } catch (err) {
            if (
              err instanceof SubsonicProtocolError &&
              err.subsonicCode === 50
            ) {
              throw err;
            }
            throw new SubsonicProtocolError(70, 'Directory not found');
          }
        }

        case 'getArtists': {
          const folderScope = resolveMusicFolderScope(
            params,
            allowedLibraryIds,
          );
          const { artistStars } = buildFavoriteMaps(user.id);
          const allArtists = repos.catalog.listArtists({
            ...(folderScope.libraryId
              ? { libraryId: folderScope.libraryId }
              : {}),
            ...(folderScope.quality ? { quality: folderScope.quality } : {}),
            ...(allowedLibraryIds !== null ? { allowedLibraryIds } : {}),
          });
          const mapped = enrichArtistsBatch(
            allArtists,
            artistStars,
            folderScope.libraryId,
            allowedLibraryIds,
          );
          const indexGroups = groupArtistsByIndex(mapped);

          return sendSubsonicSuccess(
            reply,
            {
              artists: {
                ignoredArticles: IGNORED_ARTICLES,
                index: indexGroups,
              },
            },
            envelopeOptions,
          );
        }

        case 'getArtist': {
          const artistId = stripEntityPrefix(
            getRequiredParamString(params, 'id'),
          );
          const artist = repos.catalog.getArtistById(artistId);
          assertArtistVisible(artist.id, allowedLibraryIds);

          const { artistStars, albumStars } = buildFavoriteMaps(user.id);
          const artistDto = enrichArtistsBatch(
            [artist],
            artistStars,
            undefined,
            allowedLibraryIds,
          )[0];
          const albums = enrichAlbumsBatch(
            repos.catalog.listAlbumsForArtist(
              artist.id,
              undefined,
              allowedLibraryIds,
            ),
            albumStars,
            undefined,
            false,
            undefined,
            allowedLibraryIds,
          );

          return sendSubsonicSuccess(
            reply,
            {
              artist: {
                ...artistDto,
                album: albums,
              },
            },
            envelopeOptions,
          );
        }

        case 'getAlbum': {
          const albumId = stripEntityPrefix(
            getRequiredParamString(params, 'id'),
          );
          const album = repos.catalog.getAlbumById(albumId);
          assertAlbumVisible(album, allowedLibraryIds);

          const { albumStars, trackStars } = buildFavoriteMaps(user.id);
          const albumDto = enrichAlbumsBatch(
            [album],
            albumStars,
            trackStars,
            true,
            undefined,
            allowedLibraryIds,
          )[0];

          return sendSubsonicSuccess(
            reply,
            {
              album: albumDto,
            },
            envelopeOptions,
          );
        }

        case 'getSong': {
          const trackId = stripEntityPrefix(
            getRequiredParamString(params, 'id'),
          );
          const track = repos.catalog.getActiveEnabledTrackById(trackId);
          assertTrackLibraryAllowed(track, allowedLibraryIds);
          const { trackStars } = buildFavoriteMaps(user.id);
          const songDto = enrichTracksBatch([track], trackStars)[0];

          return sendSubsonicSuccess(
            reply,
            {
              song: songDto,
            },
            envelopeOptions,
          );
        }

        case 'getGenres': {
          const genres = repos.catalog.listGenresWithCounts(
            undefined,
            allowedLibraryIds,
          );
          const mappedGenres = genres.map((g) => ({
            ...(format === 'xml' ? { _value: g.name } : { value: g.name }),
            songCount: g.trackCount,
            albumCount: g.albumCount,
          }));

          return sendSubsonicSuccess(
            reply,
            {
              genres: {
                genre: mappedGenres,
              },
            },
            envelopeOptions,
          );
        }

        case 'getRandomSongs': {
          const size = Math.min(
            Math.max(getParamInt(params, 'size', 10), 1),
            500,
          );
          const genre = getParamString(params, 'genre')?.trim() || undefined;
          const fromYearRaw = getParamString(params, 'fromYear');
          const toYearRaw = getParamString(params, 'toYear');
          const fromYear =
            fromYearRaw !== undefined && fromYearRaw.trim() !== ''
              ? getParamInt(params, 'fromYear', 0)
              : undefined;
          const toYear =
            toYearRaw !== undefined && toYearRaw.trim() !== ''
              ? getParamInt(params, 'toYear', 9999)
              : undefined;
          const folderScope = resolveMusicFolderScope(
            params,
            allowedLibraryIds,
          );

          const tracks = repos.catalog.listRandomTracks({
            libraryId: folderScope.libraryId,
            quality: folderScope.quality,
            allowedLibraryIds,
            genre,
            fromYear,
            toYear,
            limit: size,
          });
          const { trackStars } = buildFavoriteMaps(user.id);
          return sendSubsonicSuccess(
            reply,
            {
              randomSongs: {
                song: enrichTracksBatch(tracks, trackStars),
              },
            },
            envelopeOptions,
          );
        }

        case 'getSongsByGenre': {
          const genre = getRequiredParamString(params, 'genre');
          const count = Math.min(
            Math.max(getParamInt(params, 'count', 10), 1),
            500,
          );
          const offset = Math.max(getParamInt(params, 'offset', 0), 0);
          const folderScope = resolveMusicFolderScope(
            params,
            allowedLibraryIds,
          );

          const tracks = repos.catalog.listActiveTracks({
            genreId: genre,
            libraryId: folderScope.libraryId,
            quality: folderScope.quality,
            allowedLibraryIds,
            limit: count,
            offset,
          });
          const { trackStars } = buildFavoriteMaps(user.id);
          return sendSubsonicSuccess(
            reply,
            {
              songsByGenre: {
                song: enrichTracksBatch(tracks, trackStars),
              },
            },
            envelopeOptions,
          );
        }

        case 'getAlbumList':
        case 'getAlbumList2': {
          const listType = getRequiredParamString(params, 'type');
          const size = Math.min(
            Math.max(getParamInt(params, 'size', 10), 1),
            500,
          );
          const offset = Math.max(getParamInt(params, 'offset', 0), 0);
          const folderScope = resolveMusicFolderScope(
            params,
            allowedLibraryIds,
          );

          const { albumStars } = buildFavoriteMaps(user.id);
          const pageAlbums = buildAlbumListSorted(
            listType,
            params,
            user.id,
            albumStars,
            folderScope,
            offset,
            size,
            allowedLibraryIds,
          );

          const sliced = enrichAlbumsBatch(
            pageAlbums,
            albumStars,
            undefined,
            false,
            folderScope.libraryId,
            allowedLibraryIds,
          );

          if (method === 'getAlbumList') {
            return sendSubsonicSuccess(
              reply,
              {
                albumList: {
                  album: sliced.map((a) => ({
                    ...a,
                    title: a.name,
                    isDir: true,
                  })),
                },
              },
              envelopeOptions,
            );
          }

          return sendSubsonicSuccess(
            reply,
            {
              albumList2: {
                album: sliced,
              },
            },
            envelopeOptions,
          );
        }

        case 'search2':
        case 'search3': {
          const rawQuery = (getParamString(params, 'query') ?? '')
            .replace(/^"+|"+$/g, '')
            .trim();
          const artistCount = Math.min(
            Math.max(getParamInt(params, 'artistCount', 20), 0),
            500,
          );
          const artistOffset = Math.max(
            getParamInt(params, 'artistOffset', 0),
            0,
          );
          const albumCount = Math.min(
            Math.max(getParamInt(params, 'albumCount', 20), 0),
            500,
          );
          const albumOffset = Math.max(
            getParamInt(params, 'albumOffset', 0),
            0,
          );
          const songCount = Math.min(
            Math.max(getParamInt(params, 'songCount', 20), 0),
            500,
          );
          const songOffset = Math.max(getParamInt(params, 'songOffset', 0), 0);
          const folderScope = resolveMusicFolderScope(
            params,
            allowedLibraryIds,
          );

          const { artistStars, albumStars, trackStars } = buildFavoriteMaps(
            user.id,
          );

          const matchedArtists =
            artistCount === 0
              ? []
              : rawQuery === ''
                ? repos.catalog.listArtists({
                    libraryId: folderScope.libraryId,
                    quality: folderScope.quality,
                    allowedLibraryIds,
                    limit: artistCount,
                    offset: artistOffset,
                  })
                : repos.catalog
                    .searchArtists(
                      rawQuery,
                      artistOffset + artistCount,
                      folderScope.libraryId,
                      allowedLibraryIds,
                      folderScope.quality,
                    )
                    .slice(artistOffset, artistOffset + artistCount);

          const matchedAlbums =
            albumCount === 0
              ? []
              : rawQuery === ''
                ? repos.catalog.listAlbums({
                    libraryId: folderScope.libraryId,
                    quality: folderScope.quality,
                    allowedLibraryIds,
                    limit: albumCount,
                    offset: albumOffset,
                  })
                : repos.catalog
                    .searchAlbums(
                      rawQuery,
                      albumOffset + albumCount,
                      folderScope.libraryId,
                      allowedLibraryIds,
                      folderScope.quality,
                    )
                    .slice(albumOffset, albumOffset + albumCount);

          const matchedSongs =
            songCount === 0
              ? []
              : rawQuery === ''
                ? repos.catalog.listActiveTracks({
                    libraryId: folderScope.libraryId,
                    quality: folderScope.quality,
                    allowedLibraryIds,
                    limit: songCount,
                    offset: songOffset,
                  })
                : repos.catalog
                    .searchTracks(
                      rawQuery,
                      songOffset + songCount,
                      folderScope.libraryId,
                      allowedLibraryIds,
                      folderScope.quality,
                    )
                    .slice(songOffset, songOffset + songCount);

          const resultPayload = {
            artist: enrichArtistsBatch(
              matchedArtists,
              artistStars,
              folderScope.libraryId,
              allowedLibraryIds,
            ),
            album: enrichAlbumsBatch(
              matchedAlbums,
              albumStars,
              undefined,
              false,
              folderScope.libraryId,
              allowedLibraryIds,
            ),
            song: enrichTracksBatch(matchedSongs, trackStars),
          };

          return sendSubsonicSuccess(
            reply,
            method === 'search2'
              ? { searchResult2: resultPayload }
              : { searchResult3: resultPayload },
            envelopeOptions,
          );
        }

        case 'getPlaylists': {
          const accessible = repos.playlists.listAccessibleForUser(user.id);
          const allTrackIds: string[] = [];
          const entriesByPlaylistId = new Map<string, string[]>();
          const ownerUsernameCache = new Map<string, string>();

          for (const pl of accessible) {
            if (!ownerUsernameCache.has(pl.ownerUserId)) {
              try {
                ownerUsernameCache.set(
                  pl.ownerUserId,
                  repos.users.getUserById(pl.ownerUserId).username,
                );
              } catch {
                ownerUsernameCache.set(pl.ownerUserId, 'unknown');
              }
            }
            const entries = repos.playlists.listEntries(pl.id);
            const tids = entries.map((e) => e.trackId);
            entriesByPlaylistId.set(pl.id, tids);
            allTrackIds.push(...tids);
          }

          const tracksById =
            repos.catalog.getActiveEnabledTracksByIds(allTrackIds);

          const mapped = accessible.map((pl) => {
            const tids = entriesByPlaylistId.get(pl.id) ?? [];
            let durationSeconds = 0;
            let visibleSongCount = 0;
            for (const tid of tids) {
              const track = tracksById.get(tid);
              if (track) {
                visibleSongCount += 1;
                durationSeconds += Math.round(track.durationMs / 1000);
              }
            }
            return mapPlaylistToSubsonic(pl, {
              ownerUsername:
                ownerUsernameCache.get(pl.ownerUserId) ?? 'unknown',
              songCount: visibleSongCount,
              durationSeconds,
            });
          });

          return sendSubsonicSuccess(
            reply,
            {
              playlists: {
                playlist: mapped,
              },
            },
            envelopeOptions,
          );
        }

        case 'getPlaylist': {
          const playlistId = getRequiredParamString(params, 'id');
          const playlist = repos.playlists.getPlaylistById(playlistId);
          if (playlist.ownerUserId !== user.id && !playlist.isPublic) {
            throw new SubsonicProtocolError(
              50,
              'Not authorized to view this private playlist',
            );
          }

          const { trackStars } = buildFavoriteMaps(user.id);
          const owner = repos.users.getUserById(playlist.ownerUserId);
          const rawEntries = repos.playlists.listEntries(playlist.id);
          const tracksById = repos.catalog.getActiveEnabledTracksByIds(
            rawEntries.map((e) => e.trackId),
          );
          const orderedTracks: Track[] = [];
          for (const entry of rawEntries) {
            const track = tracksById.get(entry.trackId);
            if (track) {
              orderedTracks.push(track);
            }
          }
          const childEntries = enrichTracksBatch(orderedTracks, trackStars);
          const totalDurationSeconds = childEntries.reduce(
            (sum, c) => sum + c.duration,
            0,
          );

          return sendSubsonicSuccess(
            reply,
            {
              playlist: mapPlaylistToSubsonic(playlist, {
                ownerUsername: owner.username,
                songCount: childEntries.length,
                durationSeconds: totalDurationSeconds,
                entries: childEntries,
              }),
            },
            envelopeOptions,
          );
        }

        case 'createPlaylist': {
          const existingPlaylistId = getParamString(
            params,
            'playlistId',
          )?.trim();
          const name = getParamString(params, 'name')?.trim();
          const songIds = getParamStringArray(params, 'songId').map(
            stripEntityPrefix,
          );

          let playlistId: string;
          if (existingPlaylistId) {
            const existing =
              repos.playlists.getPlaylistById(existingPlaylistId);
            if (existing.ownerUserId !== user.id && user.roleName !== 'admin') {
              throw new SubsonicProtocolError(
                50,
                'Not authorized to modify this playlist',
              );
            }
            if (name) {
              repos.playlists.updatePlaylist(existing.id, { name });
            }
            const currentEntries = repos.playlists.listEntries(existing.id);
            if (currentEntries.length > 0) {
              repos.playlists.removeEntriesBatch(
                existing.id,
                currentEntries.map((entry) => entry.id),
              );
            }
            playlistId = existing.id;
          } else {
            if (!name) {
              throw new SubsonicProtocolError(
                10,
                "Required parameter 'name' or 'playlistId' is missing",
              );
            }
            const created = repos.playlists.createPlaylist({
              ownerUserId: user.id,
              name,
              isPublic: false,
            });
            playlistId = created.id;
          }

          if (songIds.length > 0) {
            repos.playlists.addTracksBatch(
              playlistId,
              resolveActiveTrackIdsOrdered(songIds),
            );
          }

          const updatedPlaylist = repos.playlists.getPlaylistById(playlistId);
          const { trackStars } = buildFavoriteMaps(user.id);
          const rawEntries = repos.playlists.listEntries(playlistId);
          const tracksById = repos.catalog.getActiveEnabledTracksByIds(
            rawEntries.map((e) => e.trackId),
          );
          const orderedTracks = rawEntries
            .map((e) => tracksById.get(e.trackId))
            .filter((t): t is Track => t !== undefined);
          const entries = enrichTracksBatch(orderedTracks, trackStars);

          return sendSubsonicSuccess(
            reply,
            {
              playlist: mapPlaylistToSubsonic(updatedPlaylist, {
                ownerUsername: user.username,
                songCount: entries.length,
                durationSeconds: entries.reduce((s, e) => s + e.duration, 0),
                entries,
              }),
            },
            envelopeOptions,
          );
        }

        case 'updatePlaylist': {
          const playlistId = getRequiredParamString(params, 'playlistId');
          const playlist = repos.playlists.getPlaylistById(playlistId);
          if (playlist.ownerUserId !== user.id && user.roleName !== 'admin') {
            throw new SubsonicProtocolError(
              50,
              'Not authorized to update this playlist',
            );
          }

          const name = getParamString(params, 'name')?.trim();
          const comment = getParamString(params, 'comment');
          const publicRaw = getParamString(params, 'public');
          const isPublic =
            publicRaw !== undefined
              ? getParamBool(params, 'public', playlist.isPublic)
              : undefined;

          if (
            name !== undefined ||
            comment !== undefined ||
            isPublic !== undefined
          ) {
            repos.playlists.updatePlaylist(playlist.id, {
              name: name || undefined,
              description: comment,
              isPublic,
            });
          }

          const removeIndices = getParamStringArray(params, 'songIndexToRemove')
            .map((idx) => Number(idx))
            .filter((idx) => Number.isInteger(idx) && idx >= 0);

          if (removeIndices.length > 0) {
            const currentEntries = repos.playlists.listEntries(playlist.id);
            const entryIdsToRemove = removeIndices
              .map((removeIdx) => currentEntries[removeIdx]?.id)
              .filter((id): id is string => id !== undefined);
            if (entryIdsToRemove.length > 0) {
              repos.playlists.removeEntriesBatch(playlist.id, entryIdsToRemove);
            }
          }

          const songsToAdd = getParamStringArray(params, 'songIdToAdd').map(
            stripEntityPrefix,
          );
          if (songsToAdd.length > 0) {
            repos.playlists.addTracksBatch(
              playlist.id,
              resolveActiveTrackIdsOrdered(songsToAdd),
            );
          }

          return sendSubsonicSuccess(reply, {}, envelopeOptions);
        }

        case 'deletePlaylist': {
          const playlistId = getRequiredParamString(params, 'id');
          const playlist = repos.playlists.getPlaylistById(playlistId);
          if (playlist.ownerUserId !== user.id && user.roleName !== 'admin') {
            throw new SubsonicProtocolError(
              50,
              'Not authorized to delete this playlist',
            );
          }
          repos.playlists.deletePlaylist(playlist.id);
          return sendSubsonicSuccess(reply, {}, envelopeOptions);
        }

        case 'star':
        case 'unstar': {
          const isStar = method === 'star';
          const ids = getParamStringArray(params, 'id').map(stripEntityPrefix);
          const albumIds = getParamStringArray(params, 'albumId').map(
            stripEntityPrefix,
          );
          const artistIds = getParamStringArray(params, 'artistId').map(
            stripEntityPrefix,
          );

          if (
            ids.length === 0 &&
            albumIds.length === 0 &&
            artistIds.length === 0
          ) {
            throw new SubsonicProtocolError(
              10,
              "At least one of 'id', 'albumId', or 'artistId' must be provided",
            );
          }

          for (const rawId of ids) {
            let resolvedType: 'track' | 'album' | 'artist' = 'track';
            try {
              if (isStar) {
                repos.catalog.getActiveEnabledTrackById(rawId);
              } else {
                repos.catalog.getTrackById(rawId);
              }
              resolvedType = 'track';
            } catch {
              try {
                const album = repos.catalog.getAlbumById(rawId);
                if (isStar) {
                  assertAlbumVisible(album);
                }
                resolvedType = 'album';
              } catch {
                const artist = repos.catalog.getArtistById(rawId);
                if (isStar) {
                  assertArtistVisible(artist.id);
                }
                resolvedType = 'artist';
              }
            }

            if (isStar) {
              repos.favorites.star({
                userId: user.id,
                entityType: resolvedType,
                targetId: rawId,
              });
            } else {
              repos.favorites.unstar(user.id, resolvedType, rawId);
            }
          }

          for (const albumId of albumIds) {
            const album = repos.catalog.getAlbumById(albumId);
            if (isStar) {
              assertAlbumVisible(album);
              repos.favorites.star({
                userId: user.id,
                entityType: 'album',
                targetId: albumId,
              });
            } else {
              repos.favorites.unstar(user.id, 'album', albumId);
            }
          }

          for (const artistId of artistIds) {
            const artist = repos.catalog.getArtistById(artistId);
            if (isStar) {
              assertArtistVisible(artist.id);
              repos.favorites.star({
                userId: user.id,
                entityType: 'artist',
                targetId: artistId,
              });
            } else {
              repos.favorites.unstar(user.id, 'artist', artistId);
            }
          }

          return sendSubsonicSuccess(reply, {}, envelopeOptions);
        }

        case 'getStarred':
        case 'getStarred2': {
          const folderScope = resolveMusicFolderScope(
            params,
            allowedLibraryIds,
          );
          const { artistStars, albumStars, trackStars } = buildFavoriteMaps(
            user.id,
          );

          const allowedArtistIds =
            folderScope.libraryId || folderScope.quality
              ? new Set(
                  repos.catalog
                    .listArtists({
                      ...(folderScope.libraryId
                        ? { libraryId: folderScope.libraryId }
                        : {}),
                      ...(folderScope.quality
                        ? { quality: folderScope.quality }
                        : {}),
                      ...(allowedLibraryIds !== null
                        ? { allowedLibraryIds }
                        : {}),
                    })
                    .map((a) => a.id),
                )
              : null;

          const artistsMap = repos.catalog.getArtistsByIds(
            Array.from(artistStars.keys()),
          );
          const visibleArtists = Array.from(artistStars.keys())
            .map((id) => artistsMap.get(id))
            .filter(
              (a): a is Artist =>
                a !== undefined &&
                (allowedArtistIds
                  ? allowedArtistIds.has(a.id)
                  : repos.catalog.hasActiveEnabledTracksForArtist(
                      a.id,
                      allowedLibraryIds,
                    )),
            );

          const starredAlbumIds = Array.from(albumStars.keys());
          const albumsMap = repos.catalog.getAlbumsByIds(starredAlbumIds);
          const starredAlbumTracksByAlbum =
            repos.catalog.listActiveTracksForAlbumsBatch(
              starredAlbumIds,
              folderScope.libraryId,
            );
          const allowedSet =
            allowedLibraryIds !== null ? new Set(allowedLibraryIds) : null;
          const visibleAlbums = starredAlbumIds
            .map((id) => albumsMap.get(id))
            .filter((al): al is Album => {
              if (!al) return false;
              const albumTracks = starredAlbumTracksByAlbum.get(al.id) ?? [];
              const hasMatchingTrack = albumTracks.some(
                (t) =>
                  (!allowedSet || allowedSet.has(t.libraryId)) &&
                  (!folderScope.quality ||
                    matchesAudioQualityFilter(t, folderScope.quality)),
              );
              if (hasMatchingTrack) {
                return true;
              }
              return (
                !folderScope.libraryId &&
                !folderScope.quality &&
                !allowedSet &&
                !repos.catalog.hasAnyTracksForAlbum(al.id)
              );
            });

          const tracksMap = repos.catalog.getActiveEnabledTracksByIds(
            Array.from(trackStars.keys()),
          );
          const visibleTracks = Array.from(trackStars.keys())
            .map((id) => tracksMap.get(id))
            .filter(
              (t): t is Track =>
                t !== undefined &&
                (allowedLibraryIds === null ||
                  allowedLibraryIds.includes(t.libraryId)) &&
                (!folderScope.libraryId ||
                  t.libraryId === folderScope.libraryId) &&
                (!folderScope.quality ||
                  matchesAudioQualityFilter(t, folderScope.quality)),
            );

          const starredPayload = {
            artist: enrichArtistsBatch(
              visibleArtists,
              artistStars,
              folderScope.libraryId,
              allowedLibraryIds,
            ),
            album: enrichAlbumsBatch(
              visibleAlbums,
              albumStars,
              undefined,
              false,
              folderScope.libraryId,
              allowedLibraryIds,
            ),
            song: enrichTracksBatch(visibleTracks, trackStars),
          };

          return sendSubsonicSuccess(
            reply,
            method === 'getStarred'
              ? { starred: starredPayload }
              : { starred2: starredPayload },
            envelopeOptions,
          );
        }

        case 'setRating': {
          const trackId = stripEntityPrefix(
            getRequiredParamString(params, 'id'),
          );
          const track = repos.catalog.getActiveEnabledTrackById(trackId);
          assertTrackLibraryAllowed(track, allowedLibraryIds);
          const rating = getParamInt(params, 'rating', -1);
          if (rating < 0 || rating > 5) {
            throw new SubsonicProtocolError(
              10,
              'Parameter rating must be an integer between 0 and 5',
            );
          }
          repos.ratings.setTrackRating(
            user.id,
            trackId,
            rating === 0 ? null : rating,
          );
          return sendSubsonicSuccess(reply, {}, envelopeOptions);
        }

        case 'scrobble': {
          const ids = getParamStringArray(params, 'id').map(stripEntityPrefix);
          if (ids.length === 0) {
            throw new SubsonicProtocolError(
              10,
              "Required parameter 'id' is missing",
            );
          }
          const submission = getParamBool(params, 'submission', true);
          const clientName = getParamString(params, 'c') ?? 'OpenSubsonic';

          let anyEnqueued = false;
          for (const trackId of ids) {
            const track = repos.catalog.getActiveEnabledTrackById(trackId);
            assertTrackLibraryAllowed(track, allowedLibraryIds);
            const entry = repos.playHistory.recordPlay({
              userId: user.id,
              trackId: track.id,
              completed: submission,
              positionMs: submission ? track.durationMs : 0,
              clientName,
            });
            webhookDispatcher?.dispatch('track.play', {
              userId: user.id,
              trackId: track.id,
              title: track.title,
              completed: submission,
              positionMs: entry.positionMs,
              playedAt: entry.playedAt,
              clientName,
            });
            if (submission) {
              if (
                enqueueListenBrainzScrobbleIfEnabled({
                  userId: user.id,
                  trackId: track.id,
                  playedAtIso: entry.playedAt,
                  completed: true,
                  config,
                  repos,
                })
              ) {
                anyEnqueued = true;
              }
            } else {
              void submitListenBrainzPlayingNow({
                userId: user.id,
                trackId: track.id,
                config,
                repos,
              }).catch((err: unknown) => {
                request.log.warn(
                  { err, trackId: track.id },
                  'OpenSubsonic playing_now notification failed',
                );
              });
            }
          }
          if (anyEnqueued) {
            void flushScrobbleQueue({
              userId: user.id,
              config,
              repos,
              webhookDispatcher,
            }).catch((err: unknown) => {
              request.log.warn(
                { err, userId: user.id },
                'OpenSubsonic background scrobble flush failed',
              );
            });
          }

          return sendSubsonicSuccess(reply, {}, envelopeOptions);
        }

        case 'getLyrics': {
          const artistQuery = getParamString(params, 'artist')?.trim();
          const titleQuery = getParamString(params, 'title')?.trim();
          const searchTerm = [titleQuery, artistQuery]
            .filter((part): part is string => Boolean(part))
            .join(' ');
          if (!searchTerm) {
            return sendSubsonicSuccess(reply, { lyrics: {} }, envelopeOptions);
          }

          const ftsCandidates = repos.catalog.searchTracks(
            searchTerm,
            10,
            undefined,
            allowedLibraryIds,
          );
          const candidates =
            ftsCandidates.length > 0
              ? ftsCandidates
              : repos.catalog.listActiveTracks({
                  q: titleQuery || artistQuery,
                  allowedLibraryIds,
                  limit: 10,
                });

          const artistsById = repos.catalog.getArtistsByIds(
            candidates
              .map((t) => t.primaryArtistId)
              .filter((id): id is string => id !== null),
          );

          let matchedTrack: Track | undefined = candidates[0];
          if (artistQuery && titleQuery) {
            const normArtist = artistQuery.toLowerCase();
            const normTitle = titleQuery.toLowerCase();
            const exact = candidates.find((t) => {
              const aName = t.primaryArtistId
                ? (artistsById.get(t.primaryArtistId)?.name.toLowerCase() ?? '')
                : '';
              return (
                t.title.toLowerCase().includes(normTitle) &&
                aName.includes(normArtist)
              );
            });
            if (exact) {
              matchedTrack = exact;
            }
          }

          if (!matchedTrack) {
            return sendSubsonicSuccess(reply, { lyrics: {} }, envelopeOptions);
          }

          const resolved = await resolveTrackLyrics({
            trackId: matchedTrack.id,
            config,
            repos,
          });
          if (resolved.lines.length === 0) {
            return sendSubsonicSuccess(reply, { lyrics: {} }, envelopeOptions);
          }

          const artistName = matchedTrack.primaryArtistId
            ? (artistsById.get(matchedTrack.primaryArtistId)?.name ??
              artistQuery ??
              'Unknown Artist')
            : (artistQuery ?? 'Unknown Artist');
          const lyricsText = resolved.lines.map((l) => l.text).join('\n');

          return sendSubsonicSuccess(
            reply,
            {
              lyrics: {
                artist: artistName,
                title: matchedTrack.title,
                ...(format === 'xml'
                  ? { _value: lyricsText }
                  : { value: lyricsText }),
              },
            },
            envelopeOptions,
          );
        }

        case 'getLyricsBySongId': {
          const trackId = stripEntityPrefix(
            getRequiredParamString(params, 'id'),
          );
          const track = repos.catalog.getActiveEnabledTrackById(trackId);
          assertTrackLibraryAllowed(track, allowedLibraryIds);
          const artistName = track.primaryArtistId
            ? repos.catalog.getArtistById(track.primaryArtistId).name
            : 'Unknown Artist';
          const resolved = await resolveTrackLyrics({
            trackId: track.id,
            config,
            repos,
          });
          const isXml = envelopeOptions.format === 'xml';
          return sendSubsonicSuccess(
            reply,
            {
              lyricsList: {
                structuredLyrics:
                  resolved.lines.length > 0
                    ? [
                        {
                          displayArtist: artistName,
                          displayTitle: track.title,
                          lang: 'und',
                          synced: resolved.isSynced,
                          line: resolved.lines.map((l) => ({
                            ...(resolved.isSynced ? { start: l.timeMs } : {}),
                            ...(isXml ? { _value: l.text } : { value: l.text }),
                          })),
                        },
                      ]
                    : [],
              },
            },
            envelopeOptions,
          );
        }

        case 'getArtistInfo2': {
          const artistId = stripEntityPrefix(
            getRequiredParamString(params, 'id'),
          );
          const count = Math.min(
            Math.max(getParamInt(params, 'count', 20), 1),
            50,
          );
          const artist = repos.catalog.getArtistById(artistId);
          assertArtistVisible(artist.id, allowedLibraryIds);

          const { artistStars } = buildFavoriteMaps(user.id);
          const relatedArtists = repos.catalog
            .listRelatedArtistsByGenre(artist.id, count)
            .filter(
              (a) =>
                allowedLibraryIds === null ||
                repos.catalog.hasActiveEnabledTracksForArtist(
                  a.id,
                  allowedLibraryIds,
                ),
            );
          const similarDtos = enrichArtistsBatch(
            relatedArtists,
            artistStars,
            undefined,
            allowedLibraryIds,
          );

          return sendSubsonicSuccess(
            reply,
            {
              artistInfo2: {
                ...(artist.bio ? { biography: artist.bio } : {}),
                ...(artist.mbid ? { musicBrainzId: artist.mbid } : {}),
                similarArtist: similarDtos,
              },
            },
            envelopeOptions,
          );
        }

        case 'getAlbumInfo':
        case 'getAlbumInfo2': {
          const albumId = stripEntityPrefix(
            getRequiredParamString(params, 'id'),
          );
          const album = repos.catalog.getAlbumById(albumId);
          assertAlbumVisible(album, allowedLibraryIds);

          return sendSubsonicSuccess(
            reply,
            {
              albumInfo: {
                ...(album.mbid ? { musicBrainzId: album.mbid } : {}),
                notes: album.releaseYear
                  ? `${album.title} (${String(album.releaseYear)})`
                  : album.title,
              },
            },
            envelopeOptions,
          );
        }

        case 'getSimilarSongs':
        case 'getSimilarSongs2': {
          const entityId = stripEntityPrefix(
            getRequiredParamString(params, 'id'),
          );
          const count = Math.min(
            Math.max(getParamInt(params, 'count', 50), 1),
            100,
          );
          const { trackStars } = buildFavoriteMaps(user.id);

          let seedTrack: Track | null = null;
          let fallbackArtistId: string | null = null;
          try {
            seedTrack = repos.catalog.getActiveEnabledTrackById(entityId);
            assertTrackLibraryAllowed(seedTrack, allowedLibraryIds);
            fallbackArtistId = seedTrack.primaryArtistId;
          } catch (err) {
            if (
              err instanceof SubsonicProtocolError &&
              err.subsonicCode === 50
            ) {
              throw err;
            }
            const artist = repos.catalog.getArtistById(entityId);
            assertArtistVisible(artist.id, allowedLibraryIds);
            fallbackArtistId = artist.id;
            const artistTracks = repos.catalog.listTracksForArtist(
              artist.id,
              undefined,
              allowedLibraryIds,
            );
            seedTrack = artistTracks[0] ?? null;
          }

          let similarTracks: Track[] = [];
          if (seedTrack) {
            try {
              const res = repos.audioFeatures.findSimilarTracks(
                seedTrack.id,
                count,
              );
              similarTracks = res.items
                .map((item) => item.track)
                .filter(
                  (t) =>
                    allowedLibraryIds === null ||
                    allowedLibraryIds.includes(t.libraryId),
                );
            } catch {
              similarTracks = [];
            }

            if (similarTracks.length < count) {
              const existingIds = new Set<string>([
                seedTrack.id,
                ...similarTracks.map((t) => t.id),
              ]);
              const trackGenres = repos.catalog.getTrackGenres(seedTrack.id);
              const firstGenre = trackGenres[0]?.name;
              const fallbackTracks = firstGenre
                ? repos.catalog.listActiveTracks({
                    genreId: firstGenre,
                    allowedLibraryIds,
                    limit: count,
                  })
                : fallbackArtistId
                  ? repos.catalog
                      .listTopTracksForArtist(fallbackArtistId, count)
                      .filter(
                        (t) =>
                          allowedLibraryIds === null ||
                          allowedLibraryIds.includes(t.libraryId),
                      )
                  : repos.catalog.listRandomTracks({
                      allowedLibraryIds,
                      limit: count,
                    });

              for (const cand of fallbackTracks) {
                if (!existingIds.has(cand.id)) {
                  existingIds.add(cand.id);
                  similarTracks.push(cand);
                  if (similarTracks.length >= count) {
                    break;
                  }
                }
              }
            }
          }

          const mapped = enrichTracksBatch(
            similarTracks.slice(0, count),
            trackStars,
          );
          return sendSubsonicSuccess(
            reply,
            method === 'getSimilarSongs'
              ? { similarSongs: { song: mapped } }
              : { similarSongs2: { song: mapped } },
            envelopeOptions,
          );
        }

        case 'getTopSongs': {
          const artistName = getRequiredParamString(params, 'artist');
          const count = Math.min(
            Math.max(getParamInt(params, 'count', 50), 1),
            100,
          );
          const matches = repos.catalog.searchArtists(
            artistName,
            10,
            undefined,
            allowedLibraryIds,
          );
          const lower = artistName.trim().toLowerCase();
          const matchedArtist =
            matches.find((a) => a.name.toLowerCase() === lower) ?? matches[0];
          if (!matchedArtist) {
            return sendSubsonicSuccess(
              reply,
              { topSongs: { song: [] } },
              envelopeOptions,
            );
          }

          const tracks = repos.catalog
            .listTopTracksForArtist(matchedArtist.id, count)
            .filter(
              (t) =>
                allowedLibraryIds === null ||
                allowedLibraryIds.includes(t.libraryId),
            );
          const { trackStars } = buildFavoriteMaps(user.id);
          return sendSubsonicSuccess(
            reply,
            {
              topSongs: {
                song: enrichTracksBatch(tracks, trackStars),
              },
            },
            envelopeOptions,
          );
        }

        case 'getPlayQueue': {
          const state = repos.playbackState.getUserPlayQueue(user.id);
          if (state.queueTracks.length === 0 && !state.currentTrack) {
            return sendSubsonicSuccess(reply, {}, envelopeOptions);
          }
          const { trackStars } = buildFavoriteMaps(user.id);
          return sendSubsonicSuccess(
            reply,
            {
              playQueue: {
                ...(state.currentTrackId
                  ? { current: state.currentTrackId }
                  : {}),
                position: state.positionMs,
                username: user.username,
                changed: state.updatedAt,
                changedBy: state.updatedByClient ?? 'Sonora',
                entry: enrichTracksBatch(state.queueTracks, trackStars),
              },
            },
            envelopeOptions,
          );
        }

        case 'savePlayQueue': {
          const songIds = getParamStringArray(params, 'id').map(
            stripEntityPrefix,
          );
          const currentRaw = getParamString(params, 'current')?.trim();
          const currentTrackId = currentRaw
            ? stripEntityPrefix(currentRaw)
            : (songIds[0] ?? null);
          const position = Math.max(0, getParamInt(params, 'position', 0));
          const clientName = getParamString(params, 'c') ?? 'OpenSubsonic';

          repos.playbackState.saveUserPlayQueue({
            userId: user.id,
            currentTrackId,
            positionMs: position,
            queueTrackIds: songIds,
            clientName,
          });
          return sendSubsonicSuccess(reply, {}, envelopeOptions);
        }

        case 'startScan': {
          if (user.roleName !== 'admin') {
            throw new SubsonicProtocolError(
              50,
              'Only administrators can start a media library scan',
            );
          }
          if (!scanManager) {
            throw new SubsonicProtocolError(0, 'Scanner service unavailable');
          }
          const enabledLibs = repos.libraries.listEnabledLibraries();
          for (const lib of enabledLibs) {
            void triggerLibraryScanPipeline({
              libraryId: lib.id,
              triggeredByUserId: user.id,
              repos,
              scanManager,
              enrichmentManager,
              analysisManager,
              logger: request.log,
            }).catch((err: unknown) => {
              request.log.warn(
                { err, libraryId: lib.id },
                'OpenSubsonic startScan background scan failed',
              );
            });
          }
          const scanning = enabledLibs.some((lib) =>
            scanManager.isScanning(lib.id),
          );
          const count = repos.stats.countActiveTracks();
          return sendSubsonicSuccess(
            reply,
            { scanStatus: { scanning, count } },
            envelopeOptions,
          );
        }

        case 'getScanStatus': {
          const enabledLibs = repos.libraries.listEnabledLibraries();
          const scanning = scanManager
            ? enabledLibs.some((lib) => scanManager.isScanning(lib.id))
            : false;
          let count = repos.stats.countActiveTracks();
          if (scanning && scanManager) {
            let activeScanned = 0;
            for (const lib of enabledLibs) {
              const snap = scanManager.getProgress(lib.id);
              if (snap && snap.status === 'running') {
                activeScanned += snap.filesScanned;
              }
            }
            count = Math.max(count, activeScanned);
          }
          return sendSubsonicSuccess(
            reply,
            { scanStatus: { scanning, count } },
            envelopeOptions,
          );
        }

        case 'getUser': {
          const targetUsername =
            getParamString(params, 'username')?.trim() ?? user.username;
          if (targetUsername !== user.username && user.roleName !== 'admin') {
            throw new SubsonicProtocolError(
              50,
              'Not authorized to inspect other user profiles',
            );
          }
          const targetUser = repos.users.findUserByUsername(targetUsername);
          if (!targetUser) {
            throw new SubsonicProtocolError(70, 'Requested user not found');
          }

          const targetAllowedIds =
            repos.users.getEffectiveAllowedLibraryIds(targetUser);
          const targetFolders = listSubsonicMusicFolders(targetAllowedIds).map(
            (folder) => folder.id,
          );

          return sendSubsonicSuccess(
            reply,
            {
              user: mapUserToSubsonic(targetUser, targetFolders),
            },
            envelopeOptions,
          );
        }

        case 'stream': {
          const trackId = stripEntityPrefix(
            getRequiredParamString(params, 'id'),
          );
          const track = repos.catalog.getActiveEnabledTrackById(trackId);
          assertTrackLibraryAllowed(track, allowedLibraryIds);
          const library = repos.libraries.getLibraryById(track.libraryId);
          if (!library.isEnabled) {
            throw new SubsonicProtocolError(70, 'Track not found');
          }
          const safeFilePath = verifySafeLibraryFilePath(
            track.filePath,
            library.rootPath,
          );

          const rawFormatParam = (
            getParamString(params, 'format') ?? 'raw'
          ).trim();
          const rawFormat = rawFormatParam.toLowerCase();
          const maxBitRate = getOptionalIntInRange(
            params,
            ['maxBitRate', 'maxBitrate'],
            0,
            9216,
          );

          const explicitPreset = getParamString(params, 'preset')?.trim();
          const formatPresetMatch = /^preset[_:]([a-zA-Z0-9_:-]+)$/i.exec(
            rawFormatParam,
          );
          const requestedPreset =
            explicitPreset || formatPresetMatch?.[1] || undefined;

          const onFileMissing = (): never => {
            throw new SubsonicProtocolError(
              70,
              'Die Musikdatei ist nicht mehr da.',
            );
          };

          if (requestedPreset && effectRenderManager) {
            const renderFormat: RenderTrackFormat =
              rawFormat === 'opus' ||
              rawFormat === 'mp3' ||
              rawFormat === 'aac' ||
              rawFormat === 'flac' ||
              rawFormat === 'wav'
                ? rawFormat
                : 'mp3';
            const intensityRaw = getParamString(params, 'intensity');
            let intensity = 1;
            if (intensityRaw !== undefined && intensityRaw.trim() !== '') {
              const parsedIntensity = Number(intensityRaw);
              if (Number.isFinite(parsedIntensity)) {
                intensity =
                  parsedIntensity > 1
                    ? Math.min(1, Math.max(0, parsedIntensity / 100))
                    : Math.min(1, Math.max(0, parsedIntensity));
              }
            }

            return await serveTrackEffectRender({
              request,
              reply,
              track,
              safeFilePath,
              userId: user.id,
              presetParam: requestedPreset,
              format: renderFormat,
              bitrate:
                maxBitRate !== undefined && maxBitRate > 0
                  ? maxBitRate
                  : undefined,
              intensity,
              effectRenderManager,
              enrichmentManager,
              onFileMissing,
            });
          }

          return await serveTrackStream({
            request,
            reply,
            track,
            safeFilePath,
            requestedFormat: rawFormat,
            maxBitrate: maxBitRate,
            transcodeCache,
            transcodeSemaphore,
            ffmpegBinary,
            activeLiveTranscodes,
            enrichmentManager,
            onFileMissing,
          });
        }

        case 'download': {
          const trackId = stripEntityPrefix(
            getRequiredParamString(params, 'id'),
          );
          const track = repos.catalog.getActiveEnabledTrackById(trackId);
          assertTrackLibraryAllowed(track, allowedLibraryIds);
          const library = repos.libraries.getLibraryById(track.libraryId);
          if (!library.isEnabled) {
            throw new SubsonicProtocolError(70, 'Track not found');
          }
          const safeFilePath = verifySafeLibraryFilePath(
            track.filePath,
            library.rootPath,
          );

          const onFileMissing = (): never => {
            throw new SubsonicProtocolError(
              70,
              'Die Musikdatei ist nicht mehr da.',
            );
          };

          const requestedPreset = getParamString(params, 'preset')?.trim();
          if (requestedPreset && effectRenderManager) {
            const rawFormat = (
              getParamString(params, 'format') ?? 'mp3'
            ).toLowerCase();
            const renderFormat: RenderTrackFormat =
              rawFormat === 'opus' ||
              rawFormat === 'mp3' ||
              rawFormat === 'aac' ||
              rawFormat === 'flac' ||
              rawFormat === 'wav'
                ? rawFormat
                : 'mp3';
            const bitrate = getOptionalIntInRange(
              params,
              ['bitrate'],
              32,
              9216,
            );
            return await serveTrackEffectRender({
              request,
              reply,
              track,
              safeFilePath,
              userId: user.id,
              presetParam: requestedPreset,
              format: renderFormat,
              bitrate,
              download: true,
              effectRenderManager,
              enrichmentManager,
              onFileMissing,
            });
          }

          const contentType = resolveAudioContentType(
            track.codec,
            safeFilePath,
          );
          reply.header(
            'Content-Disposition',
            buildAttachmentContentDisposition(path.basename(safeFilePath)),
          );
          const etag = `"${track.fileHashSha256}-${String(track.fileSizeBytes)}"`;
          return await serveSeekableAudioFileAsync(
            request,
            reply,
            safeFilePath,
            contentType,
            etag,
            track.fileMtimeMs,
            onFileMissing,
          );
        }

        case 'getCoverArt': {
          const rawId = stripEntityPrefix(getRequiredParamString(params, 'id'));
          const requestedSize = getParamInt(params, 'size', 512);
          const sizeBucket: CoverSizeVariant =
            requestedSize <= 128
              ? '128'
              : requestedSize <= 256
                ? '256'
                : requestedSize <= 512
                  ? '512'
                  : 'original';

          return await serveCoverArtReply({
            request,
            reply,
            repos,
            coverCacheDir: config.COVER_CACHE_DIR,
            entityId: rawId,
            size: sizeBucket,
            allowedLibraryIds,
          });
        }

        default: {
          throw new SubsonicProtocolError(
            0,
            `Unknown or unsupported OpenSubsonic endpoint '${method}'`,
          );
        }
      }
    } catch (err) {
      if (err instanceof RangeNotSatisfiableError) {
        reply.header('Content-Range', `bytes */${String(err.totalSizeBytes)}`);
        return reply.status(416).send();
      }
      if (err instanceof SubsonicProtocolError) {
        return sendSubsonicFailure(
          reply,
          err.subsonicCode,
          err.message,
          envelopeOptions,
        );
      }
      if (err instanceof NotFoundError) {
        return sendSubsonicFailure(reply, 70, err.message, envelopeOptions);
      }
      if (err instanceof ForbiddenError) {
        return sendSubsonicFailure(reply, 50, err.message, envelopeOptions);
      }
      if (err instanceof SonoraError) {
        const mappedCode: SubsonicErrorCode =
          err.statusCode === 401
            ? 40
            : err.statusCode === 403
              ? 50
              : err.statusCode === 404
                ? 70
                : 0;
        return sendSubsonicFailure(
          reply,
          mappedCode,
          err.message,
          envelopeOptions,
        );
      }

      request.log.error({ err }, 'Unhandled error in OpenSubsonic endpoint');
      return sendSubsonicFailure(
        reply,
        0,
        'Internal server error',
        envelopeOptions,
      );
    }
  }

  app.get<{ Params: { rawMethod: string } }>(
    '/rest/:rawMethod',
    handleSubsonicEndpoint,
  );
  app.post<{ Params: { rawMethod: string } }>(
    '/rest/:rawMethod',
    handleSubsonicEndpoint,
  );
}
