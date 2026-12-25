import { z } from 'zod';

export const RoleNameSchema = z.enum(['admin', 'user']);
export type RoleName = z.infer<typeof RoleNameSchema>;

export const UserLibraryAccessModeSchema = z.enum(['all', 'restricted']);
export type UserLibraryAccessMode = z.infer<typeof UserLibraryAccessModeSchema>;

export const RoleSchema = z.object({
  name: RoleNameSchema,
  description: z.string(),
  createdAt: z.string(),
});
export type Role = z.infer<typeof RoleSchema>;

export const UserSchema = z.object({
  id: z.string().min(1),
  username: z.string().min(1),
  passwordHash: z.string().min(1),
  roleName: RoleNameSchema,
  libraryAccessMode: UserLibraryAccessModeSchema.optional().default('all'),
  isActive: z.boolean(),
  failedLoginCount: z.number().int().nonnegative(),
  lockedUntil: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type User = z.infer<typeof UserSchema>;

export const SessionSchema = z.object({
  id: z.string().min(1),
  userId: z.string().min(1),
  tokenHash: z.string().min(1),
  ipAddress: z.string().nullable(),
  userAgent: z.string().nullable(),
  expiresAt: z.string(),
  revokedAt: z.string().nullable(),
  lastUsedAt: z.string(),
  createdAt: z.string(),
});
export type Session = z.infer<typeof SessionSchema>;

export const ApiKeySchema = z.object({
  id: z.string().min(1),
  userId: z.string().min(1),
  label: z.string().min(1),
  keyPrefix: z.string().min(1),
  keyHash: z.string().min(1),
  lastUsedAt: z.string().nullable(),
  revokedAt: z.string().nullable(),
  createdAt: z.string(),
});
export type ApiKey = z.infer<typeof ApiKeySchema>;

export const InvitationSchema = z.object({
  id: z.string().min(1),
  tokenHash: z.string().min(1),
  roleName: RoleNameSchema,
  createdByUserId: z.string().nullable(),
  usedByUserId: z.string().nullable(),
  expiresAt: z.string(),
  usedAt: z.string().nullable(),
  createdAt: z.string(),
});
export type Invitation = z.infer<typeof InvitationSchema>;

export const LibrarySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  rootPath: z.string().min(1),
  isEnabled: z.boolean(),
  lastScannedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Library = z.infer<typeof LibrarySchema>;

export const PublicLibrarySummarySchema = LibrarySchema.omit({
  rootPath: true,
}).extend({
  trackCount: z.number().int().nonnegative(),
  albumCount: z.number().int().nonnegative(),
});
export type PublicLibrarySummary = z.infer<typeof PublicLibrarySummarySchema>;

export const TrackMetadataStatusSchema = z.enum([
  'discovered',
  'enriched',
  'failed',
]);
export type TrackMetadataStatus = z.infer<typeof TrackMetadataStatusSchema>;

export const AlbumReleaseTypeSchema = z.enum([
  'album',
  'ep',
  'single',
  'live',
  'compilation',
  'soundtrack',
]);
export type AlbumReleaseType = z.infer<typeof AlbumReleaseTypeSchema>;

export const ArtistSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  normalizedName: z.string().min(1),
  sortName: z.string().nullable(),
  mbid: z.string().nullable(),
  bio: z.string().nullable().optional(),
  imagePath: z.string().nullable().optional(),
  imageAttribution: z.string().nullable().optional(),
  metadataLockedFields: z.array(z.string()).optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Artist = z.infer<typeof ArtistSchema>;

export const AudioQualitySchema = z.enum(['hires', 'lossless', 'lossy']);
export type AudioQuality = z.infer<typeof AudioQualitySchema>;

/** Uncompressed or reversibly packed containers behind other codec names. */
const LOSSLESS_CONTAINERS: ReadonlySet<string> = new Set([
  'ALAC',
  'APE',
  'AIFF',
  'WAVPACK',
]);
const DSD_CONTAINERS: ReadonlySet<string> = new Set(['DSF', 'DFF', 'DSD']);

/** Hi-Res means more than a CD holds: 24 bit, at least 88.2 kHz, or DSD. */
export function resolveAudioQuality(source: {
  codec?: string | null | undefined;
  container?: string | null | undefined;
  bitsPerSample?: number | null | undefined;
  sampleRateHz?: number | null | undefined;
}): AudioQuality {
  const codec = (source.codec ?? '').toLowerCase();
  const container = (source.container ?? '').toUpperCase();
  if (DSD_CONTAINERS.has(container)) return 'hires';
  if (
    codec !== 'flac' &&
    codec !== 'wav' &&
    !LOSSLESS_CONTAINERS.has(container)
  ) {
    return 'lossy';
  }
  return (source.bitsPerSample ?? 0) >= 24 ||
    (source.sampleRateHz ?? 0) >= 88_200
    ? 'hires'
    : 'lossless';
}

const QUALITY_ORDER = AudioQualitySchema.options;

/** An album is only as good as its weakest track; `null` without tracks. */
export function lowestAudioQuality(
  qualities: Iterable<AudioQuality>,
): AudioQuality | null {
  let lowest = -1;
  for (const quality of qualities) {
    lowest = Math.max(lowest, QUALITY_ORDER.indexOf(quality));
  }
  return QUALITY_ORDER[lowest] ?? null;
}

export const AlbumSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  normalizedTitle: z.string().min(1),
  sortTitle: z.string().nullable(),
  albumArtistId: z.string().nullable(),
  releaseYear: z.number().int().nullable(),
  isCompilation: z.boolean(),
  releaseType: AlbumReleaseTypeSchema.optional(),
  mbid: z.string().nullable(),
  mbReleaseGroupId: z.string().nullable(),
  coverArtPath: z.string().nullable(),
  replaygainAlbumGain: z.number().nullable(),
  replaygainAlbumPeak: z.number().nullable(),
  /** Quality of the weakest track; missing on older servers. */
  quality: AudioQualitySchema.nullable().optional(),
  metadataLockedFields: z.array(z.string()).optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Album = z.infer<typeof AlbumSchema>;

export const TrackArtistRoleSchema = z.enum([
  'main',
  'featured',
  'composer',
  'remixer',
]);
export type TrackArtistRole = z.infer<typeof TrackArtistRoleSchema>;

export const TrackArtistCreditSchema = z.object({
  artistId: z.string().min(1),
  artistName: z.string().min(1),
  role: TrackArtistRoleSchema,
  position: z.number().int().nonnegative(),
});
export type TrackArtistCredit = z.infer<typeof TrackArtistCreditSchema>;

export const AlbumArtistCreditSchema = z.object({
  artistId: z.string().min(1),
  artistName: z.string().min(1),
  position: z.number().int().nonnegative(),
});
export type AlbumArtistCredit = z.infer<typeof AlbumArtistCreditSchema>;

export const AudioCodecSchema = z.enum([
  'flac',
  'mp3',
  'aac',
  'vorbis',
  'opus',
  'wav',
]);
export type AudioCodec = z.infer<typeof AudioCodecSchema>;

export const TrackSchema = z.object({
  id: z.string().min(1),
  libraryId: z.string().min(1),
  albumId: z.string().nullable(),
  primaryArtistId: z.string().nullable(),
  artistName: z.string().nullable().optional(),
  albumTitle: z.string().nullable().optional(),
  title: z.string().min(1),
  trackNumber: z.number().int().nullable(),
  discNumber: z.number().int().min(1),
  durationMs: z.number().int().nonnegative(),
  filePath: z.string().min(1),
  fileSizeBytes: z.number().int().nonnegative(),
  fileMtimeMs: z.number().int().nonnegative(),
  fileHashSha256: z.string().min(1),
  codec: AudioCodecSchema,
  container: z.string().min(1),
  bitrateKbps: z.number().int().nullable(),
  sampleRateHz: z.number().int().nullable(),
  channels: z.number().int().nullable(),
  bitsPerSample: z.number().int().nullable(),
  mbid: z.string().nullable(),
  mbReleaseTrackId: z.string().nullable(),
  replaygainTrackGain: z.number().nullable(),
  replaygainTrackPeak: z.number().nullable(),
  replaygainAlbumGain: z.number().nullable(),
  replaygainAlbumPeak: z.number().nullable(),
  rawTags: z.record(z.string(), z.unknown()),
  coverArtPath: z.string().nullable(),
  metadataStatus: TrackMetadataStatusSchema.optional(),
  metadataError: z.string().nullable().optional(),
  metadataLockedFields: z.array(z.string()).optional(),
  waveformPeaks: z.array(z.number()).optional(),
  isDjRemix: z.boolean().optional(),
  setTag: z.string().nullable().optional(),
  deletedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Track = z.infer<typeof TrackSchema>;

export const GenreSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
});
export type Genre = z.infer<typeof GenreSchema>;

export const PlaylistSchema = z.object({
  id: z.string().min(1),
  ownerUserId: z.string().min(1),
  name: z.string().min(1),
  description: z.string().nullable(),
  isPublic: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Playlist = z.infer<typeof PlaylistSchema>;

export const PlaylistTrackEntrySchema = z.object({
  id: z.string().min(1),
  playlistId: z.string().min(1),
  trackId: z.string().min(1),
  position: z.number().int().nonnegative(),
  addedAt: z.string(),
});
export type PlaylistTrackEntry = z.infer<typeof PlaylistTrackEntrySchema>;

export const FavoriteEntityTypeSchema = z.enum(['track', 'album', 'artist']);
export type FavoriteEntityType = z.infer<typeof FavoriteEntityTypeSchema>;

export const FavoriteSchema = z.object({
  id: z.string().min(1),
  userId: z.string().min(1),
  entityType: FavoriteEntityTypeSchema,
  trackId: z.string().nullable(),
  albumId: z.string().nullable(),
  artistId: z.string().nullable(),
  createdAt: z.string(),
});
export type Favorite = z.infer<typeof FavoriteSchema>;

export const PlayHistoryEntrySchema = z.object({
  id: z.string().min(1),
  userId: z.string().min(1),
  trackId: z.string().min(1),
  playedAt: z.string(),
  completed: z.boolean(),
  positionMs: z.number().int().nonnegative(),
  clientName: z.string().nullable(),
});
export type PlayHistoryEntry = z.infer<typeof PlayHistoryEntrySchema>;

export const ScanRunStatusSchema = z.enum([
  'running',
  'completed',
  'failed',
  'cancelled',
]);
export type ScanRunStatus = z.infer<typeof ScanRunStatusSchema>;

export const ScanFileErrorSchema = z.object({
  filePath: z.string(),
  error: z.string(),
});
export type ScanFileError = z.infer<typeof ScanFileErrorSchema>;

export const ScanRunSchema = z.object({
  id: z.string().min(1),
  libraryId: z.string().min(1),
  triggeredByUserId: z.string().nullable(),
  status: ScanRunStatusSchema,
  filesScanned: z.number().int().nonnegative(),
  tracksAdded: z.number().int().nonnegative(),
  tracksUpdated: z.number().int().nonnegative(),
  tracksMoved: z.number().int().nonnegative(),
  tracksSoftDeleted: z.number().int().nonnegative(),
  errorCount: z.number().int().nonnegative(),
  errors: z.array(ScanFileErrorSchema),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
});
export type ScanRun = z.infer<typeof ScanRunSchema>;

export const SettingSchema = z.object({
  key: z.string().min(1),
  value: z.unknown(),
  updatedByUserId: z.string().nullable(),
  updatedAt: z.string(),
});
export type Setting = z.infer<typeof SettingSchema>;

export const AuditLogEntrySchema = z.object({
  id: z.string().min(1),
  actorUserId: z.string().nullable(),
  action: z.string().min(1),
  targetType: z.string().nullable(),
  targetId: z.string().nullable(),
  ipAddress: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  createdAt: z.string(),
});
export type AuditLogEntry = z.infer<typeof AuditLogEntrySchema>;

export const MusicalKeySchema = z.enum([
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
]);
export type MusicalKey = z.infer<typeof MusicalKeySchema>;

export const MusicalScaleSchema = z.enum(['major', 'minor']);
export type MusicalScale = z.infer<typeof MusicalScaleSchema>;

export const AudioFeatureAnalysisStatusSchema = z.enum([
  'pending',
  'running',
  'completed',
  'failed',
]);
export type AudioFeatureAnalysisStatus = z.infer<
  typeof AudioFeatureAnalysisStatusSchema
>;

/**
 * Transition points for DJ-style Automix. Tail times count back from the end of
 * the file (`outroLeadSec` = outro starts this many seconds before the end).
 */
export const TrackMixPointsSchema = z.object({
  /** Music starts here (leading silence skipped). */
  introSec: z.number().min(0),
  /** The outro (falling level) starts this many seconds before the file end. */
  outroLeadSec: z.number().min(0),
  /** Audible music ends this many seconds before the file end (trailing silence). */
  endLeadSec: z.number().min(0),
  /** First beat at or after the intro, from the file start; null without a clear pulse. */
  firstBeatSec: z.number().min(0).nullable(),
  /** A beat near the end, in seconds before the file end; null without a clear pulse. */
  tailBeatLeadSec: z.number().min(0).nullable(),
});
export type TrackMixPoints = z.infer<typeof TrackMixPointsSchema>;

export const TrackAudioFeaturesSchema = z.object({
  trackId: z.string().min(1),
  fileHashSha256: z.string().min(1),
  status: AudioFeatureAnalysisStatusSchema,
  analyzerBackend: z.string().min(1),
  bpm: z.number().nullable(),
  musicalKey: MusicalKeySchema.nullable(),
  musicalScale: MusicalScaleSchema.nullable(),
  keyStrength: z.number().min(0).max(1).nullable(),
  loudnessLufs: z.number().nullable(),
  dynamicRangeDb: z.number().nullable(),
  danceability: z.number().min(0).max(1).nullable(),
  energy: z.number().min(0).max(1).nullable(),
  valence: z.number().min(0).max(1).nullable(),
  acousticness: z.number().min(0).max(1).nullable(),
  spectralCentroidHz: z.number().nullable(),
  spectralCutoffHz: z.number().nullable().optional(),
  isUpsampledSuspect: z.boolean().optional(),
  embedding: z.array(z.number()),
  /** null until the transition points were measured. */
  mix: TrackMixPointsSchema.nullable(),
  errorMessage: z.string().nullable(),
  analyzedAt: z.string().nullable(),
  updatedAt: z.string(),
});
export type TrackAudioFeatures = z.infer<typeof TrackAudioFeaturesSchema>;

export const UserTrackRatingSchema = z.object({
  userId: z.string().min(1),
  trackId: z.string().min(1),
  rating: z.number().int().min(1).max(5),
  updatedAt: z.string(),
});
export type UserTrackRating = z.infer<typeof UserTrackRatingSchema>;

export const SmartPlaylistNumericOperatorSchema = z.enum([
  'eq',
  'neq',
  'gt',
  'gte',
  'lt',
  'lte',
  'between',
]);
export type SmartPlaylistNumericOperator = z.infer<
  typeof SmartPlaylistNumericOperatorSchema
>;

export const SmartPlaylistStringOperatorSchema = z.enum([
  'is',
  'is_not',
  'contains',
]);
export type SmartPlaylistStringOperator = z.infer<
  typeof SmartPlaylistStringOperatorSchema
>;

export const SmartPlaylistRecencyOperatorSchema = z.enum([
  'within_days',
  'older_than_days',
]);
export type SmartPlaylistRecencyOperator = z.infer<
  typeof SmartPlaylistRecencyOperatorSchema
>;

export const SmartPlaylistKeyOperatorSchema = z.enum(['is', 'is_not']);
export type SmartPlaylistKeyOperator = z.infer<
  typeof SmartPlaylistKeyOperatorSchema
>;

export const SmartPlaylistConditionSchema = z.discriminatedUnion('field', [
  z.object({
    field: z.literal('genre'),
    operator: SmartPlaylistStringOperatorSchema,
    value: z.string().trim().min(1).max(120),
  }),
  z.object({
    field: z.literal('year'),
    operator: SmartPlaylistNumericOperatorSchema,
    value: z.number().int().min(1800).max(2100),
    valueTo: z.number().int().min(1800).max(2100).optional(),
  }),
  z.object({
    field: z.literal('rating'),
    operator: SmartPlaylistNumericOperatorSchema,
    value: z.number().int().min(0).max(5),
    valueTo: z.number().int().min(0).max(5).optional(),
  }),
  z.object({
    field: z.literal('playCount'),
    operator: SmartPlaylistNumericOperatorSchema,
    value: z.number().int().nonnegative(),
    valueTo: z.number().int().nonnegative().optional(),
  }),
  z.object({
    field: z.literal('recentlyAddedDays'),
    operator: SmartPlaylistRecencyOperatorSchema,
    value: z.number().int().min(1).max(36500),
  }),
  z.object({
    field: z.literal('isFavorite'),
    operator: z.literal('eq'),
    value: z.boolean(),
  }),
  z.object({
    field: z.literal('bpm'),
    operator: SmartPlaylistNumericOperatorSchema,
    value: z.number().min(20).max(300),
    valueTo: z.number().min(20).max(300).optional(),
  }),
  z.object({
    field: z.literal('musicalKey'),
    operator: SmartPlaylistKeyOperatorSchema,
    value: MusicalKeySchema,
  }),
  z.object({
    field: z.literal('musicalScale'),
    operator: z.literal('is'),
    value: MusicalScaleSchema,
  }),
  z.object({
    field: z.literal('loudnessLufs'),
    operator: SmartPlaylistNumericOperatorSchema,
    value: z.number().min(-70).max(10),
    valueTo: z.number().min(-70).max(10).optional(),
  }),
  z.object({
    field: z.literal('danceability'),
    operator: SmartPlaylistNumericOperatorSchema,
    value: z.number().min(0).max(1),
    valueTo: z.number().min(0).max(1).optional(),
  }),
  z.object({
    field: z.literal('energy'),
    operator: SmartPlaylistNumericOperatorSchema,
    value: z.number().min(0).max(1),
    valueTo: z.number().min(0).max(1).optional(),
  }),
  z.object({
    field: z.literal('valence'),
    operator: SmartPlaylistNumericOperatorSchema,
    value: z.number().min(0).max(1),
    valueTo: z.number().min(0).max(1).optional(),
  }),
  z.object({
    field: z.literal('acousticness'),
    operator: SmartPlaylistNumericOperatorSchema,
    value: z.number().min(0).max(1),
    valueTo: z.number().min(0).max(1).optional(),
  }),
]);
export type SmartPlaylistCondition = z.infer<
  typeof SmartPlaylistConditionSchema
>;
export type SmartPlaylistConditionField = SmartPlaylistCondition['field'];

export const SmartPlaylistSortBySchema = z.enum([
  'recently_added',
  'play_count_desc',
  'rating_desc',
  'year_desc',
  'bpm_asc',
  'bpm_desc',
  'energy_desc',
  'danceability_desc',
  'title_asc',
]);
export type SmartPlaylistSortBy = z.infer<typeof SmartPlaylistSortBySchema>;

export const SmartPlaylistRulesSchema = z.object({
  version: z.literal(1).default(1),
  match: z.enum(['all', 'any']).default('all'),
  conditions: z.array(SmartPlaylistConditionSchema).min(1).max(25),
  sortBy: SmartPlaylistSortBySchema.default('recently_added'),
  limit: z.number().int().min(1).max(200).default(50),
});
export type SmartPlaylistRules = z.infer<typeof SmartPlaylistRulesSchema>;

export const SmartPlaylistSchema = z.object({
  id: z.string().min(1),
  ownerUserId: z.string().min(1),
  name: z.string().min(1),
  description: z.string().nullable(),
  isPublic: z.boolean(),
  rules: SmartPlaylistRulesSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type SmartPlaylist = z.infer<typeof SmartPlaylistSchema>;

export const AiRankedLibraryQuerySchema = z.object({
  genres: z.array(z.string().trim().min(1).max(80)).max(10).default([]),
  withoutGenres: z.array(z.string().trim().min(1).max(80)).max(10).default([]),
  artistNames: z.array(z.string().trim().min(1).max(120)).max(10).default([]),
  searchTerms: z.array(z.string().trim().min(1).max(80)).max(10).default([]),
  yearFrom: z.number().int().min(1800).max(2100).nullable().optional(),
  yearTo: z.number().int().min(1800).max(2100).nullable().optional(),
  minRating: z.number().int().min(1).max(5).nullable().optional(),
  onlyFavorites: z.boolean().optional().default(false),
  targetBpm: z.number().min(20).max(300).nullable().optional(),
  targetEnergy: z.number().min(0).max(1).nullable().optional(),
  targetDanceability: z.number().min(0).max(1).nullable().optional(),
  targetValence: z.number().min(0).max(1).nullable().optional(),
  targetAcousticness: z.number().min(0).max(1).nullable().optional(),
  musicalKey: MusicalKeySchema.nullable().optional(),
  musicalScale: MusicalScaleSchema.nullable().optional(),
  sortBy: SmartPlaylistSortBySchema.default('recently_added'),
  limit: z.number().int().min(1).max(200).default(25),
});
export type AiRankedLibraryQuery = z.infer<typeof AiRankedLibraryQuerySchema>;

export const AiPlaylistStrategySchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('smart_rules'),
    rules: SmartPlaylistRulesSchema,
  }),
  z.object({
    kind: z.literal('ranked_query'),
    query: AiRankedLibraryQuerySchema,
  }),
]);
export type AiPlaylistStrategy = z.infer<typeof AiPlaylistStrategySchema>;

export const AiPlaylistTranslationSchema = z.object({
  name: z.string().trim().min(1).max(120),
  explanation: z.string().trim().min(1).max(500),
  strategy: AiPlaylistStrategySchema,
});
export type AiPlaylistTranslation = z.infer<typeof AiPlaylistTranslationSchema>;

export const LyricsSourceSchema = z.enum([
  'embedded',
  'sidecar',
  'lrclib',
  'none',
]);
export type LyricsSource = z.infer<typeof LyricsSourceSchema>;

export const LyricsLineSchema = z.object({
  timeMs: z.number().int().nonnegative(),
  text: z.string(),
});
export type LyricsLine = z.infer<typeof LyricsLineSchema>;

export const TrackLyricsSchema = z.object({
  trackId: z.string().min(1),
  source: LyricsSourceSchema,
  isSynced: z.boolean(),
  instrumental: z.boolean(),
  rawLyrics: z.string().nullable(),
  lines: z.array(LyricsLineSchema),
  fetchedAt: z.string(),
  /** Plain text for now; `refresh=true` searches for a synced version. */
  searchPending: z.boolean().optional(),
});
export type TrackLyrics = z.infer<typeof TrackLyricsSchema>;

export const ScrobbleJobStatusSchema = z.enum(['pending', 'sent', 'failed']);
export type ScrobbleJobStatus = z.infer<typeof ScrobbleJobStatusSchema>;

export const UserScrobbleSettingsSchema = z.object({
  userId: z.string().min(1),
  listenbrainzEnabled: z.boolean(),
  hasToken: z.boolean(),
  listenbrainzBaseUrl: z.string().min(1),
  lastScrobbledAt: z.string().nullable(),
  lastError: z.string().nullable(),
  updatedAt: z.string(),
});
export type UserScrobbleSettings = z.infer<typeof UserScrobbleSettingsSchema>;

export const ScrobbleQueueItemSchema = z.object({
  id: z.string().min(1),
  userId: z.string().min(1),
  trackId: z.string().min(1),
  trackTitle: z.string(),
  artistName: z.string(),
  albumTitle: z.string(),
  listenedAtSec: z.number().int().nonnegative(),
  status: ScrobbleJobStatusSchema,
  attemptCount: z.number().int().nonnegative(),
  nextAttemptAt: z.string(),
  lastError: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ScrobbleQueueItem = z.infer<typeof ScrobbleQueueItemSchema>;

export const StatsRangeSchema = z.enum(['7d', '30d', '90d', '365d', 'all']);
export type StatsRange = z.infer<typeof StatsRangeSchema>;

export const JamRoleSchema = z.enum(['host', 'listener']);
export type JamRole = z.infer<typeof JamRoleSchema>;

export const JamSessionStatusSchema = z.enum(['active', 'closed']);
export type JamSessionStatus = z.infer<typeof JamSessionStatusSchema>;

export const JamSuggestionStatusSchema = z.enum([
  'pending',
  'accepted',
  'rejected',
]);
export type JamSuggestionStatus = z.infer<typeof JamSuggestionStatusSchema>;

export const JamParticipantSchema = z.object({
  sessionId: z.string().min(1),
  userId: z.string().min(1),
  username: z.string().min(1),
  role: JamRoleSchema,
  connected: z.boolean(),
  joinedAt: z.string(),
  lastSeenAt: z.string(),
});
export type JamParticipant = z.infer<typeof JamParticipantSchema>;

export const JamSuggestionSchema = z.object({
  id: z.string().min(1),
  sessionId: z.string().min(1),
  userId: z.string().min(1),
  username: z.string().min(1),
  trackId: z.string().min(1),
  track: TrackSchema,
  note: z.string().nullable(),
  status: JamSuggestionStatusSchema,
  createdAt: z.string(),
  resolvedAt: z.string().nullable(),
});
export type JamSuggestion = z.infer<typeof JamSuggestionSchema>;

/** Was mit Wünschen passiert: direkt dran, Host entscheidet, alle stimmen ab. */
export const PartyQueueModeSchema = z.enum(['direct', 'approval', 'vote']);
export type PartyQueueMode = z.infer<typeof PartyQueueModeSchema>;

export const PartyPermissionsSchema = z.object({
  partyModeEnabled: z.boolean().default(true),
  guestAccessEnabled: z.boolean().default(true),
  queueMode: PartyQueueModeSchema.default('vote'),
  maxTracksPerGuest: z.number().int().min(1).max(100).default(5),
  cooldownSeconds: z.number().int().min(0).max(3600).default(60),
  allowGuestPlayPause: z.boolean().default(false),
  allowGuestSkip: z.boolean().default(false),
  allowGuestRemoveTrack: z.boolean().default(false),
  sessionTimeoutMinutes: z.number().int().min(0).max(1440).default(240),
});
export type PartyPermissions = z.infer<typeof PartyPermissionsSchema>;

export const DEFAULT_PARTY_PERMISSIONS: PartyPermissions = {
  partyModeEnabled: true,
  guestAccessEnabled: true,
  queueMode: 'vote',
  maxTracksPerGuest: 5,
  cooldownSeconds: 60,
  allowGuestPlayPause: false,
  allowGuestSkip: false,
  allowGuestRemoveTrack: false,
  sessionTimeoutMinutes: 240,
};

export const PartyGuestEntrySchema = z.object({
  guestId: z.string().min(1),
  nickname: z.string().min(1).max(40),
  tracksAddedCount: z.number().int().nonnegative(),
  lastActionAtMs: z.number().int().nonnegative().nullable(),
  isBlocked: z.boolean().default(false),
  joinedAt: z.string(),
});
export type PartyGuestEntry = z.infer<typeof PartyGuestEntrySchema>;

/** Stimmen für einen kommenden Titel, in der Reihenfolge der Abgabe. */
export const JamTrackVotesSchema = z.object({
  trackId: z.string().min(1),
  voters: z.array(
    z.object({
      /** `u-<Konto>` oder `g-<Gast>` */
      key: z.string().min(1),
      name: z.string().min(1),
    }),
  ),
});
export type JamTrackVotes = z.infer<typeof JamTrackVotesSchema>;

export const PARTY_REACTIONS = ['❤️', '🔥', '🎉', '🙌', '😂', '🤩'] as const;
export const PartyReactionSchema = z.enum(PARTY_REACTIONS);
export type PartyReaction = z.infer<typeof PartyReactionSchema>;

export const JamSessionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  hostUserId: z.string().min(1),
  hostUsername: z.string().min(1),
  inviteCode: z.string().min(1),
  status: JamSessionStatusSchema,
  currentTrackId: z.string().nullable(),
  currentTrack: TrackSchema.nullable(),
  queueTrackIds: z.array(z.string().min(1)),
  queueTracks: z.array(TrackSchema),
  currentIndex: z.number().int().nonnegative(),
  isPlaying: z.boolean(),
  basePositionMs: z.number().int().nonnegative(),
  anchorServerTimeMs: z.number().int().nonnegative(),
  currentPositionMs: z.number().int().nonnegative(),
  serverTimeMs: z.number().int().nonnegative(),
  playbackRate: z.number().min(0.25).max(4),
  revision: z.number().int().nonnegative(),
  invitedUserIds: z.array(z.string().min(1)),
  participants: z.array(JamParticipantSchema),
  suggestions: z.array(JamSuggestionSchema),
  votes: z.array(JamTrackVotesSchema),
  partyPermissions: PartyPermissionsSchema.optional(),
  partyGuests: z.array(PartyGuestEntrySchema).optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type JamSession = z.infer<typeof JamSessionSchema>;

export interface JamPlaybackClockInput {
  isPlaying: boolean;
  basePositionMs: number;
  anchorServerTimeMs: number;
  playbackRate: number;
  trackDurationMs?: number | null | undefined;
}

export function computeAuthoritativeJamPositionMs(
  clock: JamPlaybackClockInput,
  nowMs: number,
): number {
  const safeBase = Math.max(0, Math.round(clock.basePositionMs));
  const maxDuration =
    typeof clock.trackDurationMs === 'number' && clock.trackDurationMs > 0
      ? Math.round(clock.trackDurationMs)
      : null;

  if (!clock.isPlaying) {
    return maxDuration !== null ? Math.min(safeBase, maxDuration) : safeBase;
  }

  const rate =
    Number.isFinite(clock.playbackRate) && clock.playbackRate > 0
      ? clock.playbackRate
      : 1;
  const elapsedMs = Math.max(0, nowMs - clock.anchorServerTimeMs);
  const rawPositionMs = Math.round(safeBase + elapsedMs * rate);
  return maxDuration !== null
    ? Math.min(rawPositionMs, maxDuration)
    : rawPositionMs;
}

export type JamDriftAction = 'none' | 'soft_seek' | 'hard_seek';

export interface JamDriftCorrectionResult {
  action: JamDriftAction;
  expectedPositionMs: number;
  driftMs: number;
  absDriftMs: number;
}

export function calculateJamDriftCorrection(params: {
  localPositionMs: number;
  serverPositionMs: number;
  elapsedSinceReceiptMs: number;
  isPlaying: boolean;
  playbackRate?: number | undefined;
  trackDurationMs?: number | null | undefined;
  softThresholdMs?: number | undefined;
  hardThresholdMs?: number | undefined;
}): JamDriftCorrectionResult {
  const rate =
    typeof params.playbackRate === 'number' && params.playbackRate > 0
      ? params.playbackRate
      : 1;
  const elapsed = Math.max(0, params.elapsedSinceReceiptMs);
  const rawExpected = params.isPlaying
    ? Math.round(params.serverPositionMs + elapsed * rate)
    : Math.round(params.serverPositionMs);
  const expectedPositionMs =
    typeof params.trackDurationMs === 'number' && params.trackDurationMs > 0
      ? Math.min(Math.max(0, rawExpected), Math.round(params.trackDurationMs))
      : Math.max(0, rawExpected);

  const driftMs = Math.round(params.localPositionMs - expectedPositionMs);
  const absDriftMs = Math.abs(driftMs);
  const softThreshold = params.softThresholdMs ?? 250;
  const hardThreshold = params.hardThresholdMs ?? 1200;

  let action: JamDriftAction = 'none';
  if (absDriftMs > hardThreshold) {
    action = 'hard_seek';
  } else if (absDriftMs >= softThreshold) {
    action = 'soft_seek';
  }

  return {
    action,
    expectedPositionMs,
    driftMs,
    absDriftMs,
  };
}

export const CollectionEntityTypeSchema = z.enum(['album', 'artist', 'track']);
export type CollectionEntityType = z.infer<typeof CollectionEntityTypeSchema>;

export const CollectionSchema = z.object({
  id: z.string().min(1),
  ownerUserId: z.string().min(1),
  name: z.string().min(1),
  description: z.string().nullable(),
  coverArtPath: z.string().nullable(),
  isPublic: z.boolean(),
  itemCount: z.number().int().nonnegative().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Collection = z.infer<typeof CollectionSchema>;

export const CollectionItemSchema = z.object({
  id: z.string().min(1),
  collectionId: z.string().min(1),
  entityType: CollectionEntityTypeSchema,
  albumId: z.string().nullable(),
  artistId: z.string().nullable(),
  trackId: z.string().nullable(),
  position: z.number().int().nonnegative(),
  addedAt: z.string(),
});
export type CollectionItem = z.infer<typeof CollectionItemSchema>;

export const WebhookEventTypeSchema = z.enum([
  'track.play',
  'track.scrobble',
  'scan.completed',
]);
export type WebhookEventType = z.infer<typeof WebhookEventTypeSchema>;

export const WebhookSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  url: z.string().min(1),
  hasSecret: z.boolean(),
  events: z.array(WebhookEventTypeSchema),
  isEnabled: z.boolean(),
  lastStatusCode: z.number().int().nullable(),
  lastError: z.string().nullable(),
  lastDeliveredAt: z.string().nullable(),
  createdByUserId: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Webhook = z.infer<typeof WebhookSchema>;

/** What a background job works on; it decides how the UI names the job. */
export const JobKindSchema = z.enum([
  'new',
  'covers',
  'tags',
  'albums',
  'portraits',
  'analysis',
]);
export type JobKind = z.infer<typeof JobKindSchema>;

/** Progress of one run. `total` may grow while new music arrives. */
export const JobProgressSchema = z.object({
  kind: JobKindSchema,
  done: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  elapsedMs: z.number().int().nonnegative(),
});
export type JobProgress = z.infer<typeof JobProgressSchema>;

export const EnrichmentStatusSchema = z.object({
  running: z.boolean(),
  discoveredCount: z.number().int().nonnegative(),
  enrichedCount: z.number().int().nonnegative(),
  failedCount: z.number().int().nonnegative(),
  totalActiveTracks: z.number().int().nonnegative(),
  currentTrackId: z.string().nullable(),
  currentTrackTitle: z.string().nullable(),
  /** `null` while nothing runs; missing on older servers. */
  progress: JobProgressSchema.nullable().optional(),
  /** Albums whose whole track list was confirmed; `problem` if it stopped. */
  albums: z
    .object({
      matched: z.number().int().nonnegative(),
      total: z.number().int().nonnegative(),
      problem: z.string().nullable(),
    })
    .optional(),
});
export type EnrichmentStatus = z.infer<typeof EnrichmentStatusSchema>;

export const CodecSummarySchema = z.object({
  codec: AudioCodecSchema,
  label: z.string().min(1),
  trackCount: z.number().int().nonnegative(),
  albumCount: z.number().int().nonnegative(),
});
export type CodecSummary = z.infer<typeof CodecSummarySchema>;

export const RadioStreamCodecSchema = z.enum([
  'mp3',
  'aac',
  'flac',
  'ogg',
  'opus',
  'unknown',
]);
export type RadioStreamCodec = z.infer<typeof RadioStreamCodecSchema>;

export const InternetRadioStationSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(200),
  streamUrl: z.string().url().max(2048),
  homepageUrl: z.string().url().max(2048).nullable(),
  faviconUrl: z.string().url().max(2048).nullable(),
  country: z.string().max(120).nullable(),
  language: z.string().max(120).nullable(),
  genre: z.string().max(120).nullable(),
  codec: RadioStreamCodecSchema,
  bitrateKbps: z.number().int().min(0).max(20_000).nullable(),
  isFavorite: z.boolean(),
  createdByUserId: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type InternetRadioStation = z.infer<typeof InternetRadioStationSchema>;

export const VARIOUS_ARTISTS = 'Various Artists';
/** Der Sammelkünstler für Sampler bei MusicBrainz. */
export const VARIOUS_ARTISTS_MBID = '89ad4ac3-39f7-470e-963a-56509c546377';

/** „VA“, „Verschiedene Interpreten“ und Ähnliches meinen einen Sampler. */
export function isVariousArtists(name: string): boolean {
  return /^(?:v\.?\s?a\.?|various(?: artists?)?|varios(?: artistas)?|verschiedene(?: (?:interpreten|künstler))?|diverse(?: (?:interpreten|künstler))?|artistes divers)$/iu.test(
    name.normalize('NFC').trim(),
  );
}

export function normalizeCatalogKey(value: string): string {
  return value.normalize('NFC').trim().toLocaleLowerCase('en-US');
}
