import { AnimatePresence } from 'motion/react';
import {
  type Album,
  type Artist,
  DEFAULT_APP_NAME,
  type FavoriteEntityType,
  type OccasionId,
  type Playlist,
  type Track,
} from '@sonora/core';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  lazy,
  Suspense,
  type TouchEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { fetchHealth } from './api.js';
import { type PublicUserDto, sonoraApi } from './client.js';
import {
  applySessionChange,
  SESSION_BOOTSTRAP_QUERY_KEY,
  loadRememberedSession,
  rememberSession,
} from './session-cache.js';
import { peekCoverFlightKey } from './components/CoverFlight.js';
import { ErrorBoundary } from './components/ErrorBoundary.js';
import { installDragScroll } from './utils/drag-scroll.js';
import {
  clampElasticOffset,
  type EdgeSwipeDirection,
  resolveEdgeSwipeDirection,
  resolveSwipeAxis,
  shouldTriggerSwipe,
  type SwipeAxis,
  triggerHapticFeedback,
} from './utils/gestures.js';
import {
  Skeleton,
  ToastProvider,
  useToast,
} from './design-system/components.js';
import { useAccentTheme } from './design-system/accent.js';
import type { ThemeMode } from './design-system/theme.js';
import { CommandPalette } from './features/command/CommandPalette.js';
import { ShortcutsHelpDialog } from './features/command/ShortcutsHelpDialog.js';
import { LibrarySwitcherBar } from './features/shell/StudioShellChrome.js';
import {
  encodePlaylistRoute,
  parsePlaylistRoute,
  resolvePlaylistPageTitle,
} from './features/playlists/playlist-routes.js';
import {
  UpnpCastProvider,
  useUpnpCast,
} from './features/remote/UpnpCastContext.js';
import { resolveAdaptiveDeviceTheme } from './features/remote/speaker-styles.js';
import { PartyProvider, useParty } from './features/party/PartyContext.js';
import { AlarmBanner } from './features/alarm/AlarmBanner.js';
import { CastSheet } from './features/remote/CastSheet.js';
import { PlayerProvider, usePlayer } from './player/PlayerContext.js';
import { loadUiPrefs, saveUiPrefs } from './prefs.js';
import { resolvePlayerShortcut } from './shortcuts.js';
import {
  AlbumsView,
  ArtistsView,
  HomeCatalogView,
  SearchCatalogView,
  useCatalogLookup,
} from './views/CatalogViews.js';
import { TitlesView } from './views/TitlesView.js';
import { resolveFilterWorld } from './studio/filter-worlds.js';
import { GlassDock } from './studio/GlassDock.js';
import {
  HomeIcon as StudioHomeIcon,
  LibraryIcon,
  MoreIcon,
  SearchIcon as StudioSearchIcon,
} from './studio/icons.js';
import { LibrarySegments } from './studio/LibrarySegments.js';
import { MoreSheet } from './studio/MoreSheet.js';
import { useLiveTab } from './studio/live-tab.js';
import { NeedlePull } from './studio/NeedlePull.js';
import {
  hasSeenTour,
  markTourSeen,
  tourStorage,
} from './features/tour/tour-model.js';
import { isStandalone } from './utils/app-features.js';
import { StudioBackdrop } from './studio/StudioBackdrop.js';
import { StudioTopBar } from './studio/StudioTopBar.js';
import { loadWizardStep } from './features/setup/wizard-progress.js';
import { ViewStage } from './studio/ViewStage.js';

/** Bereiche, die über „Mehr“ erreicht werden; der Mehr-Tab leuchtet dort. */
const MORE_NAV_SECTIONS = new Set<StudioNavSection>([
  'radio',
  'jam',
  'alarm',
  'account',
  'admin',
]);

// Heavy secondary views are split into their own chunks and loaded on demand.
const AdminView = lazy(async () => ({
  default: (await import('./features/admin/AdminView.js')).AdminView,
}));
const AccountView = lazy(async () => ({
  default: (await import('./features/account/AccountView.js')).AccountView,
}));
const AuthSetupView = lazy(async () => ({
  default: (await import('./views/AuthSetupView.js')).AuthSetupView,
}));
const CollectionsView = lazy(async () => ({
  default: (await import('./features/collections/CollectionsView.js'))
    .CollectionsView,
}));
const FoldersView = lazy(async () => ({
  default: (await import('./features/folders/FoldersView.js')).FoldersView,
}));
const PartyView = lazy(async () => ({
  default: (await import('./features/party/PartyView.js')).PartyView,
}));
const PartyGuestView = lazy(async () => ({
  default: (await import('./features/party/PartyGuestView.js')).PartyGuestView,
}));
const HistoryView = lazy(async () => ({
  default: (await import('./features/history/HistoryView.js')).HistoryView,
}));
const PlaylistsView = lazy(async () => ({
  default: (await import('./views/PlaylistsAndFavoritesView.js')).PlaylistsView,
}));
const RadioView = lazy(async () => ({
  default: (await import('./features/radio/RadioView.js')).RadioView,
}));

function ViewFallback() {
  return (
    <div
      className="space-y-4 p-4"
      role="status"
      aria-label="Ansicht wird geladen"
    >
      <Skeleton className="h-10 w-56" />
      <Skeleton className="h-64 w-full" />
    </div>
  );
}

const Tour = lazy(async () => ({
  default: (await import('./features/tour/Tour.js')).Tour,
}));
const AlarmView = lazy(async () => ({
  default: (await import('./features/alarm/AlarmView.js')).AlarmView,
}));
const GalaxyView = lazy(async () => ({
  default: (await import('./features/galaxy/GalaxyView.js')).GalaxyView,
}));

export type StudioNavSection =
  | 'overview'
  | 'search'
  | 'radio'
  | 'artists'
  | 'albums'
  | 'galaxy'
  | 'collections'
  | 'folders'
  | 'playlists'
  | 'jam'
  | 'alarm'
  | 'favorites'
  | 'history'
  | 'account'
  | 'admin';

export interface StudioBreadcrumbInfo {
  category: string;
  sectionLabel: string;
  detailLabel: string | null;
}

export interface StudioHistoryEntry {
  section: StudioNavSection;
  selectedAlbumId: string | null;
  selectedArtistId: string | null;
  /** Unterseite: Playlist (siehe `parsePlaylistRoute`), Sammlung oder Ordnerpfad. */
  subRoute: string | null;
}

const SECTION_META: Record<
  StudioNavSection,
  { category: string; label: string; subtitle: string }
> = {
  overview: {
    category: 'Entdecken',
    label: 'Start',
    subtitle: 'Übersicht und Empfehlungen',
  },
  search: {
    category: 'Entdecken',
    label: 'Suche',
    subtitle: 'Titel, Alben und Künstler finden',
  },
  radio: {
    category: 'Entdecken',
    label: 'Radio',
    subtitle: 'Internetradio und Sender',
  },
  albums: {
    category: 'Mediathek',
    label: 'Alben',
    subtitle: 'Alben & Cover',
  },
  artists: {
    category: 'Mediathek',
    label: 'Künstler',
    subtitle: 'Diskografien & Mitwirkende',
  },
  galaxy: {
    category: 'Mediathek',
    label: 'Galaxie',
    subtitle: 'Deine Musik als Sternenhimmel',
  },
  collections: {
    category: 'Mediathek',
    label: 'Sammlungen',
    subtitle: 'Eigene Zusammenstellungen',
  },
  folders: {
    category: 'Mediathek',
    label: 'Ordner',
    subtitle: 'Nach Ordnern durchsuchen',
  },
  favorites: {
    category: 'Mediathek',
    label: 'Titel',
    subtitle: 'Alle Titel & Favoriten',
  },
  playlists: {
    category: 'Mediathek',
    label: 'Playlists',
    subtitle: 'Eigene und intelligente Playlists',
  },
  history: {
    category: 'Mediathek',
    label: 'Hörverlauf',
    subtitle: 'Zuletzt gehört und dein Rückblick',
  },
  jam: {
    category: 'Mehr',
    label: 'Party',
    subtitle: 'Gemeinsam hören mit Gästen und Musikwünschen',
  },
  alarm: {
    category: 'Mehr',
    label: 'Wecker',
    subtitle: 'Mit Musik aus dem Lautsprecher aufwachen',
  },
  account: {
    category: 'Konto',
    label: 'Konto & Zugänge',
    subtitle: 'Passwort, App-Zugänge und API-Schlüssel',
  },
  admin: {
    category: 'System',
    label: 'Verwaltung',
    subtitle: 'Mediatheken, Benutzer und Servereinstellungen',
  },
};

export function resolveStudioBreadcrumb(
  activeNav: StudioNavSection | 'remote',
  options?: {
    selectedAlbumTitle?: string | null | undefined;
    selectedArtistName?: string | null | undefined;
    /** Name der Unterseite (Playlist, Sammlung oder Ordner). */
    subRouteTitle?: string | null | undefined;
  },
): StudioBreadcrumbInfo {
  const normalizedNav: StudioNavSection =
    activeNav === 'remote' ? 'jam' : activeNav;
  const meta = SECTION_META[normalizedNav];
  let detailLabel: string | null = null;
  if (normalizedNav === 'albums' && options?.selectedAlbumTitle) {
    detailLabel = options.selectedAlbumTitle;
  } else if (normalizedNav === 'artists' && options?.selectedArtistName) {
    detailLabel = options.selectedArtistName;
  } else if (SUB_ROUTE_SECTIONS.has(normalizedNav) && options?.subRouteTitle) {
    detailLabel = options.subRouteTitle;
  }
  return {
    category: meta.category,
    sectionLabel: meta.label,
    detailLabel,
  };
}

/** Bereiche mit eigenen Unterseiten in der Adresse. */
const SUB_ROUTE_SECTIONS: ReadonlySet<StudioNavSection> = new Set([
  'playlists',
  'collections',
  'folders',
]);

export function encodeStudioHash(entry: StudioHistoryEntry): string {
  const normalizedSection: StudioNavSection = SECTION_META[entry.section]
    ? entry.section
    : 'overview';
  if (normalizedSection === 'albums' && entry.selectedAlbumId) {
    return `#/albums/${encodeURIComponent(entry.selectedAlbumId)}`;
  }
  if (normalizedSection === 'artists' && entry.selectedArtistId) {
    return `#/artists/${encodeURIComponent(entry.selectedArtistId)}`;
  }
  if (SUB_ROUTE_SECTIONS.has(normalizedSection) && entry.subRoute) {
    return `#/${normalizedSection}/${encodeURIComponent(entry.subRoute)}`;
  }
  return `#/${normalizedSection}`;
}

export function parseStudioHash(rawHash: string): StudioHistoryEntry | null {
  const withoutHash = rawHash.replace(/^#/, '').trim();
  const withoutQuery = (withoutHash.split('?')[0] ?? '').replace(/^\/+/, '');
  if (!withoutQuery) {
    return null;
  }
  const segments = withoutQuery.split('/').filter(Boolean);
  const firstSegment = segments[0];
  if (!firstSegment) {
    return null;
  }
  const normalizedRaw = firstSegment === 'remote' ? 'jam' : firstSegment;
  if (!Object.prototype.hasOwnProperty.call(SECTION_META, normalizedRaw)) {
    return null;
  }
  const section = normalizedRaw as StudioNavSection;
  let decodedDetailId: string | null = null;
  if (segments[1]) {
    try {
      const candidate = decodeURIComponent(segments[1]).trim();
      decodedDetailId = candidate.length > 0 ? candidate : null;
    } catch {
      return null;
    }
  }
  return {
    section,
    selectedAlbumId: section === 'albums' ? decodedDetailId : null,
    selectedArtistId: section === 'artists' ? decodedDetailId : null,
    subRoute: SUB_ROUTE_SECTIONS.has(section) ? decodedDetailId : null,
  };
}

export function pushStudioHistoryEntry(
  history: readonly StudioHistoryEntry[],
  currentIndex: number,
  nextEntry: StudioHistoryEntry,
): { history: StudioHistoryEntry[]; index: number } {
  const safeSlice = history.slice(0, Math.max(0, currentIndex) + 1);
  const last = safeSlice[safeSlice.length - 1];
  if (
    last &&
    last.section === nextEntry.section &&
    last.selectedAlbumId === nextEntry.selectedAlbumId &&
    last.selectedArtistId === nextEntry.selectedArtistId &&
    last.subRoute === nextEntry.subRoute
  ) {
    return {
      history: [...safeSlice],
      index: Math.max(0, safeSlice.length - 1),
    };
  }
  const updated = [...safeSlice, nextEntry];
  return {
    history: updated,
    index: updated.length - 1,
  };
}

const LIBRARY_NAV_ID_SET: ReadonlySet<StudioNavSection> = new Set([
  'albums',
  'galaxy',
  'artists',
  'collections',
  'folders',
  'favorites',
  'playlists',
  'history',
]);

export function shouldShowLibrarySwitcherBar(
  libraryCount: number,
  activeNav: StudioNavSection,
): boolean {
  return (
    libraryCount > 1 &&
    (activeNav === 'overview' ||
      activeNav === 'search' ||
      LIBRARY_NAV_ID_SET.has(activeNav))
  );
}

export function shouldShowGuestExitButton(
  user: PublicUserDto | null | undefined,
): boolean {
  return Boolean(user);
}

export default function App() {
  return (
    <ToastProvider>
      <ErrorBoundary fallbackTitle="Sonora Studio konnte nicht gestartet werden">
        <SonoraStudioRoot />
      </ErrorBoundary>
    </ToastProvider>
  );
}

function SonoraStudioRoot() {
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const [theme, setTheme] = useState<ThemeMode>(() => loadUiPrefs().theme);
  useEffect(installDragScroll, []);
  useEffect(() => {
    saveUiPrefs({ theme });
    // Portal-like surfaces (mini player, sheets, body) live outside the shell wrapper.
    document.documentElement.dataset.theme = theme;
    const metaThemeColor = document.querySelector('meta[name="theme-color"]');
    if (metaThemeColor) {
      metaThemeColor.setAttribute(
        'content',
        theme === 'dark' ? '#0b0b0d' : '#f7f6f3',
      );
    }
  }, [theme]);

  const [partyInviteCode, setPartyInviteCode] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('party')?.trim().toUpperCase();
    return code && code.length >= 4 ? code : null;
  });

  // Beim Laden gemerkt: Wurde die Ersteinrichtung mittendrin verlassen?
  const [isSetupPending, setSetupPending] = useState(
    () => loadWizardStep() !== null,
  );

  const healthQuery = useQuery({
    queryKey: ['healthz'],
    queryFn: fetchHealth,
  });

  const authQuery = useQuery({
    queryKey: SESSION_BOOTSTRAP_QUERY_KEY,
    queryFn: () => sonoraApi.getSessionBootstrap(),
    retry: false,
    initialData: loadRememberedSession,
    initialDataUpdatedAt: 0,
  });
  const session = authQuery.data;
  useEffect(() => {
    if (session) rememberSession(session.user);
  }, [session]);

  useEffect(() => {
    const handleUnauthorized = () => {
      void queryClient.invalidateQueries({ queryKey: ['auth', 'bootstrap'] });
    };
    window.addEventListener('sonora:unauthorized', handleUnauthorized);
    return () => {
      window.removeEventListener('sonora:unauthorized', handleUnauthorized);
    };
  }, [queryClient]);

  const brandName = healthQuery.data?.appName ?? DEFAULT_APP_NAME;
  const canExitGuestMode = shouldShowGuestExitButton(authQuery.data?.user);

  const enterPartyGuestMode = (code: string) => {
    const normalized = code.trim().toUpperCase();
    if (!normalized) return;
    const url = new URL(window.location.href);
    url.searchParams.set('party', normalized);
    window.history.replaceState({}, '', url.toString());
    setPartyInviteCode(normalized);
  };

  if (partyInviteCode) {
    return (
      <ErrorBoundary
        fallbackTitle="Party-Gastmodus konnte nicht geladen werden"
        resetKey={partyInviteCode}
      >
        <Suspense fallback={<ViewFallback />}>
          <PartyGuestView
            inviteCode={partyInviteCode}
            {...(canExitGuestMode
              ? {
                  onExitGuestMode: () => {
                    const url = new URL(window.location.href);
                    url.searchParams.delete('party');
                    window.history.replaceState({}, '', url.toString());
                    setPartyInviteCode(null);
                  },
                }
              : {})}
          />
        </Suspense>
      </ErrorBoundary>
    );
  }

  if (authQuery.isLoading) {
    return (
      <div className="sn-app-shell p-8" data-theme={theme}>
        <div className="mx-auto max-w-4xl space-y-4">
          <Skeleton className="h-14 w-64" />
          <Skeleton className="h-64 w-full" />
        </div>
      </div>
    );
  }

  const bootstrap = authQuery.data ?? {
    user: null,
    setupRequired: false,
    setupTokenRequired: false,
  };

  const resumeAdmin =
    bootstrap.user?.roleName === 'admin' && isSetupPending
      ? bootstrap.user
      : undefined;

  if (!bootstrap.user || resumeAdmin) {
    return (
      <ErrorBoundary fallbackTitle="Anmeldung konnte nicht geladen werden">
        <Suspense fallback={<ViewFallback />}>
          <AuthSetupView
            brandName={brandName}
            setupRequired={bootstrap.setupRequired}
            setupTokenRequired={bootstrap.setupTokenRequired}
            theme={theme}
            onToggleTheme={() => {
              setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
            }}
            resumeAdmin={resumeAdmin}
            onJoinPartyCode={enterPartyGuestMode}
            onAuthenticated={(user) => {
              setSetupPending(false);
              applySessionChange(queryClient, user);
            }}
          />
        </Suspense>
      </ErrorBoundary>
    );
  }

  return (
    <AuthenticatedStudioApp
      user={bootstrap.user}
      brandName={brandName}
      onRefetchHealth={() => {
        void healthQuery.refetch();
      }}
      theme={theme}
      onToggleTheme={() => {
        setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
      }}
      onJoinPartyCode={enterPartyGuestMode}
      onSignedOut={() => {
        applySessionChange(queryClient, null);
        pushToast('Von der Sitzung abgemeldet', 'info');
      }}
    />
  );
}

function AuthenticatedStudioApp({
  user,
  brandName,
  onRefetchHealth,
  theme,
  onToggleTheme,
  onJoinPartyCode,
  onSignedOut,
}: {
  user: PublicUserDto;
  brandName: string;
  onRefetchHealth: () => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onJoinPartyCode: (code: string) => void;
  onSignedOut: () => void;
}) {
  const { pushToast } = useToast();
  const queryClient = useQueryClient();

  const initialRoute = useMemo<StudioHistoryEntry>(() => {
    if (typeof window === 'undefined') {
      return {
        section: 'overview',
        selectedAlbumId: null,
        selectedArtistId: null,
        subRoute: null,
      };
    }
    const fromHash = parseStudioHash(window.location.hash);
    if (fromHash) {
      return fromHash;
    }
    const params = new URLSearchParams(window.location.search);
    return {
      section: params.get('remote') === '1' ? 'jam' : 'overview',
      selectedAlbumId: null,
      selectedArtistId: null,
      subRoute: null,
    };
  }, []);

  const [activeNav, setActiveNav] = useState<StudioNavSection>(
    initialRoute.section,
  );
  const [selectedArtistId, setSelectedArtistId] = useState<string | null>(
    initialRoute.selectedArtistId,
  );
  const [selectedAlbumId, setSelectedAlbumId] = useState<string | null>(
    initialRoute.selectedAlbumId,
  );
  const [subRoute, setSubRoute] = useState<string | null>(
    initialRoute.subRoute,
  );

  const favoritesQuery = useQuery({
    queryKey: ['favorites'],
    queryFn: () => sonoraApi.listFavorites(),
  });

  const playlistsQuery = useQuery({
    queryKey: ['playlists'],
    queryFn: () => sonoraApi.listPlaylists(),
  });

  const favoriteTrackIds = useMemo(
    () => new Set((favoritesQuery.data?.tracks ?? []).map((t) => t.id)),
    [favoritesQuery.data],
  );
  const favoriteAlbumIds = useMemo(
    () => new Set((favoritesQuery.data?.albums ?? []).map((a) => a.id)),
    [favoritesQuery.data],
  );
  const favoriteArtistIds = useMemo(
    () => new Set((favoritesQuery.data?.artists ?? []).map((a) => a.id)),
    [favoritesQuery.data],
  );

  async function handleToggleFavorite(
    entityType: FavoriteEntityType,
    entityId: string,
  ) {
    const isStarred =
      entityType === 'track'
        ? favoriteTrackIds.has(entityId)
        : entityType === 'album'
          ? favoriteAlbumIds.has(entityId)
          : favoriteArtistIds.has(entityId);

    const coverSrc = sonoraApi.getCoverUrl(entityId, '256');
    try {
      if (isStarred) {
        await sonoraApi.unstarEntity(entityType, entityId);
        pushToast('Aus den Favoriten entfernt', 'info', {
          icon: 'heart-off',
          coverSrc,
        });
      } else {
        await sonoraApi.starEntity(entityType, entityId);
        pushToast('Zu Favoriten hinzugefügt', 'success', {
          icon: 'heart',
          coverSrc,
        });
      }
      await queryClient.invalidateQueries({ queryKey: ['favorites'] });
    } catch (err) {
      pushToast(
        err instanceof Error
          ? err.message
          : 'Favoriten konnten nicht aktualisiert werden',
        'danger',
      );
    }
  }

  async function handleAddTrackToPlaylist(playlistId: string, trackId: string) {
    try {
      await sonoraApi.addPlaylistTrack(playlistId, trackId);
      await queryClient.invalidateQueries({ queryKey: ['playlists'] });
      pushToast('Titel zur Playlist hinzugefügt', 'success', {
        icon: 'playlist',
        coverSrc: sonoraApi.getCoverUrl(trackId, '256'),
      });
    } catch (err) {
      pushToast(
        err instanceof Error
          ? err.message
          : 'Titel konnte nicht zur Playlist hinzugefügt werden',
        'danger',
      );
    }
  }

  const playlists = playlistsQuery.data?.playlists ?? [];

  return (
    <UpnpCastProvider enabled={true}>
      <PlayerProvider
        favoriteTrackIds={favoriteTrackIds}
        onToggleFavoriteTrack={(trackId) => {
          void handleToggleFavorite('track', trackId);
        }}
        onOpenAlbum={(albumId) => {
          // The shell's hashchange listener navigates and records history.
          window.location.hash = encodeStudioHash({
            section: 'albums',
            selectedAlbumId: albumId,
            selectedArtistId: null,
            subRoute: null,
          });
        }}
        onOpenArtist={(artistId) => {
          window.location.hash = encodeStudioHash({
            section: 'artists',
            selectedAlbumId: null,
            selectedArtistId: artistId,
            subRoute: null,
          });
        }}
        onHistoryRecorded={() => {
          void queryClient.invalidateQueries({ queryKey: ['history'] });
          void queryClient.invalidateQueries({
            queryKey: ['catalog', 'continue-listening'],
          });
          void queryClient.invalidateQueries({ queryKey: ['stats'] });
          void queryClient.invalidateQueries({ queryKey: ['scrobbling'] });
        }}
      >
        <PartyProvider currentUser={user}>
          <StudioShellFrame
            user={user}
            brandName={brandName}
            onRefetchHealth={onRefetchHealth}
            theme={theme}
            onToggleTheme={onToggleTheme}
            onJoinPartyCode={onJoinPartyCode}
            onSignedOut={onSignedOut}
            activeNav={activeNav}
            setActiveNav={setActiveNav}
            selectedArtistId={selectedArtistId}
            setSelectedArtistId={setSelectedArtistId}
            subRoute={subRoute}
            setSubRoute={setSubRoute}
            selectedAlbumId={selectedAlbumId}
            setSelectedAlbumId={setSelectedAlbumId}
            favoriteTrackIds={favoriteTrackIds}
            favoriteAlbumIds={favoriteAlbumIds}
            favoriteArtistIds={favoriteArtistIds}
            favoritesData={favoritesQuery.data}
            playlists={playlists}
            onToggleFavorite={(entityType, entityId) => {
              void handleToggleFavorite(entityType, entityId);
            }}
            onAddTrackToPlaylist={(playlistId, trackId) => {
              void handleAddTrackToPlaylist(playlistId, trackId);
            }}
          />
        </PartyProvider>
      </PlayerProvider>
    </UpnpCastProvider>
  );
}

function StudioShellFrame({
  user,
  brandName,
  onRefetchHealth,
  theme,
  onToggleTheme,
  onJoinPartyCode,
  onSignedOut,
  activeNav,
  setActiveNav,
  selectedArtistId,
  setSelectedArtistId,
  subRoute,
  setSubRoute,
  selectedAlbumId,
  setSelectedAlbumId,
  favoriteTrackIds,
  favoriteAlbumIds,
  favoriteArtistIds,
  favoritesData,
  playlists,
  onToggleFavorite,
  onAddTrackToPlaylist,
}: {
  user: PublicUserDto;
  brandName: string;
  onRefetchHealth: () => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onJoinPartyCode: (code: string) => void;
  onSignedOut: () => void;
  activeNav: StudioNavSection;
  setActiveNav: (nav: StudioNavSection) => void;
  selectedArtistId: string | null;
  setSelectedArtistId: (id: string | null) => void;
  subRoute: string | null;
  setSubRoute: (route: string | null) => void;
  selectedAlbumId: string | null;
  setSelectedAlbumId: (id: string | null) => void;
  favoriteTrackIds: Set<string>;
  favoriteAlbumIds: Set<string>;
  favoriteArtistIds: Set<string>;
  favoritesData:
    | {
        tracks: Track[];
        albums: Album[];
        artists: Artist[];
      }
    | undefined;
  playlists: Playlist[];
  onToggleFavorite: (entityType: FavoriteEntityType, entityId: string) => void;
  onAddTrackToPlaylist: (playlistId: string, trackId: string) => void;
}) {
  const player = usePlayer();
  useAccentTheme(theme);
  useLiveTab(brandName);
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const isAdmin = user.roleName === 'admin';

  const [selectedLibraryId, setSelectedLibraryId] = useState<
    string | undefined
  >(undefined);
  const librariesQuery = useQuery({
    queryKey: ['catalog', 'libraries'],
    queryFn: () => sonoraApi.listLibraries(),
  });
  const libraries = librariesQuery.data?.libraries ?? [];

  useEffect(() => {
    if (
      selectedLibraryId &&
      librariesQuery.data &&
      !librariesQuery.data.libraries.some((lib) => lib.id === selectedLibraryId)
    ) {
      setSelectedLibraryId(undefined);
    }
  }, [librariesQuery.data, selectedLibraryId]);

  const [globalSearchQuery, setGlobalSearchQuery] = useState('');
  const [isSyncingLibrary, setIsSyncingLibrary] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [isTourOpen, setIsTourOpen] = useState(
    () => activeNav === 'overview' && !hasSeenTour(user.id, tourStorage()),
  );
  const [shortcutsHelpOpen, setShortcutsHelpOpen] = useState(false);

  const { albums, artists, tracks, albumById, artistById, metaByTrackId } =
    useCatalogLookup(selectedLibraryId, {
      includeTracks: false,
    });

  const { openCastDrawer } = useUpnpCast();
  const party = useParty();
  const [adaptiveDeviceUi, setAdaptiveDeviceUi] = useState(
    () => loadUiPrefs().adaptiveDeviceUi,
  );
  const [deviceThemePref, setDeviceThemePref] = useState(
    () => loadUiPrefs().deviceTheme,
  );
  useEffect(() => {
    const syncPrefs = () => {
      const next = loadUiPrefs();
      setAdaptiveDeviceUi(next.adaptiveDeviceUi);
      setDeviceThemePref(next.deviceTheme);
    };
    window.addEventListener('sonora:ui-prefs-changed', syncPrefs);
    return () => {
      window.removeEventListener('sonora:ui-prefs-changed', syncPrefs);
    };
  }, []);
  useEffect(() => {
    const nextTheme = resolveAdaptiveDeviceTheme(
      player.speaker?.profile,
      adaptiveDeviceUi,
      deviceThemePref,
    );
    document.documentElement.dataset.deviceTheme = nextTheme;
    return () => {
      document.documentElement.dataset.deviceTheme = 'sonora';
    };
  }, [player.speaker?.profile, adaptiveDeviceUi, deviceThemePref]);
  const [navHistory, setNavHistory] = useState<StudioHistoryEntry[]>(() => [
    {
      section: activeNav,
      selectedAlbumId,
      selectedArtistId,
      subRoute,
    },
  ]);
  const [historyIdx, setHistoryIdx] = useState(0);
  const prevIngestSigRef = useRef<string | null>(null);
  const lastSyncedHashRef = useRef<string>(
    typeof window !== 'undefined' ? window.location.hash : '',
  );

  function syncStudioHash(
    entry: StudioHistoryEntry,
    mode: 'push' | 'replace',
  ): void {
    if (typeof window === 'undefined') return;
    const nextHash = encodeStudioHash(entry);
    lastSyncedHashRef.current = nextHash;
    if (window.location.hash !== nextHash) {
      if (mode === 'push') {
        window.history.pushState(null, '', nextHash);
      } else {
        window.history.replaceState(null, '', nextHash);
      }
    }
  }

  useEffect(() => {
    const onExternalHashChange = () => {
      const currentHash = window.location.hash;
      if (currentHash === lastSyncedHashRef.current) {
        return;
      }
      const parsed = parseStudioHash(currentHash);
      if (!parsed) return;
      lastSyncedHashRef.current = currentHash;
      setActiveNav(parsed.section);
      setProfileMenuOpen(false);
      setSelectedAlbumId(parsed.selectedAlbumId);
      setSelectedArtistId(parsed.selectedArtistId);
      setSubRoute(parsed.subRoute);
      setNavHistory((prev) => {
        const nextState = pushStudioHistoryEntry(prev, prev.length - 1, parsed);
        setHistoryIdx(nextState.index);
        return nextState.history;
      });
    };

    const initialHash = parseStudioHash(window.location.hash);
    if (!initialHash) {
      syncStudioHash(
        {
          section: activeNav,
          selectedAlbumId,
          selectedArtistId,
          subRoute,
        },
        'replace',
      );
    }

    window.addEventListener('hashchange', onExternalHashChange);
    window.addEventListener('popstate', onExternalHashChange);
    return () => {
      window.removeEventListener('hashchange', onExternalHashChange);
      window.removeEventListener('popstate', onExternalHashChange);
    };
  }, []);

  const ingestStatusQuery = useQuery({
    queryKey: ['ingest-status'],
    queryFn: () => sonoraApi.getIngestStatus(),
    refetchInterval: (query) => {
      if (query.state.status === 'error') return false;
      const data = query.state.data;
      if (!data) return false;
      return data.scanRunning || data.running || data.discoveredCount > 0
        ? 2000
        : false;
    },
  });
  const totalTracksCount =
    ingestStatusQuery.data?.totalActiveTracks ?? tracks.length;

  const ingestBatchSignature = ingestStatusQuery.data
    ? `${String(ingestStatusQuery.data.scanRunning)}:${String(ingestStatusQuery.data.running)}:${String(Math.floor(ingestStatusQuery.data.enrichedCount / 25))}:${String(ingestStatusQuery.data.discoveredCount === 0)}`
    : '';

  useEffect(() => {
    if (!ingestBatchSignature) return;
    if (prevIngestSigRef.current === null) {
      prevIngestSigRef.current = ingestBatchSignature;
      return;
    }
    if (prevIngestSigRef.current === ingestBatchSignature) return;
    prevIngestSigRef.current = ingestBatchSignature;
    void queryClient.invalidateQueries({ queryKey: ['catalog'] });
  }, [ingestBatchSignature, queryClient]);

  function scrollViewportToTop() {
    if (
      typeof window !== 'undefined' &&
      typeof window.scrollTo === 'function'
    ) {
      try {
        window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
      } catch {
        window.scrollTo(0, 0);
      }
    }
  }

  function navigateTo(
    next: StudioNavSection,
    detail?: {
      albumId?: string | null | undefined;
      artistId?: string | null | undefined;
      subRoute?: string | null | undefined;
      /** Ersetzt den aktuellen Eintrag, damit „Zurück“ Zwischenschritte überspringt. */
      replace?: boolean | undefined;
    },
  ) {
    const nextAlbumId = next === 'albums' ? (detail?.albumId ?? null) : null;
    const nextArtistId = next === 'artists' ? (detail?.artistId ?? null) : null;
    const nextSubRoute = SUB_ROUTE_SECTIONS.has(next)
      ? (detail?.subRoute ?? null)
      : null;
    const nextEntry: StudioHistoryEntry = {
      section: next,
      selectedAlbumId: nextAlbumId,
      selectedArtistId: nextArtistId,
      subRoute: nextSubRoute,
    };
    setActiveNav(next);
    setProfileMenuOpen(false);
    setSelectedAlbumId(nextAlbumId);
    setSelectedArtistId(nextArtistId);
    setSubRoute(nextSubRoute);
    setNavHistory((prev) => {
      const base = detail?.replace
        ? prev.slice(0, historyIdx)
        : prev.slice(0, historyIdx + 1);
      const nextState = pushStudioHistoryEntry(
        base,
        base.length - 1,
        nextEntry,
      );
      setHistoryIdx(nextState.index);
      return nextState.history;
    });
    syncStudioHash(nextEntry, detail?.replace ? 'replace' : 'push');
    scrollViewportToTop();
  }

  function handleHistoryBack() {
    if (historyIdx > 0) {
      const prevIdx = historyIdx - 1;
      const target = navHistory[prevIdx];
      if (target) {
        setHistoryIdx(prevIdx);
        setActiveNav(target.section);
        setSelectedAlbumId(target.selectedAlbumId);
        setSelectedArtistId(target.selectedArtistId);
        setSubRoute(target.subRoute);
        syncStudioHash(target, 'replace');
        scrollViewportToTop();
      }
    }
  }

  function handleHistoryForward() {
    if (historyIdx < navHistory.length - 1) {
      const nextIdx = historyIdx + 1;
      const target = navHistory[nextIdx];
      if (target) {
        setHistoryIdx(nextIdx);
        setActiveNav(target.section);
        setSelectedAlbumId(target.selectedAlbumId);
        setSelectedArtistId(target.selectedArtistId);
        setSubRoute(target.subRoute);
        syncStudioHash(target, 'replace');
        scrollViewportToTop();
      }
    }
  }

  // Always points at the freshest closures so the global listeners below can be registered exactly once.
  const shortcutHandlersRef = useRef({
    navigateTo,
    player,
    commandPaletteOpen,
    shortcutsHelpOpen,
  });
  shortcutHandlersRef.current = {
    navigateTo,
    player,
    commandPaletteOpen,
    shortcutsHelpOpen,
  };

  // Global shortcuts: Cmd/Ctrl+K command palette, Cmd/Ctrl+B sidebar, ? shortcuts help,
  // Escape/click-outside for profile menu, plus player keys (Space, M, Arrow left/right).
  useEffect(() => {
    function onKeyDown(e: globalThis.KeyboardEvent) {
      const handlers = shortcutHandlersRef.current;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setProfileMenuOpen(false);
        setShortcutsHelpOpen(false);
        setCommandPaletteOpen((prev) => !prev);
      } else if (e.key === 'Escape') {
        setProfileMenuOpen(false);
      } else if (!e.metaKey && !e.ctrlKey && !e.altKey) {
        const action = resolvePlayerShortcut(e.key, e.target);
        if (!action) return;
        if (action === 'open-shortcuts-help') {
          e.preventDefault();
          setProfileMenuOpen(false);
          setCommandPaletteOpen(false);
          setShortcutsHelpOpen((prev) => !prev);
          return;
        }
        if (handlers.commandPaletteOpen || handlers.shortcutsHelpOpen) {
          return;
        }
        e.preventDefault();
        const { player: p } = handlers;
        if (action === 'toggle-play') p.togglePlayPause();
        else if (action === 'toggle-mute') p.toggleMute();
        else if (action === 'seek-back')
          p.seekToSeconds(p.getPositionSec() - 5);
        else p.seekToSeconds(p.getPositionSec() + 5);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  async function handleQuickSync() {
    if (!isAdmin) return;
    setIsSyncingLibrary(true);
    try {
      const libs = await sonoraApi.adminListLibraries();
      let targetLibraries = libs.libraries.filter((l) => l.isEnabled);

      if (libs.libraries.length === 0) {
        const discovered = await sonoraApi.adminDiscoverFsRoots();
        const candidateRoots = discovered.roots.filter(
          (root) =>
            root.exists && root.readable && !root.alreadyRegisteredLibraryId,
        );
        const audioRoots = candidateRoots.filter(
          (root) => root.audioFileCount > 0,
        );
        const toRegister =
          audioRoots.length > 0 ? audioRoots : candidateRoots.slice(0, 1);

        if (toRegister.length > 0) {
          const created = [];
          for (const root of toRegister) {
            const res = await sonoraApi.adminCreateLibrary({
              name: root.label,
              rootPath: root.path,
              isEnabled: true,
            });
            created.push(res.library);
          }
          targetLibraries = created;
        } else {
          const fallback = await sonoraApi.adminCreateLibrary({
            name: 'Hauptmediathek',
            rootPath: '.',
            isEnabled: true,
          });
          targetLibraries = [fallback.library];
        }
      } else if (targetLibraries.length === 0) {
        pushToast(
          'Alle Mediatheken sind derzeit deaktiviert – aktiviere mindestens eine unter „Verwaltung“.',
          'info',
        );
        return;
      }

      for (const lib of targetLibraries) {
        await sonoraApi.adminTriggerScan(lib.id, false, false);
      }
      pushToast('Inkrementeller Hintergrund-Scan gestartet', 'success');
      await queryClient.invalidateQueries({ queryKey: ['ingest-status'] });
      await queryClient.invalidateQueries({ queryKey: ['catalog'] });
      onRefetchHealth();
    } catch (err) {
      pushToast(
        err instanceof Error
          ? err.message
          : 'Synchronisierung der Mediathek fehlgeschlagen',
        'danger',
      );
    } finally {
      setIsSyncingLibrary(false);
    }
  }

  const playlistPage = parsePlaylistRoute(
    activeNav === 'playlists' ? subRoute : null,
  );
  const smartPlaylistsQuery = useQuery({
    queryKey: ['smart-playlists'],
    queryFn: () => sonoraApi.listSmartPlaylists(),
  });
  const collectionsQuery = useQuery({
    queryKey: ['collections'],
    queryFn: () => sonoraApi.listCollections(),
    enabled: activeNav === 'collections',
  });
  const playlistCount =
    playlists.length + (smartPlaylistsQuery.data?.smartPlaylists.length ?? 0);

  const libraryNavItems: {
    id: StudioNavSection;
    label: string;
    badge?: string | undefined;
  }[] = [
    {
      id: 'albums',
      label: 'Alben',
      badge: albums.length > 0 ? String(albums.length) : undefined,
    },
    {
      id: 'artists',
      label: 'Künstler',
      badge: artists.length > 0 ? String(artists.length) : undefined,
    },
    {
      id: 'favorites',
      label: 'Titel',
      badge: totalTracksCount > 0 ? String(totalTracksCount) : undefined,
    },
    {
      id: 'playlists',
      label: 'Playlists',
      badge: playlistCount > 0 ? String(playlistCount) : undefined,
    },
    { id: 'galaxy', label: 'Galaxie' },
    { id: 'collections', label: 'Sammlungen' },
    { id: 'folders', label: 'Ordner' },
    { id: 'history', label: 'Hörverlauf' },
  ];

  const libraryNavIds = new Set<StudioNavSection>(
    libraryNavItems.map((item) => item.id),
  );
  const isLibraryNavActive = libraryNavIds.has(activeNav);
  const isMoreNavActive = MORE_NAV_SECTIONS.has(activeNav);
  const [lastLibraryNav, setLastLibraryNav] =
    useState<StudioNavSection>('albums');
  if (isLibraryNavActive && lastLibraryNav !== activeNav) {
    setLastLibraryNav(activeNav);
  }
  const closeMoreSheet = useCallback(() => {
    setProfileMenuOpen(false);
  }, []);
  const dockWorld = resolveFilterWorld(
    player.activePreset.presetId,
    player.isEffectBypassed,
  );
  // Ohne Filter folgt der Fortschritt der Textfarbe, auch im hellen Modus.
  const dockWorldTint =
    dockWorld.presetId === 'off' ? 'var(--st-text)' : dockWorld.tint;
  const showLibrarySwitcher = shouldShowLibrarySwitcherBar(
    libraries.length,
    activeNav,
  );

  const selectedAlbumObj = selectedAlbumId
    ? albumById.get(selectedAlbumId)
    : undefined;
  const selectedArtistObj = selectedArtistId
    ? artistById.get(selectedArtistId)
    : undefined;

  const hasDetail = Boolean(selectedAlbumId ?? selectedArtistId ?? subRoute);

  const breadcrumb = resolveStudioBreadcrumb(activeNav, {
    selectedAlbumTitle: selectedAlbumObj?.title ?? null,
    selectedArtistName: selectedArtistObj?.name ?? null,
    subRouteTitle:
      activeNav === 'collections'
        ? collectionsQuery.data?.collections.find(
            (collection) => collection.id === subRoute,
          )?.name
        : activeNav === 'folders'
          ? subRoute?.split('/').at(-1)
          : resolvePlaylistPageTitle(
              playlistPage,
              playlists,
              smartPlaylistsQuery.data?.smartPlaylists ?? [],
            ),
  });

  const sharedCatalogProps = {
    isAdmin,
    libraryId: selectedLibraryId,
    favoriteTrackIds,
    favoriteAlbumIds,
    favoriteArtistIds,
    onToggleFavorite,
    playlists,
    onAddTrackToPlaylist,
    onSelectArtist: (artistId: string) => {
      navigateTo('artists', { artistId });
    },
    onSelectAlbum: (albumId: string) => {
      navigateTo('albums', { albumId });
    },
    onOpenOccasion: (id: OccasionId) => {
      navigateTo('playlists', {
        subRoute: encodePlaylistRoute({ kind: 'occasion', id }) ?? undefined,
      });
    },
    onOpenAlbums: () => {
      navigateTo('albums');
    },
    onOpenGalaxy: () => {
      navigateTo('galaxy');
    },
    onOpenTitles: () => {
      navigateTo('favorites');
    },
    onOpenFolders: () => {
      navigateTo('folders');
    },
    onOpenCollections: (collectionId?: string) => {
      navigateTo('collections', { subRoute: collectionId });
    },
    onOpenAdmin: isAdmin
      ? () => {
          navigateTo('admin');
        }
      : undefined,
  };

  const [edgeSwipeIndicator, setEdgeSwipeIndicator] = useState<{
    direction: EdgeSwipeDirection;
    progress: number;
  } | null>(null);
  const edgeSwipeRef = useRef<{
    direction: EdgeSwipeDirection;
    startX: number;
    startY: number;
    startTime: number;
    axis: SwipeAxis | null;
    dx: number;
  } | null>(null);

  const handleShellTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    if (player.isPlayerSheetOpen || commandPaletteOpen || shortcutsHelpOpen) {
      return;
    }
    const target = e.target as HTMLElement | null;
    if (
      target?.closest(
        '.sn-carousel, [data-track-row="true"], [role="dialog"], input[type="range"], .sn-tablist, [data-no-sheet-swipe="true"]',
      )
    ) {
      return;
    }
    const touch = e.touches[0];
    if (!touch || typeof window === 'undefined') return;
    const edgeDir = resolveEdgeSwipeDirection(
      touch.clientX,
      window.innerWidth,
      28,
    );
    if (!edgeDir) return;
    if (edgeDir === 'back' && historyIdx <= 0) return;
    if (edgeDir === 'forward' && historyIdx >= navHistory.length - 1) return;
    edgeSwipeRef.current = {
      direction: edgeDir,
      startX: touch.clientX,
      startY: touch.clientY,
      startTime: Date.now(),
      axis: null,
      dx: 0,
    };
  };

  const handleShellTouchMove = (e: TouchEvent<HTMLDivElement>) => {
    const state = edgeSwipeRef.current;
    const touch = e.touches[0];
    if (!state || !touch) return;
    const dx = touch.clientX - state.startX;
    const dy = touch.clientY - state.startY;
    if (!state.axis) {
      const nextAxis = resolveSwipeAxis(dx, dy, 10);
      if (!nextAxis) return;
      state.axis = nextAxis;
    }
    if (state.axis !== 'horizontal') return;
    if (state.direction === 'back' && dx <= 0) return;
    if (state.direction === 'forward' && dx >= 0) return;
    const clamped = clampElasticOffset(dx, 96, 0.85);
    state.dx = clamped;
    setEdgeSwipeIndicator({
      direction: state.direction,
      progress: Math.min(1, Math.abs(clamped) / 60),
    });
  };

  const handleShellTouchEnd = () => {
    const state = edgeSwipeRef.current;
    edgeSwipeRef.current = null;
    setEdgeSwipeIndicator(null);
    if (!state || state.axis !== 'horizontal') return;
    if (shouldTriggerSwipe(state.dx, Date.now() - state.startTime, 56)) {
      triggerHapticFeedback(10);
      if (state.direction === 'back' && state.dx > 0) {
        handleHistoryBack();
      } else if (state.direction === 'forward' && state.dx < 0) {
        handleHistoryForward();
      }
    }
  };

  const handleShellTouchCancel = () => {
    edgeSwipeRef.current = null;
    setEdgeSwipeIndicator(null);
  };

  return (
    <div
      className="sn-app-shell st-shell relative min-h-screen overflow-x-clip"
      data-theme={theme}
      onTouchStart={handleShellTouchStart}
      onTouchMove={handleShellTouchMove}
      onTouchEnd={handleShellTouchEnd}
      onTouchCancel={handleShellTouchCancel}
    >
      {/* Native iOS-Style Edge-Swipe Back / Forward Indicator */}
      {edgeSwipeIndicator && edgeSwipeIndicator.progress > 0.15 ? (
        <div
          aria-hidden="true"
          className={`sn-force-white pointer-events-none fixed top-1/2 -translate-y-1/2 z-[65] rounded-full bg-black/75 px-3.5 py-2 text-xs font-semibold text-white transition-opacity ${
            edgeSwipeIndicator.direction === 'back' ? 'left-3' : 'right-3'
          }`}
          style={{
            opacity: Math.min(1, edgeSwipeIndicator.progress * 1.15),
          }}
        >
          {edgeSwipeIndicator.direction === 'back' ? '‹ Zurück' : 'Vor ›'}
        </div>
      ) : null}
      <StudioBackdrop />

      <StudioTopBar
        onDark={activeNav === 'galaxy'}
        brandName={brandName}
        sectionLabel={breadcrumb.sectionLabel}
        detailLabel={breadcrumb.detailLabel}
        userInitials={user.username.slice(0, 2).toUpperCase()}
        canGoBack={historyIdx > 0 || hasDetail}
        canGoForward={historyIdx < navHistory.length - 1}
        onBack={() => {
          if (historyIdx > 0) handleHistoryBack();
          else navigateTo(activeNav);
        }}
        onForward={handleHistoryForward}
        onOpenCommandPalette={() => {
          setProfileMenuOpen(false);
          setCommandPaletteOpen(true);
        }}
        onOpenProfile={() => {
          setProfileMenuOpen(true);
        }}
        isAdmin={isAdmin}
        isSyncing={isSyncingLibrary}
        onQuickSync={() => {
          void handleQuickSync();
        }}
        ingestStatus={ingestStatusQuery.data}
      />

      <main className="st-shell-main min-w-0 px-4 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-[1400px] pt-2 sm:pt-4">
          {isLibraryNavActive && !hasDetail && activeNav !== 'galaxy' ? (
            <div data-tour="library-nav">
              <LibrarySegments
                segments={libraryNavItems.map((item) => ({
                  id: item.id,
                  label: item.label,
                  count: item.badge,
                }))}
                activeId={activeNav}
                onSelect={(id) => {
                  navigateTo(id);
                }}
              />
            </div>
          ) : null}

          {showLibrarySwitcher && activeNav !== 'galaxy' ? (
            <LibrarySwitcherBar
              libraries={libraries}
              selectedLibraryId={selectedLibraryId}
              onSelectLibrary={(nextLibraryId) => {
                setSelectedLibraryId(nextLibraryId);
                setSelectedAlbumId(null);
                setSelectedArtistId(null);
                setSubRoute(null);
              }}
            />
          ) : null}

          <ViewStage
            activeKey={`${activeNav}-${selectedAlbumId ?? ''}-${selectedArtistId ?? ''}-${activeNav === 'folders' ? '' : (subRoute ?? '')}-${selectedLibraryId ?? 'all'}`}
            depth={hasDetail && activeNav !== 'folders' ? 1 : 0}
            preferFade={peekCoverFlightKey() !== null}
          >
            <ErrorBoundary
              fallbackTitle="Bereich konnte nicht geladen werden"
              resetKey={`${activeNav}-${subRoute ?? ''}-${selectedLibraryId ?? 'all'}`}
            >
              <Suspense fallback={<ViewFallback />}>
                {activeNav === 'overview' ? (
                  <HomeCatalogView {...sharedCatalogProps} />
                ) : activeNav === 'artists' ? (
                  <ArtistsView
                    {...sharedCatalogProps}
                    selectedArtistId={selectedArtistId}
                    onClearSelectedArtist={() => {
                      navigateTo('artists');
                    }}
                  />
                ) : activeNav === 'albums' ? (
                  <AlbumsView
                    {...sharedCatalogProps}
                    selectedAlbumId={selectedAlbumId}
                    onClearSelectedAlbum={() => {
                      navigateTo('albums');
                    }}
                  />
                ) : activeNav === 'galaxy' ? (
                  <GalaxyView
                    libraryId={selectedLibraryId}
                    onOpenPlaylist={(playlistId) => {
                      navigateTo('playlists', { subRoute: playlistId });
                    }}
                  />
                ) : activeNav === 'collections' ? (
                  <CollectionsView
                    {...sharedCatalogProps}
                    currentUserId={user.id}
                    collectionId={subRoute}
                    onOpenCollection={(collectionId, options) => {
                      navigateTo('collections', {
                        subRoute: collectionId,
                        replace: options?.replace,
                      });
                    }}
                  />
                ) : activeNav === 'folders' ? (
                  <FoldersView
                    {...sharedCatalogProps}
                    path={subRoute ?? ''}
                    onOpenPath={(path) => {
                      navigateTo('folders', { subRoute: path || null });
                    }}
                  />
                ) : activeNav === 'search' ? (
                  <SearchCatalogView
                    {...sharedCatalogProps}
                    externalQuery={globalSearchQuery}
                    onExternalQueryChange={setGlobalSearchQuery}
                  />
                ) : activeNav === 'radio' ? (
                  <RadioView />
                ) : activeNav === 'playlists' ? (
                  <PlaylistsView
                    libraryId={selectedLibraryId}
                    currentUserId={user.id}
                    route={playlistPage}
                    playlists={playlists}
                    favoriteTrackIds={favoriteTrackIds}
                    onNavigate={(route, options) => {
                      navigateTo('playlists', {
                        subRoute: encodePlaylistRoute(route),
                        replace: options?.replace,
                      });
                    }}
                    onToggleFavoriteTrack={(trackId) => {
                      onToggleFavorite('track', trackId);
                    }}
                    onAddTrackToPlaylist={onAddTrackToPlaylist}
                    onSelectAlbum={sharedCatalogProps.onSelectAlbum}
                    onSelectArtist={sharedCatalogProps.onSelectArtist}
                  />
                ) : activeNav === 'alarm' ? (
                  <AlarmView isAdmin={isAdmin} playlists={playlists} />
                ) : activeNav === 'jam' ? (
                  <PartyView currentUser={user} />
                ) : activeNav === 'favorites' ? (
                  <TitlesView
                    libraryId={selectedLibraryId}
                    favoriteTracks={favoritesData?.tracks ?? []}
                    favoriteAlbums={favoritesData?.albums ?? []}
                    favoriteArtists={favoritesData?.artists ?? []}
                    favoriteTrackIds={favoriteTrackIds}
                    playlists={playlists}
                    onToggleFavorite={onToggleFavorite}
                    onAddTrackToPlaylist={onAddTrackToPlaylist}
                    onSelectAlbum={(albumId) => {
                      navigateTo('albums', { albumId });
                    }}
                    onSelectArtist={(artistId) => {
                      navigateTo('artists', { artistId });
                    }}
                  />
                ) : activeNav === 'history' ? (
                  <HistoryView
                    libraryId={selectedLibraryId}
                    playlists={playlists}
                    onAddTrackToPlaylist={onAddTrackToPlaylist}
                    favoriteTrackIds={favoriteTrackIds}
                    onToggleFavoriteTrack={(trackId) => {
                      onToggleFavorite('track', trackId);
                    }}
                    onSelectAlbum={sharedCatalogProps.onSelectAlbum}
                    onSelectArtist={sharedCatalogProps.onSelectArtist}
                  />
                ) : activeNav === 'account' ? (
                  <AccountView user={user} />
                ) : activeNav === 'admin' && isAdmin ? (
                  <AdminView user={user} />
                ) : null}
              </Suspense>
            </ErrorBoundary>
          </ViewStage>
        </div>
      </main>

      <GlassDock
        worldTint={dockWorldTint}
        tabs={[
          {
            id: 'overview',
            label: 'Jetzt hören',
            icon: <StudioHomeIcon size={22} />,
            isActive: activeNav === 'overview',
            onSelect: () => {
              navigateTo('overview');
            },
          },
          {
            id: 'library',
            label: 'Mediathek',
            icon: <LibraryIcon size={22} />,
            isActive: isLibraryNavActive,
            onSelect: () => {
              navigateTo(isLibraryNavActive ? activeNav : lastLibraryNav);
            },
          },
          {
            id: 'search',
            label: 'Suche',
            icon: <StudioSearchIcon size={22} />,
            isActive: activeNav === 'search',
            onSelect: () => {
              navigateTo('search');
            },
          },
          {
            id: 'more',
            label: 'Mehr',
            icon: <MoreIcon size={22} />,
            isActive: profileMenuOpen || isMoreNavActive,
            badge: player.activeRadioStation ? 'Live' : undefined,
            onSelect: () => {
              setProfileMenuOpen(true);
            },
          },
        ]}
      />

      <MoreSheet
        open={profileMenuOpen}
        onClose={closeMoreSheet}
        user={user}
        isAdmin={isAdmin}
        activeNav={activeNav}
        radioLive={Boolean(player.activeRadioStation)}
        partyLive={party.session !== null}
        theme={theme}
        onToggleTheme={onToggleTheme}
        onNavigate={(next) => {
          navigateTo(next);
        }}
        onOpenSpeakers={() => {
          openCastDrawer();
        }}
        onOpenCommandPalette={() => {
          setCommandPaletteOpen(true);
        }}
        onOpenShortcuts={() => {
          setShortcutsHelpOpen(true);
        }}
        onStartTour={() => {
          setIsTourOpen(true);
        }}
        isSyncing={isSyncingLibrary}
        onQuickSync={() => {
          void handleQuickSync();
        }}
        onLogout={() => {
          void sonoraApi.logout().finally(() => {
            onSignedOut();
          });
        }}
      />

      {commandPaletteOpen ? (
        <CommandPalette
          open={commandPaletteOpen}
          onClose={() => {
            setCommandPaletteOpen(false);
          }}
          brandName={brandName}
          libraryId={selectedLibraryId}
          isAdmin={isAdmin}
          theme={theme}
          localTracks={tracks}
          localAlbums={albums}
          localArtists={artists}
          metaByTrackId={metaByTrackId}
          onNavigate={(nextNav) => {
            player.setPlayerSheetOpen(false);
            navigateTo(nextNav);
          }}
          onSelectAlbum={(albumId) => {
            player.setPlayerSheetOpen(false);
            navigateTo('albums', { albumId });
          }}
          onSelectArtist={(artistId) => {
            player.setPlayerSheetOpen(false);
            navigateTo('artists', { artistId });
          }}
          onJoinPartyCode={(code) => {
            player.setPlayerSheetOpen(false);
            onJoinPartyCode(code);
          }}
          onToggleTheme={onToggleTheme}
          onOpenShortcutsHelp={() => {
            setCommandPaletteOpen(false);
            setShortcutsHelpOpen(true);
          }}
        />
      ) : null}

      <ShortcutsHelpDialog
        open={shortcutsHelpOpen}
        onClose={() => {
          setShortcutsHelpOpen(false);
        }}
      />

      <NeedlePull />

      <Suspense fallback={null}>
        <AnimatePresence>
          {isTourOpen ? (
            <Tour
              key="tour"
              situation={{
                hasMusic: totalTracksCount > 0,
                isAdmin,
                isStandalone: isStandalone(),
              }}
              onOpenPage={(page) => {
                if (activeNav !== page || hasDetail) navigateTo(page);
              }}
              onOpenMore={setProfileMenuOpen}
              onClose={() => {
                markTourSeen(user.id, tourStorage());
                setIsTourOpen(false);
              }}
            />
          ) : null}
        </AnimatePresence>
      </Suspense>

      <AlarmBanner isHidden={activeNav === 'alarm'} />

      <CastSheet isAdmin={isAdmin} />
    </div>
  );
}
