import path from 'node:path';
import type { Album, Artist, Playlist, Track, User } from '@sonora/core';

export interface SubsonicArtistID3 {
  id: string;
  name: string;
  albumCount: number;
  coverArt?: string;
  starred?: string;
  musicBrainzId?: string;
}

export interface SubsonicAlbumID3 {
  id: string;
  name: string;
  artist?: string;
  artistId?: string;
  coverArt?: string;
  songCount: number;
  duration: number;
  created: string;
  year?: number;
  genre?: string;
  starred?: string;
  isCompilation?: boolean;
  musicBrainzId?: string;
  song?: SubsonicChild[];
}

export interface SubsonicReplayGain {
  trackGain?: number;
  albumGain?: number;
  trackPeak?: number;
  albumPeak?: number;
}

export interface SubsonicChild {
  id: string;
  parent?: string;
  isDir: boolean;
  title: string;
  album?: string;
  artist?: string;
  track?: number;
  year?: number;
  genre?: string;
  coverArt?: string;
  size: number;
  contentType: string;
  suffix: string;
  duration: number;
  bitRate?: number;
  bitDepth?: number;
  samplingRate?: number;
  channelCount?: number;
  path: string;
  isVideo: boolean;
  created: string;
  albumId?: string;
  artistId?: string;
  type: 'music';
  discNumber?: number;
  starred?: string;
  musicBrainzId?: string;
  replayGain?: SubsonicReplayGain;
}

export interface SubsonicPlaylist {
  id: string;
  name: string;
  comment?: string;
  owner: string;
  public: boolean;
  songCount: number;
  duration: number;
  created: string;
  changed: string;
  entry?: SubsonicChild[];
}

export interface SubsonicUser {
  username: string;
  scrobblingEnabled: boolean;
  adminRole: boolean;
  settingsRole: boolean;
  downloadRole: boolean;
  uploadRole: boolean;
  playlistRole: boolean;
  coverArtRole: boolean;
  commentRole: boolean;
  podcastRole: boolean;
  streamRole: boolean;
  jukeboxRole: boolean;
  shareRole: boolean;
  videoConversionRole: boolean;
  folder?: number[];
}

export function resolveSubsonicMimeAndSuffix(
  codec: Track['codec'],
  filePath: string,
): { contentType: string; suffix: string } {
  const rawExt = path.extname(filePath).replace(/^\./, '').toLowerCase();
  switch (codec) {
    case 'flac':
      return { contentType: 'audio/flac', suffix: rawExt || 'flac' };
    case 'mp3':
      return { contentType: 'audio/mpeg', suffix: rawExt || 'mp3' };
    case 'aac':
      return { contentType: 'audio/mp4', suffix: rawExt || 'm4a' };
    case 'vorbis':
      return { contentType: 'audio/ogg', suffix: rawExt || 'ogg' };
    case 'opus':
      return { contentType: 'audio/opus', suffix: rawExt || 'opus' };
    case 'wav':
      return { contentType: 'audio/wav', suffix: rawExt || 'wav' };
    default:
      return { contentType: 'audio/wav', suffix: rawExt || 'wav' };
  }
}

export function mapArtistToSubsonic(
  artist: Artist,
  options: {
    albumCount: number;
    starredAt?: string | undefined;
    coverArtId?: string | undefined;
  },
): SubsonicArtistID3 {
  const mapped: SubsonicArtistID3 = {
    id: artist.id,
    name: artist.name,
    albumCount: options.albumCount,
  };
  if (options.coverArtId) {
    mapped.coverArt = options.coverArtId;
  }
  if (options.starredAt) {
    mapped.starred = options.starredAt;
  }
  if (artist.mbid) {
    mapped.musicBrainzId = artist.mbid;
  }
  return mapped;
}

export function mapAlbumToSubsonic(
  album: Album,
  options: {
    artistName?: string | undefined;
    songCount: number;
    durationSeconds: number;
    genreName?: string | undefined;
    starredAt?: string | undefined;
    songs?: SubsonicChild[] | undefined;
    hasFallbackCoverArt?: boolean | undefined;
  },
): SubsonicAlbumID3 {
  const mapped: SubsonicAlbumID3 = {
    id: album.id,
    name: album.title,
    songCount: options.songCount,
    duration: options.durationSeconds,
    created: album.createdAt,
  };
  if (options.artistName) {
    mapped.artist = options.artistName;
  }
  if (album.albumArtistId) {
    mapped.artistId = album.albumArtistId;
  }
  if (album.coverArtPath || options.hasFallbackCoverArt) {
    mapped.coverArt = album.id;
  }
  if (album.releaseYear !== null) {
    mapped.year = album.releaseYear;
  }
  if (options.genreName) {
    mapped.genre = options.genreName;
  }
  if (options.starredAt) {
    mapped.starred = options.starredAt;
  }
  if (album.isCompilation) {
    mapped.isCompilation = true;
  }
  if (album.mbid) {
    mapped.musicBrainzId = album.mbid;
  }
  if (options.songs) {
    mapped.song = options.songs;
  }
  return mapped;
}

export function mapTrackToSubsonicChild(
  track: Track,
  options: {
    album?: Album | null | undefined;
    artistName?: string | undefined;
    genreName?: string | undefined;
    starredAt?: string | undefined;
  },
): SubsonicChild {
  const { contentType, suffix } = resolveSubsonicMimeAndSuffix(
    track.codec,
    track.filePath,
  );
  const durationSeconds = Math.max(0, Math.round(track.durationMs / 1000));

  const child: SubsonicChild = {
    id: track.id,
    isDir: false,
    title: track.title,
    size: track.fileSizeBytes,
    contentType,
    suffix,
    duration: durationSeconds,
    path: track.filePath,
    isVideo: false,
    created: track.createdAt,
    type: 'music',
    discNumber: track.discNumber,
  };

  if (track.albumId) {
    child.parent = track.albumId;
    child.albumId = track.albumId;
  }
  if (options.album) {
    child.album = options.album.title;
    if (options.album.releaseYear !== null) {
      child.year = options.album.releaseYear;
    }
  }
  if (options.artistName) {
    child.artist = options.artistName;
  }
  if (track.primaryArtistId) {
    child.artistId = track.primaryArtistId;
  }
  if (track.trackNumber !== null) {
    child.track = track.trackNumber;
  }
  if (options.genreName) {
    child.genre = options.genreName;
  }
  if (track.coverArtPath || options.album?.coverArtPath) {
    child.coverArt = track.id;
  }
  if (track.bitrateKbps !== null) {
    child.bitRate = Math.round(track.bitrateKbps);
  }
  if (track.bitsPerSample !== null) {
    child.bitDepth = Math.round(track.bitsPerSample);
  }
  if (track.sampleRateHz !== null) {
    child.samplingRate = Math.round(track.sampleRateHz);
  }
  if (track.channels !== null) {
    child.channelCount = Math.round(track.channels);
  }
  if (options.starredAt) {
    child.starred = options.starredAt;
  }
  if (track.mbid) {
    child.musicBrainzId = track.mbid;
  }

  const rg: SubsonicReplayGain = {};
  let hasRg = false;
  if (track.replaygainTrackGain !== null) {
    rg.trackGain = track.replaygainTrackGain;
    hasRg = true;
  }
  if (track.replaygainAlbumGain !== null) {
    rg.albumGain = track.replaygainAlbumGain;
    hasRg = true;
  }
  if (track.replaygainTrackPeak !== null) {
    rg.trackPeak = track.replaygainTrackPeak;
    hasRg = true;
  }
  if (track.replaygainAlbumPeak !== null) {
    rg.albumPeak = track.replaygainAlbumPeak;
    hasRg = true;
  }
  if (hasRg) {
    child.replayGain = rg;
  }

  return child;
}

export function mapPlaylistToSubsonic(
  playlist: Playlist,
  options: {
    ownerUsername: string;
    songCount: number;
    durationSeconds: number;
    entries?: SubsonicChild[] | undefined;
  },
): SubsonicPlaylist {
  const mapped: SubsonicPlaylist = {
    id: playlist.id,
    name: playlist.name,
    owner: options.ownerUsername,
    public: playlist.isPublic,
    songCount: options.songCount,
    duration: options.durationSeconds,
    created: playlist.createdAt,
    changed: playlist.updatedAt,
  };
  if (playlist.description) {
    mapped.comment = playlist.description;
  }
  if (options.entries) {
    mapped.entry = options.entries;
  }
  return mapped;
}

export function mapUserToSubsonic(
  user: User,
  folderIds?: number[],
): SubsonicUser {
  const isAdmin = user.roleName === 'admin';
  return {
    username: user.username,
    scrobblingEnabled: true,
    adminRole: isAdmin,
    settingsRole: isAdmin,
    downloadRole: true,
    uploadRole: false,
    playlistRole: true,
    coverArtRole: isAdmin,
    commentRole: false,
    podcastRole: false,
    streamRole: true,
    jukeboxRole: false,
    shareRole: false,
    videoConversionRole: false,
    ...(folderIds ? { folder: folderIds } : {}),
  };
}

export interface SubsonicDirectoryFolder {
  id: string;
  parent?: string;
  title: string;
  isDir: true;
  artist?: string;
  albumCount?: number;
  coverArt?: string;
  created?: string;
}

export type SubsonicDirectoryEntry = SubsonicChild | SubsonicDirectoryFolder;

export interface SubsonicGenre {
  value: string;
  songCount: number;
  albumCount: number;
}

export interface SubsonicArtistInfo2 {
  biography?: string;
  musicBrainzId?: string;
  smallImageUrl?: string;
  mediumImageUrl?: string;
  largeImageUrl?: string;
  similarArtist: SubsonicArtistID3[];
}

export interface SubsonicAlbumInfo {
  notes?: string;
  musicBrainzId?: string;
  smallImageUrl?: string;
  mediumImageUrl?: string;
  largeImageUrl?: string;
}

export interface SubsonicPlayQueue {
  current?: string;
  position?: number;
  username: string;
  changed: string;
  changedBy: string;
  entry: SubsonicChild[];
}

export interface SubsonicScanStatus {
  scanning: boolean;
  count: number;
}

export const IGNORED_ARTICLES = 'The El La Los Las Le Les' as const;

export function stripIgnoredLeadingArticle(name: string): string {
  const trimmed = name.trim();
  const articles = IGNORED_ARTICLES.split(' ');
  for (const article of articles) {
    const prefix = `${article.toLowerCase()} `;
    if (trimmed.toLowerCase().startsWith(prefix)) {
      return trimmed.slice(prefix.length).trim();
    }
  }
  return trimmed;
}

export function groupArtistsByIndex<T extends { name: string }>(
  artists: T[],
): Array<{ name: string; artist: T[] }> {
  const groups = new Map<string, T[]>();
  for (const artist of artists) {
    const clean = stripIgnoredLeadingArticle(artist.name);
    const firstChar = clean.charAt(0).toUpperCase();
    const bucket = /^[A-Z]$/.test(firstChar) ? firstChar : '#';
    const existing = groups.get(bucket);
    if (existing) {
      existing.push(artist);
    } else {
      groups.set(bucket, [artist]);
    }
  }

  return Array.from(groups.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, list]) => ({
      name,
      artist: list.sort((x, y) => x.name.localeCompare(y.name)),
    }));
}
