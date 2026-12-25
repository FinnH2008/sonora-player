import { Select } from '../../design-system/Sheet.js';
import type {
  GenreSummary,
  SmartPlaylistCondition,
  SmartPlaylistConditionField,
} from '@sonora/core';
import { motion } from 'motion/react';
import { useId } from 'react';
import { CloseIcon } from '../../studio/icons.js';
import { SPRING } from '../../studio/motion.js';
import { LabeledSlider, NumberField } from './PlaylistParts.js';
import {
  isNumericCondition,
  MUSICAL_KEYS,
  normalizeSmartCondition,
  NUMERIC_CONDITION_BOUNDS,
  type NumericSmartPlaylistCondition,
  resolveBetweenValueTo,
} from './smart-rule-utils.js';

export const RULE_FIELD_LABELS: Record<SmartPlaylistConditionField, string> = {
  genre: 'Genre',
  year: 'Erscheinungsjahr',
  rating: 'Bewertung',
  playCount: 'Wie oft gehört',
  recentlyAddedDays: 'Hinzugefügt',
  isFavorite: 'Favoriten',
  bpm: 'Tempo',
  energy: 'Energie',
  valence: 'Stimmung',
  danceability: 'Tanzbarkeit',
  acousticness: 'Akustisch',
  musicalKey: 'Tonart',
  musicalScale: 'Dur oder Moll',
  loudnessLufs: 'Lautheit',
};

export const RULE_FIELD_GROUPS: readonly {
  title: string;
  fields: readonly SmartPlaylistConditionField[];
}[] = [
  {
    title: 'Deine Musik',
    fields: [
      'genre',
      'year',
      'recentlyAddedDays',
      'isFavorite',
      'rating',
      'playCount',
    ],
  },
  {
    title: 'Klang',
    fields: ['bpm', 'energy', 'valence', 'danceability', 'acousticness'],
  },
  {
    title: 'Für Kenner',
    fields: ['musicalKey', 'musicalScale', 'loudnessLufs'],
  },
];

/** Was null und hundert Prozent bei den Klangwerten bedeuten. */
const RATIO_HINTS: Partial<Record<SmartPlaylistConditionField, string>> = {
  energy: '0 % ist ruhig, 100 % treibend',
  valence: '0 % ist düster, 100 % fröhlich',
  danceability: '100 % geht direkt in die Beine',
  acousticness: '0 % ist elektronisch, 100 % akustisch',
};

const NUMERIC_OPERATORS = [
  ['gte', 'mindestens'],
  ['lte', 'höchstens'],
  ['between', 'zwischen'],
  ['eq', 'genau'],
  ['neq', 'nicht'],
  ['gt', 'mehr als'],
  ['lt', 'weniger als'],
] as const;

/** „nicht“, „mehr als“ und „weniger als“ kommen nur aus KI-Regeln und bleiben erhalten. */
const COMMON_OPERATOR_COUNT = 4;

function withOperator(
  condition: NumericSmartPlaylistCondition,
  operator: NumericSmartPlaylistCondition['operator'],
): SmartPlaylistCondition {
  return normalizeSmartCondition({ ...condition, operator });
}

function withValues(
  condition: NumericSmartPlaylistCondition,
  value: number,
  valueTo?: number,
): SmartPlaylistCondition {
  if (condition.operator !== 'between') {
    return normalizeSmartCondition({ ...condition, value });
  }
  return normalizeSmartCondition({
    ...condition,
    ...resolveBetweenValueTo(
      condition.field,
      value,
      valueTo ?? condition.valueTo,
    ),
  });
}

function RuleSelect<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (next: T) => void;
}) {
  return (
    <Select
      compact
      hideLabel
      label={label}
      value={value}
      options={options.map(([id, text]) => ({ value: id, label: text }))}
      onChange={onChange}
    />
  );
}

function NumericControls({
  condition,
  label,
  onChange,
}: {
  condition: NumericSmartPlaylistCondition;
  label: string;
  onChange: (next: SmartPlaylistCondition) => void;
}) {
  const bounds = NUMERIC_CONDITION_BOUNDS[condition.field];
  const upper = condition.valueTo ?? condition.value;
  const operators = NUMERIC_OPERATORS.filter(
    ([id], index) => index < COMMON_OPERATOR_COUNT || id === condition.operator,
  );
  const operator = (
    <RuleSelect
      label={`${label}: Vergleich`}
      value={condition.operator}
      options={operators}
      onChange={(next) => {
        onChange(withOperator(condition, next));
      }}
    />
  );

  if (bounds.isRatioUnit) {
    const percent = (value: number) => `${String(Math.round(value * 100))} %`;
    return (
      <div className="w-full space-y-1">
        {operator}
        <LabeledSlider
          label={condition.operator === 'between' ? 'Von' : 'Wert'}
          valueText={percent(condition.value)}
          hint={
            condition.operator === 'between'
              ? undefined
              : RATIO_HINTS[condition.field]
          }
          min={0}
          max={1}
          step={bounds.step}
          value={condition.value}
          onChange={(value) => {
            onChange(withValues(condition, value));
          }}
        />
        {condition.operator === 'between' ? (
          <LabeledSlider
            label="Bis"
            valueText={percent(upper)}
            hint={RATIO_HINTS[condition.field]}
            min={0}
            max={1}
            step={bounds.step}
            value={upper}
            onChange={(value) => {
              onChange(
                withValues(condition, Math.min(condition.value, value), value),
              );
            }}
          />
        ) : null}
      </div>
    );
  }

  const suffix =
    condition.field === 'rating'
      ? 'Sterne'
      : condition.field === 'playCount'
        ? 'Mal'
        : bounds.unitLabel || undefined;
  return (
    <>
      {operator}
      <NumberField
        label={`${label}: Wert`}
        value={condition.value}
        min={bounds.min}
        max={bounds.max}
        step={bounds.step}
        suffix={condition.operator === 'between' ? 'und' : suffix}
        onChange={(value) => {
          onChange(withValues(condition, value));
        }}
      />
      {condition.operator === 'between' ? (
        <NumberField
          label={`${label}: Obergrenze`}
          value={upper}
          min={condition.value}
          max={bounds.max}
          step={bounds.step}
          suffix={suffix}
          onChange={(value) => {
            onChange(withValues(condition, condition.value, value));
          }}
        />
      ) : null}
    </>
  );
}

/** Eine Regel als lesbarer Satz mit Bedienfeldern darin. */
export function RuleRow({
  condition,
  genres,
  canRemove,
  onChange,
  onRemove,
}: {
  condition: SmartPlaylistCondition;
  genres: readonly GenreSummary[];
  canRemove: boolean;
  onChange: (next: SmartPlaylistCondition) => void;
  onRemove: () => void;
}) {
  const genreListId = useId();
  const label = RULE_FIELD_LABELS[condition.field];

  let controls;
  if (isNumericCondition(condition)) {
    controls = (
      <NumericControls
        condition={condition}
        label={label}
        onChange={onChange}
      />
    );
  } else if (condition.field === 'genre') {
    controls = (
      <>
        <RuleSelect
          label="Genre: Vergleich"
          value={condition.operator}
          options={[
            ['contains', 'enthält'],
            ['is', 'ist genau'],
            ['is_not', 'ist nicht'],
          ]}
          onChange={(operator) => {
            onChange({ ...condition, operator });
          }}
        />
        <input
          type="text"
          aria-label="Genre"
          list={genreListId}
          maxLength={120}
          value={condition.value}
          onChange={(event) => {
            onChange({ ...condition, value: event.target.value });
          }}
          className="sn-input h-11 w-[170px] text-[16px]"
        />
        <datalist id={genreListId}>
          {genres.map((genre) => (
            <option key={genre.id} value={genre.name} />
          ))}
        </datalist>
      </>
    );
  } else if (condition.field === 'recentlyAddedDays') {
    controls = (
      <>
        <RuleSelect
          label="Hinzugefügt: Vergleich"
          value={condition.operator}
          options={[
            ['within_days', 'in den letzten'],
            ['older_than_days', 'vor mehr als'],
          ]}
          onChange={(operator) => {
            onChange({ ...condition, operator });
          }}
        />
        <NumberField
          label="Anzahl Tage"
          value={condition.value}
          min={1}
          max={36500}
          step={1}
          suffix="Tagen"
          onChange={(value) => {
            onChange({ ...condition, value: Math.round(value) });
          }}
        />
      </>
    );
  } else if (condition.field === 'isFavorite') {
    controls = (
      <RuleSelect
        label="Favoriten"
        value={condition.value ? 'yes' : 'no'}
        options={[
          ['yes', 'nur Favoriten'],
          ['no', 'keine Favoriten'],
        ]}
        onChange={(next) => {
          onChange({ ...condition, value: next === 'yes' });
        }}
      />
    );
  } else if (condition.field === 'musicalKey') {
    controls = (
      <>
        <RuleSelect
          label="Tonart: Vergleich"
          value={condition.operator}
          options={[
            ['is', 'ist'],
            ['is_not', 'ist nicht'],
          ]}
          onChange={(operator) => {
            onChange({ ...condition, operator });
          }}
        />
        <RuleSelect
          label="Tonart"
          value={condition.value}
          options={MUSICAL_KEYS.map((key) => [key, key] as const)}
          onChange={(value) => {
            onChange({ ...condition, value });
          }}
        />
      </>
    );
  } else {
    controls = (
      <RuleSelect
        label="Dur oder Moll"
        value={condition.value}
        options={[
          ['major', 'Dur'],
          ['minor', 'Moll'],
        ]}
        onChange={(value) => {
          onChange({ ...condition, value });
        }}
      />
    );
  }

  return (
    <motion.li
      layout="position"
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, x: -50, transition: { duration: 0.16 } }}
      transition={SPRING.snappy}
      className="border-t border-[var(--st-hairline)] py-4"
    >
      <div className="flex min-h-11 items-center justify-between gap-3">
        <h3 className="text-[17px] font-semibold">{label}</h3>
        {canRemove ? (
          <motion.button
            type="button"
            onClick={onRemove}
            whileTap={{ scale: 0.84 }}
            aria-label={`Regel „${label}“ entfernen`}
            className="st-focus flex h-11 w-11 cursor-pointer items-center justify-center rounded-full text-[var(--st-text-2)] hover:text-[var(--st-text)]"
          >
            <CloseIcon size={18} />
          </motion.button>
        ) : null}
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-2">{controls}</div>
    </motion.li>
  );
}
