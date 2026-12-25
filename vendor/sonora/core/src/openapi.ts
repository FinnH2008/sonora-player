import { DEFAULT_APP_NAME, MAX_JAM_QUEUE_ITEMS } from './constants.js';

export interface OpenApiSpec {
  openapi: '3.1.0';
  info: {
    title: string;
    version: string;
    description: string;
    license: {
      name: string;
      identifier: string;
    };
  };
  servers: Array<{ url: string; description: string }>;
  components: {
    securitySchemes: Record<string, unknown>;
    schemas: Record<string, unknown>;
  };
  paths: Record<string, unknown>;
}

const SORT_BY_SCHEMA = {
  type: 'string',
  enum: ['default', 'alphabetical', 'recent', 'year', 'most_played', 'quality'],
} as const;

const CODEC_FILTER_SCHEMA = {
  type: 'string',
  enum: ['flac', 'mp3', 'aac', 'vorbis', 'opus', 'wav'],
} as const;

const QUALITY_FILTER_SCHEMA = {
  type: 'string',
  enum: ['hires', 'lossless', 'lossy'],
} as const;

export function buildOpenApiV1Spec(
  appName: string = DEFAULT_APP_NAME,
): OpenApiSpec {
  return {
    openapi: '3.1.0',
    info: {
      title: `${appName} REST API`,
      version: '1.0.0',
      description: `Native REST API v1 for ${appName} multi-user audio streaming server.`,
      license: {
        name: 'GNU Affero General Public License v3.0 only',
        identifier: 'AGPL-3.0-only',
      },
    },
    servers: [
      {
        url: '/',
        description: 'Current instance',
      },
    ],
    components: {
      securitySchemes: {
        sessionCookie: {
          type: 'apiKey',
          in: 'cookie',
          name: 'sonora_session',
        },
        bearerApiKey: {
          type: 'http',
          scheme: 'bearer',
        },
        headerApiKey: {
          type: 'apiKey',
          in: 'header',
          name: 'X-API-Key',
        },
      },
      schemas: {
        ErrorResponse: {
          type: 'object',
          required: ['error'],
          properties: {
            error: {
              type: 'object',
              required: ['code', 'message'],
              properties: {
                code: { type: 'string' },
                message: { type: 'string' },
              },
            },
          },
        },
        LibraryPublicSummary: {
          type: 'object',
          required: [
            'id',
            'name',
            'isEnabled',
            'trackCount',
            'albumCount',
            'createdAt',
            'updatedAt',
          ],
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            isEnabled: { type: 'boolean' },
            lastScannedAt: { type: ['string', 'null'], format: 'date-time' },
            trackCount: { type: 'integer' },
            albumCount: { type: 'integer' },
            createdAt: { type: 'string', format: 'date-time' },
            updatedAt: { type: 'string', format: 'date-time' },
          },
        },
        FsMountRoot: {
          type: 'object',
          required: [
            'id',
            'label',
            'path',
            'source',
            'exists',
            'readable',
            'directAudioFileCount',
            'audioFileCount',
          ],
          properties: {
            id: { type: 'string' },
            label: { type: 'string' },
            path: { type: 'string' },
            source: {
              type: 'string',
              enum: ['media_root', 'extra_media_root', 'system_mount'],
            },
            exists: { type: 'boolean' },
            readable: { type: 'boolean' },
            errorCode: { type: ['string', 'null'] },
            directAudioFileCount: { type: 'integer' },
            audioFileCount: { type: 'integer' },
            alreadyRegisteredLibraryId: { type: ['string', 'null'] },
          },
        },
        Artist: {
          type: 'object',
          required: ['id', 'name', 'normalizedName', 'createdAt', 'updatedAt'],
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            normalizedName: { type: 'string' },
            sortName: { type: ['string', 'null'] },
            mbid: { type: ['string', 'null'] },
            bio: { type: ['string', 'null'] },
            imagePath: { type: ['string', 'null'] },
            imageAttribution: {
              type: ['string', 'null'],
              description:
                'Credit (author, license, Wikimedia Commons file page) for online-fetched portraits',
            },
            metadataLockedFields: {
              type: 'array',
              items: { type: 'string' },
            },
            createdAt: { type: 'string', format: 'date-time' },
            updatedAt: { type: 'string', format: 'date-time' },
          },
        },
        Album: {
          type: 'object',
          required: [
            'id',
            'title',
            'normalizedTitle',
            'isCompilation',
            'createdAt',
            'updatedAt',
          ],
          properties: {
            id: { type: 'string' },
            title: { type: 'string' },
            normalizedTitle: { type: 'string' },
            sortTitle: { type: ['string', 'null'] },
            albumArtistId: { type: ['string', 'null'] },
            releaseYear: { type: ['integer', 'null'] },
            isCompilation: { type: 'boolean' },
            releaseType: {
              type: 'string',
              enum: [
                'album',
                'ep',
                'single',
                'live',
                'compilation',
                'soundtrack',
              ],
            },
            mbid: { type: ['string', 'null'] },
            mbReleaseGroupId: { type: ['string', 'null'] },
            coverArtPath: { type: ['string', 'null'] },
            replaygainAlbumGain: { type: ['number', 'null'] },
            replaygainAlbumPeak: { type: ['number', 'null'] },
            quality: {
              type: ['string', 'null'],
              enum: ['hires', 'lossless', 'lossy', null],
              description: 'Quality of the weakest track on the album',
            },
            metadataLockedFields: {
              type: 'array',
              items: { type: 'string' },
            },
            createdAt: { type: 'string', format: 'date-time' },
            updatedAt: { type: 'string', format: 'date-time' },
          },
        },
        Track: {
          type: 'object',
          required: [
            'id',
            'libraryId',
            'title',
            'discNumber',
            'durationMs',
            'filePath',
            'fileSizeBytes',
            'fileMtimeMs',
            'fileHashSha256',
            'codec',
            'container',
            'createdAt',
            'updatedAt',
          ],
          properties: {
            id: { type: 'string' },
            libraryId: { type: 'string' },
            albumId: { type: ['string', 'null'] },
            primaryArtistId: { type: ['string', 'null'] },
            artistName: { type: ['string', 'null'] },
            albumTitle: { type: ['string', 'null'] },
            title: { type: 'string' },
            trackNumber: { type: ['integer', 'null'] },
            discNumber: { type: 'integer' },
            durationMs: { type: 'integer' },
            filePath: { type: 'string' },
            fileSizeBytes: { type: 'integer' },
            fileMtimeMs: { type: 'integer' },
            fileHashSha256: { type: 'string' },
            codec: {
              type: 'string',
              enum: ['flac', 'mp3', 'aac', 'vorbis', 'opus', 'wav'],
            },
            container: { type: 'string' },
            bitrateKbps: { type: ['integer', 'null'] },
            sampleRateHz: { type: ['integer', 'null'] },
            channels: { type: ['integer', 'null'] },
            bitsPerSample: { type: ['integer', 'null'] },
            mbid: { type: ['string', 'null'] },
            mbReleaseTrackId: { type: ['string', 'null'] },
            replaygainTrackGain: { type: ['number', 'null'] },
            replaygainTrackPeak: { type: ['number', 'null'] },
            replaygainAlbumGain: { type: ['number', 'null'] },
            replaygainAlbumPeak: { type: ['number', 'null'] },
            coverArtPath: { type: ['string', 'null'] },
            metadataStatus: {
              type: 'string',
              enum: ['discovered', 'enriched', 'failed'],
            },
            metadataError: { type: ['string', 'null'] },
            metadataLockedFields: {
              type: 'array',
              items: { type: 'string' },
            },
            waveformPeaks: {
              type: 'array',
              items: { type: 'number' },
            },
            deletedAt: { type: ['string', 'null'] },
            createdAt: { type: 'string', format: 'date-time' },
            updatedAt: { type: 'string', format: 'date-time' },
          },
        },
        Playlist: {
          type: 'object',
          required: [
            'id',
            'ownerUserId',
            'name',
            'isPublic',
            'createdAt',
            'updatedAt',
          ],
          properties: {
            id: { type: 'string' },
            ownerUserId: { type: 'string' },
            name: { type: 'string' },
            description: { type: ['string', 'null'] },
            isPublic: { type: 'boolean' },
            createdAt: { type: 'string', format: 'date-time' },
            updatedAt: { type: 'string', format: 'date-time' },
          },
        },
        GenreSummary: {
          type: 'object',
          required: ['id', 'name', 'trackCount', 'albumCount'],
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            trackCount: { type: 'integer' },
            albumCount: { type: 'integer' },
          },
        },
        Collection: {
          type: 'object',
          required: [
            'id',
            'ownerUserId',
            'name',
            'isPublic',
            'createdAt',
            'updatedAt',
          ],
          properties: {
            id: { type: 'string' },
            ownerUserId: { type: 'string' },
            name: { type: 'string' },
            description: { type: ['string', 'null'] },
            coverArtPath: { type: ['string', 'null'] },
            isPublic: { type: 'boolean' },
            itemCount: { type: 'integer' },
            createdAt: { type: 'string', format: 'date-time' },
            updatedAt: { type: 'string', format: 'date-time' },
          },
        },
        WebhookPublic: {
          type: 'object',
          required: [
            'id',
            'name',
            'url',
            'hasSecret',
            'events',
            'isEnabled',
            'createdAt',
            'updatedAt',
          ],
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            url: { type: 'string' },
            hasSecret: { type: 'boolean' },
            events: {
              type: 'array',
              items: {
                type: 'string',
                enum: ['track.play', 'track.scrobble', 'scan.completed'],
              },
            },
            isEnabled: { type: 'boolean' },
            lastStatusCode: { type: ['integer', 'null'] },
            lastError: { type: ['string', 'null'] },
            lastDeliveredAt: { type: ['string', 'null'], format: 'date-time' },
            createdByUserId: { type: ['string', 'null'] },
            createdAt: { type: 'string', format: 'date-time' },
            updatedAt: { type: 'string', format: 'date-time' },
          },
        },
        JobProgress: {
          type: 'object',
          description: 'Progress of one background run (`done` of `total`)',
          required: ['kind', 'done', 'total', 'elapsedMs'],
          properties: {
            kind: {
              type: 'string',
              enum: ['new', 'covers', 'tags', 'portraits', 'analysis'],
            },
            done: { type: 'integer' },
            total: { type: 'integer' },
            elapsedMs: { type: 'integer' },
          },
        },
        EnrichmentStatus: {
          type: 'object',
          required: [
            'running',
            'discoveredCount',
            'enrichedCount',
            'failedCount',
            'totalActiveTracks',
          ],
          properties: {
            running: { type: 'boolean' },
            discoveredCount: { type: 'integer' },
            enrichedCount: { type: 'integer' },
            failedCount: { type: 'integer' },
            totalActiveTracks: { type: 'integer' },
            currentTrackId: { type: ['string', 'null'] },
            currentTrackTitle: { type: ['string', 'null'] },
            progress: {
              oneOf: [
                { $ref: '#/components/schemas/JobProgress' },
                { type: 'null' },
              ],
            },
          },
        },
        RadioStreamCodec: {
          type: 'string',
          enum: ['mp3', 'aac', 'flac', 'ogg', 'opus', 'unknown'],
        },
        InternetRadioStation: {
          type: 'object',
          required: [
            'id',
            'name',
            'streamUrl',
            'codec',
            'isFavorite',
            'createdAt',
            'updatedAt',
          ],
          properties: {
            id: { type: 'string' },
            name: { type: 'string' },
            streamUrl: { type: 'string', format: 'uri' },
            homepageUrl: { type: ['string', 'null'], format: 'uri' },
            faviconUrl: { type: ['string', 'null'], format: 'uri' },
            country: { type: ['string', 'null'] },
            language: { type: ['string', 'null'] },
            genre: { type: ['string', 'null'] },
            codec: { $ref: '#/components/schemas/RadioStreamCodec' },
            bitrateKbps: { type: ['integer', 'null'] },
            isFavorite: { type: 'boolean' },
            createdByUserId: { type: ['string', 'null'] },
            createdAt: { type: 'string', format: 'date-time' },
            updatedAt: { type: 'string', format: 'date-time' },
          },
        },
        RadioGenreSummary: {
          type: 'object',
          required: ['name', 'stationCount'],
          properties: {
            name: { type: 'string' },
            stationCount: { type: 'integer' },
          },
        },
        InternetRadioStationsListResponse: {
          type: 'object',
          required: ['items', 'total', 'genres'],
          properties: {
            items: {
              type: 'array',
              items: { $ref: '#/components/schemas/InternetRadioStation' },
            },
            total: { type: 'integer' },
            genres: {
              type: 'array',
              items: { $ref: '#/components/schemas/RadioGenreSummary' },
            },
          },
        },
        CreateInternetRadioStationRequest: {
          type: 'object',
          required: ['name', 'streamUrl'],
          properties: {
            name: { type: 'string' },
            streamUrl: { type: 'string', format: 'uri' },
            homepageUrl: { type: ['string', 'null'], format: 'uri' },
            faviconUrl: { type: ['string', 'null'], format: 'uri' },
            country: { type: ['string', 'null'] },
            language: { type: ['string', 'null'] },
            genre: { type: ['string', 'null'] },
            codec: { $ref: '#/components/schemas/RadioStreamCodec' },
            bitrateKbps: { type: ['integer', 'null'] },
            isFavorite: { type: 'boolean' },
          },
        },
        UpdateInternetRadioStationRequest: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            streamUrl: { type: 'string', format: 'uri' },
            homepageUrl: { type: ['string', 'null'], format: 'uri' },
            faviconUrl: { type: ['string', 'null'], format: 'uri' },
            country: { type: ['string', 'null'] },
            language: { type: ['string', 'null'] },
            genre: { type: ['string', 'null'] },
            codec: { $ref: '#/components/schemas/RadioStreamCodec' },
            bitrateKbps: { type: ['integer', 'null'] },
            isFavorite: { type: 'boolean' },
          },
        },
        RadioDirectoryStation: {
          type: 'object',
          required: [
            'stationUuid',
            'name',
            'streamUrl',
            'tags',
            'codec',
            'votes',
            'clickCount',
          ],
          properties: {
            stationUuid: { type: 'string' },
            name: { type: 'string' },
            streamUrl: { type: 'string', format: 'uri' },
            homepageUrl: { type: ['string', 'null'], format: 'uri' },
            faviconUrl: { type: ['string', 'null'], format: 'uri' },
            country: { type: ['string', 'null'] },
            countryCode: { type: ['string', 'null'] },
            language: { type: ['string', 'null'] },
            genre: { type: ['string', 'null'] },
            tags: { type: 'array', items: { type: 'string' } },
            codec: { $ref: '#/components/schemas/RadioStreamCodec' },
            bitrateKbps: { type: ['integer', 'null'] },
            votes: { type: 'integer' },
            clickCount: { type: 'integer' },
          },
        },
        RadioDirectorySearchResponse: {
          type: 'object',
          required: ['items', 'source'],
          properties: {
            items: {
              type: 'array',
              items: { $ref: '#/components/schemas/RadioDirectoryStation' },
            },
            source: { type: 'string', enum: ['radio-browser'] },
          },
        },
      },
    },
    paths: {
      '/api/v1/openapi.json': {
        get: {
          operationId: 'getOpenApiSpec',
          summary: 'Retrieve OpenAPI 3.1.0 specification',
          responses: {
            '200': {
              description: 'OpenAPI 3.1.0 JSON document',
            },
          },
        },
      },
      '/api/v1/libraries': {
        get: {
          operationId: 'listPublicLibraries',
          summary:
            'List enabled music libraries with active album and track counts (without exposing host paths)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '200': { description: 'Enabled music libraries summary list' },
          },
        },
      },
      '/api/v1/folders': {
        get: {
          operationId: 'browseFolders',
          summary:
            'Browse indexed folders and tracks cleanly inside an enabled music library',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            { name: 'libraryId', in: 'query', schema: { type: 'string' } },
            { name: 'path', in: 'query', schema: { type: 'string' } },
          ],
          responses: {
            '200': { description: 'Folder subdirectories and tracks' },
            '400': { description: 'Invalid folder path traversal' },
            '404': { description: 'Library not found' },
          },
        },
      },
      '/api/v1/artists': {
        get: {
          operationId: 'listArtists',
          summary:
            'List artists with SQL filtering, sorting, and cursor pagination',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            { name: 'cursor', in: 'query', schema: { type: 'string' } },
            {
              name: 'limit',
              in: 'query',
              schema: {
                type: 'integer',
                minimum: 1,
                maximum: 500,
                default: 50,
              },
            },
            { name: 'libraryId', in: 'query', schema: { type: 'string' } },
            { name: 'q', in: 'query', schema: { type: 'string' } },
            { name: 'codec', in: 'query', schema: CODEC_FILTER_SCHEMA },
            { name: 'quality', in: 'query', schema: QUALITY_FILTER_SCHEMA },
            {
              name: 'sortBy',
              in: 'query',
              schema: { ...SORT_BY_SCHEMA, default: 'alphabetical' },
            },
          ],
          responses: {
            '200': { description: 'Paginated artist list' },
          },
        },
      },
      '/api/v1/artists/{id}': {
        get: {
          operationId: 'getArtistById',
          summary: 'Get artist detail with albums and tracks',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Artist detail' },
            '404': { description: 'Artist not found' },
          },
        },
      },
      '/api/v1/artists/{id}/metadata': {
        patch: {
          operationId: 'updateArtistMetadata',
          summary:
            'Update artist metadata overlay and field locks without modifying media files (admin only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Updated artist metadata' },
            '403': { description: 'Admin access required' },
            '404': { description: 'Artist not found' },
          },
        },
      },
      '/api/v1/artists/{id}/similar': {
        get: {
          operationId: 'getSimilarArtists',
          summary:
            'Find sonically similar artists using aggregated 24-D audio embeddings',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
            {
              name: 'limit',
              in: 'query',
              schema: { type: 'integer', minimum: 1, maximum: 50, default: 12 },
            },
          ],
          responses: {
            '200': { description: 'Similar artists' },
            '404': { description: 'Artist not found' },
          },
        },
      },
      '/api/v1/artists/{id}/radio': {
        get: {
          operationId: 'getArtistRadio',
          summary:
            'Generate an Artist Radio track queue mixing artist tracks and similar artists',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
            {
              name: 'limit',
              in: 'query',
              schema: {
                type: 'integer',
                minimum: 1,
                maximum: 100,
                default: 25,
              },
            },
          ],
          responses: {
            '200': { description: 'Artist radio queue' },
            '404': { description: 'Artist not found' },
          },
        },
      },
      '/api/v1/albums': {
        get: {
          operationId: 'listAlbums',
          summary:
            'List albums with SQL filtering, sorting, and cursor pagination',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            { name: 'cursor', in: 'query', schema: { type: 'string' } },
            {
              name: 'limit',
              in: 'query',
              schema: {
                type: 'integer',
                minimum: 1,
                maximum: 500,
                default: 50,
              },
            },
            { name: 'libraryId', in: 'query', schema: { type: 'string' } },
            { name: 'artistId', in: 'query', schema: { type: 'string' } },
            { name: 'genreId', in: 'query', schema: { type: 'string' } },
            { name: 'q', in: 'query', schema: { type: 'string' } },
            {
              name: 'year',
              in: 'query',
              schema: { type: 'integer', minimum: 1800, maximum: 2100 },
            },
            {
              name: 'releaseType',
              in: 'query',
              schema: {
                type: 'string',
                enum: [
                  'album',
                  'ep',
                  'single',
                  'live',
                  'compilation',
                  'soundtrack',
                ],
              },
            },
            { name: 'codec', in: 'query', schema: CODEC_FILTER_SCHEMA },
            { name: 'quality', in: 'query', schema: QUALITY_FILTER_SCHEMA },
            { name: 'isCompilation', in: 'query', schema: { type: 'boolean' } },
            {
              name: 'sortBy',
              in: 'query',
              schema: { ...SORT_BY_SCHEMA, default: 'alphabetical' },
            },
          ],
          responses: {
            '200': { description: 'Paginated album list' },
          },
        },
      },
      '/api/v1/albums/{id}': {
        get: {
          operationId: 'getAlbumById',
          summary: 'Get album detail with artist credits and ordered tracks',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Album detail' },
            '404': { description: 'Album not found' },
          },
        },
      },
      '/api/v1/albums/{id}/metadata': {
        patch: {
          operationId: 'updateAlbumMetadata',
          summary:
            'Update album metadata overlay and field locks without modifying media files (admin only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Updated album metadata' },
            '403': { description: 'Admin access required' },
            '404': { description: 'Album not found' },
          },
        },
      },
      '/api/v1/albums/{id}/radio': {
        get: {
          operationId: 'getAlbumRadio',
          summary:
            'Generate an Album Radio track queue from the album centroid embedding and artist diversity',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
            {
              name: 'limit',
              in: 'query',
              schema: {
                type: 'integer',
                minimum: 1,
                maximum: 100,
                default: 25,
              },
            },
          ],
          responses: {
            '200': { description: 'Album radio queue' },
            '404': { description: 'Album not found' },
          },
        },
      },
      '/api/v1/tracks': {
        get: {
          operationId: 'listTracks',
          summary:
            'List tracks with SQL filtering, sorting, and cursor pagination',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            { name: 'cursor', in: 'query', schema: { type: 'string' } },
            {
              name: 'limit',
              in: 'query',
              schema: {
                type: 'integer',
                minimum: 1,
                maximum: 500,
                default: 50,
              },
            },
            { name: 'libraryId', in: 'query', schema: { type: 'string' } },
            { name: 'albumId', in: 'query', schema: { type: 'string' } },
            { name: 'artistId', in: 'query', schema: { type: 'string' } },
            { name: 'genreId', in: 'query', schema: { type: 'string' } },
            { name: 'q', in: 'query', schema: { type: 'string' } },
            { name: 'codec', in: 'query', schema: CODEC_FILTER_SCHEMA },
            { name: 'quality', in: 'query', schema: QUALITY_FILTER_SCHEMA },
            {
              name: 'sortBy',
              in: 'query',
              schema: { ...SORT_BY_SCHEMA, default: 'default' },
            },
          ],
          responses: {
            '200': { description: 'Paginated track list' },
          },
        },
      },
      '/api/v1/tracks/{id}': {
        get: {
          operationId: 'getTrackById',
          summary: 'Get track detail with artist credits and genres',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Track detail' },
            '404': { description: 'Track not found' },
          },
        },
      },
      '/api/v1/tracks/{id}/features': {
        get: {
          operationId: 'getTrackAudioFeatures',
          summary:
            'Get extracted acoustic features, mood descriptors, 24-D embedding, and Automix transition points (mix: intro, outro, trailing silence, beat grid) for a track',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Track audio features' },
            '404': { description: 'Track or features not found' },
          },
        },
      },
      '/api/v1/tracks/{id}/similar': {
        get: {
          operationId: 'getSimilarTracks',
          summary:
            'Find nearest-neighbor similar tracks using 24-D cosine similarity, tempo, and harmonic key compatibility',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
            {
              name: 'limit',
              in: 'query',
              schema: {
                type: 'integer',
                minimum: 1,
                maximum: 50,
                default: 10,
              },
            },
          ],
          responses: {
            '200': { description: 'Ranked similar tracks with match reasons' },
            '404': { description: 'Track or features not found' },
          },
        },
      },
      '/api/v1/tracks/{id}/radio': {
        get: {
          operationId: 'getTrackRadio',
          summary:
            'Generate a Track Radio queue from embedding similarity and artist diversity',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
            {
              name: 'limit',
              in: 'query',
              schema: {
                type: 'integer',
                minimum: 1,
                maximum: 100,
                default: 25,
              },
            },
          ],
          responses: {
            '200': { description: 'Track radio queue' },
            '404': { description: 'Track not found' },
          },
        },
      },
      '/api/v1/tracks/features/batch': {
        post: {
          operationId: 'batchGetTrackFeatures',
          summary: 'Batch-load audio features for up to 200 track IDs',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '200': { description: 'Map of trackId to audio features' },
          },
        },
      },
      '/api/v1/tracks/{id}/metadata': {
        patch: {
          operationId: 'updateTrackMetadata',
          summary:
            'Update track metadata overlay and field locks without modifying media files (admin only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Updated track metadata' },
            '403': { description: 'Admin access required' },
            '404': { description: 'Track not found' },
          },
        },
      },
      '/api/v1/tracks/{id}/rating': {
        put: {
          operationId: 'setTrackRating',
          summary: 'Set or clear a 1-5 star user rating for a track',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Updated or cleared track rating' },
            '404': { description: 'Track not found' },
          },
        },
      },
      '/api/v1/tracks/{id}/lyrics': {
        get: {
          operationId: 'getTrackLyrics',
          summary:
            'Resolve synchronized (LRC) or plain lyrics for a track from embedded tags, sidecar files, or LRCLIB with SQLite caching',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
            {
              name: 'refresh',
              in: 'query',
              schema: { type: 'boolean', default: false },
            },
          ],
          responses: {
            '200': { description: 'Resolved track lyrics' },
            '404': { description: 'Track not found' },
          },
        },
      },
      '/api/v1/tracks/{id}/render': {
        get: {
          operationId: 'renderTrackWithPreset',
          summary:
            'Render a track with an audio effect preset via server-side ffmpeg into a seekable cached file (supports HTTP Range 206 and downloads)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
            {
              name: 'preset',
              in: 'query',
              required: true,
              description:
                'Built-in preset ID (e.g. slowed-reverb, nightcore, lofi, 8d-audio, bass-boost, vaporwave, underwater, telephone-radio, concert-hall, mono-karaoke, manual-speed-pitch) or user custom preset ID',
              schema: { type: 'string' },
            },
            {
              name: 'format',
              in: 'query',
              schema: {
                type: 'string',
                enum: ['mp3', 'opus', 'aac', 'flac', 'wav'],
                default: 'mp3',
              },
            },
            {
              name: 'bitrate',
              in: 'query',
              schema: { type: 'integer', minimum: 32, maximum: 320 },
            },
            {
              name: 'intensity',
              in: 'query',
              schema: {
                type: 'number',
                minimum: 0,
                maximum: 1,
                default: 1,
              },
            },
            {
              name: 'download',
              in: 'query',
              schema: { type: 'boolean', default: false },
            },
          ],
          responses: {
            '200': { description: 'Rendered audio file' },
            '206': {
              description: 'Partial content byte range of rendered audio',
            },
            '304': { description: 'Not Modified' },
            '404': { description: 'Track or custom preset not found' },
            '416': { description: 'Range Not Satisfiable' },
            '429': { description: 'Render job queue is full' },
          },
        },
        head: {
          operationId: 'headRenderedTrackWithPreset',
          summary:
            'Probe headers and content length for a rendered track preset without transferring audio bytes',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
            {
              name: 'preset',
              in: 'query',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Rendered audio metadata headers' },
            '404': { description: 'Track or custom preset not found' },
          },
        },
      },
      '/api/v1/ratings': {
        get: {
          operationId: 'listUserRatings',
          summary: 'List all 1-5 star track ratings for the authenticated user',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '200': { description: 'User track ratings' },
          },
        },
      },
      '/api/v1/mix/build': {
        post: {
          operationId: 'buildArtistAlbumMix',
          summary:
            'Build an artist/album mix with optional similarity discovery blend and harmonic ordering',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '200': { description: 'Generated mix tracks' },
          },
        },
      },
      '/api/v1/mix/journey': {
        post: {
          operationId: 'buildSonicJourney',
          summary:
            'Build a smooth 24-D Sonic Journey path interpolating from a start track to an end track',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '200': { description: 'Sonic Journey track sequence' },
            '404': { description: 'Start or end track not found' },
          },
        },
      },
      '/api/v1/discover/hubs': {
        get: {
          operationId: 'getDiscoveryHubs',
          summary:
            'Get curated Plex/Jellyfin discovery hubs (recently added, most played, forgotten gems, mood stations, decades, genres, collections)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            { name: 'libraryId', in: 'query', schema: { type: 'string' } },
          ],
          responses: {
            '200': { description: 'Discovery hubs payload' },
          },
        },
      },
      '/api/v1/occasions': {
        get: {
          operationId: 'listOccasions',
          summary:
            'List playlists for festive days (Christmas, New Year, birthday, carnival, Valentine, Halloween) with how many tracks of the library fit',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            { name: 'libraryId', in: 'query', schema: { type: 'string' } },
          ],
          responses: {
            '200': { description: 'Occasions with track counts' },
          },
        },
      },
      '/api/v1/occasions/{id}': {
        get: {
          operationId: 'getOccasion',
          summary:
            'Get the tracks for a festive day; the order changes once a day',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
            { name: 'libraryId', in: 'query', schema: { type: 'string' } },
          ],
          responses: {
            '200': { description: 'Occasion with its tracks' },
            '404': { description: 'Unknown occasion' },
          },
        },
      },
      '/api/v1/galaxy': {
        get: {
          operationId: 'getMusicGalaxy',
          summary:
            'Get a star map of all analyzed tracks (calm to wild, similar sound close together) with genre regions',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            { name: 'libraryId', in: 'query', schema: { type: 'string' } },
          ],
          responses: {
            '200': { description: 'Star map' },
          },
        },
      },
      '/api/v1/library/ingest-status': {
        get: {
          operationId: 'getPublicIngestStatus',
          summary:
            'Get non-sensitive Phase-1/Phase-2 library import and enrichment progress counts',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '200': { description: 'Ingest and enrichment status snapshot' },
          },
        },
      },
      '/api/v1/genres': {
        get: {
          operationId: 'listGenres',
          summary: 'List genres with active track and album counts',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            { name: 'libraryId', in: 'query', schema: { type: 'string' } },
          ],
          responses: {
            '200': { description: 'Genre list' },
          },
        },
      },
      '/api/v1/genres/{id}/radio': {
        get: {
          operationId: 'getGenreRadio',
          summary: 'Generate an Instant Mix radio queue for a genre',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
            {
              name: 'limit',
              in: 'query',
              schema: {
                type: 'integer',
                minimum: 1,
                maximum: 100,
                default: 25,
              },
            },
          ],
          responses: {
            '200': { description: 'Genre radio queue' },
            '404': { description: 'Genre not found' },
          },
        },
      },
      '/api/v1/radio/decade/{decade}': {
        get: {
          operationId: 'getDecadeRadio',
          summary: 'Generate a Decade Radio queue (e.g. 1980, 1990, 2000)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'decade',
              in: 'path',
              required: true,
              schema: { type: 'integer', minimum: 1800, maximum: 2100 },
            },
            {
              name: 'limit',
              in: 'query',
              schema: {
                type: 'integer',
                minimum: 1,
                maximum: 100,
                default: 25,
              },
            },
          ],
          responses: {
            '200': { description: 'Decade radio queue' },
          },
        },
      },
      '/api/v1/search': {
        get: {
          operationId: 'searchCatalog',
          summary: 'Full-text search across tracks, albums, and artists',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'q',
              in: 'query',
              required: true,
              schema: { type: 'string', minLength: 1 },
            },
            {
              name: 'limit',
              in: 'query',
              schema: {
                type: 'integer',
                minimum: 1,
                maximum: 100,
                default: 25,
              },
            },
            { name: 'libraryId', in: 'query', schema: { type: 'string' } },
          ],
          responses: {
            '200': { description: 'Search results' },
          },
        },
      },
      '/api/v1/playlists': {
        get: {
          operationId: 'listPlaylists',
          summary: 'List user-owned and public playlists',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '200': { description: 'Playlists list' },
          },
        },
        post: {
          operationId: 'createPlaylist',
          summary: 'Create a new playlist owned by the authenticated user',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '201': { description: 'Created playlist' },
          },
        },
      },
      '/api/v1/playlists/import-m3u': {
        post: {
          operationId: 'importM3uPlaylist',
          summary:
            'Import an M3U or M3U8 playlist by matching relative paths, filenames, or EXTINF titles against the catalog',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '201': { description: 'Imported playlist with match summary' },
          },
        },
      },
      '/api/v1/playlists/{id}/export.m3u8': {
        get: {
          operationId: 'exportPlaylistM3u8',
          summary: 'Export a playlist in UTF-8 #EXTM3U format',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'M3U8 playlist text' },
            '403': { description: 'Forbidden private playlist' },
            '404': { description: 'Playlist not found' },
          },
        },
      },
      '/api/v1/collections': {
        get: {
          operationId: 'listCollections',
          summary: 'List user-owned and public curated collections',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '200': { description: 'Collections list' },
          },
        },
        post: {
          operationId: 'createCollection',
          summary: 'Create a new curated collection',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '201': { description: 'Created collection' },
          },
        },
      },
      '/api/v1/collections/{id}': {
        get: {
          operationId: 'getCollectionById',
          summary: 'Get collection detail and ordered albums/artists/tracks',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Collection detail' },
            '403': { description: 'Forbidden private collection' },
            '404': { description: 'Collection not found' },
          },
        },
        patch: {
          operationId: 'updateCollection',
          summary: 'Update collection metadata (owner only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Updated collection' },
          },
        },
        delete: {
          operationId: 'deleteCollection',
          summary: 'Delete collection (owner only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Deleted status' },
          },
        },
      },
      '/api/v1/collections/{id}/items': {
        post: {
          operationId: 'addCollectionItem',
          summary: 'Add an album, artist, or track to a collection',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '201': { description: 'Added collection item' },
          },
        },
      },
      '/api/v1/collections/{id}/items/order': {
        put: {
          operationId: 'reorderCollectionItems',
          summary: 'Atomically reorder collection items (owner only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Reordered collection detail' },
          },
        },
      },
      '/api/v1/collections/{id}/items/{itemId}': {
        delete: {
          operationId: 'removeCollectionItem',
          summary: 'Remove an item from a collection (owner only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
            {
              name: 'itemId',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Removed status' },
          },
        },
      },
      '/api/v1/playlists/{id}': {
        get: {
          operationId: 'getPlaylistById',
          summary: 'Get playlist detail and ordered tracks',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Playlist detail' },
            '403': { description: 'Forbidden private playlist' },
            '404': { description: 'Playlist not found' },
          },
        },
        patch: {
          operationId: 'updatePlaylist',
          summary: 'Update playlist metadata (owner only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Updated playlist' },
            '403': { description: 'Not playlist owner' },
          },
        },
        delete: {
          operationId: 'deletePlaylist',
          summary: 'Delete playlist (owner only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Deleted status' },
            '403': { description: 'Not playlist owner' },
          },
        },
      },
      '/api/v1/playlists/{id}/tracks': {
        post: {
          operationId: 'addPlaylistTrack',
          summary: 'Append a track to a playlist (owner only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '201': { description: 'Added playlist track entry' },
          },
        },
      },
      '/api/v1/playlists/{id}/tracks/order': {
        put: {
          operationId: 'reorderPlaylistTracks',
          summary: 'Atomically reorder playlist track entries (owner only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Reordered playlist detail' },
          },
        },
      },
      '/api/v1/playlists/{id}/tracks/{entryId}': {
        delete: {
          operationId: 'removePlaylistTrackEntry',
          summary: 'Remove a track entry from a playlist (owner only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
            {
              name: 'entryId',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Removed status' },
          },
        },
      },
      '/api/v1/smart-playlists': {
        get: {
          operationId: 'listSmartPlaylists',
          summary: 'List user-owned and public rule-based smart playlists',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '200': { description: 'Smart playlists list' },
          },
        },
        post: {
          operationId: 'createSmartPlaylist',
          summary: 'Create a rule-based smart playlist',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '201': { description: 'Created smart playlist' },
          },
        },
      },
      '/api/v1/smart-playlists/preview': {
        post: {
          operationId: 'previewSmartPlaylist',
          summary:
            'Evaluate a smart playlist rule set safely in SQL and return matching tracks without saving',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '200': { description: 'Evaluated smart playlist tracks' },
          },
        },
      },
      '/api/v1/smart-playlists/{id}': {
        get: {
          operationId: 'getSmartPlaylistById',
          summary:
            'Get smart playlist metadata, rules, and dynamically evaluated tracks',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': {
              description: 'Smart playlist detail and evaluated tracks',
            },
            '403': { description: 'Forbidden private smart playlist' },
            '404': { description: 'Smart playlist not found' },
          },
        },
        patch: {
          operationId: 'updateSmartPlaylist',
          summary: 'Update smart playlist metadata or rules (owner only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Updated smart playlist' },
            '403': { description: 'Not smart playlist owner' },
          },
        },
        delete: {
          operationId: 'deleteSmartPlaylist',
          summary: 'Delete smart playlist (owner only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Deleted status' },
            '403': { description: 'Not smart playlist owner' },
          },
        },
      },
      '/api/v1/ai-playlists/status': {
        get: {
          operationId: 'getAiPlaylistsStatus',
          summary:
            'Check whether local LLM natural-language playlist generation is enabled',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '200': {
              description:
                'AI playlist service status; `download` shows a running model download, `problem` why the last one failed',
            },
          },
        },
      },
      '/api/v1/ai-playlists/wake': {
        post: {
          operationId: 'wakeAi',
          summary:
            'Load the AI model into memory in the background, so the first wish does not have to wait for it',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '202': {
              description: 'Accepted; does nothing while the AI is off',
            },
          },
        },
      },
      '/api/v1/ai-playlists/generate': {
        post: {
          operationId: 'generateAiPlaylist',
          summary:
            'Translate a natural-language prompt via local OpenAI-compatible LLM into a validated smart-playlist rule or ranked library query, then let the LLM pick from a database shortlist (`reranked`)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '200': {
              description:
                'Translated strategy, evaluated tracks, and optional saved playlist',
            },
            '400': {
              description: 'AI playlists disabled or unusable prompt',
            },
            '502': {
              description: 'The local LLM did not answer or answered unusably',
            },
          },
        },
      },
      '/api/v1/favorites': {
        get: {
          operationId: 'listFavorites',
          summary: 'List favorite tracks, albums, and artists for the user',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '200': { description: 'User favorites' },
          },
        },
        post: {
          operationId: 'starEntity',
          summary: 'Star a track, album, or artist',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '201': { description: 'Created favorite' },
          },
        },
      },
      '/api/v1/favorites/{entityType}/{entityId}': {
        delete: {
          operationId: 'unstarEntity',
          summary: 'Unstar a track, album, or artist',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'entityType',
              in: 'path',
              required: true,
              schema: { type: 'string', enum: ['track', 'album', 'artist'] },
            },
            {
              name: 'entityId',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Unstarred status' },
          },
        },
      },
      '/api/v1/history': {
        get: {
          operationId: 'listPlayHistory',
          summary: 'List recent play history for the authenticated user',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '200': { description: 'Play history list' },
          },
        },
        post: {
          operationId: 'recordPlayHistory',
          summary: 'Record a track play or scrobble event',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '201': { description: 'Recorded play history entry' },
          },
        },
      },
      '/api/v1/history/continue': {
        get: {
          operationId: 'listContinueListening',
          summary:
            'List in-progress tracks to resume playback for the authenticated user',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'limit',
              in: 'query',
              schema: {
                type: 'integer',
                minimum: 1,
                maximum: 100,
                default: 20,
              },
            },
          ],
          responses: {
            '200': { description: 'In-progress resume list' },
          },
        },
      },
      '/api/v1/history/progress': {
        post: {
          operationId: 'savePlaybackProgress',
          summary:
            'Persist per-track playback position (ms) for cross-session resume',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '200': { description: 'Saved track playback progress' },
          },
        },
      },
      '/api/v1/player/state': {
        get: {
          operationId: 'getUserPlayQueue',
          summary:
            'Retrieve saved cross-device playback queue and position for the authenticated user',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '200': { description: 'Saved user play queue state' },
          },
        },
        put: {
          operationId: 'saveUserPlayQueue',
          summary:
            'Save cross-device playback queue and position for the authenticated user',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '200': { description: 'Updated user play queue state' },
          },
        },
      },
      '/api/v1/stats': {
        get: {
          operationId: 'getListeningStats',
          summary:
            'Compute listening statistics (top artists, top tracks, time listened, genres, hour-of-day, and Year in Review) from play_history',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'range',
              in: 'query',
              schema: {
                type: 'string',
                enum: ['7d', '30d', '90d', '365d', 'all'],
                default: 'all',
              },
            },
            {
              name: 'year',
              in: 'query',
              schema: { type: 'integer', minimum: 1970, maximum: 2100 },
            },
          ],
          responses: {
            '200': { description: 'Personal listening statistics' },
          },
        },
      },
      '/api/v1/scrobbling/status': {
        get: {
          operationId: 'getScrobbleStatus',
          summary:
            'Get ListenBrainz scrobbling configuration and queued retry counts for the authenticated user',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '200': { description: 'User scrobbling settings and queue status' },
          },
        },
      },
      '/api/v1/scrobbling/settings': {
        put: {
          operationId: 'updateScrobbleSettings',
          summary:
            'Update ListenBrainz scrobbling settings (enabled, token, base URL) for the authenticated user',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '200': { description: 'Updated scrobble status' },
          },
        },
      },
      '/api/v1/scrobbling/playing-now': {
        post: {
          operationId: 'submitPlayingNowScrobble',
          summary:
            'Send a real-time playing_now notification to ListenBrainz for the authenticated user',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '200': { description: 'Playing-now submission result' },
          },
        },
      },
      '/api/v1/scrobbling/flush': {
        post: {
          operationId: 'flushScrobbleQueue',
          summary:
            'Trigger an immediate retry flush of pending ListenBrainz scrobbles for the authenticated user',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '200': { description: 'Queue flush summary' },
          },
        },
      },
      '/api/v1/jams': {
        get: {
          operationId: 'listJamSessions',
          summary:
            'List active Jam shared listening sessions where the user is a member or invited, including optional LAN IPv4 Party QR base URL (lanBaseUrl)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '200': {
              description: 'Accessible Jam sessions ({ items, lanBaseUrl })',
            },
          },
        },
        post: {
          operationId: 'createJamSession',
          summary:
            'Create a new shared listening session (Jam) with the authenticated user as host',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['name'],
                  properties: {
                    name: { type: 'string', minLength: 1, maxLength: 120 },
                    initialTrackIds: {
                      type: 'array',
                      items: { type: 'string' },
                      maxItems: MAX_JAM_QUEUE_ITEMS,
                    },
                    currentTrackId: { type: ['string', 'null'] },
                    isPlaying: { type: 'boolean' },
                    positionMs: { type: 'integer', minimum: 0 },
                  },
                },
              },
            },
          },
          responses: {
            '201': {
              description: 'Created Jam session ({ session, lanBaseUrl })',
            },
          },
        },
      },
      '/api/v1/jams/join': {
        post: {
          operationId: 'joinJamByCode',
          summary: 'Join an active Jam session using an invite code',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '200': {
              description: 'Joined Jam session state ({ session, lanBaseUrl })',
            },
            '403': { description: 'Invalid invite code' },
            '404': { description: 'Jam session not found' },
          },
        },
      },
      '/api/v1/jams/{id}': {
        get: {
          operationId: 'getJamSession',
          summary:
            'Get authoritative Jam session state, participants, track suggestions, and optional lanBaseUrl',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': {
              description:
                'Authoritative Jam session state ({ session, lanBaseUrl })',
            },
            '403': { description: 'Not authorized for this Jam session' },
            '404': { description: 'Jam session not found' },
          },
        },
        delete: {
          operationId: 'closeJamSession',
          summary: 'Close and tear down a Jam session (host only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Jam session closed' },
            '403': { description: 'Only the host can close the Jam session' },
          },
        },
      },
      '/api/v1/jams/{id}/invite': {
        post: {
          operationId: 'inviteJamUser',
          summary:
            'Invite a user by userId or username to a Jam session (host only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Updated Jam session state' },
            '403': { description: 'Only the host can invite users' },
          },
        },
      },
      '/api/v1/jams/{id}/join': {
        post: {
          operationId: 'joinJamSession',
          summary:
            'Join a Jam session as an invited user or with a valid invite code',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Joined Jam session state' },
            '403': { description: 'Not invited to this Jam session' },
          },
        },
      },
      '/api/v1/jams/{id}/leave': {
        post: {
          operationId: 'leaveJamSession',
          summary:
            'Leave a Jam session (triggers automatic host succession if host leaves while listeners remain)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Left Jam session' },
          },
        },
      },
      '/api/v1/jams/{id}/host': {
        post: {
          operationId: 'transferJamHost',
          summary:
            'Transfer host role to another participant in the Jam session (host only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Updated Jam session state with new host' },
            '403': {
              description: 'Only the current host can transfer host role',
            },
          },
        },
      },
      '/api/v1/jams/{id}/control': {
        post: {
          operationId: 'controlJamPlayback',
          summary:
            'Mutate authoritative Jam playback state or shared queue (host only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['action'],
                  properties: {
                    action: {
                      type: 'string',
                      enum: [
                        'play',
                        'pause',
                        'seek',
                        'next',
                        'previous',
                        'select_queue_index',
                        'set_queue',
                        'append_queue',
                        'remove_queue_index',
                        'move_queue_item',
                      ],
                    },
                    trackIds: {
                      type: 'array',
                      items: { type: 'string' },
                      maxItems: MAX_JAM_QUEUE_ITEMS,
                    },
                  },
                },
              },
            },
          },
          responses: {
            '200': { description: 'Updated authoritative Jam session state' },
            '403': { description: 'Only the host can control Jam playback' },
          },
        },
      },
      '/api/v1/jams/{id}/votes': {
        post: {
          operationId: 'voteJamTrack',
          summary:
            'Add or withdraw your vote for an upcoming track (queue mode vote, session members only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Updated Jam session state' },
            '403': {
              description: 'Not a participant, or this party does not vote',
            },
            '404': { description: 'Party session or track not found' },
          },
        },
      },
      '/api/v1/jams/{id}/reactions': {
        post: {
          operationId: 'sendJamReaction',
          summary:
            'Send an emoji reaction to every screen of the session (never stored)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Reaction sent' },
            '403': { description: 'Not a participant of this Jam session' },
            '429': { description: 'Too many requests' },
          },
        },
      },
      '/api/v1/jams/{id}/suggestions': {
        post: {
          operationId: 'suggestJamTrack',
          summary:
            'Suggest a catalog track to the Jam host (session members only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '201': { description: 'Created track suggestion' },
            '403': { description: 'Not a participant of this Jam session' },
          },
        },
      },
      '/api/v1/jams/{id}/suggestions/{suggestionId}/resolve': {
        post: {
          operationId: 'resolveJamSuggestion',
          summary:
            'Accept (and enqueue) or reject a listener track suggestion (host only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
            {
              name: 'suggestionId',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Updated Jam session state' },
            '403': { description: 'Only the host can resolve suggestions' },
          },
        },
      },
      '/api/v1/jams/{id}/events': {
        get: {
          operationId: 'subscribeJamEvents',
          summary:
            'Subscribe to real-time Server-Sent Events (SSE) for a Jam session (session members only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': {
              description: 'text/event-stream of JamEventPayload messages',
            },
            '403': { description: 'Not a participant of this Jam session' },
          },
        },
      },
      '/api/v1/jams/{id}/party-permissions': {
        put: {
          operationId: 'updatePartyPermissions',
          summary:
            'Configure Party Mode permissions, guest quotas, cooldowns, and session timeouts (host only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': {
              description: 'Updated Jam session state with party permissions',
            },
            '403': {
              description: 'Only the host can update party permissions',
            },
            '404': { description: 'Jam session not found' },
          },
        },
      },
      '/api/v1/jams/{id}/party-guests/{guestId}/manage': {
        post: {
          operationId: 'managePartyGuest',
          summary:
            'Reset quota, toggle block status, or remove a Party guest (host only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
            {
              name: 'guestId',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Updated Jam session state' },
            '403': { description: 'Only the host can manage party guests' },
            '404': { description: 'Jam session or party guest not found' },
          },
        },
      },
      '/api/v1/party/{inviteCode}/join': {
        post: {
          operationId: 'joinPartyAsGuest',
          summary:
            'Join an active Party Mode Jam session using its public invite code',
          parameters: [
            {
              name: 'inviteCode',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': {
              description: 'Sanitized Party guest session state and guestId',
            },
            '403': {
              description: 'Party guest access disabled or guest blocked',
            },
            '404': { description: 'Party session not found' },
            '429': {
              description: 'Too many Party join attempts from this IP address',
            },
          },
        },
      },
      '/api/v1/party/{inviteCode}/state': {
        get: {
          operationId: 'getPartyGuestState',
          summary:
            'Poll sanitized Party Mode session state, guest quota, and searchable catalog tracks',
          parameters: [
            {
              name: 'inviteCode',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
            { name: 'guestId', in: 'query', schema: { type: 'string' } },
            { name: 'q', in: 'query', schema: { type: 'string' } },
          ],
          responses: {
            '200': { description: 'Sanitized Party guest state' },
            '403': { description: 'Party guest access disabled' },
            '404': { description: 'Party session not found' },
            '429': {
              description: 'Too many Party state requests from this IP address',
            },
          },
        },
      },
      '/api/v1/party/{inviteCode}/action': {
        post: {
          operationId: 'applyPartyGuestAction',
          summary:
            'Submit a Party guest queue or playback action subject to host-configured permissions and quotas',
          parameters: [
            {
              name: 'inviteCode',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Updated sanitized Party guest state' },
            '403': {
              description:
                'Action disabled by host, guest blocked, or quota/cooldown exceeded',
            },
            '404': { description: 'Party session or track not found' },
            '429': {
              description: 'Too many Party guest actions from this IP address',
            },
          },
        },
      },
      '/api/v1/party/{inviteCode}/reactions': {
        post: {
          operationId: 'sendPartyGuestReaction',
          summary: 'Send an emoji reaction as a Party guest (never stored)',
          parameters: [
            {
              name: 'inviteCode',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Reaction sent' },
            '403': {
              description: 'Party guest access disabled or guest blocked',
            },
            '404': { description: 'Party session or track not found' },
            '429': { description: 'Too many requests' },
          },
        },
      },
      '/api/v1/party/{inviteCode}/cover/{id}': {
        get: {
          operationId: 'getPartyGuestCoverArt',
          summary:
            'Serve cached cover art for an album or track to a valid Party guest session',
          parameters: [
            {
              name: 'inviteCode',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
            {
              name: 'size',
              in: 'query',
              schema: {
                type: 'string',
                enum: ['128', '256', '512', 'original'],
                default: '512',
              },
            },
          ],
          responses: {
            '200': { description: 'Cover image bytes' },
            '304': { description: 'Not Modified' },
            '403': { description: 'Party guest access disabled' },
            '404': { description: 'Party session or cover art not found' },
          },
        },
      },
      '/api/v1/audio-presets': {
        get: {
          operationId: 'listAudioPresets',
          summary:
            'List built-in Web Audio effect presets and custom presets saved by the authenticated user',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '200': {
              description: 'Built-in and user-saved audio effect presets',
            },
          },
        },
        post: {
          operationId: 'createCustomAudioPreset',
          summary:
            'Save a custom versioned Web Audio effect preset for the authenticated user',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '201': { description: 'Created custom audio preset' },
          },
        },
      },
      '/api/v1/audio-presets/{id}': {
        patch: {
          operationId: 'updateCustomAudioPreset',
          summary:
            'Rename or update parameters of a custom Web Audio effect preset (owner only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Updated custom audio preset' },
            '403': { description: 'Not custom preset owner' },
            '404': { description: 'Custom preset not found' },
          },
        },
        delete: {
          operationId: 'deleteCustomAudioPreset',
          summary: 'Delete a custom Web Audio effect preset (owner only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Deleted custom audio preset' },
            '403': { description: 'Not custom preset owner' },
            '404': { description: 'Custom preset not found' },
          },
        },
      },
      '/api/v1/cover/{id}': {
        get: {
          operationId: 'getCoverArt',
          summary: 'Serve cached cover art for an album or track ID',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
            {
              name: 'size',
              in: 'query',
              schema: {
                type: 'string',
                enum: ['128', '256', '512', 'original'],
                default: '512',
              },
            },
          ],
          responses: {
            '200': { description: 'Cover image bytes' },
            '304': { description: 'Not Modified' },
            '404': { description: 'Cover art not found' },
          },
        },
        head: {
          operationId: 'headCoverArt',
          summary: 'Probe headers and ETag for cached cover art',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Cover art metadata headers' },
            '404': { description: 'Cover art not found' },
          },
        },
      },
      '/api/v1/admin/fs/roots': {
        get: {
          operationId: 'adminDiscoverMountRoots',
          summary:
            'Discover configured media roots, mounted volumes (/music, /media, /mnt, EXTRA_MEDIA_ROOTS), and readable audio directories (admin only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '200': {
              description:
                'Discovered mount root candidates, audio counts and the configured MUSIC_HOST_PATH',
            },
          },
        },
      },
      '/api/v1/admin/fs/browse': {
        get: {
          operationId: 'adminBrowseFilesystem',
          summary:
            'Safely browse subdirectories inside an allowed mounted media root (admin only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            { name: 'root', in: 'query', schema: { type: 'string' } },
            { name: 'path', in: 'query', schema: { type: 'string' } },
          ],
          responses: {
            '200': {
              description: 'Subdirectories and audio counts inside target path',
            },
            '403': {
              description:
                'Restricted system directory, traversal, or permission denied (EACCES)',
            },
          },
        },
      },
      '/api/v1/admin/libraries': {
        get: {
          operationId: 'adminListLibraries',
          summary: 'List configured audio libraries (admin only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '200': { description: 'Libraries list' },
          },
        },
        post: {
          operationId: 'adminCreateLibrary',
          summary: 'Create a new audio library root (admin only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '201': { description: 'Created library' },
          },
        },
      },
      '/api/v1/admin/libraries/{id}': {
        patch: {
          operationId: 'adminUpdateLibrary',
          summary: 'Rename or enable/disable an audio library (admin only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Updated library' },
            '404': { description: 'Library not found' },
          },
        },
        delete: {
          operationId: 'adminDeleteLibrary',
          summary:
            'Delete an audio library and its indexed tracks (admin only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Deleted library' },
            '404': { description: 'Library not found' },
          },
        },
      },
      '/api/v1/admin/libraries/{id}/scan': {
        post: {
          operationId: 'adminTriggerLibraryScan',
          summary: 'Trigger a library scan (admin only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          requestBody: {
            required: false,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    waitForCompletion: { type: 'boolean', default: false },
                    forceRescan: { type: 'boolean', default: false },
                  },
                },
              },
            },
          },
          responses: {
            '200': { description: 'Scan completed synchronously' },
            '202': { description: 'Scan started in background' },
          },
        },
      },
      '/api/v1/admin/enrichment/status': {
        get: {
          operationId: 'adminGetEnrichmentStatus',
          summary:
            'Get background Phase-2 metadata and cover enrichment status (admin only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '200': { description: 'Enrichment status' },
          },
        },
      },
      '/api/v1/admin/ai': {
        get: {
          operationId: 'adminGetAi',
          summary:
            'Effective AI settings, the reachable engine, its models, memory use and a running download (admin only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '200': { description: 'State of the local AI, never the API key' },
            '403': { description: 'Forbidden' },
          },
        },
        patch: {
          operationId: 'adminUpdateAi',
          summary:
            'Change any of enabled, model, baseUrl, apiKey, timeoutMs, thoroughness (quick|auto|thorough) and keepAwake (short|hour|always); a missing Ollama model starts downloading (admin only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '200': { description: 'The new state' },
            '400': { description: 'Invalid value or address' },
            '403': { description: 'Forbidden' },
          },
        },
      },
      '/api/v1/admin/ai/models/remove': {
        post: {
          operationId: 'adminRemoveAiModel',
          summary:
            'Delete a downloaded Ollama model that is not in use (admin only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '200': { description: 'The new state' },
            '400': { description: 'The model is in use' },
            '403': { description: 'Forbidden' },
            '502': { description: 'Ollama is unreachable or refused' },
          },
        },
      },
      '/api/v1/admin/enrichment/run': {
        post: {
          operationId: 'adminRunEnrichment',
          summary:
            'Re-queue tracks missing covers (missingCoversOnly=true) or all active tracks for local tag/cover/sidecar re-read (missingCoversOnly=false, optional localOnly=true) and trigger Phase-2 enrichment (admin only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          requestBody: {
            required: false,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    libraryId: { type: 'string' },
                    missingCoversOnly: { type: 'boolean', default: true },
                    localOnly: { type: 'boolean', default: false },
                    retag: {
                      type: 'boolean',
                      default: false,
                      description:
                        'Re-read all tags, then compare every album with MusicBrainz; ignores the other options',
                    },
                    waitForCompletion: { type: 'boolean', default: false },
                  },
                },
              },
            },
          },
          responses: {
            '200': { description: 'Enrichment completed synchronously' },
            '202': { description: 'Enrichment started in background' },
          },
        },
      },
      '/api/v1/admin/dlna/status': {
        get: {
          operationId: 'adminGetDlnaStatus',
          summary:
            'Get DLNA/UPnP MediaServer status, LAN settings, and available codec filters (admin only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '200': { description: 'DLNA server status' },
          },
        },
      },
      '/api/v1/admin/dlna/settings': {
        put: {
          operationId: 'adminUpdateDlnaSettings',
          summary:
            'Update live DLNA/UPnP MediaServer settings and SSDP/LAN access controls (admin only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '200': { description: 'Updated DLNA server status' },
          },
        },
      },
      '/api/v1/codecs': {
        get: {
          operationId: 'listCatalogCodecs',
          summary:
            'List audio file formats/codecs present in enabled libraries with track and album counts',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            { name: 'libraryId', in: 'query', schema: { type: 'string' } },
          ],
          responses: {
            '200': { description: 'Available codecs and counts' },
          },
        },
      },
      '/dlna/device.xml': {
        get: {
          operationId: 'getDlnaDeviceDescription',
          summary:
            'UPnP MediaServer:1 device description XML (LAN-restricted by default when DLNA is enabled)',
          responses: {
            '200': { description: 'UPnP XML device description' },
            '403': { description: 'Restricted to LAN clients' },
            '404': { description: 'DLNA server is disabled' },
          },
        },
      },
      '/dlna/radio/{stationIdOrFile}': {
        get: {
          operationId: 'streamDlnaInternetRadio',
          summary:
            'Relay a saved Internet Radio station as a live UPnP/DLNA audio stream (supports HEAD probes; LAN-restricted by default when DLNA is enabled)',
          parameters: [
            {
              name: 'stationIdOrFile',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': {
              description: 'Live Internet Radio audio stream or HEAD metadata',
            },
            '403': {
              description:
                'Restricted to LAN clients or blocked upstream target',
            },
            '404': { description: 'DLNA disabled or radio station not found' },
            '429': { description: 'Maximum concurrent radio streams reached' },
          },
        },
      },
      '/api/v1/alarms': {
        get: {
          operationId: 'listAlarms',
          summary:
            'List the music alarms of the caller, including what a ringing alarm is doing',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '200': { description: 'All alarms of the caller' },
          },
        },
        post: {
          operationId: 'createAlarm',
          summary:
            'Create a music alarm that starts on a LAN speaker and slowly gets louder',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '201': { description: 'All alarms of the caller' },
            '400': { description: 'Invalid alarm or speaker not reachable' },
          },
        },
      },
      '/api/v1/alarms/{id}': {
        put: {
          operationId: 'updateAlarm',
          summary: 'Replace the settings of an alarm',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'All alarms of the caller' },
            '400': { description: 'Invalid alarm or speaker not reachable' },
            '404': { description: 'Alarm not found' },
          },
        },
        patch: {
          operationId: 'toggleAlarm',
          summary: 'Turn an alarm on or off',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'All alarms of the caller' },
            '404': { description: 'Alarm not found' },
          },
        },
        delete: {
          operationId: 'deleteAlarm',
          summary: 'Delete an alarm; a ringing one stops first',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'All alarms of the caller' },
            '404': { description: 'Alarm not found' },
          },
        },
      },
      '/api/v1/alarms/{id}/test': {
        post: {
          operationId: 'testAlarm',
          summary: 'Ring now and reach full volume within 20 seconds',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'All alarms of the caller' },
            '400': { description: 'Invalid alarm or speaker not reachable' },
            '404': { description: 'Alarm not found' },
          },
        },
      },
      '/api/v1/alarms/{id}/snooze': {
        post: {
          operationId: 'snoozeAlarm',
          summary: 'Silence a ringing alarm for nine minutes',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'All alarms of the caller' },
            '404': { description: 'Alarm not found or not ringing' },
          },
        },
      },
      '/api/v1/alarms/{id}/stop': {
        post: {
          operationId: 'stopAlarm',
          summary: 'Stop a ringing alarm and restore the speaker volume',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'All alarms of the caller' },
            '404': { description: 'Alarm not found or not ringing' },
          },
        },
      },
      '/api/v1/upnp/renderers': {
        get: {
          operationId: 'listUpnpRenderers',
          summary:
            'List discovered LAN UPnP/DLNA MediaRenderers with detected hardware UI profile (Devialet Phantom, Teufel Radio, Yamaha Receiver, WiiM Streamer, Denon/Marantz HEOS, Sonos, Generic Hi-Fi)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '200': { description: 'Discovered LAN UPnP renderers' },
          },
        },
      },
      '/api/v1/upnp/renderers/discover': {
        post: {
          operationId: 'discoverUpnpRenderers',
          summary:
            'Trigger an active LAN SSDP M-SEARCH scan for UPnP/DLNA MediaRenderers',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '200': { description: 'Updated list of discovered UPnP renderers' },
          },
        },
      },
      '/api/v1/upnp/renderers/register': {
        post: {
          operationId: 'registerUpnpRenderer',
          summary:
            'Manually register a LAN UPnP/DLNA MediaRenderer by its RFC1918 device description XML URL (admin only; for Docker bridge/VLAN setups where multicast SSDP is blocked)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '200': { description: 'Registered UPnP renderer device' },
            '400': { description: 'Invalid or non-LAN description URL' },
            '403': { description: 'Admin role required' },
          },
        },
      },
      '/api/v1/upnp/renderers/{id}/status': {
        get: {
          operationId: 'getUpnpRendererStatus',
          summary:
            'Fetch live AVTransport and RenderingControl status (transport state, volume, mute, position, current track) from a LAN UPnP renderer, plus the position in the Sonora queue it plays (queueIndex, queueLength)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Live renderer status' },
            '404': { description: 'Renderer not found' },
          },
        },
      },
      '/api/v1/upnp/renderers/{id}/cast': {
        post: {
          operationId: 'castToUpnpRenderer',
          summary:
            'Cast a Sonora track or Internet Radio station directly to a LAN UPnP MediaRenderer via SetAVTransportURI + Play (replaces any Sonora queue on that renderer)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Updated renderer status after cast' },
            '404': { description: 'Renderer, track, or station not found' },
            '502': { description: 'The renderer refused or did not answer' },
          },
        },
      },
      '/api/v1/upnp/renderers/{id}/cast-queue': {
        post: {
          operationId: 'castQueueToUpnpRenderer',
          summary:
            'Cast an album, playlist, or track queue to a LAN UPnP MediaRenderer; Sonora keeps the queue server-side, preloads the next title via SetNextAVTransportURI where supported and otherwise starts it itself when the current title ends. Takes up to 500 titles, a start index and position, repeat and shuffle',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': {
              description: 'Updated renderer status and queued track count',
            },
            '404': { description: 'Renderer or tracks not found' },
            '502': { description: 'The renderer refused or did not answer' },
          },
        },
      },
      '/api/v1/upnp/renderers/{id}/queue': {
        get: {
          operationId: 'getUpnpRendererQueue',
          summary:
            'Titles of the Sonora queue on a renderer, so a player can take over as its remote (empty when it holds titles this user may not see)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Queue revision, position and tracks' },
            '404': { description: 'No Sonora queue on this renderer' },
          },
        },
        put: {
          operationId: 'updateUpnpRendererQueue',
          summary:
            'Replace the titles around the running one without interrupting it (up to 500); starts currentIndex anew when another title is running',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Updated renderer status' },
            '404': { description: 'Renderer or tracks not found' },
            '502': { description: 'The renderer refused or did not answer' },
          },
        },
      },
      '/api/v1/upnp/renderers/{id}/command': {
        post: {
          operationId: 'sendUpnpRendererCommand',
          summary:
            'Send a remote control command (play, pause, stop, next, previous, seek, volume, mute, jump, mode, sleep, release) to a LAN UPnP MediaRenderer; jump plays a queue position, mode sets repeat and shuffle, sleep pauses after minutes or at the end of the title, release stops and forgets the queue; next/previous move through the Sonora queue when one is active (previous restarts the title after 5 s)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Updated renderer status after command' },
            '404': { description: 'Renderer not found' },
            '502': { description: 'The renderer refused or did not answer' },
          },
        },
      },
      '/api/v1/albums/{id}/artwork': {
        post: {
          operationId: 'uploadAlbumArtwork',
          summary:
            'Upload a custom album cover image (Base64 data URL or SSRF-validated HTTPS URL) and lock coverArtPath against overwrites (admin only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Updated album with cached cover art' },
            '400': { description: 'Invalid image payload or URL' },
            '403': { description: 'Admin role required' },
            '404': { description: 'Album not found' },
          },
        },
      },
      '/api/v1/artists/{id}/artwork': {
        post: {
          operationId: 'uploadArtistArtwork',
          summary:
            'Upload a custom artist portrait image (Base64 data URL or SSRF-validated HTTPS URL) and lock imagePath against overwrites (admin only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Updated artist with cached portrait image' },
            '400': { description: 'Invalid image payload or URL' },
            '403': { description: 'Admin role required' },
            '404': { description: 'Artist not found' },
          },
        },
      },
      '/api/v1/admin/metadata/search': {
        post: {
          operationId: 'searchOnlineMetadata',
          summary:
            'Search MusicBrainz and Cover Art Archive for album, artist or track metadata candidates; a track search returns the releases the recording appeared on (admin only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '200': { description: 'Matching online metadata candidates' },
            '400': { description: 'Invalid search query' },
            '403': { description: 'Admin role required' },
            '502': { description: 'MusicBrainz did not answer (track search)' },
          },
        },
      },
      '/api/v1/admin/inspector': {
        get: {
          operationId: 'getLibraryInspector',
          summary:
            'Inspect library quality: missing cover albums, fake-lossless suspects, unmatched tracks, and duplicate track groups (admin only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '200': { description: 'Library quality inspection report' },
            '403': { description: 'Admin role required' },
          },
        },
      },
      '/api/v1/tracks/{id}/download': {
        get: {
          operationId: 'downloadTrackFile',
          summary:
            'Download the original audio file directly to the user device (Content-Disposition: attachment with RFC 5987 UTF-8 filename)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Original audio file attachment stream' },
            '403': { description: 'Library access denied' },
            '404': { description: 'Track or file not found' },
          },
        },
      },
      '/api/v1/albums/{id}/download': {
        get: {
          operationId: 'downloadAlbumZip',
          summary:
            'Download all tracks of an album as a streaming STORE ZIP archive directly to the user device (max 200 files / 4 GB)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Streaming ZIP archive attachment' },
            '403': { description: 'Library access denied' },
            '404': { description: 'Album not found' },
          },
        },
      },
      '/api/v1/playlists/{id}/download': {
        get: {
          operationId: 'downloadPlaylistZip',
          summary:
            'Download all tracks of a playlist as a streaming STORE ZIP archive directly to the user device (max 200 files / 4 GB)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Streaming ZIP archive attachment' },
            '403': { description: 'Playlist or library access denied' },
            '404': { description: 'Playlist not found' },
          },
        },
      },
      '/api/v1/radio-stations': {
        get: {
          operationId: 'listRadioStations',
          summary:
            'List saved Internet Radio stations with optional favorite, genre, codec, and search filters',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            { name: 'favoriteOnly', in: 'query', schema: { type: 'boolean' } },
            { name: 'genre', in: 'query', schema: { type: 'string' } },
            {
              name: 'codec',
              in: 'query',
              schema: { $ref: '#/components/schemas/RadioStreamCodec' },
            },
            { name: 'q', in: 'query', schema: { type: 'string' } },
            {
              name: 'limit',
              in: 'query',
              schema: {
                type: 'integer',
                minimum: 1,
                maximum: 500,
                default: 200,
              },
            },
            {
              name: 'offset',
              in: 'query',
              schema: { type: 'integer', minimum: 0, default: 0 },
            },
          ],
          responses: {
            '200': {
              description: 'Saved Internet Radio stations list',
              content: {
                'application/json': {
                  schema: {
                    $ref: '#/components/schemas/InternetRadioStationsListResponse',
                  },
                },
              },
            },
          },
        },
        post: {
          operationId: 'createRadioStation',
          summary:
            'Save an SSRF-validated Internet Radio station (also published in UPnP/DLNA 7. Internet-Radio)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  $ref: '#/components/schemas/CreateInternetRadioStationRequest',
                },
              },
            },
          },
          responses: {
            '201': { description: 'Created Internet Radio station' },
            '400': { description: 'Invalid or restricted stream URL' },
          },
        },
      },
      '/api/v1/radio-stations/directory': {
        get: {
          operationId: 'searchRadioBrowserDirectory',
          summary:
            'Search the open Radio Browser community directory for direct live audio streams',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            { name: 'q', in: 'query', schema: { type: 'string' } },
            { name: 'tag', in: 'query', schema: { type: 'string' } },
            { name: 'countryCode', in: 'query', schema: { type: 'string' } },
            {
              name: 'codec',
              in: 'query',
              schema: { $ref: '#/components/schemas/RadioStreamCodec' },
            },
            {
              name: 'limit',
              in: 'query',
              schema: { type: 'integer', minimum: 1, maximum: 50, default: 25 },
            },
          ],
          responses: {
            '200': {
              description: 'Filtered directory stations from Radio Browser',
              content: {
                'application/json': {
                  schema: {
                    $ref: '#/components/schemas/RadioDirectorySearchResponse',
                  },
                },
              },
            },
            '502': { description: 'Radio Browser is unreachable' },
          },
        },
      },
      '/api/v1/radio-stations/{id}': {
        patch: {
          operationId: 'updateRadioStation',
          summary: 'Update a saved Internet Radio station or favorite status',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  $ref: '#/components/schemas/UpdateInternetRadioStationRequest',
                },
              },
            },
          },
          responses: {
            '200': { description: 'Updated Internet Radio station' },
            '400': { description: 'Invalid or restricted stream URL' },
            '404': { description: 'Radio station not found' },
          },
        },
        delete: {
          operationId: 'deleteRadioStation',
          summary: 'Delete a saved Internet Radio station',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Deleted radio station confirmation' },
            '404': { description: 'Radio station not found' },
          },
        },
      },
      '/api/v1/radio-stations/{id}/stream': {
        get: {
          operationId: 'streamInternetRadioStation',
          summary:
            'Stream a saved Internet Radio station through Sonora SSRF-safe live HTTP relay (supports HEAD probes)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': {
              description: 'Live Internet Radio audio stream or HEAD metadata',
            },
            '400': { description: 'Blocked stream address' },
            '502': { description: 'The station did not deliver a stream' },
            '404': { description: 'Radio station not found' },
            '429': { description: 'Maximum concurrent radio streams reached' },
          },
        },
        head: {
          operationId: 'headInternetRadioStationStream',
          summary:
            'Probe headers and content type for a saved Internet Radio station stream',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Radio stream metadata headers' },
            '404': { description: 'Radio station not found' },
          },
        },
      },
      '/api/admin/users/{id}/libraries': {
        get: {
          operationId: 'adminGetUserLibraries',
          summary: 'Inspect per-user library access permissions (admin only)',
          security: [{ sessionCookie: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'User library access policy' },
          },
        },
        put: {
          operationId: 'adminUpdateUserLibraries',
          summary:
            'Assign all or restricted library permissions to a non-admin user (admin only)',
          security: [{ sessionCookie: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Updated user library access policy' },
          },
        },
      },
      '/api/v1/admin/webhooks': {
        get: {
          operationId: 'adminListWebhooks',
          summary: 'List configured outbound webhooks (admin only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '200': { description: 'Webhooks list' },
          },
        },
        post: {
          operationId: 'adminCreateWebhook',
          summary: 'Create an SSRF-validated outbound webhook (admin only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '201': { description: 'Created webhook' },
          },
        },
      },
      '/api/v1/admin/webhooks/{id}': {
        patch: {
          operationId: 'adminUpdateWebhook',
          summary: 'Update an outbound webhook (admin only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Updated webhook' },
          },
        },
        delete: {
          operationId: 'adminDeleteWebhook',
          summary: 'Delete an outbound webhook (admin only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Deleted status' },
          },
        },
      },
      '/api/v1/admin/scans': {
        get: {
          operationId: 'adminListScanRuns',
          summary: 'List scan runs across libraries (admin only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '200': {
              description:
                'Scan runs, active progress, and library sync status',
            },
          },
        },
      },
      '/api/v1/admin/scans/{id}': {
        get: {
          operationId: 'adminGetScanRunById',
          summary: 'Get scan run status and errors by ID (admin only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'id',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Scan run detail' },
          },
        },
      },
      '/api/v1/admin/settings': {
        get: {
          operationId: 'adminListSettings',
          summary: 'List server settings (admin only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '200': { description: 'Settings list' },
          },
        },
      },
      '/api/v1/admin/settings/{key}': {
        put: {
          operationId: 'adminSetSetting',
          summary: 'Upsert a server setting (admin only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'key',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Updated setting' },
          },
        },
      },
      '/api/v1/lan-https': {
        get: {
          operationId: 'getLanHttps',
          summary:
            'Port of the encrypted home network address, or null while it is off',
          responses: {
            '200': { description: 'Port or null' },
          },
        },
      },
      '/api/v1/lan-https/certificate': {
        get: {
          operationId: 'getLanHttpsCertificate',
          summary:
            'Certificate of the home authority, to be trusted on own devices',
          responses: {
            '200': {
              description: 'DER certificate',
              content: { 'application/x-x509-ca-cert': {} },
            },
            '404': { description: 'Never switched on' },
          },
        },
      },
      '/api/v1/admin/lan-https': {
        get: {
          operationId: 'adminGetLanHttps',
          summary: 'Status of the encrypted home network address (admin only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '200': { description: 'Availability, port and covered addresses' },
          },
        },
        put: {
          operationId: 'adminSetLanHttps',
          summary:
            'Switch the encrypted home network address on or off (admin only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['enabled'],
                  properties: { enabled: { type: 'boolean' } },
                },
              },
            },
          },
          responses: {
            '200': { description: 'Updated status' },
            '502': { description: 'Port in use' },
          },
        },
      },
      '/api/v1/admin/analysis/status': {
        get: {
          operationId: 'adminGetAnalysisStatus',
          summary:
            'Get background audio feature analysis status, counts and progress of the current run (admin only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '200': { description: 'Analysis status' },
          },
        },
      },
      '/api/v1/admin/analysis/start': {
        post: {
          operationId: 'adminStartAnalysis',
          summary:
            'Start or resume background audio feature analysis (admin only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '200': { description: 'Analysis completed synchronously' },
            '202': { description: 'Analysis started or resumed' },
          },
        },
      },
      '/api/v1/admin/analysis/pause': {
        post: {
          operationId: 'adminPauseAnalysis',
          summary: 'Pause background audio feature analysis (admin only)',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          responses: {
            '200': { description: 'Analysis paused' },
          },
        },
      },
      '/api/stream/{trackId}': {
        get: {
          operationId: 'streamTrackAudio',
          summary:
            'Stream track audio with HTTP Range (206) and optional ffmpeg transcoding',
          security: [{ sessionCookie: [] }, { bearerApiKey: [] }],
          parameters: [
            {
              name: 'trackId',
              in: 'path',
              required: true,
              schema: { type: 'string' },
            },
            {
              name: 'format',
              in: 'query',
              schema: {
                type: 'string',
                enum: ['raw', 'flac', 'hires', 'opus', 'mp3', 'aac'],
                default: 'raw',
              },
            },
            {
              name: 'maxBitrate',
              in: 'query',
              schema: {
                type: 'integer',
                minimum: 32,
                maximum: 9216,
              },
            },
            {
              name: 'download',
              in: 'query',
              schema: { type: 'boolean', default: false },
            },
            {
              name: 'apiKey',
              in: 'query',
              schema: { type: 'string' },
            },
          ],
          responses: {
            '200': { description: 'Full audio stream' },
            '206': { description: 'Partial content byte range' },
            '304': { description: 'Not Modified' },
            '416': { description: 'Range Not Satisfiable' },
          },
        },
      },
    },
  };
}
