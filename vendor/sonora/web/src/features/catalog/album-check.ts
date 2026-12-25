import type {
  OnlineTrackCandidate,
  Track,
  UpdateTrackMetadataRequest,
} from '@sonora/core';

/** Was ein Titel werden soll: ein Fund oder ein selbst getippter Albumname. */
export interface AlbumChoice {
  albumTitle: string;
  releaseYear: number | null;
  trackNumber: number | null;
  discNumber: number | null;
  releaseGroupId: string | null;
  coverUrl: string | null;
}

const PLACEHOLDER_TITLES = new Set([
  '[standalone recordings]',
  '[non-album tracks]',
  '[unknown]',
  '[no album]',
  'unknown album',
  'unbekanntes album',
]);
/** Ab so vielen Titeln auf demselben Platz stammen sie aus mehreren Alben. */
const SHARED_SLOT_LIMIT = 3;

function normalizeTitle(value: string): string {
  return value.normalize('NFC').trim().toLocaleLowerCase('de-DE');
}

export function isPlaceholderAlbum(title: string): boolean {
  return PLACEHOLDER_TITLES.has(normalizeTitle(title));
}

/** Sammelalbum ohne Namen, oder mehrere Titel teilen sich eine Nummer. */
export function looksMixedUp(
  albumTitle: string,
  tracks: readonly Pick<Track, 'discNumber' | 'trackNumber'>[],
): boolean {
  if (tracks.length === 0) return false;
  if (isPlaceholderAlbum(albumTitle)) return true;
  const slots = new Map<string, number>();
  for (const track of tracks) {
    if (track.trackNumber === null) continue;
    const slot = `${String(track.discNumber)}/${String(track.trackNumber)}`;
    slots.set(slot, (slots.get(slot) ?? 0) + 1);
  }
  return [...slots.values()].some((count) => count >= SHARED_SLOT_LIMIT);
}

export function toChoice(candidate: OnlineTrackCandidate): AlbumChoice {
  return {
    albumTitle: candidate.albumTitle,
    releaseYear: candidate.releaseYear,
    trackNumber: candidate.trackNumber,
    discNumber: candidate.discNumber,
    releaseGroupId: candidate.releaseGroupId,
    coverUrl: candidate.coverPreviewUrl,
  };
}

export function isSameAlbum(choice: AlbumChoice, albumTitle: string): boolean {
  return normalizeTitle(choice.albumTitle) === normalizeTitle(albumTitle);
}

/** Steht der Titel schon im richtigen Album, soll er auch dort bleiben. */
export function pickCandidate(
  candidates: readonly OnlineTrackCandidate[],
  albumTitle: string,
): OnlineTrackCandidate | null {
  return (
    candidates.find(
      (candidate) =>
        candidate.isConfident && isSameAlbum(toChoice(candidate), albumTitle),
    ) ??
    candidates[0] ??
    null
  );
}

export function toTrackUpdate(choice: AlbumChoice): UpdateTrackMetadataRequest {
  return {
    albumTitle: choice.albumTitle,
    ...(choice.releaseYear !== null ? { releaseYear: choice.releaseYear } : {}),
    ...(choice.trackNumber !== null ? { trackNumber: choice.trackNumber } : {}),
    ...(choice.discNumber !== null ? { discNumber: choice.discNumber } : {}),
  };
}
