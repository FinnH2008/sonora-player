import fs from 'node:fs';
import path from 'node:path';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { ForbiddenError, NotFoundError } from '@sonora/core';
import type { SonoraRepositories } from '@sonora/db';

/** The entity exists but has no picture, so no other lookup may take over. */
class NoCoverError extends NotFoundError {
  constructor() {
    super('Dafür gibt es kein Cover.');
  }
}

export type CoverSizeVariant = '128' | '256' | '512' | 'original';

export function resolveCoverVariantPath(
  coverCacheDir: string,
  originalFilename: string,
  size: CoverSizeVariant,
): { filePath: string; contentType: string } {
  let realCacheRoot: string;
  try {
    realCacheRoot = fs.realpathSync(coverCacheDir);
  } catch {
    throw new NotFoundError('Der Coverspeicher fehlt.');
  }

  const match = /^([0-9a-f]{64})-orig(\.[a-z0-9]+)$/i.exec(originalFilename);
  let targetFilename = originalFilename;

  if (match && size !== 'original') {
    const hash = match[1];
    const thumbSize = size === '128' || size === '256' ? '256' : '512';
    const candidateThumb = `${String(hash)}-${thumbSize}.jpg`;
    if (fs.existsSync(path.join(realCacheRoot, candidateThumb))) {
      targetFilename = candidateThumb;
    }
  }

  const candidateFull = path.resolve(realCacheRoot, targetFilename);
  let realFile: string;
  try {
    realFile = fs.realpathSync(candidateFull);
  } catch {
    throw new NotFoundError('Dieses Cover gibt es nicht mehr.');
  }

  const rel = path.relative(realCacheRoot, realFile);
  if (
    rel === '' ||
    rel === '..' ||
    rel.startsWith(`..${path.sep}`) ||
    path.isAbsolute(rel)
  ) {
    throw new ForbiddenError(
      'Dieses Cover liegt außerhalb des Coverspeichers.',
    );
  }

  const ext = path.extname(realFile).toLowerCase();
  const contentType =
    ext === '.png'
      ? 'image/png'
      : ext === '.webp'
        ? 'image/webp'
        : ext === '.gif'
          ? 'image/gif'
          : 'image/jpeg';

  return { filePath: realFile, contentType };
}

async function resolveCoverVariantPathAsync(
  coverCacheDir: string,
  originalFilename: string,
  size: CoverSizeVariant,
): Promise<{ filePath: string; contentType: string }> {
  let realCacheRoot: string;
  try {
    realCacheRoot = fs.realpathSync(coverCacheDir);
  } catch {
    throw new NotFoundError('Der Coverspeicher fehlt.');
  }

  const match = /^([0-9a-f]{64})-orig(\.[a-z0-9]+)$/i.exec(originalFilename);
  let targetFilename = originalFilename;

  if (match && size !== 'original') {
    const hash = match[1];
    const thumbSize = size === '128' || size === '256' ? '256' : '512';
    const candidateThumb = `${String(hash)}-${thumbSize}.jpg`;
    try {
      await fs.promises.access(path.join(realCacheRoot, candidateThumb));
      targetFilename = candidateThumb;
    } catch {
      // Fallback to originalFilename when resized variant does not exist
    }
  }

  const candidateFull = path.resolve(realCacheRoot, targetFilename);
  let realFile: string;
  try {
    realFile = fs.realpathSync(candidateFull);
  } catch {
    throw new NotFoundError('Dieses Cover gibt es nicht mehr.');
  }

  const rel = path.relative(realCacheRoot, realFile);
  if (
    rel === '' ||
    rel === '..' ||
    rel.startsWith(`..${path.sep}`) ||
    path.isAbsolute(rel)
  ) {
    throw new ForbiddenError(
      'Dieses Cover liegt außerhalb des Coverspeichers.',
    );
  }

  const ext = path.extname(realFile).toLowerCase();
  const contentType =
    ext === '.png'
      ? 'image/png'
      : ext === '.webp'
        ? 'image/webp'
        : ext === '.gif'
          ? 'image/gif'
          : 'image/jpeg';

  return { filePath: realFile, contentType };
}

export function resolveEntityCoverArtFilename(
  repos: SonoraRepositories,
  entityId: string,
  allowedLibraryIds?: readonly string[] | null,
): string {
  // 1. Try album ID
  try {
    const album = repos.catalog.getAlbumById(entityId);
    if (
      repos.catalog.hasAnyTracksForAlbum(album.id) &&
      !repos.catalog.hasActiveEnabledTracksForAlbum(album.id)
    ) {
      throw new NotFoundError('Dieses Album gibt es nicht mehr.');
    }
    if (
      allowedLibraryIds !== undefined &&
      allowedLibraryIds !== null &&
      !repos.catalog.hasActiveEnabledTracksForAlbum(album.id, allowedLibraryIds)
    ) {
      throw new ForbiddenError('Für diese Bibliothek hast du keinen Zugriff.');
    }
    const resolvedAlbumCover =
      album.coverArtPath ??
      repos.catalog.findFirstTrackCoverForAlbum(album.id, allowedLibraryIds);
    if (!resolvedAlbumCover) {
      throw new NoCoverError();
    }
    return resolvedAlbumCover;
  } catch (err) {
    if (err instanceof ForbiddenError || err instanceof NoCoverError) {
      throw err;
    }
  }

  // 2. Try track ID (with album fallback)
  try {
    const track = repos.catalog.getActiveEnabledTrackById(entityId);
    if (
      allowedLibraryIds !== undefined &&
      allowedLibraryIds !== null &&
      !allowedLibraryIds.includes(track.libraryId)
    ) {
      throw new ForbiddenError('Für diese Bibliothek hast du keinen Zugriff.');
    }
    let coverArtFilename = track.coverArtPath;
    if (!coverArtFilename && track.albumId) {
      const album = repos.catalog.getAlbumById(track.albumId);
      coverArtFilename =
        album.coverArtPath ??
        (album.title !== 'Unknown Album'
          ? repos.catalog.findFirstTrackCoverForAlbum(
              album.id,
              allowedLibraryIds,
            )
          : null);
    }
    if (!coverArtFilename) {
      throw new NoCoverError();
    }
    return coverArtFilename;
  } catch (err) {
    if (err instanceof ForbiddenError || err instanceof NoCoverError) {
      throw err;
    }
  }

  // 3. Try artist ID (artist.imagePath or artist's first album coverArtPath)
  try {
    const artist = repos.catalog.getArtistById(entityId);
    if (!repos.catalog.hasActiveEnabledTracksForArtist(artist.id)) {
      throw new NotFoundError('Diesen Künstler gibt es nicht mehr.');
    }
    if (
      allowedLibraryIds !== undefined &&
      allowedLibraryIds !== null &&
      !repos.catalog.hasActiveEnabledTracksForArtist(
        artist.id,
        allowedLibraryIds,
      )
    ) {
      throw new ForbiddenError('Für diese Bibliothek hast du keinen Zugriff.');
    }
    if (artist.imagePath) {
      return artist.imagePath;
    }
    const artistAlbums = repos.catalog.listAlbumsForArtist(
      artist.id,
      undefined,
      allowedLibraryIds,
    );
    const firstAlbumCover =
      artistAlbums.find((a) => a.coverArtPath !== null)?.coverArtPath ?? null;
    if (!firstAlbumCover) {
      throw new NoCoverError();
    }
    return firstAlbumCover;
  } catch (err) {
    if (err instanceof ForbiddenError || err instanceof NoCoverError) {
      throw err;
    }
  }

  throw new NotFoundError('Dieses Cover gibt es nicht mehr.');
}

export interface ServeCoverArtReplyOptions {
  request: FastifyRequest;
  reply: FastifyReply;
  repos: SonoraRepositories;
  coverCacheDir: string;
  entityId: string;
  size: CoverSizeVariant;
  cacheControl?: string;
  allowedLibraryIds?: readonly string[] | null | undefined;
}

export async function serveCoverArtReply(
  options: ServeCoverArtReplyOptions,
): Promise<FastifyReply> {
  const {
    request,
    reply,
    repos,
    coverCacheDir,
    entityId,
    size,
    cacheControl = 'private, max-age=86400',
    allowedLibraryIds,
  } = options;

  const coverArtFilename = resolveEntityCoverArtFilename(
    repos,
    entityId,
    allowedLibraryIds,
  );
  const { filePath, contentType } = await resolveCoverVariantPathAsync(
    coverCacheDir,
    coverArtFilename,
    size,
  );

  let stat: fs.Stats;
  try {
    stat = await fs.promises.stat(filePath);
  } catch {
    throw new NotFoundError('Dieses Cover gibt es nicht mehr.');
  }
  if (!stat.isFile()) {
    throw new NotFoundError('Dieses Cover gibt es nicht mehr.');
  }

  const etag = `"cov-${path.basename(filePath)}-${String(stat.size)}"`;
  reply.header('ETag', etag);
  reply.header('Cache-Control', cacheControl);

  const ifNoneMatch = request.headers['if-none-match'];
  if (typeof ifNoneMatch === 'string') {
    const candidates = ifNoneMatch.split(',').map((s) => s.trim());
    if (candidates.includes(etag) || candidates.includes('*')) {
      return reply.status(304).send();
    }
  }

  reply.header('Content-Type', contentType);
  reply.header('Content-Length', String(stat.size));

  if (request.method === 'HEAD') {
    return reply.status(200).send();
  }

  return reply.status(200).send(fs.createReadStream(filePath));
}
