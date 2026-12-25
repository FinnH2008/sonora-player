import {
  UpdateLanHttpsRequestSchema,
  NotFoundError,
  ValidationError,
} from '@sonora/core';
import { LAN_HTTPS_SETTING_KEY } from '../lan-https.js';
import type { ApiV1RouteContext } from './shared.js';

/** Encrypted address for the home network with Sonora's own certificate. */
export function registerLanHttpsRoutes(ctx: ApiV1RouteContext): void {
  const { app, repos, lanHttps, authenticateRequest, requireAdmin } = ctx;

  // Public: the sign-in page offers the secure address before anyone signs in.
  app.get('/api/v1/lan-https', async (_request, reply) =>
    reply.status(200).send({ port: lanHttps.getPort() }),
  );

  // Public: a certificate holds no secret, and a phone fetches it unsigned.
  app.get('/api/v1/lan-https/certificate', async (_request, reply) => {
    const certificate = lanHttps.getAuthorityCertificate();
    if (!certificate) {
      throw new NotFoundError('Es gibt noch kein eigenes Zertifikat.');
    }
    return reply
      .header('Content-Type', 'application/x-x509-ca-cert')
      .header('Content-Disposition', 'attachment; filename="sonora.crt"')
      .header('Cache-Control', 'no-store')
      .status(200)
      .send(certificate);
  });

  app.get(
    '/api/v1/admin/lan-https',
    { preHandler: requireAdmin },
    async (_request, reply) => reply.status(200).send(lanHttps.getStatus()),
  );

  app.put(
    '/api/v1/admin/lan-https',
    { preHandler: requireAdmin },
    async (request, reply) => {
      const { user } = authenticateRequest(request);
      const parsed = UpdateLanHttpsRequestSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new ValidationError(
          parsed.error.issues.map((issue) => issue.message).join('; '),
        );
      }
      const { enabled } = parsed.data;
      const status = await lanHttps.setEnabled(enabled, {
        requestHost: request.hostname,
        userId: user.id,
      });
      repos.auditLog.append({
        actorUserId: user.id,
        action: 'admin.setting_updated',
        targetType: 'setting',
        targetId: LAN_HTTPS_SETTING_KEY,
        ipAddress: request.ip,
        metadata: { enabled },
      });
      return reply.status(200).send(status);
    },
  );
}
