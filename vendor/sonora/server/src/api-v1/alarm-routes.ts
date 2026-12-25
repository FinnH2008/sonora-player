import {
  type AlarmsResponse,
  type SaveAlarmRequest,
  SaveAlarmRequestSchema,
  ToggleAlarmRequestSchema,
  type User,
  ValidationError,
} from '@sonora/core';
import type { SaveAlarmInput, StoredAlarm } from '@sonora/db';
import { type AlarmClock, nextRunIso } from '../alarm-clock.js';
import type { ApiV1RouteContext } from './shared.js';
import { buildRendererQueue } from './upnp-remote-routes.js';

const MAX_ALARMS_PER_USER = 20;

interface AlarmParams {
  Params: { id: string };
}

export function registerAlarmRoutes(
  ctx: ApiV1RouteContext,
  alarmClock: AlarmClock,
): void {
  const { app, repos, authenticateRequest, requireAuth, upnpControlPoint } =
    ctx;
  const guarded = { preHandler: requireAuth };

  /** Jede Antwort ist die ganze Liste, so bleibt die App ohne Nachfragen aktuell. */
  function listAlarms(userId: string): AlarmsResponse {
    return {
      alarms: repos.alarms
        .listForUser(userId)
        .map((alarm) => alarmClock.withRing(alarm)),
    };
  }

  function parseAlarm(body: unknown): SaveAlarmRequest {
    const parsed = SaveAlarmRequestSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new ValidationError(
        parsed.error.issues[0]?.message ?? 'Ungültiger Wecker',
      );
    }
    return parsed.data;
  }

  /** Beim Ändern darf der bisherige Lautsprecher gerade ausgeschaltet sein. */
  async function completeAlarm(
    user: User,
    request: SaveAlarmRequest,
    previous?: StoredAlarm,
  ): Promise<SaveAlarmInput> {
    const renderer = upnpControlPoint
      .listRenderers()
      .renderers.find((device) => device.id === request.rendererId);
    const kept =
      previous?.rendererId === request.rendererId ? previous : undefined;
    if (!renderer && !kept) {
      throw new ValidationError(
        'Dieser Lautsprecher ist gerade nicht im Netz. Schalte ihn ein und suche noch einmal.',
      );
    }
    if (renderer && !renderer.supportsVolume) {
      throw new ValidationError(
        'Bei diesem Lautsprecher lässt sich die Lautstärke nicht steuern. Zum sanften Wecken braucht es das.',
      );
    }
    // Meldet gleich beim Stellen, wenn Sonora keine Lautsprecher beliefern darf.
    if (renderer) await buildRendererQueue(ctx, user, renderer, [], true);
    return {
      ...request,
      rendererName: renderer?.friendlyName ?? kept?.rendererName ?? '',
      rendererLocation:
        upnpControlPoint.getRendererLocation(request.rendererId) ??
        kept?.rendererLocation ??
        null,
      nextRunAt: nextRunIso(request, Date.now()),
    };
  }

  app.get('/api/v1/alarms', guarded, async (request, reply) => {
    const { user } = authenticateRequest(request);
    return reply.status(200).send(listAlarms(user.id));
  });

  app.post('/api/v1/alarms', guarded, async (request, reply) => {
    const { user } = authenticateRequest(request);
    const alarm = await completeAlarm(user, parseAlarm(request.body));
    if (repos.alarms.listForUser(user.id).length >= MAX_ALARMS_PER_USER) {
      throw new ValidationError(
        `Mehr als ${String(MAX_ALARMS_PER_USER)} Wecker gehen nicht. Lösche erst einen alten.`,
      );
    }
    repos.alarms.create(user.id, alarm);
    return reply.status(201).send(listAlarms(user.id));
  });

  app.put<AlarmParams>(
    '/api/v1/alarms/:id',
    guarded,
    async (request, reply) => {
      const { user } = authenticateRequest(request);
      const previous = repos.alarms.getForUser(request.params.id, user.id);
      repos.alarms.update(
        previous.id,
        user.id,
        await completeAlarm(user, parseAlarm(request.body), previous),
      );
      return reply.status(200).send(listAlarms(user.id));
    },
  );

  app.patch<AlarmParams>(
    '/api/v1/alarms/:id',
    guarded,
    async (request, reply) => {
      const { user } = authenticateRequest(request);
      const alarm = repos.alarms.getForUser(request.params.id, user.id);
      const parsed = ToggleAlarmRequestSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        throw new ValidationError('Bitte gib an, ob der Wecker an sein soll.');
      }
      repos.alarms.schedule(
        alarm.id,
        nextRunIso({ ...alarm, ...parsed.data }, Date.now()),
      );
      return reply.status(200).send(listAlarms(user.id));
    },
  );

  app.delete<AlarmParams>(
    '/api/v1/alarms/:id',
    guarded,
    async (request, reply) => {
      const { user } = authenticateRequest(request);
      const alarm = repos.alarms.getForUser(request.params.id, user.id);
      if (alarmClock.withRing(alarm).ring) await alarmClock.stop(alarm.id);
      repos.alarms.remove(alarm.id, user.id);
      return reply.status(200).send(listAlarms(user.id));
    },
  );

  app.post<AlarmParams>(
    '/api/v1/alarms/:id/test',
    guarded,
    async (request, reply) => {
      const { user } = authenticateRequest(request);
      const alarm = repos.alarms.getForUser(request.params.id, user.id);
      await alarmClock.test(alarm);
      if (!alarmClock.withRing(alarm).ring) {
        throw new ValidationError(
          `${alarm.rendererName} antwortet nicht. Ist der Lautsprecher an und im selben Netz?`,
        );
      }
      return reply.status(200).send(listAlarms(user.id));
    },
  );

  for (const action of ['snooze', 'stop'] as const) {
    app.post<AlarmParams>(
      `/api/v1/alarms/:id/${action}`,
      guarded,
      async (request, reply) => {
        const { user } = authenticateRequest(request);
        const alarm = repos.alarms.getForUser(request.params.id, user.id);
        await alarmClock[action](alarm.id);
        return reply.status(200).send(listAlarms(user.id));
      },
    );
  }
}
