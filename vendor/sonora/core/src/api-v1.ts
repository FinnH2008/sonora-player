import { z } from 'zod';
import { MAX_JAM_QUEUE_ITEMS } from './constants.js';
import {
  AiPlaylistTranslationSchema,
  AlbumArtistCreditSchema,
  AlbumReleaseTypeSchema,
  AlbumSchema,
  ArtistSchema,
  AudioCodecSchema,
  CodecSummarySchema,
  CollectionEntityTypeSchema,
  CollectionItemSchema,
  CollectionSchema,
  EnrichmentStatusSchema,
  JobProgressSchema,
  FavoriteEntityTypeSchema,
  FavoriteSchema,
  GenreSchema,
  InternetRadioStationSchema,
  JamParticipantSchema,
  JamRoleSchema,
  JamSessionSchema,
  JamSuggestionSchema,
  PartyGuestEntrySchema,
  PartyPermissionsSchema,
  PartyQueueModeSchema,
  PartyReactionSchema,
  PlayHistoryEntrySchema,
  PlaylistSchema,
  PlaylistTrackEntrySchema,
  PublicLibrarySummarySchema,
  RadioStreamCodecSchema,
  ScrobbleQueueItemSchema,
  SmartPlaylistRulesSchema,
  SmartPlaylistSchema,
  StatsRangeSchema,
  TrackArtistCreditSchema,
  TrackAudioFeaturesSchema,
  TrackLyricsSchema,
  TrackSchema,
  type UserLibraryAccessMode,
  UserLibraryAccessModeSchema,
  UserScrobbleSettingsSchema,
  UserTrackRatingSchema,
  WebhookEventTypeSchema,
  WebhookSchema,
} from './domain.js';
import { ValidationError } from './errors.js';

export interface PaginationCursorPayload {
  sortKey: string;
  id: string;
}

const PaginationCursorPayloadSchema = z.object({
  sortKey: z.string(),
  id: z.string().min(1),
});

export function encodePaginationCursor(
  payload: PaginationCursorPayload,
): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

export function decodePaginationCursor(
  cursor: string,
): PaginationCursorPayload {
  try {
    const raw = Buffer.from(cursor, 'base64url').toString('utf8');
    const parsed = PaginationCursorPayloadSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) {
      throw new ValidationError(
        'Diese Liste lässt sich so nicht weiterblättern. Lade sie bitte neu.',
      );
    }
    return parsed.data;
  } catch (err) {
    if (err instanceof ValidationError) {
      throw err;
    }
    throw new ValidationError(
      'Diese Liste lässt sich so nicht weiterblättern. Lade sie bitte neu.',
    );
  }
}

export const CursorPaginationQuerySchema = z.object({
  cursor: z.string().trim().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(500).optional().default(50),
});
export type CursorPaginationQuery = z.infer<typeof CursorPaginationQuerySchema>;

export const CatalogSortBySchema = z.enum([
  'default',
  'alphabetical',
  'recent',
  'year',
  'most_played',
  'quality',
]);
export type CatalogSortBy = z.infer<typeof CatalogSortBySchema>;

export const AudioQualityFilterSchema = z.enum(['hires', 'lossless', 'lossy']);
export type AudioQualityFilter = z.infer<typeof AudioQualityFilterSchema>;

export const ArtistsListQuerySchema = CursorPaginationQuerySchema.extend({
  libraryId: z.string().trim().min(1).optional(),
  q: z.string().trim().max(200).optional(),
  codec: AudioCodecSchema.optional(),
  quality: AudioQualityFilterSchema.optional(),
  sortBy: CatalogSortBySchema.optional().default('alphabetical'),
});
export type ArtistsListQuery = z.infer<typeof ArtistsListQuerySchema>;

export const AlbumsListQuerySchema = CursorPaginationQuerySchema.extend({
  artistId: z.string().trim().min(1).optional(),
  genreId: z.string().trim().min(1).optional(),
  libraryId: z.string().trim().min(1).optional(),
  q: z.string().trim().max(200).optional(),
  year: z.coerce.number().int().min(1800).max(2100).optional(),
  releaseType: AlbumReleaseTypeSchema.optional(),
  codec: AudioCodecSchema.optional(),
  quality: AudioQualityFilterSchema.optional(),
  isCompilation: z
    .enum(['true', 'false', '1', '0'])
    .optional()
    .transform((v) =>
      v === undefined ? undefined : v === 'true' || v === '1',
    ),
  sortBy: CatalogSortBySchema.optional().default('alphabetical'),
});
export type AlbumsListQuery = z.infer<typeof AlbumsListQuerySchema>;

export const TracksListQuerySchema = CursorPaginationQuerySchema.extend({
  albumId: z.string().trim().min(1).optional(),
  artistId: z.string().trim().min(1).optional(),
  genreId: z.string().trim().min(1).optional(),
  libraryId: z.string().trim().min(1).optional(),
  q: z.string().trim().max(200).optional(),
  codec: AudioCodecSchema.optional(),
  quality: AudioQualityFilterSchema.optional(),
  favoritesOnly: z
    .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
    .transform((v) => v === true || v === 'true' || v === '1')
    .optional(),
  sortBy: CatalogSortBySchema.optional().default('default'),
});
export type TracksListQuery = z.infer<typeof TracksListQuerySchema>;

export interface PaginatedResponse<T> {
  items: T[];
  nextCursor: string | null;
  total?: number | undefined;
}

export const GenreSummarySchema = GenreSchema.extend({
  trackCount: z.number().int().nonnegative(),
  albumCount: z.number().int().nonnegative(),
});
export type GenreSummary = z.infer<typeof GenreSummarySchema>;

export const ArtistDetailResponseSchema = z.object({
  artist: ArtistSchema,
  albums: z.array(AlbumSchema),
  tracks: z.array(TrackSchema),
});
export type ArtistDetailResponse = z.infer<typeof ArtistDetailResponseSchema>;

export const AlbumDetailResponseSchema = z.object({
  album: AlbumSchema,
  artists: z.array(AlbumArtistCreditSchema),
  tracks: z.array(TrackSchema),
});
export type AlbumDetailResponse = z.infer<typeof AlbumDetailResponseSchema>;

export const TrackDetailResponseSchema = z.object({
  track: TrackSchema,
  artists: z.array(TrackArtistCreditSchema),
  genres: z.array(GenreSchema),
});
export type TrackDetailResponse = z.infer<typeof TrackDetailResponseSchema>;

export const SearchQuerySchema = z.object({
  q: z.string().trim().min(1, 'Search query q is required').max(200),
  limit: z.coerce.number().int().min(1).max(100).optional().default(25),
  libraryId: z.string().trim().min(1).optional(),
});
export type SearchQuery = z.infer<typeof SearchQuerySchema>;

export const GenresListQuerySchema = z.object({
  libraryId: z.string().trim().min(1).optional(),
});
export type GenresListQuery = z.infer<typeof GenresListQuerySchema>;

export const SearchResponseSchema = z.object({
  query: z.string(),
  artists: z.array(ArtistSchema),
  albums: z.array(AlbumSchema),
  tracks: z.array(TrackSchema),
});
export type SearchResponse = z.infer<typeof SearchResponseSchema>;

export const CreatePlaylistRequestSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(500).nullable().optional(),
  isPublic: z.boolean().optional().default(false),
});
export type CreatePlaylistRequest = z.infer<typeof CreatePlaylistRequestSchema>;

export const UpdatePlaylistRequestSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  isPublic: z.boolean().optional(),
});
export type UpdatePlaylistRequest = z.infer<typeof UpdatePlaylistRequestSchema>;

export const AddPlaylistTrackRequestSchema = z.object({
  trackId: z.string().trim().min(1),
});
export type AddPlaylistTrackRequest = z.infer<
  typeof AddPlaylistTrackRequestSchema
>;

export const ReorderPlaylistTracksRequestSchema = z.object({
  entryIds: z.array(z.string().min(1)),
});
export type ReorderPlaylistTracksRequest = z.infer<
  typeof ReorderPlaylistTracksRequestSchema
>;

export const PlaylistDetailEntrySchema = z.object({
  entry: PlaylistTrackEntrySchema,
  track: TrackSchema,
});
export type PlaylistDetailEntry = z.infer<typeof PlaylistDetailEntrySchema>;

export const PlaylistDetailResponseSchema = z.object({
  playlist: PlaylistSchema,
  entries: z.array(PlaylistDetailEntrySchema),
});
export type PlaylistDetailResponse = z.infer<
  typeof PlaylistDetailResponseSchema
>;

export const StarEntityRequestSchema = z.object({
  entityType: FavoriteEntityTypeSchema,
  entityId: z.string().trim().min(1),
});
export type StarEntityRequest = z.infer<typeof StarEntityRequestSchema>;

export const FavoritesResponseSchema = z.object({
  favorites: z.array(FavoriteSchema),
  tracks: z.array(TrackSchema),
  albums: z.array(AlbumSchema),
  artists: z.array(ArtistSchema),
});
export type FavoritesResponse = z.infer<typeof FavoritesResponseSchema>;

export const RecordPlayRequestSchema = z.object({
  trackId: z.string().trim().min(1),
  completed: z.boolean().optional().default(true),
  positionMs: z.number().int().nonnegative().optional().default(0),
  clientName: z.string().trim().max(100).nullable().optional(),
});
export type RecordPlayRequest = z.infer<typeof RecordPlayRequestSchema>;

export const PlayHistoryItemSchema = z.object({
  entry: PlayHistoryEntrySchema,
  track: TrackSchema,
});
export type PlayHistoryItem = z.infer<typeof PlayHistoryItemSchema>;

export const PlayHistoryResponseSchema = z.object({
  items: z.array(PlayHistoryItemSchema),
});
export type PlayHistoryResponse = z.infer<typeof PlayHistoryResponseSchema>;

export const CreateLibraryRequestSchema = z.object({
  name: z.string().trim().min(1).max(120),
  rootPath: z.string().trim().min(1),
  isEnabled: z.boolean().optional().default(true),
  autoScan: z.boolean().optional(),
});
export type CreateLibraryRequest = z.infer<typeof CreateLibraryRequestSchema>;

export const UpdateLibraryRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    isEnabled: z.boolean().optional(),
  })
  .refine(
    (val) => val.name !== undefined || val.isEnabled !== undefined,
    'Mindestens ein Feld (name oder isEnabled) ist erforderlich',
  );
export type UpdateLibraryRequest = z.infer<typeof UpdateLibraryRequestSchema>;

export const LibraryPublicSummarySchema = PublicLibrarySummarySchema;
export type LibraryPublicSummary = z.infer<typeof LibraryPublicSummarySchema>;

export const FsMountRootSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  path: z.string().min(1),
  source: z.enum(['media_root', 'extra_media_root', 'system_mount']),
  exists: z.boolean(),
  readable: z.boolean(),
  errorCode: z.string().nullable(),
  directAudioFileCount: z.number().int().nonnegative(),
  audioFileCount: z.number().int().nonnegative(),
  alreadyRegisteredLibraryId: z.string().nullable(),
});
export type FsMountRoot = z.infer<typeof FsMountRootSchema>;

export const AdminFsRootsResponseSchema = z.object({
  roots: z.array(FsMountRootSchema),
  /** What MUSIC_HOST_PATH says; null outside Docker or without a value. */
  musicHostPath: z.string().nullable(),
});
export type AdminFsRootsResponse = z.infer<typeof AdminFsRootsResponseSchema>;

export const FolderBrowseQuerySchema = z.object({
  libraryId: z.string().trim().min(1).optional(),
  path: z.string().trim().max(1000).optional().default(''),
});
export type FolderBrowseQuery = z.infer<typeof FolderBrowseQuerySchema>;

export const FolderEntrySchema = z.object({
  name: z.string().min(1),
  relativePath: z.string(),
  trackCount: z.number().int().nonnegative(),
  subdirectoryCount: z.number().int().nonnegative(),
  /** Bis zu drei IDs für `/api/v1/cover/:id`, je Album höchstens eine. */
  coverIds: z.array(z.string().min(1)).max(3),
});
export type FolderEntry = z.infer<typeof FolderEntrySchema>;

export const FolderBrowseResponseSchema = z.object({
  libraries: z.array(LibraryPublicSummarySchema),
  selectedLibrary: LibraryPublicSummarySchema.nullable(),
  currentPath: z.string(),
  parentPath: z.string().nullable(),
  directories: z.array(FolderEntrySchema),
  tracks: z.array(TrackSchema),
});
export type FolderBrowseResponse = z.infer<typeof FolderBrowseResponseSchema>;

export const TrackPlaybackProgressSchema = z.object({
  userId: z.string().min(1),
  trackId: z.string().min(1),
  positionMs: z.number().int().nonnegative(),
  durationMs: z.number().int().nonnegative(),
  updatedAt: z.string(),
});
export type TrackPlaybackProgress = z.infer<typeof TrackPlaybackProgressSchema>;

export const SavePlaybackProgressRequestSchema = z.object({
  trackId: z.string().trim().min(1),
  positionMs: z.number().int().nonnegative(),
  durationMs: z.number().int().nonnegative().optional(),
});
export type SavePlaybackProgressRequest = z.infer<
  typeof SavePlaybackProgressRequestSchema
>;

export const ContinueListeningItemSchema = z.object({
  progress: TrackPlaybackProgressSchema,
  track: TrackSchema,
});
export type ContinueListeningItem = z.infer<typeof ContinueListeningItemSchema>;

export const UserPlayQueueStateSchema = z.object({
  userId: z.string().min(1),
  currentTrackId: z.string().nullable(),
  currentTrack: TrackSchema.nullable(),
  positionMs: z.number().int().nonnegative(),
  queueTrackIds: z.array(z.string().min(1)),
  queueTracks: z.array(TrackSchema),
  updatedByClient: z.string().nullable(),
  updatedAt: z.string(),
});
export type UserPlayQueueState = z.infer<typeof UserPlayQueueStateSchema>;

export const SaveUserPlayQueueRequestSchema = z.object({
  currentTrackId: z.string().trim().min(1).nullable(),
  positionMs: z.number().int().nonnegative().optional().default(0),
  queueTrackIds: z.array(z.string().trim().min(1)).max(500),
  clientName: z.string().trim().max(100).nullable().optional(),
});
export type SaveUserPlayQueueRequest = z.infer<
  typeof SaveUserPlayQueueRequestSchema
>;

export const SimilarTracksQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).optional().default(10),
});
export type SimilarTracksQuery = z.infer<typeof SimilarTracksQuerySchema>;

export const SimilarTrackItemSchema = z.object({
  track: TrackSchema,
  features: TrackAudioFeaturesSchema,
  similarityScore: z.number().min(0).max(1),
  matchReasons: z.array(z.string()),
});
export type SimilarTrackItem = z.infer<typeof SimilarTrackItemSchema>;

export const SimilarTracksResponseSchema = z.object({
  seedTrack: TrackSchema,
  seedFeatures: TrackAudioFeaturesSchema,
  items: z.array(SimilarTrackItemSchema),
});
export type SimilarTracksResponse = z.infer<typeof SimilarTracksResponseSchema>;

export const AdminAnalysisStatusSchema = z.object({
  enabled: z.boolean(),
  running: z.boolean(),
  paused: z.boolean(),
  throttleMs: z.number().int().nonnegative(),
  analyzerBackend: z.string(),
  totalTracks: z.number().int().nonnegative(),
  analyzedTracks: z.number().int().nonnegative(),
  pendingTracks: z.number().int().nonnegative(),
  failedTracks: z.number().int().nonnegative(),
  /** `null` while nothing runs; missing on older servers. */
  progress: JobProgressSchema.nullable().optional(),
});
export type AdminAnalysisStatus = z.infer<typeof AdminAnalysisStatusSchema>;

export const RadioQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).optional().default(25),
});
export type RadioQuery = z.infer<typeof RadioQuerySchema>;

export const RadioTrackItemSchema = z.object({
  track: TrackSchema,
  similarityScore: z.number().min(0).max(1),
  matchReasons: z.array(z.string()),
});
export type RadioTrackItem = z.infer<typeof RadioTrackItemSchema>;

export const TrackRadioResponseSchema = z.object({
  seedTrack: TrackSchema,
  items: z.array(RadioTrackItemSchema),
});
export type TrackRadioResponse = z.infer<typeof TrackRadioResponseSchema>;

export const AlbumRadioResponseSchema = z.object({
  seedAlbum: AlbumSchema,
  items: z.array(RadioTrackItemSchema),
});
export type AlbumRadioResponse = z.infer<typeof AlbumRadioResponseSchema>;

export const MixOrderModeSchema = z.enum([
  'harmonic_flow',
  'interleaved',
  'high_energy',
]);
export type MixOrderMode = z.infer<typeof MixOrderModeSchema>;

export const BuildMixRequestSchema = z
  .object({
    artistIds: z.array(z.string().trim().min(1)).max(50).optional().default([]),
    albumIds: z.array(z.string().trim().min(1)).max(50).optional().default([]),
    discoveryRatio: z.number().min(0).max(1).optional().default(0.25),
    orderMode: MixOrderModeSchema.optional().default('harmonic_flow'),
    limit: z.number().int().min(1).max(100).optional().default(25),
  })
  .refine((val) => val.artistIds.length > 0 || val.albumIds.length > 0, {
    message: 'Wähle mindestens einen Künstler oder ein Album für den Mix.',
  });
export type BuildMixRequest = z.infer<typeof BuildMixRequestSchema>;

export const BuildMixItemSchema = z.object({
  track: TrackSchema,
  source: z.enum(['seed', 'discovery']),
  reason: z.string(),
});
export type BuildMixItem = z.infer<typeof BuildMixItemSchema>;

export const BuildMixResponseSchema = z.object({
  orderMode: MixOrderModeSchema,
  discoveryRatio: z.number().min(0).max(1),
  items: z.array(BuildMixItemSchema),
});
export type BuildMixResponse = z.infer<typeof BuildMixResponseSchema>;

export const SetTrackRatingRequestSchema = z.object({
  rating: z.number().int().min(1).max(5).nullable(),
});
export type SetTrackRatingRequest = z.infer<typeof SetTrackRatingRequestSchema>;

export const UserRatingsResponseSchema = z.object({
  ratings: z.array(UserTrackRatingSchema),
});
export type UserRatingsResponse = z.infer<typeof UserRatingsResponseSchema>;

export const CreateSmartPlaylistRequestSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(1000).nullable().optional(),
  isPublic: z.boolean().optional().default(false),
  rules: SmartPlaylistRulesSchema,
});
export type CreateSmartPlaylistRequest = z.infer<
  typeof CreateSmartPlaylistRequestSchema
>;

export const UpdateSmartPlaylistRequestSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(1000).nullable().optional(),
  isPublic: z.boolean().optional(),
  rules: SmartPlaylistRulesSchema.optional(),
});
export type UpdateSmartPlaylistRequest = z.infer<
  typeof UpdateSmartPlaylistRequestSchema
>;

export const SmartPlaylistDetailResponseSchema = z.object({
  smartPlaylist: SmartPlaylistSchema,
  tracks: z.array(TrackSchema),
});
export type SmartPlaylistDetailResponse = z.infer<
  typeof SmartPlaylistDetailResponseSchema
>;

export const PreviewSmartPlaylistRequestSchema = z.object({
  rules: SmartPlaylistRulesSchema,
});
export type PreviewSmartPlaylistRequest = z.infer<
  typeof PreviewSmartPlaylistRequestSchema
>;

export const PreviewSmartPlaylistResponseSchema = z.object({
  tracks: z.array(TrackSchema),
});
export type PreviewSmartPlaylistResponse = z.infer<
  typeof PreviewSmartPlaylistResponseSchema
>;

export const AiPlaylistsStatusResponseSchema = z.object({
  enabled: z.boolean(),
  provider: z.literal('openai_compatible'),
  model: z.string(),
  /** Set while Sonora fetches the model through Ollama. */
  download: z
    .object({ percent: z.number().int().min(0).max(100).nullable() })
    .nullable()
    .optional(),
  /** Why the last download failed. */
  problem: z.string().nullable().optional(),
});
export type AiPlaylistsStatusResponse = z.infer<
  typeof AiPlaylistsStatusResponseSchema
>;

/** How much time the AI may take: one question, a second one if quick, or always both. */
export const AiThoroughnessSchema = z.enum(['quick', 'auto', 'thorough']);
export type AiThoroughness = z.infer<typeof AiThoroughnessSchema>;

/** How long the model stays in memory after a wish. */
export const AiKeepAwakeSchema = z.enum(['short', 'hour', 'always']);
export type AiKeepAwake = z.infer<typeof AiKeepAwakeSchema>;

export const AdminAiResponseSchema = z.object({
  enabled: z.boolean(),
  baseUrl: z.string(),
  model: z.string(),
  timeoutMs: z.number().int(),
  hasApiKey: z.boolean(),
  thoroughness: AiThoroughnessSchema,
  keepAwake: AiKeepAwakeSchema,
  /** `other` speaks the OpenAI interface but is not Ollama, so Sonora cannot manage its models. */
  engine: z.object({
    kind: z.enum(['ollama', 'other', 'unreachable']),
    version: z.string().nullable(),
  }),
  models: z.array(
    z.object({ name: z.string(), sizeBytes: z.number().nullable() }),
  ),
  /** Whether the configured model is held in memory right now. */
  awake: z.boolean(),
  download: z
    .object({ percent: z.number().int().min(0).max(100).nullable() })
    .nullable(),
  problem: z.string().nullable(),
});
export type AdminAiResponse = z.infer<typeof AdminAiResponseSchema>;

export const UpdateAdminAiRequestSchema = z
  .object({
    enabled: z.boolean(),
    baseUrl: z.string().trim().min(1).max(500),
    model: z.string().trim().min(1).max(200),
    timeoutMs: z.number().int().min(500).max(120_000),
    /** An empty key removes the saved one. */
    apiKey: z.string().trim().max(500),
    thoroughness: AiThoroughnessSchema,
    keepAwake: AiKeepAwakeSchema,
  })
  .partial()
  .strict();
export type UpdateAdminAiRequest = z.infer<typeof UpdateAdminAiRequestSchema>;

export const RemoveAiModelRequestSchema = z.object({
  model: z.string().trim().min(1).max(200),
});
export type RemoveAiModelRequest = z.infer<typeof RemoveAiModelRequestSchema>;

export const AiPlaylistSaveModeSchema = z.enum([
  'none',
  'smart_playlist',
  'playlist',
]);
export type AiPlaylistSaveMode = z.infer<typeof AiPlaylistSaveModeSchema>;

export const GenerateAiPlaylistRequestSchema = z.object({
  prompt: z.string().trim().min(3).max(600),
  limit: z.number().int().min(1).max(100).optional().default(25),
  saveAs: AiPlaylistSaveModeSchema.optional().default('none'),
  isPublic: z.boolean().optional().default(false),
});
export type GenerateAiPlaylistRequest = z.infer<
  typeof GenerateAiPlaylistRequestSchema
>;

export const GenerateAiPlaylistResponseSchema = z.object({
  translation: AiPlaylistTranslationSchema,
  tracks: z.array(TrackSchema),
  savedPlaylist: PlaylistSchema.nullable().optional(),
  savedSmartPlaylist: SmartPlaylistSchema.nullable().optional(),
  promptInjectionFiltered: z.boolean(),
  /** True when the local LLM picked and ordered the tracks from a database shortlist. */
  reranked: z.boolean().optional(),
});
export type GenerateAiPlaylistResponse = z.infer<
  typeof GenerateAiPlaylistResponseSchema
>;

export const TrackLyricsQuerySchema = z.object({
  refresh: z
    .enum(['true', 'false', '1', '0'])
    .optional()
    .transform((v) => v === 'true' || v === '1'),
});
export type TrackLyricsQuery = z.infer<typeof TrackLyricsQuerySchema>;

export const TrackLyricsResponseSchema = z.object({
  lyrics: TrackLyricsSchema,
});
export type TrackLyricsResponse = z.infer<typeof TrackLyricsResponseSchema>;

export const UpdateUserScrobbleSettingsRequestSchema = z.object({
  listenbrainzEnabled: z.boolean().optional(),
  listenbrainzToken: z.string().trim().max(256).nullable().optional(),
  listenbrainzBaseUrl: z.string().trim().min(1).max(256).optional(),
});
export type UpdateUserScrobbleSettingsRequest = z.infer<
  typeof UpdateUserScrobbleSettingsRequestSchema
>;

export const ScrobbleStatusResponseSchema = z.object({
  settings: UserScrobbleSettingsSchema,
  counts: z.object({
    pending: z.number().int().nonnegative(),
    sent: z.number().int().nonnegative(),
    failed: z.number().int().nonnegative(),
  }),
  recentQueue: z.array(ScrobbleQueueItemSchema),
});
export type ScrobbleStatusResponse = z.infer<
  typeof ScrobbleStatusResponseSchema
>;

export const ScrobblePlayingNowRequestSchema = z.object({
  trackId: z.string().min(1),
});
export type ScrobblePlayingNowRequest = z.infer<
  typeof ScrobblePlayingNowRequestSchema
>;

export const ScrobbleFlushResponseSchema = z.object({
  processed: z.number().int().nonnegative(),
  sent: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  status: ScrobbleStatusResponseSchema,
});
export type ScrobbleFlushResponse = z.infer<typeof ScrobbleFlushResponseSchema>;

export const ListeningStatsQuerySchema = z.object({
  range: StatsRangeSchema.default('all'),
  year: z.coerce.number().int().min(1970).max(2100).optional(),
});
export type ListeningStatsQuery = z.infer<typeof ListeningStatsQuerySchema>;

export const TopTrackStatSchema = z.object({
  track: TrackSchema,
  artistName: z.string(),
  albumTitle: z.string(),
  playCount: z.number().int().nonnegative(),
  totalListenMs: z.number().int().nonnegative(),
  lastPlayedAt: z.string(),
});
export type TopTrackStat = z.infer<typeof TopTrackStatSchema>;

export const TopArtistStatSchema = z.object({
  artist: ArtistSchema,
  playCount: z.number().int().nonnegative(),
  totalListenMs: z.number().int().nonnegative(),
  uniqueTracksPlayed: z.number().int().nonnegative(),
});
export type TopArtistStat = z.infer<typeof TopArtistStatSchema>;

export const TopGenreStatSchema = z.object({
  genreName: z.string(),
  playCount: z.number().int().nonnegative(),
  totalListenMs: z.number().int().nonnegative(),
});
export type TopGenreStat = z.infer<typeof TopGenreStatSchema>;

export const MonthlyListenStatSchema = z.object({
  month: z.string(), // YYYY-MM
  playCount: z.number().int().nonnegative(),
  totalListenMs: z.number().int().nonnegative(),
});
export type MonthlyListenStat = z.infer<typeof MonthlyListenStatSchema>;

export const HourlyListenStatSchema = z.object({
  hour: z.number().int().min(0).max(23),
  playCount: z.number().int().nonnegative(),
});
export type HourlyListenStat = z.infer<typeof HourlyListenStatSchema>;

export const YearInReviewStatSchema = z.object({
  year: z.number().int(),
  availableYears: z.array(z.number().int()),
  totalPlays: z.number().int().nonnegative(),
  totalListenMs: z.number().int().nonnegative(),
  activeDays: z.number().int().nonnegative(),
  uniqueTracks: z.number().int().nonnegative(),
  uniqueArtists: z.number().int().nonnegative(),
  topArtist: TopArtistStatSchema.nullable(),
  topTrack: TopTrackStatSchema.nullable(),
  topGenre: z.string().nullable(),
  peakMonth: z.string().nullable(),
});
export type YearInReviewStat = z.infer<typeof YearInReviewStatSchema>;

export const ListeningStatsResponseSchema = z.object({
  range: StatsRangeSchema,
  overview: z.object({
    totalPlays: z.number().int().nonnegative(),
    completedPlays: z.number().int().nonnegative(),
    totalListenMs: z.number().int().nonnegative(),
    uniqueTracks: z.number().int().nonnegative(),
    uniqueArtists: z.number().int().nonnegative(),
    uniqueAlbums: z.number().int().nonnegative(),
    activeDays: z.number().int().nonnegative(),
  }),
  topTracks: z.array(TopTrackStatSchema),
  topArtists: z.array(TopArtistStatSchema),
  topGenres: z.array(TopGenreStatSchema),
  activityByMonth: z.array(MonthlyListenStatSchema),
  hourOfDayDistribution: z.array(HourlyListenStatSchema),
  yearInReview: YearInReviewStatSchema,
});
export type ListeningStatsResponse = z.infer<
  typeof ListeningStatsResponseSchema
>;

export const CreateJamSessionRequestSchema = z.object({
  name: z.string().trim().min(1).max(120),
  initialTrackIds: z
    .array(z.string().min(1))
    .max(MAX_JAM_QUEUE_ITEMS)
    .optional(),
  currentTrackId: z.string().min(1).nullable().optional(),
  invitedUserIds: z.array(z.string().min(1)).max(100).optional(),
  isPlaying: z.boolean().optional(),
  positionMs: z.number().int().nonnegative().optional(),
  partyPermissions: PartyPermissionsSchema.partial().optional(),
});
export type CreateJamSessionRequest = z.infer<
  typeof CreateJamSessionRequestSchema
>;

export const UpdatePartyPermissionsRequestSchema = z.object({
  partyModeEnabled: z.boolean().optional(),
  guestAccessEnabled: z.boolean().optional(),
  queueMode: PartyQueueModeSchema.optional(),
  maxTracksPerGuest: z.number().int().min(1).max(100).optional(),
  cooldownSeconds: z.number().int().min(0).max(3600).optional(),
  allowGuestPlayPause: z.boolean().optional(),
  allowGuestSkip: z.boolean().optional(),
  allowGuestRemoveTrack: z.boolean().optional(),
  sessionTimeoutMinutes: z.number().int().min(0).max(1440).optional(),
});
export type UpdatePartyPermissionsRequest = z.infer<
  typeof UpdatePartyPermissionsRequestSchema
>;

export const ManagePartyGuestRequestSchema = z.object({
  action: z.enum(['reset_quota', 'toggle_block', 'remove']),
});
export type ManagePartyGuestRequest = z.infer<
  typeof ManagePartyGuestRequestSchema
>;

export const JoinPartyGuestRequestSchema = z.object({
  nickname: z.string().trim().min(1, 'Name ist erforderlich').max(40),
  guestId: z.string().trim().min(1).max(80).optional(),
});
export type JoinPartyGuestRequest = z.infer<typeof JoinPartyGuestRequestSchema>;

export const PartyGuestActionRequestSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('add_track'),
    guestId: z.string().trim().min(1),
    trackId: z.string().trim().min(1),
    note: z.string().trim().max(240).optional(),
  }),
  z.object({
    action: z.literal('play'),
    guestId: z.string().trim().min(1),
  }),
  z.object({
    action: z.literal('pause'),
    guestId: z.string().trim().min(1),
  }),
  z.object({
    action: z.literal('next'),
    guestId: z.string().trim().min(1),
  }),
  z.object({
    action: z.literal('remove_queue_index'),
    guestId: z.string().trim().min(1),
    index: z.number().int().nonnegative(),
  }),
  z.object({
    action: z.literal('vote'),
    guestId: z.string().trim().min(1),
    trackId: z.string().trim().min(1),
    isOn: z.boolean(),
  }),
]);
export type PartyGuestActionRequest = z.infer<
  typeof PartyGuestActionRequestSchema
>;

export const PartyGuestReactionRequestSchema = z.object({
  guestId: z.string().trim().min(1),
  reaction: PartyReactionSchema,
});
export type PartyGuestReactionRequest = z.infer<
  typeof PartyGuestReactionRequestSchema
>;

export const VoteJamTrackRequestSchema = z.object({
  trackId: z.string().trim().min(1),
  isOn: z.boolean(),
});
export type VoteJamTrackRequest = z.infer<typeof VoteJamTrackRequestSchema>;

export const JamReactionRequestSchema = z.object({
  reaction: PartyReactionSchema,
});
export type JamReactionRequest = z.infer<typeof JamReactionRequestSchema>;

/**
 * What a Party guest sees of a track. Guests have no account, so file paths,
 * hashes and raw tags never leave the server through these schemas.
 */
export const PartyGuestTrackSchema = TrackSchema.pick({
  id: true,
  albumId: true,
  artistName: true,
  albumTitle: true,
  title: true,
  durationMs: true,
}).extend({ hasCover: z.boolean() });
export type PartyGuestTrack = z.infer<typeof PartyGuestTrackSchema>;

export const PartyGuestSuggestionSchema = JamSuggestionSchema.pick({
  id: true,
  note: true,
  status: true,
  createdAt: true,
  resolvedAt: true,
}).extend({ track: PartyGuestTrackSchema });
export type PartyGuestSuggestion = z.infer<typeof PartyGuestSuggestionSchema>;

/** The session without members, invitations and other guests. */
export const PartyGuestSessionSchema = JamSessionSchema.pick({
  id: true,
  name: true,
  status: true,
  currentTrackId: true,
  currentIndex: true,
  isPlaying: true,
  basePositionMs: true,
  anchorServerTimeMs: true,
  currentPositionMs: true,
  serverTimeMs: true,
  playbackRate: true,
  revision: true,
  partyPermissions: true,
}).extend({
  currentTrack: PartyGuestTrackSchema.nullable(),
  queueTracks: z.array(PartyGuestTrackSchema),
  /** Only the wishes this guest has sent. */
  suggestions: z.array(PartyGuestSuggestionSchema),
  /** Counts only, guests do not see who voted for what. */
  votes: z.array(
    z.object({
      trackId: z.string().min(1),
      count: z.number().int().positive(),
      isMine: z.boolean(),
    }),
  ),
});
export type PartyGuestSession = z.infer<typeof PartyGuestSessionSchema>;

export const PartyGuestStateResponseSchema = z.object({
  session: PartyGuestSessionSchema,
  guest: PartyGuestEntrySchema.nullable(),
  remainingQuota: z.number().int().nonnegative(),
  cooldownRemainingSec: z.number().int().nonnegative(),
  catalogTracks: z.array(PartyGuestTrackSchema),
});
export type PartyGuestStateResponse = z.infer<
  typeof PartyGuestStateResponseSchema
>;

export const JoinJamSessionRequestSchema = z.object({
  inviteCode: z.string().trim().min(1).max(64).optional(),
});
export type JoinJamSessionRequest = z.infer<typeof JoinJamSessionRequestSchema>;

export const JoinJamByCodeRequestSchema = z.object({
  inviteCode: z.string().trim().min(1).max(64),
});
export type JoinJamByCodeRequest = z.infer<typeof JoinJamByCodeRequestSchema>;

export const InviteJamUserRequestSchema = z
  .object({
    userId: z.string().trim().min(1).optional(),
    username: z.string().trim().min(1).max(80).optional(),
  })
  .refine(
    (val) => Boolean(val.userId || val.username),
    'Es fehlt, wer eingeladen werden soll.',
  );
export type InviteJamUserRequest = z.infer<typeof InviteJamUserRequestSchema>;

export const TransferJamHostRequestSchema = z.object({
  newHostUserId: z.string().trim().min(1),
});
export type TransferJamHostRequest = z.infer<
  typeof TransferJamHostRequestSchema
>;

export const JamControlActionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('play'),
    positionMs: z.number().int().nonnegative().optional(),
  }),
  z.object({
    action: z.literal('pause'),
    positionMs: z.number().int().nonnegative().optional(),
  }),
  z.object({
    action: z.literal('seek'),
    positionMs: z.number().int().nonnegative(),
  }),
  z.object({
    action: z.literal('next'),
  }),
  z.object({
    action: z.literal('previous'),
  }),
  z.object({
    action: z.literal('select_queue_index'),
    index: z.number().int().nonnegative(),
    isPlaying: z.boolean().optional(),
  }),
  z.object({
    action: z.literal('set_queue'),
    trackIds: z.array(z.string().min(1)).max(MAX_JAM_QUEUE_ITEMS),
    currentIndex: z.number().int().nonnegative().optional(),
    isPlaying: z.boolean().optional(),
  }),
  z.object({
    action: z.literal('append_queue'),
    trackId: z.string().min(1),
    playNext: z.boolean().optional(),
  }),
  z.object({
    action: z.literal('remove_queue_index'),
    index: z.number().int().nonnegative(),
  }),
  z.object({
    action: z.literal('move_queue_item'),
    fromIndex: z.number().int().nonnegative(),
    toIndex: z.number().int().nonnegative(),
  }),
]);
export type JamControlAction = z.infer<typeof JamControlActionSchema>;

export const SuggestJamTrackRequestSchema = z.object({
  trackId: z.string().trim().min(1),
  note: z.string().trim().max(240).nullable().optional(),
});
export type SuggestJamTrackRequest = z.infer<
  typeof SuggestJamTrackRequestSchema
>;

export const ResolveJamSuggestionRequestSchema = z.object({
  decision: z.enum(['accept', 'reject']),
  playNext: z.boolean().optional(),
});
export type ResolveJamSuggestionRequest = z.infer<
  typeof ResolveJamSuggestionRequestSchema
>;

export const JamSessionSummarySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  hostUserId: z.string().min(1),
  hostUsername: z.string().min(1),
  currentTrack: TrackSchema.nullable(),
  isPlaying: z.boolean(),
  participantCount: z.number().int().nonnegative(),
  connectedCount: z.number().int().nonnegative(),
  myRole: JamRoleSchema.nullable(),
  isInvited: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type JamSessionSummary = z.infer<typeof JamSessionSummarySchema>;

export const JamSessionsListResponseSchema = z.object({
  items: z.array(JamSessionSummarySchema),
  lanBaseUrl: z.string().nullable().optional(),
});
export type JamSessionsListResponse = z.infer<
  typeof JamSessionsListResponseSchema
>;

export const JamSessionDetailResponseSchema = z.object({
  session: JamSessionSchema,
  lanBaseUrl: z.string().nullable().optional(),
});
export type JamSessionDetailResponse = z.infer<
  typeof JamSessionDetailResponseSchema
>;

export const JamEventPayloadSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('jam:init'),
    session: JamSessionSchema,
  }),
  z.object({
    type: z.literal('jam:state'),
    session: JamSessionSchema,
    actorUserId: z.string().nullable(),
    reason: z.string(),
  }),
  z.object({
    type: z.literal('jam:sync'),
    sessionId: z.string().min(1),
    revision: z.number().int().nonnegative(),
    currentTrackId: z.string().nullable(),
    currentIndex: z.number().int().nonnegative(),
    isPlaying: z.boolean(),
    basePositionMs: z.number().int().nonnegative(),
    anchorServerTimeMs: z.number().int().nonnegative(),
    currentPositionMs: z.number().int().nonnegative(),
    serverTimeMs: z.number().int().nonnegative(),
    playbackRate: z.number(),
  }),
  z.object({
    type: z.literal('jam:participants'),
    sessionId: z.string().min(1),
    hostUserId: z.string().min(1),
    hostUsername: z.string().min(1),
    participants: z.array(JamParticipantSchema),
  }),
  z.object({
    type: z.literal('jam:suggestions'),
    sessionId: z.string().min(1),
    suggestions: z.array(JamSuggestionSchema),
  }),
  z.object({
    type: z.literal('jam:reaction'),
    sessionId: z.string().min(1),
    reaction: PartyReactionSchema,
    name: z.string().min(1),
  }),
  z.object({
    type: z.literal('jam:host_changed'),
    sessionId: z.string().min(1),
    previousHostUserId: z.string().min(1),
    newHostUserId: z.string().min(1),
    newHostUsername: z.string().min(1),
    participants: z.array(JamParticipantSchema),
  }),
  z.object({
    type: z.literal('jam:closed'),
    sessionId: z.string().min(1),
    reason: z.string(),
  }),
]);
export type JamEventPayload = z.infer<typeof JamEventPayloadSchema>;

export const RenderTrackFormatSchema = z.enum([
  'mp3',
  'opus',
  'aac',
  'flac',
  'wav',
]);
export type RenderTrackFormat = z.infer<typeof RenderTrackFormatSchema>;

export const RenderTrackQuerySchema = z.object({
  preset: z
    .string()
    .trim()
    .min(1, 'Preset ID is required')
    .max(100)
    .regex(
      /^[a-zA-Z0-9_:-]+$/,
      'Preset ID must contain only alphanumeric characters, hyphens, underscores, or colons',
    ),
  format: RenderTrackFormatSchema.optional().default('mp3'),
  bitrate: z.coerce.number().int().min(32).max(320).optional(),
  intensity: z.coerce.number().min(0).max(1).optional().default(1),
  download: z
    .enum(['true', 'false', '1', '0', ''])
    .optional()
    .transform((val) => val === 'true' || val === '1'),
  apiKey: z.string().optional(),
});
export type RenderTrackQuery = z.infer<typeof RenderTrackQuerySchema>;

export const CreateCollectionRequestSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(1000).nullable().optional(),
  isPublic: z.boolean().optional().default(true),
});
export type CreateCollectionRequest = z.infer<
  typeof CreateCollectionRequestSchema
>;

export const UpdateCollectionRequestSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(1000).nullable().optional(),
  isPublic: z.boolean().optional(),
});
export type UpdateCollectionRequest = z.infer<
  typeof UpdateCollectionRequestSchema
>;

export const AddCollectionItemRequestSchema = z.object({
  entityType: CollectionEntityTypeSchema,
  entityId: z.string().trim().min(1),
});
export type AddCollectionItemRequest = z.infer<
  typeof AddCollectionItemRequestSchema
>;

export const ReorderCollectionItemsRequestSchema = z.object({
  itemIds: z.array(z.string().min(1)),
});
export type ReorderCollectionItemsRequest = z.infer<
  typeof ReorderCollectionItemsRequestSchema
>;

export const CollectionDetailItemSchema = z.object({
  item: CollectionItemSchema,
  album: AlbumSchema.nullable().optional(),
  artist: ArtistSchema.nullable().optional(),
  track: TrackSchema.nullable().optional(),
});
export type CollectionDetailItem = z.infer<typeof CollectionDetailItemSchema>;

export const CollectionDetailResponseSchema = z.object({
  collection: CollectionSchema,
  items: z.array(CollectionDetailItemSchema),
});
export type CollectionDetailResponse = z.infer<
  typeof CollectionDetailResponseSchema
>;

export const UpdateTrackMetadataRequestSchema = z.object({
  title: z.string().trim().min(1).max(300).optional(),
  albumTitle: z.string().trim().min(1).max(300).optional(),
  artistName: z.string().trim().min(1).max(300).optional(),
  trackNumber: z.number().int().min(1).max(9999).nullable().optional(),
  discNumber: z.number().int().min(1).max(999).optional(),
  releaseYear: z.number().int().min(1800).max(2100).nullable().optional(),
  genres: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
  lockedFields: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
});
export type UpdateTrackMetadataRequest = z.infer<
  typeof UpdateTrackMetadataRequestSchema
>;

export const UpdateAlbumMetadataRequestSchema = z.object({
  title: z.string().trim().min(1).max(300).optional(),
  sortTitle: z.string().trim().max(300).nullable().optional(),
  releaseYear: z.number().int().min(1800).max(2100).nullable().optional(),
  releaseType: AlbumReleaseTypeSchema.optional(),
  isCompilation: z.boolean().optional(),
  lockedFields: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
});
export type UpdateAlbumMetadataRequest = z.infer<
  typeof UpdateAlbumMetadataRequestSchema
>;

export const UpdateArtistMetadataRequestSchema = z.object({
  name: z.string().trim().min(1).max(300).optional(),
  sortName: z.string().trim().max(300).nullable().optional(),
  bio: z.string().trim().max(4000).nullable().optional(),
  lockedFields: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
});
export type UpdateArtistMetadataRequest = z.infer<
  typeof UpdateArtistMetadataRequestSchema
>;

export const SimilarArtistItemSchema = z.object({
  artist: ArtistSchema,
  similarityScore: z.number().min(0).max(1),
  sharedGenres: z.array(z.string()),
  albumCount: z.number().int().nonnegative(),
  trackCount: z.number().int().nonnegative(),
});
export type SimilarArtistItem = z.infer<typeof SimilarArtistItemSchema>;

export const SimilarArtistsResponseSchema = z.object({
  seedArtist: ArtistSchema,
  items: z.array(SimilarArtistItemSchema),
});
export type SimilarArtistsResponse = z.infer<
  typeof SimilarArtistsResponseSchema
>;

export const ArtistRadioResponseSchema = z.object({
  seedArtist: ArtistSchema,
  items: z.array(RadioTrackItemSchema),
});
export type ArtistRadioResponse = z.infer<typeof ArtistRadioResponseSchema>;

export const GenreRadioResponseSchema = z.object({
  seedGenre: GenreSchema,
  items: z.array(RadioTrackItemSchema),
});
export type GenreRadioResponse = z.infer<typeof GenreRadioResponseSchema>;

export const DecadeRadioResponseSchema = z.object({
  decade: z.number().int().min(1800).max(2100),
  items: z.array(RadioTrackItemSchema),
});
export type DecadeRadioResponse = z.infer<typeof DecadeRadioResponseSchema>;

export const SonicJourneyRequestSchema = z.object({
  startTrackId: z.string().trim().min(1),
  endTrackId: z.string().trim().min(1),
  steps: z.number().int().min(3).max(30).optional().default(10),
});
export type SonicJourneyRequest = z.infer<typeof SonicJourneyRequestSchema>;

export const SonicJourneyResponseSchema = z.object({
  startTrack: TrackSchema,
  endTrack: TrackSchema,
  items: z.array(RadioTrackItemSchema),
});
export type SonicJourneyResponse = z.infer<typeof SonicJourneyResponseSchema>;

export const GalaxyQuerySchema = z.object({
  libraryId: z.string().trim().min(1).optional(),
});
export type GalaxyQuery = z.infer<typeof GalaxyQuerySchema>;

export const GalaxyStarSchema = z.object({
  id: z.string().min(1),
  title: z.string(),
  artist: z.string().nullable(),
  hasCover: z.boolean(),
  /** -1 (calm) to 1 (wild). */
  x: z.number().min(-1).max(1),
  y: z.number().min(-1).max(1),
  energy: z.number().min(0).max(1),
  valence: z.number().min(0).max(1),
});
export type GalaxyStar = z.infer<typeof GalaxyStarSchema>;

export const GalaxyRegionSchema = z.object({
  name: z.string().min(1),
  x: z.number().min(-1).max(1),
  y: z.number().min(-1).max(1),
  trackCount: z.number().int().positive(),
});
export type GalaxyRegion = z.infer<typeof GalaxyRegionSchema>;

export const GalaxyResponseSchema = z.object({
  stars: z.array(GalaxyStarSchema),
  regions: z.array(GalaxyRegionSchema),
  totalTracks: z.number().int().nonnegative(),
  analyzedTracks: z.number().int().nonnegative(),
});
export type GalaxyResponse = z.infer<typeof GalaxyResponseSchema>;

export const DiscoveryMoodHubSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  description: z.string(),
  trackCount: z.number().int().nonnegative(),
  tracks: z.array(TrackSchema),
});
export type DiscoveryMoodHub = z.infer<typeof DiscoveryMoodHubSchema>;

export const DiscoveryDecadeHubSchema = z.object({
  decade: z.number().int(),
  label: z.string(),
  albumCount: z.number().int().nonnegative(),
  trackCount: z.number().int().nonnegative(),
});
export type DiscoveryDecadeHub = z.infer<typeof DiscoveryDecadeHubSchema>;

export const DiscoveryHubsResponseSchema = z.object({
  recentlyAddedAlbums: z.array(AlbumSchema),
  mostPlayedTracks: z.array(TrackSchema),
  forgottenGems: z.array(TrackSchema),
  moodHubs: z.array(DiscoveryMoodHubSchema),
  decades: z.array(DiscoveryDecadeHubSchema),
  genres: z.array(GenreSummarySchema),
  collections: z.array(CollectionSchema),
});
export type DiscoveryHubsResponse = z.infer<typeof DiscoveryHubsResponseSchema>;

export const BatchTrackFeaturesRequestSchema = z.object({
  trackIds: z.array(z.string().trim().min(1)).min(1).max(200),
});
export type BatchTrackFeaturesRequest = z.infer<
  typeof BatchTrackFeaturesRequestSchema
>;

export const BatchTrackFeaturesResponseSchema = z.object({
  items: z.record(z.string(), TrackAudioFeaturesSchema.nullable()),
});
export type BatchTrackFeaturesResponse = z.infer<
  typeof BatchTrackFeaturesResponseSchema
>;

export const ImportM3uPlaylistRequestSchema = z.object({
  name: z.string().trim().min(1).max(120),
  m3uContent: z.string().min(1).max(1_000_000),
  description: z.string().trim().max(500).nullable().optional(),
  isPublic: z.boolean().optional().default(false),
});
export type ImportM3uPlaylistRequest = z.infer<
  typeof ImportM3uPlaylistRequestSchema
>;

export const ImportM3uPlaylistResponseSchema = z.object({
  playlist: PlaylistSchema,
  matchedCount: z.number().int().nonnegative(),
  unmatchedLines: z.array(z.string()),
});
export type ImportM3uPlaylistResponse = z.infer<
  typeof ImportM3uPlaylistResponseSchema
>;

export const CreateWebhookRequestSchema = z.object({
  name: z.string().trim().min(1).max(120),
  url: z.string().trim().url().max(1000),
  secret: z.string().trim().max(256).nullable().optional(),
  events: z.array(WebhookEventTypeSchema).min(1).max(10),
  isEnabled: z.boolean().optional().default(true),
});
export type CreateWebhookRequest = z.infer<typeof CreateWebhookRequestSchema>;

export const UpdateWebhookRequestSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  url: z.string().trim().url().max(1000).optional(),
  secret: z.string().trim().max(256).nullable().optional(),
  events: z.array(WebhookEventTypeSchema).min(1).max(10).optional(),
  isEnabled: z.boolean().optional(),
});
export type UpdateWebhookRequest = z.infer<typeof UpdateWebhookRequestSchema>;

export const WebhookPublicSchema = WebhookSchema;
export type WebhookPublic = z.infer<typeof WebhookPublicSchema>;

export const EnrichmentStatusResponseSchema = EnrichmentStatusSchema;
export type EnrichmentStatusResponse = z.infer<
  typeof EnrichmentStatusResponseSchema
>;

export const CodecsListResponseSchema = z.object({
  codecs: z.array(CodecSummarySchema),
});
export type CodecsListResponse = z.infer<typeof CodecsListResponseSchema>;

export const DlnaStatusResponseSchema = z.object({
  enabled: z.boolean(),
  lanOnly: z.boolean(),
  friendlyName: z.string(),
  udn: z.string(),
  deviceDescriptionUrl: z.string(),
  ssdpActive: z.boolean(),
  ssdpError: z.string().nullable(),
  advertiseHost: z.string(),
  codecSummaries: z.array(CodecSummarySchema),
});
export type DlnaStatusResponse = z.infer<typeof DlnaStatusResponseSchema>;

export const UpdateLanHttpsRequestSchema = z.object({
  enabled: z.boolean(),
});

export const UpdateDlnaSettingsRequestSchema = z.object({
  enabled: z.boolean().optional(),
  lanOnly: z.boolean().optional(),
  friendlyName: z.string().trim().min(1).max(80).optional(),
  advertiseHost: z.string().trim().max(255).optional(),
});
export type UpdateDlnaSettingsRequest = z.infer<
  typeof UpdateDlnaSettingsRequestSchema
>;

export const UpdateUserLibraryAccessRequestSchema = z.object({
  mode: UserLibraryAccessModeSchema,
  libraryIds: z.array(z.string().min(1)).max(200).optional().default([]),
});
export type UpdateUserLibraryAccessRequest = z.infer<
  typeof UpdateUserLibraryAccessRequestSchema
>;

export const UserLibraryAccessResponseSchema = z.object({
  userId: z.string().min(1),
  mode: UserLibraryAccessModeSchema,
  libraryIds: z.array(z.string().min(1)),
});
export type UserLibraryAccessResponse = z.infer<
  typeof UserLibraryAccessResponseSchema
>;
export type { UserLibraryAccessMode };

const nullableTrimmedText = (maxLen: number) =>
  z
    .string()
    .trim()
    .max(maxLen)
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();

const nullableTrimmedUrl = (maxLen = 2048) =>
  z
    .union([z.string().trim().url().max(maxLen), z.literal('')])
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional();

export const RadioStationsListQuerySchema = z.object({
  favoriteOnly: z
    .enum(['true', 'false', '1', '0'])
    .optional()
    .transform((v) =>
      v === undefined ? undefined : v === 'true' || v === '1',
    ),
  genre: z.string().trim().min(1).max(120).optional(),
  codec: RadioStreamCodecSchema.optional(),
  q: z.string().trim().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(500).optional().default(200),
  offset: z.coerce.number().int().min(0).optional().default(0),
});
export type RadioStationsListQuery = z.infer<
  typeof RadioStationsListQuerySchema
>;

export const RadioGenreSummarySchema = z.object({
  name: z.string().min(1),
  stationCount: z.number().int().nonnegative(),
});
export type RadioGenreSummary = z.infer<typeof RadioGenreSummarySchema>;

export const InternetRadioStationsListResponseSchema = z.object({
  items: z.array(InternetRadioStationSchema),
  total: z.number().int().nonnegative(),
  genres: z.array(RadioGenreSummarySchema),
});
export type InternetRadioStationsListResponse = z.infer<
  typeof InternetRadioStationsListResponseSchema
>;

export const CreateInternetRadioStationRequestSchema = z.object({
  name: z.string().trim().min(1).max(200),
  streamUrl: z.string().trim().url().max(2048),
  homepageUrl: nullableTrimmedUrl(2048),
  faviconUrl: nullableTrimmedUrl(2048),
  country: nullableTrimmedText(120),
  language: nullableTrimmedText(120),
  genre: nullableTrimmedText(120),
  codec: RadioStreamCodecSchema.optional().default('mp3'),
  bitrateKbps: z.number().int().min(0).max(20_000).nullable().optional(),
  isFavorite: z.boolean().optional().default(false),
});
export type CreateInternetRadioStationRequest = z.infer<
  typeof CreateInternetRadioStationRequestSchema
>;

export const UpdateInternetRadioStationRequestSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  streamUrl: z.string().trim().url().max(2048).optional(),
  homepageUrl: nullableTrimmedUrl(2048),
  faviconUrl: nullableTrimmedUrl(2048),
  country: nullableTrimmedText(120),
  language: nullableTrimmedText(120),
  genre: nullableTrimmedText(120),
  codec: RadioStreamCodecSchema.optional(),
  bitrateKbps: z.number().int().min(0).max(20_000).nullable().optional(),
  isFavorite: z.boolean().optional(),
});
export type UpdateInternetRadioStationRequest = z.infer<
  typeof UpdateInternetRadioStationRequestSchema
>;

export const RadioDirectorySearchQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  tag: z.string().trim().max(80).optional(),
  countryCode: z.string().trim().max(8).optional(),
  codec: RadioStreamCodecSchema.optional(),
  limit: z.coerce.number().int().min(1).max(50).optional().default(25),
});
export type RadioDirectorySearchQuery = z.infer<
  typeof RadioDirectorySearchQuerySchema
>;

export const RadioDirectoryStationSchema = z.object({
  stationUuid: z.string().min(1),
  name: z.string().min(1),
  streamUrl: z.string().url(),
  homepageUrl: z.string().url().nullable(),
  faviconUrl: z.string().url().nullable(),
  country: z.string().nullable(),
  countryCode: z.string().nullable(),
  language: z.string().nullable(),
  genre: z.string().nullable(),
  tags: z.array(z.string()),
  codec: RadioStreamCodecSchema,
  bitrateKbps: z.number().int().min(0).max(20_000).nullable(),
  votes: z.number().int().nonnegative(),
  clickCount: z.number().int().nonnegative(),
});
export type RadioDirectoryStation = z.infer<typeof RadioDirectoryStationSchema>;

export const RadioDirectorySearchResponseSchema = z.object({
  items: z.array(RadioDirectoryStationSchema),
  source: z.literal('radio-browser'),
});
export type RadioDirectorySearchResponse = z.infer<
  typeof RadioDirectorySearchResponseSchema
>;
