import type {
  AiPlaylistStrategy,
  MixOrderMode,
  SmartPlaylistCondition,
  SmartPlaylistSortBy,
} from '@sonora/core';

export const MUSICAL_KEYS = [
  'C',
  'C#',
  'D',
  'D#',
  'E',
  'F',
  'F#',
  'G',
  'G#',
  'A',
  'A#',
  'B',
] as const;

export type NumericConditionField =
  | 'year'
  | 'rating'
  | 'playCount'
  | 'bpm'
  | 'loudnessLufs'
  | 'danceability'
  | 'energy'
  | 'valence'
  | 'acousticness';

export interface NumericFieldBounds {
  min: number;
  max: number;
  step: number;
  defaultSpan: number;
  integer: boolean;
  isRatioUnit: boolean;
  unitLabel: string;
  friendlyLabel: string;
}

export const NUMERIC_CONDITION_BOUNDS: Record<
  NumericConditionField,
  NumericFieldBounds
> = {
  year: {
    min: 1800,
    max: 2100,
    step: 1,
    defaultSpan: 5,
    integer: true,
    isRatioUnit: false,
    unitLabel: '',
    friendlyLabel: 'Erscheinungsjahr',
  },
  rating: {
    min: 0,
    max: 5,
    step: 1,
    defaultSpan: 1,
    integer: true,
    isRatioUnit: false,
    unitLabel: '★',
    friendlyLabel: 'Bewertung',
  },
  playCount: {
    min: 0,
    max: 100000,
    step: 1,
    defaultSpan: 10,
    integer: true,
    isRatioUnit: false,
    unitLabel: 'Wiedergaben',
    friendlyLabel: 'Wiedergaben',
  },
  bpm: {
    min: 20,
    max: 300,
    step: 1,
    defaultSpan: 20,
    integer: false,
    isRatioUnit: false,
    unitLabel: 'BPM',
    friendlyLabel: 'Tempo',
  },
  loudnessLufs: {
    min: -70,
    max: 10,
    step: 0.5,
    defaultSpan: 6,
    integer: false,
    isRatioUnit: false,
    unitLabel: 'LUFS',
    friendlyLabel: 'Lautheit',
  },
  danceability: {
    min: 0,
    max: 1,
    step: 0.05,
    defaultSpan: 0.25,
    integer: false,
    isRatioUnit: true,
    unitLabel: '%',
    friendlyLabel: 'Tanzbarkeit',
  },
  energy: {
    min: 0,
    max: 1,
    step: 0.05,
    defaultSpan: 0.25,
    integer: false,
    isRatioUnit: true,
    unitLabel: '%',
    friendlyLabel: 'Energie',
  },
  valence: {
    min: 0,
    max: 1,
    step: 0.05,
    defaultSpan: 0.25,
    integer: false,
    isRatioUnit: true,
    unitLabel: '%',
    friendlyLabel: 'Stimmung',
  },
  acousticness: {
    min: 0,
    max: 1,
    step: 0.05,
    defaultSpan: 0.25,
    integer: false,
    isRatioUnit: true,
    unitLabel: '%',
    friendlyLabel: 'Akustik',
  },
};

export type NumericSmartPlaylistCondition = Extract<
  SmartPlaylistCondition,
  { field: NumericConditionField }
>;

export function isNumericConditionField(
  field: SmartPlaylistCondition['field'],
): field is NumericConditionField {
  return (
    field === 'year' ||
    field === 'rating' ||
    field === 'playCount' ||
    field === 'bpm' ||
    field === 'loudnessLufs' ||
    field === 'danceability' ||
    field === 'energy' ||
    field === 'valence' ||
    field === 'acousticness'
  );
}

export function isNumericCondition(
  cond: SmartPlaylistCondition,
): cond is NumericSmartPlaylistCondition {
  return isNumericConditionField(cond.field);
}

export function clampConditionValue(
  field: NumericConditionField,
  raw: number,
): number {
  const bounds = NUMERIC_CONDITION_BOUNDS[field];
  if (!Number.isFinite(raw)) {
    return bounds.min;
  }
  const clamped = Math.min(bounds.max, Math.max(bounds.min, raw));
  if (bounds.integer) {
    return Math.round(clamped);
  }
  if (bounds.isRatioUnit) {
    return Math.round(clamped * 100) / 100;
  }
  return Math.round(clamped * 10) / 10;
}

export function resolveBetweenValueTo(
  field: NumericConditionField,
  rawValue: number,
  existingValueTo?: number | undefined,
): { value: number; valueTo: number } {
  const bounds = NUMERIC_CONDITION_BOUNDS[field];
  const value = clampConditionValue(field, rawValue);
  const candidateTo =
    existingValueTo !== undefined && Number.isFinite(existingValueTo)
      ? existingValueTo
      : value + bounds.defaultSpan;
  const clampedTo = clampConditionValue(field, candidateTo);
  return {
    value,
    valueTo: Math.max(value, clampedTo),
  };
}

export function normalizeSmartCondition(
  cond: SmartPlaylistCondition,
): SmartPlaylistCondition {
  if (!isNumericCondition(cond)) {
    if (cond.field === 'genre') {
      return {
        field: 'genre',
        operator: cond.operator,
        value: cond.value.trim() || 'Electronic',
      };
    }
    if (cond.field === 'recentlyAddedDays') {
      return {
        field: 'recentlyAddedDays',
        operator: cond.operator,
        value: Math.min(36500, Math.max(1, Math.round(cond.value || 1))),
      };
    }
    return cond;
  }

  const field = cond.field;
  const clampedVal = clampConditionValue(field, cond.value);
  if (cond.operator === 'between') {
    const resolved = resolveBetweenValueTo(field, clampedVal, cond.valueTo);
    return {
      field,
      operator: 'between',
      value: resolved.value,
      valueTo: resolved.valueTo,
    } as SmartPlaylistCondition;
  }
  return {
    field,
    operator: cond.operator,
    value: clampedVal,
  } as SmartPlaylistCondition;
}

export function createDefaultCondition(
  field: SmartPlaylistCondition['field'],
): SmartPlaylistCondition {
  switch (field) {
    case 'genre':
      return { field: 'genre', operator: 'contains', value: 'Electronic' };
    case 'year':
      return { field: 'year', operator: 'gte', value: 2020 };
    case 'rating':
      return { field: 'rating', operator: 'gte', value: 4 };
    case 'playCount':
      return { field: 'playCount', operator: 'gte', value: 1 };
    case 'recentlyAddedDays':
      return {
        field: 'recentlyAddedDays',
        operator: 'within_days',
        value: 30,
      };
    case 'isFavorite':
      return { field: 'isFavorite', operator: 'eq', value: true };
    case 'bpm':
      return { field: 'bpm', operator: 'gte', value: 100 };
    case 'musicalKey':
      return { field: 'musicalKey', operator: 'is', value: 'A' };
    case 'musicalScale':
      return { field: 'musicalScale', operator: 'is', value: 'minor' };
    case 'loudnessLufs':
      return { field: 'loudnessLufs', operator: 'gte', value: -24 };
    case 'danceability':
      return { field: 'danceability', operator: 'gte', value: 0.45 };
    case 'energy':
      return { field: 'energy', operator: 'gte', value: 0.55 };
    case 'valence':
      return { field: 'valence', operator: 'gte', value: 0.4 };
    case 'acousticness':
      return { field: 'acousticness', operator: 'gte', value: 0.3 };
  }
}

export function formatNumericRuleValueDe(
  field: NumericConditionField,
  value: number,
): string {
  const bounds = NUMERIC_CONDITION_BOUNDS[field];
  if (bounds.isRatioUnit) {
    return `${String(Math.round(clampConditionValue(field, value) * 100))} %`;
  }
  const formatted = bounds.integer
    ? String(Math.round(value))
    : String(Number(value.toFixed(1)));
  return bounds.unitLabel ? `${formatted} ${bounds.unitLabel}` : formatted;
}

export function summarizeSmartConditionDe(
  cond: SmartPlaylistCondition,
): string {
  switch (cond.field) {
    case 'genre': {
      const opLabel =
        cond.operator === 'contains'
          ? 'enthält'
          : cond.operator === 'is'
            ? 'ist'
            : 'ist nicht';
      return `Genre ${opLabel} „${cond.value}“`;
    }
    case 'recentlyAddedDays':
      return cond.operator === 'older_than_days'
        ? `Älter als ${String(cond.value)} Tage`
        : `Hinzugefügt in letzten ${String(cond.value)} Tagen`;
    case 'isFavorite':
      return cond.value ? 'Nur Favoriten' : 'Keine Favoriten';
    case 'musicalKey':
      return `Tonart ${cond.operator === 'is_not' ? 'nicht ' : ''}${cond.value}`;
    case 'musicalScale':
      return `Tongeschlecht: ${cond.value === 'minor' ? 'Moll' : 'Dur'}`;
    default: {
      const label = NUMERIC_CONDITION_BOUNDS[cond.field].friendlyLabel;
      const v1 = formatNumericRuleValueDe(cond.field, cond.value);
      if (cond.operator === 'between') {
        const v2 = formatNumericRuleValueDe(
          cond.field,
          cond.valueTo ?? cond.value,
        );
        return `${label} ${v1} – ${v2}`;
      }
      const symbol =
        cond.operator === 'gte' ? '≥' : cond.operator === 'lte' ? '≤' : '=';
      return `${label} ${symbol} ${v1}`;
    }
  }
}

export function translateSmartSortLabel(sortBy: SmartPlaylistSortBy): string {
  switch (sortBy) {
    case 'recently_added':
      return 'Zuletzt hinzugefügt';
    case 'title_asc':
      return 'Titel (A–Z)';
    case 'year_desc':
      return 'Erscheinungsjahr';
    case 'rating_desc':
      return 'Bewertung';
    case 'play_count_desc':
      return 'Wiedergaben';
    case 'bpm_desc':
      return 'Tempo (absteigend)';
    case 'bpm_asc':
      return 'Tempo (aufsteigend)';
    case 'energy_desc':
      return 'Energie';
    case 'danceability_desc':
      return 'Tanzbarkeit';
  }
}

export function translateMixOrderMode(mode: MixOrderMode): string {
  switch (mode) {
    case 'harmonic_flow':
      return 'Fließend';
    case 'interleaved':
      return 'Abwechselnd';
    case 'high_energy':
      return 'Lebhaft zuerst';
  }
}

export function summarizeAiStrategyDe(strategy: AiPlaylistStrategy): string[] {
  if (strategy.kind === 'smart_rules') {
    const { conditions, match, sortBy, limit } = strategy.rules;
    const chips = conditions.map(summarizeSmartConditionDe);
    if (conditions.length > 1) {
      chips.push(
        match === 'all'
          ? 'Alle Regeln müssen passen'
          : 'Eine passende Regel genügt',
      );
    }
    chips.push(
      `Sortierung: ${translateSmartSortLabel(sortBy)}`,
      `Höchstens ${String(limit)} Titel`,
    );
    return chips;
  }

  const q = strategy.query;
  const chips: string[] = [];
  if (q.genres.length > 0) {
    chips.push(`Genres: ${q.genres.join(', ')}`);
  }
  if (q.withoutGenres.length > 0) {
    chips.push(`Ohne: ${q.withoutGenres.join(', ')}`);
  }
  if (q.artistNames.length > 0) {
    chips.push(`Künstler: ${q.artistNames.join(', ')}`);
  }
  if (q.searchTerms.length > 0) {
    chips.push(`Stichworte: ${q.searchTerms.join(', ')}`);
  }
  if (q.yearFrom !== null && q.yearFrom !== undefined) {
    chips.push(
      q.yearTo !== null && q.yearTo !== undefined
        ? `Zeitraum: ${String(q.yearFrom)}–${String(q.yearTo)}`
        : `Ab Jahr: ${String(q.yearFrom)}`,
    );
  } else if (q.yearTo !== null && q.yearTo !== undefined) {
    chips.push(`Bis Jahr: ${String(q.yearTo)}`);
  }
  if (q.minRating !== null && q.minRating !== undefined) {
    chips.push(`Bewertung ≥ ${String(q.minRating)} ★`);
  }
  if (q.onlyFavorites) {
    chips.push('Nur Favoriten');
  }
  if (q.targetBpm !== null && q.targetBpm !== undefined) {
    chips.push(`Ziel-Tempo: ~${String(Math.round(q.targetBpm))} BPM`);
  }
  if (q.targetEnergy !== null && q.targetEnergy !== undefined) {
    chips.push(`Energie: ~${String(Math.round(q.targetEnergy * 100))} %`);
  }
  if (q.targetDanceability !== null && q.targetDanceability !== undefined) {
    chips.push(
      `Tanzbarkeit: ~${String(Math.round(q.targetDanceability * 100))} %`,
    );
  }
  if (q.targetValence !== null && q.targetValence !== undefined) {
    chips.push(`Stimmung: ~${String(Math.round(q.targetValence * 100))} %`);
  }
  if (q.targetAcousticness !== null && q.targetAcousticness !== undefined) {
    chips.push(`Akustik: ~${String(Math.round(q.targetAcousticness * 100))} %`);
  }
  if (q.musicalKey) {
    const scaleSuffix =
      q.musicalScale === 'minor'
        ? '-Moll'
        : q.musicalScale === 'major'
          ? '-Dur'
          : '';
    chips.push(`Tonart: ${q.musicalKey}${scaleSuffix}`);
  } else if (q.musicalScale) {
    chips.push(`Tongeschlecht: ${q.musicalScale === 'minor' ? 'Moll' : 'Dur'}`);
  }
  chips.push(`Sortierung: ${translateSmartSortLabel(q.sortBy)}`);
  chips.push(`Höchstens ${String(q.limit)} Titel`);
  return chips;
}
