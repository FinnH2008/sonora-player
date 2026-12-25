import {
  AddCollectionItemRequestSchema,
  CreateCollectionRequestSchema,
  NotFoundError,
  ReorderCollectionItemsRequestSchema,
  UpdateCollectionRequestSchema,
  ValidationError,
} from '@sonora/core';
import type { ApiV1RouteContext } from './shared.js';

export function registerCollectionsRoutes(ctx: ApiV1RouteContext): void {
  const { app, repos, authenticateRequest, requireAuth } = ctx;

  app.get(
    '/api/v1/collections',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const collections = repos.collections.listAccessible(authCtx.user.id);
      return reply.status(200).send({ collections });
    },
  );

  app.post(
    '/api/v1/collections',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const parsed = CreateCollectionRequestSchema.safeParse(
        request.body ?? {},
      );
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const collection = repos.collections.create({
        ownerUserId: authCtx.user.id,
        name: parsed.data.name,
        description: parsed.data.description ?? null,
        isPublic: parsed.data.isPublic,
      });

      return reply.status(201).send({ collection });
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/v1/collections/:id',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const detail = repos.collections.getDetailById(
        request.params.id,
        authCtx.user.id,
      );
      return reply.status(200).send(detail);
    },
  );

  app.patch<{ Params: { id: string } }>(
    '/api/v1/collections/:id',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const parsed = UpdateCollectionRequestSchema.safeParse(
        request.body ?? {},
      );
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const collection = repos.collections.update(
        request.params.id,
        authCtx.user.id,
        parsed.data,
      );
      return reply.status(200).send({ collection });
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/v1/collections/:id',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      repos.collections.delete(request.params.id, authCtx.user.id);
      return reply.status(200).send({ status: 'deleted' });
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/collections/:id/items',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const parsed = AddCollectionItemRequestSchema.safeParse(
        request.body ?? {},
      );
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const { entityType, entityId } = parsed.data;
      if (entityType === 'album') {
        const album = repos.catalog.getAlbumById(entityId);
        if (
          repos.catalog.hasAnyTracksForAlbum(album.id) &&
          !repos.catalog.hasActiveEnabledTracksForAlbum(album.id)
        ) {
          throw new NotFoundError('Dieses Album gibt es nicht mehr.');
        }
      } else if (entityType === 'artist') {
        const artist = repos.catalog.getArtistById(entityId);
        if (!repos.catalog.hasActiveEnabledTracksForArtist(artist.id)) {
          throw new NotFoundError('Diesen Künstler gibt es nicht mehr.');
        }
      }

      const item = repos.collections.addItem(
        request.params.id,
        authCtx.user.id,
        parsed.data,
      );
      return reply.status(201).send({ item });
    },
  );

  app.put<{ Params: { id: string } }>(
    '/api/v1/collections/:id/items/order',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const parsed = ReorderCollectionItemsRequestSchema.safeParse(
        request.body ?? {},
      );
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      repos.collections.reorderItems(
        request.params.id,
        authCtx.user.id,
        parsed.data.itemIds,
      );
      const detail = repos.collections.getDetailById(
        request.params.id,
        authCtx.user.id,
      );
      return reply.status(200).send(detail);
    },
  );

  app.delete<{ Params: { id: string; itemId: string } }>(
    '/api/v1/collections/:id/items/:itemId',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      repos.collections.removeItem(
        request.params.id,
        authCtx.user.id,
        request.params.itemId,
      );
      return reply.status(200).send({ status: 'removed' });
    },
  );
}
