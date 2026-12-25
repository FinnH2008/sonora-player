import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_APP_NAME,
  type EnvConfig,
  type LyricsLine,
  type TrackLyrics,
} from '@sonora/core';
import type { SonoraRepositories } from '@sonora/db';
import { resolveSafeMediaPath } from '@sonora/scanner';
import { z } from 'zod';
import { validateAndResolveExternalUrl } from './url-guard.js';

const LRC_TIMESTAMP_REGEX = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
const LRC_OFFSET_REGEX = /^\s*\[offset:\s*([+-]?\d+)\s*\]\s*$/i;
const LRC_META_TAG_REGEX =
  /^\s*\[(?:ar|ti|al|au|by|length|re|ve|id|tool| lyrics):\s*.*\]\s*$/i;

const LrclibResponseSchema = z.object({
  id: z.number().optional(),
  trackName: z.string().nullable().optional(),
  artistName: z.string().nullable().optional(),
  albumName: z.string().nullable().optional(),
  duration: z.number().nullable().optional(),
  instrumental: z.boolean().optional(),
  plainLyrics: z.string().nullable().optional(),
  syncedLyrics: z.string().nullable().optional(),
});

const LrclibSearchResponseSchema = z.array(LrclibResponseSchema);

const LRCLIB_SETTINGS_CACHE_TTL_MS = 30_000;
/** So lange gilt eine Suche ohne Treffer, bevor erneut gefragt wird. */
const LRCLIB_RETRY_AFTER_MS = 30 * 24 * 60 * 60 * 1000;

interface CachedLrclibSettings {
  expiresAtMs: number;
  lrclibEnabled: boolean;
  lrclibBaseUrl: string;
}

const lrclibSettingsCache = new WeakMap<
  SonoraRepositories,
  CachedLrclibSettings
>();

function resolveLrclibSettings(
  repos: SonoraRepositories,
  config: EnvConfig,
  bypassCache: boolean,
): { lrclibEnabled: boolean; lrclibBaseUrl: string } {
  const now = Date.now();
  if (!bypassCache) {
    const cached = lrclibSettingsCache.get(repos);
    if (cached && cached.expiresAtMs > now) {
      return {
        lrclibEnabled: cached.lrclibEnabled,
        lrclibBaseUrl: cached.lrclibBaseUrl,
      };
    }
  }

  let lrclibEnabledSetting: unknown;
  try {
    lrclibEnabledSetting = repos.settings.getSetting(
      'lyrics.lrclib_enabled',
    ).value;
  } catch {
    lrclibEnabledSetting = undefined;
  }

  const lrclibEnabled =
    typeof lrclibEnabledSetting === 'boolean'
      ? lrclibEnabledSetting
      : lrclibEnabledSetting === 'true'
        ? true
        : lrclibEnabledSetting === 'false'
          ? false
          : config.LRCLIB_ENABLED;

  let lrclibBaseUrlSetting: unknown;
  try {
    lrclibBaseUrlSetting = repos.settings.getSetting(
      'lyrics.lrclib_base_url',
    ).value;
  } catch {
    lrclibBaseUrlSetting = undefined;
  }

  const lrclibBaseUrl = (
    typeof lrclibBaseUrlSetting === 'string' &&
    lrclibBaseUrlSetting.trim().length > 0
      ? lrclibBaseUrlSetting.trim()
      : config.LRCLIB_BASE_URL
  ).replace(/\/+$/, '');

  lrclibSettingsCache.set(repos, {
    expiresAtMs: now + LRCLIB_SETTINGS_CACHE_TTL_MS,
    lrclibEnabled,
    lrclibBaseUrl,
  });

  return { lrclibEnabled, lrclibBaseUrl };
}

export function buildPoliteUserAgent(
  appName: string = DEFAULT_APP_NAME,
): string {
  const safeName = appName.replace(/[^\w.-]/g, '') || DEFAULT_APP_NAME;
  return `${safeName}/1.0.0 (+https://github.com/sonora/sonora)`;
}

/**
 * Parses synchronized LRC or plain-text lyrics into sorted timestamped lines.
 */
export function parseLrcContent(rawContent: string): {
  isSynced: boolean;
  lines: LyricsLine[];
  plainText: string;
} {
  const normalized = rawContent.replace(/\r\n?/g, '\n').trim();
  if (!normalized) {
    return { isSynced: false, lines: [], plainText: '' };
  }

  const rawLines = normalized.split('\n');
  let offsetMs = 0;
  const syncedEntries: LyricsLine[] = [];
  const plainLines: string[] = [];

  for (const rawLine of rawLines) {
    const offsetMatch = LRC_OFFSET_REGEX.exec(rawLine);
    if (offsetMatch && offsetMatch[1] !== undefined) {
      const parsedOffset = Number.parseInt(offsetMatch[1], 10);
      if (Number.isFinite(parsedOffset)) {
        offsetMs = parsedOffset;
      }
      continue;
    }

    if (LRC_META_TAG_REGEX.test(rawLine)) {
      continue;
    }

    LRC_TIMESTAMP_REGEX.lastIndex = 0;
    const timestamps: number[] = [];
    let match: RegExpExecArray | null = LRC_TIMESTAMP_REGEX.exec(rawLine);
    while (match !== null) {
      const minutes = Number.parseInt(match[1] ?? '0', 10);
      const seconds = Number.parseInt(match[2] ?? '0', 10);
      const fracRaw = match[3] ?? '0';
      const fracMs =
        fracRaw.length === 1
          ? Number.parseInt(fracRaw, 10) * 100
          : fracRaw.length === 2
            ? Number.parseInt(fracRaw, 10) * 10
            : Number.parseInt(fracRaw.slice(0, 3), 10);
      const totalMs = minutes * 60_000 + seconds * 1000 + fracMs;
      timestamps.push(totalMs);
      match = LRC_TIMESTAMP_REGEX.exec(rawLine);
    }

    if (timestamps.length > 0) {
      const lyricText = rawLine.replace(LRC_TIMESTAMP_REGEX, '').trim();
      for (const ts of timestamps) {
        const adjusted = Math.max(0, ts - offsetMs);
        syncedEntries.push({
          timeMs: adjusted,
          text: lyricText,
        });
      }
      if (lyricText) {
        plainLines.push(lyricText);
      }
    } else {
      const trimmed = rawLine.trim();
      if (trimmed.length > 0) {
        plainLines.push(trimmed);
      }
    }
  }

  if (syncedEntries.length > 0) {
    syncedEntries.sort((a, b) => a.timeMs - b.timeMs);
    return {
      isSynced: true,
      lines: syncedEntries,
      plainText: plainLines.join('\n'),
    };
  }

  return {
    isSynced: false,
    lines: plainLines.map((text) => ({ timeMs: 0, text })),
    plainText: plainLines.join('\n'),
  };
}

let lastLrclibRequestMs = 0;
let lrclibRateQueue: Promise<void> = Promise.resolve();

async function waitForLrclibRateLimit(minIntervalMs: number): Promise<void> {
  const next = lrclibRateQueue.then(async () => {
    const now = Date.now();
    const elapsed = now - lastLrclibRequestMs;
    if (elapsed < minIntervalMs) {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, minIntervalMs - elapsed);
      });
    }
    lastLrclibRequestMs = Date.now();
  });
  lrclibRateQueue = next.catch(() => undefined);
  await next;
}

function extractEmbeddedLyricsFromRawTags(
  rawTags: Record<string, unknown>,
): string | null {
  const candidateKeys = [
    'lyrics',
    'LYRICS',
    'unsyncedlyrics',
    'UNSYNCEDLYRICS',
    'USLT',
    'SYLT',
    'TXXX:LYRICS',
  ];
  for (const key of candidateKeys) {
    const val = rawTags[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
    if (Array.isArray(val) && val.length > 0) {
      const first = val[0];
      if (typeof first === 'string' && first.trim().length > 0) {
        return first.trim();
      }
      if (
        first &&
        typeof first === 'object' &&
        'text' in first &&
        typeof (first as { text?: unknown }).text === 'string'
      ) {
        const text = (first as { text: string }).text.trim();
        if (text.length > 0) return text;
      }
    }
  }
  return null;
}

async function readSidecarLyricsFile(
  mediaRoot: string,
  trackRelativePath: string,
): Promise<string | null> {
  const parsed = path.posix.parse(trackRelativePath);
  const baseRel =
    parsed.dir && parsed.dir !== '.'
      ? `${parsed.dir}/${parsed.name}`
      : parsed.name;

  let canonicalRoot: string;
  try {
    canonicalRoot = await fs.promises.realpath(path.resolve(mediaRoot));
  } catch {
    return null;
  }

  for (const ext of ['.lrc', '.LRC', '.txt', '.TXT']) {
    try {
      const candidateRel = `${baseRel}${ext}`;
      const safeFull = resolveSafeMediaPath(mediaRoot, candidateRel);
      const canonicalCandidate = await fs.promises.realpath(safeFull);
      const rel = path.relative(canonicalRoot, canonicalCandidate);
      if (
        rel === '..' ||
        rel.startsWith(`..${path.sep}`) ||
        path.isAbsolute(rel)
      ) {
        continue;
      }
      const stat = await fs.promises.stat(canonicalCandidate);
      if (stat.isFile() && stat.size > 0 && stat.size <= 262_144) {
        const content = (
          await fs.promises.readFile(canonicalCandidate, 'utf8')
        ).trim();
        if (content.length > 0) {
          return content;
        }
      }
    } catch {
      // Ignore missing or invalid sidecar candidate
    }
  }
  return null;
}

export interface ResolveTrackLyricsOptions {
  trackId: string;
  refresh?: boolean;
  /**
   * Antwortet sofort mit einfachem Text, falls vorhanden, und meldet per
   * `searchPending`, dass sich eine Suche nach Zeitangaben noch lohnt.
   */
  deferSearch?: boolean;
  config: EnvConfig;
  repos: SonoraRepositories;
}

export async function resolveTrackLyrics(
  options: ResolveTrackLyricsOptions,
): Promise<TrackLyrics> {
  const {
    trackId,
    refresh = false,
    deferSearch = false,
    config,
    repos,
  } = options;
  const track = repos.catalog.getTrackById(trackId);

  // Skeleton tracks from Phase 1 have not been enriched yet: return empty without caching negative hits or hitting LRCLIB
  if (track.metadataStatus === 'discovered') {
    return {
      trackId,
      source: 'none',
      isSynced: false,
      instrumental: false,
      rawLyrics: null,
      lines: [],
      fetchedAt: new Date().toISOString(),
    };
  }

  const rawSidecarTag =
    typeof track.rawTags.sidecarLyrics === 'string' &&
    track.rawTags.sidecarLyrics.trim().length > 0
      ? track.rawTags.sidecarLyrics.trim()
      : null;

  const { lrclibEnabled, lrclibBaseUrl } = resolveLrclibSettings(
    repos,
    config,
    refresh,
  );
  const cached = repos.lyrics.getCached(trackId);
  if (!refresh && cached) {
    const isFinal = cached.isSynced || cached.instrumental;
    const isSearchDue =
      lrclibEnabled &&
      repos.lyrics.needsOnlineCheck(
        trackId,
        new Date(Date.now() - LRCLIB_RETRY_AFTER_MS).toISOString(),
      );
    const hasNewSidecar = cached.source === 'none' && rawSidecarTag !== null;
    if (isFinal || (!isSearchDue && !hasNewSidecar)) {
      return cached;
    }
  }

  // Früher gefundener Text bleibt, falls die Suche jetzt nichts bringt.
  let plainFallback: {
    source: 'embedded' | 'sidecar' | 'lrclib';
    rawLyrics: string;
    lines: LyricsLine[];
  } | null =
    cached && cached.source !== 'none' && !cached.isSynced && cached.rawLyrics
      ? {
          source: cached.source,
          rawLyrics: cached.rawLyrics,
          lines: cached.lines,
        }
      : null;
  let hasAnswer = false;

  // Tier 1: Embedded tags on the track (short-circuit only if synced; keep plain lyrics as fallback)
  const embeddedText = extractEmbeddedLyricsFromRawTags(track.rawTags);
  if (embeddedText) {
    const parsed = parseLrcContent(embeddedText);
    if (parsed.isSynced) {
      return repos.lyrics.upsertCache({
        trackId,
        source: 'embedded',
        isSynced: true,
        instrumental: false,
        rawLyrics: embeddedText,
        lines: parsed.lines,
      });
    }
    plainFallback = {
      source: 'embedded',
      rawLyrics: embeddedText,
      lines: parsed.lines,
    };
  }

  // Tier 2: Check rawTags.sidecarLyrics first without touching disk; read disk only when missing or refresh === true
  let sidecarText: string | null;
  if (rawSidecarTag && !refresh) {
    sidecarText = rawSidecarTag;
  } else {
    try {
      const library = repos.libraries.getLibraryById(track.libraryId);
      const diskSidecarText = await readSidecarLyricsFile(
        library.rootPath,
        track.filePath,
      );
      sidecarText = diskSidecarText ?? rawSidecarTag;
    } catch {
      sidecarText = rawSidecarTag;
    }
  }

  if (sidecarText) {
    const parsed = parseLrcContent(sidecarText);
    if (parsed.isSynced) {
      return repos.lyrics.upsertCache({
        trackId,
        source: 'sidecar',
        isSynced: true,
        instrumental: false,
        rawLyrics: sidecarText,
        lines: parsed.lines,
      });
    }
    if (!plainFallback) {
      plainFallback = {
        source: 'sidecar',
        rawLyrics: sidecarText,
        lines: parsed.lines,
      };
    }
  }

  if (deferSearch && !refresh && lrclibEnabled && plainFallback) {
    const saved = repos.lyrics.upsertCache({
      trackId,
      source: plainFallback.source,
      isSynced: false,
      instrumental: false,
      rawLyrics: plainFallback.rawLyrics,
      lines: plainFallback.lines,
    });
    return { ...saved, searchPending: true };
  }

  // Tier 3: External LRCLIB lookup (if enabled)
  if (lrclibEnabled) {
    let safeBaseUrl: string;
    try {
      safeBaseUrl = await validateAndResolveExternalUrl(lrclibBaseUrl, {
        allowHttp: config.NODE_ENV === 'test',
        allowPrivateNetwork: config.NODE_ENV === 'test',
        trustedOrigins: [config.LRCLIB_BASE_URL],
        skipDnsLookup: config.NODE_ENV === 'test',
        label: 'LRCLIB-Adresse',
      });
    } catch {
      safeBaseUrl = '';
    }

    if (safeBaseUrl) {
      const minIntervalMs = config.NODE_ENV === 'test' ? 20 : 1000;
      const artistName = track.primaryArtistId
        ? repos.catalog.getArtistById(track.primaryArtistId).name
        : 'Unknown Artist';
      const albumTitle = track.albumId
        ? repos.catalog.getAlbumById(track.albumId).title
        : '';
      const durationSec = Math.max(1, Math.round(track.durationMs / 1000));
      const baseOrigin = safeBaseUrl.replace(/\/+$/, '');
      const headers = {
        Accept: 'application/json',
        'User-Agent': buildPoliteUserAgent(config.APP_NAME),
      };

      const fetchLrclibJson = async (targetUrl: string): Promise<unknown> => {
        await waitForLrclibRateLimit(minIntervalMs);
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        try {
          const response = await fetch(targetUrl, {
            method: 'GET',
            redirect: 'error',
            headers,
            signal: controller.signal,
          });
          if (response.ok || response.status === 404) hasAnswer = true;
          if (!response.ok) return null;
          return (await response.json()) as unknown;
        } catch {
          return null;
        } finally {
          clearTimeout(timer);
        }
      };

      // 3a. Exact lookup via /api/get
      const getUrl = new URL(`${baseOrigin}/api/get`);
      getUrl.searchParams.set('track_name', track.title);
      getUrl.searchParams.set('artist_name', artistName);
      if (albumTitle) {
        getUrl.searchParams.set('album_name', albumTitle);
      }
      getUrl.searchParams.set('duration', String(durationSec));

      const getJson = await fetchLrclibJson(getUrl.toString());
      if (getJson !== null) {
        const parsedRes = LrclibResponseSchema.safeParse(getJson);
        if (parsedRes.success) {
          const data = parsedRes.data;
          if (data.instrumental && !plainFallback) {
            return repos.lyrics.upsertCache({
              trackId,
              source: 'lrclib',
              isSynced: false,
              instrumental: true,
              rawLyrics: '[Instrumental]',
              lines: [{ timeMs: 0, text: '♪ Instrumental ♪' }],
            });
          }
          const syncedRaw = data.syncedLyrics?.trim() || null;
          if (syncedRaw) {
            const parsedLrc = parseLrcContent(syncedRaw);
            if (parsedLrc.isSynced) {
              return repos.lyrics.upsertCache({
                trackId,
                source: 'lrclib',
                isSynced: true,
                instrumental: false,
                rawLyrics: syncedRaw,
                lines: parsedLrc.lines,
              });
            }
          }
          const plainRaw = data.plainLyrics?.trim() || null;
          if (plainRaw && !plainFallback) {
            const parsedPlain = parseLrcContent(plainRaw);
            plainFallback = {
              source: 'lrclib',
              rawLyrics: plainRaw,
              lines: parsedPlain.lines,
            };
          }
        }
      }

      // 3b. Search fallback via /api/search when /api/get had no synced match
      const searchUrl = new URL(`${baseOrigin}/api/search`);
      searchUrl.searchParams.set('track_name', track.title);
      searchUrl.searchParams.set('artist_name', artistName);

      const searchJson = await fetchLrclibJson(searchUrl.toString());
      if (searchJson !== null) {
        const parsedSearch = LrclibSearchResponseSchema.safeParse(searchJson);
        if (parsedSearch.success && parsedSearch.data.length > 0) {
          let bestSynced: {
            rawLyrics: string;
            lines: LyricsLine[];
            durationDiff: number;
          } | null = null;

          for (const candidate of parsedSearch.data) {
            const syncedRaw = candidate.syncedLyrics?.trim();
            if (syncedRaw) {
              const parsedLrc = parseLrcContent(syncedRaw);
              if (parsedLrc.isSynced) {
                const candidateDur =
                  typeof candidate.duration === 'number' &&
                  Number.isFinite(candidate.duration)
                    ? candidate.duration
                    : null;
                const diff =
                  candidateDur !== null
                    ? Math.abs(candidateDur - durationSec)
                    : 15;
                if (
                  diff <= 15 &&
                  (!bestSynced || diff < bestSynced.durationDiff)
                ) {
                  bestSynced = {
                    rawLyrics: syncedRaw,
                    lines: parsedLrc.lines,
                    durationDiff: diff,
                  };
                }
              }
            } else if (!plainFallback && candidate.plainLyrics?.trim()) {
              const plainRaw = candidate.plainLyrics.trim();
              const parsedPlain = parseLrcContent(plainRaw);
              plainFallback = {
                source: 'lrclib',
                rawLyrics: plainRaw,
                lines: parsedPlain.lines,
              };
            }
          }

          if (bestSynced) {
            return repos.lyrics.upsertCache({
              trackId,
              source: 'lrclib',
              isSynced: true,
              instrumental: false,
              rawLyrics: bestSynced.rawLyrics,
              lines: bestSynced.lines,
            });
          }
        }
      }
    }
  }

  if (plainFallback) {
    return repos.lyrics.upsertCache({
      trackId,
      source: plainFallback.source,
      isSynced: false,
      instrumental: false,
      rawLyrics: plainFallback.rawLyrics,
      lines: plainFallback.lines,
      onlineChecked: hasAnswer,
    });
  }

  return repos.lyrics.upsertCache({
    trackId,
    source: 'none',
    isSynced: false,
    instrumental: false,
    rawLyrics: null,
    lines: [],
    onlineChecked: hasAnswer,
  });
}
