import crypto from 'node:crypto';
import {
  type Album,
  type AlbumReleaseType,
  type ApiKey,
  type Artist,
  type AudioCodec,
  type AudioFeatureAnalysisStatus,
  type AudioQualityFilter,
  type AuditLogEntry,
  type CatalogSortBy,
  type Collection,
  type CollectionEntityType,
  type CollectionItem,
  type Favorite,
  type FavoriteEntityType,
  type Invitation,
  type Library,
  type MusicalKey,
  type MusicalScale,
  type PlayHistoryEntry,
  type Playlist,
  type PlaylistTrackEntry,
  type RoleName,
  type ScanFileError,
  ScanFileErrorSchema,
  type ScanRun,
  type ScanRunStatus,
  type Session,
  type Setting,
  type Track,
  type TrackMixPoints,
  type TrackArtistRole,
  type TrackAudioFeatures,
  type TrackMetadataStatus,
  type TrackPlaybackProgress,
  type User,
  type UserLibraryAccessMode,
  type Webhook,
  type WebhookEventType,
} from '@sonora/core';
import { z } from 'zod';
import type { SqliteDatabase } from '../index.js';

export function nowIso(): string {
  return new Date().toISOString();
}

export function generateId(): string {
  return crypto.randomUUID();
}

const ScanErrorsArraySchema = z.array(ScanFileErrorSchema);

export function parseJsonObject(raw: string): Record<string, unknown> {
  if (!raw || raw === '{}') {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      !Array.isArray(parsed)
    ) {
      return parsed as Record<string, unknown>;
    }
    return {};
  } catch {
    return {};
  }
}

export function parseStringArrayJson(raw: string): string[] {
  if (!raw || raw === '[]') {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      Array.isArray(parsed) &&
      parsed.every((item) => typeof item === 'string')
    ) {
      return parsed;
    }
    return [];
  } catch {
    return [];
  }
}

export function parseScanErrors(raw: string): ScanFileError[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    const result = ScanErrorsArraySchema.safeParse(parsed);
    return result.success ? result.data : [];
  } catch {
    return [];
  }
}

export interface RoleRow {
  name: RoleName;
  description: string;
  created_at: string;
}

export interface UserRow {
  id: string;
  username: string;
  password_hash: string;
  role_name: RoleName;
  library_access_mode?: UserLibraryAccessMode;
  is_active: number;
  failed_login_count: number;
  locked_until: string | null;
  created_at: string;
  updated_at: string;
}

export interface SessionRow {
  id: string;
  user_id: string;
  token_hash: string;
  ip_address: string | null;
  user_agent: string | null;
  expires_at: string;
  revoked_at: string | null;
  last_used_at: string;
  created_at: string;
}

export interface ApiKeyRow {
  id: string;
  user_id: string;
  label: string;
  key_prefix: string;
  key_hash: string;
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

export interface InvitationRow {
  id: string;
  token_hash: string;
  role_name: RoleName;
  created_by_user_id: string | null;
  used_by_user_id: string | null;
  expires_at: string;
  used_at: string | null;
  created_at: string;
}

export interface LibraryRow {
  id: string;
  name: string;
  root_path: string;
  is_enabled: number;
  last_scanned_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ArtistRow {
  id: string;
  name: string;
  normalized_name: string;
  sort_name: string | null;
  mbid: string | null;
  bio: string | null;
  image_path: string | null;
  image_attribution?: string | null;
  metadata_locked_fields_json: string;
  created_at: string;
  updated_at: string;
}

export interface AlbumRow {
  id: string;
  title: string;
  normalized_title: string;
  sort_title: string | null;
  album_artist_id: string | null;
  release_year: number | null;
  is_compilation: number;
  release_type: AlbumReleaseType;
  mbid: string | null;
  mb_release_group_id: string | null;
  cover_art_path: string | null;
  replaygain_album_gain: number | null;
  replaygain_album_peak: number | null;
  matched_at?: string | null;
  metadata_locked_fields_json: string;
  created_at: string;
  updated_at: string;
}

export interface TrackRow {
  id: string;
  library_id: string;
  album_id: string | null;
  primary_artist_id: string | null;
  title: string;
  track_number: number | null;
  disc_number: number;
  duration_ms: number;
  file_path: string;
  file_size_bytes: number;
  file_mtime_ms: number;
  file_hash_sha256: string;
  codec: AudioCodec;
  container: string;
  bitrate_kbps: number | null;
  sample_rate_hz: number | null;
  channels: number | null;
  bits_per_sample: number | null;
  mbid: string | null;
  mb_release_track_id: string | null;
  replaygain_track_gain: number | null;
  replaygain_track_peak: number | null;
  replaygain_album_gain: number | null;
  replaygain_album_peak: number | null;
  raw_tags_json: string;
  cover_art_path: string | null;
  metadata_status: TrackMetadataStatus;
  metadata_error: string | null;
  metadata_locked_fields_json: string;
  waveform_peaks_json: string;
  is_dj_remix?: number;
  set_tag?: string | null;
  artist_name?: string | null;
  album_title?: string | null;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface PlaylistRow {
  id: string;
  owner_user_id: string;
  name: string;
  description: string | null;
  is_public: number;
  created_at: string;
  updated_at: string;
}

export interface PlaylistTrackRow {
  id: string;
  playlist_id: string;
  track_id: string;
  position: number;
  added_at: string;
}

export interface FavoriteRow {
  id: string;
  user_id: string;
  entity_type: FavoriteEntityType;
  track_id: string | null;
  album_id: string | null;
  artist_id: string | null;
  created_at: string;
}

export interface PlayHistoryRow {
  id: string;
  user_id: string;
  track_id: string;
  played_at: string;
  completed: number;
  position_ms: number;
  client_name: string | null;
}

export interface ScanRunRow {
  id: string;
  library_id: string;
  triggered_by_user_id: string | null;
  status: ScanRunStatus;
  files_scanned: number;
  tracks_added: number;
  tracks_updated: number;
  tracks_moved: number;
  tracks_soft_deleted: number;
  error_count: number;
  errors_json: string;
  started_at: string;
  finished_at: string | null;
}

export interface SettingRow {
  key: string;
  value_json: string;
  updated_by_user_id: string | null;
  updated_at: string;
}

export interface AuditLogRow {
  id: string;
  actor_user_id: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  ip_address: string | null;
  metadata_json: string;
  created_at: string;
}

export function mapUserRow(row: UserRow): User {
  return {
    id: row.id,
    username: row.username,
    passwordHash: row.password_hash,
    roleName: row.role_name,
    libraryAccessMode: row.library_access_mode ?? 'all',
    isActive: row.is_active === 1,
    failedLoginCount: row.failed_login_count,
    lockedUntil: row.locked_until,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapSessionRow(row: SessionRow): Session {
  return {
    id: row.id,
    userId: row.user_id,
    tokenHash: row.token_hash,
    ipAddress: row.ip_address,
    userAgent: row.user_agent,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    lastUsedAt: row.last_used_at,
    createdAt: row.created_at,
  };
}

export function mapApiKeyRow(row: ApiKeyRow): ApiKey {
  return {
    id: row.id,
    userId: row.user_id,
    label: row.label,
    keyPrefix: row.key_prefix,
    keyHash: row.key_hash,
    lastUsedAt: row.last_used_at,
    revokedAt: row.revoked_at,
    createdAt: row.created_at,
  };
}

export function mapInvitationRow(row: InvitationRow): Invitation {
  return {
    id: row.id,
    tokenHash: row.token_hash,
    roleName: row.role_name,
    createdByUserId: row.created_by_user_id,
    usedByUserId: row.used_by_user_id,
    expiresAt: row.expires_at,
    usedAt: row.used_at,
    createdAt: row.created_at,
  };
}

export function mapLibraryRow(row: LibraryRow): Library {
  return {
    id: row.id,
    name: row.name,
    rootPath: row.root_path,
    isEnabled: row.is_enabled === 1,
    lastScannedAt: row.last_scanned_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapArtistRow(row: ArtistRow): Artist {
  return {
    id: row.id,
    name: row.name,
    normalizedName: row.normalized_name,
    sortName: row.sort_name,
    mbid: row.mbid,
    bio: row.bio ?? null,
    imagePath: row.image_path ?? null,
    imageAttribution: row.image_attribution ?? null,
    metadataLockedFields: parseStringArrayJson(
      row.metadata_locked_fields_json ?? '[]',
    ),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapAlbumRow(row: AlbumRow): Album {
  return {
    id: row.id,
    title: row.title,
    normalizedTitle: row.normalized_title,
    sortTitle: row.sort_title,
    albumArtistId: row.album_artist_id,
    releaseYear: row.release_year,
    isCompilation: row.is_compilation === 1,
    releaseType: row.release_type ?? 'album',
    mbid: row.mbid,
    mbReleaseGroupId: row.mb_release_group_id,
    coverArtPath: row.cover_art_path,
    replaygainAlbumGain: row.replaygain_album_gain,
    replaygainAlbumPeak: row.replaygain_album_peak,
    metadataLockedFields: parseStringArrayJson(
      row.metadata_locked_fields_json ?? '[]',
    ),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function trackSelectColumns(alias = 't'): string {
  return `${alias}.*, COALESCE((SELECT ar.name FROM artists ar WHERE ar.id = ${alias}.primary_artist_id), (SELECT ar2.name FROM albums al2 JOIN artists ar2 ON ar2.id = al2.album_artist_id WHERE al2.id = ${alias}.album_id)) AS artist_name, (SELECT al3.title FROM albums al3 WHERE al3.id = ${alias}.album_id) AS album_title`;
}

export function mapTrackRow(row: TrackRow): Track {
  const rawTags = parseJsonObject(row.raw_tags_json);
  const rawArtist =
    typeof rawTags.artist === 'string' && rawTags.artist.trim().length > 0
      ? rawTags.artist.trim()
      : Array.isArray(rawTags.artists) &&
          typeof rawTags.artists[0] === 'string' &&
          rawTags.artists[0].trim().length > 0
        ? rawTags.artists[0].trim()
        : null;
  const rawAlbum =
    typeof rawTags.album === 'string' && rawTags.album.trim().length > 0
      ? rawTags.album.trim()
      : null;
  const joinedArtist =
    typeof row.artist_name === 'string' && row.artist_name.trim().length > 0
      ? row.artist_name.trim()
      : null;
  const joinedAlbum =
    typeof row.album_title === 'string' && row.album_title.trim().length > 0
      ? row.album_title.trim()
      : null;
  const artistName =
    joinedArtist && joinedArtist !== 'Unknown Artist'
      ? joinedArtist
      : (rawArtist ?? joinedArtist);
  const albumTitle =
    joinedAlbum && joinedAlbum !== 'Unknown Album'
      ? joinedAlbum
      : (rawAlbum ?? joinedAlbum);

  return {
    id: row.id,
    libraryId: row.library_id,
    albumId: row.album_id,
    primaryArtistId: row.primary_artist_id,
    artistName: artistName ?? null,
    albumTitle: albumTitle ?? null,
    title: row.title,
    trackNumber: row.track_number,
    discNumber: row.disc_number,
    durationMs: row.duration_ms,
    filePath: row.file_path,
    fileSizeBytes: row.file_size_bytes,
    fileMtimeMs: row.file_mtime_ms,
    fileHashSha256: row.file_hash_sha256,
    codec: row.codec,
    container: row.container,
    bitrateKbps: row.bitrate_kbps,
    sampleRateHz: row.sample_rate_hz,
    channels: row.channels,
    bitsPerSample: row.bits_per_sample,
    mbid: row.mbid,
    mbReleaseTrackId: row.mb_release_track_id,
    replaygainTrackGain: row.replaygain_track_gain,
    replaygainTrackPeak: row.replaygain_track_peak,
    replaygainAlbumGain: row.replaygain_album_gain,
    replaygainAlbumPeak: row.replaygain_album_peak,
    rawTags,
    coverArtPath: row.cover_art_path,
    metadataStatus: row.metadata_status ?? 'enriched',
    metadataError: row.metadata_error ?? null,
    metadataLockedFields: parseStringArrayJson(
      row.metadata_locked_fields_json ?? '[]',
    ),
    waveformPeaks: parseEmbeddingJson(row.waveform_peaks_json ?? '[]'),
    isDjRemix: row.is_dj_remix === 1,
    setTag: row.set_tag ?? null,
    deletedAt: row.deleted_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapPlaylistRow(row: PlaylistRow): Playlist {
  return {
    id: row.id,
    ownerUserId: row.owner_user_id,
    name: row.name,
    description: row.description,
    isPublic: row.is_public === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapPlaylistTrackRow(row: PlaylistTrackRow): PlaylistTrackEntry {
  return {
    id: row.id,
    playlistId: row.playlist_id,
    trackId: row.track_id,
    position: row.position,
    addedAt: row.added_at,
  };
}

export function mapFavoriteRow(row: FavoriteRow): Favorite {
  return {
    id: row.id,
    userId: row.user_id,
    entityType: row.entity_type,
    trackId: row.track_id,
    albumId: row.album_id,
    artistId: row.artist_id,
    createdAt: row.created_at,
  };
}

export function mapPlayHistoryRow(row: PlayHistoryRow): PlayHistoryEntry {
  return {
    id: row.id,
    userId: row.user_id,
    trackId: row.track_id,
    playedAt: row.played_at,
    completed: row.completed === 1,
    positionMs: row.position_ms,
    clientName: row.client_name,
  };
}

export function mapScanRunRow(row: ScanRunRow): ScanRun {
  return {
    id: row.id,
    libraryId: row.library_id,
    triggeredByUserId: row.triggered_by_user_id,
    status: row.status,
    filesScanned: row.files_scanned,
    tracksAdded: row.tracks_added,
    tracksUpdated: row.tracks_updated,
    tracksMoved: row.tracks_moved,
    tracksSoftDeleted: row.tracks_soft_deleted,
    errorCount: row.error_count,
    errors: parseScanErrors(row.errors_json),
    startedAt: row.started_at,
    finishedAt: row.finished_at,
  };
}

export function mapSettingRow(row: SettingRow): Setting {
  let parsedValue: unknown;
  try {
    parsedValue = JSON.parse(row.value_json);
  } catch {
    parsedValue = row.value_json;
  }
  return {
    key: row.key,
    value: parsedValue,
    updatedByUserId: row.updated_by_user_id,
    updatedAt: row.updated_at,
  };
}

export function mapAuditLogRow(row: AuditLogRow): AuditLogEntry {
  return {
    id: row.id,
    actorUserId: row.actor_user_id,
    action: row.action,
    targetType: row.target_type,
    targetId: row.target_id,
    ipAddress: row.ip_address,
    metadata: parseJsonObject(row.metadata_json),
    createdAt: row.created_at,
  };
}

export interface TrackAudioFeaturesRow {
  track_id: string;
  file_hash_sha256: string;
  status: AudioFeatureAnalysisStatus;
  analyzer_backend: string;
  bpm: number | null;
  musical_key: MusicalKey | null;
  musical_scale: MusicalScale | null;
  key_strength: number | null;
  loudness_lufs: number | null;
  dynamic_range_db: number | null;
  danceability: number | null;
  energy: number | null;
  valence: number | null;
  acousticness: number | null;
  spectral_centroid_hz: number | null;
  spectral_cutoff_hz?: number | null;
  is_upsampled_suspect?: number;
  embedding_json: string;
  mix_version?: number;
  mix_intro_sec?: number | null;
  mix_outro_lead_sec?: number | null;
  mix_end_lead_sec?: number | null;
  mix_first_beat_sec?: number | null;
  mix_tail_beat_lead_sec?: number | null;
  error_message: string | null;
  analyzed_at: string | null;
  updated_at: string;
}

function mapTrackMixPoints(row: TrackAudioFeaturesRow): TrackMixPoints | null {
  if (!row.mix_version || row.mix_version < 1) {
    return null;
  }
  return {
    introSec: row.mix_intro_sec ?? 0,
    outroLeadSec: row.mix_outro_lead_sec ?? 0,
    endLeadSec: row.mix_end_lead_sec ?? 0,
    firstBeatSec: row.mix_first_beat_sec ?? null,
    tailBeatLeadSec: row.mix_tail_beat_lead_sec ?? null,
  };
}

export function parseEmbeddingJson(raw: string): number[] {
  if (!raw || raw === '[]') {
    return [];
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      Array.isArray(parsed) &&
      parsed.every((n) => typeof n === 'number' && Number.isFinite(n))
    ) {
      return parsed;
    }
    return [];
  } catch {
    return [];
  }
}

export function mapTrackAudioFeaturesRow(
  row: TrackAudioFeaturesRow,
): TrackAudioFeatures {
  return {
    trackId: row.track_id,
    fileHashSha256: row.file_hash_sha256,
    status: row.status,
    analyzerBackend: row.analyzer_backend,
    bpm: row.bpm,
    musicalKey: row.musical_key,
    musicalScale: row.musical_scale,
    keyStrength: row.key_strength,
    loudnessLufs: row.loudness_lufs,
    dynamicRangeDb: row.dynamic_range_db,
    danceability: row.danceability,
    energy: row.energy,
    valence: row.valence,
    acousticness: row.acousticness,
    spectralCentroidHz: row.spectral_centroid_hz,
    spectralCutoffHz: row.spectral_cutoff_hz ?? null,
    isUpsampledSuspect: row.is_upsampled_suspect === 1,
    embedding: parseEmbeddingJson(row.embedding_json),
    mix: mapTrackMixPoints(row),
    errorMessage: row.error_message,
    analyzedAt: row.analyzed_at,
    updatedAt: row.updated_at,
  };
}

export interface UpsertTrackAudioFeaturesInput {
  trackId: string;
  fileHashSha256: string;
  status?: AudioFeatureAnalysisStatus;
  analyzerBackend?: string;
  bpm?: number | null;
  musicalKey?: MusicalKey | null;
  musicalScale?: MusicalScale | null;
  keyStrength?: number | null;
  loudnessLufs?: number | null;
  dynamicRangeDb?: number | null;
  danceability?: number | null;
  energy?: number | null;
  valence?: number | null;
  acousticness?: number | null;
  spectralCentroidHz?: number | null;
  spectralCutoffHz?: number | null;
  isUpsampledSuspect?: boolean;
  embedding?: number[];
  /** Measured transition points; omitted or null keeps the track due for measuring. */
  mix?: TrackMixPoints | null;
  /** Algorithm version that produced `mix` (see MIX_POINTS_VERSION in the scanner). */
  mixVersion?: number;
  errorMessage?: string | null;
}

export interface CreateUserInput {
  id?: string;
  username: string;
  passwordHash: string;
  roleName: RoleName;
  isActive?: boolean;
}

export interface CreateSessionInput {
  id?: string;
  userId: string;
  tokenHash: string;
  ipAddress?: string | null;
  userAgent?: string | null;
  expiresAt: string;
}

export interface CreateApiKeyInput {
  id?: string;
  userId: string;
  label: string;
  keyPrefix: string;
  keyHash: string;
}

export interface CreateInvitationInput {
  id?: string;
  tokenHash: string;
  roleName: RoleName;
  createdByUserId?: string | null;
  expiresAt: string;
}

export interface CreateLibraryInput {
  id?: string;
  name: string;
  rootPath: string;
  isEnabled?: boolean;
}

export interface UpsertArtistInput {
  id?: string;
  name: string;
  sortName?: string | null;
  mbid?: string | null;
}

export interface UpsertAlbumInput {
  id?: string;
  title: string;
  sortTitle?: string | null;
  albumArtistId?: string | null;
  releaseYear?: number | null;
  isCompilation?: boolean;
  mbid?: string | null;
  mbReleaseGroupId?: string | null;
  coverArtPath?: string | null;
  replaygainAlbumGain?: number | null;
  replaygainAlbumPeak?: number | null;
}

export interface UpsertTrackInput {
  id?: string;
  libraryId: string;
  albumId?: string | null;
  primaryArtistId?: string | null;
  title: string;
  trackNumber?: number | null;
  discNumber?: number;
  durationMs: number;
  filePath: string;
  fileSizeBytes: number;
  fileMtimeMs: number;
  fileHashSha256: string;
  codec: AudioCodec;
  container: string;
  bitrateKbps?: number | null;
  sampleRateHz?: number | null;
  channels?: number | null;
  bitsPerSample?: number | null;
  mbid?: string | null;
  mbReleaseTrackId?: string | null;
  replaygainTrackGain?: number | null;
  replaygainTrackPeak?: number | null;
  replaygainAlbumGain?: number | null;
  replaygainAlbumPeak?: number | null;
  rawTags?: Record<string, unknown>;
  coverArtPath?: string | null;
  isDjRemix?: boolean;
  setTag?: string | null;
}

export interface TrackArtistCreditInput {
  artistId: string;
  role?: TrackArtistRole;
  position: number;
}

export interface AlbumArtistCreditInput {
  artistId: string;
  position: number;
}

export interface CreatePlaylistInput {
  id?: string;
  ownerUserId: string;
  name: string;
  description?: string | null;
  isPublic?: boolean;
}

export interface StarEntityInput {
  userId: string;
  entityType: FavoriteEntityType;
  targetId: string;
}

export interface RecordPlayInput {
  userId: string;
  trackId: string;
  completed?: boolean;
  positionMs?: number;
  clientName?: string | null;
}

export interface StartScanRunInput {
  libraryId: string;
  triggeredByUserId?: string | null;
}

export interface UpdateScanRunStatsInput {
  filesScanned: number;
  tracksAdded: number;
  tracksUpdated: number;
  tracksMoved: number;
  tracksSoftDeleted: number;
  errors: ScanFileError[];
}

export interface AppendAuditLogInput {
  actorUserId?: string | null;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  ipAddress?: string | null;
  metadata?: Record<string, unknown>;
}

export interface UserTrackProgressRow {
  user_id: string;
  track_id: string;
  position_ms: number;
  duration_ms: number;
  updated_at: string;
}

export interface UserPlayQueueRow {
  user_id: string;
  current_track_id: string | null;
  position_ms: number;
  queue_track_ids_json: string;
  updated_by_client: string | null;
  updated_at: string;
}

export function mapUserTrackProgressRow(
  row: UserTrackProgressRow,
): TrackPlaybackProgress {
  return {
    userId: row.user_id,
    trackId: row.track_id,
    positionMs: row.position_ms,
    durationMs: row.duration_ms,
    updatedAt: row.updated_at,
  };
}

export type DlnaQualityTier = 'dsd' | 'hires' | 'cd' | 'lossy';
export type DlnaFlagFilter = 'fav' | 'unmatched' | 'upsampled';
export type ExtendedCatalogSortBy = CatalogSortBy | 'bpm_asc';

export interface CatalogScopeFilterOptions {
  losslessVerifiedOnly?: boolean | undefined;
  qualityTier?: DlnaQualityTier | undefined;
  dlnaFlag?: DlnaFlagFilter | undefined;
  djRemixOnly?: boolean | undefined;
  excludeDjRemixes?: boolean | undefined;
  setTag?: string | undefined;
}

export interface ArtistListFilterOptions extends CatalogScopeFilterOptions {
  libraryId?: string | undefined;
  allowedLibraryIds?: readonly string[] | null | undefined;
  q?: string | undefined;
  codec?: AudioCodec | undefined;
  quality?: AudioQualityFilter | undefined;
  sortBy?: CatalogSortBy | undefined;
  limit?: number | undefined;
  offset?: number | undefined;
}

export interface AlbumListFilterOptions extends CatalogScopeFilterOptions {
  libraryId?: string | undefined;
  allowedLibraryIds?: readonly string[] | null | undefined;
  artistId?: string | undefined;
  genreId?: string | undefined;
  q?: string | undefined;
  year?: number | undefined;
  releaseType?: AlbumReleaseType | undefined;
  codec?: AudioCodec | undefined;
  quality?: AudioQualityFilter | undefined;
  isCompilation?: boolean | undefined;
  sortBy?: CatalogSortBy | undefined;
  limit?: number | undefined;
  offset?: number | undefined;
}

export interface TrackListFilterOptions extends CatalogScopeFilterOptions {
  libraryId?: string | undefined;
  allowedLibraryIds?: readonly string[] | null | undefined;
  albumId?: string | undefined;
  artistId?: string | undefined;
  genreId?: string | undefined;
  q?: string | undefined;
  codec?: AudioCodec | undefined;
  quality?: AudioQualityFilter | undefined;
  favoritesOnly?: boolean | undefined;
  userId?: string | undefined;
  sortBy?: ExtendedCatalogSortBy | undefined;
  limit?: number | undefined;
  offset?: number | undefined;
}

export interface TrackScanIndexEntry {
  id: string;
  filePath: string;
  fileSizeBytes: number;
  fileMtimeMs: number;
  fileHashSha256: string;
  deletedAt: string | null;
  metadataStatus: TrackMetadataStatus;
  albumId: string | null;
  primaryArtistId: string | null;
  title: string;
  coverArtPath: string | null;
  metadataLockedFields: string[];
}

export interface UpsertSkeletonTrackInput {
  libraryId: string;
  filePath: string;
  fileSizeBytes: number;
  fileMtimeMs: number;
  fileHashSha256: string;
  codec: AudioCodec;
  container: string;
  title: string;
  artistName: string;
  albumTitle: string;
  albumArtistName?: string | null | undefined;
  trackNumber?: number | null | undefined;
  discNumber?: number | undefined;
  releaseYear?: number | null | undefined;
  coverArtPath?: string | null | undefined;
  isDjRemix?: boolean | undefined;
  setTag?: string | null | undefined;
}

export type EnrichTrackArtistCreditInput =
  | TrackArtistCreditInput
  | {
      artistName: string;
      sortName?: string | null | undefined;
      mbid?: string | null | undefined;
      role?: TrackArtistRole | undefined;
      position: number;
    };

export interface EnrichTrackMetadataInput {
  trackId: string;
  fileHashSha256: string;
  durationMs: number;
  codec: AudioCodec;
  container: string;
  bitrateKbps: number | null;
  sampleRateHz: number | null;
  channels: number | null;
  bitsPerSample: number | null;
  title: string;
  trackNumber: number | null;
  discNumber: number;
  releaseYear: number | null;
  isCompilation: boolean;
  releaseType: AlbumReleaseType;
  albumTitle: string;
  sortAlbumTitle: string | null;
  albumArtistName: string | null;
  albumArtistSortName: string | null;
  albumMbid: string | null;
  albumReleaseGroupId: string | null;
  artistCredits: EnrichTrackArtistCreditInput[];
  albumArtistCredits: Array<{
    artistName: string;
    sortName?: string | null | undefined;
    mbid?: string | null | undefined;
    position: number;
  }>;
  genres: string[];
  trackMbid: string | null;
  mbReleaseTrackId: string | null;
  replaygainTrackGain: number | null;
  replaygainTrackPeak: number | null;
  replaygainAlbumGain: number | null;
  replaygainAlbumPeak: number | null;
  coverArtPath: string | null;
  albumCoverArtPath: string | null;
  artistBio?: string | null | undefined;
  artistImagePath?: string | null | undefined;
  rawTags: Record<string, unknown>;
  isDjRemix?: boolean | undefined;
  setTag?: string | null | undefined;
}

export interface UpdateTrackMetadataInput {
  title?: string | undefined;
  albumTitle?: string | undefined;
  artistName?: string | undefined;
  trackNumber?: number | null | undefined;
  discNumber?: number | undefined;
  releaseYear?: number | null | undefined;
  genres?: string[] | undefined;
  lockedFields?: string[] | undefined;
}

export interface UpdateAlbumMetadataInput {
  title?: string | undefined;
  sortTitle?: string | null | undefined;
  releaseYear?: number | null | undefined;
  releaseType?: AlbumReleaseType | undefined;
  isCompilation?: boolean | undefined;
  lockedFields?: string[] | undefined;
}

export interface UpdateArtistMetadataInput {
  name?: string | undefined;
  sortName?: string | null | undefined;
  bio?: string | null | undefined;
  lockedFields?: string[] | undefined;
}

export interface CreateCollectionInput {
  id?: string | undefined;
  ownerUserId: string;
  name: string;
  description?: string | null | undefined;
  coverArtPath?: string | null | undefined;
  isPublic?: boolean | undefined;
}

export interface UpdateCollectionInput {
  name?: string | undefined;
  description?: string | null | undefined;
  coverArtPath?: string | null | undefined;
  isPublic?: boolean | undefined;
}

export interface AddCollectionItemInput {
  entityType: CollectionEntityType;
  entityId: string;
}

export interface CreateWebhookInput {
  id?: string | undefined;
  name: string;
  url: string;
  secret?: string | null | undefined;
  events: WebhookEventType[];
  isEnabled?: boolean | undefined;
  createdByUserId?: string | null | undefined;
}

export interface UpdateWebhookInput {
  name?: string | undefined;
  url?: string | undefined;
  secret?: string | null | undefined;
  events?: WebhookEventType[] | undefined;
  isEnabled?: boolean | undefined;
}

export interface CollectionRow {
  id: string;
  owner_user_id: string;
  name: string;
  description: string | null;
  cover_art_path: string | null;
  is_public: number;
  item_count?: number;
  created_at: string;
  updated_at: string;
}

export interface CollectionItemRow {
  id: string;
  collection_id: string;
  entity_type: CollectionEntityType;
  album_id: string | null;
  artist_id: string | null;
  track_id: string | null;
  position: number;
  added_at: string;
}

export interface WebhookRow {
  id: string;
  name: string;
  url: string;
  secret: string | null;
  events_json: string;
  is_enabled: number;
  last_status_code: number | null;
  last_error: string | null;
  last_delivered_at: string | null;
  created_by_user_id: string | null;
  created_at: string;
  updated_at: string;
}

export function mapCollectionRow(row: CollectionRow): Collection {
  return {
    id: row.id,
    ownerUserId: row.owner_user_id,
    name: row.name,
    description: row.description,
    coverArtPath: row.cover_art_path,
    isPublic: row.is_public === 1,
    ...(row.item_count !== undefined ? { itemCount: row.item_count } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapCollectionItemRow(row: CollectionItemRow): CollectionItem {
  return {
    id: row.id,
    collectionId: row.collection_id,
    entityType: row.entity_type,
    albumId: row.album_id,
    artistId: row.artist_id,
    trackId: row.track_id,
    position: row.position,
    addedAt: row.added_at,
  };
}

const VALID_WEBHOOK_EVENTS = new Set<WebhookEventType>([
  'track.play',
  'track.scrobble',
  'scan.completed',
]);

export function mapWebhookRow(row: WebhookRow): Webhook {
  const events = parseStringArrayJson(row.events_json).filter(
    (event): event is WebhookEventType =>
      VALID_WEBHOOK_EVENTS.has(event as WebhookEventType),
  );
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    hasSecret: Boolean(row.secret && row.secret.length > 0),
    events,
    isEnabled: row.is_enabled === 1,
    lastStatusCode: row.last_status_code,
    lastError: row.last_error,
    lastDeliveredAt: row.last_delivered_at,
    createdByUserId: row.created_by_user_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface ServerMetricsSummary {
  usersCount: number;
  librariesCount: number;
  activeTracksCount: number;
  albumsCount: number;
  artistsCount: number;
  scanRunsCount: number;
}

export function escapeSqlLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

export function buildAllowedLibrariesFragment(
  columnExpr: string,
  allowedLibraryIds: readonly string[] | null | undefined,
): { sql: string; params: string[] } {
  if (allowedLibraryIds === null || allowedLibraryIds === undefined) {
    return { sql: '', params: [] };
  }
  if (allowedLibraryIds.length === 0) {
    return { sql: ' AND 1 = 0', params: [] };
  }
  const placeholders = allowedLibraryIds.map(() => '?').join(', ');
  return {
    sql: ` AND ${columnExpr} IN (${placeholders})`,
    params: [...allowedLibraryIds],
  };
}

export type { SqliteDatabase };
