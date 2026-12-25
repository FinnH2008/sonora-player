import { type ChildProcess, execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { type IAudioMetadata, parseFile } from 'music-metadata';
import {
  type AlbumReleaseType,
  type AudioCodec,
  type LyricsLine,
  ValidationError,
} from '@sonora/core';

export const SUPPORTED_AUDIO_EXTENSIONS = new Set([
  '.flac',
  '.mp3',
  '.m4a',
  '.mp4',
  '.aac',
  '.alac',
  '.ogg',
  '.oga',
  '.opus',
  '.wav',
  '.aiff',
  '.aif',
  '.wv',
  '.ape',
  '.dsf',
  '.dff',
  '.wma',
  '.mka',
]);

const IGNORED_MEDIA_ENTRY_NAMES = new Set([
  '@eadir',
  '#recycle',
  '$recycle.bin',
  'system volume information',
  'thumbs.db',
  'desktop.ini',
]);

export function isIgnoredMediaEntryName(name: string): boolean {
  return (
    name.startsWith('.') || IGNORED_MEDIA_ENTRY_NAMES.has(name.toLowerCase())
  );
}

/**
 * Resolves a relative media path against mediaRoot while enforcing strict
 * path-traversal and null-byte protection.
 */
export function resolveSafeMediaPath(
  mediaRoot: string,
  relativePath: string,
): string {
  if (mediaRoot.includes('\0') || relativePath.includes('\0')) {
    throw new ValidationError('File path must not contain null bytes');
  }

  if (path.isAbsolute(relativePath)) {
    throw new ValidationError('Relative media path must not be absolute');
  }

  const resolvedRoot = path.resolve(mediaRoot);
  const resolvedTarget = path.resolve(resolvedRoot, relativePath);
  const rel = path.relative(resolvedRoot, resolvedTarget);

  if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw new ValidationError(
      'Dieser Ordner liegt außerhalb des Musikordners.',
    );
  }

  return resolvedTarget;
}

/**
 * Resolves a relative media path and verifies its canonical target (or parent
 * directory when missing) stays inside the canonical media root.
 */
export function resolveRealMediaPath(
  mediaRoot: string,
  relativePath: string,
): string {
  const safeTarget = resolveSafeMediaPath(mediaRoot, relativePath);
  const resolvedRoot = path.resolve(mediaRoot);
  if (!fs.existsSync(resolvedRoot)) {
    return safeTarget;
  }

  const canonicalRoot = fs.realpathSync(resolvedRoot);
  const candidate = fs.existsSync(safeTarget)
    ? safeTarget
    : path.dirname(safeTarget);
  if (!fs.existsSync(candidate)) {
    return safeTarget;
  }

  const canonicalCandidate = fs.realpathSync(candidate);
  const rel = path.relative(canonicalRoot, canonicalCandidate);
  if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw new ValidationError('Der Verweis zeigt aus dem Musikordner heraus.');
  }

  return candidate === safeTarget ? canonicalCandidate : safeTarget;
}

export async function resolveRealMediaPathAsync(
  mediaRoot: string,
  relativePath: string,
  canonicalRootCache?: string,
): Promise<string> {
  const safeTarget = resolveSafeMediaPath(mediaRoot, relativePath);
  const resolvedRoot = path.resolve(mediaRoot);

  let canonicalRoot = canonicalRootCache;
  if (!canonicalRoot) {
    try {
      canonicalRoot = await fs.promises.realpath(resolvedRoot);
    } catch {
      return safeTarget;
    }
  }

  let targetExists: boolean;
  try {
    await fs.promises.access(safeTarget);
    targetExists = true;
  } catch {
    targetExists = false;
  }

  const candidate = targetExists ? safeTarget : path.dirname(safeTarget);
  let canonicalCandidate: string;
  try {
    canonicalCandidate = await fs.promises.realpath(candidate);
  } catch {
    return safeTarget;
  }

  const rel = path.relative(canonicalRoot, canonicalCandidate);
  if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw new ValidationError('Der Verweis zeigt aus dem Musikordner heraus.');
  }

  return targetExists ? canonicalCandidate : safeTarget;
}

export function yieldEventLoop(): Promise<void> {
  return new Promise((resolve) => {
    setImmediate(resolve);
  });
}

export async function computeFileSha256(
  fullPath: string,
  signal?: AbortSignal,
): Promise<string> {
  if (signal?.aborted) {
    throw new ValidationError('File checksum computation aborted');
  }

  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(fullPath);
    let settled = false;

    const cleanup = () => {
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      stream.destroy();
      reject(new ValidationError('File checksum computation aborted'));
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    stream.on('data', (chunk) => {
      hash.update(chunk);
    });
    stream.on('error', (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(
        new ValidationError(`Failed to read file for SHA-256: ${err.message}`, {
          cause: err,
        }),
      );
    });
    stream.on('end', () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(hash.digest('hex'));
    });
  });
}

export function classifyCodec(
  ext: string,
  metadataCodec: string | undefined,
): { codec: AudioCodec; container: string } {
  const lowerCodec = (metadataCodec ?? '').toLowerCase();
  const lowerExt = ext.toLowerCase();

  if (lowerCodec.includes('flac') || lowerExt === '.flac') {
    return { codec: 'flac', container: 'FLAC' };
  }
  if (lowerCodec.includes('alac') || lowerExt === '.alac') {
    return { codec: 'aac', container: 'ALAC' };
  }
  if (lowerCodec.includes('opus') || lowerExt === '.opus') {
    return { codec: 'opus', container: 'Ogg/Opus' };
  }
  if (
    lowerCodec.includes('aac') ||
    lowerCodec.includes('mp4') ||
    lowerCodec.includes('mpeg 4') ||
    lowerCodec.includes('mpeg-4') ||
    lowerExt === '.m4a' ||
    lowerExt === '.mp4' ||
    lowerExt === '.aac'
  ) {
    return { codec: 'aac', container: 'M4A/AAC' };
  }
  if (
    lowerCodec.includes('wma') ||
    lowerCodec.includes('windows media') ||
    lowerExt === '.wma'
  ) {
    return { codec: 'aac', container: 'WMA' };
  }
  if (
    lowerCodec.includes('mpeg') ||
    lowerCodec.includes('mp3') ||
    lowerExt === '.mp3'
  ) {
    return { codec: 'mp3', container: 'MPEG' };
  }
  if (
    lowerCodec.includes('vorbis') ||
    lowerExt === '.ogg' ||
    lowerExt === '.oga'
  ) {
    return { codec: 'vorbis', container: 'Ogg' };
  }
  if (
    lowerCodec.includes('dsd') ||
    lowerCodec.includes('dsf') ||
    lowerExt === '.dsf'
  ) {
    return { codec: 'wav', container: 'DSF' };
  }
  if (
    lowerCodec.includes('dff') ||
    lowerCodec.includes('dsdiff') ||
    lowerExt === '.dff'
  ) {
    return { codec: 'wav', container: 'DFF' };
  }
  if (
    lowerCodec.includes('aiff') ||
    lowerExt === '.aiff' ||
    lowerExt === '.aif'
  ) {
    return { codec: 'wav', container: 'AIFF' };
  }
  if (lowerCodec.includes('monkey') || lowerExt === '.ape') {
    return { codec: 'wav', container: 'APE' };
  }
  if (lowerCodec.includes('wavpack') || lowerExt === '.wv') {
    return { codec: 'wav', container: 'WavPack' };
  }
  if (lowerExt === '.mka' || lowerCodec.includes('matroska')) {
    return { codec: 'opus', container: 'Matroska' };
  }
  return { codec: 'wav', container: 'WAV' };
}

const DJ_TITLE_REMIX_REGEX =
  /\b(?:remix|rmx|rework|bootleg|mashup|vip\s*mix|club\s*mix|extended\s*mix|dub\s*mix|radio\s*edit|dj\s*edit|dj\s*mix|re-?edit|acapella|instrumental\s*mix)\b/i;
const DJ_BRACKET_EDIT_REGEX = /(?:\(|\[)[^)\]]*\bedit\b[^)\]]*(?:\)|\])/i;
const DJ_PATH_OR_LIB_REGEX =
  /(?:^|\/)(?:dj[\s_-]*(?:sets?|remixes|edits|tools)?|remixes|edits|bootlegs)(?:\/|$)/i;
const DJ_LIBRARY_NAME_REGEX = /\b(?:dj|remix(?:es)?|edits|bootlegs|sets)\b/i;

export function detectDjRemixAndSetTag(params: {
  title?: string | null | undefined;
  albumTitle?: string | null | undefined;
  filePath?: string | null | undefined;
  libraryName?: string | null | undefined;
  artistRoles?: readonly string[] | undefined;
  remixerNames?: readonly string[] | undefined;
  grouping?: string | null | undefined;
  comments?: readonly string[] | undefined;
  genres?: readonly string[] | undefined;
}): { isDjRemix: boolean; setTag: string | null } {
  const hasRemixer =
    (params.remixerNames?.length ?? 0) > 0 ||
    (params.artistRoles ?? []).includes('remixer');

  const title = params.title ?? '';
  const albumTitle = params.albumTitle ?? '';
  const filePath = (params.filePath ?? '').replace(/\\/g, '/');
  const libraryName = params.libraryName ?? '';

  const matchesTitleOrAlbum =
    DJ_TITLE_REMIX_REGEX.test(title) ||
    DJ_BRACKET_EDIT_REGEX.test(title) ||
    DJ_TITLE_REMIX_REGEX.test(albumTitle);
  const matchesPathOrLibrary =
    DJ_TITLE_REMIX_REGEX.test(filePath) ||
    DJ_PATH_OR_LIB_REGEX.test(filePath) ||
    DJ_LIBRARY_NAME_REGEX.test(libraryName);

  const isDjRemix = hasRemixer || matchesTitleOrAlbum || matchesPathOrLibrary;

  let setTag: string | null = null;
  const cleanGrouping = params.grouping?.trim();
  if (cleanGrouping && cleanGrouping.length <= 64) {
    setTag = cleanGrouping;
  }

  if (!setTag && params.comments) {
    for (const rawComment of params.comments) {
      const comment = rawComment.trim();
      if (!comment) continue;
      const explicitMatch =
        /(?:^|[\s;,|])(?:set|set-?tag)\s*[:=]\s*([^\n;,|]+)/i.exec(comment) ??
        /#set[-_:]([a-zA-Z0-9_-]+)/i.exec(comment) ??
        /\[([a-zA-Z0-9 _-]{2,40})\]/.exec(comment);
      const candidate = explicitMatch?.[1]?.trim();
      if (candidate && candidate.length <= 64) {
        setTag = candidate;
        break;
      }
    }
  }

  if (!setTag && isDjRemix && params.genres && params.genres.length > 0) {
    const firstGenre = params.genres[0]?.trim();
    if (firstGenre && firstGenre.length <= 64) {
      setTag = firstGenre;
    }
  }

  return { isDjRemix, setTag };
}

export function splitArtistNames(
  artistsArray: string[] | undefined,
  artistSingle: string | undefined,
  albumArtist?: string | undefined,
): string[] {
  const rawSource =
    artistsArray && artistsArray.length > 0
      ? artistsArray
      : artistSingle
        ? [artistSingle]
        : [];

  const normalizedAlbumArtist = albumArtist?.trim().toLowerCase() ?? '';
  const mergedSource: string[] = [];
  for (let i = 0; i < rawSource.length; i += 1) {
    const curr = rawSource[i] ?? '';
    const next = rawSource[i + 1];
    if (next !== undefined) {
      const joined = `${curr}/${next}`;
      const isAcDcSplit =
        curr.trim().toUpperCase() === 'AC' &&
        /^DC(?:\b|\s|$)/i.test(next.trim());
      const matchesAlbumArtistSlash =
        normalizedAlbumArtist.includes('/') &&
        joined.trim().toLowerCase().startsWith(normalizedAlbumArtist) &&
        (joined.trim().length === normalizedAlbumArtist.length ||
          /\s/.test(joined.trim().charAt(normalizedAlbumArtist.length)));

      if (isAcDcSplit || matchesAlbumArtistSlash) {
        mergedSource.push(joined);
        i += 1;
        continue;
      }
    }
    mergedSource.push(curr);
  }

  const seenKeys = new Set<string>();
  const result: string[] = [];
  for (const item of mergedSource) {
    const parts = item
      .split(/\s*(?:;\s*|\s+\/\s+|\s+(?:feat\.|ft\.|featuring)\s+)\s*/i)
      .map((s) => s.trim().normalize('NFC'))
      .filter(Boolean);
    for (const part of parts) {
      const key = part.toLowerCase();
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        result.push(part);
      }
    }
  }
  return result.length > 0 ? result : ['Unknown Artist'];
}

export interface InferredPathMetadata {
  artist: string | null;
  album: string | null;
  title: string;
  trackNumber: number | null;
  discNumber: number | null;
  year: number | null;
}

function cleanFolderAlbumTitle(rawAlbum: string): {
  album: string;
  year: number | null;
} {
  let text = rawAlbum.trim();
  let year: number | null = null;

  const leadingYearMatch = /^(19\d{2}|20\d{2})\s*[-._]\s*(.+)$/.exec(text);
  if (leadingYearMatch?.[1] && leadingYearMatch[2]) {
    year = Number.parseInt(leadingYearMatch[1], 10);
    text = leadingYearMatch[2].trim();
  }

  const bracketYearMatch = /[([]\s*(19\d{2}|20\d{2})\s*[)\]]/.exec(text);
  if (bracketYearMatch?.[1]) {
    year ??= Number.parseInt(bracketYearMatch[1], 10);
    text = text.replace(bracketYearMatch[0], ' ').trim();
  }

  text = text
    .replace(
      /\s*[([]\s*(?:flac|mp3|aac|alac|wav|ogg|opus|web|cd|vinyl|deluxe|remaster(?:ed)?|\d{2}[-/]\d{2,3}|\d{3}\s*kbps)[^)\]]*[)\]]/gi,
      ' ',
    )
    .replace(/\s{2,}/g, ' ')
    .trim();

  return { album: text || rawAlbum.trim(), year };
}

export function inferPathMetadataFallback(
  relativePath: string,
): InferredPathMetadata {
  const normalized = relativePath.split(path.sep).join(path.posix.sep);
  const segments = normalized.split('/').filter(Boolean);
  const ext = path.posix.extname(normalized);
  const rawBase = path.posix.basename(normalized, ext).trim();

  const dirSegments = segments.slice(0, -1);
  let discNumber: number | null = null;
  let effectiveDirs = dirSegments;

  const lastDir = dirSegments[dirSegments.length - 1];
  if (lastDir) {
    const discMatch =
      /^(?:cd|disc|disk|part|side|volume|vol\.?)\s*[-._]?\s*0*(\d+)(?:\s*[-–:]\s*.*)?$/i.exec(
        lastDir.trim().normalize('NFC'),
      );
    if (discMatch?.[1]) {
      discNumber = Number.parseInt(discMatch[1], 10);
      effectiveDirs = dirSegments.slice(0, -1);
    }
  }

  let album: string | null = null;
  let artist: string | null = null;
  let year: number | null = null;

  if (effectiveDirs.length >= 2) {
    const rawAlbumDir = effectiveDirs[effectiveDirs.length - 1]?.trim() || null;
    artist = effectiveDirs[effectiveDirs.length - 2]?.trim() || null;
    if (rawAlbumDir) {
      const cleaned = cleanFolderAlbumTitle(rawAlbumDir);
      album = cleaned.album;
      year = cleaned.year;
    }
  } else if (effectiveDirs.length === 1) {
    const singleDir = effectiveDirs[0]?.trim() || null;
    if (singleDir) {
      if (singleDir.includes(' - ')) {
        const sepIdx = singleDir.indexOf(' - ');
        const left = singleDir.slice(0, sepIdx).trim();
        const right = singleDir.slice(sepIdx + 3).trim();
        if (left && right && !/^\d+$/.test(left)) {
          artist = left;
          const cleaned = cleanFolderAlbumTitle(right);
          album = cleaned.album;
          year = cleaned.year;
        } else {
          const cleaned = cleanFolderAlbumTitle(singleDir);
          album = cleaned.album;
          year = cleaned.year;
        }
      } else {
        const cleaned = cleanFolderAlbumTitle(singleDir);
        album = cleaned.album;
        year = cleaned.year;
      }
    }
  }

  if (
    album &&
    artist &&
    album.toLowerCase().startsWith(`${artist.toLowerCase()} - `)
  ) {
    const stripped = album.slice(artist.length + 3).trim();
    if (stripped) {
      album = stripped;
    }
  }

  let trackNumber: number | null = null;
  let restTitle = rawBase;

  const discTrackMatch =
    /^0*(\d{1,2})\s*[-.]\s*0*(\d{1,3})(?:\s*[-._]\s*|\s+)(.+)$/.exec(rawBase);
  if (discTrackMatch?.[1] && discTrackMatch[2] && discTrackMatch[3]) {
    const parsedDisc = Number.parseInt(discTrackMatch[1], 10);
    const parsedTrack = Number.parseInt(discTrackMatch[2], 10);
    if (
      parsedDisc >= 1 &&
      parsedDisc <= 99 &&
      parsedTrack >= 1 &&
      parsedTrack <= 999
    ) {
      discNumber ??= parsedDisc;
      trackNumber = parsedTrack;
      restTitle = discTrackMatch[3].trim();
    }
  } else {
    const trackPrefixMatch = /^0*(\d{1,3})(?:\s*[-._]\s*|\s+)(.+)$/.exec(
      rawBase,
    );
    if (trackPrefixMatch?.[1] && trackPrefixMatch[2]) {
      const parsedNo = Number.parseInt(trackPrefixMatch[1], 10);
      if (parsedNo >= 1 && parsedNo <= 999) {
        trackNumber = parsedNo;
        restTitle = trackPrefixMatch[2].trim();
      }
    }
  }

  if (restTitle.includes(' - ')) {
    const sepIdx = restTitle.indexOf(' - ');
    const left = restTitle.slice(0, sepIdx).trim();
    const right = restTitle.slice(sepIdx + 3).trim();
    if (left && right && /[a-zA-Z\u00C0-\u024F]/.test(left)) {
      if (!artist) {
        artist = left;
        restTitle = right;
      } else if (left.toLowerCase() === artist.toLowerCase()) {
        restTitle = right;
      }
    }
  }

  return {
    artist: artist ? artist.normalize('NFC') : artist,
    album: album ? album.normalize('NFC') : album,
    title: (restTitle || rawBase || 'Unbekannter Titel').normalize('NFC'),
    trackNumber,
    discNumber,
    year,
  };
}

export interface CueTrackEntry {
  trackNumber: number | null;
  title: string | null;
  artist: string | null;
  fileStem: string | null;
}

export interface FolderSidecarMetadata {
  artist: string | null;
  albumArtist: string | null;
  album: string | null;
  year: number | null;
  genres: string[];
  mbAlbumId: string | null;
  mbReleaseGroupId: string | null;
  mbArtistId: string | null;
  cueTracks: CueTrackEntry[];
}

export interface TrackSidecarMetadata {
  title: string | null;
  artist: string | null;
  albumArtist: string | null;
  album: string | null;
  trackNumber: number | null;
  discNumber: number | null;
  year: number | null;
  genres: string[];
  lyrics: string | null;
  mbAlbumId: string | null;
  mbReleaseGroupId: string | null;
  mbArtistId: string | null;
  mbRecordingId: string | null;
}

export interface ArtistSidecarInfo {
  bio: string | null;
  imageRelPath: string | null;
  imageExt: string | null;
}

function decodeBasicXmlEntities(input: string): string {
  const withoutCdata = input
    .trim()
    .replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/i, '$1');
  return withoutCdata
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .trim();
}

function extractXmlTags(rawText: string, tagName: string): string[] {
  const results: string[] = [];
  const lower = rawText.toLowerCase();
  const openPrefix = `<${tagName.toLowerCase()}`;
  const closeTag = `</${tagName.toLowerCase()}>`;
  let cursor = 0;
  let cachedCloseIdx = -2;

  while (cursor < lower.length) {
    const openIdx = lower.indexOf(openPrefix, cursor);
    if (openIdx === -1) break;

    const afterNameChar = lower.charAt(openIdx + openPrefix.length);
    if (afterNameChar !== '>' && !/\s/.test(afterNameChar)) {
      cursor = openIdx + openPrefix.length;
      continue;
    }

    const openEndIdx = rawText.indexOf('>', openIdx + openPrefix.length);
    if (openEndIdx === -1) break;

    if (rawText.charAt(openEndIdx - 1) === '/') {
      cursor = openEndIdx + 1;
      continue;
    }

    if (cachedCloseIdx === -2 || cachedCloseIdx < openEndIdx + 1) {
      cachedCloseIdx = lower.indexOf(closeTag, openEndIdx + 1);
    }
    if (cachedCloseIdx === -1) break;

    const closeIdx = cachedCloseIdx;
    const rawInner = rawText.slice(openEndIdx + 1, closeIdx);
    const val = decodeBasicXmlEntities(rawInner);
    if (val.length > 0 && !/<[a-zA-Z/]/.test(val)) {
      results.push(val);
    }

    cursor = closeIdx + closeTag.length;
    cachedCloseIdx = -2;
  }

  return results;
}

export function parseNfoText(rawText: string): {
  title: string | null;
  artist: string | null;
  albumArtist: string | null;
  album: string | null;
  year: number | null;
  genres: string[];
  bio: string | null;
  mbAlbumId: string | null;
  mbReleaseGroupId: string | null;
  mbArtistId: string | null;
  mbRecordingId: string | null;
} {
  const isXml =
    /<\s*(?:album|artist|musicvideo|song|track|episodedetails)\b/i.test(
      rawText,
    );
  if (isXml) {
    const isArtistRoot =
      /<\s*artist\b/i.test(rawText) && !/<\s*album\b/i.test(rawText);
    const isAlbumRoot = /<\s*album\b/i.test(rawText);
    const titleVal = extractXmlTags(rawText, 'title')[0] ?? null;
    const nameVal = extractXmlTags(rawText, 'name')[0] ?? null;
    const artistVal = isArtistRoot
      ? (nameVal ?? titleVal)
      : (extractXmlTags(rawText, 'artist')[0] ?? null);
    const albumArtistVal =
      extractXmlTags(rawText, 'albumartist')[0] ?? artistVal;
    const albumVal = isAlbumRoot
      ? titleVal
      : (extractXmlTags(rawText, 'album')[0] ?? null);
    const yearStr =
      extractXmlTags(rawText, 'year')[0] ??
      extractXmlTags(rawText, 'premiered')[0] ??
      extractXmlTags(rawText, 'releasedate')[0] ??
      null;
    const yearMatch = yearStr ? /\b(19\d{2}|20\d{2})\b/.exec(yearStr) : null;
    const year = yearMatch?.[1] ? Number.parseInt(yearMatch[1], 10) : null;
    const genres = extractXmlTags(rawText, 'genre')
      .flatMap((g) => g.split(/[;/,]/))
      .map((g) => g.trim())
      .filter(Boolean);
    const bio =
      extractXmlTags(rawText, 'biography')[0] ??
      extractXmlTags(rawText, 'bio')[0] ??
      extractXmlTags(rawText, 'plot')[0] ??
      null;

    return {
      title: !isAlbumRoot && !isArtistRoot ? titleVal : null,
      artist: artistVal,
      albumArtist: albumArtistVal,
      album: albumVal,
      year,
      genres,
      bio,
      mbAlbumId:
        extractXmlTags(rawText, 'musicbrainzalbumid')[0] ??
        extractXmlTags(rawText, 'releaseid')[0] ??
        null,
      mbReleaseGroupId:
        extractXmlTags(rawText, 'musicbrainzreleasegroupid')[0] ?? null,
      mbArtistId: extractXmlTags(rawText, 'musicbrainzartistid')[0] ?? null,
      mbRecordingId:
        extractXmlTags(rawText, 'musicbrainztrackid')[0] ??
        extractXmlTags(rawText, 'musicbrainzrecordingid')[0] ??
        null,
    };
  }

  const findKv = (pattern: RegExp): string | null => {
    const m = pattern.exec(rawText);
    const val = m?.[1]?.trim();
    return val && val.length > 0 ? val : null;
  };

  const artist = findKv(
    /^\s*(?:artist|interpret|performer|band)(?:\s|\.)*[:=-]\s*(.+)$/im,
  );
  const albumArtist = findKv(
    /^\s*(?:album\s*artist|albumartist)(?:\s|\.)*[:=-]\s*(.+)$/im,
  );
  const album = findKv(
    /^\s*(?:album|release\s*title|album\s*title)(?:\s|\.)*[:=-]\s*(.+)$/im,
  );
  const title = findKv(
    /^\s*(?:track\s*title|title|titel)(?:\s|\.)*[:=-]\s*(.+)$/im,
  );
  const yearLine = findKv(
    /^\s*(?:year|date|release\s*date|jahr)(?:\s|\.)*[:=-]\s*(.+)$/im,
  );
  const yearMatch = yearLine ? /\b(19\d{2}|20\d{2})\b/.exec(yearLine) : null;
  const year = yearMatch?.[1] ? Number.parseInt(yearMatch[1], 10) : null;
  const genreLine = findKv(/^\s*(?:genre|style)(?:\s|\.)*[:=-]\s*(.+)$/im);
  const genres = genreLine
    ? genreLine
        .split(/[;/,]/)
        .map((g) => g.trim())
        .filter(Boolean)
    : [];
  const bio = findKv(/^\s*(?:biography|bio)(?:\s|\.)*[:=-]\s*(.+)$/im);

  return {
    title,
    artist,
    albumArtist: albumArtist ?? artist,
    album,
    year,
    genres,
    bio,
    mbAlbumId: null,
    mbReleaseGroupId: null,
    mbArtistId: null,
    mbRecordingId: null,
  };
}

function parseCueSheet(rawText: string): {
  album: string | null;
  albumArtist: string | null;
  year: number | null;
  genres: string[];
  tracks: CueTrackEntry[];
} {
  let album: string | null = null;
  let albumArtist: string | null = null;
  let year: number | null = null;
  const genres: string[] = [];
  const tracks: CueTrackEntry[] = [];

  let currentFileStem: string | null = null;
  let currentTrack: CueTrackEntry | null = null;

  const unquote = (val: string): string =>
    val
      .trim()
      .replace(/^["']|["']$/g, '')
      .trim();

  for (const rawLine of rawText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    const remDateMatch = /^REM\s+DATE\s+(.+)$/i.exec(line);
    if (remDateMatch?.[1]) {
      const ym = /\b(19\d{2}|20\d{2})\b/.exec(unquote(remDateMatch[1]));
      if (ym?.[1]) {
        year ??= Number.parseInt(ym[1], 10);
      }
      continue;
    }

    const remGenreMatch = /^REM\s+GENRE\s+(.+)$/i.exec(line);
    if (remGenreMatch?.[1]) {
      const g = unquote(remGenreMatch[1]);
      if (g && !genres.includes(g)) {
        genres.push(g);
      }
      continue;
    }

    const fileMatch = /^FILE\s+(?:"([^"]+)"|(\S+))\s+\S+$/i.exec(line);
    if (fileMatch) {
      const fileName = (fileMatch[1] ?? fileMatch[2] ?? '').trim();
      const base = path.posix.basename(fileName.replace(/\\/g, '/'));
      const ext = path.posix.extname(base);
      currentFileStem =
        path.posix.basename(base, ext).trim().toLowerCase() || null;
      continue;
    }

    const trackMatch = /^TRACK\s+0*(\d+)\s+AUDIO$/i.exec(line);
    if (trackMatch?.[1]) {
      if (currentTrack) {
        tracks.push(currentTrack);
      }
      currentTrack = {
        trackNumber: Number.parseInt(trackMatch[1], 10),
        title: null,
        artist: null,
        fileStem: currentFileStem,
      };
      continue;
    }

    const titleMatch = /^TITLE\s+(.+)$/i.exec(line);
    if (titleMatch?.[1]) {
      const val = unquote(titleMatch[1]);
      if (val) {
        if (currentTrack) {
          currentTrack.title = val;
        } else {
          album ??= val;
        }
      }
      continue;
    }

    const performerMatch = /^PERFORMER\s+(.+)$/i.exec(line);
    if (performerMatch?.[1]) {
      const val = unquote(performerMatch[1]);
      if (val) {
        if (currentTrack) {
          currentTrack.artist = val;
        } else {
          albumArtist ??= val;
        }
      }
    }
  }

  if (currentTrack) {
    tracks.push(currentTrack);
  }

  return { album, albumArtist, year, genres, tracks };
}

function parseJsonSidecar(rawText: string): Partial<TrackSidecarMetadata> {
  try {
    const parsed: unknown = JSON.parse(rawText);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    const obj = parsed as Record<string, unknown>;
    const str = (...keys: string[]): string | null => {
      for (const k of keys) {
        const v = obj[k];
        if (typeof v === 'string' && v.trim().length > 0) {
          return v.trim();
        }
        if (Array.isArray(v)) {
          const firstStr = v.find(
            (item): item is string =>
              typeof item === 'string' && item.trim().length > 0,
          );
          if (firstStr) return firstStr.trim();
        }
      }
      return null;
    };
    const num = (...keys: string[]): number | null => {
      for (const k of keys) {
        const v = obj[k];
        if (typeof v === 'number' && Number.isFinite(v)) {
          return Math.trunc(v);
        }
        if (typeof v === 'string' && /^\d+$/.test(v.trim())) {
          return Number.parseInt(v.trim(), 10);
        }
      }
      return null;
    };

    const rawYear =
      num('release_year', 'year') ??
      (() => {
        const dateStr = str('release_date', 'upload_date', 'date');
        if (!dateStr) return null;
        const m = /^(19\d{2}|20\d{2})/.exec(dateStr);
        return m?.[1] ? Number.parseInt(m[1], 10) : null;
      })();

    const genres: string[] = [];
    for (const k of ['genre', 'genres', 'style']) {
      const v = obj[k];
      if (typeof v === 'string' && v.trim().length > 0) {
        for (const part of v.split(/[;/,]/)) {
          if (part.trim()) genres.push(part.trim());
        }
      } else if (Array.isArray(v)) {
        for (const item of v) {
          if (typeof item === 'string' && item.trim()) {
            genres.push(item.trim());
          }
        }
      }
    }

    const result: Partial<TrackSidecarMetadata> = {};
    const title = str('track', 'title', 'name');
    const artist = str(
      'artist',
      'artists',
      'creator',
      'performer',
      'uploader',
      'channel',
    );
    const albumArtist = str('album_artist', 'albumArtist');
    const album = str('album', 'playlist_title');
    const trackNumber = num('track_number', 'trackNumber', 'playlist_index');
    const discNumber = num('disc_number', 'discNumber');
    const lyrics = str('lyrics', 'unsynced_lyrics');

    if (title) result.title = title;
    if (artist) result.artist = artist;
    if (albumArtist) result.albumArtist = albumArtist;
    if (album) result.album = album;
    if (trackNumber !== null && trackNumber > 0)
      result.trackNumber = trackNumber;
    if (discNumber !== null && discNumber > 0) result.discNumber = discNumber;
    if (rawYear !== null) result.year = rawYear;
    if (genres.length > 0) result.genres = genres;
    if (lyrics) result.lyrics = lyrics;
    return result;
  } catch {
    return {};
  }
}

export async function readSafeTextFile(
  mediaRoot: string,
  relativePath: string,
  maxBytes = 512 * 1024,
): Promise<string | null> {
  try {
    const safeFull = await resolveRealMediaPathAsync(mediaRoot, relativePath);
    const stat = await fs.promises.stat(safeFull);
    if (!stat.isFile() || stat.size <= 0 || stat.size > maxBytes) {
      return null;
    }
    const buf = await fs.promises.readFile(safeFull);
    return buf.toString('utf8');
  } catch {
    return null;
  }
}

export async function readSafeBinaryFile(
  mediaRoot: string,
  relativePath: string,
  maxBytes = 25 * 1024 * 1024,
): Promise<Uint8Array | null> {
  try {
    const safeFull = await resolveRealMediaPathAsync(mediaRoot, relativePath);
    const stat = await fs.promises.stat(safeFull);
    if (!stat.isFile() || stat.size <= 0 || stat.size > maxBytes) {
      return null;
    }
    const buf = await fs.promises.readFile(safeFull);
    return buf.byteLength > 0 ? buf : null;
  } catch {
    return null;
  }
}

export interface FolderEntryIndex {
  lowerSet: Set<string>;
  lowerToActual: Map<string, string>;
  dirLowerToActual: Map<string, string>;
}

/**
 * Caches directory file entries (lowercase filename Set + case-preserving Map)
 * once per directory path so sidecar and cover discovery never triggers ENOENT syscalls.
 */
export async function getCachedFolderEntries(
  mediaRoot: string,
  relDir: string,
  folderEntriesCache: Map<string, FolderEntryIndex>,
): Promise<FolderEntryIndex> {
  const normalizedRel = relDir.replace(/\\/g, '/').replace(/\/+$/, '');
  const cleanRel = normalizedRel === '.' ? '' : normalizedRel;
  const cached = folderEntriesCache.get(cleanRel);
  if (cached) {
    return cached;
  }

  const index: FolderEntryIndex = {
    lowerSet: new Set<string>(),
    lowerToActual: new Map<string, string>(),
    dirLowerToActual: new Map<string, string>(),
  };

  try {
    const realDir = await resolveRealMediaPathAsync(
      mediaRoot,
      cleanRel === '' ? '.' : cleanRel,
    );
    const entries = await fs.promises.readdir(realDir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (isIgnoredMediaEntryName(entry.name)) {
        continue;
      }
      const lower = entry.name.toLowerCase();
      let isDir = entry.isDirectory();
      let isFileOrSymlink = entry.isFile() || entry.isSymbolicLink();
      if (!isDir && !isFileOrSymlink) {
        try {
          const entryStat = await fs.promises.lstat(
            path.join(realDir, entry.name),
          );
          isDir = entryStat.isDirectory();
          isFileOrSymlink = entryStat.isFile() || entryStat.isSymbolicLink();
        } catch {
          continue;
        }
      }
      if (isDir) {
        if (!index.dirLowerToActual.has(lower)) {
          index.dirLowerToActual.set(lower, entry.name);
        }
        continue;
      }
      if (!isFileOrSymlink) {
        continue;
      }
      if (!index.lowerSet.has(lower)) {
        index.lowerSet.add(lower);
        index.lowerToActual.set(lower, entry.name);
      }
    }
  } catch {
    // Missing or inaccessible directory -> cache empty index
  }

  folderEntriesCache.set(cleanRel, index);
  return index;
}

export async function loadFolderSidecarMetadata(
  mediaRoot: string,
  trackRelativeDir: string,
  folderEntriesCache: Map<string, FolderEntryIndex>,
  folderSidecarCache: Map<string, FolderSidecarMetadata>,
): Promise<FolderSidecarMetadata> {
  const cleanRel = trackRelativeDir === '.' ? '' : trackRelativeDir;
  const cached = folderSidecarCache.get(cleanRel);
  if (cached) {
    return cached;
  }

  const meta: FolderSidecarMetadata = {
    artist: null,
    albumArtist: null,
    album: null,
    year: null,
    genres: [],
    mbAlbumId: null,
    mbReleaseGroupId: null,
    mbArtistId: null,
    cueTracks: [],
  };

  const dirsToInspect: string[] = [cleanRel];
  if (cleanRel !== '') {
    const parent = path.posix.dirname(cleanRel);
    dirsToInspect.push(parent === '.' ? '' : parent);
  }

  for (let i = 0; i < dirsToInspect.length; i += 1) {
    const relDir = dirsToInspect[i] ?? '';
    const isParentDir = i > 0;
    const folderIndex = await getCachedFolderEntries(
      mediaRoot,
      relDir,
      folderEntriesCache,
    );

    if (folderIndex.lowerSet.size === 0) {
      continue;
    }

    for (const [lowerName, actualName] of folderIndex.lowerToActual.entries()) {
      const entryRel =
        relDir === '' ? actualName : path.posix.join(relDir, actualName);

      if (lowerName.endsWith('.nfo')) {
        if (isParentDir && lowerName !== 'artist.nfo') {
          continue;
        }
        const text = await readSafeTextFile(mediaRoot, entryRel);
        if (!text) continue;
        const parsed = parseNfoText(text);
        meta.artist ??= parsed.artist;
        meta.albumArtist ??= parsed.albumArtist;
        if (!isParentDir) {
          meta.album ??= parsed.album;
          meta.year ??= parsed.year;
          meta.mbAlbumId ??= parsed.mbAlbumId;
          meta.mbReleaseGroupId ??= parsed.mbReleaseGroupId;
          for (const g of parsed.genres) {
            if (!meta.genres.includes(g)) meta.genres.push(g);
          }
        }
        meta.mbArtistId ??= parsed.mbArtistId;
      } else if (!isParentDir && lowerName.endsWith('.cue')) {
        const text = await readSafeTextFile(mediaRoot, entryRel);
        if (!text) continue;
        const parsedCue = parseCueSheet(text);
        meta.album ??= parsedCue.album;
        meta.albumArtist ??= parsedCue.albumArtist;
        meta.artist ??= parsedCue.albumArtist;
        meta.year ??= parsedCue.year;
        for (const g of parsedCue.genres) {
          if (!meta.genres.includes(g)) meta.genres.push(g);
        }
        if (parsedCue.tracks.length > 0) {
          meta.cueTracks.push(...parsedCue.tracks);
        }
      } else if (
        !isParentDir &&
        (lowerName === 'album.json' ||
          lowerName === 'metadata.json' ||
          lowerName === 'info.json')
      ) {
        const text = await readSafeTextFile(mediaRoot, entryRel);
        if (!text) continue;
        const parsedJson = parseJsonSidecar(text);
        meta.artist ??= parsedJson.artist ?? null;
        meta.albumArtist ??=
          parsedJson.albumArtist ?? parsedJson.artist ?? null;
        meta.album ??= parsedJson.album ?? null;
        meta.year ??= parsedJson.year ?? null;
        for (const g of parsedJson.genres ?? []) {
          if (!meta.genres.includes(g)) meta.genres.push(g);
        }
      }
    }
  }

  folderSidecarCache.set(cleanRel, meta);
  return meta;
}

export async function loadTrackSidecarMetadata(
  mediaRoot: string,
  trackRelativePath: string,
  folderEntriesCache: Map<string, FolderEntryIndex>,
  folderSidecar: FolderSidecarMetadata | null,
  fallbackTrackNumber: number | null,
  options: { skipMetadata?: boolean; skipLyrics?: boolean } = {},
): Promise<TrackSidecarMetadata> {
  const relDir = path.posix.dirname(trackRelativePath);
  const cleanDir = relDir === '.' ? '' : relDir;
  const ext = path.posix.extname(trackRelativePath);
  const trackStem = path.posix.basename(trackRelativePath, ext).trim();
  const lowerStem = trackStem.toLowerCase();
  const joinRel = (fileName: string): string =>
    cleanDir === '' ? fileName : path.posix.join(cleanDir, fileName);

  const result: TrackSidecarMetadata = {
    title: null,
    artist: folderSidecar?.artist ?? null,
    albumArtist: folderSidecar?.albumArtist ?? null,
    album: folderSidecar?.album ?? null,
    trackNumber: null,
    discNumber: null,
    year: folderSidecar?.year ?? null,
    genres: [...(folderSidecar?.genres ?? [])],
    lyrics: null,
    mbAlbumId: folderSidecar?.mbAlbumId ?? null,
    mbReleaseGroupId: folderSidecar?.mbReleaseGroupId ?? null,
    mbArtistId: folderSidecar?.mbArtistId ?? null,
    mbRecordingId: null,
  };

  if (options.skipMetadata && options.skipLyrics) {
    return result;
  }

  const folderIndex = await getCachedFolderEntries(
    mediaRoot,
    cleanDir,
    folderEntriesCache,
  );

  if (!options.skipMetadata) {
    if (folderSidecar && folderSidecar.cueTracks.length > 0) {
      const cueMatch =
        folderSidecar.cueTracks.find(
          (t) => t.fileStem !== null && t.fileStem === lowerStem,
        ) ??
        (fallbackTrackNumber !== null
          ? folderSidecar.cueTracks.find(
              (t) => t.trackNumber === fallbackTrackNumber,
            )
          : undefined);
      if (cueMatch) {
        if (cueMatch.title) result.title = cueMatch.title;
        if (cueMatch.artist) result.artist = cueMatch.artist;
        if (cueMatch.trackNumber !== null) {
          result.trackNumber = cueMatch.trackNumber;
        }
      }
    }

    for (const jsonLower of [`${lowerStem}.info.json`, `${lowerStem}.json`]) {
      const actualName = folderIndex.lowerToActual.get(jsonLower);
      if (!actualName) continue;
      const jsonText = await readSafeTextFile(mediaRoot, joinRel(actualName));
      if (jsonText) {
        const parsed = parseJsonSidecar(jsonText);
        if (parsed.title) result.title = parsed.title;
        if (parsed.artist) result.artist = parsed.artist;
        if (parsed.albumArtist) result.albumArtist = parsed.albumArtist;
        if (parsed.album) result.album = parsed.album;
        if (parsed.trackNumber !== undefined && parsed.trackNumber !== null) {
          result.trackNumber = parsed.trackNumber;
        }
        if (parsed.discNumber !== undefined && parsed.discNumber !== null) {
          result.discNumber = parsed.discNumber;
        }
        if (parsed.year !== undefined && parsed.year !== null) {
          result.year = parsed.year;
        }
        if (parsed.genres && parsed.genres.length > 0) {
          for (const g of parsed.genres) {
            if (!result.genres.includes(g)) result.genres.push(g);
          }
        }
        if (parsed.lyrics && !options.skipLyrics) {
          result.lyrics = parsed.lyrics;
        }
        break;
      }
    }

    const actualTrackNfo = folderIndex.lowerToActual.get(`${lowerStem}.nfo`);
    if (actualTrackNfo) {
      const trackNfoText = await readSafeTextFile(
        mediaRoot,
        joinRel(actualTrackNfo),
      );
      if (trackNfoText) {
        const parsedNfo = parseNfoText(trackNfoText);
        if (parsedNfo.title) result.title = parsedNfo.title;
        if (parsedNfo.artist) result.artist = parsedNfo.artist;
        if (parsedNfo.albumArtist) result.albumArtist = parsedNfo.albumArtist;
        if (parsedNfo.album) result.album = parsedNfo.album;
        if (parsedNfo.year !== null) result.year = parsedNfo.year;
        if (parsedNfo.mbRecordingId) {
          result.mbRecordingId = parsedNfo.mbRecordingId;
        }
        for (const g of parsedNfo.genres) {
          if (!result.genres.includes(g)) result.genres.push(g);
        }
      }
    }
  }

  if (!options.skipLyrics && !result.lyrics) {
    const lrcName = folderIndex.lowerToActual.get(`${lowerStem}.lrc`);
    if (lrcName) {
      const lrcText = await readSafeTextFile(mediaRoot, joinRel(lrcName));
      if (lrcText && lrcText.trim().length > 0) {
        result.lyrics = lrcText.trim();
      }
    }
    if (!result.lyrics) {
      const txtName = folderIndex.lowerToActual.get(`${lowerStem}.txt`);
      if (txtName) {
        const txtText = await readSafeTextFile(mediaRoot, joinRel(txtName));
        if (txtText && txtText.trim().length > 0) {
          result.lyrics = txtText.trim();
        }
      }
    }
  }

  return result;
}

export async function loadArtistSidecarInfo(
  mediaRoot: string,
  trackRelativeDir: string,
  folderEntriesCache: Map<string, FolderEntryIndex>,
  artistSidecarCache: Map<string, ArtistSidecarInfo>,
): Promise<ArtistSidecarInfo> {
  const cleanRel = trackRelativeDir === '.' ? '' : trackRelativeDir;
  const cached = artistSidecarCache.get(cleanRel);
  if (cached) {
    return cached;
  }

  const dirsToInspect: string[] = [cleanRel];
  if (cleanRel !== '') {
    const parent = path.posix.dirname(cleanRel);
    dirsToInspect.push(parent === '.' ? '' : parent);
  }

  let bio: string | null = null;
  let imageRelPath: string | null = null;
  let imageExt: string | null = null;

  for (const relDir of dirsToInspect) {
    const folderIndex = await getCachedFolderEntries(
      mediaRoot,
      relDir,
      folderEntriesCache,
    );
    if (folderIndex.lowerSet.size === 0) {
      continue;
    }

    if (bio === null && folderIndex.lowerSet.has('artist.nfo')) {
      const actualNfo = folderIndex.lowerToActual.get('artist.nfo');
      if (actualNfo) {
        const nfoRel =
          relDir === '' ? actualNfo : path.posix.join(relDir, actualNfo);
        const text = await readSafeTextFile(mediaRoot, nfoRel);
        if (text) {
          const parsed = parseNfoText(text);
          if (parsed.bio && parsed.bio.trim().length > 0) {
            bio = parsed.bio.trim();
          }
        }
      }
    }

    if (imageRelPath === null) {
      for (const candidateImg of [
        'artist.jpg',
        'artist.jpeg',
        'artist.png',
        'artist.webp',
      ]) {
        const actualImg = folderIndex.lowerToActual.get(candidateImg);
        if (actualImg) {
          imageRelPath =
            relDir === '' ? actualImg : path.posix.join(relDir, actualImg);
          const rawExt = path.extname(candidateImg).toLowerCase();
          imageExt = rawExt === '.jpeg' ? '.jpg' : rawExt;
          break;
        }
      }
    }

    if (bio !== null && imageRelPath !== null) {
      break;
    }
  }

  const info: ArtistSidecarInfo = { bio, imageRelPath, imageExt };
  artistSidecarCache.set(cleanRel, info);
  return info;
}

interface FfprobeProbeOutput {
  streams?: Array<{
    codec_type?: string;
    codec_name?: string;
    sample_rate?: string;
    channels?: number;
    bits_per_sample?: number;
    bit_rate?: string;
    tags?: Record<string, string>;
  }>;
  format?: {
    duration?: string;
    bit_rate?: string;
    tags?: Record<string, string>;
  };
}

function runFfprobeExecFile(
  fullPath: string,
  signal?: AbortSignal,
): Promise<string> {
  if (signal?.aborted) {
    return Promise.reject(new ValidationError('ffprobe aborted before start'));
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    let forceKillTimer: ReturnType<typeof setTimeout> | undefined;

    const cleanup = () => {
      if (forceKillTimer) {
        clearTimeout(forceKillTimer);
        forceKillTimer = undefined;
      }
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
    };

    const childRef: ChildProcess = execFile(
      'ffprobe',
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration,bit_rate:format_tags:stream=codec_type,codec_name,sample_rate,channels,bits_per_sample,bit_rate:stream_tags',
        '-of',
        'json',
        fullPath,
      ],
      {
        timeout: 10_000,
        killSignal: 'SIGKILL',
        maxBuffer: 2 * 1024 * 1024,
        windowsHide: true,
        ...(signal ? { signal } : {}),
      },
      (err, stdout) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (err) {
          reject(
            new ValidationError(`ffprobe failed: ${err.message}`, {
              cause: err,
            }),
          );
          return;
        }
        resolve(stdout);
      },
    );

    const onAbort = () => {
      if (!childRef.killed) {
        childRef.kill('SIGTERM');
        forceKillTimer = setTimeout(() => {
          if (childRef.exitCode === null && childRef.signalCode === null) {
            childRef.kill('SIGKILL');
          }
        }, 1000);
        forceKillTimer.unref();
      }
      if (!settled) {
        settled = true;
        cleanup();
        reject(new ValidationError('ffprobe aborted'));
      }
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

export async function probeAudioWithFfprobe(
  fullPath: string,
  signal?: AbortSignal,
): Promise<IAudioMetadata | null> {
  if (signal?.aborted) {
    throw new ValidationError('ffprobe aborted');
  }
  try {
    const stdout = await runFfprobeExecFile(fullPath, signal);
    const parsed = JSON.parse(stdout) as FfprobeProbeOutput;
    const audioStream = (parsed.streams ?? []).find(
      (s) => s.codec_type === 'audio' && Boolean(s.codec_name),
    );
    if (!audioStream?.codec_name) {
      return null;
    }

    const durationSec = Number.parseFloat(parsed.format?.duration ?? '0');
    const sampleRate = Number.parseInt(audioStream.sample_rate ?? '0', 10);
    if (
      (!Number.isFinite(durationSec) || durationSec <= 0) &&
      (!Number.isFinite(sampleRate) || sampleRate <= 0)
    ) {
      return null;
    }

    const rawTags: Record<string, string> = {
      ...(audioStream.tags ?? {}),
      ...(parsed.format?.tags ?? {}),
    };
    const getTag = (...keys: string[]): string | undefined => {
      for (const [k, v] of Object.entries(rawTags)) {
        if (keys.includes(k.toLowerCase()) && v.trim().length > 0) {
          return v.trim();
        }
      }
      return undefined;
    };

    const bitrateRaw = Number.parseInt(
      audioStream.bit_rate ?? parsed.format?.bit_rate ?? '0',
      10,
    );
    const trackTag = getTag('track', 'tracknumber');
    const trackNo = trackTag
      ? Number.parseInt(trackTag.split('/')[0] ?? '', 10)
      : null;
    const discTag = getTag('disc', 'discnumber');
    const discNo = discTag
      ? Number.parseInt(discTag.split('/')[0] ?? '', 10)
      : null;
    const yearTag = getTag('date', 'year', 'originaldate');
    const yearNo = yearTag ? Number.parseInt(yearTag.slice(0, 4), 10) : null;
    const artistVal = getTag('artist', 'performer');
    const genreVal = getTag('genre');
    const bpmTag = getTag('bpm', 'tbpm');
    const bpmNo = bpmTag ? Number.parseFloat(bpmTag) : NaN;
    const keyTag = getTag('initialkey', 'initial_key', 'tkey', 'key');
    const releaseTypeTag = getTag(
      'releasetype',
      'musicbrainz album type',
      'musicbrainz_album_type',
    );
    const lyricsTag = getTag('lyrics', 'unsyncedlyrics');

    const titleVal = getTag('title');
    const albumArtistVal = getTag('album_artist', 'albumartist');
    const albumVal = getTag('album');
    const albumSortVal = getTag('albumsort', 'album_sort');
    const artistSortVal = getTag('artistsort', 'artist_sort');
    const albumArtistSortVal = getTag('albumartistsort', 'album_artist_sort');

    const common: IAudioMetadata['common'] = {
      track: {
        no: Number.isFinite(trackNo) ? trackNo : null,
        of: null,
      },
      disk: {
        no: Number.isFinite(discNo) ? discNo : null,
        of: null,
      },
      movementIndex: { no: null, of: null },
      ...(titleVal !== undefined ? { title: titleVal } : {}),
      ...(artistVal !== undefined
        ? { artist: artistVal, artists: [artistVal] }
        : {}),
      ...(albumArtistVal !== undefined ? { albumartist: albumArtistVal } : {}),
      ...(albumVal !== undefined ? { album: albumVal } : {}),
      ...(albumSortVal !== undefined ? { albumsort: albumSortVal } : {}),
      ...(artistSortVal !== undefined ? { artistsort: artistSortVal } : {}),
      ...(albumArtistSortVal !== undefined
        ? { albumartistsort: albumArtistSortVal }
        : {}),
      ...(yearNo !== null && Number.isFinite(yearNo) ? { year: yearNo } : {}),
      ...(genreVal !== undefined ? { genre: [genreVal] } : {}),
      ...(Number.isFinite(bpmNo) && bpmNo >= 20 && bpmNo <= 300
        ? { bpm: bpmNo }
        : {}),
      ...(keyTag !== undefined ? { key: keyTag } : {}),
      ...(releaseTypeTag !== undefined
        ? { releasetype: [releaseTypeTag] }
        : {}),
    };

    const format: IAudioMetadata['format'] = {
      tagTypes: [],
      trackInfo: [],
      codec: audioStream.codec_name,
      ...(Number.isFinite(durationSec) && durationSec > 0
        ? { duration: durationSec }
        : {}),
      ...(Number.isFinite(bitrateRaw) && bitrateRaw > 0
        ? { bitrate: bitrateRaw }
        : {}),
      ...(Number.isFinite(sampleRate) && sampleRate > 0 ? { sampleRate } : {}),
      ...(audioStream.channels !== undefined
        ? { numberOfChannels: audioStream.channels }
        : {}),
      ...(audioStream.bits_per_sample && audioStream.bits_per_sample > 0
        ? { bitsPerSample: audioStream.bits_per_sample }
        : {}),
    };

    return {
      format,
      native: {
        ...(keyTag || releaseTypeTag || lyricsTag
          ? {
              ffprobe: [
                ...(keyTag ? [{ id: 'INITIALKEY', value: keyTag }] : []),
                ...(releaseTypeTag
                  ? [{ id: 'RELEASETYPE', value: releaseTypeTag }]
                  : []),
                ...(lyricsTag ? [{ id: 'LYRICS', value: lyricsTag }] : []),
              ],
            }
          : {}),
      },
      quality: { warnings: [] },
      common,
    };
  } catch (err) {
    if (signal?.aborted) {
      throw err;
    }
    return null;
  }
}

function mergeAudioMetadata(
  base: IAudioMetadata,
  fallback: IAudioMetadata,
): IAudioMetadata {
  const resolvedDuration =
    base.format.duration && base.format.duration > 0
      ? base.format.duration
      : fallback.format.duration;
  const resolvedCodec = base.format.codec ?? fallback.format.codec;
  const resolvedBitrate = base.format.bitrate ?? fallback.format.bitrate;
  const resolvedSampleRate =
    base.format.sampleRate ?? fallback.format.sampleRate;
  const resolvedChannels =
    base.format.numberOfChannels ?? fallback.format.numberOfChannels;
  const resolvedBitsPerSample =
    base.format.bitsPerSample ?? fallback.format.bitsPerSample;

  const mergedTitle = base.common.title || fallback.common.title;
  const mergedArtist = base.common.artist || fallback.common.artist;
  const mergedArtists =
    base.common.artists && base.common.artists.length > 0
      ? base.common.artists
      : fallback.common.artists;
  const mergedAlbumArtist =
    base.common.albumartist || fallback.common.albumartist;
  const mergedAlbum = base.common.album || fallback.common.album;
  const mergedAlbumSort = base.common.albumsort || fallback.common.albumsort;
  const mergedArtistSort = base.common.artistsort || fallback.common.artistsort;
  const mergedAlbumArtistSort =
    base.common.albumartistsort || fallback.common.albumartistsort;
  const mergedYear = base.common.year ?? fallback.common.year;
  const mergedGenre =
    base.common.genre && base.common.genre.length > 0
      ? base.common.genre
      : fallback.common.genre;
  const mergedBpm = base.common.bpm ?? fallback.common.bpm;
  const mergedKey = base.common.key ?? fallback.common.key;
  const mergedReleaseType =
    base.common.releasetype && base.common.releasetype.length > 0
      ? base.common.releasetype
      : fallback.common.releasetype;
  const mergedLyrics =
    base.common.lyrics && base.common.lyrics.length > 0
      ? base.common.lyrics
      : fallback.common.lyrics;

  return {
    ...base,
    format: {
      ...base.format,
      ...(resolvedDuration !== undefined ? { duration: resolvedDuration } : {}),
      ...(resolvedCodec !== undefined ? { codec: resolvedCodec } : {}),
      ...(resolvedBitrate !== undefined ? { bitrate: resolvedBitrate } : {}),
      ...(resolvedSampleRate !== undefined
        ? { sampleRate: resolvedSampleRate }
        : {}),
      ...(resolvedChannels !== undefined
        ? { numberOfChannels: resolvedChannels }
        : {}),
      ...(resolvedBitsPerSample !== undefined
        ? { bitsPerSample: resolvedBitsPerSample }
        : {}),
    },
    native: {
      ...fallback.native,
      ...base.native,
    },
    common: {
      ...fallback.common,
      ...base.common,
      ...(mergedTitle !== undefined ? { title: mergedTitle } : {}),
      ...(mergedArtist !== undefined ? { artist: mergedArtist } : {}),
      ...(mergedArtists !== undefined ? { artists: mergedArtists } : {}),
      ...(mergedAlbumArtist !== undefined
        ? { albumartist: mergedAlbumArtist }
        : {}),
      ...(mergedAlbum !== undefined ? { album: mergedAlbum } : {}),
      ...(mergedAlbumSort !== undefined ? { albumsort: mergedAlbumSort } : {}),
      ...(mergedArtistSort !== undefined
        ? { artistsort: mergedArtistSort }
        : {}),
      ...(mergedAlbumArtistSort !== undefined
        ? { albumartistsort: mergedAlbumArtistSort }
        : {}),
      ...(mergedYear !== undefined ? { year: mergedYear } : {}),
      ...(mergedGenre !== undefined ? { genre: mergedGenre } : {}),
      ...(mergedBpm !== undefined ? { bpm: mergedBpm } : {}),
      ...(mergedKey !== undefined ? { key: mergedKey } : {}),
      ...(mergedReleaseType !== undefined
        ? { releasetype: mergedReleaseType }
        : {}),
      ...(mergedLyrics !== undefined ? { lyrics: mergedLyrics } : {}),
      track: {
        no: base.common.track.no ?? fallback.common.track.no,
        of: base.common.track.of ?? fallback.common.track.of,
      },
      disk: {
        no: base.common.disk.no ?? fallback.common.disk.no,
        of: base.common.disk.of ?? fallback.common.disk.of,
      },
    },
  };
}

export async function parseAudioFileResilient(
  fullPath: string,
  options: { skipCovers?: boolean; signal?: AbortSignal } = {},
): Promise<IAudioMetadata> {
  const skipCovers = options.skipCovers ?? false;
  const parseWithTimeout = async (duration: boolean): Promise<IAudioMetadata> =>
    Promise.race([
      parseFile(fullPath, { duration, skipCovers }),
      new Promise<never>((_, reject) => {
        const timer = setTimeout(
          () => reject(new Error('Audio tag parse timeout (15s)')),
          15_000,
        );
        timer.unref();
      }),
    ]);

  try {
    const primary = await parseWithTimeout(true);
    if (
      (!primary.format.duration || primary.format.duration <= 0) &&
      !options.signal?.aborted
    ) {
      const ffprobeMeta = await probeAudioWithFfprobe(fullPath, options.signal);
      if (ffprobeMeta) {
        return mergeAudioMetadata(primary, ffprobeMeta);
      }
    }
    return primary;
  } catch (primaryErr) {
    if (options.signal?.aborted) {
      throw primaryErr;
    }
    try {
      const fastMeta = await parseWithTimeout(false);
      const needsFfprobe =
        !fastMeta.format.duration ||
        fastMeta.format.duration <= 0 ||
        !fastMeta.format.bitrate ||
        !fastMeta.format.sampleRate ||
        !fastMeta.format.numberOfChannels ||
        !fastMeta.common.title;
      if (needsFfprobe) {
        const ffprobeMeta = await probeAudioWithFfprobe(
          fullPath,
          options.signal,
        );
        if (ffprobeMeta) {
          return mergeAudioMetadata(fastMeta, ffprobeMeta);
        }
      }
      return fastMeta;
    } catch {
      const ffprobeMeta = await probeAudioWithFfprobe(fullPath, options.signal);
      if (ffprobeMeta) {
        return ffprobeMeta;
      }
      throw primaryErr;
    }
  }
}

export function extractEmbeddedLyrics(metadata: IAudioMetadata): string | null {
  const common = metadata.common;
  if (common.lyrics && common.lyrics.length > 0) {
    const firstLyric: unknown = common.lyrics[0];
    if (typeof firstLyric === 'string' && firstLyric.trim().length > 0) {
      return firstLyric.trim();
    }
    if (
      firstLyric &&
      typeof firstLyric === 'object' &&
      'text' in firstLyric &&
      typeof (firstLyric as { text?: unknown }).text === 'string'
    ) {
      const text = (firstLyric as { text: string }).text.trim();
      if (text.length > 0) return text;
    }
  }

  if (metadata.native) {
    for (const tagList of Object.values(metadata.native)) {
      for (const tag of tagList) {
        const tagIdUpper = tag.id.toUpperCase();
        if (
          tagIdUpper === 'USLT' ||
          tagIdUpper === 'SYLT' ||
          tagIdUpper === 'LYRICS' ||
          tagIdUpper === 'UNSYNCEDLYRICS' ||
          tagIdUpper === 'TXXX:LYRICS'
        ) {
          if (typeof tag.value === 'string' && tag.value.trim().length > 0) {
            return tag.value.trim();
          }
          if (
            tag.value &&
            typeof tag.value === 'object' &&
            'text' in tag.value &&
            typeof (tag.value as { text?: unknown }).text === 'string'
          ) {
            const text = (tag.value as { text: string }).text.trim();
            if (text.length > 0) return text;
          }
        }
      }
    }
  }

  return null;
}

export function extractEmbeddedBpm(metadata: IAudioMetadata): number | null {
  if (
    typeof metadata.common.bpm === 'number' &&
    Number.isFinite(metadata.common.bpm) &&
    metadata.common.bpm >= 20 &&
    metadata.common.bpm <= 300
  ) {
    return Number(metadata.common.bpm.toFixed(1));
  }

  if (metadata.native) {
    for (const tagList of Object.values(metadata.native)) {
      for (const tag of tagList) {
        const idUpper = tag.id.toUpperCase();
        if (idUpper === 'TBPM' || idUpper === 'BPM' || idUpper === 'TXXX:BPM') {
          const val =
            typeof tag.value === 'number'
              ? tag.value
              : typeof tag.value === 'string'
                ? Number.parseFloat(tag.value)
                : NaN;
          if (Number.isFinite(val) && val >= 20 && val <= 300) {
            return Number(val.toFixed(1));
          }
        }
      }
    }
  }

  return null;
}

export function extractEmbeddedInitialKey(
  metadata: IAudioMetadata,
): string | null {
  if (typeof metadata.common.key === 'string' && metadata.common.key.trim()) {
    return metadata.common.key.trim();
  }

  if (metadata.native) {
    for (const tagList of Object.values(metadata.native)) {
      for (const tag of tagList) {
        const idUpper = tag.id.toUpperCase();
        if (
          idUpper === 'TKEY' ||
          idUpper === 'INITIALKEY' ||
          idUpper === 'INITIAL_KEY' ||
          idUpper === 'TXXX:INITIALKEY' ||
          idUpper === 'KEY'
        ) {
          if (typeof tag.value === 'string' && tag.value.trim().length > 0) {
            return tag.value.trim();
          }
        }
      }
    }
  }

  return null;
}

export function deriveAlbumReleaseType(params: {
  metadata: IAudioMetadata;
  isCompilation: boolean;
  albumTitle: string;
  genres: string[];
}): AlbumReleaseType {
  const candidates: string[] = [];

  if (Array.isArray(params.metadata.common.releasetype)) {
    for (const val of params.metadata.common.releasetype) {
      if (typeof val === 'string' && val.trim()) {
        candidates.push(val.trim().toLowerCase());
      }
    }
  }

  if (params.metadata.native) {
    for (const tagList of Object.values(params.metadata.native)) {
      for (const tag of tagList) {
        const idUpper = tag.id.toUpperCase();
        if (
          idUpper === 'RELEASETYPE' ||
          idUpper === 'MUSICBRAINZ ALBUM TYPE' ||
          idUpper === 'TXXX:MUSICBRAINZ ALBUM TYPE' ||
          idUpper.includes('RELEASETYPE')
        ) {
          if (typeof tag.value === 'string' && tag.value.trim()) {
            candidates.push(tag.value.trim().toLowerCase());
          }
        }
      }
    }
  }

  const joinedCandidates = candidates.join(' ');
  if (joinedCandidates) {
    if (/\blive\b/.test(joinedCandidates)) return 'live';
    if (/\bsoundtrack\b/.test(joinedCandidates)) return 'soundtrack';
    if (/\bcompilation\b/.test(joinedCandidates)) return 'compilation';
    if (/\bep\b/.test(joinedCandidates)) return 'ep';
    if (/\bsingle\b/.test(joinedCandidates)) return 'single';
  }

  const lowerTitle = params.albumTitle.toLowerCase();
  const lowerGenres = params.genres.map((g) => g.toLowerCase());
  if (
    lowerGenres.includes('soundtrack') ||
    /\b(?:soundtrack|ost|original\s+motion\s+picture|original\s+score)\b/.test(
      lowerTitle,
    )
  ) {
    return 'soundtrack';
  }
  if (
    /[[(]\s*live(?:\s+(?:at|in|from|album|\d{4}))?[^)\]]*[)\]]|\blive\s+at\b/.test(
      lowerTitle,
    )
  ) {
    return 'live';
  }
  if (params.isCompilation) {
    return 'compilation';
  }
  if (/[[(]\s*ep\s*[)\]]|\bep$/.test(lowerTitle)) {
    return 'ep';
  }
  if (/[[(]\s*single\s*[)\]]|\bsingle$/.test(lowerTitle)) {
    return 'single';
  }

  return 'album';
}

const LRC_TIMESTAMP_REGEX = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
const LRC_OFFSET_REGEX = /^\s*\[offset:\s*([+-]?\d+)\s*\]\s*$/i;
const LRC_META_TAG_REGEX =
  /^\s*\[(?:ar|ti|al|au|by|length|re|ve|id|tool| lyrics):\s*.*\]\s*$/i;

export function parseLrcContentForCache(rawContent: string): {
  isSynced: boolean;
  lines: LyricsLine[];
} {
  const normalized = rawContent.replace(/\r\n?/g, '\n').trim();
  if (!normalized) {
    return { isSynced: false, lines: [] };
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
    };
  }

  return {
    isSynced: false,
    lines: plainLines.map((text) => ({ timeMs: 0, text })),
  };
}
