import type {
  GenreSummary,
  SmartPlaylist,
  SmartPlaylistCondition,
  SmartPlaylistRules,
  SmartPlaylistSortBy,
} from '@sonora/core';
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { useRef, useState } from 'react';
import { sonoraApi } from '../../client.js';
import { PlusIcon } from '../../components/StudioIcons.js';
import {
  Button,
  ErrorState,
  Input,
  SegmentedControl,
  Select,
  Sheet,
  Skeleton,
  useToast,
} from '../../design-system/components.js';
import { SPRING } from '../../studio/motion.js';
import type { PlaylistUi } from './playlist-helpers.js';
import {
  LabeledSlider,
  PlaylistTrackList,
  ToolHeading,
} from './PlaylistParts.js';
import { RULE_FIELD_GROUPS, RULE_FIELD_LABELS, RuleRow } from './RuleRow.js';
import { RuleWall } from './RuleWall.js';
import {
  createDefaultCondition,
  normalizeSmartCondition,
  translateSmartSortLabel,
} from './smart-rule-utils.js';
import { useDebouncedValue } from './TrackPicker.js';
import { VisibilitySwitch } from './VisibilitySwitch.js';

const SORT_OPTIONS: readonly SmartPlaylistSortBy[] = [
  'recently_added',
  'title_asc',
  'year_desc',
  'rating_desc',
  'play_count_desc',
  'bpm_asc',
  'bpm_desc',
  'energy_desc',
  'danceability_desc',
];

const MAX_RULES = 25;

interface Starter {
  name: string;
  match: 'all' | 'any';
  sortBy: SmartPlaylistSortBy;
  conditions: SmartPlaylistCondition[];
}

const STARTERS: readonly Starter[] = [
  {
    name: 'Frisch dabei',
    match: 'all',
    sortBy: 'recently_added',
    conditions: [
      { field: 'recentlyAddedDays', operator: 'within_days', value: 30 },
    ],
  },
  {
    name: 'Lieblingssongs',
    match: 'any',
    sortBy: 'rating_desc',
    conditions: [
      { field: 'rating', operator: 'gte', value: 4 },
      { field: 'isFavorite', operator: 'eq', value: true },
    ],
  },
  {
    name: 'Voller Energie',
    match: 'all',
    sortBy: 'energy_desc',
    conditions: [
      { field: 'bpm', operator: 'gte', value: 115 },
      { field: 'energy', operator: 'gte', value: 0.6 },
    ],
  },
  {
    name: 'Elektronisch & Ambient',
    match: 'any',
    sortBy: 'recently_added',
    conditions: [
      { field: 'genre', operator: 'contains', value: 'Electronic' },
      { field: 'genre', operator: 'contains', value: 'Ambient' },
    ],
  },
];

/** Regeln anlegen oder ändern. Lädt beim Ändern zuerst die gesicherten Regeln. */
export function RulesPage({
  editId,
  currentUserId,
  genres,
  ui,
  onSaved,
}: {
  editId: string | null;
  currentUserId: string;
  genres: readonly GenreSummary[];
  ui: PlaylistUi;
  onSaved: (id: string) => void;
}) {
  const existingQuery = useQuery({
    queryKey: ['smart-playlists', 'detail', editId],
    queryFn: () => sonoraApi.getSmartPlaylist(editId ?? ''),
    enabled: editId !== null,
  });
  const existing = existingQuery.data?.smartPlaylist ?? null;

  if (editId !== null && existingQuery.isLoading) {
    return <Skeleton variant="row" count={5} />;
  }
  if (editId !== null && existing?.ownerUserId !== currentUserId) {
    return (
      <ErrorState
        title="Diese Regeln kannst du nicht ändern"
        message="Die Playlist gehört jemand anderem oder wurde gelöscht."
      />
    );
  }
  return (
    <RulesEditor
      key={editId ?? 'new'}
      existing={existing}
      genres={genres}
      ui={ui}
      onSaved={onSaved}
    />
  );
}

function RulesEditor({
  existing,
  genres,
  ui,
  onSaved,
}: {
  existing: SmartPlaylist | null;
  genres: readonly GenreSummary[];
  ui: PlaylistUi;
  onSaved: (id: string) => void;
}) {
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const nextKeyRef = useRef(0);
  const withKeys = (conditions: readonly SmartPlaylistCondition[]) =>
    conditions.map((condition) => {
      nextKeyRef.current += 1;
      return { key: nextKeyRef.current, condition };
    });

  const [name, setName] = useState(existing?.name ?? '');
  const [nameError, setNameError] = useState<string | undefined>(undefined);
  const [description, setDescription] = useState(existing?.description ?? '');
  const [isPublic, setIsPublic] = useState(existing?.isPublic ?? false);
  const [match, setMatch] = useState<'all' | 'any'>(
    existing?.rules.match ?? 'all',
  );
  const [sortBy, setSortBy] = useState<SmartPlaylistSortBy>(
    existing?.rules.sortBy ?? 'recently_added',
  );
  const [limit, setLimit] = useState(existing?.rules.limit ?? 50);
  const [rows, setRows] = useState(() =>
    withKeys(
      existing?.rules.conditions ?? [
        createDefaultCondition('recentlyAddedDays'),
      ],
    ),
  );
  const [fieldsOpen, setFieldsOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const rules: SmartPlaylistRules = {
    version: 1,
    match,
    conditions: rows.map((row) => normalizeSmartCondition(row.condition)),
    sortBy,
    limit,
  };
  const previewKey = useDebouncedValue(JSON.stringify(rules), 350);
  const previewQuery = useQuery({
    queryKey: ['smart-playlists', 'preview', previewKey],
    queryFn: () =>
      sonoraApi.previewSmartPlaylist(
        JSON.parse(previewKey) as SmartPlaylistRules,
      ),
    placeholderData: keepPreviousData,
  });
  const tracks = previewQuery.data?.tracks ?? [];

  async function save() {
    const trimmed = name.trim();
    if (!trimmed) {
      setNameError('Gib der Playlist einen Namen.');
      return;
    }
    setBusy(true);
    const body = {
      name: trimmed,
      description: description.trim() || null,
      isPublic,
      rules,
    };
    try {
      const res = existing
        ? await sonoraApi.updateSmartPlaylist(existing.id, body)
        : await sonoraApi.createSmartPlaylist(body);
      queryClient.setQueryData(
        ['smart-playlists', 'detail', res.smartPlaylist.id],
        res,
      );
      await queryClient.invalidateQueries({
        queryKey: ['smart-playlists'],
        exact: true,
      });
      onSaved(res.smartPlaylist.id);
    } catch {
      pushToast('Die Playlist konnte nicht gesichert werden', 'danger');
      setBusy(false);
    }
  }

  return (
    <div className="space-y-7">
      <ToolHeading title={existing ? 'Regeln ändern' : 'Automatische Playlist'}>
        Du legst fest, was hineingehört. Neue Musik, die passt, kommt von allein
        dazu.
      </ToolHeading>

      {existing ? null : (
        <div
          role="group"
          aria-label="Vorschläge"
          className="flex flex-wrap gap-2"
        >
          {STARTERS.map((starter) => (
            <motion.button
              key={starter.name}
              type="button"
              whileTap={{ scale: 0.93 }}
              transition={SPRING.bouncy}
              onClick={() => {
                setName(starter.name);
                setNameError(undefined);
                setMatch(starter.match);
                setSortBy(starter.sortBy);
                setRows(withKeys(starter.conditions));
              }}
              className="sn-filter-pill"
            >
              {starter.name}
            </motion.button>
          ))}
        </div>
      )}

      <div className="sticky top-[64px] z-20">
        <RuleWall tracks={tracks} isLoading={previewQuery.isLoading} />
      </div>

      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <div className="space-y-6">
          <Input
            label="Name"
            placeholder="Frisch dabei"
            value={name}
            error={nameError}
            onChange={(event) => {
              setName(event.target.value);
              setNameError(undefined);
            }}
          />

          <section aria-label="Regeln">
            {rows.length > 1 ? (
              <SegmentedControl
                ariaLabel="Wie viele Regeln müssen passen?"
                value={match}
                onChange={setMatch}
                fullWidth
                className="mb-4"
                options={[
                  { value: 'all', label: 'Alle müssen passen' },
                  { value: 'any', label: 'Eine genügt' },
                ]}
              />
            ) : null}
            <ul>
              <AnimatePresence initial={false}>
                {rows.map((row) => (
                  <RuleRow
                    key={row.key}
                    condition={row.condition}
                    genres={genres}
                    canRemove={rows.length > 1}
                    onChange={(condition) => {
                      setRows((prev) =>
                        prev.map((item) =>
                          item.key === row.key ? { ...item, condition } : item,
                        ),
                      );
                    }}
                    onRemove={() => {
                      setRows((prev) =>
                        prev.filter((item) => item.key !== row.key),
                      );
                    }}
                  />
                ))}
              </AnimatePresence>
            </ul>
            <Button
              variant="secondary"
              disabled={rows.length >= MAX_RULES}
              onClick={() => {
                setFieldsOpen(true);
              }}
            >
              <PlusIcon className="h-4 w-4" />
              Regel hinzufügen
            </Button>
          </section>

          <div className="space-y-5 border-t border-[var(--st-hairline)] pt-5">
            <Select
              label="Reihenfolge"
              value={sortBy}
              onChange={setSortBy}
              options={SORT_OPTIONS.map((option) => ({
                value: option,
                label: translateSmartSortLabel(option),
              }))}
            />
            <LabeledSlider
              label="Höchstens"
              valueText={`${String(limit)} Titel`}
              min={1}
              max={200}
              step={1}
              value={limit}
              onChange={setLimit}
            />
            <Input
              label="Beschreibung (freiwillig)"
              value={description}
              onChange={(event) => {
                setDescription(event.target.value);
              }}
            />
            <VisibilitySwitch checked={isPublic} onChange={setIsPublic} />
            <Button
              variant="primary"
              disabled={busy}
              onClick={() => {
                void save();
              }}
            >
              {busy ? 'Wird gesichert …' : 'Sichern'}
            </Button>
          </div>
        </div>

        <section aria-label="Vorschau" className="min-w-0">
          <h2 className="st-display text-[22px] font-bold">Vorschau</h2>
          <div className="mt-3">
            {previewQuery.isError ? (
              <ErrorState
                title="Die Vorschau konnte nicht geladen werden"
                onRetry={() => {
                  void previewQuery.refetch();
                }}
              />
            ) : previewQuery.isLoading ? (
              <Skeleton variant="row" count={6} />
            ) : tracks.length === 0 ? (
              <p className="text-[15px] text-[var(--st-text-2)]">
                Lockere eine Regel oder nimm eine weg.
              </p>
            ) : (
              <PlaylistTrackList
                label="Passende Titel"
                tracks={tracks}
                ui={ui}
              />
            )}
          </div>
        </section>
      </div>

      <Sheet
        open={fieldsOpen}
        onClose={() => {
          setFieldsOpen(false);
        }}
        title="Regel hinzufügen"
      >
        <div className="space-y-6">
          {RULE_FIELD_GROUPS.map((group) => (
            <section key={group.title}>
              <h3 className="mb-2.5 text-[15px] font-semibold">
                {group.title}
              </h3>
              <div className="flex flex-wrap gap-2">
                {group.fields.map((field) => (
                  <motion.button
                    key={field}
                    type="button"
                    whileTap={{ scale: 0.93 }}
                    transition={SPRING.bouncy}
                    onClick={() => {
                      setRows((prev) => [
                        ...prev,
                        ...withKeys([createDefaultCondition(field)]),
                      ]);
                      setFieldsOpen(false);
                    }}
                    className="sn-filter-pill"
                  >
                    {RULE_FIELD_LABELS[field]}
                  </motion.button>
                ))}
              </div>
            </section>
          ))}
        </div>
      </Sheet>
    </div>
  );
}
