import { z } from 'zod';

/** So lange darf eine Antwort auf sich warten lassen, bevor sie als tot gilt. */
const ANSWER_TIMEOUT_MS = 8000;
const STALL_TIMEOUT_MS = 120_000;

const PullLineSchema = z.object({
  status: z.string().optional(),
  error: z.string().optional(),
  digest: z.string().optional(),
  total: z.number().nonnegative().optional(),
  completed: z.number().nonnegative().optional(),
});

export interface ModelDownload {
  model: string;
  /** Prozent, sobald Ollama die Größe nennt. */
  percent: number | null;
}

export interface AiModelLoader {
  /** Lädt das Modell, falls es fehlt. `null`: kein Ollama, also keine Hilfe möglich. */
  ensure(baseUrl: string, model: string): Promise<'ready' | 'loading' | null>;
  getDownload(): ModelDownload | null;
  getProblem(): string | null;
  /** Bricht einen laufenden Download ab; Ollama macht später dort weiter. */
  stop(): void;
  close(): void;
}

function describeProblem(model: string, detail: string): string {
  if (/newer version|requires.*version/i.test(detail)) {
    return `Für das Modell „${model}“ ist dein Ollama zu alt. Lade das Image ollama/ollama neu herunter und starte den Container neu.`;
  }
  if (/no space|disk/i.test(detail)) {
    return `Für das Modell „${model}“ ist nicht genug Speicherplatz frei.`;
  }
  if (/not exist|not found|manifest/i.test(detail)) {
    return `Ein Modell namens „${model}“ gibt es bei Ollama nicht.`;
  }
  return `Das Modell „${model}“ ließ sich nicht laden. Sonora versucht es beim nächsten Wunsch noch einmal.`;
}

/**
 * Holt ein fehlendes Modell über die eigene Schnittstelle von Ollama. So
 * braucht niemand eine Kommandozeile, und ein abgebrochener Download geht beim
 * nächsten Versuch weiter.
 */
export function createAiModelLoader(
  options: {
    onProblem?: (model: string, detail: string) => void;
    onLoaded?: (model: string) => void;
  } = {},
): AiModelLoader {
  const closing = new AbortController();
  let download: ModelDownload | null = null;
  let problem: string | null = null;
  let pulling: AbortController | null = null;
  let wanted: string | null = null;

  const stop = () => {
    pulling?.abort();
    pulling = null;
    download = null;
    problem = null;
  };

  async function ask(url: string, body?: unknown): Promise<Response> {
    return fetch(url, {
      method: body === undefined ? 'GET' : 'POST',
      redirect: 'error',
      ...(body === undefined
        ? {}
        : {
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          }),
      signal: AbortSignal.any([
        closing.signal,
        AbortSignal.timeout(ANSWER_TIMEOUT_MS),
      ]),
    });
  }

  async function pull(
    root: string,
    target: ModelDownload,
    stopped: AbortSignal,
  ): Promise<void> {
    const stalled = new AbortController();
    let timer = setTimeout(() => {
      stalled.abort();
    }, STALL_TIMEOUT_MS);
    try {
      const response = await fetch(`${root}/api/pull`, {
        method: 'POST',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: target.model, stream: true }),
        signal: AbortSignal.any([closing.signal, stopped, stalled.signal]),
      });
      const layers = new Map<string, { total: number; completed: number }>();
      let isComplete = false;
      const readLine = (line: string): string | null => {
        if (!line.trim()) return null;
        const parsed = PullLineSchema.safeParse(JSON.parse(line));
        if (!parsed.success) return null;
        const { error, status, digest, total, completed } = parsed.data;
        if (error) return error;
        if (status === 'success') isComplete = true;
        if (digest && total) {
          layers.set(digest, { total, completed: completed ?? 0 });
          let all = 0;
          let done = 0;
          for (const layer of layers.values()) {
            all += layer.total;
            done += layer.completed;
          }
          target.percent = Math.min(99, Math.floor((done / all) * 100));
        }
        return null;
      };
      const decoder = new TextDecoder();
      let rest = '';
      let failure: string | null = null;
      if (response.body) {
        for await (const chunk of response.body) {
          clearTimeout(timer);
          timer = setTimeout(() => {
            stalled.abort();
          }, STALL_TIMEOUT_MS);
          const lines = (
            rest + decoder.decode(chunk as Uint8Array, { stream: true })
          ).split('\n');
          rest = lines.pop() ?? '';
          for (const line of lines) failure ??= readLine(line);
        }
      }
      failure ??= readLine(rest);
      if (stopped.aborted) return;
      if (failure !== null || !isComplete) {
        const detail = failure ?? `HTTP ${String(response.status)}`;
        problem = describeProblem(target.model, detail);
        options.onProblem?.(target.model, detail);
        return;
      }
      options.onLoaded?.(target.model);
    } catch (err) {
      if (closing.signal.aborted || stopped.aborted) return;
      const detail = err instanceof Error ? err.message : 'unknown error';
      problem = describeProblem(target.model, detail);
      options.onProblem?.(target.model, detail);
    } finally {
      clearTimeout(timer);
      if (download === target) download = null;
    }
  }

  return {
    async ensure(baseUrl, model) {
      if (download?.model === model) return 'loading';
      // Ein anderes Modell ist gewünscht: Der alte Download hat ausgedient.
      stop();
      wanted = model;
      const root = baseUrl.replace(/\/v1\/?$/, '');
      try {
        const version = await ask(`${root}/api/version`);
        await version.body?.cancel();
        if (!version.ok) return null;
        const show = await ask(`${root}/api/show`, { model });
        await show.body?.cancel();
        if (show.ok) {
          problem = null;
          return 'ready';
        }
      } catch {
        return null;
      }
      // Zwischen den Fragen kann ein anderer Wunsch schon begonnen haben.
      if (!download && wanted === model && !closing.signal.aborted) {
        problem = null;
        const target: ModelDownload = { model, percent: null };
        download = target;
        pulling = new AbortController();
        void pull(root, target, pulling.signal);
      }
      return 'loading';
    },
    getDownload: () => download,
    getProblem: () => problem,
    stop,
    close: () => {
      closing.abort();
    },
  };
}
