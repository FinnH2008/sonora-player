import type {
  JamSession,
  JamSuggestion,
  PartyGuestEntry,
  PartyGuestSession,
  PartyGuestTrack,
  Track,
} from '@sonora/core';

/**
 * Party guests hold nothing but an invite code. Everything they receive is
 * built up field by field here, so a new column never leaks by accident.
 */
export function toPartyGuestTrack(track: Track): PartyGuestTrack {
  return {
    id: track.id,
    albumId: track.albumId,
    artistName: track.artistName ?? null,
    albumTitle: track.albumTitle ?? null,
    title: track.title,
    durationMs: track.durationMs,
    hasCover: Boolean(track.coverArtPath),
  };
}

/** Guest wishes carry their author in the note, see `applyPartyGuestAction`. */
function isWishOf(suggestion: JamSuggestion, nickname: string): boolean {
  const note = (suggestion.note ?? '').toLocaleLowerCase('de-DE');
  const name = nickname.toLocaleLowerCase('de-DE');
  return (
    note === `vorgeschlagen von party-gast ${name}` ||
    note.startsWith(`[party-gast ${name}] `)
  );
}

export function toPartyGuestSession(
  session: JamSession,
  guest: PartyGuestEntry | null,
): PartyGuestSession {
  return {
    id: session.id,
    name: session.name,
    status: session.status,
    currentTrackId: session.currentTrackId,
    currentTrack: session.currentTrack
      ? toPartyGuestTrack(session.currentTrack)
      : null,
    queueTracks: session.queueTracks.map(toPartyGuestTrack),
    currentIndex: session.currentIndex,
    isPlaying: session.isPlaying,
    basePositionMs: session.basePositionMs,
    anchorServerTimeMs: session.anchorServerTimeMs,
    currentPositionMs: session.currentPositionMs,
    serverTimeMs: session.serverTimeMs,
    playbackRate: session.playbackRate,
    revision: session.revision,
    partyPermissions: session.partyPermissions,
    votes: session.votes.map((entry) => ({
      trackId: entry.trackId,
      count: entry.voters.length,
      isMine: entry.voters.some(
        (voter) => voter.key === `g-${guest?.guestId ?? ''}`,
      ),
    })),
    suggestions: guest
      ? session.suggestions
          .filter((wish) => isWishOf(wish, guest.nickname))
          .map((wish) => ({
            id: wish.id,
            note: wish.note,
            status: wish.status,
            createdAt: wish.createdAt,
            resolvedAt: wish.resolvedAt,
            track: toPartyGuestTrack(wish.track),
          }))
      : [],
  };
}
