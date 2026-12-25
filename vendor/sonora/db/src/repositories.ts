import type { SqliteDatabase } from './index.js';
import { createAuthAndAdminRepositories } from './repositories/auth-admin-repos.js';
import { createCatalogAndPlaylistRepositories } from './repositories/catalog-playlist-repos.js';
import { createCollectionsAndWebhooksRepositories } from './repositories/collections-webhooks-repos.js';
import { createDiscoveryRepositories } from './repositories/discovery-repos.js';
import { createAlarmRepository } from './repositories/alarm-repos.js';
import { createGalaxyRepository } from './repositories/galaxy-repos.js';
import { createOccasionRepository } from './repositories/occasion-repos.js';
import { createJamRepositories } from './repositories/jam-repos.js';
import { createMediaAndStatsRepositories } from './repositories/media-stats-repos.js';
import { createRadioStationRepositories } from './repositories/radio-repos.js';

export {
  type AlbumMatch,
  type AlbumToMatch,
  type MatchTrack,
} from './repositories/album-match-repos.js';

export {
  type CreateInternetRadioStationInput,
  type RadioGenreCount,
  type RadioStationListOptions,
  type UpdateInternetRadioStationInput,
} from './repositories/radio-repos.js';

export {
  mapCollectionItemRow,
  mapCollectionRow,
  mapWebhookRow,
  parseEmbeddingJson,
  parseJsonObject,
  parseStringArrayJson,
  type AddCollectionItemInput,
  type AlbumArtistCreditInput,
  type AlbumListFilterOptions,
  type AppendAuditLogInput,
  type ArtistListFilterOptions,
  type CatalogScopeFilterOptions,
  type CollectionItemRow,
  type CollectionRow,
  type CreateApiKeyInput,
  type CreateCollectionInput,
  type CreateInvitationInput,
  type CreateLibraryInput,
  type CreatePlaylistInput,
  type CreateSessionInput,
  type CreateUserInput,
  type CreateWebhookInput,
  type DlnaFlagFilter,
  type DlnaQualityTier,
  type EnrichTrackArtistCreditInput,
  type EnrichTrackMetadataInput,
  type ExtendedCatalogSortBy,
  type RecordPlayInput,
  type ServerMetricsSummary,
  type StarEntityInput,
  type StartScanRunInput,
  type TrackArtistCreditInput,
  type TrackListFilterOptions,
  type TrackScanIndexEntry,
  type UpdateAlbumMetadataInput,
  type UpdateArtistMetadataInput,
  type UpdateCollectionInput,
  type UpdateScanRunStatsInput,
  type UpdateTrackMetadataInput,
  type UpdateWebhookInput,
  type UpsertAlbumInput,
  type UpsertArtistInput,
  type UpsertSkeletonTrackInput,
  type UpsertTrackAudioFeaturesInput,
  type UpsertTrackInput,
  type WebhookRow,
} from './repositories/shared.js';

export type {
  SaveAlarmInput,
  StoredAlarm,
} from './repositories/alarm-repos.js';

export function createRepositories(db: SqliteDatabase) {
  const {
    roles,
    users,
    sessions,
    apiKeys,
    subsonicAppPasswords,
    invitations,
    libraries,
    scanRuns,
    settings,
    auditLog,
  } = createAuthAndAdminRepositories(db);

  const {
    catalog,
    albumMatches,
    playlists,
    favorites,
    playHistory,
    playbackState,
  } = createCatalogAndPlaylistRepositories(db);

  const { audioFeatures, ratings, smartPlaylists, radio, aiPlaylists } =
    createDiscoveryRepositories(db, catalog);

  const galaxy = createGalaxyRepository(db);

  const occasions = createOccasionRepository(db, catalog);

  const alarms = createAlarmRepository(db);

  const { lyrics, scrobbling, stats, audioPresets } =
    createMediaAndStatsRepositories(db);

  const { jams } = createJamRepositories(db, users, catalog);

  const { collections, webhooks } = createCollectionsAndWebhooksRepositories(
    db,
    catalog,
  );

  const { radioStations } = createRadioStationRepositories(db);

  return {
    roles,
    users,
    sessions,
    apiKeys,
    subsonicAppPasswords,
    invitations,
    libraries,
    catalog,
    albumMatches,
    playlists,
    favorites,
    playHistory,
    playbackState,
    scanRuns,
    settings,
    auditLog,
    audioFeatures,
    galaxy,
    occasions,
    alarms,
    ratings,
    smartPlaylists,
    radio,
    radioStations,
    aiPlaylists,
    lyrics,
    scrobbling,
    stats,
    jams,
    audioPresets,
    collections,
    webhooks,
  };
}

export type SonoraRepositories = ReturnType<typeof createRepositories>;
