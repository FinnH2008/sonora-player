import {
  DEFAULT_PARTY_PERMISSIONS,
  MAX_JAM_QUEUE_ITEMS,
  type JamParticipant,
  type JamSession,
  type JamSuggestion,
  type PartyGuestEntry,
  type PartyPermissions,
  type Track,
} from '@sonora/core';

/** Gastwünsche tragen den Namen im Notizfeld: `[Party-Gast Mia] Notiz`. */
const GUEST_NOTE = /^\[Party-Gast ([^\]]*)\]\s*/i;
/** Ohne eigene Notiz schreibt der Server diesen Satz. */
const GUEST_PLAIN = /^Vorgeschlagen von Party-Gast (.+)$/i;

export function rulesOf(session: JamSession): PartyPermissions {
  return session.partyPermissions ?? DEFAULT_PARTY_PERMISSIONS;
}

export function guestsOf(session: JamSession): readonly PartyGuestEntry[] {
  return session.partyGuests ?? [];
}

/** Startwarteschlange: das Gerade-Gespielte oder die ersten acht Titel. */
export function buildInitialJamQueue(params: {
  seedWithCatalog: boolean;
  playerQueueIds: readonly string[];
  currentIndex: number;
  currentTrackId?: string | null;
  isPlaying: boolean;
  positionMs: number;
  catalogTrackIds: readonly string[];
  maxItems?: number;
}): {
  initialTrackIds: string[];
  currentTrackId: string | null;
  isPlaying: boolean;
  positionMs: number;
  wasTruncated: boolean;
} {
  const maxItems = Math.max(1, params.maxItems ?? MAX_JAM_QUEUE_ITEMS);
  if (!params.seedWithCatalog) {
    return {
      initialTrackIds: [],
      currentTrackId: null,
      isPlaying: false,
      positionMs: 0,
      wasTruncated: false,
    };
  }
  if (params.playerQueueIds.length > 0) {
    const last = params.playerQueueIds.length - 1;
    const current = Math.min(Math.max(0, params.currentIndex), last);
    const wasTruncated = params.playerQueueIds.length > maxItems;
    const start = wasTruncated
      ? Math.min(current, params.playerQueueIds.length - maxItems)
      : 0;
    const initialTrackIds = params.playerQueueIds.slice(
      start,
      start + maxItems,
    );
    const currentTrackId =
      params.currentTrackId && initialTrackIds.includes(params.currentTrackId)
        ? params.currentTrackId
        : (initialTrackIds[0] ?? null);
    return {
      initialTrackIds,
      currentTrackId,
      isPlaying: params.isPlaying && Boolean(currentTrackId),
      positionMs: Math.max(0, Math.round(params.positionMs)),
      wasTruncated,
    };
  }
  const seedIds = params.catalogTrackIds.slice(0, 8);
  return {
    initialTrackIds: seedIds,
    currentTrackId: seedIds[0] ?? null,
    isPlaying: false,
    positionMs: 0,
    wasTruncated: false,
  };
}

export interface WishAuthor {
  name: string;
  note: string | null;
  isGuest: boolean;
}

/** Wer den Wunsch geschickt hat: Gäste stehen im Notizfeld, Mitglieder nicht. */
export function wishAuthor(
  wish: Pick<JamSuggestion, 'note' | 'username'>,
): WishAuthor {
  const raw = wish.note?.trim() ?? '';
  const plain = GUEST_PLAIN.exec(raw);
  if (plain?.[1]) {
    return { name: plain[1].trim(), note: null, isGuest: true };
  }
  const match = GUEST_NOTE.exec(raw);
  if (match?.[1]) {
    const note = raw.slice(match[0].length).trim();
    return { name: match[1], note: note || null, isGuest: true };
  }
  return { name: wish.username, note: raw || null, isGuest: false };
}

export interface PartyPerson {
  key: string;
  name: string;
  kind: 'host' | 'member' | 'guest';
  isPresent: boolean;
  isBlocked: boolean;
  wishCount: number;
  userId: string | null;
  guestId: string | null;
}

/** Alle im Raum: erst der Host, dann Mitglieder, dann Gäste. */
export function partyPeople(
  participants: readonly JamParticipant[],
  guests: readonly PartyGuestEntry[],
): PartyPerson[] {
  const members = participants.map((member): PartyPerson => ({
    key: `u-${member.userId}`,
    name: member.username,
    kind: member.role === 'host' ? 'host' : 'member',
    isPresent: member.connected,
    isBlocked: false,
    wishCount: 0,
    userId: member.userId,
    guestId: null,
  }));
  members.sort((a, b) => Number(b.kind === 'host') - Number(a.kind === 'host'));
  return [
    ...members,
    ...guests.map((guest): PartyPerson => ({
      key: `g-${guest.guestId}`,
      name: guest.nickname,
      kind: 'guest',
      isPresent: !guest.isBlocked,
      isBlocked: guest.isBlocked,
      wishCount: guest.tracksAddedCount,
      userId: null,
      guestId: guest.guestId,
    })),
  ];
}

const PERSON_COLORS = [
  '#ff6a4d',
  '#f7b733',
  '#7bd88f',
  '#4fc3f7',
  '#8f9bff',
  '#e07bff',
  '#ff7bac',
  '#5fe0cf',
] as const;

/** Jede Person behält ihre Farbe, auf jeder Ansicht. */
export function personColor(name: string): string {
  let hash = 0;
  for (const char of name.trim().toLocaleLowerCase('de-DE')) {
    hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
  }
  return PERSON_COLORS[hash % PERSON_COLORS.length] ?? PERSON_COLORS[0];
}

export interface QueueEntry<T> {
  /** Stabil beim Verschieben, auch wenn ein Titel mehrfach vorkommt. */
  key: string;
  index: number;
  track: T;
}

export function queueEntries<T extends { id: string }>(
  tracks: readonly T[],
): QueueEntry<T>[] {
  const seen = new Map<string, number>();
  return tracks.map((track, index) => {
    const nth = seen.get(track.id) ?? 0;
    seen.set(track.id, nth + 1);
    return { key: `${track.id}#${String(nth)}`, index, track };
  });
}

/** Welcher Eintrag beim Umsortieren wohin gewandert ist. */
export function findMove(
  before: readonly string[],
  after: readonly string[],
): { from: number; to: number } | null {
  if (before.length !== after.length) return null;
  const start = before.findIndex((key, i) => key !== after[i]);
  if (start < 0) return null;
  let end = before.length - 1;
  while (end > start && before[end] === after[end]) end -= 1;
  const movedDown = before[start];
  if (movedDown !== undefined && after[end] === movedDown) {
    return { from: start, to: end };
  }
  const movedUp = before[end];
  if (movedUp !== undefined && after[start] === movedUp) {
    return { from: end, to: start };
  }
  return null;
}

/** Position jetzt, hochgerechnet seit der letzten Meldung des Servers. */
export function livePositionMs(
  session: Pick<
    JamSession,
    'currentPositionMs' | 'isPlaying' | 'playbackRate'
  > & { currentTrack: Pick<Track, 'durationMs'> | null },
  receivedAtMs: number,
  nowMs: number,
): number {
  const elapsed = session.isPlaying
    ? Math.max(0, nowMs - receivedAtMs) * session.playbackRate
    : 0;
  const position = session.currentPositionMs + elapsed;
  const duration = session.currentTrack?.durationMs ?? 0;
  return duration > 0 ? Math.min(duration, position) : position;
}

export function wishCountLabel(count: number): string {
  return count === 1 ? '1 Titel' : `${String(count)} Titel`;
}

function pauseLabel(seconds: number): string {
  return seconds < 60
    ? `${String(seconds)} Sekunden`
    : seconds === 60
      ? 'einer Minute'
      : `${String(seconds / 60)} Minuten`;
}

/** Die Regeln als ganzer Satz, so wie man sie Gästen erklären würde. */
export function describeRules(rules: PartyPermissions): string {
  if (!rules.guestAccessEnabled) {
    return 'Gäste ohne Konto kommen gerade nicht herein.';
  }
  const parts = [
    `Jeder Gast darf sich ${wishCountLabel(rules.maxTracksPerGuest)} wünschen`,
  ];
  if (rules.cooldownSeconds > 0) {
    parts.push(`mit ${pauseLabel(rules.cooldownSeconds)} Pause dazwischen`);
  }
  const wishes = parts.join(', ');
  return rules.queueMode === 'approval'
    ? `${wishes}. Du entscheidest, was gespielt wird.`
    : rules.queueMode === 'vote'
      ? `${wishes}. Wer die meisten Stimmen hat, läuft als Nächstes.`
      : `${wishes}. Wünsche landen direkt in der Warteschlange.`;
}

export function partyUrl(baseUrl: string, inviteCode: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/?party=${encodeURIComponent(inviteCode)}`;
}

export interface Contender {
  key: string;
  track: Track;
  voters: readonly { key: string; name: string }[];
}

/** Was als Nächstes zur Wahl steht, die Spitze zuerst. */
export function contendersOf(session: JamSession, limit: number): Contender[] {
  if (rulesOf(session).queueMode !== 'vote') return [];
  const votes = new Map(
    session.votes.map((entry) => [entry.trackId, entry.voters]),
  );
  return queueEntries(session.queueTracks)
    .slice(session.currentIndex + 1, session.currentIndex + 1 + limit)
    .map(({ key, track }) => {
      const voters = votes.get(track.id) ?? [];
      votes.delete(track.id);
      return { key, track, voters };
    });
}

/**
 * Höhe der Lichtsäulen von 0 bis 1. Erst ab drei Stimmen reicht die höchste
 * bis oben, damit eine einzelne Stimme noch nicht wie ein Sieg aussieht.
 */
export function columnHeight(count: number, highest: number): number {
  return count / Math.max(3, highest);
}

export interface FreshWish {
  /** Wer: Schlüssel aus `partyPeople`. */
  personKey: string;
  name: string;
  track: Track;
}

/** Was seit dem letzten Stand dazugekommen ist und von wem. */
export function findFreshWishes(
  before: JamSession,
  after: JamSession,
): FreshWish[] {
  if (before.id !== after.id) return [];
  const knownWishes = new Set(before.suggestions.map((wish) => wish.id));
  const fresh: FreshWish[] = [];
  for (const wish of after.suggestions) {
    if (knownWishes.has(wish.id)) continue;
    const author = wishAuthor(wish);
    const guest = author.isGuest
      ? guestsOf(after).find((entry) => entry.nickname === author.name)
      : undefined;
    fresh.push({
      personKey: guest ? `g-${guest.guestId}` : `u-${wish.userId}`,
      name: author.name,
      track: wish.track,
    });
  }
  // Direkte Wünsche stehen gleich in der Warteschlange, ohne Vorschlag. Bei
  // einer Abstimmung landen sie mitten darin.
  const old = new Set(queueEntries(before.queueTracks).map(({ key }) => key));
  const last = queueEntries(after.queueTracks)
    .filter(({ key }) => !old.has(key))
    .at(-1)?.track;
  if (after.queueTracks.length <= before.queueTracks.length || !last) {
    return fresh;
  }
  for (const guest of guestsOf(after)) {
    const known = guestsOf(before).find((g) => g.guestId === guest.guestId);
    const key = `g-${guest.guestId}`;
    if (
      known &&
      guest.tracksAddedCount > known.tracksAddedCount &&
      !fresh.some((wish) => wish.personKey === key)
    ) {
      fresh.push({ personKey: key, name: guest.nickname, track: last });
    }
  }
  return fresh;
}
