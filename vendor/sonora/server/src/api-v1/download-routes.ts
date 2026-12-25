import fs from 'node:fs';
import path from 'node:path';
import {
  ForbiddenError,
  NotFoundError,
  RateLimitError,
  type Track,
  ValidationError,
} from '@sonora/core';
import { resolveAudioContentType } from '../stream.js';
import {
  buildContentDispositionAttachment,
  createStreamingZipArchive,
  MAX_ZIP_FILES,
  sanitizeArchiveFilename,
  type ZipFileEntry,
} from '../zip-stream.js';
import {
  type ApiV1RouteContext,
  assertTrackLibraryAccess,
  resolveAllowedLibraries,
} from './shared.js';

const MAX_CONCURRENT_ZIP_DOWNLOADS = 4;

async function verifySafeLibraryFilePathAsync(
  filePath: string,
  libraryRootPath: string,
): Promise<string> {
  let realLibraryRoot: string;
  try {
    realLibraryRoot = await fs.promises.realpath(libraryRootPath);
  } catch {
    throw new ForbiddenError('Bibliotheks-Stammverzeichnis nicht zugänglich');
  }
  const candidate = path.isAbsolute(filePath)
    ? filePath
    : path.resolve(realLibraryRoot, filePath);
  let realFile: string;
  try {
    realFile = await fs.promises.realpath(candidate);
  } catch {
    throw new NotFoundError('Audiodatei auf dem Datenträger nicht gefunden');
  }
  const rel = path.relative(realLibraryRoot, realFile);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new ForbiddenError('Dateipfad liegt außerhalb der Bibliothek');
  }
  return realFile;
}

async function buildUniqueArchiveEntriesAsync(
  repos: ApiV1RouteContext['repos'],
  tracks: readonly Track[],
  allowedLibraryIds: string[] | null,
): Promise<ZipFileEntry[]> {
  if (tracks.length > MAX_ZIP_FILES) {
    throw new ValidationError(
      `Maximal ${String(MAX_ZIP_FILES)} Dateien pro ZIP-Download erlaubt`,
    );
  }

  const entries: ZipFileEntry[] = [];
  const usedNames = new Set<string>();
  const libraryRoots = new Map<string, string>();

  for (let idx = 0; idx < tracks.length; idx += 1) {
    const track = tracks[idx];
    if (!track) continue;
    assertTrackLibraryAccess(allowedLibraryIds, track.libraryId);

    let rootPath = libraryRoots.get(track.libraryId);
    if (!rootPath) {
      const lib = repos.libraries.getLibraryById(track.libraryId);
      rootPath = lib.rootPath;
      libraryRoots.set(track.libraryId, rootPath);
    }

    let safePath: string;
    let stat: fs.Stats;
    try {
      safePath = await verifySafeLibraryFilePathAsync(track.filePath, rootPath);
      stat = await fs.promises.stat(safePath);
      if (!stat.isFile()) continue;
    } catch {
      continue;
    }

    const ext = path.extname(safePath) || '.flac';
    const trackNum = track.trackNumber
      ? String(track.trackNumber).padStart(2, '0')
      : String(idx + 1).padStart(2, '0');
    const baseName = sanitizeArchiveFilename(`${trackNum} - ${track.title}`);
    let candidate = `${baseName}${ext}`;
    let dupCounter = 2;
    while (usedNames.has(candidate.toLowerCase())) {
      candidate = `${baseName} (${String(dupCounter)})${ext}`;
      dupCounter += 1;
    }
    usedNames.add(candidate.toLowerCase());

    entries.push({
      archiveName: candidate,
      filePath: safePath,
      sizeBytes: stat.size,
      mtime: stat.mtime,
    });
  }

  return entries;
}

export function registerDownloadRoutes(ctx: ApiV1RouteContext): void {
  const { app, repos, authenticateRequest, requireAuth } = ctx;
  let activeZipDownloads = 0;

  function acquireZipSlot(onDone: { released?: boolean }): () => void {
    if (activeZipDownloads >= MAX_CONCURRENT_ZIP_DOWNLOADS) {
      throw new RateLimitError(
        'Zu viele gleichzeitige ZIP-Downloads aktiv — bitte einen Moment warten.',
      );
    }
    activeZipDownloads += 1;
    return () => {
      if (onDone.released) return;
      onDone.released = true;
      activeZipDownloads = Math.max(0, activeZipDownloads - 1);
    };
  }

  app.get<{ Params: { id: string } }>(
    '/api/v1/tracks/:id/download',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const allowedLibraryIds = resolveAllowedLibraries(repos, authCtx.user);
      const track = repos.catalog.getActiveEnabledTrackById(request.params.id);
      assertTrackLibraryAccess(allowedLibraryIds, track.libraryId);

      const library = repos.libraries.getLibraryById(track.libraryId);
      const safePath = await verifySafeLibraryFilePathAsync(
        track.filePath,
        library.rootPath,
      );
      let stat: fs.Stats;
      try {
        stat = await fs.promises.stat(safePath);
      } catch {
        throw new NotFoundError(
          'Audiodatei auf dem Datenträger nicht gefunden',
        );
      }
      if (!stat.isFile()) {
        throw new NotFoundError(
          'Audiodatei auf dem Datenträger nicht gefunden',
        );
      }
      const ext = path.extname(safePath) || '.flac';
      const prefix = track.trackNumber
        ? `${String(track.trackNumber).padStart(2, '0')} - `
        : '';
      const filename = `${prefix}${track.title}${ext}`;
      const mimeType = resolveAudioContentType(track.codec, safePath);

      reply.header('Content-Type', mimeType);
      reply.header('Content-Length', String(stat.size));
      reply.header(
        'Content-Disposition',
        buildContentDispositionAttachment(filename),
      );
      reply.header('X-Content-Type-Options', 'nosniff');
      reply.header('Cache-Control', 'private, no-store');

      return reply.send(fs.createReadStream(safePath));
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/v1/albums/:id/download',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const allowedLibraryIds = resolveAllowedLibraries(repos, authCtx.user);
      const album = repos.catalog.getAlbumById(request.params.id);
      const allAlbumTracks = repos.catalog.listActiveTracks({
        albumId: album.id,
        limit: MAX_ZIP_FILES + 1,
        offset: 0,
      });
      if (allAlbumTracks.length === 0) {
        throw new NotFoundError('Album enthält keine verfügbaren Titel');
      }
      const tracks =
        allowedLibraryIds === null
          ? allAlbumTracks
          : allAlbumTracks.filter((t) =>
              allowedLibraryIds.includes(t.libraryId),
            );
      if (tracks.length === 0) {
        throw new ForbiddenError('Kein Zugriff auf dieses Album');
      }

      const slotState = { released: false };
      const releaseSlot = acquireZipSlot(slotState);
      try {
        const entries = await buildUniqueArchiveEntriesAsync(
          repos,
          tracks,
          allowedLibraryIds,
        );
        const zipStream = createStreamingZipArchive(entries);
        zipStream.once('close', releaseSlot);
        zipStream.once('end', releaseSlot);
        zipStream.once('error', releaseSlot);

        const filename = `${sanitizeArchiveFilename(album.title)}.zip`;
        reply.header('Content-Type', 'application/zip');
        reply.header(
          'Content-Disposition',
          buildContentDispositionAttachment(filename),
        );
        reply.header('X-Content-Type-Options', 'nosniff');
        reply.header('Cache-Control', 'private, no-store');

        return reply.send(zipStream);
      } catch (err) {
        releaseSlot();
        throw err;
      }
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/v1/playlists/:id/download',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const allowedLibraryIds = resolveAllowedLibraries(repos, authCtx.user);
      const playlist = repos.playlists.getPlaylistById(request.params.id);
      if (
        !playlist.isPublic &&
        playlist.ownerUserId !== authCtx.user.id &&
        authCtx.user.roleName !== 'admin'
      ) {
        throw new ForbiddenError('Kein Zugriff auf diese Playlist');
      }

      const rawEntries = repos.playlists.listEntries(playlist.id);
      if (rawEntries.length > MAX_ZIP_FILES) {
        throw new ValidationError(
          `Maximal ${String(MAX_ZIP_FILES)} Dateien pro ZIP-Download erlaubt`,
        );
      }
      const tracksById = repos.catalog.getActiveEnabledTracksByIds(
        rawEntries.map((entry) => entry.trackId),
      );
      const tracks: Track[] = [];
      for (const entry of rawEntries) {
        const track = tracksById.get(entry.trackId);
        if (
          track &&
          (allowedLibraryIds === null ||
            allowedLibraryIds.includes(track.libraryId))
        ) {
          tracks.push(track);
        }
      }
      if (
        rawEntries.length > 0 &&
        tracks.length === 0 &&
        allowedLibraryIds !== null
      ) {
        throw new ForbiddenError('Kein Zugriff auf die Titel dieser Playlist');
      }

      const slotState = { released: false };
      const releaseSlot = acquireZipSlot(slotState);
      try {
        const entries = await buildUniqueArchiveEntriesAsync(
          repos,
          tracks,
          allowedLibraryIds,
        );
        const zipStream = createStreamingZipArchive(entries);
        zipStream.once('close', releaseSlot);
        zipStream.once('end', releaseSlot);
        zipStream.once('error', releaseSlot);

        const filename = `${sanitizeArchiveFilename(playlist.name)}.zip`;
        reply.header('Content-Type', 'application/zip');
        reply.header(
          'Content-Disposition',
          buildContentDispositionAttachment(filename),
        );
        reply.header('X-Content-Type-Options', 'nosniff');
        reply.header('Cache-Control', 'private, no-store');

        return reply.send(zipStream);
      } catch (err) {
        releaseSlot();
        throw err;
      }
    },
  );
}
