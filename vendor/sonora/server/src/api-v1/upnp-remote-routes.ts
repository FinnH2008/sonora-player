import path from 'node:path';
import {
  NotFoundError,
  UpnpCastQueueRequestSchema,
  UpnpCastRequestSchema,
  UpnpCommandRequestSchema,
  UpnpRegisterRendererRequestSchema,
  type UpnpRendererDevice,
  type UpnpRendererProfile,
  type UpnpRendererQueueResponse,
  UpnpUpdateQueueRequestSchema,
  type User,
  ValidationError,
} from '@sonora/core';
import { detectLanIpv4ForPeer } from '../dlna.js';
import {
  resolveRadioContentType,
  resolveRadioDlnaContentFeatures,
  resolveRadioStreamExtension,
  shouldTranscodeRadioForDlna,
} from '../radio-relay.js';
import { resolveAudioContentType } from '../stream.js';
import {
  pickBestLanIpv4,
  resolveOutboundLanIpv4,
  type UpnpCastMediaPayload,
} from '../upnp-control-point.js';
import {
  type ApiV1RouteContext,
  assertTrackLibraryAccess,
  resolveAllowedLibraries,
} from './shared.js';

async function resolveCastBaseUrl(
  ctx: ApiV1RouteContext,
  actorUserId: string,
  targetRenderer?: UpnpRendererDevice,
): Promise<string> {
  let dlnaStatus = ctx.dlnaController?.getStatus();
  if (ctx.dlnaController && dlnaStatus && !dlnaStatus.enabled) {
    let explicitlyDisabled = false;
    try {
      explicitlyDisabled =
        ctx.repos.settings.getSetting('dlna.enabled').value === false;
    } catch (err) {
      if (!(err instanceof NotFoundError)) {
        throw err;
      }
    }
    if (explicitlyDisabled) {
      throw new ValidationError(
        'DLNA/UPnP-Streaming ist in den Server-Einstellungen deaktiviert — bitte im Admin-Bereich unter DLNA aktivieren.',
      );
    }
    if (ctx.config.NODE_ENV !== 'test') {
      await ctx.dlnaController.updateSettings({ enabled: true }, actorUserId);
      dlnaStatus = ctx.dlnaController.getStatus();
    }
  }

  let dlnaPort = ctx.config.PORT;
  if (dlnaStatus?.deviceDescriptionUrl) {
    try {
      const parsedDesc = new URL(dlnaStatus.deviceDescriptionUrl);
      if (parsedDesc.port) {
        dlnaPort = Number(parsedDesc.port) || ctx.config.PORT;
      }
      // Honor explicit admin advertiseHost override directly
      if (
        dlnaStatus.advertiseHost &&
        dlnaStatus.advertiseHost.trim().length > 0
      ) {
        return parsedDesc.origin;
      }
    } catch {
      // fall through
    }
  }

  const targetIp = targetRenderer?.ipAddress;
  if (targetIp && targetIp !== '127.0.0.1') {
    const routedIp = await resolveOutboundLanIpv4(targetIp);
    if (routedIp) {
      return `http://${routedIp}:${String(dlnaPort)}`;
    }
    const peerMatchedIp = detectLanIpv4ForPeer(targetIp);
    if (peerMatchedIp && peerMatchedIp !== '127.0.0.1') {
      return `http://${peerMatchedIp}:${String(dlnaPort)}`;
    }
  }

  if (dlnaStatus?.deviceDescriptionUrl) {
    try {
      return new URL(dlnaStatus.deviceDescriptionUrl).origin;
    } catch {
      // fall through
    }
  }

  const detectedLanIp = pickBestLanIpv4();
  if (detectedLanIp) {
    return `http://${detectedLanIp}:${String(dlnaPort)}`;
  }
  return `http://127.0.0.1:${String(dlnaPort)}`;
}

function buildTrackDlnaContentFeatures(
  mime: string,
  container: string,
  transcodedMp3: boolean,
): string {
  const flags = '01700000000000000000000000000000';
  if (transcodedMp3) {
    return `DLNA.ORG_PN=MP3;DLNA.ORG_OP=00;DLNA.ORG_CI=1;DLNA.ORG_FLAGS=${flags}`;
  }
  if (mime === 'audio/mpeg') {
    return `DLNA.ORG_PN=MP3;DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=${flags}`;
  }
  if (mime === 'audio/mp4' && container.toUpperCase() !== 'ALAC') {
    return `DLNA.ORG_PN=AAC_ISO;DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=${flags}`;
  }
  return `DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=${flags}`;
}

function shouldTranscodeTrackForUpnp(
  ext: string,
  container: string,
  sampleRateHz: number | null,
  channels: number | null,
  profile?: UpnpRendererProfile,
): boolean {
  if (
    ext === '.opus' ||
    ext === '.ogg' ||
    ext === '.wv' ||
    ext === '.aiff' ||
    ext === '.aif' ||
    ext === '.dsf' ||
    ext === '.dff' ||
    (channels !== null && channels > 2)
  ) {
    return true;
  }
  if (
    profile === 'teufel-radio' &&
    ((sampleRateHz !== null && sampleRateHz > 48_000) ||
      container.toUpperCase() === 'ALAC')
  ) {
    return true;
  }
  return false;
}

function buildTrackCastPayload(
  repos: ApiV1RouteContext['repos'],
  baseUrl: string,
  trackId: string,
  allowedLibraryIds: string[] | null,
  autoPlay: boolean,
  profile?: UpnpRendererProfile,
): UpnpCastMediaPayload {
  const track = repos.catalog.getActiveEnabledTrackById(trackId);
  assertTrackLibraryAccess(allowedLibraryIds, track.libraryId);

  const rawExt = path.extname(track.filePath).toLowerCase() || '.flac';
  const transcodeMp3 = shouldTranscodeTrackForUpnp(
    rawExt,
    track.container,
    track.sampleRateHz,
    track.channels,
    profile,
  );
  const mimeType = transcodeMp3
    ? 'audio/mpeg'
    : resolveAudioContentType(track.codec, track.filePath);
  const streamUrl = transcodeMp3
    ? `${baseUrl}/dlna/stream/${encodeURIComponent(track.id)}.mp3?format=mp3`
    : `${baseUrl}/dlna/stream/${encodeURIComponent(track.id)}${rawExt}`;

  const albumRow = track.albumId
    ? (() => {
        try {
          return repos.catalog.getAlbumById(track.albumId);
        } catch {
          return null;
        }
      })()
    : null;
  const artist =
    track.artistName ??
    (track.primaryArtistId
      ? (() => {
          try {
            return repos.catalog.getArtistById(track.primaryArtistId).name;
          } catch {
            return null;
          }
        })()
      : null);
  const album = track.albumTitle ?? albumRow?.title ?? null;
  const hasCover = Boolean(track.coverArtPath || albumRow?.coverArtPath);
  const artUrl = hasCover
    ? `${baseUrl}/dlna/cover/${encodeURIComponent(track.albumId ?? track.id)}.jpg`
    : null;

  return {
    streamUrl,
    mimeType,
    contentFeatures: buildTrackDlnaContentFeatures(
      mimeType,
      track.container,
      transcodeMp3,
    ),
    trackId: track.id,
    title: track.title,
    artist,
    album,
    artUrl,
    durationSec:
      track.durationMs > 0
        ? Math.max(1, Math.round(track.durationMs / 1000))
        : null,
    sizeBytes:
      !transcodeMp3 && track.fileSizeBytes > 0 ? track.fileSizeBytes : null,
    isLiveRadio: false,
    autoPlay,
  };
}

/** Macht aus Titeln eine Warteschlange, die der Lautsprecher abspielen kann. */
export async function buildRendererQueue(
  ctx: ApiV1RouteContext,
  user: User,
  renderer: UpnpRendererDevice | undefined,
  trackIds: readonly string[],
  autoPlay: boolean,
): Promise<UpnpCastMediaPayload[]> {
  const baseUrl = await resolveCastBaseUrl(ctx, user.id, renderer);
  const allowedLibraryIds = resolveAllowedLibraries(ctx.repos, user);
  return trackIds.map((trackId) =>
    buildTrackCastPayload(
      ctx.repos,
      baseUrl,
      trackId,
      allowedLibraryIds,
      autoPlay,
      renderer?.profile,
    ),
  );
}

export function registerUpnpRemoteRoutes(ctx: ApiV1RouteContext): void {
  const {
    app,
    repos,
    authenticateRequest,
    requireAuth,
    requireAdmin,
    upnpControlPoint,
  } = ctx;

  app.get(
    '/api/v1/upnp/renderers',
    { preHandler: requireAuth },
    async (_request, reply) => {
      return reply.status(200).send(upnpControlPoint.listRenderers());
    },
  );

  app.post(
    '/api/v1/upnp/renderers/discover',
    { preHandler: requireAuth },
    async (_request, reply) => {
      const discovered = await upnpControlPoint.discoverRenderers();
      return reply.status(200).send(discovered);
    },
  );

  app.post(
    '/api/v1/upnp/renderers/register',
    { preHandler: requireAdmin },
    async (request, reply) => {
      const parsed = UpnpRegisterRendererRequestSchema.safeParse(
        request.body ?? {},
      );
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues[0]?.message ??
            'Ungültige Geräte-URL für UPnP-Registrierung',
        );
      }
      const renderer = await upnpControlPoint.registerRendererByLocation(
        parsed.data.descriptionUrl,
      );
      if (!renderer) {
        throw new ValidationError(
          'Unter dieser LAN-URL wurde kein kompatibler UPnP-MediaRenderer gefunden',
        );
      }
      return reply.status(200).send({ renderer });
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/v1/upnp/renderers/:id/status',
    { preHandler: requireAuth },
    async (request, reply) => {
      const status = await upnpControlPoint.getStatus(request.params.id);
      return reply.status(200).send(status);
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/upnp/renderers/:id/cast',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const parsed = UpnpCastRequestSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues[0]?.message ?? 'Ungültige Cast-Anfrage',
        );
      }

      const targetRenderer = upnpControlPoint
        .listRenderers()
        .renderers.find((r) => r.id === request.params.id);
      const baseUrl = await resolveCastBaseUrl(
        ctx,
        authCtx.user.id,
        targetRenderer,
      );

      if (parsed.data.radioStationId) {
        const station = repos.radioStations.getById(parsed.data.radioStationId);
        const transcodeToMp3 = shouldTranscodeRadioForDlna(station.codec);
        const mimeType = transcodeToMp3
          ? 'audio/mpeg'
          : resolveRadioContentType(station.codec);
        const ext = transcodeToMp3
          ? '.mp3'
          : resolveRadioStreamExtension(station.codec);
        const streamUrl = `${baseUrl}/dlna/radio/${encodeURIComponent(station.id)}${ext}`;
        const artistLabel =
          [station.genre, station.country]
            .filter(
              (p): p is string => typeof p === 'string' && p.trim().length > 0,
            )
            .join(' · ') || 'Internet-Radio';

        const status = await upnpControlPoint.castMedia(request.params.id, {
          streamUrl,
          mimeType,
          contentFeatures: resolveRadioDlnaContentFeatures(
            station.codec,
            transcodeToMp3,
          ),
          radioStationId: station.id,
          title: station.name,
          artist: artistLabel,
          album: 'Internet-Radio',
          artUrl:
            station.faviconUrl && /^https?:\/\//i.test(station.faviconUrl)
              ? station.faviconUrl
              : null,
          isLiveRadio: true,
          autoPlay: parsed.data.autoPlay,
        });
        return reply.status(200).send(status);
      }

      const trackId = parsed.data.trackId;
      if (!trackId) {
        throw new ValidationError('trackId oder radioStationId erforderlich');
      }
      const allowedLibraryIds = resolveAllowedLibraries(repos, authCtx.user);
      const payload = buildTrackCastPayload(
        repos,
        baseUrl,
        trackId,
        allowedLibraryIds,
        parsed.data.autoPlay,
        targetRenderer?.profile,
      );

      const status = await upnpControlPoint.castMedia(
        request.params.id,
        payload,
      );
      return reply.status(200).send(status);
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/upnp/renderers/:id/cast-queue',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const parsed = UpnpCastQueueRequestSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues[0]?.message ?? 'Ungültige Queue-Cast-Anfrage',
        );
      }

      const targetRenderer = upnpControlPoint
        .listRenderers()
        .renderers.find((r) => r.id === request.params.id);
      const payloads = await buildRendererQueue(
        ctx,
        authCtx.user,
        targetRenderer,
        parsed.data.trackIds,
        parsed.data.autoPlay,
      );

      const result = await upnpControlPoint.castQueue(
        request.params.id,
        payloads,
        parsed.data.autoPlay,
        parsed.data,
      );
      return reply.status(200).send(result);
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/v1/upnp/renderers/:id/queue',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const queue = upnpControlPoint.getQueue(request.params.id);
      if (!queue) {
        throw new NotFoundError('Auf diesem Gerät liegt keine Warteschlange');
      }
      const allowed = resolveAllowedLibraries(repos, authCtx.user);
      const known = repos.catalog.getActiveEnabledTracksByIds(queue.trackIds);
      const visible = queue.trackIds.flatMap((trackId, index) => {
        const track = known.get(trackId);
        return track && (!allowed || allowed.includes(track.libraryId))
          ? [{ track, index }]
          : [];
      });
      // With a gap in the list the positions would no longer match the device.
      const isComplete = visible.length === queue.trackIds.length;
      const response: UpnpRendererQueueResponse = {
        revision: queue.revision,
        currentIndex: isComplete ? queue.currentIndex : null,
        tracks: isComplete ? visible.map(({ track }) => track) : [],
      };
      return reply.status(200).send(response);
    },
  );

  app.put<{ Params: { id: string } }>(
    '/api/v1/upnp/renderers/:id/queue',
    { preHandler: requireAuth },
    async (request, reply) => {
      const authCtx = authenticateRequest(request);
      const parsed = UpnpUpdateQueueRequestSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues[0]?.message ?? 'Ungültige Warteschlange',
        );
      }
      const targetRenderer = upnpControlPoint
        .listRenderers()
        .renderers.find((r) => r.id === request.params.id);
      const payloads = await buildRendererQueue(
        ctx,
        authCtx.user,
        targetRenderer,
        parsed.data.trackIds,
        true,
      );
      const status = await upnpControlPoint.updateQueue(
        request.params.id,
        payloads,
        parsed.data,
      );
      return reply.status(200).send(status);
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/v1/upnp/renderers/:id/command',
    { preHandler: requireAuth },
    async (request, reply) => {
      const parsed = UpnpCommandRequestSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues[0]?.message ?? 'Ungültiger UPnP-Befehl',
        );
      }
      const status = await upnpControlPoint.sendCommand(
        request.params.id,
        parsed.data,
      );
      return reply.status(200).send(status);
    },
  );
}
