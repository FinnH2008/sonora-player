import { z } from 'zod';
import { ConfigError } from './errors.js';

export const AUDIO_PRESET_SCHEMA_VERSION = 1 as const;

export const BuiltInAudioPresetIdSchema = z.enum([
  'off',
  'slowed-reverb',
  'nightcore',
  'lofi',
  '8d-audio',
  'bass-boost',
  'vaporwave',
  'underwater',
  'telephone-radio',
  'concert-hall',
  'mono-karaoke',
  'manual-speed-pitch',
]);
export type BuiltInAudioPresetId = z.infer<typeof BuiltInAudioPresetIdSchema>;

export const AudioPresetParameterSpecSchema = z.object({
  key: z.string().min(1),
  label: z.string().min(1),
  unit: z.string(),
  min: z.number(),
  max: z.number(),
  step: z.number().positive(),
  defaultValue: z.number(),
  description: z.string().optional(),
});
export type AudioPresetParameterSpec = z.infer<
  typeof AudioPresetParameterSpecSchema
>;

export const AudioEffectPresetDefinitionSchema = z.object({
  version: z.literal(AUDIO_PRESET_SCHEMA_VERSION),
  presetId: BuiltInAudioPresetIdSchema,
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(240),
  preservesPitch: z.boolean(),
  requiresHeadphonesHint: z.boolean().default(false),
  approximateLabel: z.string().nullable().default(null),
  makeupGainDb: z.number().min(-12).max(12).default(0),
  parameters: z.record(z.string(), z.number()),
});
export type AudioEffectPresetDefinition = z.infer<
  typeof AudioEffectPresetDefinitionSchema
>;

export interface BuiltInAudioPresetCatalogEntry {
  presetId: BuiltInAudioPresetId;
  name: string;
  shortLabel: string;
  description: string;
  preservesPitch: boolean;
  requiresHeadphonesHint: boolean;
  approximateLabel: string | null;
  makeupGainDb: number;
  parameterSpecs: readonly AudioPresetParameterSpec[];
  defaultDefinition: AudioEffectPresetDefinition;
}

function buildCatalogEntry(config: {
  presetId: BuiltInAudioPresetId;
  name: string;
  shortLabel: string;
  description: string;
  preservesPitch: boolean;
  requiresHeadphonesHint?: boolean;
  approximateLabel?: string | null;
  makeupGainDb?: number;
  parameterSpecs: readonly AudioPresetParameterSpec[];
}): BuiltInAudioPresetCatalogEntry {
  const defaultParams: Record<string, number> = {};
  for (const spec of config.parameterSpecs) {
    defaultParams[spec.key] = spec.defaultValue;
  }
  const requiresHeadphonesHint = config.requiresHeadphonesHint ?? false;
  const approximateLabel = config.approximateLabel ?? null;
  const makeupGainDb = config.makeupGainDb ?? 0;

  return {
    presetId: config.presetId,
    name: config.name,
    shortLabel: config.shortLabel,
    description: config.description,
    preservesPitch: config.preservesPitch,
    requiresHeadphonesHint,
    approximateLabel,
    makeupGainDb,
    parameterSpecs: config.parameterSpecs,
    defaultDefinition: {
      version: AUDIO_PRESET_SCHEMA_VERSION,
      presetId: config.presetId,
      name: config.name,
      description: config.description,
      preservesPitch: config.preservesPitch,
      requiresHeadphonesHint,
      approximateLabel,
      makeupGainDb,
      parameters: defaultParams,
    },
  };
}

export const BUILT_IN_AUDIO_PRESETS: readonly BuiltInAudioPresetCatalogEntry[] =
  [
    buildCatalogEntry({
      presetId: 'off',
      name: 'Direct Studio (Off)',
      shortLabel: 'Off',
      description:
        'Uncolored studio signal with ReplayGain loudness normalization and brickwall safety ceiling.',
      preservesPitch: true,
      makeupGainDb: 0,
      parameterSpecs: [],
    }),
    buildCatalogEntry({
      presetId: 'slowed-reverb',
      name: 'Slowed + Reverb',
      shortLabel: 'Slowed + Reverb',
      description:
        'Varispeed tape slowdown (pitch follows speed) into a lush generated convolution hall with warm high-frequency roll-off.',
      preservesPitch: false,
      makeupGainDb: -0.8,
      parameterSpecs: [
        {
          key: 'playbackRate',
          label: 'Tape Speed & Pitch',
          unit: 'x',
          min: 0.75,
          max: 0.95,
          step: 0.01,
          defaultValue: 0.84,
        },
        {
          key: 'wetMix',
          label: 'Reverb Wet/Dry Mix',
          unit: '%',
          min: 0,
          max: 1,
          step: 0.02,
          defaultValue: 0.38,
        },
        {
          key: 'reverbDecaySec',
          label: 'Impulse Decay',
          unit: 's',
          min: 1.0,
          max: 6.0,
          step: 0.2,
          defaultValue: 3.2,
        },
        {
          key: 'lowpassHz',
          label: 'High-Frequency Roll-Off',
          unit: 'Hz',
          min: 1500,
          max: 12000,
          step: 100,
          defaultValue: 5200,
        },
      ],
    }),
    buildCatalogEntry({
      presetId: 'nightcore',
      name: 'Nightcore',
      shortLabel: 'Nightcore',
      description:
        'Accelerated varispeed playback (1.10x–1.35x) with natural upward pitch shift and crisp air shelf.',
      preservesPitch: false,
      makeupGainDb: -0.5,
      parameterSpecs: [
        {
          key: 'playbackRate',
          label: 'Speed & Pitch Ratio',
          unit: 'x',
          min: 1.1,
          max: 1.35,
          step: 0.01,
          defaultValue: 1.22,
        },
        {
          key: 'highShelfGainDb',
          label: 'Air Presence Trim',
          unit: 'dB',
          min: -3,
          max: 6,
          step: 0.5,
          defaultValue: 1.5,
        },
      ],
    }),
    buildCatalogEntry({
      presetId: 'lofi',
      name: 'Lo-Fi Cassette',
      shortLabel: 'Lo-Fi',
      description:
        'Band-limited 3–5 kHz response, AudioWorklet bit-crush & decimation, LFO tape wow/flutter, soft WaveShaper saturation, vinyl crackle, and narrowed stereo.',
      preservesPitch: true,
      makeupGainDb: 2.5,
      parameterSpecs: [
        {
          key: 'lowpassHz',
          label: 'Low-Pass Cutoff',
          unit: 'Hz',
          min: 2200,
          max: 6000,
          step: 100,
          defaultValue: 3800,
        },
        {
          key: 'highpassHz',
          label: 'High-Pass Cutoff',
          unit: 'Hz',
          min: 80,
          max: 600,
          step: 10,
          defaultValue: 180,
        },
        {
          key: 'bitDepth',
          label: 'Bit Depth (AudioWorklet)',
          unit: 'bit',
          min: 6,
          max: 16,
          step: 1,
          defaultValue: 11,
        },
        {
          key: 'downsampleFactor',
          label: 'Sample Rate Reduction',
          unit: 'x',
          min: 1,
          max: 12,
          step: 1,
          defaultValue: 4,
        },
        {
          key: 'wowDepthMs',
          label: 'Tape Wow & Flutter Depth',
          unit: 'ms',
          min: 0,
          max: 6,
          step: 0.2,
          defaultValue: 1.8,
        },
        {
          key: 'wowRateHz',
          label: 'Wow LFO Rate',
          unit: 'Hz',
          min: 0.2,
          max: 3.0,
          step: 0.1,
          defaultValue: 0.85,
        },
        {
          key: 'drive',
          label: 'Soft Tape Saturation',
          unit: '%',
          min: 0,
          max: 1,
          step: 0.05,
          defaultValue: 0.32,
        },
        {
          key: 'crackleLevel',
          label: 'Vinyl Crackle Level',
          unit: '%',
          min: 0,
          max: 0.25,
          step: 0.01,
          defaultValue: 0.08,
        },
        {
          key: 'stereoWidth',
          label: 'Stereo Width',
          unit: '%',
          min: 0,
          max: 1,
          step: 0.05,
          defaultValue: 0.55,
        },
      ],
    }),
    buildCatalogEntry({
      presetId: '8d-audio',
      name: '8D Spatial Audio',
      shortLabel: '8D Audio',
      description:
        'Slow LFO-modulated binaural stereo orbit with subtle acoustic room reflection.',
      preservesPitch: true,
      requiresHeadphonesHint: true,
      makeupGainDb: -0.6,
      parameterSpecs: [
        {
          key: 'rotationHz',
          label: 'Orbit Rotation Speed',
          unit: 'Hz',
          min: 0.03,
          max: 0.5,
          step: 0.01,
          defaultValue: 0.12,
        },
        {
          key: 'panDepth',
          label: 'Spatial Pan Depth',
          unit: '%',
          min: 0,
          max: 1,
          step: 0.05,
          defaultValue: 0.88,
        },
        {
          key: 'wetMix',
          label: 'Room Reverb Mix',
          unit: '%',
          min: 0,
          max: 0.6,
          step: 0.02,
          defaultValue: 0.22,
        },
      ],
    }),
    buildCatalogEntry({
      presetId: 'bass-boost',
      name: 'Bass Boost',
      shortLabel: 'Bass Boost',
      description:
        'Warm low-shelf sub-bass reinforcement paired with gentle glue compression and peak limiting.',
      preservesPitch: true,
      makeupGainDb: -2.2,
      parameterSpecs: [
        {
          key: 'lowShelfHz',
          label: 'Low-Shelf Frequency',
          unit: 'Hz',
          min: 40,
          max: 200,
          step: 5,
          defaultValue: 85,
        },
        {
          key: 'lowShelfGainDb',
          label: 'Bass Boost Gain',
          unit: 'dB',
          min: 0,
          max: 12,
          step: 0.5,
          defaultValue: 6.5,
        },
        {
          key: 'thresholdDb',
          label: 'Compressor Threshold',
          unit: 'dB',
          min: -36,
          max: -6,
          step: 1,
          defaultValue: -18,
        },
        {
          key: 'ratio',
          label: 'Compressor Ratio',
          unit: ':1',
          min: 1.5,
          max: 8,
          step: 0.5,
          defaultValue: 3.5,
        },
      ],
    }),
    buildCatalogEntry({
      presetId: 'vaporwave',
      name: 'Vaporwave Mallsoft',
      shortLabel: 'Vaporwave',
      description:
        'Slowed pitch-locked playback with stereo modulated chorus and warm analog low-pass filtering.',
      preservesPitch: false,
      makeupGainDb: -1.0,
      parameterSpecs: [
        {
          key: 'playbackRate',
          label: 'Tape Speed & Pitch',
          unit: 'x',
          min: 0.7,
          max: 0.95,
          step: 0.01,
          defaultValue: 0.8,
        },
        {
          key: 'chorusRateHz',
          label: 'Chorus LFO Rate',
          unit: 'Hz',
          min: 0.2,
          max: 3.0,
          step: 0.1,
          defaultValue: 0.9,
        },
        {
          key: 'chorusDepthMs',
          label: 'Chorus Detune Depth',
          unit: 'ms',
          min: 1.0,
          max: 12.0,
          step: 0.5,
          defaultValue: 4.5,
        },
        {
          key: 'chorusMix',
          label: 'Chorus Wet Mix',
          unit: '%',
          min: 0,
          max: 0.7,
          step: 0.05,
          defaultValue: 0.35,
        },
        {
          key: 'lowpassHz',
          label: 'Warm Low-Pass Cutoff',
          unit: 'Hz',
          min: 1800,
          max: 9000,
          step: 100,
          defaultValue: 4200,
        },
      ],
    }),
    buildCatalogEntry({
      presetId: 'underwater',
      name: 'Underwater Submerged',
      shortLabel: 'Underwater',
      description:
        'Deep low-pass filter swept by a slow oceanic LFO with submerged convolution ambience.',
      preservesPitch: true,
      makeupGainDb: 1.2,
      parameterSpecs: [
        {
          key: 'lowpassHz',
          label: 'Submerged Low-Pass',
          unit: 'Hz',
          min: 200,
          max: 1200,
          step: 20,
          defaultValue: 480,
        },
        {
          key: 'lfoRateHz',
          label: 'Filter Sweep LFO Rate',
          unit: 'Hz',
          min: 0.05,
          max: 1.5,
          step: 0.05,
          defaultValue: 0.25,
        },
        {
          key: 'lfoDepthHz',
          label: 'Filter Sweep Depth',
          unit: 'Hz',
          min: 0,
          max: 600,
          step: 20,
          defaultValue: 220,
        },
        {
          key: 'wetMix',
          label: 'Submerged Reverb Mix',
          unit: '%',
          min: 0,
          max: 0.8,
          step: 0.05,
          defaultValue: 0.35,
        },
      ],
    }),
    buildCatalogEntry({
      presetId: 'telephone-radio',
      name: 'Telephone / AM Radio',
      shortLabel: 'Telephone / Radio',
      description:
        'Tight voice-band high-pass and low-pass filtering with asymmetrical transistor saturation.',
      preservesPitch: true,
      makeupGainDb: 1.2,
      parameterSpecs: [
        {
          key: 'highpassHz',
          label: 'Band-Limit High-Pass',
          unit: 'Hz',
          min: 300,
          max: 900,
          step: 25,
          defaultValue: 450,
        },
        {
          key: 'lowpassHz',
          label: 'Band-Limit Low-Pass',
          unit: 'Hz',
          min: 2000,
          max: 4500,
          step: 100,
          defaultValue: 2900,
        },
        {
          key: 'drive',
          label: 'Radio Tube/Diode Drive',
          unit: '%',
          min: 0.1,
          max: 1.0,
          step: 0.05,
          defaultValue: 0.48,
        },
      ],
    }),
    buildCatalogEntry({
      presetId: 'concert-hall',
      name: 'Concert Hall / Cathedral',
      shortLabel: 'Concert Hall',
      description:
        'Large procedural stereo impulse response with configurable pre-delay, acoustic decay, and air absorption.',
      preservesPitch: true,
      makeupGainDb: -1.2,
      parameterSpecs: [
        {
          key: 'reverbDecaySec',
          label: 'Cathedral Decay Time',
          unit: 's',
          min: 2.0,
          max: 8.0,
          step: 0.2,
          defaultValue: 4.8,
        },
        {
          key: 'dampingHz',
          label: 'High-Frequency Damping',
          unit: 'Hz',
          min: 2000,
          max: 12000,
          step: 250,
          defaultValue: 5500,
        },
        {
          key: 'preDelayMs',
          label: 'Acoustic Pre-Delay',
          unit: 'ms',
          min: 0,
          max: 80,
          step: 2,
          defaultValue: 28,
        },
        {
          key: 'wetMix',
          label: 'Hall Wet/Dry Mix',
          unit: '%',
          min: 0.1,
          max: 0.85,
          step: 0.05,
          defaultValue: 0.42,
        },
      ],
    }),
    buildCatalogEntry({
      presetId: 'mono-karaoke',
      name: 'Mono & Karaoke-lite',
      shortLabel: 'Mono / Karaoke-lite',
      description:
        'Switchable mono fold-down or approximate center-channel vocal attenuation with low-bass mono anchor.',
      preservesPitch: true,
      approximateLabel:
        'Approximate: Karaoke-lite attenuates center-panned vocals via Mid/Side phase cancellation while preserving sub-bass.',
      makeupGainDb: 0.5,
      parameterSpecs: [
        {
          key: 'vocalReduction',
          label: 'Center Vocal Reduction (0 = Mono)',
          unit: '%',
          min: 0,
          max: 1,
          step: 0.05,
          defaultValue: 0.75,
        },
        {
          key: 'bassAnchorHz',
          label: 'Low-Bass Mono Anchor',
          unit: 'Hz',
          min: 80,
          max: 220,
          step: 10,
          defaultValue: 140,
        },
      ],
    }),
    buildCatalogEntry({
      presetId: 'manual-speed-pitch',
      name: 'Free Speed & Pitch',
      shortLabel: 'Speed & Pitch',
      description:
        'Manual playback speed (0.50x–2.00x) and semitone pitch offset (-12 to +12 st) with optional varispeed lock.',
      preservesPitch: true,
      makeupGainDb: 0,
      parameterSpecs: [
        {
          key: 'playbackRate',
          label: 'Playback Speed',
          unit: 'x',
          min: 0.5,
          max: 2.0,
          step: 0.01,
          defaultValue: 1.0,
        },
        {
          key: 'pitchSemitones',
          label: 'Pitch Shift',
          unit: 'st',
          min: -12,
          max: 12,
          step: 0.5,
          defaultValue: 0,
        },
        {
          key: 'lockPitchToSpeed',
          label: 'Varispeed Lock (1 = Pitch Follows Speed)',
          unit: '',
          min: 0,
          max: 1,
          step: 1,
          defaultValue: 0,
        },
      ],
    }),
  ];

const CATALOG_BY_ID = new Map<
  BuiltInAudioPresetId,
  BuiltInAudioPresetCatalogEntry
>(BUILT_IN_AUDIO_PRESETS.map((entry) => [entry.presetId, entry]));

export function getBuiltInAudioPresetEntry(
  presetId: BuiltInAudioPresetId,
): BuiltInAudioPresetCatalogEntry {
  const found = CATALOG_BY_ID.get(presetId);
  if (!found) {
    const fallback = CATALOG_BY_ID.get('off');
    if (!fallback) {
      throw new ConfigError('Built-in off preset is missing from catalog');
    }
    return fallback;
  }
  return found;
}

export function clampNumberToRange(
  value: number,
  min: number,
  max: number,
  fallback: number,
): number {
  if (!Number.isFinite(value)) {
    return fallback;
  }
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

/**
 * Clamps all parameters for a given built-in preset ID to their safe `[min, max]` ranges
 * and populates any missing parameters with their default values.
 */
export function clampPresetParameters(
  presetId: BuiltInAudioPresetId,
  rawParameters: Record<string, number> | undefined,
): Record<string, number> {
  const entry = getBuiltInAudioPresetEntry(presetId);
  const clamped: Record<string, number> = {};
  for (const spec of entry.parameterSpecs) {
    const candidate = rawParameters?.[spec.key];
    const rawVal =
      typeof candidate === 'number' ? candidate : spec.defaultValue;
    clamped[spec.key] = clampNumberToRange(
      rawVal,
      spec.min,
      spec.max,
      spec.defaultValue,
    );
  }
  return clamped;
}

/**
 * Normalizes and clamps an arbitrary preset definition into a valid, safe versioned definition.
 */
export function normalizeAudioPresetDefinition(
  input: Partial<AudioEffectPresetDefinition> & {
    presetId: BuiltInAudioPresetId;
  },
): AudioEffectPresetDefinition {
  const entry = getBuiltInAudioPresetEntry(input.presetId);
  const parameters = clampPresetParameters(input.presetId, input.parameters);

  let preservesPitch = entry.preservesPitch;
  if (input.presetId === 'manual-speed-pitch') {
    const lock = parameters['lockPitchToSpeed'] ?? 0;
    const semitones = parameters['pitchSemitones'] ?? 0;
    preservesPitch = lock < 0.5 && Math.abs(semitones) < 0.01;
  } else if (typeof input.preservesPitch === 'boolean') {
    preservesPitch = input.preservesPitch;
  }

  return {
    version: AUDIO_PRESET_SCHEMA_VERSION,
    presetId: entry.presetId,
    name: input.name?.trim() || entry.name,
    description: input.description?.trim() || entry.description,
    preservesPitch,
    requiresHeadphonesHint: entry.requiresHeadphonesHint,
    approximateLabel: entry.approximateLabel,
    makeupGainDb: clampNumberToRange(
      input.makeupGainDb ?? entry.makeupGainDb,
      -12,
      12,
      entry.makeupGainDb,
    ),
    parameters,
  };
}

export const CustomAudioPresetSchema = z.object({
  id: z.string().min(1),
  userId: z.string().min(1),
  name: z.string().trim().min(1).max(80),
  basePresetId: BuiltInAudioPresetIdSchema,
  definition: AudioEffectPresetDefinitionSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type CustomAudioPreset = z.infer<typeof CustomAudioPresetSchema>;

export const CreateCustomAudioPresetRequestSchema = z.object({
  name: z.string().trim().min(1).max(80),
  definition: AudioEffectPresetDefinitionSchema,
});
export type CreateCustomAudioPresetRequest = z.infer<
  typeof CreateCustomAudioPresetRequestSchema
>;

export const UpdateCustomAudioPresetRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    definition: AudioEffectPresetDefinitionSchema.optional(),
  })
  .refine(
    (val) => val.name !== undefined || val.definition !== undefined,
    'Es gibt nichts zu ändern.',
  );
export type UpdateCustomAudioPresetRequest = z.infer<
  typeof UpdateCustomAudioPresetRequestSchema
>;

export const AudioPresetsListResponseSchema = z.object({
  builtInPresets: z.array(AudioEffectPresetDefinitionSchema),
  customPresets: z.array(CustomAudioPresetSchema),
});
export type AudioPresetsListResponse = z.infer<
  typeof AudioPresetsListResponseSchema
>;

export const TEN_BAND_EQ_FREQUENCIES = [
  32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000,
] as const;

export const TenBandEqStateSchema = z.object({
  enabled: z.boolean(),
  preampDb: z.number().min(-12).max(12),
  bands: z.array(z.number().min(-12).max(12)).length(10),
});
export type TenBandEqState = z.infer<typeof TenBandEqStateSchema>;

export interface BuiltInTenBandEqPreset {
  id: string;
  label: string;
  preampDb: number;
  bands: readonly [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
}

export const BUILT_IN_TEN_BAND_EQ_PRESETS: readonly BuiltInTenBandEqPreset[] = [
  {
    id: 'flat',
    label: 'Neutral (Flat)',
    preampDb: 0,
    bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  {
    id: 'studio-reference',
    label: 'Studio-Referenz',
    preampDb: -0.5,
    bands: [1, 0.5, 0, -0.5, 0, 0.5, 1, 1.5, 1, 0.5],
  },
  {
    id: 'bass-punch',
    label: 'Bass-Fundament',
    preampDb: -2,
    bands: [5.5, 4.5, 3, 1.5, 0, -0.5, 0, 1, 1.5, 1],
  },
  {
    id: 'vocal-clarity',
    label: 'Stimmen-Klarheit',
    preampDb: -1,
    bands: [-2, -1.5, -0.5, 1, 2.5, 3.5, 3, 2, 0.5, 0],
  },
  {
    id: 'late-night',
    label: 'Nacht-Modus',
    preampDb: -1,
    bands: [3, 2.5, 1, 0, -1, -1, 0, 1.5, 2.5, 2],
  },
  {
    id: 'acoustic',
    label: 'Akustik & Warm',
    preampDb: -1,
    bands: [2.5, 2, 1.5, 0.5, 1, 1.5, 2, 2.5, 2, 1.5],
  },
  {
    id: 'electronic',
    label: 'Electronic / Club',
    preampDb: -2,
    bands: [4.5, 4, 1.5, 0, -1.5, 1, 1.5, 2.5, 4, 4.5],
  },
  {
    id: 'rock',
    label: 'Rock & Gitarre',
    preampDb: -1.5,
    bands: [3.5, 2.5, -1, -2, -1, 1.5, 3, 3.5, 3, 2.5],
  },
  {
    id: 'classical',
    label: 'Klassik & Orchester',
    preampDb: -0.5,
    bands: [2, 1.5, 0.5, 0, -0.5, 0, 1, 2, 2.5, 3],
  },
  {
    id: 'jazz',
    label: 'Jazz & Lounge',
    preampDb: -1,
    bands: [2.5, 2, 1, 1.5, -1, -1, 0, 1.5, 2.5, 3],
  },
];
