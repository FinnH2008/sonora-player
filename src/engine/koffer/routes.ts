import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Koffer } from './koffer.js';
import { discoverServers, findServer, KofferError, request } from './server.js';
import type { PackKind } from './view.js';

export const KOFFER = '/__koffer/';
const MAX_BODY = 65_536;
/** Zum Stöbern reicht Lesen; alles andere auf dem Server bleibt tabu. */
const BROWSABLE =
  /^\/api\/v1\/(?:(?:albums|playlists|search)(?:\?|$)|cover\/[\w-]+(?:\?|$))/;
const KINDS: readonly unknown[] = ['album', 'playlist', 'favorites', 'track'];

function isSame(given: string, expected: string): boolean {
  const [a, b] = [Buffer.from(given), Buffer.from(expected)];
  return a.length === b.length && timingSafeEqual(a, b);
}

function isAllowed({ headers }: IncomingMessage, token: string): boolean {
  const session = /(?:^|;\s*)sonora_session=([^;]*)/.exec(headers.cookie ?? '');
  return isSame(session?.[1] ?? '', token);
}

async function readJson(
  message: IncomingMessage,
): Promise<Record<string, unknown>> {
  // Eine fremde Seite kann diesen Typ nicht ohne Rückfrage schicken.
  if (!message.headers['content-type']?.startsWith('application/json')) {
    throw new KofferError('Erwartet wird JSON.', 415);
  }
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of message as AsyncIterable<Buffer>) {
    size += part.length;
    if (size > MAX_BODY) throw new KofferError('Das ist zu viel.', 413);
    parts.push(part);
  }
  const body: unknown = JSON.parse(Buffer.concat(parts).toString() || '{}');
  if (typeof body !== 'object' || body === null) {
    throw new KofferError('Erwartet wird ein Objekt.');
  }
  return body as Record<string, unknown>;
}

function text(value: unknown): string {
  if (typeof value !== 'string' || value === '') {
    throw new KofferError('Da fehlt noch etwas.');
  }
  return value;
}

function reply(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  response.end(JSON.stringify(body));
}

/** Beantwortet alles unter /__koffer/. Den Rest kennt nur Sonora selbst. */
export function kofferRoutes(koffer: Koffer, token: string) {
  const browse = async (
    route: string,
    response: ServerResponse,
  ): Promise<void> => {
    const { login } = koffer;
    if (!BROWSABLE.test(route)) throw new KofferError('Unbekannt.', 404);
    if (!login) {
      throw new KofferError('Melde dich zuerst an deinem Server an.', 401);
    }
    const answer = await request(login.origin, route, {}, login.key);
    const type = answer.headers.get('content-type') ?? '';
    const isCover = route.startsWith('/api/v1/cover/');
    if (!(isCover ? /^image\/(?!svg)/ : /^application\/json/).test(type)) {
      throw new KofferError('Damit kann der Koffer nichts anfangen.', 502);
    }
    response.writeHead(200, {
      'content-type': type,
      'x-content-type-options': 'nosniff',
      'cache-control': isCover ? 'private, max-age=86400' : 'no-store',
    });
    response.end(Buffer.from(await answer.arrayBuffer()));
  };

  const act = async (
    name: string,
    body: Record<string, unknown>,
  ): Promise<unknown> => {
    switch (name) {
      case 'discover':
        return { servers: await discoverServers() };
      case 'find':
        return findServer(text(body.address));
      case 'sign-in':
        await koffer.signIn(
          text(body.address),
          text(body.username),
          text(body.password),
        );
        break;
      case 'sign-out':
        await koffer.signOut();
        break;
      case 'pack':
      case 'unpack':
        if (!KINDS.includes(body.kind)) throw new KofferError('Unbekannt.');
        await koffer[name](body.kind as PackKind, text(body.id));
        break;
      case 'options':
        koffer.setOptions({
          ...(typeof body.isPaused === 'boolean' && { isPaused: body.isPaused }),
          ...(typeof body.isCompact === 'boolean' && {
            isCompact: body.isCompact,
          }),
          ...(typeof body.place === 'string' && { place: body.place }),
        });
        break;
      case 'retry':
        await koffer.retry();
        break;
      default:
        throw new KofferError('Unbekannt.', 404);
    }
    return koffer.view();
  };

  const answer = async (
    message: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> => {
    if (!isAllowed(message, token)) {
      throw new KofferError('Das geht nur in der App.', 401);
    }
    const route = (message.url ?? '').slice(KOFFER.length);
    if (message.method === 'POST') {
      reply(response, 200, await act(route, await readJson(message)));
    } else if (message.method === 'GET' && route === 'state') {
      reply(response, 200, await koffer.view());
    } else if (message.method === 'GET' && route.startsWith('server/')) {
      await browse(route.slice('server'.length), response);
    } else {
      throw new KofferError('Unbekannt.', 404);
    }
  };

  return (message: IncomingMessage, response: ServerResponse): void => {
    answer(message, response).catch((error: unknown) => {
      if (response.headersSent) {
        response.destroy();
        return;
      }
      const isKnown = error instanceof KofferError;
      if (!isKnown) console.error('Koffer:', error);
      reply(response, isKnown ? error.status || 503 : 500, {
        message: isKnown ? error.message : 'Das hat nicht geklappt.',
      });
    });
  };
}
