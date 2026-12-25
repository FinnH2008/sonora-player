import type { AdminAiResponse } from '@sonora/core';

/** Was das magische Auge zeigt. */
export type EyeMood = 'off' | 'loading' | 'ready' | 'thinking' | 'trouble';

export interface AiFace {
  mood: EyeMood;
  title: string;
  text: string;
  percent: number | null;
}

export interface AiModelChoice {
  name: string;
  label: string;
  hint: string;
  /** Größe des Downloads oder, wenn schon da, auf der Platte. */
  sizeBytes: number | null;
  isInstalled: boolean;
  /** Ollama ist da und holt das Modell, sobald man es wählt. */
  canDownload: boolean;
  isRemovable: boolean;
}

const GB = 1_000_000_000;

/** Von Sonora mit deutschen Wünschen geprüfte Modelle. */
const KNOWN_MODELS = [
  {
    name: 'gemma4:e2b',
    label: 'Gemma 4 E2B',
    hint: 'Empfohlen. Schnell und versteht Wünsche gut.',
    sizeBytes: 4.6 * GB,
  },
  {
    name: 'qwen3:4b-instruct',
    label: 'Qwen 3 4B',
    hint: 'Für Server mit wenig Speicher. Lässt sich mehr Zeit.',
    sizeBytes: 2.5 * GB,
  },
  {
    name: 'gemma4:e4b',
    label: 'Gemma 4 E4B',
    hint: 'Der große Bruder. Lohnt sich mit Grafikkarte.',
    sizeBytes: 6.6 * GB,
  },
] as const;

export function formatGigabytes(bytes: number): string {
  return bytes < GB / 10
    ? `${String(Math.max(1, Math.round(bytes / 1_000_000)))} MB`
    : `${(bytes / GB).toLocaleString('de-DE', { maximumFractionDigits: 1 })} GB`;
}

const fullName = (name: string) =>
  name.includes(':') ? name : `${name}:latest`;

export function isSameModel(a: string, b: string): boolean {
  return fullName(a) === fullName(b);
}

export function modelLabel(name: string): string {
  return (
    KNOWN_MODELS.find((item) => isSameModel(item.name, name))?.label ?? name
  );
}

/** Geprüfte Modelle zuerst, dann alles, was sonst noch auf dem Server liegt. */
export function listModelChoices(
  ai: Pick<AdminAiResponse, 'engine' | 'models' | 'model' | 'enabled'>,
): AiModelChoice[] {
  const isOllama = ai.engine.kind !== 'other';
  const choices: AiModelChoice[] = [];
  const add = (item: {
    name: string;
    label: string;
    hint: string;
    sizeBytes: number | null;
  }) => {
    if (choices.some(({ name }) => isSameModel(name, item.name))) return;
    const installed = ai.models.find(({ name }) =>
      isSameModel(name, item.name),
    );
    choices.push({
      ...item,
      sizeBytes: installed?.sizeBytes ?? item.sizeBytes,
      isInstalled: installed !== undefined,
      canDownload: installed === undefined && ai.engine.kind === 'ollama',
      isRemovable:
        installed !== undefined &&
        isOllama &&
        !(ai.enabled && isSameModel(ai.model, item.name)),
    });
  };
  if (isOllama) for (const item of KNOWN_MODELS) add(item);
  const others = [...ai.models].sort((a, b) => a.name.localeCompare(b.name));
  for (const { name, sizeBytes } of others) {
    add({ name, label: name, hint: 'Liegt auf deinem Server.', sizeBytes });
  }
  add({
    name: ai.model,
    label: ai.model,
    hint: 'Von dir eingetragen.',
    sizeBytes: null,
  });
  return choices;
}

export function describeAi(
  ai: AdminAiResponse,
  thinkingSeconds: number | null,
  isStandalone: boolean,
): AiFace {
  const label = modelLabel(ai.model);
  const face = (
    mood: EyeMood,
    title: string,
    text: string,
    percent: number | null = null,
  ): AiFace => ({ mood, title, text, percent });

  if (!ai.enabled) {
    const choice = listModelChoices(ai).find(({ name }) =>
      isSameModel(name, ai.model),
    );
    const needsDownload =
      ai.engine.kind === 'ollama' && !choice?.isInstalled && choice?.sizeBytes;
    return face(
      'off',
      'Die KI schläft',
      needsDownload
        ? `Beim Einschalten lädt Sonora ${label}, einmalig ${formatGigabytes(needsDownload)}.`
        : 'Schalte sie ein, dann macht sie aus deinen Beschreibungen Playlists.',
    );
  }
  if (ai.engine.kind === 'unreachable') {
    return face(
      'trouble',
      'Kein Empfang',
      isStandalone
        ? 'Sonora findet kein Ollama auf diesem Rechner. Installiere es von ollama.com und starte es.'
        : `Unter ${ai.baseUrl} antwortet niemand. Läuft der Container „sonora-ollama“?`,
    );
  }
  if (ai.download) {
    return face(
      'loading',
      `${label} zieht ein`,
      'Das passiert nur einmal. Du kannst die Seite verlassen.',
      ai.download.percent ?? 0,
    );
  }
  if (ai.problem) return face('trouble', 'Das hat nicht geklappt', ai.problem);
  if (thinkingSeconds !== null) {
    const since = `Seit ${String(thinkingSeconds)} ${thinkingSeconds === 1 ? 'Sekunde' : 'Sekunden'}`;
    return ai.awake || ai.engine.kind === 'other'
      ? face('thinking', 'Denkt nach', since)
      : face(
          'thinking',
          'Wacht auf',
          `${since}. ${label} lädt in den Arbeitsspeicher, danach geht es schneller.`,
        );
  }
  return face(
    'ready',
    ai.awake ? 'Hellwach' : 'Bereit',
    ai.awake
      ? `${label} liegt im Arbeitsspeicher und legt gleich los.`
      : `${label} wacht beim nächsten Wunsch auf.`,
  );
}

export const THOROUGHNESS_CHOICES = [
  {
    id: 'quick',
    label: 'Schnell',
    text: 'Die KI versteht den Wunsch, die Reihenfolge macht Sonora.',
  },
  {
    id: 'auto',
    label: 'Automatisch',
    text: 'Auf schnellen Servern sortiert die KI die Titel noch einmal selbst.',
  },
  {
    id: 'thorough',
    label: 'Gründlich',
    text: 'Die KI wählt jeden Titel selbst aus. Das dauert etwa doppelt so lange.',
  },
] as const;

export const AWAKE_CHOICES = [
  {
    id: 'short',
    label: '5 Minuten',
    text: 'Danach ist der Arbeitsspeicher wieder frei.',
  },
  {
    id: 'hour',
    label: '1 Stunde',
    text: 'Gut, wenn du öfter hintereinander etwas suchst.',
  },
  {
    id: 'always',
    label: 'Immer',
    text: 'Antwortet am schnellsten, belegt den Arbeitsspeicher aber dauerhaft.',
  },
] as const;
