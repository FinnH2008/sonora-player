import fs from 'node:fs/promises';
import os from 'node:os';

/** Ein Fehler mit einem Satz, den die Oberfläche so zeigen darf. */
export class KofferError extends Error {
  constructor(
    message: string,
    /** 0: Der Server war nicht zu erreichen. */
    readonly status = 400,
  ) {
    super(message);
    this.name = 'KofferError';
  }
}

export interface ServerIdentity {
  origin: string;
  name: string;
}

export interface Login {
  origin: string;
  name: string;
  username: string;
  /** Ein Zugang wie unter „Konto & Zugänge“: gilt, bis ihn jemand widerruft. */
  key: string;
  keyId: string;
}

const PORT = 3000;
const PARALLEL = 48;
const ANSWER_MS = 30_000;
/** Kommt so lange nichts mehr, ist die Verbindung tot. */
const SILENCE_MS = 45_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Fragt eine Adresse, ob dort ein Sonora-Server antwortet. */
async function identify(
  origin: string,
  timeoutMs: number,
): Promise<ServerIdentity | null> {
  const ask = async (route: string): Promise<unknown> => {
    const response = await fetch(origin + route, {
      headers: { accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
    return response.ok ? ((await response.json()) as unknown) : null;
  };
  const health = await ask('/healthz');
  if (!isRecord(health) || typeof health.appName !== 'string') return null;
  const session = await ask('/api/auth/session');
  return isRecord(session) && typeof session.setupRequired === 'boolean'
    ? { origin, name: health.appName }
    : null;
}

/** Welche Adressen zu einer Eingabe wie „musik.example.de“ passen könnten. */
export function candidateOrigins(input: string): string[] {
  const text = input.trim();
  const parse = (raw: string): URL | null => {
    try {
      const url = new URL(raw);
      return /^https?:$/.test(url.protocol) ? url : null;
    } catch {
      return null;
    }
  };
  if (text === '') return [];
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
    const origin = parse(text)?.origin;
    return origin ? [origin] : [];
  }
  const plain = parse(`http://${text}`);
  const secure = parse(`https://${text}`);
  if (!plain || !secure) return [];
  const { hostname, port } = plain;
  const isLocal =
    /^[\d.]+$/.test(hostname) ||
    hostname.startsWith('[') ||
    !hostname.includes('.') ||
    /\.(?:local|lan|home|fritz\.box|internal)$/.test(hostname);
  if (!isLocal) return [secure.origin, plain.origin];
  return port === ''
    ? [`${plain.origin}:${String(PORT)}`, plain.origin, secure.origin]
    : [plain.origin, secure.origin];
}

export async function findServer(input: string): Promise<ServerIdentity> {
  const origins = candidateOrigins(input);
  if (origins.length === 0) {
    throw new KofferError(
      'Das ist keine Adresse. Sie sieht zum Beispiel so aus: 192.168.1.20:3000',
    );
  }
  let hasAnswer = false;
  const answers = await Promise.all(
    origins.map(async (origin) => {
      try {
        const found = await identify(origin, 8000);
        hasAnswer ||= found === null;
        return found;
      } catch (error) {
        hasAnswer ||= error instanceof SyntaxError;
        return null;
      }
    }),
  );
  const found = answers.find((answer) => answer !== null);
  if (found) return found;
  throw new KofferError(
    hasAnswer
      ? 'Dort antwortet etwas, aber kein Sonora. Stimmt der Port?'
      : 'Unter dieser Adresse antwortet kein Sonora. Läuft der Server, und bist du im richtigen WLAN?',
  );
}

/** Alle Nachbarn in den eigenen Heimnetzen, je Netz höchstens 254. */
export function neighbours(
  interfaces: ReturnType<typeof os.networkInterfaces>,
): string[] {
  const networks = new Set<string>();
  for (const { family, internal, address } of Object.values(
    interfaces,
  ).flatMap((entries) => entries ?? [])) {
    if (
      family === 'IPv4' &&
      !internal &&
      /^(?:10|192\.168|172\.(?:1[6-9]|2\d|3[01]))\./.test(address)
    ) {
      networks.add(address.split('.').slice(0, 3).join('.'));
    }
  }
  return [...networks]
    .slice(0, 3)
    .flatMap((network) =>
      Array.from({ length: 254 }, (_, i) => `${network}.${String(i + 1)}`),
    );
}

/** Sucht im Heimnetz nach Sonora, nur auf ausdrücklichen Wunsch. */
export async function discoverServers(
  hosts = neighbours(os.networkInterfaces()),
): Promise<ServerIdentity[]> {
  const waiting = [...hosts];
  const found: ServerIdentity[] = [];
  const work = async (): Promise<void> => {
    for (let host = waiting.shift(); host; host = waiting.shift()) {
      const server = await identify(
        `http://${host}:${String(PORT)}`,
        1500,
      ).catch(() => null);
      if (server) found.push(server);
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, work));
  return found;
}

async function problemOf(response: Response): Promise<KofferError> {
  const body = (await response.json().catch(() => null)) as unknown;
  const error = isRecord(body) ? body.error : null;
  const text = isRecord(error) ? error.message : null;
  return new KofferError(
    typeof text === 'string' && text
      ? text
      : `Der Server hat mit ${String(response.status)} geantwortet.`,
    response.status,
  );
}

/** Eine Anfrage mit Zugang. Umleitungen folgt sie nie, sonst wanderte der Schlüssel mit. */
export async function request(
  origin: string,
  route: string,
  init: RequestInit = {},
  key?: string,
): Promise<Response> {
  const headers = new Headers(init.headers);
  if (key) headers.set('authorization', `Bearer ${key}`);
  let response: Response;
  try {
    response = await fetch(origin + route, {
      signal: AbortSignal.timeout(ANSWER_MS),
      ...init,
      headers,
      redirect: 'error',
    });
  } catch (error) {
    if (init.signal?.aborted) throw error;
    throw new KofferError('Der Server ist gerade nicht erreichbar.', 0);
  }
  // Der Proxy davor lebt, Sonora dahinter nicht.
  const type = response.headers.get('content-type') ?? '';
  if ([502, 503, 504].includes(response.status) && !type.includes('json')) {
    throw new KofferError('Der Server ist gerade nicht erreichbar.', 0);
  }
  if (!response.ok) throw await problemOf(response);
  return response;
}

function jsonBody(body: unknown): RequestInit {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  };
}

/** Das Passwort bleibt nirgends liegen: Es wird sofort gegen einen Zugang getauscht. */
export async function signIn(
  input: string,
  username: string,
  password: string,
): Promise<Login> {
  const { origin, name } = await findServer(input);
  const answer = (await (
    await request(origin, '/api/auth/login', jsonBody({ username, password }))
  ).json()) as { user: { username: string }; sessionToken: string };
  const session = { 'x-sonora-session': answer.sessionToken };
  const post = (route: string, body: unknown) => {
    const init = jsonBody(body);
    return request(origin, route, {
      ...init,
      headers: { ...(init.headers as Record<string, string>), ...session },
    });
  };
  const created = (await (
    await post('/api/auth/api-keys', { label: 'Koffer auf dem Handy' })
  ).json()) as { apiKey: string; record: { id: string } };
  await post('/api/auth/logout', {}).catch(() => undefined);
  return {
    origin,
    name,
    username: answer.user.username,
    key: created.apiKey,
    keyId: created.record.id,
  };
}

export async function signOut({ origin, key, keyId }: Login): Promise<void> {
  const route = `/api/auth/api-keys/${encodeURIComponent(keyId)}`;
  await request(origin, route, { method: 'DELETE' }, key);
}

/** Lädt in eine Datei und gibt die Größe zurück. Verstummt der Server, ist nach einer Weile Schluss. */
export async function download(
  { origin, key }: Login,
  route: string,
  file: string,
  abort: AbortController,
  onBytes: (count: number) => void,
): Promise<number> {
  let heardAt = Date.now();
  const watch = setInterval(() => {
    if (Date.now() - heardAt < SILENCE_MS) return;
    abort.abort(new KofferError('Der Server ist gerade nicht erreichbar.', 0));
  }, 5000);
  const target = await fs.open(file, 'w');
  let size = 0;
  try {
    const response = await request(origin, route, { signal: abort.signal }, key);
    for await (const chunk of response.body ?? []) {
      heardAt = Date.now();
      await target.writeFile(chunk);
      size += chunk.length;
      onBytes(size);
    }
    const expected = Number(response.headers.get('content-length') ?? size);
    if (size === 0 || size !== expected) {
      throw new KofferError('Der Titel kam nur halb an.', 502);
    }
    return size;
  } finally {
    clearInterval(watch);
    await target.close();
  }
}
