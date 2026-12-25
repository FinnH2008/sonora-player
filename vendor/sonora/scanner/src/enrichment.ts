import path from 'node:path';
import {
  isVariousArtists,
  type JobProgress,
  type Track,
  UpstreamError,
  ValidationError,
  VARIOUS_ARTISTS,
  VARIOUS_ARTISTS_MBID,
} from '@sonora/core';
import {
  createRepositories,
  type EnrichTrackArtistCreditInput,
  type EnrichTrackMetadataInput,
  type SonoraRepositories,
  type SqliteDatabase,
} from '@sonora/db';
import { cacheCoverImageBytes, extractAndCacheCoverArt } from './cover.js';
import {
  assignArtistIds,
  extractMusicBrainzIds,
  readEmbeddedIds,
} from './embedded-ids.js';
import {
  type ArtistSidecarInfo,
  classifyCodec,
  computeFileSha256,
  deriveAlbumReleaseType,
  detectDjRemixAndSetTag,
  extractEmbeddedBpm,
  extractEmbeddedInitialKey,
  extractEmbeddedLyrics,
  type FolderEntryIndex,
  type FolderSidecarMetadata,
  inferPathMetadataFallback,
  loadArtistSidecarInfo,
  loadFolderSidecarMetadata,
  loadTrackSidecarMetadata,
  parseAudioFileResilient,
  parseLrcContentForCache,
  readSafeBinaryFile,
  resolveRealMediaPathAsync,
  splitArtistNames,
  yieldEventLoop,
} from './metadata-utils.js';
import { compareAlbum, pickRelease, toAlbumMatch } from './album-matcher.js';
import {
  createOnlineMetadataClient,
  type OnlineCoverArtResult,
  type OnlineMetadataClient,
  type OnlineReleaseLookupResult,
  readBooleanSetting,
} from './online-metadata.js';

const ENRICHMENT_BATCH_SIZE = 32;
const DEFAULT_ENRICHMENT_CONCURRENCY = 6;
const MAX_ENRICHMENT_CONCURRENCY = 12;
const PER_TRACK_ENRICHMENT_TIMEOUT_MS = 25_000;
const SHA256_HEX_REGEX = /^[a-f0-9]{64}$/i;

function createPerTrackTimeoutSignal(
  parentSignal?: AbortSignal,
  timeoutMs = PER_TRACK_ENRICHMENT_TIMEOUT_MS,
): {
  signal: AbortSignal;
  cleanup: () => void;
  didTimeout: () => boolean;
} {
  const controller = new AbortController();
  let timedOut = false;

  const onParentAbort = () => {
    controller.abort(parentSignal?.reason);
  };
  if (parentSignal) {
    if (parentSignal.aborted) {
      controller.abort(parentSignal.reason);
    } else {
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }
  }

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error('Track enrichment timed out'));
  }, timeoutMs);
  timer.unref();

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (parentSignal) {
        parentSignal.removeEventListener('abort', onParentAbort);
      }
    },
    didTimeout: () => timedOut,
  };
}

async function retryEnrichmentDbWrite<T>(fn: () => T): Promise<T> {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      return fn();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isBusy =
        /SQLITE_BUSY|database is locked|database table is locked/i.test(msg);
      if (!isBusy || attempt === 3) {
        throw err;
      }
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 120 * (attempt + 1));
      });
    }
  }
  return fn();
}

/** Warum die Titel noch einmal drankommen. */
export type EnrichmentPurpose = 'new' | 'covers' | 'tags';

export interface EnrichmentStatusSnapshot {
  progress: JobProgress | null;
  albums: { matched: number; total: number; problem: string | null };
  running: boolean;
  discoveredCount: number;
  enrichedCount: number;
  failedCount: number;
  totalActiveTracks: number;
  currentTrackId: string | null;
  currentTrackTitle: string | null;
}

export interface BackgroundEnrichmentManagerOptions {
  db: SqliteDatabase;
  coverCacheDir: string;
  concurrency?: number | undefined;
  onlineLookupFetch?: typeof fetch | undefined;
  onlineLookupMinIntervalMs?: number | undefined;
  onBatchCompleted?:
    ((libraryId: string, enrichedCount: number) => void) | undefined;
  onLibraryEnriched?: ((libraryId: string) => void) | undefined;
  logger?:
    | {
        info?: ((...args: unknown[]) => void) | undefined;
        warn?: ((...args: unknown[]) => void) | undefined;
        error?: ((...args: unknown[]) => void) | undefined;
      }
    | undefined;
}

export interface CreateEnrichmentRunCachesOptions {
  localOnly?: boolean | undefined;
  onlineLookupFetch?: typeof fetch | undefined;
  onlineLookupMinIntervalMs?: number | undefined;
}

export interface CachedOnlineAlbumEntry {
  promise: Promise<OnlineReleaseLookupResult | null>;
  coverRequested: boolean;
}

export interface EnrichmentRunCaches {
  folderEntriesCache: Map<string, FolderEntryIndex>;
  folderSidecarCache: Map<string, FolderSidecarMetadata>;
  artistSidecarCache: Map<string, ArtistSidecarInfo>;
  artistImageCache: Map<string, string | null>;
  folderCoverCache: Map<string, string | null>;
  generatedHashes: Set<string>;
  libraryRootCache: Map<string, string>;
  preferEmbeddedArt: boolean;
  onlineLookupEnabled: boolean;
  onlineClient: OnlineMetadataClient;
  onlineAlbumCache: Map<string, CachedOnlineAlbumEntry>;
  onlineAlbumCoverCache: Map<string, Promise<OnlineCoverArtResult | null>>;
  onlineArtistCache: Map<string, Promise<string | null>>;
}

export function createEnrichmentRunCaches(
  repos: SonoraRepositories,
  options: CreateEnrichmentRunCachesOptions = {},
): EnrichmentRunCaches {
  const preferEmbeddedArt = readBooleanSetting(
    repos,
    'metadata.prefer_embedded_art',
    true,
  );
  const onlineLookupEnabled = options.localOnly
    ? false
    : readBooleanSetting(repos, 'metadata.lookup_enabled', false);
  const onlineClient = createOnlineMetadataClient({
    ...(options.onlineLookupFetch !== undefined
      ? { fetchImpl: options.onlineLookupFetch }
      : {}),
    ...(options.onlineLookupMinIntervalMs !== undefined
      ? { minIntervalMs: options.onlineLookupMinIntervalMs }
      : {}),
  });

  return {
    folderEntriesCache: new Map<string, FolderEntryIndex>(),
    folderSidecarCache: new Map<string, FolderSidecarMetadata>(),
    artistSidecarCache: new Map<string, ArtistSidecarInfo>(),
    artistImageCache: new Map<string, string | null>(),
    folderCoverCache: new Map<string, string | null>(),
    generatedHashes: new Set<string>(),
    libraryRootCache: new Map<string, string>(),
    preferEmbeddedArt,
    onlineLookupEnabled,
    onlineClient,
    onlineAlbumCache: new Map<string, CachedOnlineAlbumEntry>(),
    onlineAlbumCoverCache: new Map<
      string,
      Promise<OnlineCoverArtResult | null>
    >(),
    onlineArtistCache: new Map<string, Promise<string | null>>(),
  };
}

interface PreparedTrackEnrichment {
  track: Track;
  enrichmentInput: EnrichTrackMetadataInput;
  embeddedLyrics: string | null;
  sidecarLyrics: string | null;
}

function getLibraryRootCached(
  repos: SonoraRepositories,
  libraryId: string,
  cache: Map<string, string>,
): string {
  const existing = cache.get(libraryId);
  if (existing !== undefined) {
    return existing;
  }
  const lib = repos.libraries.getLibraryById(libraryId);
  cache.set(libraryId, lib.rootPath);
  return lib.rootPath;
}

async function prepareTrackEnrichment(
  repos: SonoraRepositories,
  track: Track,
  coverCacheDir: string,
  caches: EnrichmentRunCaches,
  signal?: AbortSignal,
): Promise<PreparedTrackEnrichment> {
  if (signal?.aborted) {
    throw new ValidationError('Enrichment aborted');
  }

  const libraryRoot = getLibraryRootCached(
    repos,
    track.libraryId,
    caches.libraryRootCache,
  );
  const fullPath = await resolveRealMediaPathAsync(libraryRoot, track.filePath);

  const trackRelDir = path.posix.dirname(track.filePath);
  const cleanTrackRelDir = trackRelDir === '.' ? '' : trackRelDir;

  const hasCachedFolderCover = Boolean(
    caches.folderCoverCache.get(cleanTrackRelDir),
  );
  const skipEmbeddedCovers = !caches.preferEmbeddedArt && hasCachedFolderCover;

  const hasValidExistingHash = SHA256_HEX_REGEX.test(track.fileHashSha256);
  const [metadata, fileHashSha256] = await Promise.all([
    parseAudioFileResilient(fullPath, {
      skipCovers: skipEmbeddedCovers,
      ...(signal ? { signal } : {}),
    }),
    hasValidExistingHash
      ? Promise.resolve(track.fileHashSha256)
      : computeFileSha256(fullPath, signal),
  ]);

  if (signal?.aborted) {
    throw new ValidationError('Enrichment aborted');
  }

  const durationSeconds = metadata.format.duration ?? 0;
  if (
    durationSeconds <= 0 &&
    (!metadata.format.codec ||
      (metadata.format.sampleRate === undefined &&
        metadata.format.bitrate === undefined))
  ) {
    throw new ValidationError('Die Datei ist beschädigt oder kein Audio.');
  }

  const ext = path.extname(track.filePath);
  const { codec, container } = classifyCodec(ext, metadata.format.codec);
  const durationMs = Math.max(0, Math.round(durationSeconds * 1000));

  const common = metadata.common;
  const embeddedIds = readEmbeddedIds(metadata);
  const embeddedTitle = common.title?.trim() || null;
  const hasEmbeddedArtist = Boolean(
    (common.artists && common.artists.some((name) => name.trim().length > 0)) ||
    common.artist?.trim() ||
    common.albumartist?.trim(),
  );
  const embeddedAlbum = common.album?.trim() || null;
  const embeddedYear = common.year ?? null;
  const embeddedGenres =
    common.genre && common.genre.length > 0
      ? common.genre
          .flatMap((g) => g.split(/[;/]/))
          .map((g) => g.trim())
          .filter(Boolean)
      : [];

  const embeddedLyrics = extractEmbeddedLyrics(metadata);
  const hasCompleteEmbeddedTags = Boolean(
    embeddedTitle &&
    hasEmbeddedArtist &&
    embeddedAlbum &&
    embeddedYear !== null &&
    embeddedGenres.length > 0,
  );

  let trackSidecar: Awaited<
    ReturnType<typeof loadTrackSidecarMetadata>
  > | null = null;
  let folderSidecar: FolderSidecarMetadata | null = null;
  const pathFallback =
    !hasCompleteEmbeddedTags ||
    common.track.no == null ||
    common.disk.no == null
      ? inferPathMetadataFallback(track.filePath)
      : null;

  if (!hasCompleteEmbeddedTags || !embeddedLyrics) {
    if (!hasCompleteEmbeddedTags) {
      folderSidecar = await loadFolderSidecarMetadata(
        libraryRoot,
        cleanTrackRelDir,
        caches.folderEntriesCache,
        caches.folderSidecarCache,
      );
    }

    trackSidecar = await loadTrackSidecarMetadata(
      libraryRoot,
      track.filePath,
      caches.folderEntriesCache,
      folderSidecar,
      common.track.no ?? pathFallback?.trackNumber ?? null,
      {
        skipMetadata: hasCompleteEmbeddedTags,
        skipLyrics: Boolean(embeddedLyrics),
      },
    );
  }

  // Always check artist.nfo / artist.jpg ONLY when present in cached folder Set
  const artistSidecar = await loadArtistSidecarInfo(
    libraryRoot,
    cleanTrackRelDir,
    caches.folderEntriesCache,
    caches.artistSidecarCache,
  );

  let artistImagePath: string | null = null;
  if (artistSidecar.imageRelPath && artistSidecar.imageExt) {
    if (caches.artistImageCache.has(artistSidecar.imageRelPath)) {
      artistImagePath =
        caches.artistImageCache.get(artistSidecar.imageRelPath) ?? null;
    } else {
      const imgBytes = await readSafeBinaryFile(
        libraryRoot,
        artistSidecar.imageRelPath,
      );
      if (imgBytes) {
        artistImagePath = await cacheCoverImageBytes({
          imageBytes: imgBytes,
          ext: artistSidecar.imageExt,
          coverCacheDir,
          generatedHashes: caches.generatedHashes,
          signal,
        });
      }
      caches.artistImageCache.set(artistSidecar.imageRelPath, artistImagePath);
    }
  }

  const locked = new Set(track.metadataLockedFields ?? []);

  const fallbackArtistSource =
    trackSidecar?.artist ??
    trackSidecar?.albumArtist ??
    pathFallback?.artist ??
    null;
  const parsedArtistNames = hasEmbeddedArtist
    ? splitArtistNames(common.artists, common.artist, common.albumartist)
    : fallbackArtistSource
      ? splitArtistNames(
          undefined,
          fallbackArtistSource,
          trackSidecar?.albumArtist ?? undefined,
        )
      : ['Unknown Artist'];

  const taggedAlbumArtist =
    common.albumartist?.trim() || trackSidecar?.albumArtist?.trim() || '';
  const isSampler =
    embeddedIds.albumArtistIds.includes(VARIOUS_ARTISTS_MBID) ||
    isVariousArtists(taggedAlbumArtist);
  const isCompilation = Boolean(common.compilation) || isSampler;
  const albumArtistName = isSampler
    ? VARIOUS_ARTISTS
    : taggedAlbumArtist ||
      (isCompilation
        ? VARIOUS_ARTISTS
        : (parsedArtistNames[0] ?? 'Unknown Artist'));

  const primaryArtistSortName = common.artistsort?.trim() || null;
  const albumArtistSortName = common.albumartistsort?.trim() || null;

  const sidecarId = (value: string | null | undefined): string | null =>
    extractMusicBrainzIds(value)[0] ?? null;
  const sidecarArtistId = sidecarId(trackSidecar?.mbArtistId);
  const artistIds = assignArtistIds(parsedArtistNames, embeddedIds.artistIds);
  const primaryArtistMbid = artistIds[0] ?? sidecarArtistId;

  const artistCredits: EnrichTrackArtistCreditInput[] = parsedArtistNames.map(
    (name, idx) => ({
      artistName: name,
      sortName: idx === 0 ? primaryArtistSortName : null,
      mbid: idx === 0 ? primaryArtistMbid : (artistIds[idx] ?? null),
      role: idx === 0 ? 'main' : 'featured',
      position: idx,
    }),
  );

  for (const compName of common.composer ?? []) {
    const cleanComp = compName.trim();
    if (!cleanComp) continue;
    artistCredits.push({
      artistName: cleanComp,
      role: 'composer',
      position: artistCredits.length,
    });
  }

  for (const remixerName of common.remixer ?? []) {
    const cleanRemixer = remixerName.trim();
    if (!cleanRemixer) continue;
    artistCredits.push({
      artistName: cleanRemixer,
      role: 'remixer',
      position: artistCredits.length,
    });
  }

  const albumArtistCredits = [
    {
      artistName: albumArtistName,
      sortName: albumArtistSortName,
      mbid:
        assignArtistIds([albumArtistName], embeddedIds.albumArtistIds)[0] ??
        sidecarArtistId,
      position: 0,
    },
  ];

  const trackBasename = path.posix.basename(
    track.filePath,
    path.posix.extname(track.filePath),
  );
  const cachedCoverPath = locked.has('coverArtPath')
    ? track.coverArtPath
    : await extractAndCacheCoverArt({
        mediaRoot: libraryRoot,
        trackRelativeDir: cleanTrackRelDir,
        trackBasename,
        embeddedPictures: common.picture,
        coverCacheDir,
        preferEmbeddedArt: caches.preferEmbeddedArt,
        folderCoverCache: caches.folderCoverCache,
        folderEntriesCache: caches.folderEntriesCache,
        generatedHashes: caches.generatedHashes,
        signal,
      });

  const resolvedAlbumTitle =
    embeddedAlbum ??
    trackSidecar?.album ??
    pathFallback?.album ??
    'Unknown Album';
  const resolvedTrackTitle = locked.has('title')
    ? track.title
    : (embeddedTitle ??
      trackSidecar?.title ??
      pathFallback?.title ??
      track.title);
  const resolvedTrackNumber = locked.has('trackNumber')
    ? track.trackNumber
    : (common.track.no ??
      trackSidecar?.trackNumber ??
      pathFallback?.trackNumber ??
      null);
  const resolvedDiscNumber = locked.has('discNumber')
    ? track.discNumber
    : Math.max(
        1,
        common.disk.no ??
          trackSidecar?.discNumber ??
          pathFallback?.discNumber ??
          1,
      );
  let resolvedCoverPath = cachedCoverPath;
  let resolvedYear =
    embeddedYear ?? trackSidecar?.year ?? pathFallback?.year ?? null;
  let resolvedGenres = locked.has('genres')
    ? []
    : embeddedGenres.length > 0
      ? embeddedGenres
      : (trackSidecar?.genres ?? []);
  let resolvedAlbumMbid =
    embeddedIds.releaseId ?? sidecarId(trackSidecar?.mbAlbumId);
  let resolvedAlbumReleaseGroupId =
    embeddedIds.releaseGroupId ?? sidecarId(trackSidecar?.mbReleaseGroupId);
  const recordingMbid =
    embeddedIds.recordingId ?? sidecarId(trackSidecar?.mbRecordingId);
  let releaseType = deriveAlbumReleaseType({
    metadata,
    isCompilation,
    albumTitle: resolvedAlbumTitle,
    genres: resolvedGenres,
  });
  let resolvedArtistBio = artistSidecar.bio;

  // Embedded-First online fallback (MusicBrainz + Cover Art Archive): ONLY runs if enabled AND visible local fields are missing
  if (caches.onlineLookupEnabled && !signal?.aborted) {
    const needCover = resolvedCoverPath === null && !locked.has('coverArtPath');
    const needGenres = !locked.has('genres') && resolvedGenres.length === 0;
    const needReleaseLookup = needCover || resolvedYear === null || needGenres;

    if (needReleaseLookup) {
      const albumKey =
        resolvedAlbumTitle === 'Unknown Album'
          ? `${albumArtistName.toLowerCase()}::track::${resolvedTrackTitle.toLowerCase()}`
          : `${albumArtistName.toLowerCase()}::${resolvedAlbumTitle.toLowerCase()}::${resolvedAlbumMbid ?? ''}`;
      let albumEntry = caches.onlineAlbumCache.get(albumKey);
      if (!albumEntry) {
        const promise = caches.onlineClient
          .lookupReleaseMetadata({
            artistName: albumArtistName,
            albumTitle: resolvedAlbumTitle,
            trackTitle: resolvedTrackTitle,
            existingAlbumMbid: resolvedAlbumMbid,
            existingReleaseGroupId: resolvedAlbumReleaseGroupId,
            recordingMbid,
            barcode: embeddedIds.barcode,
            isrc: embeddedIds.isrc,
            needCover,
            signal,
          })
          .catch(() => null);
        albumEntry = { promise, coverRequested: needCover };
        caches.onlineAlbumCache.set(albumKey, albumEntry);
      }

      const onlineRelease = await albumEntry.promise;
      if (onlineRelease) {
        resolvedAlbumMbid = resolvedAlbumMbid ?? onlineRelease.albumMbid;
        resolvedAlbumReleaseGroupId =
          resolvedAlbumReleaseGroupId ?? onlineRelease.albumReleaseGroupId;
        if (resolvedYear === null && onlineRelease.releaseYear !== null) {
          resolvedYear = onlineRelease.releaseYear;
        }
        if (
          needGenres &&
          onlineRelease.genres.length > 0 &&
          !locked.has('genres')
        ) {
          resolvedGenres = onlineRelease.genres;
        }
        if (releaseType === 'album' && onlineRelease.releaseType !== null) {
          releaseType = onlineRelease.releaseType;
        }
        let onlineCover = onlineRelease.cover;
        if (
          needCover &&
          !onlineCover &&
          !albumEntry.coverRequested &&
          (resolvedAlbumMbid || resolvedAlbumReleaseGroupId)
        ) {
          const coverCacheKey = `${resolvedAlbumMbid ?? ''}::${resolvedAlbumReleaseGroupId ?? ''}`;
          let coverPromise = caches.onlineAlbumCoverCache.get(coverCacheKey);
          if (!coverPromise) {
            coverPromise = caches.onlineClient
              .fetchCoverForRelease({
                albumMbid: resolvedAlbumMbid,
                releaseGroupId: resolvedAlbumReleaseGroupId,
                candidateTargets: onlineRelease.coverTargets,
                signal,
              })
              .catch(() => null);
            caches.onlineAlbumCoverCache.set(coverCacheKey, coverPromise);
          }
          onlineCover = await coverPromise;
        }
        if (needCover && onlineCover) {
          resolvedCoverPath = await cacheCoverImageBytes({
            imageBytes: onlineCover.imageBytes,
            ext: onlineCover.ext,
            coverCacheDir,
            generatedHashes: caches.generatedHashes,
            signal,
          });
        }
      }
    }

    const primaryArtistName = parsedArtistNames[0];
    if (
      resolvedArtistBio === null &&
      primaryArtistName &&
      primaryArtistName !== 'Unknown Artist' &&
      primaryArtistName !== 'Various Artists'
    ) {
      const artistKey = `${primaryArtistName.toLowerCase()}::${primaryArtistMbid ?? ''}`;
      let bioPromise = caches.onlineArtistCache.get(artistKey);
      if (!bioPromise) {
        bioPromise = caches.onlineClient
          .lookupArtistBio({
            artistName: primaryArtistName,
            existingArtistMbid: primaryArtistMbid,
            signal,
          })
          .catch(() => null);
        caches.onlineArtistCache.set(artistKey, bioPromise);
      }
      const onlineBio = await bioPromise;
      if (onlineBio) {
        resolvedArtistBio = onlineBio;
      }
    }
  }

  const bpm = extractEmbeddedBpm(metadata);
  const initialKey = extractEmbeddedInitialKey(metadata);
  const sidecarLyrics = embeddedLyrics ? null : (trackSidecar?.lyrics ?? null);
  const libraryName = repos.libraries.getLibraryById(track.libraryId).name;
  const commentTexts = (common.comment ?? [])
    .map((entry) => (typeof entry === 'string' ? entry : (entry?.text ?? '')))
    .filter(Boolean);
  const { isDjRemix, setTag } = detectDjRemixAndSetTag({
    title: resolvedTrackTitle,
    albumTitle: resolvedAlbumTitle,
    filePath: track.filePath,
    libraryName,
    artistRoles: artistCredits.map((c) => c.role ?? 'main'),
    remixerNames: common.remixer,
    grouping: common.grouping,
    comments: commentTexts,
    genres: resolvedGenres,
  });

  const rawTags: Record<string, unknown> = {
    ...(common.comment !== undefined ? { comment: common.comment } : {}),
    ...(common.composer !== undefined ? { composer: common.composer } : {}),
    ...(common.isrc !== undefined ? { isrc: common.isrc } : {}),
    ...(embeddedIds.acoustId ? { acoustId: embeddedIds.acoustId } : {}),
    ...(embeddedIds.barcode ? { barcode: embeddedIds.barcode } : {}),
    ...(bpm !== null ? { bpm } : {}),
    ...(initialKey !== null ? { initialKey } : {}),
    ...(embeddedLyrics ? { lyrics: embeddedLyrics } : {}),
    ...(sidecarLyrics ? { sidecarLyrics } : {}),
  };

  const enrichmentInput: EnrichTrackMetadataInput = {
    trackId: track.id,
    fileHashSha256,
    durationMs,
    codec,
    container,
    bitrateKbps: metadata.format.bitrate
      ? Math.round(metadata.format.bitrate / 1000)
      : null,
    sampleRateHz: metadata.format.sampleRate ?? null,
    channels: metadata.format.numberOfChannels ?? null,
    bitsPerSample: metadata.format.bitsPerSample ?? null,
    title: resolvedTrackTitle,
    trackNumber: resolvedTrackNumber,
    discNumber: resolvedDiscNumber,
    releaseYear: resolvedYear,
    isCompilation,
    releaseType,
    albumTitle: resolvedAlbumTitle,
    sortAlbumTitle: common.albumsort?.trim() || null,
    albumArtistName,
    albumArtistSortName,
    albumMbid: resolvedAlbumMbid,
    albumReleaseGroupId: resolvedAlbumReleaseGroupId,
    artistCredits,
    albumArtistCredits,
    genres: resolvedGenres,
    trackMbid: recordingMbid,
    mbReleaseTrackId: embeddedIds.releaseTrackId,
    replaygainTrackGain: common.replaygain_track_gain?.dB ?? null,
    replaygainTrackPeak: common.replaygain_track_peak?.ratio ?? null,
    replaygainAlbumGain: common.replaygain_album_gain?.dB ?? null,
    replaygainAlbumPeak: common.replaygain_album_peak?.ratio ?? null,
    coverArtPath: resolvedCoverPath,
    albumCoverArtPath: resolvedCoverPath,
    ...(resolvedArtistBio !== null ? { artistBio: resolvedArtistBio } : {}),
    ...(artistImagePath !== null ? { artistImagePath } : {}),
    rawTags,
    isDjRemix,
    setTag,
  };

  return {
    track,
    enrichmentInput,
    embeddedLyrics,
    sidecarLyrics,
  };
}

function commitEnrichmentBatch(
  db: SqliteDatabase | undefined,
  repos: SonoraRepositories,
  preparedList: PreparedTrackEnrichment[],
): number {
  if (preparedList.length === 0) {
    return 0;
  }

  const enrichedCount = repos.catalog.applyTrackEnrichmentBatch(
    preparedList.map((p) => p.enrichmentInput),
  );

  const lyricsItems = preparedList.filter(
    (p) =>
      !(p.track.metadataLockedFields ?? []).includes('lyrics') &&
      (p.embeddedLyrics !== null || p.sidecarLyrics !== null),
  );

  if (lyricsItems.length > 0) {
    const upsertLyrics = () => {
      for (const item of lyricsItems) {
        // Text ohne Zeitangaben ersetzt keinen, der schon mitläuft.
        const text = item.embeddedLyrics ?? item.sidecarLyrics ?? '';
        if (
          !parseLrcContentForCache(text).isSynced &&
          repos.lyrics.getCached(item.track.id)?.isSynced
        ) {
          continue;
        }
        if (item.embeddedLyrics) {
          const parsed = parseLrcContentForCache(item.embeddedLyrics);
          repos.lyrics.upsertCache({
            trackId: item.track.id,
            source: 'embedded',
            isSynced: parsed.isSynced,
            instrumental: false,
            rawLyrics: item.embeddedLyrics,
            lines: parsed.lines,
          });
        } else if (item.sidecarLyrics) {
          const parsed = parseLrcContentForCache(item.sidecarLyrics);
          repos.lyrics.upsertCache({
            trackId: item.track.id,
            source: 'sidecar',
            isSynced: parsed.isSynced,
            instrumental: false,
            rawLyrics: item.sidecarLyrics,
            lines: parsed.lines,
          });
        }
      }
    };

    if (db) {
      db.transaction(upsertLyrics)();
    } else {
      upsertLyrics();
    }
  }

  return enrichedCount;
}

const ARTIST_IMAGE_BATCH_SIZE = 25;
const ARTIST_IMAGE_RETRY_AFTER_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Fetches freely licensed artist portraits (Wikidata/Wikimedia Commons) for
 * artists without an image. Failed lookups are remembered and retried only
 * after 30 days. Returns the number of artists that received a portrait.
 */
export async function enrichMissingArtistImages(params: {
  repos: SonoraRepositories;
  client: OnlineMetadataClient;
  coverCacheDir: string;
  libraryId?: string | undefined;
  signal?: AbortSignal | undefined;
  isStopped?: (() => boolean) | undefined;
  onProgress?: ((done: number, total: number) => void) | undefined;
}): Promise<number> {
  const { repos, client, coverCacheDir, signal } = params;
  if (!readBooleanSetting(repos, 'metadata.lookup_enabled', false)) {
    return 0;
  }
  const generatedHashes = new Set<string>();
  const attempted = new Set<string>();
  let found = 0;
  const checkedBeforeIso = new Date(
    Date.now() - ARTIST_IMAGE_RETRY_AFTER_MS,
  ).toISOString();
  const total = repos.catalog.countArtistsNeedingImage(checkedBeforeIso);

  while (!signal?.aborted && !params.isStopped?.()) {
    const batch = repos.catalog
      .listArtistsNeedingImage({
        limit: ARTIST_IMAGE_BATCH_SIZE,
        checkedBeforeIso,
        libraryId: params.libraryId,
      })
      .filter((a) => !attempted.has(a.id));
    if (batch.length === 0) {
      break;
    }
    for (const artist of batch) {
      if (signal?.aborted || params.isStopped?.()) {
        return found;
      }
      params.onProgress?.(attempted.size, total);
      attempted.add(artist.id);
      try {
        const image = await client.lookupArtistImage({
          artistName: artist.name,
          existingArtistMbid: artist.mbid,
          signal,
        });
        if (image) {
          const imagePath = await cacheCoverImageBytes({
            imageBytes: image.imageBytes,
            ext: image.ext,
            coverCacheDir,
            generatedHashes,
            signal,
          });
          if (
            imagePath &&
            repos.catalog.setArtistOnlineImage({
              artistId: artist.id,
              imagePath,
              attribution: image.attribution,
            })
          ) {
            found += 1;
            continue;
          }
        }
      } catch {
        if (signal?.aborted) {
          return found;
        }
      }
      repos.catalog.markArtistImageChecked(artist.id);
    }
  }
  return found;
}

export async function enrichPendingTracksInline(params: {
  db?: SqliteDatabase | undefined;
  repos: SonoraRepositories;
  libraryId: string;
  coverCacheDir: string;
  concurrency?: number;
  onlineLookupFetch?: typeof fetch | undefined;
  onlineLookupMinIntervalMs?: number | undefined;
  signal?: AbortSignal;
  onTrackFailed?: (track: Track, errorMessage: string) => void;
}): Promise<number> {
  const {
    db,
    repos,
    libraryId,
    coverCacheDir,
    concurrency = DEFAULT_ENRICHMENT_CONCURRENCY,
    onlineLookupFetch,
    onlineLookupMinIntervalMs,
    signal,
    onTrackFailed,
  } = params;

  const caches = createEnrichmentRunCaches(repos, {
    onlineLookupFetch,
    onlineLookupMinIntervalMs,
  });
  const safeConcurrency = Math.max(
    1,
    Math.min(MAX_ENRICHMENT_CONCURRENCY, Math.round(concurrency)),
  );
  const attemptedTrackIds = new Set<string>();
  let totalEnriched = 0;

  while (!signal?.aborted) {
    const pendingBatch = repos.catalog
      .listTracksNeedingEnrichment(libraryId, ENRICHMENT_BATCH_SIZE)
      .filter((t) => !attemptedTrackIds.has(t.id));
    if (pendingBatch.length === 0) {
      break;
    }

    for (const t of pendingBatch) {
      attemptedTrackIds.add(t.id);
    }

    const preparedResults: Array<PreparedTrackEnrichment | null> = new Array(
      pendingBatch.length,
    ).fill(null);
    let cursor = 0;

    const worker = async (): Promise<void> => {
      while (!signal?.aborted) {
        const idx = cursor;
        cursor += 1;
        const track = pendingBatch[idx];
        if (!track) {
          return;
        }
        const trackGuard = createPerTrackTimeoutSignal(signal);
        try {
          preparedResults[idx] = await prepareTrackEnrichment(
            repos,
            track,
            coverCacheDir,
            caches,
            trackGuard.signal,
          );
        } catch (err) {
          if (signal?.aborted && !trackGuard.didTimeout()) {
            return;
          }
          const message = trackGuard.didTimeout()
            ? 'Metadaten-Anreicherung abgebrochen (Zeitüberschreitung nach 25 s)'
            : err instanceof Error
              ? err.message
              : String(err);
          await retryEnrichmentDbWrite(() =>
            repos.catalog.markTrackEnrichmentFailed(track.id, message),
          ).catch(() => {
            // Non-fatal DB error while marking failure
          });
          onTrackFailed?.(track, message);
        } finally {
          trackGuard.cleanup();
        }
        await yieldEventLoop();
      }
    };

    const workers = Array.from(
      { length: Math.min(safeConcurrency, pendingBatch.length) },
      () => worker(),
    );
    await Promise.all(workers);

    if (signal?.aborted) {
      break;
    }

    const validPrepared = preparedResults.filter(
      (item): item is PreparedTrackEnrichment => item !== null,
    );
    if (validPrepared.length > 0) {
      totalEnriched += await retryEnrichmentDbWrite(() =>
        commitEnrichmentBatch(db, repos, validPrepared),
      );
    }
  }

  return totalEnriched;
}

export class BackgroundEnrichmentManager {
  private readonly db: SqliteDatabase;
  private readonly repos: SonoraRepositories;
  private readonly coverCacheDir: string;
  private readonly concurrency: number;
  private readonly onlineLookupFetch: typeof fetch | undefined;
  private readonly onlineLookupMinIntervalMs: number | undefined;
  private readonly onBatchCompleted:
    ((libraryId: string, enrichedCount: number) => void) | undefined;
  private readonly onLibraryEnriched: ((libraryId: string) => void) | undefined;
  private readonly logger: BackgroundEnrichmentManagerOptions['logger'];

  private paused = false;
  private closed = false;
  private loopPromise: Promise<void> | null = null;
  private abortController: AbortController | null = null;
  private scanAllLibraries = false;
  private activeRunLocalOnly = false;
  private pendingRunLocalOnly: boolean | null = null;
  private readonly targetLibraryIds = new Set<string>();
  private readonly priorityQueue: string[] = [];
  private readonly inFlightTrackIds = new Set<string>();
  private readonly inFlightLibraryPromises = new Map<
    string,
    Set<Promise<void>>
  >();
  private readonly activeTrackTitles = new Map<string, string>();
  private wakeResolver: (() => void) | null = null;
  private artistImageRun: Promise<number> | null = null;
  private purpose: EnrichmentPurpose = 'new';
  /** Zähler des laufenden Durchgangs. */
  private run = { startedAt: 0, settled: 0, prepared: 0 };
  private albumRun: Promise<void> | null = null;
  private albumAbort: AbortController | null = null;
  private albumProgress: {
    startedAt: number;
    done: number;
    title: string | null;
  } | null = null;
  private albumProblem: string | null = null;
  /** „Alles neu taggen“ fragt MusicBrainz auch ohne die Einstellung. */
  private isRetagging = false;
  private portraits: { startedAt: number; done: number; total: number } | null =
    null;

  constructor(options: BackgroundEnrichmentManagerOptions) {
    this.db = options.db;
    this.repos = createRepositories(options.db);
    this.coverCacheDir = options.coverCacheDir;
    this.concurrency = Math.max(
      1,
      Math.min(
        MAX_ENRICHMENT_CONCURRENCY,
        Math.round(options.concurrency ?? DEFAULT_ENRICHMENT_CONCURRENCY),
      ),
    );
    this.onlineLookupFetch = options.onlineLookupFetch;
    this.onlineLookupMinIntervalMs = options.onlineLookupMinIntervalMs;
    this.onBatchCompleted = options.onBatchCompleted;
    this.onLibraryEnriched = options.onLibraryEnriched;
    this.logger = options.logger;
  }

  public start(
    libraryId?: string,
    options?: { localOnly?: boolean; purpose?: EnrichmentPurpose },
  ): void {
    if (this.closed || !this.db.open) {
      this.closed = true;
      return;
    }
    this.paused = false;
    if (options?.purpose || !this.loopPromise) {
      this.purpose = options?.purpose ?? 'new';
    }
    if (libraryId) {
      this.targetLibraryIds.add(libraryId);
    } else {
      this.scanAllLibraries = true;
    }

    if (this.wakeResolver) {
      const resolve = this.wakeResolver;
      this.wakeResolver = null;
      resolve();
    }

    const requestedLocalOnly = options?.localOnly ?? false;
    if (this.loopPromise) {
      if (
        requestedLocalOnly !== this.activeRunLocalOnly ||
        this.abortController?.signal.aborted
      ) {
        this.pendingRunLocalOnly = requestedLocalOnly;
        this.abortController?.abort();
      }
      return;
    }

    this.launchLoop(requestedLocalOnly);
  }

  /**
   * Liest alle Angaben frisch aus den Dateien und vergleicht danach jedes Album
   * mit MusicBrainz. Von Hand gesetzte Angaben bleiben.
   */
  public retag(libraryId?: string): number {
    if (this.closed || !this.db.open) return 0;
    const count = this.repos.catalog.requeueTracksForLocalMetadata(
      libraryId ? { libraryId } : undefined,
    );
    this.repos.albumMatches.reopenAll(libraryId);
    this.isRetagging = true;
    this.start(libraryId, { localOnly: true, purpose: 'tags' });
    return count;
  }

  /** Vergleicht offene Alben; höchstens ein Durchgang läuft gleichzeitig. */
  public matchAlbums(): Promise<void> {
    if (this.albumRun) return this.albumRun;
    if (
      this.closed ||
      this.paused ||
      !this.db.open ||
      !(
        this.isRetagging ||
        readBooleanSetting(this.repos, 'metadata.lookup_enabled', false)
      )
    ) {
      return Promise.resolve();
    }
    const controller = new AbortController();
    this.albumAbort = controller;
    this.albumProblem = null;
    this.albumRun = this.runAlbumMatching(controller.signal)
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        this.albumProblem =
          err instanceof UpstreamError
            ? err.message
            : 'Der Abgleich der Alben wurde unterbrochen.';
        this.logger?.warn?.({ err }, 'Album matching stopped');
      })
      .finally(() => {
        this.albumRun = null;
        this.albumAbort = null;
        this.albumProgress = null;
        if (!controller.signal.aborted) this.isRetagging = false;
      });
    return this.albumRun;
  }

  private async runAlbumMatching(signal: AbortSignal): Promise<void> {
    const client = createOnlineMetadataClient({
      ...(this.onlineLookupFetch !== undefined
        ? { fetchImpl: this.onlineLookupFetch }
        : {}),
      ...(this.onlineLookupMinIntervalMs !== undefined
        ? { minIntervalMs: this.onlineLookupMinIntervalMs }
        : {}),
    });
    const { albumMatches } = this.repos;
    const progress = { startedAt: Date.now(), done: 0, title: null };
    this.albumProgress = progress;
    let hasMatches = false;
    while (!signal.aborted && this.db.open) {
      const [albumId] = albumMatches.listOpenAlbumIds(1);
      if (albumId === undefined) break;
      const album = albumMatches.getAlbum(albumId);
      if (album) {
        this.albumProgress = { ...progress, title: album.title };
        const releases = await client.findAlbumReleases({
          album,
          signal,
          isEnough: (release) => {
            const { isMatch, distance } = compareAlbum(album, release);
            return isMatch && distance < 0.05;
          },
        });
        if (signal.aborted || !this.db.open) return;
        const best = pickRelease(album, releases);
        if (best) {
          await retryEnrichmentDbWrite(() => {
            albumMatches.applyMatch(albumId, toAlbumMatch(album, best));
          });
          hasMatches = true;
        }
      }
      await retryEnrichmentDbWrite(() => {
        albumMatches.markChecked(albumId);
      });
      progress.done += 1;
    }
    if (hasMatches && !signal.aborted) this.mergeSplitAlbums();
  }

  private launchLoop(localOnly: boolean): void {
    if (this.closed || this.paused || !this.db.open || this.loopPromise) {
      return;
    }
    const controller = new AbortController();
    this.abortController = controller;
    this.activeRunLocalOnly = localOnly;
    this.pendingRunLocalOnly = null;
    let runErrored = false;
    this.run = { startedAt: Date.now(), settled: 0, prepared: 0 };

    this.loopPromise = this.runLoop(controller.signal, localOnly)
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          runErrored = true;
        }
        if (
          !this.closed &&
          !this.paused &&
          !controller.signal.aborted &&
          this.db.open
        ) {
          this.logger?.warn?.(
            { err },
            'Background enrichment loop exited with error',
          );
        }
      })
      .finally(() => {
        if (this.abortController === controller) {
          this.abortController = null;
        }
        this.loopPromise = null;
        this.activeTrackTitles.clear();
        const nextLocalOnly = this.pendingRunLocalOnly ?? false;
        this.pendingRunLocalOnly = null;
        if (
          !runErrored &&
          !this.paused &&
          !this.closed &&
          this.db.open &&
          (this.targetLibraryIds.size > 0 ||
            this.scanAllLibraries ||
            this.priorityQueue.length > 0)
        ) {
          this.launchLoop(nextLocalOnly);
        }
      });
  }

  public prioritizeTrack(trackId: string): void {
    if (this.closed) {
      return;
    }
    const existingIdx = this.priorityQueue.indexOf(trackId);
    if (existingIdx !== -1) {
      this.priorityQueue.splice(existingIdx, 1);
    }
    this.priorityQueue.unshift(trackId);
    this.start(
      undefined,
      this.loopPromise ? { localOnly: this.activeRunLocalOnly } : undefined,
    );
  }

  public getStatus(): EnrichmentStatusSnapshot {
    const stats = this.repos.catalog.getEnrichmentStats();
    const firstActive = this.activeTrackTitles.entries().next();
    const running = this.loopPromise !== null && !this.paused && !this.closed;
    return {
      ...stats,
      running,
      progress: this.describeProgress(running, stats.discoveredCount),
      albums: {
        ...this.repos.albumMatches.getStats(),
        problem: this.albumProblem,
      },
      currentTrackId: firstActive.done ? null : firstActive.value[0],
      currentTrackTitle: firstActive.done
        ? running
          ? null
          : (this.albumProgress?.title ?? null)
        : firstActive.value[1],
    };
  }

  private describeProgress(running: boolean, open: number): JobProgress | null {
    if (running) {
      const { startedAt, settled, prepared } = this.run;
      return {
        kind: this.purpose,
        done: settled + Math.min(prepared, open),
        total: settled + open,
        elapsedMs: Date.now() - startedAt,
      };
    }
    if (this.albumProgress) {
      const { startedAt, done } = this.albumProgress;
      return {
        kind: 'albums',
        done,
        total: done + this.repos.albumMatches.countOpenAlbums(),
        elapsedMs: Date.now() - startedAt,
      };
    }
    if (!this.portraits) return null;
    const { startedAt, done, total } = this.portraits;
    return {
      kind: 'portraits',
      done: Math.min(done, total),
      total,
      elapsedMs: Date.now() - startedAt,
    };
  }

  public pause(): void {
    this.paused = true;
    this.abortController?.abort();
    this.albumAbort?.abort();
    if (this.wakeResolver) {
      const resolve = this.wakeResolver;
      this.wakeResolver = null;
      resolve();
    }
  }

  public async waitForIdle(): Promise<void> {
    while (this.loopPromise) {
      await this.loopPromise;
    }
  }

  public async close(): Promise<void> {
    this.closed = true;
    this.pause();
    const pending: Promise<unknown>[] = [];
    if (this.loopPromise) {
      pending.push(this.loopPromise);
    }
    if (this.artistImageRun) {
      pending.push(this.artistImageRun);
    }
    if (this.albumRun) {
      pending.push(this.albumRun);
    }
    if (pending.length === 0) {
      return;
    }
    await Promise.race([
      Promise.allSettled(pending),
      new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 5000);
        timer.unref();
      }),
    ]);
  }

  public async enrichLibraryPending(
    libraryId: string,
    signal?: AbortSignal,
  ): Promise<number> {
    if (this.closed || signal?.aborted) {
      return 0;
    }

    const caches = createEnrichmentRunCaches(this.repos, {
      onlineLookupFetch: this.onlineLookupFetch,
      onlineLookupMinIntervalMs: this.onlineLookupMinIntervalMs,
    });
    let totalEnriched = 0;

    while (!this.closed && !signal?.aborted) {
      const candidates = this.repos.catalog.listTracksNeedingEnrichment(
        libraryId,
        ENRICHMENT_BATCH_SIZE * 2,
      );
      if (candidates.length === 0) {
        break;
      }

      const batch = candidates
        .filter((t) => !this.inFlightTrackIds.has(t.id))
        .slice(0, ENRICHMENT_BATCH_SIZE);

      if (batch.length === 0) {
        // Remaining tracks for this library are currently in-flight on the background loop; wait for them.
        const activePromises = this.inFlightLibraryPromises.get(libraryId);
        if (activePromises && activePromises.size > 0) {
          await Promise.allSettled(Array.from(activePromises));
          continue;
        }
        break;
      }

      const batchCount = await this.processTrackBatch(
        libraryId,
        batch,
        caches,
        signal,
      );
      totalEnriched += batchCount;
    }

    if (
      !this.closed &&
      !signal?.aborted &&
      this.repos.catalog.listTracksNeedingEnrichment(libraryId, 1).length === 0
    ) {
      this.safeNotifyLibraryEnriched(libraryId);
    }

    await this.enrichArtistImages(signal);

    return totalEnriched;
  }

  /** Fetches missing, freely licensed artist portraits (single run at a time). */
  public async enrichArtistImages(signal?: AbortSignal): Promise<number> {
    if (this.closed || this.paused || signal?.aborted || !this.db.open) {
      return 0;
    }
    if (this.artistImageRun) {
      return this.artistImageRun;
    }
    const client = createOnlineMetadataClient({
      ...(this.onlineLookupFetch !== undefined
        ? { fetchImpl: this.onlineLookupFetch }
        : {}),
      ...(this.onlineLookupMinIntervalMs !== undefined
        ? { minIntervalMs: this.onlineLookupMinIntervalMs }
        : {}),
    });
    const run = enrichMissingArtistImages({
      repos: this.repos,
      client,
      coverCacheDir: this.coverCacheDir,
      signal,
      isStopped: () => this.closed || this.paused || !this.db.open,
      onProgress: (done, total) => {
        this.portraits ??= { startedAt: Date.now(), done, total };
        this.portraits.done = done;
      },
    })
      .catch((err: unknown) => {
        this.logger?.warn?.({ err }, 'Artist image enrichment failed');
        return 0;
      })
      .finally(() => {
        this.artistImageRun = null;
        this.portraits = null;
      });
    this.artistImageRun = run;
    return run;
  }

  private safeNotifyBatchCompleted(
    libraryId: string,
    enrichedCount: number,
  ): void {
    if (!this.onBatchCompleted || enrichedCount <= 0) {
      return;
    }
    try {
      this.onBatchCompleted(libraryId, enrichedCount);
    } catch (err) {
      this.logger?.warn?.(
        { err, libraryId },
        'onBatchCompleted callback failed',
      );
    }
  }

  /** Heilt Alben, die beim Einlesen in mehrere Teile zerfallen sind. */
  public mergeSplitAlbums(): void {
    if (this.closed || !this.db.open) return;
    try {
      const merged = this.repos.catalog.mergeSplitAlbums();
      if (merged > 0) this.logger?.info?.({ merged }, 'Merged split albums');
    } catch (err) {
      this.logger?.warn?.({ err }, 'Merging split albums failed');
    }
  }

  private safeNotifyLibraryEnriched(libraryId: string): void {
    this.mergeSplitAlbums();
    if (!this.onLibraryEnriched) {
      return;
    }
    try {
      this.onLibraryEnriched(libraryId);
    } catch (err) {
      this.logger?.warn?.(
        { err, libraryId },
        'onLibraryEnriched callback failed',
      );
    }
  }

  private async processTrackBatch(
    libraryId: string,
    batch: Track[],
    caches: EnrichmentRunCaches,
    signal?: AbortSignal,
  ): Promise<number> {
    if (batch.length === 0 || signal?.aborted) {
      return 0;
    }

    const trackPromiseSet =
      this.inFlightLibraryPromises.get(libraryId) ?? new Set<Promise<void>>();
    this.inFlightLibraryPromises.set(libraryId, trackPromiseSet);

    let resolveBatchTracker: (() => void) | undefined;
    const batchTrackerPromise = new Promise<void>((resolve) => {
      resolveBatchTracker = resolve;
    });
    trackPromiseSet.add(batchTrackerPromise);

    for (const t of batch) {
      this.inFlightTrackIds.add(t.id);
    }

    const run = this.run;
    let preparedHere = 0;
    try {
      const preparedResults: Array<PreparedTrackEnrichment | null> = new Array(
        batch.length,
      ).fill(null);
      let cursor = 0;

      const worker = async (): Promise<void> => {
        while (!this.paused && !this.closed && !signal?.aborted) {
          // Always check priority queue first so user-selected tracks enrich immediately
          if (this.priorityQueue.length > 0) {
            const prioId = this.priorityQueue.shift();
            if (prioId && !this.inFlightTrackIds.has(prioId)) {
              await this.processPriorityTrack(prioId, caches, signal);
            }
          }

          const idx = cursor;
          cursor += 1;
          const track = batch[idx];
          if (!track) {
            return;
          }

          this.activeTrackTitles.set(track.id, track.title);
          const trackGuard = createPerTrackTimeoutSignal(signal);
          try {
            preparedResults[idx] = await prepareTrackEnrichment(
              this.repos,
              track,
              this.coverCacheDir,
              caches,
              trackGuard.signal,
            );
            run.prepared += 1;
            preparedHere += 1;
          } catch (err) {
            if (
              (this.paused || this.closed || signal?.aborted) &&
              !trackGuard.didTimeout()
            ) {
              return;
            }
            const msg = trackGuard.didTimeout()
              ? 'Metadaten-Anreicherung abgebrochen (Zeitüberschreitung nach 25 s)'
              : err instanceof Error
                ? err.message
                : String(err);
            await retryEnrichmentDbWrite(() =>
              this.repos.catalog.markTrackEnrichmentFailed(track.id, msg),
            ).catch(() => {
              // Ignore secondary markFailed DB errors
            });
            run.settled += 1;
            this.logger?.warn?.(
              { err, trackId: track.id, filePath: track.filePath },
              'Phase 2 track enrichment failed',
            );
          } finally {
            trackGuard.cleanup();
            this.activeTrackTitles.delete(track.id);
          }

          await yieldEventLoop();
        }
      };

      const workers = Array.from(
        { length: Math.min(this.concurrency, batch.length) },
        () => worker(),
      );
      await Promise.all(workers);

      const validPrepared = preparedResults.filter(
        (item): item is PreparedTrackEnrichment => item !== null,
      );
      if (validPrepared.length === 0) {
        return 0;
      }

      let enrichedCount = 0;
      try {
        enrichedCount = await retryEnrichmentDbWrite(() =>
          commitEnrichmentBatch(this.db, this.repos, validPrepared),
        );
      } catch (batchCommitErr) {
        this.logger?.warn?.(
          { err: batchCommitErr, libraryId, batchSize: validPrepared.length },
          'Enrichment batch commit failed; retrying tracks individually',
        );
        for (const single of validPrepared) {
          try {
            enrichedCount += await retryEnrichmentDbWrite(() =>
              commitEnrichmentBatch(this.db, this.repos, [single]),
            );
          } catch (singleErr) {
            try {
              const msg =
                singleErr instanceof Error
                  ? singleErr.message
                  : String(singleErr);
              await retryEnrichmentDbWrite(() =>
                this.repos.catalog.markTrackEnrichmentFailed(
                  single.track.id,
                  msg,
                ),
              );
            } catch {
              // Ignore secondary markFailed DB errors
            }
          }
        }
      }
      if (enrichedCount > 0) {
        this.safeNotifyBatchCompleted(libraryId, enrichedCount);
      }
      run.settled += validPrepared.length;
      return enrichedCount;
    } finally {
      run.prepared -= preparedHere;
      for (const t of batch) {
        this.inFlightTrackIds.delete(t.id);
      }
      trackPromiseSet.delete(batchTrackerPromise);
      if (trackPromiseSet.size === 0) {
        this.inFlightLibraryPromises.delete(libraryId);
      }
      resolveBatchTracker?.();
    }
  }

  private async processPriorityTrack(
    trackId: string,
    caches: EnrichmentRunCaches,
    signal?: AbortSignal,
  ): Promise<void> {
    if (
      this.paused ||
      this.closed ||
      signal?.aborted ||
      this.inFlightTrackIds.has(trackId)
    ) {
      return;
    }

    let track: Track;
    try {
      track = this.repos.catalog.getTrackById(trackId);
    } catch {
      return;
    }

    if (track.deletedAt !== null || track.metadataStatus !== 'discovered') {
      return;
    }

    this.inFlightTrackIds.add(trackId);
    this.activeTrackTitles.set(track.id, track.title);
    try {
      const prepared = await prepareTrackEnrichment(
        this.repos,
        track,
        this.coverCacheDir,
        caches,
        signal,
      );
      const count = commitEnrichmentBatch(this.db, this.repos, [prepared]);
      this.run.settled += 1;
      if (count > 0) {
        this.safeNotifyBatchCompleted(track.libraryId, count);
      }
    } catch (err) {
      if (!this.paused && !this.closed && !signal?.aborted) {
        const msg = err instanceof Error ? err.message : String(err);
        try {
          this.repos.catalog.markTrackEnrichmentFailed(track.id, msg);
        } catch {
          // Ignore secondary markFailed DB errors
        }
        this.logger?.warn?.(
          { err, trackId: track.id, filePath: track.filePath },
          'Priority track enrichment failed',
        );
      }
    } finally {
      this.activeTrackTitles.delete(track.id);
      this.inFlightTrackIds.delete(trackId);
    }
  }

  private async runLoop(signal: AbortSignal, localOnly = false): Promise<void> {
    const caches = createEnrichmentRunCaches(this.repos, {
      localOnly,
      onlineLookupFetch: this.onlineLookupFetch,
      onlineLookupMinIntervalMs: this.onlineLookupMinIntervalMs,
    });
    const completedLibrariesNotified = new Set<string>();

    while (!this.paused && !this.closed && !signal.aborted && this.db.open) {
      if (caches.onlineAlbumCoverCache.size > 24) {
        caches.onlineAlbumCoverCache.clear();
      }
      if (caches.onlineAlbumCache.size > 64) {
        caches.onlineAlbumCache.clear();
      }
      if (caches.folderCoverCache.size > 128) {
        caches.folderCoverCache.clear();
        caches.folderEntriesCache.clear();
      }

      // 1. Drain any prioritized tracks immediately
      if (this.priorityQueue.length > 0) {
        const nextPrioId = this.priorityQueue.shift();
        if (nextPrioId) {
          await this.processPriorityTrack(nextPrioId, caches, signal);
          continue;
        }
      }

      // 2. Pick a targeted library or query across all enabled libraries
      const nextLibraryId = this.targetLibraryIds.values().next();
      const libraryFilter = nextLibraryId.done
        ? undefined
        : nextLibraryId.value;

      if (!libraryFilter && !this.scanAllLibraries) {
        break;
      }

      const candidates = this.repos.catalog.listTracksNeedingEnrichment(
        libraryFilter,
        ENRICHMENT_BATCH_SIZE * 2,
      );
      const batch = candidates
        .filter((t) => !this.inFlightTrackIds.has(t.id))
        .slice(0, ENRICHMENT_BATCH_SIZE);

      if (batch.length === 0) {
        if (libraryFilter) {
          this.targetLibraryIds.delete(libraryFilter);
          if (
            this.repos.catalog.listTracksNeedingEnrichment(libraryFilter, 1)
              .length === 0 &&
            !completedLibrariesNotified.has(libraryFilter)
          ) {
            completedLibrariesNotified.add(libraryFilter);
            this.safeNotifyLibraryEnriched(libraryFilter);
          }
          continue;
        }
        this.scanAllLibraries = false;
        break;
      }

      // Group by libraryId when scanning across libraries so onBatchCompleted / onLibraryEnriched get exact libraryId
      const byLibrary = new Map<string, Track[]>();
      for (const track of batch) {
        const list = byLibrary.get(track.libraryId);
        if (list) {
          list.push(track);
        } else {
          byLibrary.set(track.libraryId, [track]);
        }
      }

      for (const [libId, libBatch] of byLibrary.entries()) {
        if (this.paused || this.closed || signal.aborted) {
          break;
        }
        await this.processTrackBatch(libId, libBatch, caches, signal);
        if (
          !this.paused &&
          !this.closed &&
          !signal.aborted &&
          this.repos.catalog.listTracksNeedingEnrichment(libId, 1).length ===
            0 &&
          !completedLibrariesNotified.has(libId)
        ) {
          completedLibrariesNotified.add(libId);
          this.targetLibraryIds.delete(libId);
          this.safeNotifyLibraryEnriched(libId);
        }
      }
    }

    if (
      (!localOnly || this.isRetagging) &&
      !this.paused &&
      !this.closed &&
      !signal.aborted &&
      this.db.open
    ) {
      // Decouple slow rate-limited external lookups so scan/sync completion never stalls
      void this.matchAlbums().then(() =>
        localOnly ? 0 : this.enrichArtistImages(signal),
      );
    }
  }
}
