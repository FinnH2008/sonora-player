import {
  CreateInternetRadioStationRequestSchema,
  RadioDirectorySearchQuerySchema,
  RadioStationsListQuerySchema,
  UpdateInternetRadioStationRequestSchema,
  validateExternalServiceUrl,
  ValidationError,
} from '@sonora/core';
import type { ApiV1RouteContext } from './shared.js';

function assertSafeOptionalExternalUrl(
  rawUrl: string | null | undefined,
  label: string,
): string | null | undefined {
  if (rawUrl === undefined) return undefined;
  if (rawUrl === null) return null;
  return validateExternalServiceUrl(rawUrl, {
    allowHttp: true,
    allowPrivateNetwork: false,
    label,
  });
}

export function registerRadioRoutes(ctx: ApiV1RouteContext): void {
  const { app, repos, authenticateRequest, requireAuth, radioRelayManager } =
    ctx;

  app.get(
    '/api/v1/radio-stations',
    { preHandler: requireAuth },
    async (request, reply) => {
      const parsed = RadioStationsListQuerySchema.safeParse(
        request.query ?? {},
      );
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const listOptions = {
        limit: parsed.data.limit,
        offset: parsed.data.offset,
        ...(parsed.data.favoriteOnly !== undefined
          ? { favoriteOnly: parsed.data.favoriteOnly }
          : {}),
        ...(parsed.data.genre !== undefined
          ? { genre: parsed.data.genre }
          : {}),
        ...(parsed.data.codec !== undefined
          ? { codec: parsed.data.codec }
          : {}),
        ...(parsed.data.q !== undefined && parsed.data.q.length > 0
          ? { q: parsed.data.q }
          : {}),
      };

      const items = repos.radioStations.list(listOptions);
      const total = repos.radioStations.count(listOptions);
      const genres = repos.radioStations.listGenresWithCounts();
      return reply.status(200).send({ items, total, genres });
    },
  );

  app.get(
    '/api/v1/radio-stations/directory',
    { preHandler: requireAuth },
    async (request, reply) => {
      const parsed = RadioDirectorySearchQuerySchema.safeParse(
        request.query ?? {},
      );
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const result = await radioRelayManager.searchDirectory(parsed.data);
      return reply.status(200).send(result);
    },
  );

  app.post(
    '/api/v1/radio-stations',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const parsed = CreateInternetRadioStationRequestSchema.safeParse(
        request.body ?? {},
      );
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const data = parsed.data;
      const safeStreamUrl = validateExternalServiceUrl(data.streamUrl, {
        allowHttp: true,
        allowPrivateNetwork: false,
        label: 'Adresse des Senders',
      });
      const safeHomepageUrl = assertSafeOptionalExternalUrl(
        data.homepageUrl,
        'Homepage URL',
      );
      const safeFaviconUrl = assertSafeOptionalExternalUrl(
        data.faviconUrl,
        'Favicon URL',
      );

      const station = repos.radioStations.create({
        name: data.name,
        streamUrl: safeStreamUrl,
        ...(safeHomepageUrl !== undefined
          ? { homepageUrl: safeHomepageUrl }
          : {}),
        ...(safeFaviconUrl !== undefined ? { faviconUrl: safeFaviconUrl } : {}),
        ...(data.country !== undefined ? { country: data.country } : {}),
        ...(data.language !== undefined ? { language: data.language } : {}),
        ...(data.genre !== undefined ? { genre: data.genre } : {}),
        codec: data.codec,
        ...(data.bitrateKbps !== undefined
          ? { bitrateKbps: data.bitrateKbps }
          : {}),
        isFavorite: data.isFavorite,
        createdByUserId: authCtx.user.id,
      });

      return reply.status(201).send({ station });
    },
  );

  app.patch<{ Params: { id: string } }>(
    '/api/v1/radio-stations/:id',
    { preHandler: requireAuth },
    async (request, reply) => {
      const parsed = UpdateInternetRadioStationRequestSchema.safeParse(
        request.body ?? {},
      );
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((i) => i.message).join('; '),
        );
      }

      const data = parsed.data;
      const safeStreamUrl =
        data.streamUrl !== undefined
          ? validateExternalServiceUrl(data.streamUrl, {
              allowHttp: true,
              allowPrivateNetwork: false,
              label: 'Adresse des Senders',
            })
          : undefined;
      const safeHomepageUrl = assertSafeOptionalExternalUrl(
        data.homepageUrl,
        'Homepage URL',
      );
      const safeFaviconUrl = assertSafeOptionalExternalUrl(
        data.faviconUrl,
        'Favicon URL',
      );

      const station = repos.radioStations.update(request.params.id, {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(safeStreamUrl !== undefined ? { streamUrl: safeStreamUrl } : {}),
        ...(safeHomepageUrl !== undefined
          ? { homepageUrl: safeHomepageUrl }
          : {}),
        ...(safeFaviconUrl !== undefined ? { faviconUrl: safeFaviconUrl } : {}),
        ...(data.country !== undefined ? { country: data.country } : {}),
        ...(data.language !== undefined ? { language: data.language } : {}),
        ...(data.genre !== undefined ? { genre: data.genre } : {}),
        ...(data.codec !== undefined ? { codec: data.codec } : {}),
        ...(data.bitrateKbps !== undefined
          ? { bitrateKbps: data.bitrateKbps }
          : {}),
        ...(data.isFavorite !== undefined
          ? { isFavorite: data.isFavorite }
          : {}),
      });

      return reply.status(200).send({ station });
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/v1/radio-stations/:id',
    { preHandler: requireAuth },
    async (request, reply) => {
      const deleted = repos.radioStations.delete(request.params.id);
      return reply.status(200).send({ deleted });
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/v1/radio-stations/:id/stream',
    { preHandler: requireAuth, exposeHeadRoute: false },
    async (request, reply) => {
      const station = repos.radioStations.getById(request.params.id);
      return radioRelayManager.streamRadioStation({
        request,
        reply,
        station,
        includeDlnaHeaders: false,
      });
    },
  );
  app.head<{ Params: { id: string } }>(
    '/api/v1/radio-stations/:id/stream',
    { preHandler: requireAuth },
    async (request, reply) => {
      const station = repos.radioStations.getById(request.params.id);
      return radioRelayManager.streamRadioStation({
        request,
        reply,
        station,
        includeDlnaHeaders: false,
      });
    },
  );
}
