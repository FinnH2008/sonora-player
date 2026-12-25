import type {
  Album,
  Artist,
  FavoriteEntityType,
  Playlist,
  Track,
} from '@sonora/core';
import { useDeferredValue, useMemo, useState } from 'react';
import { sonoraApi } from '../../client.js';
import { HeartIcon } from '../../components/StudioIcons.js';
import { Input } from '../../design-system/components.js';
import { usePlayer } from '../../player/PlayerContext.js';
import { CoverTile, HeroPlayButton, Shelf } from '../../studio/CatalogParts.js';
import { PlayIcon, ShuffleIcon } from '../../studio/icons.js';
import { useCatalogLookup } from '../catalog/useCatalogLookup.js';
import {
  describeTracks,
  type PlaylistUi,
  shuffleTracks,
  trackCoverUrl,
} from '../playlists/playlist-helpers.js';
import { PlaylistTrackList } from '../playlists/PlaylistParts.js';
import { CoverHeart } from './CoverHeart.js';

const SEARCH_THRESHOLD = 7;

export interface FavoritesViewProps {
  libraryId?: string | undefined;
  tracks: Track[];
  albums: Album[];
  artists: Artist[];
  playlists?: Playlist[] | undefined;
  onToggleFavorite: (entityType: FavoriteEntityType, entityId: string) => void;
  onAddTrackToPlaylist: (playlistId: string, trackId: string) => void;
  onSelectAlbum: (albumId: string) => void;
  onSelectArtist: (artistId: string) => void;
}

/** Herz zum Zurücknehmen, liegt auf der Ecke der Kachel. */
function RemoveHeart({ name, onClick }: { name: string; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={`${name} aus den Favoriten nehmen`}
      onClick={onClick}
      className="st-focus absolute right-0 top-0 z-10 flex h-11 w-11 cursor-pointer items-center justify-center"
    >
      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[rgba(0,0,0,0.55)] text-[#ff5a76]">
        <HeartIcon filled className="h-4 w-4" />
      </span>
    </button>
  );
}

/** Favoriten: ein schlagendes Herz aus Covern, darunter Titel, Alben, Künstler. */
export function FavoritesView({
  libraryId,
  tracks,
  albums,
  artists,
  playlists = [],
  onToggleFavorite,
  onAddTrackToPlaylist,
  onSelectAlbum,
  onSelectArtist,
}: FavoritesViewProps) {
  const player = usePlayer();
  const { buildTrackMetaMap } = useCatalogLookup(libraryId, {
    includeTracks: false,
  });
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const meta = useMemo(
    () => buildTrackMetaMap(tracks),
    [buildTrackMetaMap, tracks],
  );
  const visibleTracks = useMemo(() => {
    const needle = deferredQuery.trim().toLowerCase();
    if (!needle) return tracks;
    return tracks.filter((track) =>
      [track.title, meta[track.id]?.artistCredit, meta[track.id]?.albumTitle]
        .join(' ')
        .toLowerCase()
        .includes(needle),
    );
  }, [tracks, deferredQuery, meta]);

  const ui: PlaylistUi = {
    playlists,
    favoriteTrackIds: new Set(tracks.map((track) => track.id)),
    buildMeta: buildTrackMetaMap,
    onToggleFavoriteTrack: (trackId) => {
      onToggleFavorite('track', trackId);
    },
    onAddTrackToPlaylist,
    onSelectAlbum,
    onSelectArtist,
  };
  const heartItems = [
    ...tracks.map((track) => ({
      id: track.id,
      title: track.title,
      src: trackCoverUrl(track, '128'),
    })),
    ...albums.map((album) => ({
      id: album.id,
      title: album.title,
      src: album.coverArtPath ? sonoraApi.getCoverUrl(album.id, '128') : null,
    })),
    ...artists.map((artist) => ({
      id: artist.id,
      title: artist.name,
      src: sonoraApi.getCoverUrl(artist.id, '128'),
    })),
  ];

  if (heartItems.length === 0) {
    return (
      <div className="flex flex-col items-center gap-5 py-16 text-center">
        <span className="sn-heart-pop text-[#ff5a76]">
          <HeartIcon className="h-16 w-16" />
        </span>
        <div>
          <h2 className="st-display text-[24px] font-bold">
            Noch kein Herz vergeben
          </h2>
          <p className="mx-auto mt-2 max-w-[36ch] text-[15px] leading-relaxed text-[var(--st-text-2)]">
            Tippe bei einem Titel, Album oder Künstler auf das Herz. Aus den
            Covern wächst hier dein eigenes.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-10">
      <section
        aria-label="Deine Favoriten"
        className="relative flex flex-col items-center gap-7 pt-3 sm:flex-row sm:justify-center sm:gap-14"
      >
        <CoverHeart
          items={heartItems}
          playingId={player.currentItem?.track.id ?? null}
          isPlaying={player.isPlaying}
        />
        <div className="relative w-full text-center sm:max-w-[340px] sm:text-left">
          <h2 className="st-display text-[32px] font-bold leading-[1.08] sm:text-[44px]">
            Deine Favoriten
          </h2>
          <p className="st-tabular mt-2 text-[15px] text-[var(--st-text-2)]">
            {[
              tracks.length > 0 ? describeTracks(tracks) : null,
              albums.length > 0
                ? `${String(albums.length)} ${albums.length === 1 ? 'Album' : 'Alben'}`
                : null,
              artists.length > 0 ? `${String(artists.length)} Künstler` : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          {tracks.length > 0 ? (
            <div className="mt-5 flex justify-center gap-2 sm:justify-start">
              <HeroPlayButton
                label="Abspielen"
                icon={<PlayIcon size={19} />}
                onClick={() => {
                  player.playTrackList(tracks, 0, meta);
                }}
              />
              <HeroPlayButton
                label="Zufall"
                tone="soft"
                icon={<ShuffleIcon size={19} />}
                onClick={() => {
                  player.playTrackList(shuffleTracks(tracks), 0, meta);
                }}
              />
            </div>
          ) : null}
        </div>
      </section>

      {tracks.length > 0 ? (
        <section className="space-y-4">
          {tracks.length >= SEARCH_THRESHOLD ? (
            <Input
              label="Lieblingstitel suchen"
              hideLabel
              type="search"
              placeholder="Lieblingstitel suchen"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
              }}
            />
          ) : null}
          {visibleTracks.length > 0 ? (
            <PlaylistTrackList
              label="Lieblingstitel"
              tracks={visibleTracks}
              ui={ui}
            />
          ) : (
            <p className="py-6 text-center text-[15px] text-[var(--st-text-2)]">
              Kein Lieblingstitel passt zu „{deferredQuery.trim()}“.
            </p>
          )}
        </section>
      ) : null}

      {albums.length > 0 ? (
        <Shelf title="Alben">
          {albums.map((album, index) => (
            <div key={album.id} className="relative">
              <CoverTile
                title={album.title}
                subtitle={
                  album.releaseYear ? String(album.releaseYear) : undefined
                }
                src={
                  album.coverArtPath
                    ? sonoraApi.getCoverUrl(album.id, '256')
                    : null
                }
                openLabel={`${album.title} öffnen`}
                quality={album.quality}
                flightKey={`album-${album.id}`}
                index={index}
                glow
                onOpen={() => {
                  onSelectAlbum(album.id);
                }}
              />
              <RemoveHeart
                name={album.title}
                onClick={() => {
                  onToggleFavorite('album', album.id);
                }}
              />
            </div>
          ))}
        </Shelf>
      ) : null}

      {artists.length > 0 ? (
        <Shelf title="Künstler">
          {artists.map((artist, index) => (
            <div key={artist.id} className="relative">
              <CoverTile
                title={artist.name}
                src={sonoraApi.getCoverUrl(artist.id, '256')}
                openLabel={`${artist.name} öffnen`}
                round
                index={index}
                onOpen={() => {
                  onSelectArtist(artist.id);
                }}
              />
              <RemoveHeart
                name={artist.name}
                onClick={() => {
                  onToggleFavorite('artist', artist.id);
                }}
              />
            </div>
          ))}
        </Shelf>
      ) : null}
    </div>
  );
}
