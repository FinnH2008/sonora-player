import { SheetAction } from '../../design-system/Sheet.js';
import type { Album, GenerateAiPlaylistResponse } from '@sonora/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { motion } from 'motion/react';
import { type FormEvent, useEffect, useState } from 'react';
import { sonoraApi } from '../../client.js';
import { QueueListIcon, RefreshIcon } from '../../components/StudioIcons.js';
import {
  Button,
  Sheet,
  Skeleton,
  useToast,
} from '../../design-system/components.js';
import { SPRING } from '../../studio/motion.js';
import { MoodStage } from './MoodStage.js';
import type { PlaylistUi } from './playlist-helpers.js';
import type { PlaylistRoute } from './playlist-routes.js';
import {
  LabeledSlider,
  SaveTracksSheet,
  ToolHeading,
} from './PlaylistParts.js';
import { ResultSection } from './ResultSection.js';
import { summarizeAiStrategyDe } from './smart-rule-utils.js';
import { isStandalone } from '../../utils/app-features.js';

const EXAMPLES = [
  'Ruhiges Klavier für einen verregneten Sonntag',
  'Treibende Elektronik zum Laufen, ab 120 BPM',
  'Etwas Warmes und Akustisches zum Kochen',
] as const;

/** Beim ersten Mal holt Sonora das Modell selbst; so sieht man, wie weit es ist. */
function ModelDownload({ percent }: { percent: number | null }) {
  return (
    <div className="max-w-[56ch] space-y-3">
      <p className="flex items-baseline gap-3">
        <span className="st-display st-tabular text-[34px] leading-none">
          {percent === null ? '…' : `${String(percent)} %`}
        </span>
        <span className="text-[15px] font-semibold">Die KI zieht ein</span>
      </p>
      <div
        role="progressbar"
        aria-label="Download des KI-Modells"
        aria-valuemin={0}
        aria-valuemax={100}
        {...(percent === null ? {} : { 'aria-valuenow': percent })}
        className="h-1 overflow-hidden rounded-full bg-[var(--st-hairline-strong)]"
      >
        <motion.div
          className="h-full origin-left rounded-full bg-[var(--st-accent)]"
          initial={{ scaleX: 0 }}
          animate={{ scaleX: (percent ?? 0) / 100 }}
          transition={SPRING.glide}
        />
      </div>
      <p className="text-[14px] leading-relaxed text-[var(--st-text-2)]">
        Das passiert nur einmal und dauert je nach Leitung ein paar Minuten. Du
        kannst die Seite verlassen.
      </p>
    </div>
  );
}

export function DescribePage({
  albums,
  ui,
  onSaved,
}: {
  albums: readonly Album[];
  ui: PlaylistUi;
  onSaved: (route: PlaylistRoute) => void;
}) {
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const statusQuery = useQuery({
    queryKey: ['ai-playlists', 'status'],
    queryFn: () => sonoraApi.getAiPlaylistsStatus(),
    refetchInterval: (query) => (query.state.data?.download ? 2000 : false),
  });
  const download = statusQuery.data?.download ?? null;
  const isEnabled = statusQuery.data?.enabled === true;
  useEffect(() => {
    if (!isEnabled) return;
    sonoraApi.wakeAi().catch(() => {
      // Ältere Server kennen das nicht; dann lädt das Modell beim Wunsch.
    });
  }, [isEnabled]);
  const [prompt, setPrompt] = useState('');
  const [limit, setLimit] = useState(25);
  const [result, setResult] = useState<GenerateAiPlaylistResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [chooseOpen, setChooseOpen] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const trimmed = prompt.trim();
    if (trimmed.length < 3) {
      setError('Beschreibe kurz, was du hören möchtest.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      setResult(
        await sonoraApi.generateAiPlaylist({
          prompt: trimmed,
          limit,
          saveAs: 'none',
          isPublic: false,
        }),
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Das hat nicht geklappt. Versuch es noch einmal.',
      );
      // Vielleicht lädt das Modell gerade erst; dann zeigt die Seite, wie weit.
      void statusQuery.refetch();
    } finally {
      setBusy(false);
    }
  }

  const strategy = result?.translation.strategy;

  async function saveAsRules() {
    if (!result || strategy?.kind !== 'smart_rules') return;
    try {
      const res = await sonoraApi.createSmartPlaylist({
        name: result.translation.name,
        description: result.translation.explanation,
        isPublic: false,
        rules: strategy.rules,
      });
      await queryClient.invalidateQueries({ queryKey: ['smart-playlists'] });
      onSaved({ kind: 'auto', id: res.smartPlaylist.id });
    } catch {
      pushToast('Die Playlist konnte nicht gesichert werden', 'danger');
    }
  }

  if (statusQuery.isLoading) return <Skeleton variant="row" count={4} />;

  return (
    <div className="space-y-7">
      <ToolHeading title="Beschreiben">
        Sag in eigenen Worten, was du hören möchtest. Die KI läuft bei dir zu
        Hause und sucht in deiner Mediathek.
      </ToolHeading>

      {statusQuery.data?.enabled === false ? (
        <p className="max-w-[56ch] text-[15px] leading-relaxed">
          {isStandalone()
            ? 'Die KI ist noch ausgeschaltet. Installiere Ollama auf diesem Rechner und schalte sie in der Verwaltung unter „KI“ ein.'
            : 'Die KI ist auf diesem Server noch ausgeschaltet. Wer den Server verwaltet, kann sie in der Verwaltung unter „KI“ einschalten.'}
        </p>
      ) : (
        <form
          onSubmit={(event) => {
            void handleSubmit(event);
          }}
          className="max-w-[980px] space-y-5"
          noValidate
        >
          <MoodStage text={prompt} busy={busy} albums={albums}>
            <textarea
              aria-label="Was möchtest du hören?"
              rows={3}
              maxLength={500}
              value={prompt}
              onChange={(event) => {
                setPrompt(event.target.value);
                setError(null);
              }}
              placeholder="Was möchtest du hören?"
              className="ps-mood__text"
            />
            <div
              role="group"
              aria-label="Beispiele"
              className="mt-4 flex flex-wrap gap-2"
            >
              {EXAMPLES.map((example) => (
                <motion.button
                  key={example}
                  type="button"
                  whileTap={{ scale: 0.95 }}
                  transition={SPRING.bouncy}
                  onClick={() => {
                    setPrompt(example);
                    setError(null);
                  }}
                  className="min-h-11 cursor-pointer rounded-full bg-black/30 px-4 py-2 text-left text-[13px] font-medium text-white"
                >
                  {example}
                </motion.button>
              ))}
            </div>
          </MoodStage>
          <LabeledSlider
            label="Länge"
            valueText={`${String(limit)} Titel`}
            min={1}
            max={100}
            step={1}
            value={limit}
            onChange={setLimit}
          />
          {download ? (
            <ModelDownload percent={download.percent} />
          ) : (error ?? statusQuery.data?.problem) ? (
            <p role="alert" className="sn-text-danger text-[14px]">
              {error ?? statusQuery.data?.problem}
            </p>
          ) : null}
          <Button
            type="submit"
            variant="primary"
            disabled={busy || download !== null}
          >
            {busy ? 'Wird ausgesucht …' : 'Aussuchen lassen'}
          </Button>
          {busy ? (
            <p role="status" className="text-[14px] text-[var(--st-text-2)]">
              Ohne Grafikkarte dauert das oft 10 bis 30 Sekunden.
            </p>
          ) : null}
        </form>
      )}

      {result && strategy ? (
        <ResultSection
          title={result.translation.name}
          tracks={result.tracks}
          ui={ui}
          onSave={() => {
            if (strategy.kind === 'smart_rules') setChooseOpen(true);
            else setSaveOpen(true);
          }}
        >
          <p className="mt-3 max-w-[60ch] text-[15px] leading-relaxed">
            {result.translation.explanation}
          </p>
          <p className="mt-2 max-w-[70ch] text-[13px] leading-relaxed text-[var(--st-text-2)]">
            {summarizeAiStrategyDe(strategy).join(', ')}
            {result.reranked ? '. Die Reihenfolge stammt von der KI' : ''}.
          </p>
          {result.promptInjectionFiltered ? (
            <p className="mt-2 text-[13px] text-[var(--st-text-2)]">
              Ein Teil deiner Eingabe wurde aus Sicherheitsgründen ignoriert.
            </p>
          ) : null}
        </ResultSection>
      ) : null}

      <Sheet
        open={chooseOpen}
        onClose={() => {
          setChooseOpen(false);
        }}
        title="Wie sichern?"
      >
        <SheetAction
          icon={<QueueListIcon className="h-5 w-5" />}
          label="Genau diese Titel"
          hint="Bleibt, wie sie ist"
          onClick={() => {
            setChooseOpen(false);
            setSaveOpen(true);
          }}
        />
        <SheetAction
          icon={<RefreshIcon className="h-5 w-5" />}
          label="Automatisch"
          hint="Neue Musik, die passt, kommt von allein dazu"
          onClick={() => {
            setChooseOpen(false);
            void saveAsRules();
          }}
        />
      </Sheet>
      <SaveTracksSheet
        open={saveOpen}
        suggestedName={result?.translation.name ?? ''}
        description={result?.translation.explanation ?? ''}
        tracks={result?.tracks ?? []}
        onClose={() => {
          setSaveOpen(false);
        }}
        onSaved={(id) => {
          onSaved({ kind: 'playlist', id });
        }}
      />
    </div>
  );
}
