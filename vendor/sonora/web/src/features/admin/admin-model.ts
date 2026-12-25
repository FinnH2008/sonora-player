import type {
  AdminAnalysisStatus,
  AuditLogEntry,
  EnrichmentStatusResponse,
  FsMountRoot,
  JobKind,
  JobProgress,
  Library,
} from '@sonora/core';
import type { ScanProgressDto } from '../../client.js';
import type {
  AdminTranscodeBitrate,
  AdminTranscodeFormat,
} from '../../utils/adminSettings.js';

const count = (value: number) => value.toLocaleString('de-DE');

export const titles = (value: number) => `${count(value)} Titel`;

/** Verständlicher Name für einen Speicherort, auch als Vorschlag. */
export function rootName(root: Pick<FsMountRoot, 'path' | 'source'>): string {
  if (root.source === 'media_root') return 'Musik';
  return root.path.split('/').filter(Boolean).pop() ?? root.path;
}

function share(done: number, total: number): number {
  return total > 0 ? Math.min(1, Math.max(0, done / total)) : 0;
}

export type MachineJob = 'empty' | 'scan' | 'details' | 'analysis' | 'idle';

/** Die Taste, deren Arbeit gerade läuft. */
export type MachineKey = 'scan' | 'covers' | 'tags' | 'analysis';

export interface MachineState {
  job: MachineJob;
  headline: string;
  detail: string;
  /** Anteil des Bandes auf der rechten Spule. */
  progress: number;
  /** `null`, solange sich noch nichts Ehrliches sagen lässt. */
  percent: number | null;
  key: MachineKey | null;
}

/** 100 gibt es erst, wenn wirklich alles fertig ist. */
export function percentOf(done: number, total: number): number | null {
  return total > 0 ? Math.min(99, Math.floor(share(done, total) * 100)) : null;
}

/** Stand beim Einlesen eines Ordners; `total` ist `null`, solange er zählt. */
export function scanCount(
  scan: Pick<
    ScanProgressDto,
    'filesScanned' | 'totalFilesDiscovered' | 'totalFilesExpected'
  >,
): { done: number; total: number | null } {
  const total =
    scan.totalFilesExpected === null
      ? 0
      : Math.max(scan.totalFilesExpected ?? 0, scan.totalFilesDiscovered);
  return { done: scan.filesScanned, total: total > 0 ? total : null };
}

/** „noch etwa 4 Minuten“, sobald das Tempo verlässlich ist. */
export function remainingTime(job: JobProgress): string | null {
  const open = job.total - job.done;
  if (job.done < 8 || job.elapsedMs < 8000 || open <= 0) return null;
  const seconds = ((job.elapsedMs / job.done) * open) / 1000;
  if (seconds < 50) return 'gleich fertig';
  const minutes = Math.round(seconds / 60);
  if (minutes <= 1) return 'noch etwa 1 Minute';
  if (minutes < 60) return `noch etwa ${count(minutes)} Minuten`;
  const hours = Math.round(minutes / 60);
  return `noch etwa ${count(hours)} ${hours === 1 ? 'Stunde' : 'Stunden'}`;
}

const JOBS: Readonly<
  Record<
    JobKind,
    { job: MachineJob; key: MachineKey | null; headline: string; unit: string }
  >
> = {
  new: {
    job: 'details',
    key: 'scan',
    headline: 'Liest Cover und Angaben',
    unit: 'Titeln',
  },
  covers: {
    job: 'details',
    key: 'covers',
    headline: 'Sucht fehlende Cover',
    unit: 'Titeln',
  },
  tags: {
    job: 'details',
    key: 'tags',
    headline: 'Liest alle Angaben neu',
    unit: 'Titeln',
  },
  albums: {
    job: 'details',
    key: 'tags',
    headline: 'Vergleicht Alben mit MusicBrainz',
    unit: 'Alben',
  },
  portraits: {
    job: 'details',
    key: 'covers',
    headline: 'Sucht Bilder der Künstler',
    unit: 'Künstlern',
  },
  analysis: {
    job: 'analysis',
    key: 'analysis',
    headline: 'Hört sich deine Musik an',
    unit: 'Titeln',
  },
};

function describeJob(
  progress: JobProgress,
  current: string | null,
): MachineState {
  const { done, total } = progress;
  const { job, key, headline, unit } = JOBS[progress.kind];
  const rest = remainingTime(progress);
  return {
    job,
    key,
    headline,
    detail: [
      `${count(done)} von ${count(total)} ${unit}`,
      ...(rest ? [rest] : current ? [`gerade „${current}“`] : []),
    ].join(', '),
    progress: share(done, total),
    percent: percentOf(done, total),
  };
}

/** Was der Server gerade tut, in einem Satz. Einlesen geht vor. */
export function describeMachine(input: {
  libraries: readonly Pick<Library, 'id' | 'name'>[];
  progress: Readonly<Record<string, ScanProgressDto>>;
  enrichment: EnrichmentStatusResponse | undefined;
  analysis: AdminAnalysisStatus | undefined;
  /** Wann zuletzt nachgesehen wurde, schon ausgeschrieben. */
  lastLook?: string | null;
  /** Gerade gedrückt; kleine Sammlungen sind sonst fertig, bevor man es sieht. */
  isLooking?: boolean;
}): MachineState {
  const { libraries, progress, enrichment, analysis } = input;
  if (libraries.length === 0) {
    return {
      job: 'empty',
      headline: 'Noch kein Band eingelegt',
      detail: 'Verbinde einen Musikordner, dann geht es los.',
      progress: 0,
      percent: null,
      key: null,
    };
  }
  const scan = Object.values(progress).find(
    (item) => item.status === 'running' || item.status === 'queued',
  );
  if (scan) {
    const name =
      libraries.find((library) => library.id === scan.libraryId)?.name ??
      'deine Musik';
    const { done, total } = scanCount(scan);
    return {
      job: 'scan',
      headline: `Liest „${name}“`,
      detail:
        total !== null
          ? `${count(done)} von ${count(total)} Dateien`
          : done > 0
            ? `${count(done)} Dateien gefunden, zählt noch`
            : 'Zählt die Dateien',
      progress: share(done, total ?? 0),
      percent: percentOf(done, total ?? 0),
      key: 'scan',
    };
  }
  if (input.isLooking) {
    return {
      job: 'scan',
      headline: 'Sieht nach neuer Musik',
      detail: 'Vergleicht die Ordner mit deiner Sammlung',
      progress: 0.5,
      percent: null,
      key: 'scan',
    };
  }
  const details =
    enrichment?.progress ??
    // Ältere Server melden nur, wie viele Titel insgesamt fertig sind.
    (enrichment?.running && enrichment.discoveredCount > 0
      ? {
          kind: 'new' as const,
          done: enrichment.enrichedCount,
          total: enrichment.enrichedCount + enrichment.discoveredCount,
          elapsedMs: 0,
        }
      : null);
  // Künstlerbilder laufen gemächlich nebenher; die Klanganalyse geht vor.
  if (details && details.kind !== 'portraits' && details.total > 0) {
    return describeJob(details, enrichment?.currentTrackTitle ?? null);
  }
  if (analysis?.running) {
    return describeJob(
      analysis.progress ?? {
        kind: 'analysis',
        done: analysis.analyzedTracks + analysis.failedTracks,
        total: analysis.totalTracks,
        elapsedMs: 0,
      },
      null,
    );
  }
  if (details && details.total > 0) return describeJob(details, null);
  const waiting = analysis?.enabled ? analysis.pendingTracks : 0;
  return {
    job: 'idle',
    headline: 'Alles eingelesen',
    detail:
      waiting > 0
        ? `${titles(waiting)} ${waiting === 1 ? 'wartet' : 'warten'} auf die Klanganalyse${analysis?.paused ? ' (pausiert)' : ''}`
        : input.lastLook
          ? `Zuletzt nachgesehen ${input.lastLook}`
          : 'Der Server hat gerade nichts zu tun.',
    progress: 1,
    percent: null,
    key: null,
  };
}

export interface QualityChoice {
  id: string;
  label: string;
  hint: string;
  format: AdminTranscodeFormat;
  kbps: AdminTranscodeBitrate;
}

/** Format und Bitrate gehören zusammen und werden zusammen gewählt. */
export const QUALITY_CHOICES: readonly QualityChoice[] = [
  {
    id: 'raw-9216',
    label: 'Original',
    hint: 'unverändert, bis 192 kHz',
    format: 'raw',
    kbps: 9216,
  },
  {
    id: 'raw-4608',
    label: 'Original bis 96 kHz',
    hint: 'verlustfrei, bis 4.608 kbit/s',
    format: 'raw',
    kbps: 4608,
  },
  {
    id: 'raw-1411',
    label: 'CD-Qualität',
    hint: 'verlustfrei, 1.411 kbit/s',
    format: 'raw',
    kbps: 1411,
  },
  {
    id: 'opus-512',
    label: 'Opus sehr hoch',
    hint: '512 kbit/s, spart viel Daten',
    format: 'opus',
    kbps: 512,
  },
  {
    id: 'mp3-320',
    label: 'MP3 hoch',
    hint: '320 kbit/s, läuft überall',
    format: 'mp3',
    kbps: 320,
  },
  {
    id: 'opus-256',
    label: 'Opus sparsam',
    hint: '256 kbit/s, für unterwegs',
    format: 'opus',
    kbps: 256,
  },
];

export function qualityId(
  format: AdminTranscodeFormat,
  kbps: AdminTranscodeBitrate,
): string {
  return `${format}-${String(kbps)}`;
}

/** Rohwert aus dem Textfeld: Wahrheitswerte und Zahlen werden erkannt. */
export function parseSettingValue(raw: string): unknown {
  const text = raw.trim();
  if (text === 'true') return true;
  if (text === 'false') return false;
  if (text.length > 0 && !Number.isNaN(Number(text))) return Number(text);
  return text;
}

export type LogTopic = 'music' | 'people' | 'access' | 'settings';

const SETTING_NAMES: Readonly<Record<string, string>> = {
  'transcode.default_format': 'das Übertragungsformat',
  'transcode.default_bitrate_kbps': 'die Übertragungsqualität',
  'metadata.lookup_enabled': 'die Online-Suche nach Covern',
  'metadata.prefer_embedded_art': 'die Wahl der Cover',
  'scan.watcher_enabled': 'die Ordnerüberwachung',
  'scan.schedule_interval_minutes': 'den Zeitplan fürs Einlesen',
  'ai.enabled': 'die KI-Playlists',
  'ai.base_url': 'die Adresse der KI',
  'ai.model': 'das KI-Modell',
  'ai.timeout_ms': 'die Wartezeit der KI',
  'ai.api_key': 'den Schlüssel der KI',
  'ai.thoroughness': 'die Gründlichkeit der KI',
  'ai.keep_awake': 'die Wachzeit der KI',
};

const named = (known: string, unknown: string, name: string | null) =>
  name ? `${known} ${name}` : unknown;

/** Übersetzt einen Protokolleintrag in einen Satz. */
export function describeLogEntry(
  entry: Pick<
    AuditLogEntry,
    'action' | 'actorUserId' | 'targetId' | 'metadata'
  >,
  nameById: ReadonlyMap<string, string>,
): { text: string; topic: LogTopic } {
  const actor = entry.actorUserId
    ? (nameById.get(entry.actorUserId) ?? 'Jemand')
    : 'Der Server';
  const read = (...keys: string[]): string | null => {
    for (const key of keys) {
      const value = entry.metadata[key];
      if (typeof value === 'string' && value.length > 0) return `„${value}“`;
    }
    return null;
  };
  const target = entry.targetId ? nameById.get(entry.targetId) : undefined;
  const person = read('username') ?? (target ? `„${target}“` : 'ein Konto');
  const say = (topic: LogTopic, text: string) => ({ topic, text });
  switch (entry.action) {
    case 'setup.admin_created':
      return say('people', 'Sonora wurde eingerichtet');
    case 'admin.user_created':
      return say('people', `${actor} hat das Konto ${person} angelegt`);
    case 'admin.user_updated':
      return say(
        'people',
        entry.metadata['isActive'] === false
          ? `${actor} hat ${person} gesperrt`
          : `${actor} hat das Konto ${person} geändert`,
      );
    case 'admin.user_library_access_updated':
      return say('people', `${actor} hat festgelegt, was ${person} hören darf`);
    case 'admin.invitation_created':
    case 'user.invited':
      return say('people', `${actor} hat eine Einladung erstellt`);
    case 'user.invite_redeemed':
      return say(
        'people',
        `${read('username') ?? actor} hat eine Einladung eingelöst`,
      );
    case 'auth.account_locked':
      return say(
        'access',
        `${target ? `„${target}“` : 'Ein Konto'} wurde nach zu vielen falschen Passwörtern vorübergehend gesperrt`,
      );
    case 'apikey.created':
      return say(
        'access',
        `${actor} hat ${named('den Schlüssel', 'einen Schlüssel', read('label'))} angelegt`,
      );
    case 'apikey.revoked':
    case 'admin.apikey_revoked':
      return say(
        'access',
        `${actor} hat ${named('den Schlüssel', 'einen Schlüssel', read('label'))} gesperrt`,
      );
    case 'subsonic_app_password.created':
      return say('access', `${actor} hat ein App-Passwort erzeugt`);
    case 'subsonic_app_password.revoked':
      return say('access', `${actor} hat das App-Passwort gelöscht`);
    case 'admin.library_created':
      return say(
        'music',
        `${actor} hat ${named('die Mediathek', 'eine Mediathek', read('name'))} verbunden`,
      );
    case 'admin.library_updated':
      return say(
        'music',
        `${actor} hat ${named('die Mediathek', 'eine Mediathek', read('name'))} geändert`,
      );
    case 'admin.library_deleted':
      return say(
        'music',
        `${actor} hat ${named('die Mediathek', 'eine Mediathek', read('name'))} entfernt`,
      );
    case 'admin.scan_triggered':
      return say(
        'music',
        `${actor} hat ${read('libraryName') ?? 'eine Mediathek'} einlesen lassen`,
      );
    case 'admin.enrichment_started':
      return say('music', `${actor} hat Cover und Details ergänzen lassen`);
    case 'admin.analysis_started':
      return say('music', `${actor} hat die Klanganalyse gestartet`);
    case 'admin.analysis_paused':
      return say('music', `${actor} hat die Klanganalyse angehalten`);
    case 'admin.track_metadata_updated':
      return say('music', `${actor} hat die Angaben eines Titels geändert`);
    case 'admin.album_metadata_updated':
      return say('music', `${actor} hat die Angaben eines Albums geändert`);
    case 'admin.artist_metadata_updated':
      return say('music', `${actor} hat die Angaben eines Künstlers geändert`);
    case 'admin.setting_updated': {
      const key = entry.targetId ?? '';
      return say(
        'settings',
        `${actor} hat ${SETTING_NAMES[key] ?? `die Einstellung ${key}`} geändert`,
      );
    }
    case 'admin.ai_model_removed':
      return say(
        'settings',
        `${actor} hat ${named('das KI-Modell', 'ein KI-Modell', entry.targetId ? `„${entry.targetId}“` : null)} gelöscht`,
      );
    case 'admin.dlna_settings_updated':
      return say('settings', `${actor} hat die Freigabe im Heimnetz geändert`);
    case 'admin.webhook_created':
      return say('settings', `${actor} hat eine Benachrichtigung angelegt`);
    case 'admin.webhook_updated':
      return say('settings', `${actor} hat eine Benachrichtigung geändert`);
    case 'admin.webhook_deleted':
      return say('settings', `${actor} hat eine Benachrichtigung gelöscht`);
    default:
      return say('settings', `${actor}: ${entry.action}`);
  }
}

/** „Heute“, „Gestern“ oder das Datum, für Gruppen im Protokoll. */
export function dayLabel(iso: string, now: Date): string {
  const day = new Date(iso);
  const start = (date: Date) =>
    new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const distance = Math.round((start(now) - start(day)) / 86_400_000);
  if (distance === 0) return 'Heute';
  if (distance === 1) return 'Gestern';
  return day.toLocaleDateString('de-DE', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
}
