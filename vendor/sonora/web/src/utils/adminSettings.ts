import {
  DEFAULT_AI_LLM_MODEL,
  DEFAULT_AI_LLM_TIMEOUT_MS,
  type Setting,
} from '@sonora/core';

export type AdminTranscodeFormat = 'opus' | 'mp3' | 'raw';
export type AdminTranscodeBitrate = 256 | 320 | 512 | 1411 | 4608 | 9216;

export interface AdminSettingsFormValues {
  transcodeFormat: AdminTranscodeFormat;
  transcodeBitrate: AdminTranscodeBitrate;
  metadataLookup: boolean;
  preferEmbeddedArt: boolean;
  aiEnabled: boolean;
  aiBaseUrl: string;
  aiModel: string;
  aiTimeoutMs: number;
  scanWatcherEnabled: boolean;
  scanScheduleIntervalMinutes: number;
}

const VALID_FORMATS = new Set<AdminTranscodeFormat>(['opus', 'mp3', 'raw']);
const VALID_BITRATES = new Set<AdminTranscodeBitrate>([
  256, 320, 512, 1411, 4608, 9216,
]);

export const DEFAULT_ADMIN_SETTINGS_FORM: AdminSettingsFormValues = {
  transcodeFormat: 'raw',
  transcodeBitrate: 9216,
  metadataLookup: false,
  preferEmbeddedArt: true,
  aiEnabled: false,
  aiBaseUrl: 'http://127.0.0.1:11434/v1',
  aiModel: DEFAULT_AI_LLM_MODEL,
  aiTimeoutMs: DEFAULT_AI_LLM_TIMEOUT_MS,
  scanWatcherEnabled: true,
  scanScheduleIntervalMinutes: 0,
};

function parseBooleanSetting(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  return undefined;
}

function parseNumberSetting(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function isTranscodeFormat(value: unknown): value is AdminTranscodeFormat {
  return (
    typeof value === 'string' &&
    VALID_FORMATS.has(value as AdminTranscodeFormat)
  );
}

function isTranscodeBitrate(value: unknown): value is AdminTranscodeBitrate {
  return (
    typeof value === 'number' &&
    VALID_BITRATES.has(value as AdminTranscodeBitrate)
  );
}

/**
 * Hydrates persisted SQLite admin settings into typed form defaults without
 * overriding unspecified fields.
 */
export function extractAdminSettingsDefaults(
  settings: ReadonlyArray<Setting>,
): AdminSettingsFormValues {
  const byKey = new Map<string, unknown>();
  for (const entry of settings) {
    byKey.set(entry.key, entry.value);
  }

  const rawFormat = byKey.get('transcode.default_format');
  const rawBitrate = parseNumberSetting(
    byKey.get('transcode.default_bitrate_kbps'),
  );
  const rawLookup = parseBooleanSetting(byKey.get('metadata.lookup_enabled'));
  const rawEmbeddedArt = parseBooleanSetting(
    byKey.get('metadata.prefer_embedded_art'),
  );
  const rawAiEnabled = parseBooleanSetting(byKey.get('ai.enabled'));
  const rawAiBaseUrl = byKey.get('ai.base_url');
  const rawAiModel = byKey.get('ai.model');
  const rawAiTimeout = parseNumberSetting(byKey.get('ai.timeout_ms'));
  const rawWatcherEnabled = parseBooleanSetting(
    byKey.get('scan.watcher_enabled'),
  );
  const rawScheduleMinutes = parseNumberSetting(
    byKey.get('scan.schedule_interval_minutes'),
  );

  return {
    transcodeFormat: isTranscodeFormat(rawFormat)
      ? rawFormat
      : DEFAULT_ADMIN_SETTINGS_FORM.transcodeFormat,
    transcodeBitrate:
      rawBitrate !== undefined && isTranscodeBitrate(rawBitrate)
        ? rawBitrate
        : DEFAULT_ADMIN_SETTINGS_FORM.transcodeBitrate,
    metadataLookup: rawLookup ?? DEFAULT_ADMIN_SETTINGS_FORM.metadataLookup,
    preferEmbeddedArt:
      rawEmbeddedArt ?? DEFAULT_ADMIN_SETTINGS_FORM.preferEmbeddedArt,
    aiEnabled: rawAiEnabled ?? DEFAULT_ADMIN_SETTINGS_FORM.aiEnabled,
    aiBaseUrl:
      typeof rawAiBaseUrl === 'string' && rawAiBaseUrl.trim().length > 0
        ? rawAiBaseUrl.trim()
        : DEFAULT_ADMIN_SETTINGS_FORM.aiBaseUrl,
    aiModel:
      typeof rawAiModel === 'string' && rawAiModel.trim().length > 0
        ? rawAiModel.trim()
        : DEFAULT_ADMIN_SETTINGS_FORM.aiModel,
    aiTimeoutMs:
      rawAiTimeout !== undefined
        ? Math.max(500, Math.min(120_000, Math.round(rawAiTimeout)))
        : DEFAULT_ADMIN_SETTINGS_FORM.aiTimeoutMs,
    scanWatcherEnabled:
      rawWatcherEnabled ?? DEFAULT_ADMIN_SETTINGS_FORM.scanWatcherEnabled,
    scanScheduleIntervalMinutes:
      rawScheduleMinutes !== undefined
        ? Math.max(0, Math.min(10080, Math.round(rawScheduleMinutes)))
        : DEFAULT_ADMIN_SETTINGS_FORM.scanScheduleIntervalMinutes,
  };
}
