import type { AdminAiResponse, GenerateAiPlaylistResponse } from '@sonora/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { sonoraApi } from '../../client.js';
import { SparklesIcon, TrashIcon } from '../../components/StudioIcons.js';
import {
  Button,
  ConfirmDialog,
  Disclosure,
  ErrorState,
  FormAlert,
  IconButton,
  Input,
  Skeleton,
} from '../../design-system/components.js';
import { FilterChips } from '../../studio/CatalogToolbar.js';
import { SPRING, staggerDelay } from '../../studio/motion.js';
import { isStandalone } from '../../utils/app-features.js';
import { trackCoverUrl } from '../playlists/playlist-helpers.js';
import { AdminBlock } from './AdminBlock.js';
import {
  type AiModelChoice,
  AWAKE_CHOICES,
  describeAi,
  formatGigabytes,
  isSameModel,
  listModelChoices,
  THOROUGHNESS_CHOICES,
} from './ai-model.js';
import { MagicEye, PowerKnob, Tube } from './MagicEye.js';
import { TapeKey } from './TapeMachine.js';
import { useAdminAction } from './useAdminAction.js';

const AI_KEY = ['admin', 'ai'];

type AiChange = Partial<
  Pick<
    AdminAiResponse,
    'enabled' | 'baseUrl' | 'model' | 'timeoutMs' | 'thoroughness' | 'keepAwake'
  >
> & { apiKey?: string };

/** Jeder Probelauf nimmt den nächsten Wunsch. */
const SAMPLE_WISHES = [
  'Ruhige Musik zum Einschlafen',
  'Etwas zum Tanzen aus den 80ern',
  'Kräftige Gitarren fürs Training',
  'Warme, akustische Musik zum Kochen',
] as const;

interface SampleRun {
  wish: string;
  seconds: number;
  result: GenerateAiPlaylistResponse;
}

function useSampleRun(onEnd: () => void) {
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [round, setRound] = useState(0);
  const [last, setLast] = useState<SampleRun | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (startedAt === null) return;
    const timer = setInterval(() => {
      setSeconds(Math.floor((Date.now() - startedAt) / 1000));
    }, 250);
    return () => {
      clearInterval(timer);
    };
  }, [startedAt]);

  async function start() {
    const wish = SAMPLE_WISHES[round % SAMPLE_WISHES.length] ?? '';
    const from = Date.now();
    setRound(round + 1);
    setSeconds(0);
    setStartedAt(from);
    setLast(null);
    setError(null);
    try {
      const result = await sonoraApi.generateAiPlaylist({
        prompt: wish,
        limit: 12,
        saveAs: 'none',
        isPublic: false,
      });
      setLast({ wish, seconds: (Date.now() - from) / 1000, result });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Das hat nicht geklappt.');
    } finally {
      setStartedAt(null);
      onEnd();
    }
  }

  return {
    seconds: startedAt === null ? null : seconds,
    last,
    error,
    start,
  };
}

/** Was die KI beim Probelauf verstanden und gefunden hat. */
function SampleResult({ run }: { run: SampleRun }) {
  const reduceMotion = useReducedMotion() ?? false;
  const box = useRef<HTMLDivElement | null>(null);
  const covers: string[] = [];
  for (const track of run.result.tracks) {
    const url = trackCoverUrl(track, '256');
    if (url && !covers.includes(url)) covers.push(url);
  }
  // Erst wenn der Kasten aufgeklappt ist, steht fest, wohin gescrollt wird.
  useEffect(() => {
    const timer = setTimeout(() => {
      box.current?.scrollIntoView({
        block: 'nearest',
        behavior: reduceMotion ? 'auto' : 'smooth',
      });
    }, 420);
    return () => {
      clearTimeout(timer);
    };
  }, [reduceMotion]);

  return (
    <div
      ref={box}
      className="ai-set__result grid gap-4 pt-7 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end"
    >
      <div className="min-w-0">
        <p className="text-[19px] font-bold leading-snug">„{run.wish}“</p>
        <p className="mt-1.5 text-[15px] leading-relaxed text-[#b9babf]">
          {run.result.translation.explanation}
        </p>
        <p className="mt-1.5 text-[15px] text-[#b9babf]">
          {`${String(run.result.tracks.length)} Titel in ${run.seconds.toLocaleString('de-DE', { maximumFractionDigits: 1 })} Sekunden`}
        </p>
      </div>
      {covers.length > 0 ? (
        <div aria-hidden="true" className="flex pl-3">
          {covers.slice(0, 5).map((url, index) => (
            <motion.img
              key={url}
              src={url}
              alt=""
              decoding="async"
              className="-ml-3 h-[68px] w-[68px] rounded-xl object-cover"
              initial={{ opacity: 0, y: 40, rotate: 14 }}
              animate={{ opacity: 1, y: 0, rotate: (index - 2) * 2.5 }}
              transition={{ ...SPRING.bouncy, delay: 0.1 + index * 0.06 }}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function ModelRow({
  choice,
  index,
  isChosen,
  percent,
  disabled,
  onChoose,
  onRemove,
}: {
  choice: AiModelChoice;
  index: number;
  isChosen: boolean;
  percent: number | null;
  disabled: boolean;
  onChoose: () => void;
  onRemove: () => void;
}) {
  const size =
    choice.sizeBytes === null ? null : formatGigabytes(choice.sizeBytes);
  const note =
    percent !== null
      ? `${String(percent)} %`
      : size && choice.canDownload
        ? `${size} laden`
        : (size ?? (choice.isInstalled ? 'Vorhanden' : null));
  return (
    <motion.div
      layout="position"
      initial={{ opacity: 0, y: 18 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, x: 60 }}
      transition={{ ...SPRING.soft, delay: staggerDelay(index) }}
      className="relative flex items-center"
    >
      {isChosen ? (
        <motion.span
          layoutId="ai-model-chosen"
          aria-hidden="true"
          transition={SPRING.snappy}
          className="absolute inset-0 rounded-3xl bg-[var(--st-accent-soft)]"
        />
      ) : null}
      <button
        type="button"
        role="radio"
        aria-checked={isChosen}
        disabled={disabled}
        onClick={onChoose}
        className="st-focus relative flex min-h-[84px] min-w-0 flex-1 cursor-pointer items-center gap-4 rounded-3xl px-4 py-3 text-left"
      >
        <Tube
          isLit={isChosen}
          fill={percent === null ? null : percent / 100}
          scale={
            0.78 + Math.min(0.22, (choice.sizeBytes ?? 2e9) / 30_000_000_000)
          }
        />
        <span className="min-w-0 flex-1">
          <span className="block text-[17px] font-semibold [overflow-wrap:anywhere]">
            {choice.label}
          </span>
          <span className="block text-[14px] leading-snug text-[var(--st-text-2)]">
            {choice.hint}
          </span>
        </span>
        {note ? (
          <span className="st-tabular flex-none text-[14px] font-semibold text-[var(--st-text-2)]">
            {note}
          </span>
        ) : null}
      </button>
      {choice.isRemovable ? (
        <span className="relative pr-2">
          <IconButton label={`${choice.label} löschen`} onClick={onRemove}>
            <TrashIcon className="h-5 w-5" />
          </IconButton>
        </span>
      ) : null}
    </motion.div>
  );
}

/** Auswahl mit einem Satz darunter, der sagt, was sie bewirkt. */
function ExplainedChips<T extends string>({
  label,
  choices,
  value,
  onChange,
}: {
  label: string;
  choices: readonly { id: T; label: string; text: string }[];
  value: T;
  onChange: (next: T) => void;
}) {
  return (
    <div>
      <FilterChips
        label={label}
        options={choices}
        value={value}
        onChange={onChange}
      />
      <div className="mt-3 min-h-11">
        <AnimatePresence mode="wait" initial={false}>
          <motion.p
            key={value}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6, transition: { duration: 0.1 } }}
            transition={SPRING.snappy}
            className="max-w-[52ch] text-[15px] leading-snug text-[var(--st-text-2)]"
          >
            {choices.find(({ id }) => id === value)?.text}
          </motion.p>
        </AnimatePresence>
      </div>
    </div>
  );
}

function ConnectionForm({
  ai,
  busy,
  onSave,
}: {
  ai: AdminAiResponse;
  busy: boolean;
  onSave: (
    changes: AiChange,
    onError: (message: string) => void,
  ) => Promise<boolean>;
}) {
  const [baseUrl, setBaseUrl] = useState(ai.baseUrl);
  const [model, setModel] = useState(ai.model);
  const [apiKey, setApiKey] = useState('');
  const [seconds, setSeconds] = useState(String(ai.timeoutMs / 1000));
  const [error, setError] = useState<string | null>(null);
  const [isSaved, setIsSaved] = useState(false);
  useEffect(() => {
    setModel(ai.model);
  }, [ai.model]);

  async function save(event: FormEvent) {
    event.preventDefault();
    setIsSaved(false);
    const wait = Number(seconds.replace(',', '.'));
    if (!Number.isFinite(wait) || wait < 0.5 || wait > 120) {
      setError('Die Wartezeit muss zwischen 0,5 und 120 Sekunden liegen.');
      return;
    }
    if (!baseUrl.trim() || !model.trim()) {
      setError('Adresse und Modell dürfen nicht leer sein.');
      return;
    }
    setError(null);
    const ok = await onSave(
      {
        baseUrl: baseUrl.trim(),
        model: model.trim(),
        timeoutMs: Math.round(wait * 1000),
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
      },
      setError,
    );
    setIsSaved(ok);
    if (ok) setApiKey('');
  }

  return (
    <Disclosure
      title="Eigener KI-Server und andere Modelle"
      summary={
        ai.engine.kind === 'ollama'
          ? `Ollama ${ai.engine.version ?? ''}`.trim()
          : ai.engine.kind === 'other'
            ? 'Verbunden'
            : 'Nicht erreichbar'
      }
    >
      <form
        noValidate
        className="space-y-4"
        onSubmit={(event) => {
          void save(event);
        }}
      >
        <Input
          label="Adresse"
          placeholder="http://127.0.0.1:11434/v1"
          hint="Ollama oder ein anderer Dienst mit OpenAI-Schnittstelle"
          value={baseUrl}
          onChange={(event) => {
            setBaseUrl(event.target.value);
          }}
        />
        <div className="grid gap-4 sm:grid-cols-2">
          <Input
            label="Modell"
            hint="Jeder Name aus der Bibliothek von ollama.com"
            value={model}
            onChange={(event) => {
              setModel(event.target.value);
            }}
          />
          <Input
            label="Höchstens warten (Sekunden)"
            inputMode="decimal"
            value={seconds}
            onChange={(event) => {
              setSeconds(event.target.value);
            }}
          />
        </div>
        <Input
          label="Schlüssel"
          type="password"
          autoComplete="off"
          placeholder={ai.hasApiKey ? 'Gespeichert' : ''}
          hint="Ollama braucht keinen"
          value={apiKey}
          onChange={(event) => {
            setApiKey(event.target.value);
          }}
        />
        {error ? <FormAlert message={error} /> : null}
        <div className="flex flex-wrap gap-3">
          <Button type="submit" variant="secondary" disabled={busy}>
            {isSaved ? 'Gesichert' : 'Sichern'}
          </Button>
          {ai.hasApiKey ? (
            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              onClick={() => {
                void onSave({ apiKey: '' }, setError);
              }}
            >
              Schlüssel löschen
            </Button>
          ) : null}
        </div>
      </form>
    </Disclosure>
  );
}

/** Die lokale KI: Zustand, Probelauf, Modell und Verhalten. */
export function AiPanel() {
  const queryClient = useQueryClient();
  const { busy, run } = useAdminAction();
  const [draft, setDraft] = useState<Omit<AiChange, 'apiKey'>>({});
  const [removing, setRemoving] = useState<AiModelChoice | null>(null);
  const [winks, setWinks] = useState(0);
  const sample = useSampleRun(() => {
    setWinks((count) => count + 1);
    void queryClient.invalidateQueries({ queryKey: AI_KEY });
  });
  const query = useQuery({
    queryKey: AI_KEY,
    queryFn: () => sonoraApi.adminGetAi(),
    refetchInterval: ({ state }) =>
      state.data?.download || sample.seconds !== null ? 1500 : 10_000,
  });

  if (query.isError) {
    return (
      <ErrorState
        title="Die Einstellungen der KI sind gerade nicht erreichbar"
        onRetry={() => {
          void query.refetch();
        }}
      />
    );
  }
  if (!query.data) return <Skeleton variant="row" count={4} />;

  // Schalter folgen dem Finger sofort, der Server bestätigt danach.
  const ai: AdminAiResponse = { ...query.data, ...draft };
  const isThinking = sample.seconds !== null;
  const face = describeAi(ai, sample.seconds, isStandalone());
  const percent = ai.download ? (ai.download.percent ?? 0) : null;

  async function change(
    changes: AiChange,
    onError?: (message: string) => void,
  ): Promise<boolean> {
    const { apiKey: _apiKey, ...visible } = changes;
    setDraft(visible);
    const ok = await run(
      'ai',
      async () => {
        queryClient.setQueryData(
          AI_KEY,
          await sonoraApi.adminUpdateAi(changes),
        );
      },
      [
        ['admin', 'settings'],
        ['ai-playlists', 'status'],
      ],
      onError,
    );
    setDraft({});
    return ok;
  }

  return (
    <div className="space-y-14">
      <section aria-label="Zustand der KI" className="ai-set">
        <div className="ai-set__front">
          <div
            onPointerDown={() => {
              setWinks((count) => count + 1);
            }}
          >
            <MagicEye
              mood={face.mood}
              progress={(percent ?? 0) / 100}
              winks={winks}
            />
          </div>
          <div className="ai-set__panel">
            <div className="ai-set__say">
              <div role="status" className="min-w-0">
                <AnimatePresence mode="wait" initial={false}>
                  <motion.p
                    key={face.title}
                    initial={{ opacity: 0, y: 18 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{
                      opacity: 0,
                      y: -14,
                      transition: { duration: 0.14 },
                    }}
                    transition={SPRING.soft}
                    className="st-display text-[28px] font-extrabold leading-[1.1] sm:text-[34px]"
                  >
                    {face.title}
                  </motion.p>
                </AnimatePresence>
                <p className="mt-2 max-w-[46ch] text-[15px] leading-snug text-[#b9babf] [overflow-wrap:anywhere]">
                  {face.text}
                </p>
              </div>
              <AnimatePresence initial={false}>
                {face.percent !== null ? (
                  <motion.p
                    key="prozent"
                    role="progressbar"
                    aria-label="Download des KI-Modells"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={face.percent}
                    className="tape__percent st-display st-tabular"
                    initial={{ opacity: 0, scale: 0.7 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.7 }}
                    transition={SPRING.snappy}
                  >
                    {face.percent}
                    <span aria-hidden="true"> %</span>
                  </motion.p>
                ) : null}
              </AnimatePresence>
            </div>
            <div className="ai-set__keys">
              <PowerKnob
                isOn={ai.enabled}
                disabled={busy !== null}
                onChange={(enabled) => {
                  void change({ enabled });
                }}
              />
              <TapeKey
                label={face.mood === 'trouble' ? 'Noch einmal' : 'Ausprobieren'}
                icon={<SparklesIcon className="h-6 w-6" />}
                isDown={isThinking}
                disabled={
                  isThinking ||
                  busy !== null ||
                  face.mood === 'off' ||
                  face.mood === 'loading'
                }
                onClick={() => {
                  if (face.mood === 'trouble') void change({ enabled: true });
                  else void sample.start();
                }}
              />
            </div>
          </div>
        </div>
        <AnimatePresence initial={false}>
          {sample.last ? (
            <motion.div
              key={sample.last.wish}
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={SPRING.soft}
            >
              <SampleResult run={sample.last} />
            </motion.div>
          ) : sample.error ? (
            <motion.p
              key="fehler"
              role="alert"
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={SPRING.soft}
              className="pt-6 text-[15px] text-[#ffae4b]"
            >
              {sample.error}
            </motion.p>
          ) : null}
        </AnimatePresence>
      </section>

      <AdminBlock
        id="admin-ai-model"
        title="Modell"
        hint="Versteht deine Beschreibungen. Dateien und Pfade bekommt es nie zu sehen."
      >
        <div role="radiogroup" aria-labelledby="admin-ai-model">
          <AnimatePresence initial={false}>
            {listModelChoices(ai).map((choice, index) => {
              const isChosen = isSameModel(choice.name, ai.model);
              return (
                <ModelRow
                  key={choice.name}
                  choice={choice}
                  index={index}
                  isChosen={isChosen}
                  percent={isChosen ? percent : null}
                  disabled={busy !== null || isThinking}
                  onChoose={() => {
                    if (!isChosen) void change({ model: choice.name });
                  }}
                  onRemove={() => {
                    setRemoving(choice);
                  }}
                />
              );
            })}
          </AnimatePresence>
        </div>
      </AdminBlock>

      <AdminBlock
        id="admin-ai-behavior"
        title="Verhalten"
        hint="Gilt für alle, die auf diesem Server Playlists beschreiben."
      >
        <div className="grid gap-7 sm:grid-cols-2">
          <ExplainedChips
            label="Gründlichkeit"
            choices={THOROUGHNESS_CHOICES}
            value={ai.thoroughness}
            onChange={(thoroughness) => {
              void change({ thoroughness });
            }}
          />
          {ai.engine.kind === 'other' ? null : (
            <ExplainedChips
              label="Nach einem Wunsch wach bleiben"
              choices={AWAKE_CHOICES}
              value={ai.keepAwake}
              onChange={(keepAwake) => {
                void change({ keepAwake });
              }}
            />
          )}
        </div>
      </AdminBlock>

      <AdminBlock
        id="admin-ai-connection"
        title="Für Fortgeschrittene"
        hint="Nur nötig, wenn deine KI woanders läuft."
      >
        <ConnectionForm ai={query.data} busy={busy !== null} onSave={change} />
      </AdminBlock>

      <ConfirmDialog
        open={removing !== null}
        title={`${removing?.label ?? ''} löschen?`}
        description={`Das macht ${removing?.sizeBytes ? formatGigabytes(removing.sizeBytes) : 'Platz'} frei. Du kannst das Modell jederzeit wieder laden.`}
        confirmLabel="Löschen"
        busy={busy !== null}
        onCancel={() => {
          setRemoving(null);
        }}
        onConfirm={() => {
          if (!removing) return;
          void run(
            'ai-remove',
            async () => {
              queryClient.setQueryData(
                AI_KEY,
                await sonoraApi.adminRemoveAiModel(removing.name),
              );
            },
            [],
          ).then(() => {
            setRemoving(null);
          });
        }}
      />
    </div>
  );
}
