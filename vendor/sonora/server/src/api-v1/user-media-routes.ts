import { z } from 'zod';
import {
  type Album,
  type Artist,
  BUILT_IN_AUDIO_PRESETS,
  CreateCustomAudioPresetRequestSchema,
  FavoriteEntityTypeSchema,
  ForbiddenError,
  ListeningStatsQuerySchema,
  NotFoundError,
  type PlayHistoryItem,
  RecordPlayRequestSchema,
  SavePlaybackProgressRequestSchema,
  SaveUserPlayQueueRequestSchema,
  ScrobblePlayingNowRequestSchema,
  SetTrackRatingRequestSchema,
  StarEntityRequestSchema,
  type Track,
  UpdateCustomAudioPresetRequestSchema,
  UpdateUserScrobbleSettingsRequestSchema,
  validateExternalServiceUrl,
  ValidationError,
} from '@sonora/core';
import {
  enqueueListenBrainzScrobbleIfEnabled,
  flushScrobbleQueue,
  getUserScrobbleStatus,
  submitListenBrainzPlayingNow,
} from '../scrobbler.js';
import {
  type ApiV1RouteContext,
  assertTrackLibraryAccess,
  resolveAllowedLibraries,
} from './shared.js';

export function registerUserMediaRoutes(ctx: ApiV1RouteContext): void {
  const {
    app,
    config,
    repos,
    authenticateRequest,
    requireAuth,
    webhookDispatcher,
  } = ctx;

  // Per-User Track Ratings (1..5 stars, or null to clear)
  app.get(
    '/api/v1/ratings',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const allowedLibraryIds = resolveAllowedLibraries(repos, authCtx.user);
      const ratings = repos.ratings.listUserRatings(authCtx.user.id);
      if (allowedLibraryIds === null || ratings.length === 0) {
        return reply.status(200).send({ ratings });
      }
      const allowedSet = new Set(allowedLibraryIds);
      const tracksById = repos.catalog.getActiveEnabledTracksByIds(
        ratings.map((r) => r.trackId),
      );
      const filteredRatings = ratings.filter((r) => {
        const track = tracksById.get(r.trackId);
        return track !== undefined && allowedSet.has(track.libraryId);
      });
      return reply.status(200).send({ ratings: filteredRatings });
    },
  );

  app.put<{ Params: { id: string } }>(
    '/api/v1/tracks/:id/rating',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const allowedLibraryIds = resolveAllowedLibraries(repos, authCtx.user);
      const parsed = SetTrackRatingRequestSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const track = repos.catalog.getActiveEnabledTrackById(request.params.id);
      assertTrackLibraryAccess(allowedLibraryIds, track.libraryId);

      const rating = repos.ratings.setTrackRating(
        authCtx.user.id,
        track.id,
        parsed.data.rating,
      );
      return reply.status(200).send({ rating });
    },
  );

  // Favorites (per-user, batched lookups with enabled-library visibility)
  app.get(
    '/api/v1/favorites',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const allowedLibraryIds = resolveAllowedLibraries(repos, authCtx.user);
      const favorites = repos.favorites.listForUser(authCtx.user.id);

      const trackIds: string[] = [];
      const albumIds: string[] = [];
      const artistIds: string[] = [];
      for (const fav of favorites) {
        if (fav.entityType === 'track' && fav.trackId) {
          trackIds.push(fav.trackId);
        } else if (fav.entityType === 'album' && fav.albumId) {
          albumIds.push(fav.albumId);
        } else if (fav.entityType === 'artist' && fav.artistId) {
          artistIds.push(fav.artistId);
        }
      }

      const tracksById = repos.catalog.getActiveEnabledTracksByIds(trackIds);
      const albumsById = repos.catalog.getAlbumsByIds(albumIds);
      const activeAlbumTracks =
        repos.catalog.listActiveTracksForAlbumsBatch(albumIds);
      const artistsById = repos.catalog.getArtistsByIds(artistIds);
      const artistSummaryById =
        repos.catalog.getArtistAlbumSummaryBatch(artistIds);
      const allowedSet =
        allowedLibraryIds !== null ? new Set(allowedLibraryIds) : null;

      const visibleFavorites: typeof favorites = [];
      const tracks: Track[] = [];
      const albums: Album[] = [];
      const artists: Artist[] = [];

      for (const fav of favorites) {
        if (fav.entityType === 'track' && fav.trackId) {
          const track = tracksById.get(fav.trackId);
          if (track && (!allowedSet || allowedSet.has(track.libraryId))) {
            visibleFavorites.push(fav);
            tracks.push(track);
          }
        } else if (fav.entityType === 'album' && fav.albumId) {
          const album = albumsById.get(fav.albumId);
          const albumTracks = activeAlbumTracks.get(fav.albumId) ?? [];
          const hasVisibleTracks = allowedSet
            ? albumTracks.some((t) => allowedSet.has(t.libraryId))
            : albumTracks.length > 0 ||
              !repos.catalog.hasAnyTracksForAlbum(fav.albumId);
          if (album && hasVisibleTracks) {
            visibleFavorites.push(fav);
            albums.push(album);
          }
        } else if (fav.entityType === 'artist' && fav.artistId) {
          const artist = artistsById.get(fav.artistId);
          const hasArtistAccess = allowedLibraryIds
            ? repos.catalog.hasActiveEnabledTracksForArtist(
                fav.artistId,
                allowedLibraryIds,
              )
            : artistSummaryById.has(fav.artistId) ||
              repos.catalog.hasActiveEnabledTracksForArtist(fav.artistId);
          if (artist && hasArtistAccess) {
            visibleFavorites.push(fav);
            artists.push(artist);
          }
        }
      }

      return reply.status(200).send({
        favorites: visibleFavorites,
        tracks,
        albums,
        artists,
      });
    },
  );

  app.post(
    '/api/v1/favorites',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const allowedLibraryIds = resolveAllowedLibraries(repos, authCtx.user);
      const parsed = StarEntityRequestSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const { entityType, entityId } = parsed.data;
      if (entityType === 'track') {
        const track = repos.catalog.getActiveEnabledTrackById(entityId);
        assertTrackLibraryAccess(allowedLibraryIds, track.libraryId);
      } else if (entityType === 'album') {
        const album = repos.catalog.getAlbumById(entityId);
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
      } else {
        const artist = repos.catalog.getArtistById(entityId);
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
      }

      const favorite = repos.favorites.star({
        userId: authCtx.user.id,
        entityType,
        targetId: entityId,
      });

      return reply.status(201).send({ favorite });
    },
  );

  app.delete<{ Params: { entityType: string; entityId: string } }>(
    '/api/v1/favorites/:entityType/:entityId',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const parsedType = FavoriteEntityTypeSchema.safeParse(
        request.params.entityType,
      );
      if (!parsedType.success) {
        throw new ValidationError('Das lässt sich nicht als Favorit merken.');
      }

      repos.favorites.unstar(
        authCtx.user.id,
        parsedType.data,
        request.params.entityId,
      );
      return reply.status(200).send({ status: 'unstarred' });
    },
  );

  // Play History, Continue Listening & Cross-Device Queue State
  const HistoryListQuerySchema = z.object({
    limit: z.coerce.number().int().min(1).max(200).optional().default(50),
  });

  app.get(
    '/api/v1/history',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const allowedLibraryIds = resolveAllowedLibraries(repos, authCtx.user);
      const parsed = HistoryListQuerySchema.safeParse(request.query ?? {});
      if (!parsed.success) {
        throw new ValidationError(
          'Diese Anfrage an den Hörverlauf ist ungültig.',
        );
      }

      const rawEntries = repos.playHistory.listForUser(
        authCtx.user.id,
        parsed.data.limit,
      );
      const tracksById = repos.catalog.getActiveEnabledTracksByIds(
        rawEntries.map((entry) => entry.trackId),
      );
      const allowedSet =
        allowedLibraryIds !== null ? new Set(allowedLibraryIds) : null;
      const items: PlayHistoryItem[] = [];
      for (const entry of rawEntries) {
        const track = tracksById.get(entry.trackId);
        if (track && (!allowedSet || allowedSet.has(track.libraryId))) {
          items.push({ entry, track });
        }
      }

      return reply.status(200).send({ items });
    },
  );

  app.post(
    '/api/v1/history',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const allowedLibraryIds = resolveAllowedLibraries(repos, authCtx.user);
      const parsed = RecordPlayRequestSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const track = repos.catalog.getActiveEnabledTrackById(
        parsed.data.trackId,
      );
      assertTrackLibraryAccess(allowedLibraryIds, track.libraryId);
      const entry = repos.playHistory.recordPlay({
        userId: authCtx.user.id,
        trackId: track.id,
        completed: parsed.data.completed,
        positionMs: parsed.data.positionMs,
        clientName: parsed.data.clientName ?? null,
      });

      webhookDispatcher.dispatch('track.play', {
        userId: authCtx.user.id,
        trackId: track.id,
        title: track.title,
        completed: entry.completed,
        positionMs: entry.positionMs,
        playedAt: entry.playedAt,
        clientName: entry.clientName,
      });

      const enqueued = enqueueListenBrainzScrobbleIfEnabled({
        userId: authCtx.user.id,
        trackId: track.id,
        playedAtIso: entry.playedAt,
        completed: entry.completed,
        config,
        repos,
      });
      if (enqueued) {
        // Trigger non-blocking background delivery; failures stay in scrobble_queue for retry
        void flushScrobbleQueue({
          userId: authCtx.user.id,
          config,
          repos,
          webhookDispatcher,
        }).catch((err: unknown) => {
          request.log.warn(
            { err, userId: authCtx.user.id },
            'Background ListenBrainz scrobble flush failed',
          );
        });
      }

      return reply.status(201).send({ entry });
    },
  );

  const ContinueListeningQuerySchema = z.object({
    limit: z.coerce.number().int().min(1).max(100).optional().default(20),
  });

  app.get(
    '/api/v1/history/continue',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const allowedLibraryIds = resolveAllowedLibraries(repos, authCtx.user);
      const parsed = ContinueListeningQuerySchema.safeParse(
        request.query ?? {},
      );
      if (!parsed.success) {
        throw new ValidationError(
          'Diese Anfrage an den Hörverlauf ist ungültig.',
        );
      }

      const items = repos.playbackState.listContinueListening(
        authCtx.user.id,
        parsed.data.limit,
      );
      const allowedSet =
        allowedLibraryIds !== null ? new Set(allowedLibraryIds) : null;
      const visibleItems = allowedSet
        ? items.filter((item) => allowedSet.has(item.track.libraryId))
        : items;
      return reply.status(200).send({ items: visibleItems });
    },
  );

  app.post(
    '/api/v1/history/progress',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const allowedLibraryIds = resolveAllowedLibraries(repos, authCtx.user);
      const parsed = SavePlaybackProgressRequestSchema.safeParse(
        request.body ?? {},
      );
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const track = repos.catalog.getActiveEnabledTrackById(
        parsed.data.trackId,
      );
      assertTrackLibraryAccess(allowedLibraryIds, track.libraryId);

      const progress = repos.playbackState.saveTrackProgress({
        userId: authCtx.user.id,
        trackId: track.id,
        positionMs: parsed.data.positionMs,
        durationMs: parsed.data.durationMs,
      });
      return reply.status(200).send({ progress });
    },
  );

  app.get(
    '/api/v1/player/state',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const allowedLibraryIds = resolveAllowedLibraries(repos, authCtx.user);
      const state = repos.playbackState.getUserPlayQueue(authCtx.user.id);
      if (allowedLibraryIds === null) {
        return reply.status(200).send(state);
      }
      const allowedSet = new Set(allowedLibraryIds);
      const queueTracks = state.queueTracks.filter((t) =>
        allowedSet.has(t.libraryId),
      );
      const currentTrack =
        state.currentTrack && allowedSet.has(state.currentTrack.libraryId)
          ? state.currentTrack
          : null;
      return reply.status(200).send({
        ...state,
        currentTrack,
        currentTrackId: currentTrack?.id ?? null,
        queueTracks,
        queueTrackIds: queueTracks.map((t) => t.id),
      });
    },
  );

  app.put(
    '/api/v1/player/state',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const allowedLibraryIds = resolveAllowedLibraries(repos, authCtx.user);
      const parsed = SaveUserPlayQueueRequestSchema.safeParse(
        request.body ?? {},
      );
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      let queueTrackIds = parsed.data.queueTrackIds;
      if (allowedLibraryIds !== null) {
        const allowedSet = new Set(allowedLibraryIds);
        if (parsed.data.currentTrackId) {
          const currentTrack = repos.catalog.getActiveEnabledTrackById(
            parsed.data.currentTrackId,
          );
          assertTrackLibraryAccess(allowedLibraryIds, currentTrack.libraryId);
        }
        if (queueTrackIds.length > 0) {
          const tracksById =
            repos.catalog.getActiveEnabledTracksByIds(queueTrackIds);
          for (const track of tracksById.values()) {
            assertTrackLibraryAccess(allowedLibraryIds, track.libraryId);
          }
          queueTrackIds = queueTrackIds.filter((id) => {
            const track = tracksById.get(id);
            return track !== undefined && allowedSet.has(track.libraryId);
          });
        }
      }

      const state = repos.playbackState.saveUserPlayQueue({
        userId: authCtx.user.id,
        currentTrackId: parsed.data.currentTrackId,
        positionMs: parsed.data.positionMs,
        queueTrackIds,
        clientName: parsed.data.clientName,
      });
      return reply.status(200).send(state);
    },
  );

  // Listening Statistics & Year in Review (computed from play_history)
  app.get(
    '/api/v1/stats',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const parsed = ListeningStatsQuerySchema.safeParse(request.query ?? {});
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const stats = repos.stats.getListeningStats(authCtx.user.id, {
        range: parsed.data.range,
        ...(parsed.data.year !== undefined ? { year: parsed.data.year } : {}),
      });
      return reply.status(200).send(stats);
    },
  );

  // Per-User ListenBrainz Scrobbling & Retry Queue
  app.get(
    '/api/v1/scrobbling/status',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const status = getUserScrobbleStatus(authCtx.user.id, config, repos);
      return reply.status(200).send(status);
    },
  );

  app.put(
    '/api/v1/scrobbling/settings',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const parsed = UpdateUserScrobbleSettingsRequestSchema.safeParse(
        request.body ?? {},
      );
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const validatedBaseUrl =
        parsed.data.listenbrainzBaseUrl !== undefined
          ? validateExternalServiceUrl(parsed.data.listenbrainzBaseUrl, {
              allowHttp: config.NODE_ENV === 'test',
              allowPrivateNetwork: config.NODE_ENV === 'test',
              trustedOrigins: [config.LISTENBRAINZ_BASE_URL],
              label: 'ListenBrainz-Adresse',
            })
          : undefined;

      repos.scrobbling.upsertSettings(
        authCtx.user.id,
        {
          ...(parsed.data.listenbrainzEnabled !== undefined
            ? { listenbrainzEnabled: parsed.data.listenbrainzEnabled }
            : {}),
          ...(parsed.data.listenbrainzToken !== undefined
            ? { listenbrainzToken: parsed.data.listenbrainzToken }
            : {}),
          ...(validatedBaseUrl !== undefined
            ? { listenbrainzBaseUrl: validatedBaseUrl }
            : {}),
        },
        config.LISTENBRAINZ_BASE_URL,
      );

      const status = getUserScrobbleStatus(authCtx.user.id, config, repos);
      return reply.status(200).send(status);
    },
  );

  app.post(
    '/api/v1/scrobbling/playing-now',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const allowedLibraryIds = resolveAllowedLibraries(repos, authCtx.user);
      const parsed = ScrobblePlayingNowRequestSchema.safeParse(
        request.body ?? {},
      );
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const track = repos.catalog.getActiveEnabledTrackById(
        parsed.data.trackId,
      );
      assertTrackLibraryAccess(allowedLibraryIds, track.libraryId);
      const result = await submitListenBrainzPlayingNow({
        userId: authCtx.user.id,
        trackId: track.id,
        config,
        repos,
      });

      return reply.status(200).send(result);
    },
  );

  app.post(
    '/api/v1/scrobbling/flush',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const result = await flushScrobbleQueue({
        userId: authCtx.user.id,
        ignoreBackoffDelay: true,
        config,
        repos,
        webhookDispatcher,
      });
      return reply.status(200).send(result);
    },
  );

  // Per-User Web Audio Effect Presets
  app.get(
    '/api/v1/audio-presets',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const customPresets = repos.audioPresets.listByUser(authCtx.user.id);
      return reply.status(200).send({
        builtInPresets: BUILT_IN_AUDIO_PRESETS.map(
          (entry) => entry.defaultDefinition,
        ),
        customPresets,
      });
    },
  );

  app.post(
    '/api/v1/audio-presets',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const parsed = CreateCustomAudioPresetRequestSchema.safeParse(
        request.body ?? {},
      );
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }
      const preset = repos.audioPresets.create({
        userId: authCtx.user.id,
        name: parsed.data.name,
        definition: parsed.data.definition,
      });
      return reply.status(201).send({ preset });
    },
  );

  app.patch<{ Params: { id: string } }>(
    '/api/v1/audio-presets/:id',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const parsed = UpdateCustomAudioPresetRequestSchema.safeParse(
        request.body ?? {},
      );
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }
      const preset = repos.audioPresets.update({
        id: request.params.id,
        actorUserId: authCtx.user.id,
        name: parsed.data.name,
        definition: parsed.data.definition,
      });
      return reply.status(200).send({ preset });
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/v1/audio-presets/:id',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      repos.audioPresets.delete({
        id: request.params.id,
        actorUserId: authCtx.user.id,
      });
      return reply.status(200).send({ deleted: true });
    },
  );
}
