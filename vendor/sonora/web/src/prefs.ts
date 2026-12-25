/** Typed, failure-tolerant localStorage persistence for UI and player preferences. */

export const PLAYER_PREFS_KEY = 'sonora.player.prefs.v1';
export const UI_PREFS_KEY = 'sonora.ui.prefs.v1';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface PlayerPrefs {
  volumePercent: number;
  isMuted: boolean;
  streamFormat: 'raw' | 'opus' | 'mp3' | 'aac';
  replayGainEnabled: boolean;
}

export type TrackSwipeAction =
  'queue_next' | 'queue_end' | 'favorite' | 'playlist' | 'off';

export type DeviceThemePreference =
  'auto' | 'sonora' | 'kugel' | 'receiver' | 'tischradio';

export type AccentColorId =
  'ember' | 'rose' | 'amber' | 'cobalt' | 'emerald' | 'violet';
export type LogoVariant = 'rille' | 'welle' | 'pegel';

export interface UiPrefs {
  theme: 'dark' | 'light';
  accentColor: AccentColorId;
  logoVariant: LogoVariant;
  adaptiveDeviceUi: boolean;
  deviceTheme: DeviceThemePreference;
  swipeRightAction: TrackSwipeAction;
  swipeLeftAction: TrackSwipeAction;
  /** Cover kippt zum Zeiger oder mit dem Handy. */
  coverDepth: boolean;
  /** iPhone: Neigungssensor wurde freigegeben. */
  coverMotion: boolean;
  /** Schnee zu Weihnachten, Feuerwerk zu Silvester. */
  seasonalEffects: boolean;
  /** Neu laden, indem man die Nadel auflegt. */
  needlePull: boolean;
}

export const DEFAULT_PLAYER_PREFS: PlayerPrefs = {
  volumePercent: 85,
  isMuted: false,
  streamFormat: 'raw',
  replayGainEnabled: false,
};

export const DEFAULT_UI_PREFS: UiPrefs = {
  theme: 'dark',
  accentColor: 'ember',
  logoVariant: 'rille',
  adaptiveDeviceUi: false,
  deviceTheme: 'auto',
  swipeRightAction: 'queue_next',
  swipeLeftAction: 'favorite',
  coverDepth: true,
  coverMotion: false,
  seasonalEffects: true,
  needlePull: false,
};

function isTrackSwipeAction(value: unknown): value is TrackSwipeAction {
  return (
    value === 'queue_next' ||
    value === 'queue_end' ||
    value === 'favorite' ||
    value === 'playlist' ||
    value === 'off'
  );
}

function isAccentColorId(value: unknown): value is AccentColorId {
  return (
    value === 'ember' ||
    value === 'rose' ||
    value === 'amber' ||
    value === 'cobalt' ||
    value === 'emerald' ||
    value === 'violet'
  );
}

export function isLogoVariant(value: unknown): value is LogoVariant {
  return value === 'rille' || value === 'welle' || value === 'pegel';
}

/** Frühere, nach Herstellern benannte Stil-IDs → neutrale Stil-IDs. */
const LEGACY_DEVICE_THEME_IDS: Readonly<Record<string, DeviceThemePreference>> =
  {
    devialet: 'kugel',
    yamaha: 'receiver',
    teufel: 'tischradio',
  };

function parseDeviceThemePreference(value: unknown): DeviceThemePreference {
  if (isDeviceThemePreference(value)) return value;
  if (typeof value === 'string') {
    const migrated = LEGACY_DEVICE_THEME_IDS[value];
    if (migrated) return migrated;
  }
  return DEFAULT_UI_PREFS.deviceTheme;
}

function isDeviceThemePreference(
  value: unknown,
): value is DeviceThemePreference {
  return (
    value === 'auto' ||
    value === 'sonora' ||
    value === 'kugel' ||
    value === 'receiver' ||
    value === 'tischradio'
  );
}

function getBrowserStorage(): StorageLike | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

function readJsonRecord(
  storage: StorageLike | null,
  key: string,
): Record<string, unknown> {
  if (!storage) return {};
  try {
    const raw = storage.getItem(key);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function writeJson(storage: StorageLike | null, key: string, value: object) {
  if (!storage) return;
  try {
    storage.setItem(key, JSON.stringify(value));
  } catch {
    // Quota exceeded or storage disabled: preferences simply stay session-only.
  }
}

export function parsePlayerPrefs(record: Record<string, unknown>): PlayerPrefs {
  const { volumePercent, isMuted, streamFormat, replayGainEnabled } = record;
  return {
    volumePercent:
      typeof volumePercent === 'number' && Number.isFinite(volumePercent)
        ? Math.min(100, Math.max(0, Math.round(volumePercent)))
        : DEFAULT_PLAYER_PREFS.volumePercent,
    isMuted:
      typeof isMuted === 'boolean' ? isMuted : DEFAULT_PLAYER_PREFS.isMuted,
    streamFormat:
      streamFormat === 'raw' ||
      streamFormat === 'opus' ||
      streamFormat === 'mp3' ||
      streamFormat === 'aac'
        ? streamFormat
        : DEFAULT_PLAYER_PREFS.streamFormat,
    replayGainEnabled:
      typeof replayGainEnabled === 'boolean'
        ? replayGainEnabled
        : DEFAULT_PLAYER_PREFS.replayGainEnabled,
  };
}

export function parseUiPrefs(record: Record<string, unknown>): UiPrefs {
  const {
    theme,
    accentColor,
    logoVariant,
    adaptiveDeviceUi,
    deviceTheme,
    swipeRightAction,
    swipeLeftAction,
    coverDepth,
    coverMotion,
    seasonalEffects,
    needlePull,
  } = record;
  return {
    theme:
      theme === 'dark' || theme === 'light' ? theme : DEFAULT_UI_PREFS.theme,
    accentColor: isAccentColorId(accentColor)
      ? accentColor
      : DEFAULT_UI_PREFS.accentColor,
    logoVariant: isLogoVariant(logoVariant)
      ? logoVariant
      : DEFAULT_UI_PREFS.logoVariant,
    adaptiveDeviceUi:
      typeof adaptiveDeviceUi === 'boolean'
        ? adaptiveDeviceUi
        : DEFAULT_UI_PREFS.adaptiveDeviceUi,
    deviceTheme: parseDeviceThemePreference(deviceTheme),
    swipeRightAction: isTrackSwipeAction(swipeRightAction)
      ? swipeRightAction
      : DEFAULT_UI_PREFS.swipeRightAction,
    swipeLeftAction: isTrackSwipeAction(swipeLeftAction)
      ? swipeLeftAction
      : DEFAULT_UI_PREFS.swipeLeftAction,
    coverDepth:
      typeof coverDepth === 'boolean'
        ? coverDepth
        : DEFAULT_UI_PREFS.coverDepth,
    coverMotion:
      typeof coverMotion === 'boolean'
        ? coverMotion
        : DEFAULT_UI_PREFS.coverMotion,
    seasonalEffects:
      typeof seasonalEffects === 'boolean'
        ? seasonalEffects
        : DEFAULT_UI_PREFS.seasonalEffects,
    needlePull:
      typeof needlePull === 'boolean'
        ? needlePull
        : DEFAULT_UI_PREFS.needlePull,
  };
}

export function loadPlayerPrefs(
  storage: StorageLike | null = getBrowserStorage(),
): PlayerPrefs {
  return parsePlayerPrefs(readJsonRecord(storage, PLAYER_PREFS_KEY));
}

/** Merges the given fields into the stored preferences. */
export function savePlayerPrefs(
  prefs: Partial<PlayerPrefs>,
  storage: StorageLike | null = getBrowserStorage(),
): void {
  const current = parsePlayerPrefs(readJsonRecord(storage, PLAYER_PREFS_KEY));
  writeJson(storage, PLAYER_PREFS_KEY, { ...current, ...prefs });
}

export const CROSSFADE_PREFS_KEY = 'sonora.player.crossfade.v1';

export function loadCrossfadeSeconds(
  storage: StorageLike | null = getBrowserStorage(),
): number {
  const rec = readJsonRecord(storage, CROSSFADE_PREFS_KEY);
  const raw = rec['crossfadeSeconds'];
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 0;
  return Math.min(8, Math.max(0, Math.round(raw)));
}

export function saveCrossfadeSeconds(
  crossfadeSeconds: number,
  storage: StorageLike | null = getBrowserStorage(),
): void {
  const clamped = Number.isFinite(crossfadeSeconds)
    ? Math.min(8, Math.max(0, Math.round(crossfadeSeconds)))
    : 0;
  const current = readJsonRecord(storage, CROSSFADE_PREFS_KEY);
  writeJson(storage, CROSSFADE_PREFS_KEY, {
    ...current,
    crossfadeSeconds: clamped,
  });
}

/** DJ-style Automix replaces the fixed crossfade with measured transitions. */
export function loadAutomixEnabled(
  storage: StorageLike | null = getBrowserStorage(),
): boolean {
  return readJsonRecord(storage, CROSSFADE_PREFS_KEY)['automix'] === true;
}

export function saveAutomixEnabled(
  enabled: boolean,
  storage: StorageLike | null = getBrowserStorage(),
): void {
  const current = readJsonRecord(storage, CROSSFADE_PREFS_KEY);
  writeJson(storage, CROSSFADE_PREFS_KEY, { ...current, automix: enabled });
}

export function loadUiPrefs(
  storage: StorageLike | null = getBrowserStorage(),
): UiPrefs {
  return parseUiPrefs(readJsonRecord(storage, UI_PREFS_KEY));
}

/** Merges the given fields into the stored preferences. */
export function saveUiPrefs(
  prefs: Partial<UiPrefs>,
  storage: StorageLike | null = getBrowserStorage(),
): void {
  const current = parseUiPrefs(readJsonRecord(storage, UI_PREFS_KEY));
  writeJson(storage, UI_PREFS_KEY, { ...current, ...prefs });
  if (
    typeof window !== 'undefined' &&
    typeof window.dispatchEvent === 'function'
  ) {
    window.dispatchEvent(new Event('sonora:ui-prefs-changed'));
  }
}

export const CATALOG_SORT_PREFS_KEY = 'sonora.catalog.sort.v1';
export const RECENT_SEARCHES_KEY = 'sonora.search.recent.v1';

export type PersistedCatalogSort =
  'alphabetical' | 'recent' | 'year' | 'most_played' | 'quality' | 'default';
export type PersistedTrackSort =
  'title' | 'artist' | 'album' | 'duration' | 'quality';

export interface CatalogSortPrefs {
  tracksSort: PersistedTrackSort;
  albumsSort: PersistedCatalogSort;
  artistsSort: PersistedCatalogSort;
}

export const DEFAULT_CATALOG_SORT_PREFS: CatalogSortPrefs = {
  tracksSort: 'title',
  albumsSort: 'alphabetical',
  artistsSort: 'alphabetical',
};

function isCatalogSort(value: unknown): value is PersistedCatalogSort {
  return (
    value === 'alphabetical' ||
    value === 'recent' ||
    value === 'year' ||
    value === 'most_played' ||
    value === 'quality' ||
    value === 'default'
  );
}

function isTrackSort(value: unknown): value is PersistedTrackSort {
  return (
    value === 'title' ||
    value === 'artist' ||
    value === 'album' ||
    value === 'duration' ||
    value === 'quality'
  );
}

export function loadCatalogSortPrefs(
  storage: StorageLike | null = getBrowserStorage(),
): CatalogSortPrefs {
  const rec = readJsonRecord(storage, CATALOG_SORT_PREFS_KEY);
  return {
    tracksSort: isTrackSort(rec['tracksSort'])
      ? rec['tracksSort']
      : DEFAULT_CATALOG_SORT_PREFS.tracksSort,
    albumsSort: isCatalogSort(rec['albumsSort'])
      ? rec['albumsSort']
      : DEFAULT_CATALOG_SORT_PREFS.albumsSort,
    artistsSort: isCatalogSort(rec['artistsSort'])
      ? rec['artistsSort']
      : DEFAULT_CATALOG_SORT_PREFS.artistsSort,
  };
}

export function saveCatalogSortPrefs(
  prefs: Partial<CatalogSortPrefs>,
  storage: StorageLike | null = getBrowserStorage(),
): void {
  const current = loadCatalogSortPrefs(storage);
  writeJson(storage, CATALOG_SORT_PREFS_KEY, { ...current, ...prefs });
}

const MAX_RECENT_SEARCHES = 8;

export function loadRecentSearches(
  storage: StorageLike | null = getBrowserStorage(),
): string[] {
  const rec = readJsonRecord(storage, RECENT_SEARCHES_KEY);
  const raw = rec['items'];
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
    .slice(0, MAX_RECENT_SEARCHES);
}

export function addRecentSearch(
  query: string,
  storage: StorageLike | null = getBrowserStorage(),
): string[] {
  const clean = query.trim();
  if (clean.length < 2) return loadRecentSearches(storage);
  const existing = loadRecentSearches(storage);
  const lower = clean.toLocaleLowerCase();
  const next = [
    clean,
    ...existing.filter((item) => item.toLocaleLowerCase() !== lower),
  ].slice(0, MAX_RECENT_SEARCHES);
  writeJson(storage, RECENT_SEARCHES_KEY, { items: next });
  return next;
}

export function removeRecentSearch(
  query: string,
  storage: StorageLike | null = getBrowserStorage(),
): string[] {
  const lower = query.trim().toLocaleLowerCase();
  const next = loadRecentSearches(storage).filter(
    (item) => item.toLocaleLowerCase() !== lower,
  );
  writeJson(storage, RECENT_SEARCHES_KEY, { items: next });
  return next;
}

export function clearRecentSearches(
  storage: StorageLike | null = getBrowserStorage(),
): string[] {
  writeJson(storage, RECENT_SEARCHES_KEY, { items: [] });
  return [];
}
