import type {
  AddCollectionItemRequest,
  AdminAnalysisStatus,
  AdminFsRootsResponse,
  AdminAiResponse,
  AiPlaylistsStatusResponse,
  UpdateAdminAiRequest,
  Album,
  AlbumDetailResponse,
  AlbumRadioResponse,
  AlbumReleaseType,
  Artist,
  ArtistDetailResponse,
  ArtistRadioResponse,
  AudioCodec,
  AudioPresetsListResponse,
  AudioQualityFilter,
  AuditLogEntry,
  BatchTrackFeaturesResponse,
  BuildMixRequest,
  BuildMixResponse,
  CatalogSortBy,
  CodecsListResponse,
  Collection,
  CollectionDetailResponse,
  CollectionItem,
  ContinueListeningItem,
  CreateCollectionRequest,
  CreateCustomAudioPresetRequest,
  CreateInternetRadioStationRequest,
  CreateJamSessionRequest,
  CreateLibraryRequest,
  CreatePlaylistRequest,
  CreateSmartPlaylistRequest,
  CreateWebhookRequest,
  CustomAudioPreset,
  DecadeRadioResponse,
  DiscoveryHubsResponse,
  OccasionDetailResponse,
  OccasionId,
  OccasionsResponse,
  AlarmsResponse,
  GalaxyResponse,
  SaveAlarmRequest,
  DlnaStatusResponse,
  EnrichmentStatusResponse,
  Favorite,
  FavoriteEntityType,
  FavoritesResponse,
  FolderBrowseResponse,
  FsMountRoot,
  GenerateAiPlaylistRequest,
  GenerateAiPlaylistResponse,
  GenreRadioResponse,
  GenreSummary,
  ImportM3uPlaylistRequest,
  ImportM3uPlaylistResponse,
  InternetRadioStation,
  InternetRadioStationsListResponse,
  InviteJamUserRequest,
  JamControlAction,
  JamSession,
  JamSessionDetailResponse,
  JamSessionsListResponse,
  JamSuggestion,
  JoinPartyGuestRequest,
  Library,
  LibraryPublicSummary,
  ListeningStatsResponse,
  ManagePartyGuestRequest,
  PaginatedResponse,
  PartyGuestActionRequest,
  PartyGuestReactionRequest,
  PartyReaction,
  VoteJamTrackRequest,
  PartyGuestEntry,
  PartyGuestSession,
  PartyGuestStateResponse,
  PlayHistoryEntry,
  PlayHistoryResponse,
  Playlist,
  PlaylistDetailEntry,
  PlaylistDetailResponse,
  PreviewSmartPlaylistResponse,
  RadioDirectorySearchResponse,
  RadioStreamCodec,
  RecordPlayRequest,
  ReorderCollectionItemsRequest,
  ResolveJamSuggestionRequest,
  RoleName,
  SavePlaybackProgressRequest,
  SaveUserPlayQueueRequest,
  ScanRun,
  ScrobbleFlushResponse,
  ScrobbleStatusResponse,
  SearchResponse,
  Setting,
  SimilarArtistsResponse,
  SimilarTracksResponse,
  SmartPlaylist,
  SmartPlaylistDetailResponse,
  SmartPlaylistRules,
  SonicJourneyRequest,
  SonicJourneyResponse,
  StatsRange,
  SuggestJamTrackRequest,
  Track,
  TrackAudioFeatures,
  TrackDetailResponse,
  TrackLyricsResponse,
  TrackPlaybackProgress,
  TrackRadioResponse,
  UpdateAlbumMetadataRequest,
  UpdateArtistMetadataRequest,
  UpdateCollectionRequest,
  UpdateCustomAudioPresetRequest,
  UpdateDlnaSettingsRequest,
  UpdateInternetRadioStationRequest,
  UpdateLibraryRequest,
  UpdatePartyPermissionsRequest,
  UpdatePlaylistRequest,
  UpdateSmartPlaylistRequest,
  UpdateTrackMetadataRequest,
  UpdateUserLibraryAccessRequest,
  UpdateUserScrobbleSettingsRequest,
  UpdateWebhookRequest,
  LibraryInspectorResponse,
  OnlineMetadataSearchRequest,
  OnlineMetadataSearchResponse,
  UpnpCastQueueRequest,
  UpnpCastRequest,
  UpnpCommandRequest,
  UpnpRendererDevice,
  UpnpRendererQueueResponse,
  UpnpUpdateQueueRequest,
  UpnpRenderersListResponse,
  UpnpRendererStatus,
  UploadArtworkRequest,
  UserLibraryAccessMode,
  UserLibraryAccessResponse,
  UserPlayQueueState,
  UserRatingsResponse,
  UserTrackRating,
  WebhookPublic,
} from '@sonora/core';

export type {
  CatalogSortBy,
  Collection,
  CollectionDetailResponse,
  ContinueListeningItem,
  DiscoveryHubsResponse,
  EnrichmentStatusResponse,
  FolderBrowseResponse,
  FsMountRoot,
  LibraryPublicSummary,
  UserPlayQueueState,
  WebhookPublic,
};

export interface PublicUserDto {
  id: string;
  username: string;
  roleName: RoleName;
  isActive: boolean;
  libraryAccessMode?: UserLibraryAccessMode | undefined;
  allowedLibraryIds?: string[] | undefined;
  createdAt: string;
  updatedAt: string;
}

export interface PublicApiKeyDto {
  id: string;
  userId: string;
  label: string;
  keyPrefix: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface ScanProgressDto {
  scanRunId: string;
  libraryId: string;
  status: string;
  filesScanned: number;
  totalFilesDiscovered: number;
  /** `null`, solange gezählt wird; ältere Server kennen das Feld nicht. */
  totalFilesExpected?: number | null;
  tracksAdded: number;
  tracksUpdated: number;
  tracksMoved: number;
  tracksSoftDeleted: number;
  errors: Array<{ filePath: string; error: string }>;
}

export interface AdminBrowseDirectoryDto {
  name: string;
  fullPath: string;
  relativePath: string;
  audioFileCount: number;
}

export interface AdminBrowseFsResponseDto {
  rootId?: string;
  mediaRoot: string;
  currentPath: string;
  relativePath: string;
  parentRelativePath: string | null;
  audioFileCount: number;
  directories: AdminBrowseDirectoryDto[];
}

export interface AdminSyncStatusDto {
  watcherEnabled: boolean;
  watchedLibrariesCount: number;
  watchedDirectoryCount: number;
  scheduleIntervalMinutes: number;
}

export interface AdminApiKeyDto extends PublicApiKeyDto {
  username: string;
  userRole: RoleName;
}

export interface AdminInvitationDto {
  id: string;
  roleName: RoleName;
  createdByUserId: string | null;
  usedByUserId: string | null;
  expiresAt: string;
  usedAt: string | null;
  createdAt: string;
  status: 'pending' | 'redeemed' | 'expired';
}

export interface SonoraClientOptions {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  apiKey?: string;
}

export class SonoraApiClientError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'SonoraApiClientError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

const IFRAME_SESSION_STORAGE_KEY = 'sonora_iframe_session_token';

function readStoredSessionToken(): string | undefined {
  try {
    if (typeof sessionStorage !== 'undefined') {
      const val = sessionStorage.getItem(IFRAME_SESSION_STORAGE_KEY);
      if (val && val.trim().length > 0) {
        return val.trim();
      }
    }
  } catch {
    // Ignore storage access errors
  }
  return undefined;
}

function writeStoredSessionToken(token: string | null): void {
  try {
    if (typeof sessionStorage !== 'undefined') {
      if (token) {
        sessionStorage.setItem(IFRAME_SESSION_STORAGE_KEY, token);
      } else {
        sessionStorage.removeItem(IFRAME_SESSION_STORAGE_KEY);
      }
    }
  } catch {
    // Ignore storage access errors
  }
}

const coverCacheVersions = new Map<string, number>();

export function bumpCoverCacheVersion(entityId: string): number {
  const next = Math.max(
    Date.now(),
    (coverCacheVersions.get(entityId) ?? 0) + 1,
  );
  coverCacheVersions.set(entityId, next);
  return next;
}

export function getCoverCacheVersion(entityId: string): number | undefined {
  return coverCacheVersions.get(entityId);
}

/** Verschlüsselte Adresse im Heimnetz mit eigenem Zertifikat. */
export interface LanHttpsStatusDto {
  available: boolean;
  enabled: boolean;
  port: number | null;
  hosts: string[];
}

export function createSonoraApiClient(options: SonoraClientOptions = {}) {
  const baseUrl = (options.baseUrl ?? '').replace(/\/+$/, '');
  const fetchFn = options.fetchImpl ?? fetch;
  let memorySessionToken: string | undefined = readStoredSessionToken();

  function getActiveSessionToken(): string | undefined {
    return memorySessionToken ?? readStoredSessionToken();
  }

  function setActiveSessionToken(token: string | null): void {
    memorySessionToken = token ?? undefined;
    writeStoredSessionToken(token);
  }

  async function requestJson<T>(
    path: string,
    init: RequestInit = {},
  ): Promise<T> {
    const headers = new Headers(init.headers);
    headers.set('Accept', 'application/json');
    if (options.apiKey) {
      headers.set('Authorization', `Bearer ${options.apiKey}`);
    }
    const activeSessionToken = getActiveSessionToken();
    if (activeSessionToken && !headers.has('X-Sonora-Session')) {
      headers.set('X-Sonora-Session', activeSessionToken);
    }
    if (init.body !== undefined && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }

    const response = await fetchFn(`${baseUrl}${path}`, {
      ...init,
      credentials: 'include',
      headers,
    });

    const returnedSessionHeader = response.headers?.get?.('x-sonora-session');
    if (returnedSessionHeader && returnedSessionHeader.trim().length > 0) {
      setActiveSessionToken(returnedSessionHeader.trim());
    }

    if (!response.ok) {
      let code = 'HTTP_ERROR';
      let message = `HTTP ${String(response.status)}`;
      try {
        const errBody = (await response.json()) as {
          error?: { code?: string; message?: string };
        };
        if (errBody.error?.code) code = errBody.error.code;
        if (errBody.error?.message) message = errBody.error.message;
      } catch {
        // Fallback to status code message
      }
      if (
        response.status === 401 &&
        !path.startsWith('/api/auth/login') &&
        !path.startsWith('/api/setup') &&
        !path.startsWith('/api/auth/invite')
      ) {
        setActiveSessionToken(null);
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('sonora:unauthorized'));
        }
      }
      throw new SonoraApiClientError(response.status, code, message);
    }

    const data = (await response.json()) as T;
    if (
      data &&
      typeof data === 'object' &&
      'sessionToken' in data &&
      typeof (data as { sessionToken?: unknown }).sessionToken === 'string'
    ) {
      setActiveSessionToken((data as { sessionToken: string }).sessionToken);
    }
    return data;
  }

  function buildQuery(
    params: Record<string, string | number | boolean | undefined>,
  ): string {
    const search = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '') {
        search.set(k, String(v));
      }
    }
    const qs = search.toString();
    return qs ? `?${qs}` : '';
  }

  return {
    // First-run setup & authentication
    getSetupStatus(): Promise<{
      setupRequired: boolean;
      setupTokenRequired: boolean;
    }> {
      return requestJson<{
        setupRequired: boolean;
        setupTokenRequired: boolean;
      }>('/api/setup/status');
    },

    completeSetup(body: {
      username: string;
      password: string;
      setupToken?: string | undefined;
    }): Promise<{ user: PublicUserDto }> {
      return requestJson<{ user: PublicUserDto }>('/api/setup', {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },

    login(body: {
      username: string;
      password: string;
    }): Promise<{ user: PublicUserDto }> {
      return requestJson<{ user: PublicUserDto }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },

    async logout(): Promise<{ status: string }> {
      try {
        return await requestJson<{ status: string }>('/api/auth/logout', {
          method: 'POST',
        });
      } finally {
        setActiveSessionToken(null);
      }
    },

    getMe(): Promise<{ user: PublicUserDto }> {
      return requestJson<{ user: PublicUserDto }>('/api/auth/me');
    },

    async getSessionBootstrap(): Promise<{
      authenticated: boolean;
      user: PublicUserDto | null;
      setupRequired: boolean;
      setupTokenRequired: boolean;
    }> {
      const result = await requestJson<{
        authenticated: boolean;
        user: PublicUserDto | null;
        setupRequired: boolean;
        setupTokenRequired: boolean;
      }>('/api/auth/session');
      if (!result.authenticated) {
        setActiveSessionToken(null);
      }
      return result;
    },

    redeemInvitation(body: {
      invitationToken: string;
      username: string;
      password: string;
    }): Promise<{ user: PublicUserDto }> {
      return requestJson<{ user: PublicUserDto }>('/api/auth/invite/redeem', {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },

    listApiKeys(): Promise<{ apiKeys: PublicApiKeyDto[] }> {
      return requestJson<{ apiKeys: PublicApiKeyDto[] }>('/api/auth/api-keys');
    },

    createApiKey(label: string): Promise<{
      apiKey: string;
      record: PublicApiKeyDto;
    }> {
      return requestJson<{ apiKey: string; record: PublicApiKeyDto }>(
        '/api/auth/api-keys',
        {
          method: 'POST',
          body: JSON.stringify({ label }),
        },
      );
    },

    revokeApiKey(id: string): Promise<{ status: string }> {
      return requestJson<{ status: string }>(
        `/api/auth/api-keys/${encodeURIComponent(id)}`,
        {
          method: 'DELETE',
        },
      );
    },

    getSubsonicAppPasswordStatus(): Promise<{
      configured: boolean;
      createdAt: string | null;
      lastUsedAt: string | null;
    }> {
      return requestJson<{
        configured: boolean;
        createdAt: string | null;
        lastUsedAt: string | null;
      }>('/api/auth/subsonic-app-password');
    },

    generateSubsonicAppPassword(): Promise<{
      appPassword: string;
      configured: boolean;
      createdAt: string;
      lastUsedAt: string | null;
    }> {
      return requestJson<{
        appPassword: string;
        configured: boolean;
        createdAt: string;
        lastUsedAt: string | null;
      }>('/api/auth/subsonic-app-password', {
        method: 'POST',
      });
    },

    revokeSubsonicAppPassword(): Promise<{
      status: string;
      configured: boolean;
    }> {
      return requestJson<{ status: string; configured: boolean }>(
        '/api/auth/subsonic-app-password',
        {
          method: 'DELETE',
        },
      );
    },

    // Catalog
    listLibraries(): Promise<{ libraries: LibraryPublicSummary[] }> {
      return requestJson<{ libraries: LibraryPublicSummary[] }>(
        '/api/v1/libraries',
      );
    },

    browseFolders(params?: {
      libraryId?: string | undefined;
      path?: string | undefined;
    }): Promise<FolderBrowseResponse> {
      const qs = buildQuery({
        libraryId: params?.libraryId,
        path: params?.path,
      });
      return requestJson<FolderBrowseResponse>(`/api/v1/folders${qs}`);
    },

    listArtists(params?: {
      cursor?: string | undefined;
      limit?: number | undefined;
      libraryId?: string | undefined;
      codec?: AudioCodec | undefined;
      quality?: AudioQualityFilter | undefined;
      q?: string | undefined;
      sortBy?: CatalogSortBy | undefined;
    }): Promise<PaginatedResponse<Artist>> {
      const qs = buildQuery({
        cursor: params?.cursor,
        limit: params?.limit,
        libraryId: params?.libraryId,
        codec: params?.codec,
        quality: params?.quality,
        q: params?.q,
        sortBy: params?.sortBy,
      });
      return requestJson<PaginatedResponse<Artist>>(`/api/v1/artists${qs}`);
    },

    getArtist(id: string): Promise<ArtistDetailResponse> {
      return requestJson<ArtistDetailResponse>(
        `/api/v1/artists/${encodeURIComponent(id)}`,
      );
    },

    listAlbums(params?: {
      cursor?: string | undefined;
      limit?: number | undefined;
      artistId?: string | undefined;
      genreId?: string | undefined;
      libraryId?: string | undefined;
      codec?: AudioCodec | undefined;
      quality?: AudioQualityFilter | undefined;
      q?: string | undefined;
      year?: number | undefined;
      releaseType?: AlbumReleaseType | undefined;
      isCompilation?: boolean | undefined;
      sortBy?: CatalogSortBy | undefined;
    }): Promise<PaginatedResponse<Album>> {
      const qs = buildQuery({
        cursor: params?.cursor,
        limit: params?.limit,
        artistId: params?.artistId,
        genreId: params?.genreId,
        libraryId: params?.libraryId,
        codec: params?.codec,
        quality: params?.quality,
        q: params?.q,
        year: params?.year,
        releaseType: params?.releaseType,
        isCompilation: params?.isCompilation,
        sortBy: params?.sortBy,
      });
      return requestJson<PaginatedResponse<Album>>(`/api/v1/albums${qs}`);
    },

    getAlbum(id: string): Promise<AlbumDetailResponse> {
      return requestJson<AlbumDetailResponse>(
        `/api/v1/albums/${encodeURIComponent(id)}`,
      );
    },

    listCodecs(libraryId?: string): Promise<CodecsListResponse> {
      const qs = buildQuery({ libraryId });
      return requestJson<CodecsListResponse>(`/api/v1/codecs${qs}`);
    },

    listTracks(params?: {
      cursor?: string | undefined;
      limit?: number | undefined;
      albumId?: string | undefined;
      artistId?: string | undefined;
      genreId?: string | undefined;
      libraryId?: string | undefined;
      codec?: AudioCodec | undefined;
      quality?: AudioQualityFilter | undefined;
      favoritesOnly?: boolean | undefined;
      q?: string | undefined;
      sortBy?: CatalogSortBy | undefined;
    }): Promise<PaginatedResponse<Track>> {
      const qs = buildQuery({
        cursor: params?.cursor,
        limit: params?.limit,
        albumId: params?.albumId,
        artistId: params?.artistId,
        genreId: params?.genreId,
        libraryId: params?.libraryId,
        codec: params?.codec,
        quality: params?.quality,
        favoritesOnly: params?.favoritesOnly ? 'true' : undefined,
        q: params?.q,
        sortBy: params?.sortBy,
      });
      return requestJson<PaginatedResponse<Track>>(`/api/v1/tracks${qs}`);
    },

    getTrack(id: string): Promise<TrackDetailResponse> {
      return requestJson<TrackDetailResponse>(
        `/api/v1/tracks/${encodeURIComponent(id)}`,
      );
    },

    getTrackFeatures(
      id: string,
    ): Promise<{ trackId: string; features: TrackAudioFeatures }> {
      return requestJson<{ trackId: string; features: TrackAudioFeatures }>(
        `/api/v1/tracks/${encodeURIComponent(id)}/features`,
      );
    },

    getTrackLyrics(
      id: string,
      refresh?: boolean,
    ): Promise<TrackLyricsResponse> {
      const qs = buildQuery({ refresh: refresh ? 'true' : undefined });
      return requestJson<TrackLyricsResponse>(
        `/api/v1/tracks/${encodeURIComponent(id)}/lyrics${qs}`,
      );
    },

    getSimilarTracks(id: string, limit = 10): Promise<SimilarTracksResponse> {
      const qs = buildQuery({ limit });
      return requestJson<SimilarTracksResponse>(
        `/api/v1/tracks/${encodeURIComponent(id)}/similar${qs}`,
      );
    },

    getTrackRadio(id: string, limit = 25): Promise<TrackRadioResponse> {
      const qs = buildQuery({ limit });
      return requestJson<TrackRadioResponse>(
        `/api/v1/tracks/${encodeURIComponent(id)}/radio${qs}`,
      );
    },

    getAlbumRadio(id: string, limit = 25): Promise<AlbumRadioResponse> {
      const qs = buildQuery({ limit });
      return requestJson<AlbumRadioResponse>(
        `/api/v1/albums/${encodeURIComponent(id)}/radio${qs}`,
      );
    },

    buildMix(body: BuildMixRequest): Promise<BuildMixResponse> {
      return requestJson<BuildMixResponse>('/api/v1/mix/build', {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },

    listUserRatings(): Promise<UserRatingsResponse> {
      return requestJson<UserRatingsResponse>('/api/v1/ratings');
    },

    setTrackRating(
      trackId: string,
      rating: number | null,
    ): Promise<{ rating: UserTrackRating | null }> {
      return requestJson<{ rating: UserTrackRating | null }>(
        `/api/v1/tracks/${encodeURIComponent(trackId)}/rating`,
        {
          method: 'PUT',
          body: JSON.stringify({ rating }),
        },
      );
    },

    listGenres(libraryId?: string): Promise<{ genres: GenreSummary[] }> {
      const qs = buildQuery({ libraryId });
      return requestJson<{ genres: GenreSummary[] }>(`/api/v1/genres${qs}`);
    },

    search(
      q: string,
      limit?: number,
      libraryId?: string,
    ): Promise<SearchResponse> {
      const qs = buildQuery({ q, limit, libraryId });
      return requestJson<SearchResponse>(`/api/v1/search${qs}`);
    },

    listSmartPlaylists(): Promise<{ smartPlaylists: SmartPlaylist[] }> {
      return requestJson<{ smartPlaylists: SmartPlaylist[] }>(
        '/api/v1/smart-playlists',
      );
    },

    createSmartPlaylist(
      body: CreateSmartPlaylistRequest,
    ): Promise<SmartPlaylistDetailResponse> {
      return requestJson<SmartPlaylistDetailResponse>(
        '/api/v1/smart-playlists',
        {
          method: 'POST',
          body: JSON.stringify(body),
        },
      );
    },

    previewSmartPlaylist(
      rules: SmartPlaylistRules,
    ): Promise<PreviewSmartPlaylistResponse> {
      return requestJson<PreviewSmartPlaylistResponse>(
        '/api/v1/smart-playlists/preview',
        {
          method: 'POST',
          body: JSON.stringify({ rules }),
        },
      );
    },

    getSmartPlaylist(id: string): Promise<SmartPlaylistDetailResponse> {
      return requestJson<SmartPlaylistDetailResponse>(
        `/api/v1/smart-playlists/${encodeURIComponent(id)}`,
      );
    },

    updateSmartPlaylist(
      id: string,
      body: UpdateSmartPlaylistRequest,
    ): Promise<SmartPlaylistDetailResponse> {
      return requestJson<SmartPlaylistDetailResponse>(
        `/api/v1/smart-playlists/${encodeURIComponent(id)}`,
        {
          method: 'PATCH',
          body: JSON.stringify(body),
        },
      );
    },

    deleteSmartPlaylist(id: string): Promise<{ status: string }> {
      return requestJson<{ status: string }>(
        `/api/v1/smart-playlists/${encodeURIComponent(id)}`,
        {
          method: 'DELETE',
        },
      );
    },

    getAiPlaylistsStatus(): Promise<AiPlaylistsStatusResponse> {
      return requestJson<AiPlaylistsStatusResponse>(
        '/api/v1/ai-playlists/status',
      );
    },

    /** Lädt das Modell schon beim Öffnen von „Beschreiben“. */
    wakeAi(): Promise<unknown> {
      return requestJson('/api/v1/ai-playlists/wake', { method: 'POST' });
    },

    generateAiPlaylist(
      body: GenerateAiPlaylistRequest,
    ): Promise<GenerateAiPlaylistResponse> {
      return requestJson<GenerateAiPlaylistResponse>(
        '/api/v1/ai-playlists/generate',
        {
          method: 'POST',
          body: JSON.stringify(body),
        },
      );
    },

    listPlaylists(): Promise<{ playlists: Playlist[] }> {
      return requestJson<{ playlists: Playlist[] }>('/api/v1/playlists');
    },

    createPlaylist(
      body: CreatePlaylistRequest,
    ): Promise<{ playlist: Playlist }> {
      return requestJson<{ playlist: Playlist }>('/api/v1/playlists', {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },

    getPlaylist(id: string): Promise<PlaylistDetailResponse> {
      return requestJson<PlaylistDetailResponse>(
        `/api/v1/playlists/${encodeURIComponent(id)}`,
      );
    },

    updatePlaylist(
      id: string,
      body: UpdatePlaylistRequest,
    ): Promise<{ playlist: Playlist }> {
      return requestJson<{ playlist: Playlist }>(
        `/api/v1/playlists/${encodeURIComponent(id)}`,
        {
          method: 'PATCH',
          body: JSON.stringify(body),
        },
      );
    },

    deletePlaylist(id: string): Promise<{ status: string }> {
      return requestJson<{ status: string }>(
        `/api/v1/playlists/${encodeURIComponent(id)}`,
        {
          method: 'DELETE',
        },
      );
    },

    addPlaylistTrack(
      playlistId: string,
      trackId: string,
    ): Promise<PlaylistDetailEntry> {
      return requestJson<PlaylistDetailEntry>(
        `/api/v1/playlists/${encodeURIComponent(playlistId)}/tracks`,
        {
          method: 'POST',
          body: JSON.stringify({ trackId }),
        },
      );
    },

    reorderPlaylistTracks(
      playlistId: string,
      entryIds: string[],
    ): Promise<PlaylistDetailResponse> {
      return requestJson<PlaylistDetailResponse>(
        `/api/v1/playlists/${encodeURIComponent(playlistId)}/tracks/order`,
        {
          method: 'PUT',
          body: JSON.stringify({ entryIds }),
        },
      );
    },

    removePlaylistTrack(
      playlistId: string,
      entryId: string,
    ): Promise<{ status: string }> {
      return requestJson<{ status: string }>(
        `/api/v1/playlists/${encodeURIComponent(playlistId)}/tracks/${encodeURIComponent(entryId)}`,
        {
          method: 'DELETE',
        },
      );
    },

    listFavorites(): Promise<FavoritesResponse> {
      return requestJson<FavoritesResponse>('/api/v1/favorites');
    },

    starEntity(
      entityType: FavoriteEntityType,
      entityId: string,
    ): Promise<{ favorite: Favorite }> {
      return requestJson<{ favorite: Favorite }>('/api/v1/favorites', {
        method: 'POST',
        body: JSON.stringify({ entityType, entityId }),
      });
    },

    unstarEntity(
      entityType: FavoriteEntityType,
      entityId: string,
    ): Promise<{ status: string }> {
      return requestJson<{ status: string }>(
        `/api/v1/favorites/${encodeURIComponent(entityType)}/${encodeURIComponent(entityId)}`,
        {
          method: 'DELETE',
        },
      );
    },

    listHistory(limit?: number): Promise<PlayHistoryResponse> {
      const qs = buildQuery({ limit });
      return requestJson<PlayHistoryResponse>(`/api/v1/history${qs}`);
    },

    listContinueListening(
      limit?: number,
    ): Promise<{ items: ContinueListeningItem[] }> {
      const qs = buildQuery({ limit });
      return requestJson<{ items: ContinueListeningItem[] }>(
        `/api/v1/history/continue${qs}`,
      );
    },

    savePlaybackProgress(
      body: SavePlaybackProgressRequest,
    ): Promise<{ progress: TrackPlaybackProgress }> {
      return requestJson<{ progress: TrackPlaybackProgress }>(
        '/api/v1/history/progress',
        {
          method: 'POST',
          body: JSON.stringify(body),
        },
      );
    },

    recordPlay(body: RecordPlayRequest): Promise<{ entry: PlayHistoryEntry }> {
      return requestJson<{ entry: PlayHistoryEntry }>('/api/v1/history', {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },

    getPlayerState(): Promise<UserPlayQueueState> {
      return requestJson<UserPlayQueueState>('/api/v1/player/state');
    },

    savePlayerState(
      body: SaveUserPlayQueueRequest,
    ): Promise<UserPlayQueueState> {
      return requestJson<UserPlayQueueState>('/api/v1/player/state', {
        method: 'PUT',
        body: JSON.stringify(body),
      });
    },

    getListeningStats(params?: {
      range?: StatsRange;
      year?: number;
    }): Promise<ListeningStatsResponse> {
      const qs = buildQuery({
        range: params?.range,
        year: params?.year,
      });
      return requestJson<ListeningStatsResponse>(`/api/v1/stats${qs}`);
    },

    getScrobbleStatus(): Promise<ScrobbleStatusResponse> {
      return requestJson<ScrobbleStatusResponse>('/api/v1/scrobbling/status');
    },

    updateScrobbleSettings(
      body: UpdateUserScrobbleSettingsRequest,
    ): Promise<ScrobbleStatusResponse> {
      return requestJson<ScrobbleStatusResponse>(
        '/api/v1/scrobbling/settings',
        {
          method: 'PUT',
          body: JSON.stringify(body),
        },
      );
    },

    submitScrobblePlayingNow(
      trackId: string,
    ): Promise<{ sent: boolean; error?: string }> {
      return requestJson<{ sent: boolean; error?: string }>(
        '/api/v1/scrobbling/playing-now',
        {
          method: 'POST',
          body: JSON.stringify({ trackId }),
        },
      );
    },

    flushScrobbleQueue(): Promise<ScrobbleFlushResponse> {
      return requestJson<ScrobbleFlushResponse>('/api/v1/scrobbling/flush', {
        method: 'POST',
        body: JSON.stringify({}),
      });
    },

    listJamSessions(): Promise<JamSessionsListResponse> {
      return requestJson<JamSessionsListResponse>('/api/v1/jams');
    },

    createJamSession(
      body: CreateJamSessionRequest,
    ): Promise<JamSessionDetailResponse> {
      return requestJson<JamSessionDetailResponse>('/api/v1/jams', {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },

    joinJamByCode(inviteCode: string): Promise<JamSessionDetailResponse> {
      return requestJson<JamSessionDetailResponse>('/api/v1/jams/join', {
        method: 'POST',
        body: JSON.stringify({ inviteCode }),
      });
    },

    getJamSession(sessionId: string): Promise<JamSessionDetailResponse> {
      return requestJson<JamSessionDetailResponse>(
        `/api/v1/jams/${encodeURIComponent(sessionId)}`,
      );
    },

    closeJamSession(sessionId: string): Promise<{ closed: boolean }> {
      return requestJson<{ closed: boolean }>(
        `/api/v1/jams/${encodeURIComponent(sessionId)}`,
        {
          method: 'DELETE',
        },
      );
    },

    inviteJamUser(
      sessionId: string,
      body: InviteJamUserRequest,
    ): Promise<{ session: JamSession }> {
      return requestJson<{ session: JamSession }>(
        `/api/v1/jams/${encodeURIComponent(sessionId)}/invite`,
        {
          method: 'POST',
          body: JSON.stringify(body),
        },
      );
    },

    joinJamSession(
      sessionId: string,
      inviteCode?: string,
    ): Promise<{ session: JamSession }> {
      return requestJson<{ session: JamSession }>(
        `/api/v1/jams/${encodeURIComponent(sessionId)}/join`,
        {
          method: 'POST',
          body: JSON.stringify(inviteCode ? { inviteCode } : {}),
        },
      );
    },

    leaveJamSession(sessionId: string): Promise<{
      status: 'active' | 'closed';
      previousHostUserId: string;
      newHostUserId: string | null;
      session: JamSession | null;
    }> {
      return requestJson(
        `/api/v1/jams/${encodeURIComponent(sessionId)}/leave`,
        {
          method: 'POST',
          body: JSON.stringify({}),
        },
      );
    },

    transferJamHost(
      sessionId: string,
      newHostUserId: string,
    ): Promise<{ session: JamSession }> {
      return requestJson<{ session: JamSession }>(
        `/api/v1/jams/${encodeURIComponent(sessionId)}/host`,
        {
          method: 'POST',
          body: JSON.stringify({ newHostUserId }),
        },
      );
    },

    controlJamPlayback(
      sessionId: string,
      control: JamControlAction,
    ): Promise<{ session: JamSession }> {
      return requestJson<{ session: JamSession }>(
        `/api/v1/jams/${encodeURIComponent(sessionId)}/control`,
        {
          method: 'POST',
          body: JSON.stringify(control),
        },
      );
    },

    suggestJamTrack(
      sessionId: string,
      body: SuggestJamTrackRequest,
    ): Promise<{ suggestion: JamSuggestion }> {
      return requestJson<{ suggestion: JamSuggestion }>(
        `/api/v1/jams/${encodeURIComponent(sessionId)}/suggestions`,
        {
          method: 'POST',
          body: JSON.stringify(body),
        },
      );
    },

    resolveJamSuggestion(
      sessionId: string,
      suggestionId: string,
      body: ResolveJamSuggestionRequest,
    ): Promise<{ session: JamSession }> {
      return requestJson<{ session: JamSession }>(
        `/api/v1/jams/${encodeURIComponent(sessionId)}/suggestions/${encodeURIComponent(suggestionId)}/resolve`,
        {
          method: 'POST',
          body: JSON.stringify(body),
        },
      );
    },

    getJamEventsUrl(sessionId: string): string {
      const qs = buildQuery({
        apiKey: options.apiKey,
        sessionToken: getActiveSessionToken(),
      });
      return `${baseUrl}/api/v1/jams/${encodeURIComponent(sessionId)}/events${qs}`;
    },

    updatePartyPermissions(
      sessionId: string,
      body: UpdatePartyPermissionsRequest,
    ): Promise<{ session: JamSession }> {
      return requestJson<{ session: JamSession }>(
        `/api/v1/jams/${encodeURIComponent(sessionId)}/party-permissions`,
        {
          method: 'PUT',
          body: JSON.stringify(body),
        },
      );
    },

    managePartyGuest(
      sessionId: string,
      guestId: string,
      body: ManagePartyGuestRequest,
    ): Promise<{ session: JamSession }> {
      return requestJson<{ session: JamSession }>(
        `/api/v1/jams/${encodeURIComponent(sessionId)}/party-guests/${encodeURIComponent(guestId)}/manage`,
        {
          method: 'POST',
          body: JSON.stringify(body),
        },
      );
    },

    voteForJamTrack(
      sessionId: string,
      body: VoteJamTrackRequest,
    ): Promise<{ session: JamSession }> {
      return requestJson<{ session: JamSession }>(
        `/api/v1/jams/${encodeURIComponent(sessionId)}/votes`,
        { method: 'POST', body: JSON.stringify(body) },
      );
    },

    sendJamReaction(
      sessionId: string,
      reaction: PartyReaction,
    ): Promise<{ sent: boolean }> {
      return requestJson<{ sent: boolean }>(
        `/api/v1/jams/${encodeURIComponent(sessionId)}/reactions`,
        { method: 'POST', body: JSON.stringify({ reaction }) },
      );
    },

    sendPartyGuestReaction(
      inviteCode: string,
      body: PartyGuestReactionRequest,
    ): Promise<{ sent: boolean }> {
      return requestJson<{ sent: boolean }>(
        `/api/v1/party/${encodeURIComponent(inviteCode)}/reactions`,
        { method: 'POST', body: JSON.stringify(body) },
      );
    },

    joinPartyGuest(
      inviteCode: string,
      body: JoinPartyGuestRequest,
    ): Promise<{ session: PartyGuestSession; guest: PartyGuestEntry }> {
      return requestJson<{
        session: PartyGuestSession;
        guest: PartyGuestEntry;
      }>(`/api/v1/party/${encodeURIComponent(inviteCode)}/join`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },

    getPartyGuestState(
      inviteCode: string,
      params?: { guestId?: string; q?: string },
    ): Promise<PartyGuestStateResponse> {
      const qs = buildQuery({
        guestId: params?.guestId,
        q: params?.q,
      });
      return requestJson<PartyGuestStateResponse>(
        `/api/v1/party/${encodeURIComponent(inviteCode)}/state${qs}`,
      );
    },

    applyPartyGuestAction(
      inviteCode: string,
      body: PartyGuestActionRequest,
    ): Promise<{
      session: PartyGuestSession;
      guest: PartyGuestEntry;
      remainingQuota: number;
      cooldownRemainingSec: number;
    }> {
      return requestJson(
        `/api/v1/party/${encodeURIComponent(inviteCode)}/action`,
        {
          method: 'POST',
          body: JSON.stringify(body),
        },
      );
    },

    listAudioPresets(): Promise<AudioPresetsListResponse> {
      return requestJson<AudioPresetsListResponse>('/api/v1/audio-presets');
    },

    createCustomAudioPreset(
      body: CreateCustomAudioPresetRequest,
    ): Promise<{ preset: CustomAudioPreset }> {
      return requestJson<{ preset: CustomAudioPreset }>(
        '/api/v1/audio-presets',
        {
          method: 'POST',
          body: JSON.stringify(body),
        },
      );
    },

    updateCustomAudioPreset(
      id: string,
      body: UpdateCustomAudioPresetRequest,
    ): Promise<{ preset: CustomAudioPreset }> {
      return requestJson<{ preset: CustomAudioPreset }>(
        `/api/v1/audio-presets/${encodeURIComponent(id)}`,
        {
          method: 'PATCH',
          body: JSON.stringify(body),
        },
      );
    },

    deleteCustomAudioPreset(id: string): Promise<{ deleted: boolean }> {
      return requestJson<{ deleted: boolean }>(
        `/api/v1/audio-presets/${encodeURIComponent(id)}`,
        {
          method: 'DELETE',
        },
      );
    },

    getCoverUrl(
      id: string,
      size: '128' | '256' | '512' | 'original' = '512',
      version?: number | string,
    ): string {
      const qs = buildQuery({
        size,
        v: version ?? getCoverCacheVersion(id),
        apiKey: options.apiKey,
        sessionToken: getActiveSessionToken(),
      });
      return `${baseUrl}/api/v1/cover/${encodeURIComponent(id)}${qs}`;
    },

    getPartyCoverUrl(
      inviteCode: string,
      id: string,
      size: '128' | '256' | '512' | 'original' = '512',
    ): string {
      const qs = buildQuery({ size });
      return `${baseUrl}/api/v1/party/${encodeURIComponent(inviteCode)}/cover/${encodeURIComponent(id)}${qs}`;
    },

    getStreamUrl(
      trackId: string,
      params?: { format?: 'raw' | 'opus' | 'mp3' | 'aac'; maxBitrate?: number },
    ): string {
      const qs = buildQuery({
        format: params?.format,
        maxBitrate: params?.maxBitrate,
        apiKey: options.apiKey,
        sessionToken: getActiveSessionToken(),
      });
      return `${baseUrl}/api/stream/${encodeURIComponent(trackId)}${qs}`;
    },

    getDownloadUrl(trackId: string): string {
      const qs = buildQuery({
        apiKey: options.apiKey,
        sessionToken: getActiveSessionToken(),
      });
      return `${baseUrl}/api/v1/tracks/${encodeURIComponent(trackId)}/download${qs}`;
    },

    getAlbumDownloadUrl(albumId: string): string {
      const qs = buildQuery({
        apiKey: options.apiKey,
        sessionToken: getActiveSessionToken(),
      });
      return `${baseUrl}/api/v1/albums/${encodeURIComponent(albumId)}/download${qs}`;
    },

    getPlaylistDownloadUrl(playlistId: string): string {
      const qs = buildQuery({
        apiKey: options.apiKey,
        sessionToken: getActiveSessionToken(),
      });
      return `${baseUrl}/api/v1/playlists/${encodeURIComponent(playlistId)}/download${qs}`;
    },

    async getIngestStatus(): Promise<
      EnrichmentStatusResponse & { scanRunning: boolean }
    > {
      const res = await requestJson<
        EnrichmentStatusResponse & { scanRunning?: boolean }
      >('/api/v1/library/ingest-status');
      return {
        ...res,
        scanRunning: Boolean(res.scanRunning),
      };
    },

    getEnrichmentStatus(): Promise<EnrichmentStatusResponse> {
      return requestJson<EnrichmentStatusResponse>(
        '/api/v1/admin/enrichment/status',
      );
    },

    adminGetAi(): Promise<AdminAiResponse> {
      return requestJson<AdminAiResponse>('/api/v1/admin/ai');
    },

    adminUpdateAi(changes: UpdateAdminAiRequest): Promise<AdminAiResponse> {
      return requestJson<AdminAiResponse>('/api/v1/admin/ai', {
        method: 'PATCH',
        body: JSON.stringify(changes),
      });
    },

    adminRemoveAiModel(model: string): Promise<AdminAiResponse> {
      return requestJson<AdminAiResponse>('/api/v1/admin/ai/models/remove', {
        method: 'POST',
        body: JSON.stringify({ model }),
      });
    },

    adminRunEnrichment(options?: {
      libraryId?: string | undefined;
      missingCoversOnly?: boolean | undefined;
      localOnly?: boolean | undefined;
      retag?: boolean | undefined;
      waitForCompletion?: boolean | undefined;
    }): Promise<{
      requeuedCount: number;
      requeuedArtistCount?: number | undefined;
      localOnly?: boolean | undefined;
      status: EnrichmentStatusResponse;
    }> {
      return requestJson<{
        requeuedCount: number;
        requeuedArtistCount?: number | undefined;
        localOnly?: boolean | undefined;
        status: EnrichmentStatusResponse;
      }>('/api/v1/admin/enrichment/run', {
        method: 'POST',
        body: JSON.stringify(options ?? { missingCoversOnly: true }),
      });
    },

    listAlarms(): Promise<AlarmsResponse> {
      return requestJson<AlarmsResponse>('/api/v1/alarms');
    },

    /** Ohne `id` entsteht ein neuer Wecker. Antwort ist immer die ganze Liste. */
    saveAlarm(
      id: string | null,
      alarm: SaveAlarmRequest,
    ): Promise<AlarmsResponse> {
      return requestJson<AlarmsResponse>(
        id ? `/api/v1/alarms/${encodeURIComponent(id)}` : '/api/v1/alarms',
        { method: id ? 'PUT' : 'POST', body: JSON.stringify(alarm) },
      );
    },

    toggleAlarm(id: string, isEnabled: boolean): Promise<AlarmsResponse> {
      return requestJson<AlarmsResponse>(
        `/api/v1/alarms/${encodeURIComponent(id)}`,
        { method: 'PATCH', body: JSON.stringify({ isEnabled }) },
      );
    },

    deleteAlarm(id: string): Promise<AlarmsResponse> {
      return requestJson<AlarmsResponse>(
        `/api/v1/alarms/${encodeURIComponent(id)}`,
        { method: 'DELETE' },
      );
    },

    controlAlarm(
      id: string,
      action: 'test' | 'snooze' | 'stop',
    ): Promise<AlarmsResponse> {
      return requestJson<AlarmsResponse>(
        `/api/v1/alarms/${encodeURIComponent(id)}/${action}`,
        { method: 'POST' },
      );
    },

    getGalaxy(libraryId?: string): Promise<GalaxyResponse> {
      const qs = buildQuery({ libraryId });
      return requestJson<GalaxyResponse>(`/api/v1/galaxy${qs}`);
    },

    getDiscoveryHubs(libraryId?: string): Promise<DiscoveryHubsResponse> {
      const qs = buildQuery({ libraryId });
      return requestJson<DiscoveryHubsResponse>(`/api/v1/discover/hubs${qs}`);
    },

    listOccasions(libraryId?: string): Promise<OccasionsResponse> {
      return requestJson<OccasionsResponse>(
        `/api/v1/occasions${buildQuery({ libraryId })}`,
      );
    },

    getOccasion(
      id: OccasionId,
      libraryId?: string,
    ): Promise<OccasionDetailResponse> {
      return requestJson<OccasionDetailResponse>(
        `/api/v1/occasions/${id}${buildQuery({ libraryId })}`,
      );
    },

    getSimilarArtists(
      artistId: string,
      limit = 10,
    ): Promise<SimilarArtistsResponse> {
      const qs = buildQuery({ limit });
      return requestJson<SimilarArtistsResponse>(
        `/api/v1/artists/${encodeURIComponent(artistId)}/similar${qs}`,
      );
    },

    getArtistRadio(artistId: string, limit = 25): Promise<ArtistRadioResponse> {
      const qs = buildQuery({ limit });
      return requestJson<ArtistRadioResponse>(
        `/api/v1/artists/${encodeURIComponent(artistId)}/radio${qs}`,
      );
    },

    getGenreRadio(genreId: string, limit = 25): Promise<GenreRadioResponse> {
      const qs = buildQuery({ limit });
      return requestJson<GenreRadioResponse>(
        `/api/v1/genres/${encodeURIComponent(genreId)}/radio${qs}`,
      );
    },

    getDecadeRadio(decade: number, limit = 25): Promise<DecadeRadioResponse> {
      const qs = buildQuery({ limit });
      return requestJson<DecadeRadioResponse>(
        `/api/v1/radio/decade/${encodeURIComponent(String(decade))}${qs}`,
      );
    },

    buildSonicJourney(
      body: SonicJourneyRequest,
    ): Promise<SonicJourneyResponse> {
      return requestJson<SonicJourneyResponse>('/api/v1/mix/journey', {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },

    batchGetTrackFeatures(
      trackIds: string[],
    ): Promise<BatchTrackFeaturesResponse> {
      return requestJson<BatchTrackFeaturesResponse>(
        '/api/v1/tracks/features/batch',
        {
          method: 'POST',
          body: JSON.stringify({ trackIds }),
        },
      );
    },

    updateTrackMetadata(
      trackId: string,
      body: UpdateTrackMetadataRequest,
    ): Promise<TrackDetailResponse> {
      return requestJson<TrackDetailResponse>(
        `/api/v1/tracks/${encodeURIComponent(trackId)}/metadata`,
        {
          method: 'PATCH',
          body: JSON.stringify(body),
        },
      );
    },

    updateAlbumMetadata(
      albumId: string,
      body: UpdateAlbumMetadataRequest,
    ): Promise<AlbumDetailResponse> {
      return requestJson<AlbumDetailResponse>(
        `/api/v1/albums/${encodeURIComponent(albumId)}/metadata`,
        {
          method: 'PATCH',
          body: JSON.stringify(body),
        },
      );
    },

    updateArtistMetadata(
      artistId: string,
      body: UpdateArtistMetadataRequest,
    ): Promise<{ artist: Artist }> {
      return requestJson<{ artist: Artist }>(
        `/api/v1/artists/${encodeURIComponent(artistId)}/metadata`,
        {
          method: 'PATCH',
          body: JSON.stringify(body),
        },
      );
    },

    getPlaylistExportM3u8Url(playlistId: string): string {
      const qs = buildQuery({
        apiKey: options.apiKey,
        sessionToken: getActiveSessionToken(),
      });
      return `${baseUrl}/api/v1/playlists/${encodeURIComponent(playlistId)}/export.m3u8${qs}`;
    },

    importM3uPlaylist(
      body: ImportM3uPlaylistRequest,
    ): Promise<ImportM3uPlaylistResponse> {
      return requestJson<ImportM3uPlaylistResponse>(
        '/api/v1/playlists/import-m3u',
        {
          method: 'POST',
          body: JSON.stringify(body),
        },
      );
    },

    listCollections(): Promise<{ collections: Collection[] }> {
      return requestJson<{ collections: Collection[] }>('/api/v1/collections');
    },

    getCollection(id: string): Promise<CollectionDetailResponse> {
      return requestJson<CollectionDetailResponse>(
        `/api/v1/collections/${encodeURIComponent(id)}`,
      );
    },

    createCollection(
      body: CreateCollectionRequest,
    ): Promise<{ collection: Collection }> {
      return requestJson<{ collection: Collection }>('/api/v1/collections', {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },

    updateCollection(
      id: string,
      body: UpdateCollectionRequest,
    ): Promise<{ collection: Collection }> {
      return requestJson<{ collection: Collection }>(
        `/api/v1/collections/${encodeURIComponent(id)}`,
        {
          method: 'PATCH',
          body: JSON.stringify(body),
        },
      );
    },

    deleteCollection(id: string): Promise<{ deleted: boolean }> {
      return requestJson<{ deleted: boolean }>(
        `/api/v1/collections/${encodeURIComponent(id)}`,
        {
          method: 'DELETE',
        },
      );
    },

    addCollectionItem(
      id: string,
      body: AddCollectionItemRequest,
    ): Promise<{ item: CollectionItem }> {
      return requestJson<{ item: CollectionItem }>(
        `/api/v1/collections/${encodeURIComponent(id)}/items`,
        {
          method: 'POST',
          body: JSON.stringify(body),
        },
      );
    },

    reorderCollectionItems(
      id: string,
      body: ReorderCollectionItemsRequest,
    ): Promise<CollectionDetailResponse> {
      return requestJson<CollectionDetailResponse>(
        `/api/v1/collections/${encodeURIComponent(id)}/items/order`,
        {
          method: 'PUT',
          body: JSON.stringify(body),
        },
      );
    },

    removeCollectionItem(
      id: string,
      itemId: string,
    ): Promise<{ status: 'removed' }> {
      return requestJson<{ status: 'removed' }>(
        `/api/v1/collections/${encodeURIComponent(id)}/items/${encodeURIComponent(itemId)}`,
        {
          method: 'DELETE',
        },
      );
    },

    listWebhooks(): Promise<{ webhooks: WebhookPublic[] }> {
      return requestJson<{ webhooks: WebhookPublic[] }>(
        '/api/v1/admin/webhooks',
      );
    },

    createWebhook(
      body: CreateWebhookRequest,
    ): Promise<{ webhook: WebhookPublic }> {
      return requestJson<{ webhook: WebhookPublic }>('/api/v1/admin/webhooks', {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },

    updateWebhook(
      id: string,
      body: UpdateWebhookRequest,
    ): Promise<{ webhook: WebhookPublic }> {
      return requestJson<{ webhook: WebhookPublic }>(
        `/api/v1/admin/webhooks/${encodeURIComponent(id)}`,
        {
          method: 'PATCH',
          body: JSON.stringify(body),
        },
      );
    },

    deleteWebhook(id: string): Promise<{ deleted: boolean }> {
      return requestJson<{ deleted: boolean }>(
        `/api/v1/admin/webhooks/${encodeURIComponent(id)}`,
        {
          method: 'DELETE',
        },
      );
    },

    getTrackRenderUrl(
      trackId: string,
      params: {
        preset: string;
        format?: 'mp3' | 'opus' | 'aac' | 'flac' | 'wav';
        bitrate?: number;
        intensity?: number;
        download?: boolean;
      },
    ): string {
      const qs = buildQuery({
        preset: params.preset,
        format: params.format ?? 'mp3',
        bitrate: params.bitrate,
        intensity:
          params.intensity !== undefined
            ? Number(params.intensity.toFixed(2))
            : undefined,
        download: params.download ? '1' : undefined,
        apiKey: options.apiKey,
        sessionToken: getActiveSessionToken(),
      });
      return `${baseUrl}/api/v1/tracks/${encodeURIComponent(trackId)}/render${qs}`;
    },

    // Admin
    adminDiscoverFsRoots(): Promise<AdminFsRootsResponse> {
      return requestJson<AdminFsRootsResponse>('/api/v1/admin/fs/roots');
    },

    adminBrowseFs(
      subpath?: string,
      root?: string,
    ): Promise<AdminBrowseFsResponseDto> {
      const qs = buildQuery({ path: subpath, root });
      return requestJson<AdminBrowseFsResponseDto>(
        `/api/v1/admin/fs/browse${qs}`,
      );
    },

    adminListLibraries(): Promise<{ libraries: Library[] }> {
      return requestJson<{ libraries: Library[] }>('/api/v1/admin/libraries');
    },

    adminCreateLibrary(
      body: CreateLibraryRequest,
    ): Promise<{ library: Library }> {
      return requestJson<{ library: Library }>('/api/v1/admin/libraries', {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },

    adminUpdateLibrary(
      libraryId: string,
      update: UpdateLibraryRequest | boolean,
    ): Promise<{ library: Library }> {
      const body: UpdateLibraryRequest =
        typeof update === 'boolean' ? { isEnabled: update } : update;
      return requestJson<{ library: Library }>(
        `/api/v1/admin/libraries/${encodeURIComponent(libraryId)}`,
        {
          method: 'PATCH',
          body: JSON.stringify(body),
        },
      );
    },

    adminDeleteLibrary(
      libraryId: string,
    ): Promise<{ deleted: boolean; library: Library }> {
      return requestJson<{ deleted: boolean; library: Library }>(
        `/api/v1/admin/libraries/${encodeURIComponent(libraryId)}`,
        {
          method: 'DELETE',
        },
      );
    },

    adminTriggerScan(
      libraryId: string,
      waitForCompletion = false,
      forceRescan = false,
    ): Promise<{ scanRun?: ScanRun; status?: string }> {
      return requestJson<{ scanRun?: ScanRun; status?: string }>(
        `/api/v1/admin/libraries/${encodeURIComponent(libraryId)}/scan`,
        {
          method: 'POST',
          body: JSON.stringify({ waitForCompletion, forceRescan }),
        },
      );
    },

    adminListScans(): Promise<{
      scanRuns: ScanRun[];
      activeProgress: Record<string, ScanProgressDto>;
      syncStatus?: AdminSyncStatusDto | null;
    }> {
      return requestJson<{
        scanRuns: ScanRun[];
        activeProgress: Record<string, ScanProgressDto>;
        syncStatus?: AdminSyncStatusDto | null;
      }>('/api/v1/admin/scans');
    },

    adminListSettings(): Promise<{ settings: Setting[] }> {
      return requestJson<{ settings: Setting[] }>('/api/v1/admin/settings');
    },

    getLanHttps(): Promise<{ port: number | null }> {
      return requestJson<{ port: number | null }>('/api/v1/lan-https');
    },

    adminGetLanHttps(): Promise<LanHttpsStatusDto> {
      return requestJson<LanHttpsStatusDto>('/api/v1/admin/lan-https');
    },

    adminSetLanHttps(enabled: boolean): Promise<LanHttpsStatusDto> {
      return requestJson<LanHttpsStatusDto>('/api/v1/admin/lan-https', {
        method: 'PUT',
        body: JSON.stringify({ enabled }),
      });
    },

    adminSetSetting(
      key: string,
      value: unknown,
    ): Promise<{ setting: Setting }> {
      return requestJson<{ setting: Setting }>(
        `/api/v1/admin/settings/${encodeURIComponent(key)}`,
        {
          method: 'PUT',
          body: JSON.stringify({ value }),
        },
      );
    },

    adminListUsers(): Promise<{ users: PublicUserDto[] }> {
      return requestJson<{ users: PublicUserDto[] }>('/api/admin/users');
    },

    adminCreateUser(body: {
      username: string;
      password: string;
      roleName: RoleName;
    }): Promise<{ user: PublicUserDto }> {
      return requestJson<{ user: PublicUserDto }>('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },

    adminUpdateUser(
      userId: string,
      body: { isActive?: boolean; roleName?: RoleName },
    ): Promise<{ user: PublicUserDto }> {
      return requestJson<{ user: PublicUserDto }>(
        `/api/admin/users/${encodeURIComponent(userId)}`,
        {
          method: 'PATCH',
          body: JSON.stringify(body),
        },
      );
    },

    adminGetUserLibraries(userId: string): Promise<UserLibraryAccessResponse> {
      return requestJson<UserLibraryAccessResponse>(
        `/api/admin/users/${encodeURIComponent(userId)}/libraries`,
      );
    },

    adminUpdateUserLibraries(
      userId: string,
      body: UpdateUserLibraryAccessRequest,
    ): Promise<UserLibraryAccessResponse> {
      return requestJson<UserLibraryAccessResponse>(
        `/api/admin/users/${encodeURIComponent(userId)}/libraries`,
        {
          method: 'PUT',
          body: JSON.stringify(body),
        },
      );
    },

    adminListInvitations(): Promise<{ invitations: AdminInvitationDto[] }> {
      return requestJson<{ invitations: AdminInvitationDto[] }>(
        '/api/admin/invitations',
      );
    },

    adminCreateInvitation(body: {
      roleName: RoleName;
      expiresInHours: number;
    }): Promise<{
      invitationToken: string;
      invitePath: string;
      invitation: {
        id: string;
        roleName: RoleName;
        expiresAt: string;
        createdAt: string;
      };
    }> {
      return requestJson('/api/admin/invitations', {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },

    adminListAllApiKeys(): Promise<{ apiKeys: AdminApiKeyDto[] }> {
      return requestJson<{ apiKeys: AdminApiKeyDto[] }>('/api/admin/api-keys');
    },

    adminRevokeApiKey(id: string): Promise<{ status: string }> {
      return requestJson<{ status: string }>(
        `/api/admin/api-keys/${encodeURIComponent(id)}`,
        {
          method: 'DELETE',
        },
      );
    },

    adminListAuditLog(): Promise<{ auditLog: AuditLogEntry[] }> {
      return requestJson<{ auditLog: AuditLogEntry[] }>('/api/admin/audit-log');
    },

    adminGetAnalysisStatus(): Promise<{ status: AdminAnalysisStatus }> {
      return requestJson<{ status: AdminAnalysisStatus }>(
        '/api/v1/admin/analysis/status',
      );
    },

    adminStartAnalysis(options?: {
      waitForCompletion?: boolean;
      throttleMs?: number;
    }): Promise<{ processedCount?: number; status: AdminAnalysisStatus }> {
      return requestJson<{
        processedCount?: number;
        status: AdminAnalysisStatus;
      }>('/api/v1/admin/analysis/start', {
        method: 'POST',
        body: JSON.stringify(options ?? {}),
      });
    },

    adminPauseAnalysis(): Promise<{ status: AdminAnalysisStatus }> {
      return requestJson<{ status: AdminAnalysisStatus }>(
        '/api/v1/admin/analysis/pause',
        {
          method: 'POST',
        },
      );
    },

    adminGetDlnaStatus(): Promise<DlnaStatusResponse> {
      return requestJson<DlnaStatusResponse>('/api/v1/admin/dlna/status');
    },

    adminUpdateDlnaSettings(
      body: UpdateDlnaSettingsRequest,
    ): Promise<DlnaStatusResponse> {
      return requestJson<DlnaStatusResponse>('/api/v1/admin/dlna/settings', {
        method: 'PUT',
        body: JSON.stringify(body),
      });
    },

    listRadioStations(params?: {
      favoriteOnly?: boolean | undefined;
      genre?: string | undefined;
      codec?: RadioStreamCodec | undefined;
      q?: string | undefined;
    }): Promise<InternetRadioStationsListResponse> {
      const qs = buildQuery({
        favoriteOnly: params?.favoriteOnly ? 'true' : undefined,
        genre: params?.genre,
        codec: params?.codec,
        q: params?.q,
      });
      return requestJson<InternetRadioStationsListResponse>(
        `/api/v1/radio-stations${qs}`,
      );
    },

    searchRadioDirectory(params?: {
      q?: string | undefined;
      tag?: string | undefined;
      countryCode?: string | undefined;
      codec?: RadioStreamCodec | undefined;
      limit?: number | undefined;
    }): Promise<RadioDirectorySearchResponse> {
      const qs = buildQuery({
        q: params?.q,
        tag: params?.tag,
        countryCode: params?.countryCode,
        codec: params?.codec,
        limit: params?.limit,
      });
      return requestJson<RadioDirectorySearchResponse>(
        `/api/v1/radio-stations/directory${qs}`,
      );
    },

    createRadioStation(
      body: CreateInternetRadioStationRequest,
    ): Promise<{ station: InternetRadioStation }> {
      return requestJson<{ station: InternetRadioStation }>(
        '/api/v1/radio-stations',
        {
          method: 'POST',
          body: JSON.stringify(body),
        },
      );
    },

    updateRadioStation(
      id: string,
      body: UpdateInternetRadioStationRequest,
    ): Promise<{ station: InternetRadioStation }> {
      return requestJson<{ station: InternetRadioStation }>(
        `/api/v1/radio-stations/${encodeURIComponent(id)}`,
        {
          method: 'PATCH',
          body: JSON.stringify(body),
        },
      );
    },

    deleteRadioStation(id: string): Promise<{ deleted: boolean }> {
      return requestJson<{ deleted: boolean }>(
        `/api/v1/radio-stations/${encodeURIComponent(id)}`,
        {
          method: 'DELETE',
        },
      );
    },

    getRadioStreamUrl(stationId: string): string {
      const qs = buildQuery({
        apiKey: options.apiKey,
        sessionToken: getActiveSessionToken(),
      });
      return `${baseUrl}/api/v1/radio-stations/${encodeURIComponent(stationId)}/stream${qs}`;
    },

    listUpnpRenderers(): Promise<UpnpRenderersListResponse> {
      return requestJson<UpnpRenderersListResponse>('/api/v1/upnp/renderers');
    },

    discoverUpnpRenderers(): Promise<UpnpRenderersListResponse> {
      return requestJson<UpnpRenderersListResponse>(
        '/api/v1/upnp/renderers/discover',
        { method: 'POST' },
      );
    },

    registerUpnpRenderer(
      descriptionUrl: string,
    ): Promise<{ renderer: UpnpRendererDevice }> {
      return requestJson<{ renderer: UpnpRendererDevice }>(
        '/api/v1/upnp/renderers/register',
        {
          method: 'POST',
          body: JSON.stringify({ descriptionUrl }),
        },
      );
    },

    getUpnpRendererStatus(rendererId: string): Promise<UpnpRendererStatus> {
      return requestJson<UpnpRendererStatus>(
        `/api/v1/upnp/renderers/${encodeURIComponent(rendererId)}/status`,
      );
    },

    castToUpnpRenderer(
      rendererId: string,
      body: UpnpCastRequest,
    ): Promise<UpnpRendererStatus> {
      return requestJson<UpnpRendererStatus>(
        `/api/v1/upnp/renderers/${encodeURIComponent(rendererId)}/cast`,
        {
          method: 'POST',
          body: JSON.stringify(body),
        },
      );
    },

    castQueueToUpnpRenderer(
      rendererId: string,
      body: UpnpCastQueueRequest,
    ): Promise<{
      status: UpnpRendererStatus;
      queuedCount: number;
      nextQueued: boolean;
    }> {
      return requestJson<{
        status: UpnpRendererStatus;
        queuedCount: number;
        nextQueued: boolean;
      }>(
        `/api/v1/upnp/renderers/${encodeURIComponent(rendererId)}/cast-queue`,
        {
          method: 'POST',
          body: JSON.stringify(body),
        },
      );
    },

    getUpnpRendererQueue(
      rendererId: string,
    ): Promise<UpnpRendererQueueResponse> {
      return requestJson<UpnpRendererQueueResponse>(
        `/api/v1/upnp/renderers/${encodeURIComponent(rendererId)}/queue`,
      );
    },

    updateUpnpRendererQueue(
      rendererId: string,
      body: UpnpUpdateQueueRequest,
    ): Promise<UpnpRendererStatus> {
      return requestJson<UpnpRendererStatus>(
        `/api/v1/upnp/renderers/${encodeURIComponent(rendererId)}/queue`,
        { method: 'PUT', body: JSON.stringify(body) },
      );
    },

    sendUpnpRendererCommand(
      rendererId: string,
      body: UpnpCommandRequest,
    ): Promise<UpnpRendererStatus> {
      return requestJson<UpnpRendererStatus>(
        `/api/v1/upnp/renderers/${encodeURIComponent(rendererId)}/command`,
        {
          method: 'POST',
          body: JSON.stringify(body),
        },
      );
    },

    uploadAlbumArtwork(
      albumId: string,
      body: UploadArtworkRequest,
    ): Promise<{ album: Album }> {
      return requestJson<{ album: Album }>(
        `/api/v1/albums/${encodeURIComponent(albumId)}/artwork`,
        {
          method: 'POST',
          body: JSON.stringify(body),
        },
      );
    },

    uploadArtistArtwork(
      artistId: string,
      body: UploadArtworkRequest,
    ): Promise<{ artist: Artist }> {
      return requestJson<{ artist: Artist }>(
        `/api/v1/artists/${encodeURIComponent(artistId)}/artwork`,
        {
          method: 'POST',
          body: JSON.stringify(body),
        },
      );
    },

    searchOnlineMetadata(
      body: OnlineMetadataSearchRequest,
    ): Promise<OnlineMetadataSearchResponse> {
      return requestJson<OnlineMetadataSearchResponse>(
        '/api/v1/admin/metadata/search',
        {
          method: 'POST',
          body: JSON.stringify(body),
        },
      );
    },

    getLibraryInspector(limit = 40): Promise<LibraryInspectorResponse> {
      return requestJson<LibraryInspectorResponse>(
        `/api/v1/admin/inspector?limit=${String(limit)}`,
      );
    },
  };
}

export type SonoraApiClient = ReturnType<typeof createSonoraApiClient>;

export const sonoraApi = createSonoraApiClient();
