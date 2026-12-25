import {
  type AdminAiResponse,
  type AiKeepAwake,
  UpstreamError,
} from '@sonora/core';
import { z } from 'zod';

const ANSWER_TIMEOUT_MS = 4000;
/** Ein großes Modell von einer langsamen Platte zu lesen dauert. */
const WAKE_TIMEOUT_MS = 300_000;

const VersionSchema = z.object({ version: z.string() });
const TagsSchema = z.object({
  models: z.array(z.object({ name: z.string(), size: z.number() })),
});
const RunningSchema = z.object({
  models: z.array(z.object({ name: z.string() })),
});
const OpenAiModelsSchema = z.object({
  data: z.array(z.object({ id: z.string() })),
});

const KEEP_ALIVE: Readonly<Record<AiKeepAwake, string | number>> = {
  short: '5m',
  hour: '1h',
  always: -1,
};

export type AiEngineState = Pick<AdminAiResponse, 'engine' | 'models'> & {
  /** Modelle, die gerade im Arbeitsspeicher liegen. */
  running: string[];
};

const rootOf = (baseUrl: string) => baseUrl.replace(/\/v1\/?$/, '');

/** Ollama ergänzt „:latest“, wenn ein Name keine Fassung nennt. */
export function isSameModel(a: string, b: string): boolean {
  const full = (name: string) => (name.includes(':') ? name : `${name}:latest`);
  return full(a) === full(b);
}

async function read<T>(
  url: string,
  schema: z.ZodType<T>,
  apiKey = '',
): Promise<T | null> {
  try {
    const response = await fetch(url, {
      redirect: 'error',
      headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
      signal: AbortSignal.timeout(ANSWER_TIMEOUT_MS),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    return schema.safeParse(await response.json()).data ?? null;
  } catch {
    return null;
  }
}

/** Fragt, was unter der Adresse läuft und welche Modelle dort liegen. */
export async function readAiEngine(
  baseUrl: string,
  apiKey: string,
): Promise<AiEngineState> {
  const root = rootOf(baseUrl);
  const [version, tags, running] = await Promise.all([
    read(`${root}/api/version`, VersionSchema),
    read(`${root}/api/tags`, TagsSchema),
    read(`${root}/api/ps`, RunningSchema),
  ]);
  if (version) {
    return {
      engine: { kind: 'ollama', version: version.version },
      models: (tags?.models ?? []).map(({ name, size }) => ({
        name,
        sizeBytes: size,
      })),
      running: (running?.models ?? []).map(({ name }) => name),
    };
  }
  const list = await read(`${baseUrl}/models`, OpenAiModelsSchema, apiKey);
  return {
    engine: { kind: list ? 'other' : 'unreachable', version: null },
    models: (list?.data ?? []).map(({ id }) => ({ name: id, sizeBytes: null })),
    running: [],
  };
}

/**
 * Hält ein Modell im Arbeitsspeicher oder gibt ihn sofort frei. Eine Anfrage
 * ohne Text lädt bei Ollama nur das Modell und stellt die Zeit neu ein.
 */
export async function keepModelAwake(
  baseUrl: string,
  model: string,
  keep: AiKeepAwake | 'release',
  signal: AbortSignal,
): Promise<void> {
  try {
    const response = await fetch(`${rootOf(baseUrl)}/api/generate`, {
      method: 'POST',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        keep_alive: keep === 'release' ? 0 : KEEP_ALIVE[keep],
      }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(WAKE_TIMEOUT_MS)]),
    });
    await response.body?.cancel();
  } catch {
    // Nur eine Bequemlichkeit: Ohne sie lädt das Modell beim nächsten Wunsch.
  }
}

export async function removeModel(
  baseUrl: string,
  model: string,
): Promise<void> {
  let status: number;
  try {
    const response = await fetch(`${rootOf(baseUrl)}/api/delete`, {
      method: 'DELETE',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model }),
      signal: AbortSignal.timeout(15_000),
    });
    await response.body?.cancel();
    status = response.status;
  } catch {
    throw new UpstreamError('Ollama ist gerade nicht erreichbar.');
  }
  // 404: schon weg, also am Ziel.
  if (status >= 400 && status !== 404) {
    throw new UpstreamError(`„${model}“ ließ sich nicht löschen.`);
  }
}
