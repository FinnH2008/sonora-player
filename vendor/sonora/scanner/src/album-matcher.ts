import { type AlbumReleaseType, isVariousArtists } from '@sonora/core';
import type { AlbumMatch, AlbumToMatch, MatchTrack } from '@sonora/db';

export interface ReleaseTrack {
  recordingId: string;
  title: string;
  discNumber: number;
  trackNumber: number;
  lengthMs: number | null;
}

/** Eine Veröffentlichung bei MusicBrainz mit ihrer ganzen Titelliste. */
export interface ReleaseDetails {
  id: string;
  title: string;
  artistName: string | null;
  isVariousArtists: boolean;
  releaseGroupId: string | null;
  /** Jahr, in dem das Album zum ersten Mal erschien. */
  releaseYear: number | null;
  releaseType: AlbumReleaseType | null;
  isOfficial: boolean;
  tracks: ReleaseTrack[];
}

interface Pair {
  local: MatchTrack;
  remote: ReleaseTrack;
  distance: number;
}

export interface AlbumComparison {
  release: ReleaseDetails;
  pairs: Pair[];
  /** 0 = deckungsgleich, 1 = nichts passt. */
  distance: number;
  titleScore: number;
  missing: number;
  isMatch: boolean;
}

const LENGTH_FREE_MS = 3000;
const LENGTH_LIMIT_MS = 10_000;
const MIN_TITLE_SCORE = 0.8;
const MIN_ALBUM_SCORE = 0.75;
const MAX_DISTANCE = 0.15;
/** So nah dürfen zwei verschiedene Alben höchstens beieinander liegen. */
const MIN_LEAD = 0.03;

const VERSION_WORDS = [
  'live',
  'unplugged',
  'acoustic',
  'akustik',
  'remix',
  'mix',
  'instrumental',
  'karaoke',
  'demo',
  'edit',
  'orchestral',
];
const EDITION_WORDS =
  /\b(?:deluxe|remaster(?:ed)?|anniversary|edition|explicit|clean|bonus|expanded|special|limited|version|reissue|disc|disk|cd|vol(?:ume)?)\b/;

function words(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Trennt „Song (feat. Anna) [Live]“ in „song“ und die Fassung „live“. */
function splitTitle(value: string): { name: string; version: string } {
  const extras: string[] = [];
  const base = value
    .replace(/[([]([^)\]]*)[)\]]/g, (_, extra: string) => {
      extras.push(words(extra));
      return ' ';
    })
    .replace(/\s+[-–—]\s+([^-–—]+)$/, (whole, extra: string) => {
      const text = words(extra);
      if (!VERSION_WORDS.some((word) => text.split(' ').includes(word))) {
        return whole;
      }
      extras.push(text);
      return ' ';
    })
    .replace(/\s+(?:feat\.?|ft\.?|featuring)\s.*$/i, ' ');
  const found = new Set(extras.join(' ').split(' '));
  return {
    name: words(base) || words(value),
    version: VERSION_WORDS.filter((word) => found.has(word)).join(' '),
  };
}

/** Anteil gemeinsamer Buchstabenpaare; verzeiht Tippfehler. */
export function similarity(a: string, b: string): number {
  if (a === b) return 1;
  const compactA = a.replace(/ /g, '');
  const compactB = b.replace(/ /g, '');
  if (compactA === compactB) return 1;
  if (compactA.length < 2 || compactB.length < 2) return 0;
  const pairs = new Map<string, number>();
  for (let i = 0; i < compactA.length - 1; i += 1) {
    const pair = compactA.slice(i, i + 2);
    pairs.set(pair, (pairs.get(pair) ?? 0) + 1);
  }
  let hits = 0;
  for (let i = 0; i < compactB.length - 1; i += 1) {
    const pair = compactB.slice(i, i + 2);
    const left = pairs.get(pair) ?? 0;
    if (left > 0) {
      pairs.set(pair, left - 1);
      hits += 1;
    }
  }
  return (2 * hits) / (compactA.length + compactB.length - 2);
}

/** „01 - Große Freiheit“ stammt aus dem Dateinamen. */
const FILE_NUMBER = /^\d{1,3}(?:\s*[-._)]\s*|\s+)(?=\S)/;

function titleScore(
  local: string,
  remote: string,
  isLiveRelease: boolean,
): { score: number; isFileName: boolean } {
  const wanted = splitTitle(remote);
  const score = (value: string) => {
    const mine = splitTitle(value);
    const base = similarity(mine.name, wanted.name);
    if (mine.version === wanted.version) return base;
    // Auf Konzertalben steht „live“ mal am Titel und mal nicht.
    const rest = (version: string) =>
      version.replace(/\b(?:live|unplugged|acoustic|akustik)\b/g, '').trim();
    return isLiveRelease && rest(mine.version) === rest(wanted.version)
      ? base
      : base * 0.7;
  };
  const plain = score(local);
  const spaced = local.replace(/_/g, ' ').trim();
  const cleaned = score(spaced.replace(FILE_NUMBER, ''));
  return cleaned > plain
    ? { score: cleaned, isFileName: true }
    : { score: plain, isFileName: false };
}

function lengthPenalty(local: number, remote: number | null): number | null {
  if (remote === null || local <= 0) return 0.2;
  const difference = Math.abs(local - remote);
  if (difference > LENGTH_LIMIT_MS) return null;
  return difference <= LENGTH_FREE_MS
    ? 0
    : (difference - LENGTH_FREE_MS) / (LENGTH_LIMIT_MS - LENGTH_FREE_MS);
}

function comparePair(
  local: MatchTrack,
  remote: ReleaseTrack,
  isLiveRelease: boolean,
): number | null {
  const isSamePlace =
    local.trackNumber === remote.trackNumber &&
    local.discNumber === remote.discNumber;
  const isSameNumber = local.trackNumber === remote.trackNumber;
  const place = isSamePlace ? 0 : isSameNumber ? 0.3 : 1;
  const { score } = titleScore(local.title, remote.title, isLiveRelease);
  const length = lengthPenalty(local.durationMs, remote.lengthMs);
  if (local.recordingId === remote.recordingId && score >= 0.5) {
    return place * 0.05;
  }
  if (length === null) return null;
  const isClose = remote.lengthMs !== null && length === 0;
  if (score < MIN_TITLE_SCORE && !(score >= 0.5 && isSamePlace && isClose)) {
    return null;
  }
  return (1 - score) * 0.6 + length * 0.3 + place * 0.1;
}

function albumTitleScore(local: string, remote: string): number {
  const reduce = (value: string) =>
    words(
      value.replace(/[([]([^)\]]*)[)\]]/g, (whole, extra: string) =>
        EDITION_WORDS.test(words(extra)) ? ' ' : whole,
      ),
    ) || words(value);
  const [a, b] = [reduce(local), reduce(remote)];
  const direct = similarity(a, b);
  // „Lichter der Stadt“ und „Lichter der Stadt Live“: Die Titelliste entscheidet.
  const isPart =
    a.length >= 5 && b.length >= 5 && (a.startsWith(b) || b.startsWith(a));
  return Math.max(direct, isPart ? MIN_ALBUM_SCORE : 0);
}

function isSameArtist(album: AlbumToMatch, release: ReleaseDetails): boolean {
  const local = album.artistName ?? '';
  if (release.isVariousArtists || isVariousArtists(local)) return true;
  if (!local || local === 'Unknown Artist' || !release.artistName) return true;
  const [a, b] = [words(local), words(release.artistName)];
  return a.includes(b) || b.includes(a) || similarity(a, b) >= 0.75;
}

/** Vergleicht alle Titel eines Albums mit einer Veröffentlichung. */
export function compareAlbum(
  album: AlbumToMatch,
  release: ReleaseDetails,
): AlbumComparison {
  const isLive = release.releaseType === 'live';
  const possible: Pair[] = [];
  for (const local of album.tracks) {
    for (const remote of release.tracks) {
      const distance = comparePair(local, remote, isLive);
      if (distance !== null) possible.push({ local, remote, distance });
    }
  }
  possible.sort((a, b) => a.distance - b.distance);
  const usedLocal = new Set<MatchTrack>();
  const usedRemote = new Set<ReleaseTrack>();
  const pairs = possible.filter(({ local, remote }) => {
    if (usedLocal.has(local) || usedRemote.has(remote)) return false;
    usedLocal.add(local);
    usedRemote.add(remote);
    return true;
  });

  const count = album.tracks.length;
  const unmatched = count - pairs.length;
  const distance =
    count === 0
      ? 1
      : (pairs.reduce((sum, pair) => sum + pair.distance, 0) + unmatched) /
        count;
  const score = albumTitleScore(album.title, release.title);
  // Ein einzelner Titel steht auf vielen Alben; er muss genau passen.
  const isTight =
    count > 1 || pairs.every((pair) => pair.distance <= 0.05 && score === 1);
  return {
    release,
    pairs,
    distance,
    titleScore: score,
    missing: release.tracks.length - pairs.length,
    isMatch:
      count > 0 &&
      unmatched <= Math.floor(count / 10) &&
      distance <= MAX_DISTANCE &&
      score >= MIN_ALBUM_SCORE &&
      isTight &&
      isSameArtist(album, release),
  };
}

/** Kleiner ist besser: Abstand, dann Name des Albums, dann fehlende Titel. */
function rank(item: AlbumComparison): number {
  const { tracks, isOfficial } = item.release;
  return (
    item.distance +
    (1 - item.titleScore) * 0.3 +
    (item.missing / Math.max(1, tracks.length)) * 0.2 +
    (isOfficial ? 0 : 0.05)
  );
}

/**
 * Wählt die passende Veröffentlichung. Verschiedene Pressungen desselben Albums
 * sind gleichwertig; liegen zwei verschiedene Alben gleichauf, gilt keines.
 */
export function pickRelease(
  album: AlbumToMatch,
  releases: readonly ReleaseDetails[],
): AlbumComparison | null {
  const matches = releases
    .map((release) => compareAlbum(album, release))
    .filter((item) => item.isMatch)
    .sort((a, b) => rank(a) - rank(b));
  const [best] = matches;
  if (!best) return null;
  const rival = matches.find(
    (item) => item.release.releaseGroupId !== best.release.releaseGroupId,
  );
  if (rival && rank(rival) - rank(best) < MIN_LEAD) return null;
  return best;
}

export function toAlbumMatch(
  album: AlbumToMatch,
  { release, pairs }: AlbumComparison,
): AlbumMatch {
  const isLive = release.releaseType === 'live';
  return {
    releaseId: release.id,
    releaseGroupId: release.releaseGroupId,
    title: words(album.title) === words(release.title) ? release.title : null,
    releaseYear: release.releaseYear,
    releaseType: release.releaseType,
    isVariousArtists: release.isVariousArtists,
    tracks: pairs.map(({ local, remote }) => ({
      id: local.id,
      // Gute Titel bleiben, wie sie sind; nur Dateinamen werden ersetzt.
      title: titleScore(local.title, remote.title, isLive).isFileName
        ? remote.title
        : null,
      discNumber: remote.discNumber,
      trackNumber: remote.trackNumber,
      recordingId: remote.recordingId,
    })),
  };
}
