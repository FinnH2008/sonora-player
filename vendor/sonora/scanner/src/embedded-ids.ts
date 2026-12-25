import type { IAudioMetadata } from 'music-metadata';

/** IDs, die Picard, beets & Co. in die Datei schreiben. */
export interface EmbeddedIds {
  recordingId: string | null;
  releaseId: string | null;
  releaseGroupId: string | null;
  releaseTrackId: string | null;
  artistIds: string[];
  albumArtistIds: string[];
  acoustId: string | null;
  barcode: string | null;
  isrc: string | null;
}

const UUID_PATTERN =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** Findet alle IDs in einem Wert, auch in Adressen und „a; b“-Listen. */
export function extractMusicBrainzIds(value: unknown): string[] {
  const texts = (Array.isArray(value) ? value : [value]).filter(
    (item): item is string => typeof item === 'string',
  );
  const ids = texts.flatMap((text) => text.match(UUID_PATTERN) ?? []);
  return [...new Set(ids.map((id) => id.toLowerCase()))];
}

/** `TXXX:MUSICBRAINZ_ALBUMID` und `MusicBrainz Album Id` sind dasselbe. */
function normalizeTagName(id: string): string {
  return id
    .slice(id.lastIndexOf(':') + 1)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function firstText(values: readonly unknown[], pattern: RegExp): string | null {
  for (const value of values.flat()) {
    const text =
      typeof value === 'string'
        ? value.replace(/[\s-]/g, '').toUpperCase()
        : '';
    if (pattern.test(text)) return text;
  }
  return null;
}

export function readEmbeddedIds(
  metadata: Pick<IAudioMetadata, 'common' | 'native'>,
): EmbeddedIds {
  const { common } = metadata;
  const native = new Map<string, unknown[]>();
  for (const tags of Object.values(metadata.native ?? {})) {
    for (const tag of tags) {
      const name = normalizeTagName(tag.id);
      const values = native.get(name);
      if (values) values.push(tag.value);
      else native.set(name, [tag.value]);
    }
  }
  const ids = (known: unknown, ...names: string[]): string[] => {
    for (const source of [known, ...names.map((name) => native.get(name))]) {
      const found = extractMusicBrainzIds(source);
      if (found.length > 0) return found;
    }
    return [];
  };
  const id = (known: unknown, ...names: string[]): string | null =>
    ids(known, ...names)[0] ?? null;

  return {
    // Der Name täuscht: „Track Id“ meint überall die Aufnahme.
    recordingId: id(
      common.musicbrainz_recordingid,
      'musicbrainztrackid',
      'musicbrainzrecordingid',
    ),
    releaseId: id(
      common.musicbrainz_albumid,
      'musicbrainzalbumid',
      'musicbrainzreleaseid',
    ),
    releaseGroupId: id(
      common.musicbrainz_releasegroupid,
      'musicbrainzreleasegroupid',
    ),
    releaseTrackId: id(common.musicbrainz_trackid, 'musicbrainzreleasetrackid'),
    artistIds: ids(
      common.musicbrainz_artistid,
      'musicbrainzartistid',
      'musicbrainzartistids',
    ),
    albumArtistIds: ids(
      common.musicbrainz_albumartistid,
      'musicbrainzalbumartistid',
      'musicbrainzalbumartistids',
    ),
    acoustId: id(common.acoustid_id, 'acoustidid'),
    barcode: firstText(
      [common.barcode, native.get('barcode'), native.get('upc')],
      /^\d{8,14}$/,
    ),
    isrc: firstText(
      [common.isrc, native.get('isrc')],
      /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/,
    ),
  };
}

/**
 * Verteilt die IDs auf die Namen. Steht „A & B“ als ein Name neben zwei IDs,
 * gehört keine der beiden zu diesem Namen.
 */
export function assignArtistIds(
  names: readonly string[],
  ids: readonly string[],
): Array<string | null> {
  if (ids.length === names.length) return [...ids];
  const isUnclear = names.length === 1 && ids.length > 1;
  return names.map((_, index) =>
    index === 0 && !isUnclear ? (ids[0] ?? null) : null,
  );
}
