import dns from 'node:dns/promises';
import net from 'node:net';
import {
  type AlbumReleaseType,
  isCloudMetadataHost,
  isPrivateOrReservedIpAddress,
  isVariousArtists,
  NotFoundError,
  type OnlineAlbumCandidate,
  type OnlineArtistCandidate,
  type OnlineTrackCandidate,
  UpstreamError,
  validateExternalServiceUrl,
  ValidationError,
  VARIOUS_ARTISTS_MBID,
} from '@sonora/core';
import type { AlbumToMatch } from '@sonora/db';
import type { ReleaseDetails } from './album-matcher.js';

export const DEFAULT_MUSICBRAINZ_BASE_URL = 'https://musicbrainz.org';
export const DEFAULT_COVER_ART_ARCHIVE_BASE_URL = 'https://coverartarchive.org';
export const DEFAULT_WIKIDATA_BASE_URL = 'https://www.wikidata.org';
export const DEFAULT_COMMONS_BASE_URL = 'https://commons.wikimedia.org';
export const SONORA_METADATA_USER_AGENT =
  'Sonora/1.0 (+https://github.com/FinnH2008/Sonora)';

const REQUEST_TIMEOUT_MS = 8_000;
const DEFAULT_MIN_INTERVAL_MS = 1_100;
const MAX_COVER_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_REDIRECT_HOPS = 6;

export interface OnlineCoverArtResult {
  imageBytes: Uint8Array;
  ext: '.jpg' | '.png' | '.webp';
}

export interface CoverArtTarget {
  albumMbid: string | null;
  releaseGroupId: string | null;
}

export interface OnlineReleaseLookupResult {
  albumMbid: string | null;
  albumReleaseGroupId: string | null;
  coverTargets?: ReadonlyArray<CoverArtTarget> | undefined;
  releaseYear: number | null;
  releaseType: AlbumReleaseType | null;
  genres: string[];
  cover: OnlineCoverArtResult | null;
}

export interface LookupReleaseMetadataParams {
  artistName: string;
  albumTitle: string;
  trackTitle?: string | undefined;
  existingAlbumMbid?: string | null | undefined;
  existingReleaseGroupId?: string | null | undefined;
  recordingMbid?: string | null | undefined;
  barcode?: string | null | undefined;
  isrc?: string | null | undefined;
  needCover: boolean;
  signal?: AbortSignal | undefined;
}

export interface FetchCoverForReleaseParams {
  albumMbid?: string | null | undefined;
  releaseGroupId?: string | null | undefined;
  candidateTargets?: ReadonlyArray<CoverArtTarget> | undefined;
  signal?: AbortSignal | undefined;
}

export interface LookupArtistBioParams {
  artistName: string;
  existingArtistMbid?: string | null | undefined;
  signal?: AbortSignal | undefined;
}

export interface OnlineArtistImageResult {
  imageBytes: Uint8Array;
  ext: '.jpg' | '.png' | '.webp';
  /** Human-readable credit incl. author, license and Commons file page. */
  attribution: string;
}

export interface OnlineMetadataClientOptions {
  wikidataBaseUrl?: string | undefined;
  commonsBaseUrl?: string | undefined;
  fetchImpl?: typeof fetch | undefined;
  minIntervalMs?: number | undefined;
  musicBrainzBaseUrl?: string | undefined;
  coverArtBaseUrl?: string | undefined;
}

export interface OnlineMetadataClient {
  lookupReleaseMetadata(
    params: LookupReleaseMetadataParams,
  ): Promise<OnlineReleaseLookupResult | null>;
  fetchCoverForRelease(
    params: FetchCoverForReleaseParams,
  ): Promise<OnlineCoverArtResult | null>;
  lookupArtistBio(params: LookupArtistBioParams): Promise<string | null>;
  /**
   * Looks up a freely licensed artist portrait (MusicBrainz → Wikidata P18 →
   * Wikimedia Commons). Only CC/Public-Domain/GFDL licensed files are returned.
   */
  lookupArtistImage(
    params: LookupArtistBioParams,
  ): Promise<OnlineArtistImageResult | null>;
  searchReleaseCandidates(params: {
    query: string;
    artist?: string | undefined;
    limit?: number | undefined;
    signal?: AbortSignal | undefined;
  }): Promise<OnlineAlbumCandidate[]>;
  /** Wirft `UpstreamError`, wenn MusicBrainz nicht antwortet. */
  searchTrackCandidates(params: {
    query: string;
    artist?: string | undefined;
    durationMs?: number | undefined;
    limit?: number | undefined;
    signal?: AbortSignal | undefined;
  }): Promise<OnlineTrackCandidate[]>;
  /**
   * Holt mögliche Veröffentlichungen eines Albums samt Titellisten. Wirft
   * `UpstreamError`, wenn MusicBrainz nicht antwortet.
   */
  findAlbumReleases(params: {
    album: AlbumToMatch;
    signal?: AbortSignal | undefined;
    /** Prüft nach jeder Liste, ob sich das Weitersuchen erübrigt. */
    isEnough: (release: ReleaseDetails) => boolean;
  }): Promise<ReleaseDetails[]>;
  searchArtistCandidates(params: {
    query: string;
    limit?: number | undefined;
    signal?: AbortSignal | undefined;
  }): Promise<OnlineArtistCandidate[]>;
  downloadImageUrl(
    imageUrl: string,
    signal?: AbortSignal,
  ): Promise<OnlineCoverArtResult | null>;
}

interface MusicBrainzTag {
  name?: string;
  count?: number;
}

interface MusicBrainzReleaseGroup {
  id?: string;
  'first-release-date'?: string;
  'primary-type'?: string;
  'secondary-types'?: string[];
}

interface MusicBrainzRelease {
  id?: string;
  title?: string;
  date?: string;
  status?: string;
  country?: string;
  score?: number;
  'artist-credit'?: Array<{
    name?: string;
    artist?: { id?: string; name?: string };
  }>;
  'release-group'?: MusicBrainzReleaseGroup;
  'track-count'?: number;
  media?: Array<{
    position?: number;
    track?: Array<{ number?: string }>;
    tracks?: Array<{
      position?: number;
      title?: string;
      length?: number | null;
      recording?: MusicBrainzRecording;
    }>;
  }>;
  tags?: MusicBrainzTag[];
}

interface MusicBrainzReleaseSearchResponse {
  releases?: MusicBrainzRelease[];
}

interface MusicBrainzRecording {
  id?: string;
  title?: string;
  score?: number;
  length?: number | null;
  'artist-credit'?: MusicBrainzRelease['artist-credit'];
  releases?: MusicBrainzRelease[];
  tags?: MusicBrainzTag[];
}

interface MusicBrainzRecordingSearchResponse {
  recordings?: MusicBrainzRecording[];
}

interface MusicBrainzArtist {
  id?: string;
  name?: string;
  'sort-name'?: string;
  type?: string;
  country?: string;
  disambiguation?: string;
  area?: { name?: string };
  'life-span'?: { begin?: string; end?: string | null; ended?: boolean };
  tags?: MusicBrainzTag[];
  relations?: Array<{ type?: string; url?: { resource?: string } }>;
}

interface MusicBrainzArtistSearchResponse {
  artists?: MusicBrainzArtist[];
}

interface WikidataEntityResponse {
  entities?: Record<
    string,
    {
      claims?: {
        P18?: Array<{
          rank?: string;
          mainsnak?: { datavalue?: { value?: unknown } };
        }>;
      };
    }
  >;
}

interface CommonsQueryResponse {
  query?: {
    pages?: Record<
      string,
      {
        imageinfo?: Array<{
          url?: string;
          thumburl?: string;
          descriptionurl?: string;
          extmetadata?: Record<string, { value?: string } | undefined>;
        }>;
      }
    >;
  };
}

function stripHtml(value: string): string {
  return value
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/** Accepts only freely reusable Commons licenses (CC, PD, GFDL). */
export function isFreeLicense(license: string): boolean {
  return /^(CC[ -]|CC0|Public domain|PD[ -]|GFDL|Attribution)/i.test(
    license.trim(),
  );
}

function normalizeTextForCompare(value: string): string {
  return value.normalize('NFC').trim().toLocaleLowerCase('en-US');
}

/** „Song (feat. Anna) [Remastered 2011]“ → „song“ */
function reduceTrackTitle(value: string): string {
  return normalizeTextForCompare(
    value
      .replace(/[\u2018\u2019\u02bc]/g, "'")
      .replace(/\s*[([][^)\]]*[)\]]/g, ' ')
      .replace(/\s+(?:feat\.?|ft\.?)\s.*$/i, ' ')
      .replace(/\s+/g, ' '),
  );
}

/** Das eigentliche Album zählt mehr als Single, Sampler oder Konzert. */
const RELEASE_TYPE_ORDER: ReadonlyArray<AlbumReleaseType | null> = [
  'album',
  'ep',
  'single',
  'soundtrack',
  'compilation',
  'live',
  null,
];
const LENGTH_TOLERANCE_MS = 6000;
/** Mehr Titellisten holt der Abgleich je Album nicht; jede kostet eine Sekunde. */
const MAX_RELEASES_PER_ALBUM = 5;

function joinArtistCredit(
  credit: MusicBrainzRelease['artist-credit'],
): string | null {
  return (
    credit
      ?.map((entry) => entry.name ?? entry.artist?.name ?? '')
      .filter(Boolean)
      .join(', ') || null
  );
}

function escapeLucenePhrase(value: string): string {
  return value.replace(/([+\-&|!(){}[\]^"~*?:\\/])/g, '\\$1').trim();
}

function parseReleaseYear(dateStr: string | undefined): number | null {
  if (!dateStr) return null;
  const match = /^(\d{4})/.exec(dateStr.trim());
  if (!match?.[1]) return null;
  const yr = Number.parseInt(match[1], 10);
  return yr >= 1850 && yr <= 2100 ? yr : null;
}

function mapReleaseGroupType(
  rg: MusicBrainzReleaseGroup | undefined,
): AlbumReleaseType | null {
  if (!rg) return null;
  const secondary = (rg['secondary-types'] ?? []).map((s) => s.toLowerCase());
  if (secondary.includes('live')) return 'live';
  if (secondary.includes('soundtrack')) return 'soundtrack';
  if (secondary.includes('compilation')) return 'compilation';

  const primary = rg['primary-type']?.toLowerCase();
  if (primary === 'ep') return 'ep';
  if (primary === 'single') return 'single';
  if (primary === 'album') return 'album';
  return null;
}

function extractTopTags(
  tags: MusicBrainzTag[] | undefined,
  limit = 3,
): string[] {
  if (!tags || tags.length === 0) {
    return [];
  }
  return [...tags]
    .filter((t): t is Required<Pick<MusicBrainzTag, 'name'>> & MusicBrainzTag =>
      Boolean(t.name && t.name.trim().length > 0),
    )
    .sort((a, b) => (b.count ?? 0) - (a.count ?? 0))
    .slice(0, limit)
    .map((t) => t.name.trim().replace(/\b\w/g, (ch) => ch.toUpperCase()));
}

function detectImageExtFromBytes(
  bytes: Uint8Array,
): '.jpg' | '.png' | '.webp' | null {
  if (
    bytes.byteLength >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return '.jpg';
  }
  if (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return '.png';
  }
  if (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return '.webp';
  }
  return null;
}

function formatMusicBrainzArtistBio(artist: MusicBrainzArtist): string | null {
  const parts: string[] = [];
  const typeMap: Record<string, string> = {
    Group: 'Band / Gruppe',
    Person: 'Solokünstler/in',
    Orchestra: 'Orchester',
    Choir: 'Chor',
    Character: 'Musikprojekt',
  };
  if (artist.type && typeMap[artist.type]) {
    parts.push(typeMap[artist.type] ?? artist.type);
  }
  const area = artist.area?.name?.trim() || artist.country?.trim();
  if (area) {
    parts.push(`Herkunft: ${area}`);
  }
  const begin = artist['life-span']?.begin?.trim();
  const end = artist['life-span']?.end?.trim();
  if (begin) {
    parts.push(end ? `Aktiv: ${begin}–${end}` : `Aktiv seit ${begin}`);
  }
  if (artist.disambiguation?.trim()) {
    parts.push(artist.disambiguation.trim());
  }
  const genres = extractTopTags(artist.tags, 3);
  if (genres.length > 0) {
    parts.push(`Stile: ${genres.join(', ')}`);
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}

async function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) {
    return;
  }
  await new Promise<void>((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    timer.unref();
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function toReleaseDetails(release: MusicBrainzRelease): ReleaseDetails | null {
  if (!release.id || !release.title) return null;
  const group = release['release-group'];
  return {
    id: release.id,
    title: release.title,
    artistName: joinArtistCredit(release['artist-credit']),
    isVariousArtists:
      release['artist-credit']?.[0]?.artist?.id === VARIOUS_ARTISTS_MBID,
    releaseGroupId: group?.id ?? null,
    releaseYear:
      parseReleaseYear(group?.['first-release-date']) ??
      parseReleaseYear(release.date),
    releaseType: mapReleaseGroupType(group),
    isOfficial: !release.status || release.status === 'Official',
    tracks: (release.media ?? []).flatMap((medium, index) =>
      (medium.tracks ?? []).flatMap((track, place) =>
        track.recording?.id
          ? [
              {
                recordingId: track.recording.id,
                title: track.title ?? track.recording.title ?? '',
                discNumber: medium.position ?? index + 1,
                trackNumber: track.position ?? place + 1,
                lengthMs: track.length ?? track.recording.length ?? null,
              },
            ]
          : [],
      ),
    ),
  };
}

export function createOnlineMetadataClient(
  options: OnlineMetadataClientOptions = {},
): OnlineMetadataClient {
  const fetchFn = options.fetchImpl ?? fetch;
  const minIntervalMs = Math.max(
    0,
    options.minIntervalMs ?? DEFAULT_MIN_INTERVAL_MS,
  );
  const mbBase = (options.musicBrainzBaseUrl ?? DEFAULT_MUSICBRAINZ_BASE_URL)
    .trim()
    .replace(/\/+$/, '');
  const wikidataBase = (options.wikidataBaseUrl ?? DEFAULT_WIKIDATA_BASE_URL)
    .trim()
    .replace(/\/+$/, '');
  const commonsBase = (options.commonsBaseUrl ?? DEFAULT_COMMONS_BASE_URL)
    .trim()
    .replace(/\/+$/, '');
  const caaBase = (
    options.coverArtBaseUrl ?? DEFAULT_COVER_ART_ARCHIVE_BASE_URL
  )
    .trim()
    .replace(/\/+$/, '');

  let rateQueue: Promise<void> = Promise.resolve();
  let lastRequestAt = 0;

  async function paceMusicBrainzRequest(signal?: AbortSignal): Promise<void> {
    const prev = rateQueue;
    let releaseCurrent!: () => void;
    rateQueue = new Promise<void>((resolve) => {
      releaseCurrent = resolve;
    });
    await prev;
    try {
      if (minIntervalMs > 0 && lastRequestAt > 0) {
        const waitMs = minIntervalMs - (Date.now() - lastRequestAt);
        if (waitMs > 0) {
          await sleepWithAbort(waitMs, signal);
        }
      }
      lastRequestAt = Date.now();
    } finally {
      releaseCurrent();
    }
  }

  const skipDnsLookup = options.fetchImpl !== undefined;

  async function validateAndResolveMetadataUrl(
    rawUrl: string,
    label: string,
  ): Promise<string> {
    const validated = validateExternalServiceUrl(rawUrl, { label });
    if (skipDnsLookup) {
      return validated;
    }
    const parsed = new URL(validated);
    const bareHost = parsed.hostname.replace(/^\[|\]$/g, '');
    if (net.isIP(bareHost) !== 0) {
      return validated;
    }
    let records: Array<{ address: string; family: number }>;
    try {
      records = await Promise.race([
        dns.lookup(bareHost, { all: true, verbatim: true }),
        new Promise<never>((_, reject) => {
          const timer = setTimeout(
            () => reject(new Error('DNS lookup timeout')),
            4_000,
          );
          timer.unref();
        }),
      ]);
    } catch {
      throw new ValidationError(
        `${label}: Der Server unter dieser Adresse wurde nicht gefunden.`,
      );
    }
    for (const record of records) {
      if (isCloudMetadataHost(record.address)) {
        throw new ValidationError(
          `${label}: Diese Adresse ist aus Sicherheitsgründen gesperrt.`,
        );
      }
      if (isPrivateOrReservedIpAddress(record.address)) {
        throw new ValidationError(
          `${label}: Adressen im eigenen Netz sind hier nicht erlaubt.`,
        );
      }
    }
    return validated;
  }

  async function readResponseBytesCapped(
    response: Response,
    maxBytes: number,
  ): Promise<Uint8Array | null> {
    const declaredLen = Number(response.headers.get('content-length') ?? 0);
    if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
      await response.body?.cancel().catch(() => undefined);
      return null;
    }
    if (!response.body) {
      const buf = new Uint8Array(await response.arrayBuffer());
      return buf.byteLength > 0 && buf.byteLength <= maxBytes ? buf : null;
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          total += value.byteLength;
          if (total > maxBytes) {
            await reader.cancel().catch(() => undefined);
            return null;
          }
          chunks.push(value);
        }
      }
    } catch {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    if (total === 0) return null;
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  }

  async function ssrfSafeFetch(
    rawUrl: string,
    acceptHeader: string,
    signal?: AbortSignal,
    rateLimitMusicBrainz = false,
  ): Promise<Response | null> {
    let currentUrl = await validateAndResolveMetadataUrl(
      rawUrl,
      'Online Metadata URL',
    );

    for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop += 1) {
      if (signal?.aborted) {
        return null;
      }
      if (rateLimitMusicBrainz && hop === 0) {
        await paceMusicBrainzRequest(signal);
        if (signal?.aborted) {
          return null;
        }
      }

      const timeoutSignal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
      const combinedSignal = signal
        ? AbortSignal.any([signal, timeoutSignal])
        : timeoutSignal;

      const response = await fetchFn(currentUrl, {
        method: 'GET',
        headers: {
          Accept: acceptHeader,
          'User-Agent': SONORA_METADATA_USER_AGENT,
        },
        redirect: 'manual',
        signal: combinedSignal,
      });

      if (
        response.status === 301 ||
        response.status === 302 ||
        response.status === 303 ||
        response.status === 307 ||
        response.status === 308
      ) {
        await response.body?.cancel().catch(() => undefined);
        const location = response.headers.get('location');
        if (!location) {
          return null;
        }
        const resolved = new URL(location, currentUrl).toString();
        currentUrl = await validateAndResolveMetadataUrl(
          resolved,
          'Online Metadata Redirect URL',
        );
        continue;
      }

      return response;
    }

    return null;
  }

  async function fetchJsonSafely<T>(
    url: string,
    signal?: AbortSignal,
    rateLimitMusicBrainz = true,
  ): Promise<T | null> {
    try {
      const response = await ssrfSafeFetch(
        url,
        'application/json',
        signal,
        rateLimitMusicBrainz,
      );
      if (!response || !response.ok) {
        return null;
      }
      return (await response.json()) as T;
    } catch {
      return null;
    }
  }

  async function fetchCoverArtSafely(
    targets: ReadonlyArray<{
      albumMbid: string | null;
      releaseGroupId: string | null;
    }>,
    signal?: AbortSignal,
  ): Promise<OnlineCoverArtResult | null> {
    const candidatePaths: string[] = [];
    const seenUrls = new Set<string>();
    const pushUrl = (url: string): void => {
      if (!seenUrls.has(url) && candidatePaths.length < 8) {
        seenUrls.add(url);
        candidatePaths.push(url);
      }
    };

    for (const target of targets.slice(0, 4)) {
      if (target.albumMbid) {
        pushUrl(
          `${caaBase}/release/${encodeURIComponent(target.albumMbid)}/front-500`,
        );
      }
      if (target.releaseGroupId) {
        pushUrl(
          `${caaBase}/release-group/${encodeURIComponent(target.releaseGroupId)}/front-500`,
        );
      }
    }

    const primaryTarget = targets[0];
    if (primaryTarget?.albumMbid) {
      pushUrl(
        `${caaBase}/release/${encodeURIComponent(primaryTarget.albumMbid)}/front`,
      );
    }
    if (primaryTarget?.releaseGroupId) {
      pushUrl(
        `${caaBase}/release-group/${encodeURIComponent(primaryTarget.releaseGroupId)}/front`,
      );
    }

    for (const candidateUrl of candidatePaths) {
      if (signal?.aborted) {
        return null;
      }
      try {
        const response = await ssrfSafeFetch(
          candidateUrl,
          'image/jpeg, image/png, image/webp',
          signal,
          false,
        );
        if (!response || !response.ok) {
          continue;
        }
        const buf = await readResponseBytesCapped(
          response,
          MAX_COVER_IMAGE_BYTES,
        );
        if (!buf) {
          continue;
        }
        const ext = detectImageExtFromBytes(buf);
        if (!ext) {
          continue;
        }
        return { imageBytes: buf, ext };
      } catch {
        continue;
      }
    }

    return null;
  }

  /** Wie `fetchJsonSafely`, unterscheidet aber „gibt es nicht“ von „gestört“. */
  async function askMusicBrainz<T>(
    path: string,
    signal?: AbortSignal,
  ): Promise<T | null> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const response = await ssrfSafeFetch(
          `${mbBase}${path}`,
          'application/json',
          signal,
          true,
        );
        if (response?.ok) return (await response.json()) as T;
        if (response?.status === 404 || response?.status === 400) return null;
      } catch {
        // Netz weg, Name nicht auflösbar, Antwort abgeschnitten: noch einmal.
      }
      if (signal?.aborted) break;
      // 503 heißt „zu schnell“; kurz warten hilft fast immer.
      if (attempt < 2) {
        await sleepWithAbort(minIntervalMs * 3 * (attempt + 1), signal);
      }
    }
    throw new UpstreamError(
      'MusicBrainz ist gerade nicht erreichbar. Tippe später noch einmal auf „Neu taggen“.',
    );
  }

  function stripEditionSuffixes(value: string): string {
    return value
      .replace(
        /\s*(?:\((?:[^)]*(?:deluxe|remaster|anniversary|edition|explicit|clean|bonus|disc\s*\d+|cd\s*\d+|expanded|special|version|reissue)[^)]*)\)|\[(?:[^\]]*(?:deluxe|remaster|anniversary|edition|explicit|clean|bonus|disc\s*\d+|cd\s*\d+|expanded|special|version|reissue)[^\]]*)\])\s*$/gi,
        '',
      )
      .trim();
  }

  function rankReleaseCandidates(
    candidates: ReadonlyArray<MusicBrainzRelease>,
    normAlbum: string | null,
  ): MusicBrainzRelease[] {
    return [...candidates].sort((a, b) => {
      if (normAlbum) {
        const aExact =
          a.title && normalizeTextForCompare(a.title) === normAlbum ? 0 : 1;
        const bExact =
          b.title && normalizeTextForCompare(b.title) === normAlbum ? 0 : 1;
        if (aExact !== bExact) return aExact - bExact;
      }
      const aOfficial = a.status?.toLowerCase() === 'official' ? 0 : 1;
      const bOfficial = b.status?.toLowerCase() === 'official' ? 0 : 1;
      if (aOfficial !== bOfficial) return aOfficial - bOfficial;
      return (b.score ?? 0) - (a.score ?? 0);
    });
  }

  async function searchReleasesByQuery(
    albumQuery: string,
    cleanArtist: string,
    signal?: AbortSignal,
  ): Promise<MusicBrainzRelease[]> {
    const terms: string[] = [`release:"${escapeLucenePhrase(albumQuery)}"`];
    if (
      cleanArtist &&
      cleanArtist !== 'Unknown Artist' &&
      cleanArtist !== 'Various Artists'
    ) {
      terms.push(`artist:"${escapeLucenePhrase(cleanArtist)}"`);
    }
    const searchUrl = `${mbBase}/ws/2/release/?query=${encodeURIComponent(terms.join(' AND '))}&fmt=json&limit=8`;
    const searchData = await fetchJsonSafely<MusicBrainzReleaseSearchResponse>(
      searchUrl,
      signal,
      true,
    );
    return searchData?.releases ?? [];
  }

  async function searchReleasesByRecording(
    trackTitle: string,
    cleanArtist: string,
    signal?: AbortSignal,
  ): Promise<MusicBrainzRelease[]> {
    const terms: string[] = [
      `recording:"${escapeLucenePhrase(trackTitle)}"`,
      `artist:"${escapeLucenePhrase(cleanArtist)}"`,
    ];
    const searchUrl = `${mbBase}/ws/2/recording/?query=${encodeURIComponent(terms.join(' AND '))}&fmt=json&limit=5`;
    const searchData =
      await fetchJsonSafely<MusicBrainzRecordingSearchResponse>(
        searchUrl,
        signal,
        true,
      );
    const recordings = (searchData?.recordings ?? []).filter(
      (rec) => rec.score === undefined || rec.score >= 80,
    );
    const releases: MusicBrainzRelease[] = [];
    for (const rec of recordings) {
      if (rec.releases && rec.releases.length > 0) {
        releases.push(...rec.releases);
      }
    }
    return releases;
  }

  /** Alles, was die Datei eindeutig benennt, geht vor der Suche nach Namen. */
  async function findReleasesByIds(
    params: LookupReleaseMetadataParams,
    normAlbum: string | null,
  ): Promise<MusicBrainzRelease[]> {
    const { signal } = params;
    if (params.existingAlbumMbid) {
      const release = await fetchJsonSafely<MusicBrainzRelease>(
        `${mbBase}/ws/2/release/${encodeURIComponent(params.existingAlbumMbid)}?inc=release-groups+tags&fmt=json`,
        signal,
        true,
      );
      if (release) return [release];
    }
    if (params.existingReleaseGroupId) {
      const data = await fetchJsonSafely<MusicBrainzReleaseSearchResponse>(
        `${mbBase}/ws/2/release?release-group=${encodeURIComponent(params.existingReleaseGroupId)}&inc=release-groups+tags&fmt=json&limit=25`,
        signal,
        true,
      );
      if (data?.releases?.length) {
        return rankReleaseCandidates(data.releases, normAlbum);
      }
    }
    if (params.barcode) {
      const data = await fetchJsonSafely<MusicBrainzReleaseSearchResponse>(
        `${mbBase}/ws/2/release/?query=${encodeURIComponent(`barcode:${params.barcode}`)}&fmt=json&limit=5`,
        signal,
        true,
      );
      if (data?.releases?.length) {
        return rankReleaseCandidates(data.releases, normAlbum);
      }
    }
    // Eine Aufnahme steckt oft auch auf Samplern: Der Albumname entscheidet.
    const pickAlbum = (
      recordings: ReadonlyArray<MusicBrainzRecording | null>,
    ): MusicBrainzRelease[] =>
      rankReleaseCandidates(
        recordings
          .flatMap((recording) =>
            (recording?.releases ?? []).map((release) => ({
              ...release,
              tags: release.tags ?? recording?.tags ?? [],
            })),
          )
          .filter(
            (release) =>
              normAlbum === null ||
              (release.title &&
                normalizeTextForCompare(release.title) === normAlbum),
          ),
        normAlbum,
      );
    if (params.recordingMbid) {
      const found = pickAlbum([
        await fetchJsonSafely<MusicBrainzRecording>(
          `${mbBase}/ws/2/recording/${encodeURIComponent(params.recordingMbid)}?inc=releases+release-groups+tags&fmt=json`,
          signal,
          true,
        ),
      ]);
      if (found.length > 0) return found;
    }
    if (params.isrc) {
      const data = await fetchJsonSafely<MusicBrainzRecordingSearchResponse>(
        `${mbBase}/ws/2/recording/?query=${encodeURIComponent(`isrc:${params.isrc}`)}&fmt=json&limit=5`,
        signal,
        true,
      );
      return pickAlbum(data?.recordings ?? []);
    }
    return [];
  }

  return {
    async lookupReleaseMetadata(
      params: LookupReleaseMetadataParams,
    ): Promise<OnlineReleaseLookupResult | null> {
      const cleanAlbum = params.albumTitle.trim();
      const cleanArtist = params.artistName.trim();
      const cleanTrack = params.trackTitle?.trim() ?? '';
      const hasUsableAlbum = Boolean(
        cleanAlbum && cleanAlbum !== 'Unknown Album',
      );
      const hasUsableArtist = Boolean(
        cleanArtist &&
        cleanArtist !== 'Unknown Artist' &&
        cleanArtist !== 'Various Artists',
      );
      const hasUsableTrack = cleanTrack.length > 0;

      if (
        params.signal?.aborted ||
        (!params.existingAlbumMbid &&
          !params.existingReleaseGroupId &&
          !params.recordingMbid &&
          !params.barcode &&
          !params.isrc &&
          (!hasUsableAlbum ||
            !cleanArtist ||
            cleanArtist === 'Unknown Artist') &&
          !(hasUsableTrack && hasUsableArtist))
      ) {
        return null;
      }

      let candidateReleases = await findReleasesByIds(
        params,
        hasUsableAlbum ? normalizeTextForCompare(cleanAlbum) : null,
      );

      if (candidateReleases.length === 0 && hasUsableAlbum) {
        const rawCandidates = await searchReleasesByQuery(
          cleanAlbum,
          cleanArtist,
          params.signal,
        );
        candidateReleases = rawCandidates;

        if (candidateReleases.length === 0) {
          const strippedAlbum = stripEditionSuffixes(cleanAlbum);
          if (strippedAlbum && strippedAlbum !== cleanAlbum) {
            candidateReleases = await searchReleasesByQuery(
              strippedAlbum,
              cleanArtist,
              params.signal,
            );
          }
        }

        if (
          candidateReleases.length === 0 &&
          hasUsableTrack &&
          hasUsableArtist
        ) {
          candidateReleases = await searchReleasesByRecording(
            cleanTrack,
            cleanArtist,
            params.signal,
          );
        }

        if (candidateReleases.length > 0) {
          candidateReleases = rankReleaseCandidates(
            candidateReleases,
            normalizeTextForCompare(cleanAlbum),
          );
        }
      } else if (
        candidateReleases.length === 0 &&
        !hasUsableAlbum &&
        hasUsableTrack &&
        hasUsableArtist
      ) {
        const recordingReleases = await searchReleasesByRecording(
          cleanTrack,
          cleanArtist,
          params.signal,
        );
        if (recordingReleases.length > 0) {
          candidateReleases = rankReleaseCandidates(recordingReleases, null);
        }
      }

      const release = candidateReleases[0] ?? null;
      const resolvedMbid = release?.id ?? params.existingAlbumMbid ?? null;
      const resolvedRgId =
        release?.['release-group']?.id ?? params.existingReleaseGroupId ?? null;
      const releaseYear = parseReleaseYear(release?.date);
      const releaseType = mapReleaseGroupType(release?.['release-group']);
      const genres = extractTopTags(release?.tags, 3);

      const targets: CoverArtTarget[] = [];
      if (resolvedMbid || resolvedRgId) {
        targets.push({
          albumMbid: resolvedMbid,
          releaseGroupId: resolvedRgId,
        });
      }
      for (const candidate of candidateReleases) {
        const cMbid = candidate.id ?? null;
        const cRgId = candidate['release-group']?.id ?? null;
        if (!cMbid && !cRgId) continue;
        if (
          !targets.some(
            (t) => t.albumMbid === cMbid && t.releaseGroupId === cRgId,
          )
        ) {
          targets.push({ albumMbid: cMbid, releaseGroupId: cRgId });
        }
      }

      let cover: OnlineCoverArtResult | null = null;
      if (params.needCover && targets.length > 0) {
        cover = await fetchCoverArtSafely(targets, params.signal);
      }

      if (
        !resolvedMbid &&
        !resolvedRgId &&
        releaseYear === null &&
        releaseType === null &&
        genres.length === 0 &&
        cover === null
      ) {
        return null;
      }

      return {
        albumMbid: resolvedMbid,
        albumReleaseGroupId: resolvedRgId,
        coverTargets: targets,
        releaseYear,
        releaseType,
        genres,
        cover,
      };
    },

    async fetchCoverForRelease(
      params: FetchCoverForReleaseParams,
    ): Promise<OnlineCoverArtResult | null> {
      const albumMbid = params.albumMbid ?? null;
      const releaseGroupId = params.releaseGroupId ?? null;
      const targets: CoverArtTarget[] = [];
      if (albumMbid || releaseGroupId) {
        targets.push({ albumMbid, releaseGroupId });
      }
      for (const candidate of params.candidateTargets ?? []) {
        if (!candidate.albumMbid && !candidate.releaseGroupId) continue;
        if (
          !targets.some(
            (t) =>
              t.albumMbid === candidate.albumMbid &&
              t.releaseGroupId === candidate.releaseGroupId,
          )
        ) {
          targets.push(candidate);
        }
      }
      if (targets.length === 0 || params.signal?.aborted) {
        return null;
      }
      return fetchCoverArtSafely(targets, params.signal);
    },

    async lookupArtistBio(
      params: LookupArtistBioParams,
    ): Promise<string | null> {
      const cleanArtist = params.artistName.trim();
      if (
        params.signal?.aborted ||
        (!params.existingArtistMbid &&
          (!cleanArtist ||
            cleanArtist === 'Unknown Artist' ||
            cleanArtist === 'Various Artists'))
      ) {
        return null;
      }

      let artist: MusicBrainzArtist | null = null;
      if (params.existingArtistMbid) {
        const directUrl = `${mbBase}/ws/2/artist/${encodeURIComponent(params.existingArtistMbid)}?inc=tags&fmt=json`;
        artist = await fetchJsonSafely<MusicBrainzArtist>(
          directUrl,
          params.signal,
          true,
        );
      }

      if (!artist && cleanArtist) {
        const query = `artist:"${escapeLucenePhrase(cleanArtist)}"`;
        const searchUrl = `${mbBase}/ws/2/artist/?query=${encodeURIComponent(query)}&fmt=json&limit=2`;
        const searchData =
          await fetchJsonSafely<MusicBrainzArtistSearchResponse>(
            searchUrl,
            params.signal,
            true,
          );
        const candidates = searchData?.artists ?? [];
        const normArtist = normalizeTextForCompare(cleanArtist);
        artist =
          candidates.find(
            (a) => a.name && normalizeTextForCompare(a.name) === normArtist,
          ) ??
          candidates[0] ??
          null;
      }

      return artist ? formatMusicBrainzArtistBio(artist) : null;
    },

    async lookupArtistImage(
      params: LookupArtistBioParams,
    ): Promise<OnlineArtistImageResult | null> {
      const cleanArtist = params.artistName.trim();
      const signal = params.signal;
      if (
        signal?.aborted ||
        (!params.existingArtistMbid &&
          (!cleanArtist ||
            cleanArtist === 'Unknown Artist' ||
            cleanArtist === 'Various Artists'))
      ) {
        return null;
      }

      let artistId = params.existingArtistMbid ?? null;
      if (!artistId) {
        const query = `artist:"${escapeLucenePhrase(cleanArtist)}"`;
        const searchData =
          await fetchJsonSafely<MusicBrainzArtistSearchResponse>(
            `${mbBase}/ws/2/artist/?query=${encodeURIComponent(query)}&fmt=json&limit=5`,
            signal,
            true,
          );
        const normArtist = normalizeTextForCompare(cleanArtist);
        // Portraits require an exact name match to avoid showing the wrong person.
        const exact = (searchData?.artists ?? []).find(
          (a) =>
            a.id && a.name && normalizeTextForCompare(a.name) === normArtist,
        );
        artistId = exact?.id ?? null;
      }
      if (!artistId) {
        return null;
      }

      const artist = await fetchJsonSafely<MusicBrainzArtist>(
        `${mbBase}/ws/2/artist/${encodeURIComponent(artistId)}?inc=url-rels&fmt=json`,
        signal,
        true,
      );
      const relations = artist?.relations ?? [];

      const fileNames: string[] = [];
      const wikidataRel = relations.find(
        (r) => r.type === 'wikidata' && r.url?.resource,
      );
      const qid = wikidataRel?.url?.resource?.match(/\/(Q\d+)(?:[/?#]|$)/)?.[1];
      if (qid) {
        const entity = await fetchJsonSafely<WikidataEntityResponse>(
          `${wikidataBase}/wiki/Special:EntityData/${encodeURIComponent(qid)}.json`,
          signal,
          false,
        );
        const claims = entity?.entities?.[qid]?.claims?.P18 ?? [];
        for (const claim of claims) {
          const value = claim.mainsnak?.datavalue?.value;
          if (
            claim.rank !== 'deprecated' &&
            typeof value === 'string' &&
            value
          ) {
            fileNames.push(value);
          }
        }
      }
      for (const rel of relations) {
        const resource = rel.type === 'image' ? rel.url?.resource : undefined;
        const match = resource?.match(
          /^https?:\/\/commons\.wikimedia\.org\/wiki\/File:(.+)$/i,
        );
        if (match?.[1]) {
          try {
            fileNames.push(decodeURIComponent(match[1]).replace(/_/g, ' '));
          } catch {
            // ignore malformed relation URLs
          }
        }
      }

      for (const fileName of fileNames.slice(0, 3)) {
        if (signal?.aborted) {
          return null;
        }
        const info = await fetchJsonSafely<CommonsQueryResponse>(
          `${commonsBase}/w/api.php?action=query&format=json&prop=imageinfo&iiprop=url%7Cextmetadata&iiurlwidth=800&titles=${encodeURIComponent(`File:${fileName}`)}`,
          signal,
          false,
        );
        const page = Object.values(info?.query?.pages ?? {})[0];
        const imageInfo = page?.imageinfo?.[0];
        const meta = imageInfo?.extmetadata;
        const license = stripHtml(meta?.LicenseShortName?.value ?? '');
        if (!imageInfo || !isFreeLicense(license)) {
          continue;
        }
        const downloadUrl = imageInfo.thumburl ?? imageInfo.url;
        if (!downloadUrl) {
          continue;
        }
        try {
          const response = await ssrfSafeFetch(
            downloadUrl,
            'image/jpeg, image/png, image/webp',
            signal,
            false,
          );
          if (!response || !response.ok) {
            continue;
          }
          const buf = await readResponseBytesCapped(
            response,
            MAX_COVER_IMAGE_BYTES,
          );
          if (!buf) {
            continue;
          }
          const ext = detectImageExtFromBytes(buf);
          if (!ext) {
            continue;
          }
          const author = stripHtml(meta?.Artist?.value ?? '').slice(0, 200);
          const credit = [
            author || null,
            license,
            imageInfo.descriptionurl ?? `${commonsBase}/wiki/File:${fileName}`,
          ]
            .filter(Boolean)
            .join(' · ');
          return { imageBytes: buf, ext, attribution: credit.slice(0, 500) };
        } catch {
          continue;
        }
      }
      return null;
    },

    async searchReleaseCandidates({
      query,
      artist,
      limit = 6,
      signal,
    }): Promise<OnlineAlbumCandidate[]> {
      const safeQuery = escapeLucenePhrase(query.trim());
      if (!safeQuery) return [];
      const luceneParts = [`release:"${safeQuery}"`];
      if (artist && artist.trim().length > 0) {
        luceneParts.push(`artist:"${escapeLucenePhrase(artist.trim())}"`);
      }
      const clampedLimit = Math.max(1, Math.min(10, limit));
      const url = `${mbBase}/ws/2/release?query=${encodeURIComponent(luceneParts.join(' AND '))}&fmt=json&limit=${String(clampedLimit)}`;
      const data = await fetchJsonSafely<{ releases?: MusicBrainzRelease[] }>(
        url,
        signal,
        true,
      );
      const releases = data?.releases ?? [];
      const seen = new Set<string>();
      const results: OnlineAlbumCandidate[] = [];
      for (const rel of releases) {
        if (!rel.id || !rel.title) continue;
        const rgId = rel['release-group']?.id ?? null;
        const dedupeKey = rgId ?? rel.id;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        const artistName =
          rel['artist-credit']
            ?.map((c) => c.name ?? c.artist?.name ?? '')
            .filter(Boolean)
            .join(', ') || null;
        results.push({
          kind: 'album',
          mbid: rel.id,
          releaseGroupId: rgId,
          title: rel.title,
          artistName,
          releaseYear: parseReleaseYear(rel.date),
          releaseType: mapReleaseGroupType(rel['release-group']),
          country: rel.country ?? null,
          coverPreviewUrl: `${caaBase}/release/${encodeURIComponent(rel.id)}/front-250`,
          genres: extractTopTags(rel.tags, 4),
        });
      }
      return results;
    },

    async searchTrackCandidates({
      query,
      artist,
      durationMs,
      limit = 8,
      signal,
    }): Promise<OnlineTrackCandidate[]> {
      const wanted = reduceTrackTitle(query);
      const searchFor = async (
        title: string,
      ): Promise<MusicBrainzRecording[]> => {
        const phrase = escapeLucenePhrase(title);
        if (!phrase) return [];
        const terms = [`recording:"${phrase}"`];
        const cleanArtist = artist?.trim();
        if (cleanArtist && cleanArtist !== 'Unknown Artist') {
          terms.push(`artist:"${escapeLucenePhrase(cleanArtist)}"`);
        }
        const data = await fetchJsonSafely<MusicBrainzRecordingSearchResponse>(
          `${mbBase}/ws/2/recording?query=${encodeURIComponent(terms.join(' AND '))}&fmt=json&limit=25`,
          signal,
          true,
        );
        if (!data) {
          throw new UpstreamError('MusicBrainz antwortet gerade nicht.');
        }
        return data.recordings ?? [];
      };
      let recordings = await searchFor(query.trim());
      if (
        recordings.length === 0 &&
        wanted &&
        wanted !== normalizeTextForCompare(query)
      ) {
        recordings = await searchFor(wanted);
      }

      const found = recordings.flatMap((recording) => {
        const isSameTitle =
          wanted !== '' && reduceTrackTitle(recording.title ?? '') === wanted;
        const isSameLength =
          !durationMs ||
          !recording.length ||
          Math.abs(recording.length - durationMs) <= LENGTH_TOLERANCE_MS;
        return (recording.releases ?? []).flatMap((release) => {
          if (!recording.id || !recording.title) return [];
          if (!release.id || !release.title) return [];
          const group = release['release-group'];
          const releaseType = mapReleaseGroupType(group);
          const medium = release.media?.[0];
          const trackNumber = Number(medium?.track?.[0]?.number);
          const candidate: OnlineTrackCandidate = {
            kind: 'track',
            mbid: recording.id,
            title: recording.title,
            artistName: joinArtistCredit(recording['artist-credit']),
            albumMbid: release.id,
            releaseGroupId: group?.id ?? null,
            albumTitle: release.title,
            releaseYear: parseReleaseYear(release.date),
            releaseType,
            trackNumber:
              Number.isInteger(trackNumber) && trackNumber > 0
                ? trackNumber
                : null,
            discNumber: medium?.position ? medium.position : null,
            coverPreviewUrl: group?.id
              ? `${caaBase}/release-group/${encodeURIComponent(group.id)}/front-250`
              : `${caaBase}/release/${encodeURIComponent(release.id)}/front-250`,
            isConfident: isSameTitle && isSameLength,
          };
          const order = [
            isSameTitle ? 0 : 1,
            isSameLength ? 0 : 1,
            release.status && release.status !== 'Official' ? 1 : 0,
            RELEASE_TYPE_ORDER.indexOf(releaseType),
            candidate.releaseYear ?? 9999,
          ];
          return [{ candidate, order }];
        });
      });
      found.sort((a, b) => {
        for (const [index, value] of a.order.entries()) {
          const difference = value - (b.order[index] ?? 0);
          if (difference !== 0) return difference;
        }
        return 0;
      });
      const seen = new Set<string>();
      return found
        .map((entry) => entry.candidate)
        .filter((candidate) => {
          const key = candidate.releaseGroupId ?? candidate.albumMbid;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        })
        .slice(0, Math.max(1, Math.min(10, limit)));
    },

    async findAlbumReleases({
      album,
      signal,
      isEnough,
    }): Promise<ReleaseDetails[]> {
      const found: ReleaseDetails[] = [];
      const seen = new Set<string>();
      const load = async (releaseId: string): Promise<boolean> => {
        if (seen.has(releaseId)) return false;
        seen.add(releaseId);
        const data = await askMusicBrainz<MusicBrainzRelease>(
          `/ws/2/release/${encodeURIComponent(releaseId)}?inc=recordings+artist-credits+release-groups&fmt=json`,
          signal,
        );
        const details = data ? toReleaseDetails(data) : null;
        if (!details) return false;
        found.push(details);
        return isEnough(details);
      };

      if (album.releaseId && (await load(album.releaseId))) return found;

      const count = album.tracks.length;
      const isSampler = isVariousArtists(album.artistName ?? '');
      const search = async (title: string): Promise<MusicBrainzRelease[]> => {
        const terms = [`release:"${escapeLucenePhrase(title)}"`];
        if (
          !isSampler &&
          album.artistName &&
          album.artistName !== 'Unknown Artist'
        ) {
          terms.push(`artist:"${escapeLucenePhrase(album.artistName)}"`);
        } else if (isSampler) {
          terms.push(`arid:${VARIOUS_ARTISTS_MBID}`);
        }
        const data = await askMusicBrainz<MusicBrainzReleaseSearchResponse>(
          `/ws/2/release?query=${encodeURIComponent(terms.join(' AND '))}&fmt=json&limit=50`,
          signal,
        );
        return data?.releases ?? [];
      };
      let candidates = await search(album.title);
      const shorter = stripEditionSuffixes(album.title);
      if (candidates.length === 0 && shorter && shorter !== album.title) {
        candidates = await search(shorter);
      }
      // Fast volle Alben zuerst, danach je Album nur wenige Pressungen.
      const perGroup = new Map<string, number>();
      const ordered = candidates
        .filter((item) => (item['track-count'] ?? count) >= count * 0.9)
        .sort(
          (a, b) =>
            Number(b['release-group']?.id === album.releaseGroupId) -
              Number(a['release-group']?.id === album.releaseGroupId) ||
            Math.abs((a['track-count'] ?? 0) - count) -
              Math.abs((b['track-count'] ?? 0) - count) ||
            Number(b.status === 'Official') - Number(a.status === 'Official') ||
            (b.score ?? 0) - (a.score ?? 0),
        )
        .filter((item) => {
          const group = item['release-group']?.id ?? item.id ?? '';
          const used = perGroup.get(group) ?? 0;
          perGroup.set(group, used + 1);
          return used < 2;
        })
        .slice(0, MAX_RELEASES_PER_ALBUM);
      for (const { id } of ordered) {
        if (signal?.aborted) break;
        if (id) await load(id);
      }
      return found;
    },

    async searchArtistCandidates({
      query,
      limit = 6,
      signal,
    }): Promise<OnlineArtistCandidate[]> {
      const safeQuery = escapeLucenePhrase(query.trim());
      if (!safeQuery) return [];
      const clampedLimit = Math.max(1, Math.min(10, limit));
      const url = `${mbBase}/ws/2/artist?query=${encodeURIComponent(`artist:"${safeQuery}"`)}&fmt=json&limit=${String(clampedLimit)}`;
      const data = await fetchJsonSafely<{ artists?: MusicBrainzArtist[] }>(
        url,
        signal,
        true,
      );
      const artists = data?.artists ?? [];
      return artists
        .filter(
          (a): a is MusicBrainzArtist & { id: string; name: string } =>
            typeof a.id === 'string' && typeof a.name === 'string',
        )
        .map((a) => ({
          kind: 'artist' as const,
          mbid: a.id,
          name: a.name,
          sortName: a['sort-name'] ?? null,
          disambiguation: a.disambiguation ?? null,
          country: a.country ?? null,
          bio: formatMusicBrainzArtistBio(a),
          imageUrl: null,
          imageAttribution: null,
        }));
    },

    async downloadImageUrl(
      imageUrl: string,
      signal?: AbortSignal,
    ): Promise<OnlineCoverArtResult | null> {
      try {
        const response = await ssrfSafeFetch(
          imageUrl,
          'image/jpeg, image/png, image/webp',
          signal,
          false,
        );
        if (!response || !response.ok) {
          return null;
        }
        const buf = await readResponseBytesCapped(
          response,
          MAX_COVER_IMAGE_BYTES,
        );
        if (!buf) {
          return null;
        }
        const ext = detectImageExtFromBytes(buf);
        if (!ext) {
          return null;
        }
        return { imageBytes: buf, ext };
      } catch (err) {
        if (err instanceof ValidationError) {
          throw err;
        }
        return null;
      }
    },
  };
}

export function readBooleanSetting(
  repos: { settings: { getSetting(key: string): { value: unknown } } },
  key: string,
  defaultValue: boolean,
): boolean {
  try {
    const val = repos.settings.getSetting(key).value;
    if (val === true || val === 'true' || val === '1') return true;
    if (val === false || val === 'false' || val === '0') return false;
    return defaultValue;
  } catch (err) {
    if (err instanceof NotFoundError) {
      return defaultValue;
    }
    return defaultValue;
  }
}
