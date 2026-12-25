import type { Album, Artist, PaginatedResponse, Track } from '@sonora/core';
import { type QueryKey, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';
import { sonoraApi } from '../../client.js';
import { localizeCatalogLabel } from '../../utils/i18n.js';
import { fetchAllPaginated } from '../../utils/pagination.js';

export interface UseCatalogLookupOptions {
  /** Set false on Home/Shell/Albums/Artists views to skip downloading every track in the library. */
  includeTracks?: boolean | undefined;
}

/**
 * Lädt eine ganze Liste seitenweise. Beim allerersten Laden ist die erste
 * Seite sofort sichtbar, der Rest kommt nach. Ist schon etwas da, bleibt es
 * stehen, bis alles neu geladen ist, damit die Liste nicht kurz schrumpft.
 */
function useFullList<T>(
  queryKey: QueryKey,
  fetchPage: (cursor?: string) => Promise<PaginatedResponse<T>>,
  enabled = true,
) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey,
    enabled,
    staleTime: 60_000,
    queryFn: () =>
      fetchAllPaginated(fetchPage, {
        onFirstPage: (page) => {
          if (queryClient.getQueryData(queryKey) === undefined) {
            queryClient.setQueryData(queryKey, page);
          }
        },
      }),
  });
}

export function useCatalogLookup(
  libraryId?: string,
  options?: UseCatalogLookupOptions,
) {
  const includeTracks = options?.includeTracks ?? true;
  const scopeKey = libraryId ?? 'all';
  const artistsQuery = useFullList(['catalog', 'artists', scopeKey], (cursor) =>
    sonoraApi.listArtists({ limit: 500, cursor, libraryId }),
  );
  const albumsQuery = useFullList(['catalog', 'albums', scopeKey], (cursor) =>
    sonoraApi.listAlbums({ limit: 500, cursor, libraryId }),
  );
  const tracksQuery = useFullList(
    ['catalog', 'tracks', scopeKey],
    (cursor) => sonoraApi.listTracks({ limit: 500, cursor, libraryId }),
    includeTracks,
  );
  const genresQuery = useQuery({
    queryKey: ['catalog', 'genres', scopeKey],
    staleTime: 60_000,
    queryFn: () => sonoraApi.listGenres(libraryId),
  });

  const artists = useMemo(
    () =>
      (artistsQuery.data?.items ?? []).map((ar) => ({
        ...ar,
        name: localizeCatalogLabel(ar.name),
      })),
    [artistsQuery.data],
  );

  const albums = useMemo(
    () =>
      (albumsQuery.data?.items ?? []).map((al) => ({
        ...al,
        title: localizeCatalogLabel(al.title),
      })),
    [albumsQuery.data],
  );

  const albumById = useMemo(() => {
    const map = new Map<string, Album>();
    for (const al of albums) {
      map.set(al.id, al);
    }
    return map;
  }, [albums]);

  const artistById = useMemo(() => {
    const map = new Map<string, Artist>();
    for (const ar of artists) {
      map.set(ar.id, ar);
    }
    return map;
  }, [artists]);

  const metaByTrackId = useMemo(() => {
    const out: Record<string, { artistCredit?: string; albumTitle?: string }> =
      {};
    for (const t of tracksQuery.data?.items ?? []) {
      const album = t.albumId ? albumById.get(t.albumId) : undefined;
      const artistId = t.primaryArtistId ?? album?.albumArtistId ?? null;
      const artist = artistId ? artistById.get(artistId) : undefined;
      const sqlArtist =
        typeof t.artistName === 'string' && t.artistName.trim().length > 0
          ? localizeCatalogLabel(t.artistName)
          : undefined;
      const sqlAlbum =
        typeof t.albumTitle === 'string' && t.albumTitle.trim().length > 0
          ? localizeCatalogLabel(t.albumTitle)
          : undefined;
      out[t.id] = {
        artistCredit: sqlArtist ?? artist?.name ?? 'Unbekannter Künstler',
        albumTitle: sqlAlbum ?? album?.title ?? 'Unbekanntes Album',
      };
    }
    return out;
  }, [albumById, artistById, tracksQuery.data]);

  const buildTrackMetaMap = useCallback(
    (
      list: readonly Pick<
        Track,
        'id' | 'albumId' | 'primaryArtistId' | 'artistName' | 'albumTitle'
      >[],
    ): Record<string, { artistCredit?: string; albumTitle?: string }> => {
      const out: Record<
        string,
        { artistCredit?: string; albumTitle?: string }
      > = {};
      for (const t of list) {
        const existing = metaByTrackId[t.id];
        if (existing) {
          out[t.id] = existing;
          continue;
        }
        const album = t.albumId ? albumById.get(t.albumId) : undefined;
        const artistId = t.primaryArtistId ?? album?.albumArtistId ?? null;
        const artist = artistId ? artistById.get(artistId) : undefined;
        const sqlArtist =
          typeof t.artistName === 'string' && t.artistName.trim().length > 0
            ? localizeCatalogLabel(t.artistName)
            : undefined;
        const sqlAlbum =
          typeof t.albumTitle === 'string' && t.albumTitle.trim().length > 0
            ? localizeCatalogLabel(t.albumTitle)
            : undefined;
        out[t.id] = {
          artistCredit: sqlArtist ?? artist?.name ?? 'Unbekannter Künstler',
          albumTitle: sqlAlbum ?? album?.title ?? 'Unbekanntes Album',
        };
      }
      return out;
    },
    [metaByTrackId, albumById, artistById],
  );

  const ratingsQuery = useQuery({
    queryKey: ['ratings'],
    staleTime: 60_000,
    queryFn: () => sonoraApi.listUserRatings(),
  });

  const ratingByTrackId = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of ratingsQuery.data?.ratings ?? []) {
      map.set(r.trackId, r.rating);
    }
    return map;
  }, [ratingsQuery.data]);

  const refetch = useCallback(() => {
    void artistsQuery.refetch();
    void albumsQuery.refetch();
    if (includeTracks) {
      void tracksQuery.refetch();
    }
    void genresQuery.refetch();
  }, [artistsQuery, albumsQuery, tracksQuery, genresQuery, includeTracks]);

  return {
    artists,
    albums,
    tracks: tracksQuery.data?.items ?? [],
    genres: genresQuery.data?.genres ?? [],
    isLoading:
      artistsQuery.isLoading ||
      albumsQuery.isLoading ||
      (includeTracks && tracksQuery.isLoading),
    isError:
      artistsQuery.isError ||
      albumsQuery.isError ||
      (includeTracks && tracksQuery.isError),
    error:
      artistsQuery.error ??
      albumsQuery.error ??
      (includeTracks ? tracksQuery.error : null) ??
      null,
    refetch,
    albumById,
    artistById,
    metaByTrackId,
    buildTrackMetaMap,
    ratingByTrackId,
  };
}
