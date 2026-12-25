import type { KofferView, PackKind } from '../../engine/koffer/view.js';

const BASE = '/__koffer/';
const OPEN = 'sonora:koffer';

export function openKoffer(): void {
  window.dispatchEvent(new Event(OPEN));
}

export function onOpenKoffer(open: () => void): () => void {
  window.addEventListener(OPEN, open);
  return () => {
    window.removeEventListener(OPEN, open);
  };
}

async function read<T>(response: Response): Promise<T> {
  const body = (await response.json()) as T & { message?: string };
  if (!response.ok) {
    throw new Error(body.message ?? 'Das hat nicht geklappt.');
  }
  return body;
}

export async function readKoffer(): Promise<KofferView> {
  return read(await fetch(`${BASE}state`));
}

/** Liest vom eigenen Server, der Kern hängt den Zugang an. */
export async function browse<T>(route: string): Promise<T> {
  return read(await fetch(`${BASE}server/api/v1/${route}`));
}

export function serverCover(id: string): string {
  return `${BASE}server/api/v1/cover/${encodeURIComponent(id)}?size=128`;
}

interface Calls {
  'sign-in': { address: string; username: string; password: string };
  'sign-out': object;
  pack: { kind: PackKind; id: string };
  unpack: { kind: PackKind; id: string };
  options: { isPaused?: boolean; isCompact?: boolean; place?: string };
  retry: object;
}

async function post<T>(name: string, body: object): Promise<T> {
  return read(
    await fetch(BASE + name, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  );
}

export function callKoffer<T extends keyof Calls>(
  name: T,
  body: Calls[T],
): Promise<KofferView> {
  return post(name, body);
}

export function discover(): Promise<{
  servers: { origin: string; name: string }[];
}> {
  return post('discover', {});
}
