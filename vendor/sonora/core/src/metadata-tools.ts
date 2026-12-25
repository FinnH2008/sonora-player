import { z } from 'zod';
import { AlbumReleaseTypeSchema } from './domain.js';

export const UploadArtworkRequestSchema = z
  .object({
    imageDataUrl: z
      .string()
      .max(12_000_000, 'Bilddatei ist zu groß (maximal 8 MB)')
      .regex(
        /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=\s]+$/i,
        'Nur JPEG, PNG oder WebP Data-URLs sind erlaubt',
      )
      .optional(),
    imageUrl: z.string().url().max(1024).optional(),
    attribution: z.string().max(400).nullable().optional(),
  })
  .refine(
    (data) => Boolean(data.imageDataUrl) !== Boolean(data.imageUrl),
    'Entweder imageDataUrl oder imageUrl muss angegeben werden',
  );
export type UploadArtworkRequest = z.infer<typeof UploadArtworkRequestSchema>;

export const OnlineMetadataSearchRequestSchema = z.object({
  kind: z.enum(['album', 'artist', 'track']),
  query: z.string().trim().min(1).max(200),
  artist: z.string().trim().max(200).optional(),
  /** Bei `kind: 'track'`: liefert Künstler und Länge für die Suche. */
  trackId: z.string().trim().min(1).max(100).optional(),
  limit: z.number().int().min(1).max(10).optional().default(6),
});
export type OnlineMetadataSearchRequest = z.infer<
  typeof OnlineMetadataSearchRequestSchema
>;

export const OnlineAlbumCandidateSchema = z.object({
  kind: z.literal('album'),
  mbid: z.string().min(1),
  releaseGroupId: z.string().nullable(),
  title: z.string().min(1),
  artistName: z.string().nullable(),
  releaseYear: z.number().int().nullable(),
  releaseType: AlbumReleaseTypeSchema.nullable(),
  country: z.string().nullable(),
  coverPreviewUrl: z.string().nullable(),
  genres: z.array(z.string()),
});
export type OnlineAlbumCandidate = z.infer<typeof OnlineAlbumCandidateSchema>;

/** Ein Titel samt einem Album, auf dem er erschienen ist. */
export const OnlineTrackCandidateSchema = z.object({
  kind: z.literal('track'),
  mbid: z.string().min(1),
  title: z.string().min(1),
  artistName: z.string().nullable(),
  albumMbid: z.string().min(1),
  releaseGroupId: z.string().nullable(),
  albumTitle: z.string().min(1),
  releaseYear: z.number().int().nullable(),
  releaseType: AlbumReleaseTypeSchema.nullable(),
  trackNumber: z.number().int().positive().nullable(),
  discNumber: z.number().int().positive().nullable(),
  coverPreviewUrl: z.string().nullable(),
  /** Name und Länge passen so gut, dass niemand nachsehen muss. */
  isConfident: z.boolean(),
});
export type OnlineTrackCandidate = z.infer<typeof OnlineTrackCandidateSchema>;

export const OnlineArtistCandidateSchema = z.object({
  kind: z.literal('artist'),
  mbid: z.string().min(1),
  name: z.string().min(1),
  sortName: z.string().nullable(),
  disambiguation: z.string().nullable(),
  country: z.string().nullable(),
  bio: z.string().nullable(),
  imageUrl: z.string().nullable(),
  imageAttribution: z.string().nullable(),
});
export type OnlineArtistCandidate = z.infer<typeof OnlineArtistCandidateSchema>;

export const OnlineMetadataCandidateSchema = z.discriminatedUnion('kind', [
  OnlineAlbumCandidateSchema,
  OnlineArtistCandidateSchema,
  OnlineTrackCandidateSchema,
]);
export type OnlineMetadataCandidate = z.infer<
  typeof OnlineMetadataCandidateSchema
>;

export const OnlineMetadataSearchResponseSchema = z.object({
  candidates: z.array(OnlineMetadataCandidateSchema),
});
export type OnlineMetadataSearchResponse = z.infer<
  typeof OnlineMetadataSearchResponseSchema
>;

export const LibraryInspectorResponseSchema = z.object({
  summary: z.object({
    missingCoverAlbums: z.number().int().nonnegative(),
    fakeLosslessTracks: z.number().int().nonnegative(),
    unmatchedTracks: z.number().int().nonnegative(),
    duplicateGroups: z.number().int().nonnegative(),
  }),
  missingCoverAlbums: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      releaseYear: z.number().int().nullable(),
      trackCount: z.number().int().nonnegative(),
    }),
  ),
  fakeLosslessTracks: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      albumId: z.string().nullable(),
      codec: z.string(),
      sampleRateHz: z.number().int().nullable(),
      cutoffHz: z.number().nullable(),
    }),
  ),
  unmatchedTracks: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      albumId: z.string().nullable(),
      filePath: z.string(),
    }),
  ),
  duplicateGroups: z.array(
    z.object({
      key: z.string(),
      title: z.string(),
      count: z.number().int().min(2),
      tracks: z.array(
        z.object({
          id: z.string(),
          title: z.string(),
          codec: z.string(),
          bitrateKbps: z.number().int().nullable(),
          fileSizeBytes: z.number().int().nonnegative(),
          filePath: z.string(),
        }),
      ),
    }),
  ),
});
export type LibraryInspectorResponse = z.infer<
  typeof LibraryInspectorResponseSchema
>;
