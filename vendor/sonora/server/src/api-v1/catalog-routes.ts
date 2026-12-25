import { z } from 'zod';
import {
  AlbumsListQuerySchema,
  ArtistsListQuerySchema,
  BatchTrackFeaturesRequestSchema,
  buildOpenApiV1Spec,
  decodePaginationCursor,
  encodePaginationCursor,
  FolderBrowseQuerySchema,
  ForbiddenError,
  GenresListQuerySchema,
  NotFoundError,
  type PaginatedResponse,
  SearchQuerySchema,
  SimilarTracksQuerySchema,
  type TrackAudioFeatures,
  TrackLyricsQuerySchema,
  TracksListQuerySchema,
  UpdateAlbumMetadataRequestSchema,
  UpdateArtistMetadataRequestSchema,
  UpdateTrackMetadataRequestSchema,
  ValidationError,
} from '@sonora/core';
import { serveCoverArtReply } from '../cover-http.js';
import { resolveTrackLyrics } from '../lyrics.js';
import {
  type ApiV1RouteContext,
  assertTrackLibraryAccess,
  resolveAllowedLibraries,
} from './shared.js';

function parseSqlOffsetCursor(cursor: string | undefined): number {
  if (!cursor) {
    return 0;
  }
  const decoded = decodePaginationCursor(cursor);
  if (decoded.sortKey !== 'offset') {
    throw new ValidationError(
      'Diese Liste lässt sich so nicht weiterblättern. Lade sie bitte neu.',
    );
  }
  const offset = Number(decoded.id);
  if (!Number.isInteger(offset) || offset < 0) {
    throw new ValidationError(
      'Diese Liste lässt sich so nicht weiterblättern. Lade sie bitte neu.',
    );
  }
  return offset;
}

function buildOffsetPaginatedResult<T>(
  rowsWithLookahead: T[],
  offset: number,
  limit: number,
): PaginatedResponse<T> {
  const hasMore = rowsWithLookahead.length > limit;
  const items = hasMore ? rowsWithLookahead.slice(0, limit) : rowsWithLookahead;
  const nextCursor = hasMore
    ? encodePaginationCursor({
        sortKey: 'offset',
        id: String(offset + limit),
      })
    : null;
  return {
    items,
    nextCursor,
  };
}

export function registerCatalogAndCoverRoutes(ctx: ApiV1RouteContext): void {
  const {
    app,
    config,
    repos,
    authenticateRequest,
    requireAuth,
    requireAdmin,
    scanManager,
    enrichmentManager,
    analysisManager,
    ensureCatalogAnalyzedIfIdle,
  } = ctx;

  const inFlightTrackAnalyses = new Map<string, Promise<TrackAudioFeatures>>();

  async function analyzeTrackDeduped(
    trackId: string,
  ): Promise<TrackAudioFeatures> {
    const existing = inFlightTrackAnalyses.get(trackId);
    if (existing) {
      return existing;
    }
    const promise = analysisManager.analyzeTrackById(trackId).finally(() => {
      inFlightTrackAnalyses.delete(trackId);
    });
    inFlightTrackAnalyses.set(trackId, promise);
    return promise;
  }

  // Public OpenAPI 3.1.0 Specification
  app.get('/api/v1/openapi.json', async (_request, reply) => {
    const spec = buildOpenApiV1Spec(config.APP_NAME);
    return reply.status(200).send(spec);
  });

  // Enabled Libraries & Relative Folder Browsing (Plex-parity multi-library view)
  app.get(
    '/api/v1/libraries',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const allowedLibraryIds = resolveAllowedLibraries(repos, authCtx.user);
      const libraries =
        repos.libraries.listPublicLibrarySummaries(allowedLibraryIds);
      return reply.status(200).send({ libraries });
    },
  );

  app.get(
    '/api/v1/library/ingest-status',
    { preHandler: requireAuth },
    async (_request, reply) => {
      const enrichmentStatus =
        enrichmentManager?.getStatus() ?? repos.catalog.getEnrichmentStats();
      const scanRunning = repos.libraries
        .listLibraries()
        .some((lib) => scanManager.isScanning(lib.id));
      return reply.status(200).send({
        ...enrichmentStatus,
        scanRunning,
      });
    },
  );

  app.get(
    '/api/v1/folders',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const parsed = FolderBrowseQuerySchema.safeParse(request.query ?? {});
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const allowedLibraryIds = resolveAllowedLibraries(
        repos,
        authCtx.user,
        parsed.data.libraryId,
      );
      const result = repos.catalog.browseFolder({
        libraryId: parsed.data.libraryId,
        path: parsed.data.path,
        allowedLibraryIds,
      });
      return reply.status(200).send(result);
    },
  );

  // Catalog: Artists (SQL-filtered & sorted with SQL offset cursor pagination)
  app.get(
    '/api/v1/artists',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const parsed = ArtistsListQuerySchema.safeParse(request.query ?? {});
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const allowedLibraryIds = resolveAllowedLibraries(
        repos,
        authCtx.user,
        parsed.data.libraryId,
      );
      const offset = parseSqlOffsetCursor(parsed.data.cursor);
      const limit = parsed.data.limit;
      const rows = repos.catalog.listArtists({
        libraryId: parsed.data.libraryId,
        allowedLibraryIds,
        codec: parsed.data.codec,
        quality: parsed.data.quality,
        q: parsed.data.q,
        sortBy: parsed.data.sortBy,
        limit: limit + 1,
        offset,
      });

      return reply
        .status(200)
        .send(buildOffsetPaginatedResult(rows, offset, limit));
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/v1/artists/:id',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const allowedLibraryIds = resolveAllowedLibraries(repos, authCtx.user);
      const artist = repos.catalog.getArtistById(request.params.id);
      if (!repos.catalog.hasActiveEnabledTracksForArtist(artist.id)) {
        throw new NotFoundError('Diesen Künstler gibt es nicht mehr.');
      }
      if (
        allowedLibraryIds !== null &&
        !repos.catalog.hasActiveEnabledTracksForArtist(
          artist.id,
          allowedLibraryIds,
        )
      ) {
        throw new ForbiddenError(
          'Für diese Bibliothek hast du keinen Zugriff.',
        );
      }
      const albums = repos.catalog.listAlbumsForArtist(
        artist.id,
        undefined,
        allowedLibraryIds,
      );
      const tracks = repos.catalog.listTracksForArtist(
        artist.id,
        undefined,
        allowedLibraryIds,
      );

      return reply.status(200).send({
        artist,
        albums,
        tracks,
      });
    },
  );

  const SimilarArtistsQuerySchema = z.object({
    limit: z.coerce.number().int().min(1).max(50).optional().default(12),
  });

  app.get<{ Params: { id: string } }>(
    '/api/v1/artists/:id/similar',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const allowedLibraryIds = resolveAllowedLibraries(repos, authCtx.user);
      const parsedQuery = SimilarArtistsQuerySchema.safeParse(
        request.query ?? {},
      );
      if (!parsedQuery.success) {
        throw new ValidationError(
          parsedQuery.error.issues.map((i) => i.message).join('; '),
        );
      }

      const artist = repos.catalog.getArtistById(request.params.id);
      if (!repos.catalog.hasActiveEnabledTracksForArtist(artist.id)) {
        throw new NotFoundError('Diesen Künstler gibt es nicht mehr.');
      }
      if (
        allowedLibraryIds !== null &&
        !repos.catalog.hasActiveEnabledTracksForArtist(
          artist.id,
          allowedLibraryIds,
        )
      ) {
        throw new ForbiddenError(
          'Für diese Bibliothek hast du keinen Zugriff.',
        );
      }

      ensureCatalogAnalyzedIfIdle();

      const similar = repos.radio.findSimilarArtists(
        artist.id,
        parsedQuery.data.limit,
        allowedLibraryIds,
      );
      return reply.status(200).send(similar);
    },
  );

  app.patch<{ Params: { id: string } }>(
    '/api/v1/artists/:id/metadata',
    { preHandler: requireAdmin },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const parsed = UpdateArtistMetadataRequestSchema.safeParse(
        request.body ?? {},
      );
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const artist = repos.catalog.updateArtistMetadata(
        request.params.id,
        parsed.data,
      );

      repos.auditLog.append({
        actorUserId: authCtx.user.id,
        action: 'admin.artist_metadata_updated',
        targetType: 'artist',
        targetId: artist.id,
        ipAddress: request.ip,
        metadata: { updatedFields: Object.keys(parsed.data) },
      });

      return reply.status(200).send({ artist });
    },
  );

  // Catalog: Albums (SQL-filtered & sorted)
  app.get(
    '/api/v1/albums',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const parsed = AlbumsListQuerySchema.safeParse(request.query ?? {});
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const allowedLibraryIds = resolveAllowedLibraries(
        repos,
        authCtx.user,
        parsed.data.libraryId,
      );
      const offset = parseSqlOffsetCursor(parsed.data.cursor);
      const limit = parsed.data.limit;
      const rows = repos.catalog.listAlbums({
        artistId: parsed.data.artistId,
        genreId: parsed.data.genreId,
        libraryId: parsed.data.libraryId,
        allowedLibraryIds,
        codec: parsed.data.codec,
        quality: parsed.data.quality,
        q: parsed.data.q,
        year: parsed.data.year,
        releaseType: parsed.data.releaseType,
        isCompilation: parsed.data.isCompilation,
        sortBy: parsed.data.sortBy,
        limit: limit + 1,
        offset,
      });

      return reply
        .status(200)
        .send(buildOffsetPaginatedResult(rows, offset, limit));
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/v1/albums/:id',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const allowedLibraryIds = resolveAllowedLibraries(repos, authCtx.user);
      const album = repos.catalog.getAlbumById(request.params.id);
      if (
        repos.catalog.hasAnyTracksForAlbum(album.id) &&
        !repos.catalog.hasActiveEnabledTracksForAlbum(album.id)
      ) {
        throw new NotFoundError('Dieses Album gibt es nicht mehr.');
      }
      if (
        allowedLibraryIds !== null &&
        !repos.catalog.hasActiveEnabledTracksForAlbum(
          album.id,
          allowedLibraryIds,
        )
      ) {
        throw new ForbiddenError(
          'Für diese Bibliothek hast du keinen Zugriff.',
        );
      }
      const artists = repos.catalog.getAlbumArtists(album.id);
      const tracks = repos.catalog.listTracksForAlbum(
        album.id,
        undefined,
        allowedLibraryIds,
      );

      return reply.status(200).send({
        album,
        artists,
        tracks,
      });
    },
  );

  app.patch<{ Params: { id: string } }>(
    '/api/v1/albums/:id/metadata',
    { preHandler: requireAdmin },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const parsed = UpdateAlbumMetadataRequestSchema.safeParse(
        request.body ?? {},
      );
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const detail = repos.catalog.updateAlbumMetadata(
        request.params.id,
        parsed.data,
      );

      repos.auditLog.append({
        actorUserId: authCtx.user.id,
        action: 'admin.album_metadata_updated',
        targetType: 'album',
        targetId: detail.album.id,
        ipAddress: request.ip,
        metadata: { updatedFields: Object.keys(parsed.data) },
      });

      return reply.status(200).send(detail);
    },
  );

  // Catalog: Available Audio File Formats / Codecs
  const CodecsListQuerySchema = z.object({
    libraryId: z.string().trim().min(1).optional(),
  });
  app.get(
    '/api/v1/codecs',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const parsed = CodecsListQuerySchema.safeParse(request.query ?? {});
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const allowedLibraryIds = resolveAllowedLibraries(
        repos,
        authCtx.user,
        parsed.data.libraryId,
      );
      const codecs = repos.catalog.listCodecSummaries(
        parsed.data.libraryId,
        allowedLibraryIds,
      );
      return reply.status(200).send({ codecs });
    },
  );

  // Catalog: Tracks (SQL-filtered & sorted)
  app.get(
    '/api/v1/tracks',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const parsed = TracksListQuerySchema.safeParse(request.query ?? {});
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const allowedLibraryIds = resolveAllowedLibraries(
        repos,
        authCtx.user,
        parsed.data.libraryId,
      );
      const offset = parseSqlOffsetCursor(parsed.data.cursor);
      const limit = parsed.data.limit;
      const filterOpts = {
        albumId: parsed.data.albumId,
        artistId: parsed.data.artistId,
        genreId: parsed.data.genreId,
        libraryId: parsed.data.libraryId,
        allowedLibraryIds,
        codec: parsed.data.codec,
        quality: parsed.data.quality,
        favoritesOnly: parsed.data.favoritesOnly,
        userId: authCtx.user.id,
        q: parsed.data.q,
        sortBy: parsed.data.sortBy,
      };
      const rows = repos.catalog.listActiveTracks({
        ...filterOpts,
        limit: limit + 1,
        offset,
      });
      const total = repos.catalog.countFilteredActiveTracks(filterOpts);

      return reply.status(200).send({
        ...buildOffsetPaginatedResult(rows, offset, limit),
        total,
      });
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/v1/tracks/:id',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const allowedLibraryIds = resolveAllowedLibraries(repos, authCtx.user);
      const track = repos.catalog.getActiveEnabledTrackById(request.params.id);
      assertTrackLibraryAccess(allowedLibraryIds, track.libraryId);
      const artists = repos.catalog.getTrackArtists(track.id);
      const genres = repos.catalog.getTrackGenres(track.id);

      return reply.status(200).send({
        track,
        artists,
        genres,
      });
    },
  );

  app.patch<{ Params: { id: string } }>(
    '/api/v1/tracks/:id/metadata',
    { preHandler: requireAdmin },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const parsed = UpdateTrackMetadataRequestSchema.safeParse(
        request.body ?? {},
      );
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const detail = repos.catalog.updateTrackMetadata(
        request.params.id,
        parsed.data,
      );

      repos.auditLog.append({
        actorUserId: authCtx.user.id,
        action: 'admin.track_metadata_updated',
        targetType: 'track',
        targetId: detail.track.id,
        ipAddress: request.ip,
        metadata: { updatedFields: Object.keys(parsed.data) },
      });

      return reply.status(200).send(detail);
    },
  );

  app.post(
    '/api/v1/tracks/features/batch',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const allowedLibraryIds = resolveAllowedLibraries(repos, authCtx.user);
      const parsed = BatchTrackFeaturesRequestSchema.safeParse(
        request.body ?? {},
      );
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      if (allowedLibraryIds === null) {
        const items = repos.audioFeatures.getFeaturesByTrackIds(
          parsed.data.trackIds,
        );
        return reply.status(200).send({ items });
      }

      const tracksById = repos.catalog.getActiveEnabledTracksByIds(
        parsed.data.trackIds,
      );
      const allowedTrackIds = parsed.data.trackIds.filter((trackId) => {
        const track = tracksById.get(trackId);
        return (
          track !== undefined && allowedLibraryIds.includes(track.libraryId)
        );
      });
      const rawItems =
        allowedTrackIds.length > 0
          ? repos.audioFeatures.getFeaturesByTrackIds(allowedTrackIds)
          : {};
      const items: Record<string, TrackAudioFeatures | null> = {};
      for (const trackId of parsed.data.trackIds) {
        items[trackId] = rawItems[trackId] ?? null;
      }
      return reply.status(200).send({ items });
    },
  );

  // Catalog: Track Audio Features & Nearest-Neighbor Similarity
  app.get<{ Params: { id: string } }>(
    '/api/v1/tracks/:id/features',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const allowedLibraryIds = resolveAllowedLibraries(repos, authCtx.user);
      const track = repos.catalog.getActiveEnabledTrackById(request.params.id);
      assertTrackLibraryAccess(allowedLibraryIds, track.libraryId);

      let features = repos.audioFeatures.getByTrackId(track.id);
      if (
        (!features ||
          features.status !== 'completed' ||
          features.fileHashSha256 !== track.fileHashSha256 ||
          // Analyzed before Automix: measure the transition points now.
          features.mix === null) &&
        analysisManager.isEnabled()
      ) {
        features = await analyzeTrackDeduped(track.id);
      }

      if (!features) {
        throw new NotFoundError('Dieser Titel ist noch nicht analysiert.');
      }

      return reply.status(200).send({
        trackId: track.id,
        features,
      });
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/v1/tracks/:id/similar',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const allowedLibraryIds = resolveAllowedLibraries(repos, authCtx.user);
      const parsedQuery = SimilarTracksQuerySchema.safeParse(
        request.query ?? {},
      );
      if (!parsedQuery.success) {
        throw new ValidationError(
          parsedQuery.error.issues.map((i) => i.message).join('; '),
        );
      }

      const track = repos.catalog.getActiveEnabledTrackById(request.params.id);
      assertTrackLibraryAccess(allowedLibraryIds, track.libraryId);

      let seedFeatures = repos.audioFeatures.getByTrackId(track.id);
      if (
        (!seedFeatures ||
          seedFeatures.status !== 'completed' ||
          seedFeatures.fileHashSha256 !== track.fileHashSha256) &&
        analysisManager.isEnabled()
      ) {
        seedFeatures = await analyzeTrackDeduped(track.id);
      }

      if (!seedFeatures || seedFeatures.status !== 'completed') {
        throw new NotFoundError('Dieser Titel ist noch nicht analysiert.');
      }

      ensureCatalogAnalyzedIfIdle();

      const similarResult = repos.audioFeatures.findSimilarTracks(
        track.id,
        parsedQuery.data.limit,
        allowedLibraryIds,
      );
      return reply.status(200).send(similarResult);
    },
  );

  // Synchronized Lyrics (LRC) from Embedded Tags -> Sidecar .lrc/.txt -> LRCLIB with SQLite caching
  app.get<{ Params: { id: string } }>(
    '/api/v1/tracks/:id/lyrics',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const allowedLibraryIds = resolveAllowedLibraries(repos, authCtx.user);
      const parsedQuery = TrackLyricsQuerySchema.safeParse(request.query ?? {});
      if (!parsedQuery.success) {
        throw new ValidationError(
          'Diese Anfrage nach einem Songtext ist ungültig.',
        );
      }

      const track = repos.catalog.getActiveEnabledTrackById(request.params.id);
      assertTrackLibraryAccess(allowedLibraryIds, track.libraryId);
      const lyrics = await resolveTrackLyrics({
        trackId: track.id,
        refresh: Boolean(parsedQuery.data.refresh),
        deferSearch: true,
        config,
        repos,
      });

      return reply.status(200).send({ lyrics });
    },
  );

  // Catalog: Genres
  app.get(
    '/api/v1/genres',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const parsed = GenresListQuerySchema.safeParse(request.query ?? {});
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const allowedLibraryIds = resolveAllowedLibraries(
        repos,
        authCtx.user,
        parsed.data.libraryId,
      );
      const genres = repos.catalog.listGenresWithCounts(
        parsed.data.libraryId,
        allowedLibraryIds,
      );
      return reply.status(200).send({ genres });
    },
  );

  // Full-Text Search (SQLite FTS5)
  app.get(
    '/api/v1/search',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const parsed = SearchQuerySchema.safeParse(request.query ?? {});
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const { q, limit, libraryId } = parsed.data;
      const allowedLibraryIds = resolveAllowedLibraries(
        repos,
        authCtx.user,
        libraryId,
      );
      const tracks = repos.catalog.searchTracks(
        q,
        limit,
        libraryId,
        allowedLibraryIds,
      );
      const albums = repos.catalog.searchAlbums(
        q,
        limit,
        libraryId,
        allowedLibraryIds,
      );
      const artists = repos.catalog.searchArtists(
        q,
        limit,
        libraryId,
        allowedLibraryIds,
      );

      return reply.status(200).send({
        query: q,
        artists,
        albums,
        tracks,
      });
    },
  );

  // Cover Art Serving (album, track, or artist ID with size variants and path-traversal guard)
  const CoverQuerySchema = z.object({
    size: z.enum(['128', '256', '512', 'original']).optional().default('512'),
    apiKey: z.string().optional(),
  });

  app.get<{ Params: { id: string } }>(
    '/api/v1/cover/:id',
    { preHandler: requireAuth, exposeHeadRoute: false },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const allowedLibraryIds = resolveAllowedLibraries(repos, authCtx.user);
      const parsedQuery = CoverQuerySchema.safeParse(request.query ?? {});
      if (!parsedQuery.success) {
        throw new ValidationError('Diese Covergröße gibt es nicht.');
      }

      return serveCoverArtReply({
        request,
        reply,
        repos,
        coverCacheDir: config.COVER_CACHE_DIR,
        entityId: request.params.id,
        size: parsedQuery.data.size,
        allowedLibraryIds,
      });
    },
  );
  app.head<{ Params: { id: string } }>(
    '/api/v1/cover/:id',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const allowedLibraryIds = resolveAllowedLibraries(repos, authCtx.user);
      const parsedQuery = CoverQuerySchema.safeParse(request.query ?? {});
      if (!parsedQuery.success) {
        throw new ValidationError('Diese Covergröße gibt es nicht.');
      }

      return serveCoverArtReply({
        request,
        reply,
        repos,
        coverCacheDir: config.COVER_CACHE_DIR,
        entityId: request.params.id,
        size: parsedQuery.data.size,
        allowedLibraryIds,
      });
    },
  );
}
