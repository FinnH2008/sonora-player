import {
  OnlineMetadataSearchRequestSchema,
  UploadArtworkRequestSchema,
  ValidationError,
} from '@sonora/core';
import {
  cacheCoverImageBytes,
  createOnlineMetadataClient,
} from '@sonora/scanner';
import type { ApiV1RouteContext } from './shared.js';

const MAX_ARTWORK_BYTES = 8 * 1024 * 1024;

function detectImageExt(bytes: Uint8Array): '.jpg' | '.png' | '.webp' | null {
  if (bytes.byteLength < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return '.jpg';
  }
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return '.png';
  }
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return '.webp';
  }
  return null;
}

async function resolveArtworkPayload(body: unknown): Promise<{
  imageBytes: Uint8Array;
  ext: '.jpg' | '.png' | '.webp';
  attribution: string | null;
}> {
  const parsed = UploadArtworkRequestSchema.safeParse(body ?? {});
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues[0]?.message ?? 'Ungültige Bilddaten',
    );
  }

  if (parsed.data.imageDataUrl) {
    const commaIdx = parsed.data.imageDataUrl.indexOf(',');
    if (commaIdx === -1) {
      throw new ValidationError('Ungültige Base64-Data-URL');
    }
    const base64Part = parsed.data.imageDataUrl.slice(commaIdx + 1).trim();
    const buf = Buffer.from(base64Part, 'base64');
    if (buf.byteLength === 0 || buf.byteLength > MAX_ARTWORK_BYTES) {
      throw new ValidationError(
        'Bilddatei muss zwischen 1 Byte und 8 MB groß sein',
      );
    }
    const bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    const ext = detectImageExt(bytes);
    if (!ext) {
      throw new ValidationError(
        'Dateiformat nicht erkannt (nur JPEG, PNG oder WebP erlaubt)',
      );
    }
    return {
      imageBytes: bytes,
      ext,
      attribution: parsed.data.attribution ?? null,
    };
  }

  if (parsed.data.imageUrl) {
    const client = createOnlineMetadataClient();
    const downloaded = await client.downloadImageUrl(parsed.data.imageUrl);
    if (!downloaded) {
      throw new ValidationError(
        'Bild konnte von der angegebenen URL nicht geladen werden (nur gültige öffentliche JPEG/PNG/WebP-URLs <= 8 MB)',
      );
    }
    return {
      imageBytes: downloaded.imageBytes,
      ext: downloaded.ext,
      attribution: parsed.data.attribution ?? null,
    };
  }

  throw new ValidationError('imageDataUrl oder imageUrl erforderlich');
}

export function registerMetadataToolsRoutes(ctx: ApiV1RouteContext): void {
  const { app, config, repos, requireAdmin } = ctx;
  // Ein gemeinsamer Zugang, damit alle Suchen zusammen MusicBrainz'
  // Grenze von einer Anfrage pro Sekunde einhalten.
  const client = ctx.onlineMetadataClient ?? createOnlineMetadataClient();

  app.post<{ Params: { id: string } }>(
    '/api/v1/albums/:id/artwork',
    { preHandler: requireAdmin, bodyLimit: 13 * 1024 * 1024 },
    async (request, reply) => {
      // Ensure album exists before downloading/caching
      repos.catalog.getAlbumById(request.params.id);
      const { imageBytes, ext } = await resolveArtworkPayload(request.body);
      const cached = await cacheCoverImageBytes({
        imageBytes,
        ext,
        coverCacheDir: config.COVER_CACHE_DIR,
      });
      if (!cached) {
        throw new ValidationError(
          'Cover konnte nicht im Cache gespeichert werden',
        );
      }
      const album = repos.catalog.setAlbumCustomCover(
        request.params.id,
        cached,
      );
      return reply.status(200).send({ album });
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/artists/:id/artwork',
    { preHandler: requireAdmin, bodyLimit: 13 * 1024 * 1024 },
    async (request, reply) => {
      repos.catalog.getArtistById(request.params.id);
      const { imageBytes, ext, attribution } = await resolveArtworkPayload(
        request.body,
      );
      const cached = await cacheCoverImageBytes({
        imageBytes,
        ext,
        coverCacheDir: config.COVER_CACHE_DIR,
      });
      if (!cached) {
        throw new ValidationError(
          'Künstlerbild konnte nicht im Cache gespeichert werden',
        );
      }
      const artist = repos.catalog.setArtistCustomImage(
        request.params.id,
        cached,
        attribution,
      );
      return reply.status(200).send({ artist });
    },
  );

  app.post(
    '/api/v1/admin/metadata/search',
    { preHandler: requireAdmin },
    async (request, reply) => {
      const parsed = OnlineMetadataSearchRequestSchema.safeParse(
        request.body ?? {},
      );
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues[0]?.message ?? 'Ungültige Suchanfrage',
        );
      }
      if (parsed.data.kind === 'track') {
        const { trackId, query, artist, limit } = parsed.data;
        const track = trackId ? repos.catalog.getTrackById(trackId) : null;
        const mainArtist = track
          ? repos.catalog.getTrackArtists(track.id)[0]?.artistName
          : undefined;
        const candidates = await client.searchTrackCandidates({
          query,
          artist: artist ?? mainArtist,
          durationMs: track?.durationMs,
          limit,
        });
        return reply.status(200).send({ candidates });
      }
      const candidates =
        parsed.data.kind === 'album'
          ? await client.searchReleaseCandidates({
              query: parsed.data.query,
              artist: parsed.data.artist,
              limit: parsed.data.limit,
            })
          : await client.searchArtistCandidates({
              query: parsed.data.query,
              limit: parsed.data.limit,
            });
      return reply.status(200).send({ candidates });
    },
  );

  app.get<{ Querystring: { limit?: string } }>(
    '/api/v1/admin/inspector',
    { preHandler: requireAdmin },
    async (request, reply) => {
      const rawLimit = Number.parseInt(request.query.limit ?? '40', 10);
      const limit = Number.isFinite(rawLimit)
        ? Math.max(1, Math.min(100, rawLimit))
        : 40;
      const report = repos.catalog.getLibraryQualityInspection(limit);
      return reply.status(200).send(report);
    },
  );
}
