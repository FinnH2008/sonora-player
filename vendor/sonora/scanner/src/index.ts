export {
  analyzeAudioFileInWorkerProcess,
  analyzeSpectralCutoffFromPcm,
  type AudioFeatureTagHints,
  BackgroundAnalysisManager,
  type BackgroundAnalysisManagerOptions,
  decodeAndExtractAudioFeatures,
  extractAudioFeaturesFromPcm,
  type ExtractedAudioFeatures,
} from './analyzer.js';
export {
  detectDjRemixAndSetTag,
  isIgnoredMediaEntryName,
} from './metadata-utils.js';
export {
  cacheCoverImageBytes,
  extractAndCacheCoverArt,
  hasValidImageMagicBytes,
} from './cover.js';
export {
  BackgroundEnrichmentManager,
  type BackgroundEnrichmentManagerOptions,
  enrichMissingArtistImages,
  enrichPendingTracksInline,
  type EnrichmentStatusSnapshot,
} from './enrichment.js';
export {
  type CoverArtTarget,
  createOnlineMetadataClient,
  type FetchCoverForReleaseParams,
  type LookupArtistBioParams,
  type LookupReleaseMetadataParams,
  type OnlineArtistImageResult,
  type OnlineCoverArtResult,
  type OnlineMetadataClient,
  type OnlineMetadataClientOptions,
  type OnlineReleaseLookupResult,
} from './online-metadata.js';
export {
  createSyntheticPngBuffer,
  createSyntheticWavBuffer,
  type SyntheticAudioFixtureOptions,
  writeSyntheticAudioFile,
} from './fixtures.js';
export {
  BackgroundScanManager,
  type BackgroundScanManagerOptions,
  type DiscoveredAudioFile,
  resolveRealMediaPath,
  resolveSafeMediaPath,
  scanLibrary,
  type ScanLibraryOptions,
  type ScanProgressSnapshot,
  streamLibraryAudioFiles,
  type StreamLibraryAudioFilesOptions,
  SUPPORTED_AUDIO_EXTENSIONS,
} from './scanner.js';
export {
  computeMixPoints,
  MIX_POINTS_VERSION,
  NEUTRAL_MIX_POINTS,
} from './mix-points.js';
