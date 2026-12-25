import type { Album, Artist, BuildMixItem, MixOrderMode } from '@sonora/core';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useMemo, useState } from 'react';
import { sonoraApi } from '../../client.js';
import { CheckIcon } from '../../components/StudioIcons.js';
import {
  Button,
  Cover,
  ErrorState,
  SegmentedControl,
  Skeleton,
  useToast,
} from '../../design-system/components.js';
import { SearchIcon } from '../../studio/icons.js';
import { SPRING } from '../../studio/motion.js';
import { MixStage } from './MixStage.js';
import type { PlaylistUi } from './playlist-helpers.js';
import {
  LabeledSlider,
  SaveTracksSheet,
  ToolHeading,
} from './PlaylistParts.js';
import { ResultSection } from './ResultSection.js';
import { translateMixOrderMode } from './smart-rule-utils.js';

const PAGE_SIZE = 24;
const ORDER_MODES: readonly MixOrderMode[] = [
  'harmonic_flow',
  'interleaved',
  'high_energy',
];

interface Seed {
  id: string;
  kind: 'artist' | 'album';
  name: string;
  hint: string;
  coverSrc: string | null;
}

/** Antippbares Cover; gewählt rückt es zusammen und trägt einen Haken. */
function SeedTile({
  seed,
  selected,
  onToggle,
}: {
  seed: Seed;
  selected: boolean;
  onToggle: () => void;
}) {
  const shape = seed.kind === 'artist' ? 'rounded-full' : 'rounded-[14px]';
  return (
    <motion.button
      type="button"
      aria-pressed={selected}
      aria-label={`${seed.hint}: ${seed.name}`}
      onClick={onToggle}
      whileTap={{ scale: 0.93 }}
      transition={SPRING.bouncy}
      className="st-focus min-w-0 cursor-pointer rounded-xl text-center"
    >
      <span className="relative block aspect-square">
        <motion.span
          animate={{ scale: selected ? 0.88 : 1 }}
          transition={SPRING.bouncy}
          className={`absolute inset-0 overflow-hidden ${shape}`}
        >
          <Cover
            title={seed.name}
            src={seed.coverSrc}
            size="fill"
            className="rounded-none"
          />
        </motion.span>
        <motion.span
          aria-hidden="true"
          initial={false}
          animate={{ opacity: selected ? 1 : 0, scale: selected ? 1 : 0.92 }}
          transition={SPRING.snappy}
          className={`absolute inset-0 border-2 border-[var(--st-accent)] ${shape}`}
        />
        <AnimatePresence>
          {selected ? (
            <motion.span
              initial={{ scale: 0 }}
              animate={{ scale: 1 }}
              exit={{ scale: 0 }}
              transition={SPRING.bouncy}
              className="absolute bottom-0 right-0 flex h-7 w-7 items-center justify-center rounded-full bg-[var(--st-text)] text-[var(--st-bg)]"
            >
              <CheckIcon className="h-4 w-4" />
            </motion.span>
          ) : null}
        </AnimatePresence>
      </span>
      <span className="mt-2 block truncate text-[13px] font-medium">
        {seed.name}
      </span>
      <span className="block truncate text-[12px] text-[var(--st-text-2)]">
        {seed.hint}
      </span>
    </motion.button>
  );
}

export function MixPage({
  artists,
  albums,
  isLoading,
  ui,
  onSaved,
}: {
  artists: readonly Artist[];
  albums: readonly Album[];
  isLoading: boolean;
  ui: PlaylistUi;
  onSaved: (playlistId: string) => void;
}) {
  const { pushToast } = useToast();
  const reduceMotion = useReducedMotion() ?? false;
  const [kind, setKind] = useState<Seed['kind']>('artist');
  const [query, setQuery] = useState('');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [selected, setSelected] = useState<ReadonlyMap<string, Seed>>(
    () => new Map(),
  );
  const [discovery, setDiscovery] = useState(0.3);
  const [orderMode, setOrderMode] = useState<MixOrderMode>('harmonic_flow');
  const [limit, setLimit] = useState(25);
  const [items, setItems] = useState<BuildMixItem[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [saveOpen, setSaveOpen] = useState(false);

  const seeds = useMemo<Seed[]>(
    () =>
      kind === 'artist'
        ? artists.map((artist) => ({
            id: artist.id,
            kind: 'artist',
            name: artist.name,
            hint: 'Künstler',
            coverSrc: sonoraApi.getCoverUrl(artist.id, '256'),
          }))
        : albums.map((album) => ({
            id: album.id,
            kind: 'album',
            name: album.title,
            hint: 'Album',
            coverSrc: album.coverArtPath
              ? sonoraApi.getCoverUrl(album.id, '256')
              : null,
          })),
    [kind, artists, albums],
  );
  const needle = query.trim().toLowerCase();
  const matching = needle
    ? seeds.filter((seed) => seed.name.toLowerCase().includes(needle))
    : seeds;
  const allMatchingSelected =
    matching.length > 0 && matching.every((seed) => selected.has(seed.id));
  const chosen = [...selected.values()];
  const tracks = useMemo(() => items?.map((item) => item.track) ?? [], [items]);

  function toggle(seed: Seed) {
    setSelected((prev) => {
      const next = new Map(prev);
      if (!next.delete(seed.id)) next.set(seed.id, seed);
      return next;
    });
  }

  function toggleAllMatching() {
    setSelected((prev) => {
      const next = new Map(prev);
      for (const seed of matching) {
        if (allMatchingSelected) next.delete(seed.id);
        else next.set(seed.id, seed);
      }
      return next;
    });
  }

  async function build() {
    setBusy(true);
    const swirl = new Promise<void>((resolve) => {
      window.setTimeout(resolve, 900);
    });
    try {
      const res = await sonoraApi.buildMix({
        artistIds: chosen
          .filter((seed) => seed.kind === 'artist')
          .map((seed) => seed.id),
        albumIds: chosen
          .filter((seed) => seed.kind === 'album')
          .map((seed) => seed.id),
        discoveryRatio: discovery,
        orderMode,
        limit,
      });
      // Der Wirbel braucht einen Moment, sonst bricht er sichtbar ab.
      if (!reduceMotion) await swirl;
      setItems(res.items);
    } catch {
      pushToast('Der Mix konnte nicht erstellt werden', 'danger');
    } finally {
      setBusy(false);
    }
  }

  const names = chosen.slice(0, 2).map((seed) => seed.name);
  const suggestedName =
    chosen.length > 2
      ? `Mix: ${names.join(', ')} …`
      : `Mix: ${names.join(', ')}`;

  return (
    <div className="space-y-7">
      <ToolHeading title="Mix">
        Wähle Künstler und Alben, die du magst. Sonora stellt daraus etwas
        zusammen und mischt Ähnliches dazu.
      </ToolHeading>

      <div className="space-y-7">
        <div className="sticky top-[64px] z-20">
          <MixStage
            seeds={chosen}
            discovery={discovery}
            orderMode={orderMode}
            busy={busy}
          />
        </div>

        <div className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <SegmentedControl
              ariaLabel="Künstler oder Alben"
              value={kind}
              onChange={(next) => {
                setKind(next);
                setVisibleCount(PAGE_SIZE);
              }}
              options={[
                { value: 'artist', label: 'Künstler' },
                { value: 'album', label: 'Alben' },
              ]}
            />
            <div className="relative flex-1">
              <SearchIcon
                size={18}
                className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--st-text-2)]"
              />
              <input
                type="search"
                aria-label={
                  kind === 'artist' ? 'Künstler suchen' : 'Alben suchen'
                }
                placeholder={
                  kind === 'artist' ? 'Künstler suchen' : 'Album suchen'
                }
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setVisibleCount(PAGE_SIZE);
                }}
                className="sn-input h-12 rounded-full pl-10 text-[16px]"
              />
            </div>
          </div>

          {isLoading && seeds.length === 0 ? (
            <Skeleton variant="row" count={4} />
          ) : matching.length === 0 ? (
            <p className="py-6 text-[15px] text-[var(--st-text-2)]">
              Nichts gefunden.
            </p>
          ) : (
            <>
              <div className="grid grid-cols-3 gap-x-3 gap-y-5 sm:grid-cols-[repeat(auto-fill,minmax(120px,1fr))] sm:gap-x-5">
                {matching.slice(0, visibleCount).map((seed) => (
                  <SeedTile
                    key={seed.id}
                    seed={seed}
                    selected={selected.has(seed.id)}
                    onToggle={() => {
                      toggle(seed);
                    }}
                  />
                ))}
              </div>
              <div className="flex flex-wrap gap-2">
                {matching.length > visibleCount ? (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setVisibleCount((prev) => prev + PAGE_SIZE * 2);
                    }}
                  >
                    Mehr zeigen
                  </Button>
                ) : null}
                {matching.length > 1 ? (
                  <Button variant="ghost" onClick={toggleAllMatching}>
                    {allMatchingSelected ? 'Alle abwählen' : 'Alle auswählen'}
                  </Button>
                ) : null}
              </div>
            </>
          )}
        </div>

        <div className="grid gap-x-12 gap-y-6 border-t border-[var(--st-hairline)] pt-6 sm:grid-cols-2">
          <LabeledSlider
            label="Entdeckungen"
            valueText={
              discovery === 0
                ? 'Keine'
                : `${String(Math.round(discovery * 100))} %`
            }
            hint="Anteil an ähnlicher Musik, die du nicht ausgewählt hast"
            min={0}
            max={0.8}
            step={0.05}
            value={discovery}
            onChange={setDiscovery}
          />
          <LabeledSlider
            label="Länge"
            valueText={`${String(limit)} Titel`}
            min={1}
            max={100}
            step={1}
            value={limit}
            onChange={setLimit}
          />
          <div className="space-y-2 sm:col-span-2">
            <p className="text-[15px] font-medium">Reihenfolge</p>
            <SegmentedControl
              ariaLabel="Reihenfolge des Mixes"
              size="sm"
              value={orderMode}
              onChange={setOrderMode}
              options={ORDER_MODES.map((mode) => ({
                value: mode,
                label: translateMixOrderMode(mode),
              }))}
            />
          </div>
        </div>

        <div className="flex items-center gap-4">
          <Button
            variant="primary"
            disabled={busy || chosen.length === 0}
            onClick={() => {
              void build();
            }}
          >
            {busy ? 'Wird gemischt …' : items ? 'Neu mischen' : 'Mix erstellen'}
          </Button>
          <p
            aria-live="polite"
            className="min-w-0 truncate text-[14px] text-[var(--st-text-2)]"
          >
            {chosen.length === 0
              ? 'Wähle mindestens ein Cover'
              : chosen.length <= 2
                ? names.join(' und ')
                : `${names.join(', ')} und ${String(chosen.length - 2)} mehr`}
          </p>
        </div>
      </div>

      {items ? (
        items.length === 0 ? (
          <ErrorState
            title="Dazu gibt es keine Titel"
            message="Wähle andere Künstler oder Alben."
          />
        ) : (
          <ResultSection
            title="Dein Mix"
            tracks={tracks}
            badges={items.map((item) =>
              item.source === 'discovery' ? 'Entdeckung' : null,
            )}
            ui={ui}
            onSave={() => {
              setSaveOpen(true);
            }}
          />
        )
      ) : null}
      <SaveTracksSheet
        open={saveOpen}
        suggestedName={suggestedName}
        description={`Mix, ${translateMixOrderMode(orderMode).toLowerCase()} sortiert`}
        tracks={tracks}
        onClose={() => {
          setSaveOpen(false);
        }}
        onSaved={onSaved}
      />
    </div>
  );
}
