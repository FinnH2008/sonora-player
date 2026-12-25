import { z } from 'zod';
import type { Track } from './domain.js';

export const UpnpRendererProfileSchema = z.enum([
  'devialet-phantom',
  'teufel-radio',
  'yamaha-avr',
  'wiim-streamer',
  'denon-heos',
  'sonos-speaker',
  'generic-hifi',
]);
export type UpnpRendererProfile = z.infer<typeof UpnpRendererProfileSchema>;

export const UpnpRendererTransportStateSchema = z.enum([
  'PLAYING',
  'PAUSED_PLAYBACK',
  'STOPPED',
  'TRANSITIONING',
  'NO_MEDIA_PRESENT',
  'UNKNOWN',
]);
export type UpnpRendererTransportState = z.infer<
  typeof UpnpRendererTransportStateSchema
>;

export const UpnpRendererDeviceSchema = z.object({
  id: z.string().min(1),
  udn: z.string().min(1),
  friendlyName: z.string().min(1),
  manufacturer: z.string().nullable(),
  modelName: z.string().nullable(),
  modelDescription: z.string().nullable(),
  modelNumber: z.string().nullable(),
  ipAddress: z.string().min(1),
  profile: UpnpRendererProfileSchema,
  profileLabel: z.string().min(1),
  supportsVolume: z.boolean(),
  supportsMute: z.boolean(),
  supportsSeek: z.boolean(),
  iconUrl: z.string().nullable(),
  lastSeenAt: z.string(),
});
export type UpnpRendererDevice = z.infer<typeof UpnpRendererDeviceSchema>;

export const UpnpRenderersListResponseSchema = z.object({
  renderers: z.array(UpnpRendererDeviceSchema),
  lastScanAt: z.string().nullable(),
});
export type UpnpRenderersListResponse = z.infer<
  typeof UpnpRenderersListResponseSchema
>;

export const UpnpRepeatModeSchema = z.enum(['off', 'all', 'one']);
export type UpnpRepeatMode = z.infer<typeof UpnpRepeatModeSchema>;

export const UpnpSleepModeSchema = z.enum(['off', 'timed', 'end-of-track']);
export type UpnpSleepMode = z.infer<typeof UpnpSleepModeSchema>;

/** Most titles one renderer queue can hold. */
export const MAX_UPNP_QUEUE_TRACKS = 500;

export const UpnpRendererStatusSchema = z.object({
  rendererId: z.string().min(1),
  transportState: UpnpRendererTransportStateSchema,
  volume: z.number().int().min(0).max(100).nullable(),
  muted: z.boolean().nullable(),
  positionSec: z.number().int().min(0),
  durationSec: z.number().int().min(0),
  currentTitle: z.string().nullable(),
  currentArtist: z.string().nullable(),
  currentAlbum: z.string().nullable(),
  currentArtUrl: z.string().nullable(),
  currentUri: z.string().nullable(),
  /** Position in the Sonora queue that this renderer plays (null = no Sonora queue). */
  queueIndex: z.number().int().min(0).nullable(),
  /** Number of titles in that queue (0 = no Sonora queue). */
  queueLength: z.number().int().min(0),
  /** Changes whenever the titles of that queue change (null = no Sonora queue). */
  queueRevision: z.string().nullable(),
  /** Title Sonora starts after this one (null = the queue ends). */
  queueNextIndex: z.number().int().min(0).nullable(),
  /** The last title of the queue ran out. */
  queueEnded: z.boolean(),
  repeat: UpnpRepeatModeSchema,
  shuffle: z.boolean(),
  /** Internet radio station this renderer plays through Sonora. */
  radioStationId: z.string().nullable(),
  sleepMode: UpnpSleepModeSchema,
  sleepRemainingSec: z.number().int().min(0).nullable(),
  updatedAt: z.string(),
});
export type UpnpRendererStatus = z.infer<typeof UpnpRendererStatusSchema>;

export const UpnpCastRequestSchema = z
  .object({
    trackId: z.string().min(1).optional(),
    radioStationId: z.string().min(1).optional(),
    autoPlay: z.boolean().optional().default(true),
  })
  .refine(
    (data) => Boolean(data.trackId) !== Boolean(data.radioStationId),
    'Entweder trackId oder radioStationId muss angegeben werden',
  );
export type UpnpCastRequest = z.infer<typeof UpnpCastRequestSchema>;

const UpnpQueueTrackIdsSchema = z
  .array(z.string().min(1))
  .min(1)
  .max(MAX_UPNP_QUEUE_TRACKS);

export const UpnpCastQueueRequestSchema = z.object({
  trackIds: UpnpQueueTrackIdsSchema,
  startIndex: z.number().int().min(0).optional().default(0),
  autoPlay: z.boolean().optional().default(true),
  /** Where the first title starts, for music that moves over mid-song. */
  positionSec: z.number().min(0).max(86_400).optional().default(0),
  repeat: UpnpRepeatModeSchema.optional().default('off'),
  shuffle: z.boolean().optional().default(false),
});
export type UpnpCastQueueRequest = z.input<typeof UpnpCastQueueRequestSchema>;

/** Replaces the titles around the running one without interrupting it. */
export const UpnpUpdateQueueRequestSchema = z.object({
  trackIds: UpnpQueueTrackIdsSchema,
  currentIndex: z.number().int().min(0),
  repeat: UpnpRepeatModeSchema,
  shuffle: z.boolean(),
});
export type UpnpUpdateQueueRequest = z.infer<
  typeof UpnpUpdateQueueRequestSchema
>;

export interface UpnpRendererQueueResponse {
  revision: string;
  /** null when the running title is hidden from this user. */
  currentIndex: number | null;
  tracks: Track[];
}

export const UpnpRegisterRendererRequestSchema = z.object({
  descriptionUrl: z.string().url().max(512),
});
export type UpnpRegisterRendererRequest = z.infer<
  typeof UpnpRegisterRendererRequestSchema
>;

export const UpnpCommandRequestSchema = z.discriminatedUnion('command', [
  z.object({ command: z.literal('play') }),
  z.object({ command: z.literal('pause') }),
  z.object({ command: z.literal('stop') }),
  z.object({ command: z.literal('next') }),
  z.object({ command: z.literal('previous') }),
  z.object({
    command: z.literal('seek'),
    positionSec: z.number().min(0).max(86_400),
  }),
  z.object({
    command: z.literal('volume'),
    volume: z.number().int().min(0).max(100),
  }),
  z.object({
    command: z.literal('mute'),
    muted: z.boolean(),
  }),
  z.object({ command: z.literal('jump'), index: z.number().int().min(0) }),
  z.object({
    command: z.literal('mode'),
    repeat: UpnpRepeatModeSchema,
    shuffle: z.boolean(),
  }),
  z.object({
    command: z.literal('sleep'),
    mode: UpnpSleepModeSchema,
    minutes: z.number().min(1).max(720).optional(),
  }),
  /** Stops the renderer and forgets its Sonora queue. */
  z.object({ command: z.literal('release') }),
]);
export type UpnpCommandRequest = z.infer<typeof UpnpCommandRequestSchema>;

export interface UpnpRendererFingerprintInput {
  manufacturer?: string | null | undefined;
  modelName?: string | null | undefined;
  modelDescription?: string | null | undefined;
  modelNumber?: string | null | undefined;
  friendlyName?: string | null | undefined;
  serverHeader?: string | null | undefined;
}

const PROFILE_LABELS: Record<UpnpRendererProfile, string> = {
  'devialet-phantom': 'Devialet Phantom',
  'teufel-radio': 'Teufel Radio',
  'yamaha-avr': 'Yamaha Receiver',
  'wiim-streamer': 'WiiM Streamer',
  'denon-heos': 'Denon / Marantz HEOS',
  'sonos-speaker': 'Sonos',
  'generic-hifi': 'UPnP Hi-Fi Renderer',
};

export function getUpnpRendererProfileLabel(
  profile: UpnpRendererProfile,
): string {
  return PROFILE_LABELS[profile];
}

/**
 * Classifies a UPnP MediaRenderer into a bespoke hardware UI profile based on
 * its device.xml manufacturer, model, friendlyName, and HTTP SERVER header.
 */
export function classifyUpnpRendererProfile(
  input: UpnpRendererFingerprintInput,
): UpnpRendererProfile {
  const combined = [
    input.manufacturer,
    input.modelName,
    input.modelDescription,
    input.modelNumber,
    input.friendlyName,
    input.serverHeader,
  ]
    .filter(
      (part): part is string => typeof part === 'string' && part.length > 0,
    )
    .join(' ')
    .toLowerCase();

  if (
    /\bdevialet\b/.test(combined) ||
    /\bphantom\b/.test(combined) ||
    /\bdos\s*2\b/.test(combined)
  ) {
    return 'devialet-phantom';
  }

  if (
    /\bteufel\b/.test(combined) ||
    /\braumfeld\b/.test(combined) ||
    /\b3sixty\b/.test(combined) ||
    /\bradio\s+one\b/.test(combined) ||
    /\bboomster\b/.test(combined)
  ) {
    return 'teufel-radio';
  }

  if (
    /\byamaha\b/.test(combined) ||
    /\bmusiccast\b/.test(combined) ||
    /\baventage\b/.test(combined) ||
    /\b(?:rx-[vas]|r-n|wx[ca]-|htr-|cx-a|tsr-)\d/i.test(combined)
  ) {
    return 'yamaha-avr';
  }

  if (/\bwiim\b/.test(combined) || /\blinkplay\b/.test(combined)) {
    return 'wiim-streamer';
  }

  if (
    /\bdenon\b/.test(combined) ||
    /\bmarantz\b/.test(combined) ||
    /\bheos\b/.test(combined) ||
    /\bavr-[xs]\d/i.test(combined)
  ) {
    return 'denon-heos';
  }

  if (/\bsonos\b/.test(combined) || /\bplay:(?:1|3|5)\b/.test(combined)) {
    return 'sonos-speaker';
  }

  return 'generic-hifi';
}
