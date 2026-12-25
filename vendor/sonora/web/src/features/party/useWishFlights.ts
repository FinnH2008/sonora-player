import type { JamSession } from '@sonora/core';
import { useReducedMotion } from 'motion/react';
import {
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { trackCoverUrl } from '../playlists/playlist-helpers.js';
import type { LightWallHandle } from './LightWall.js';
import { findFreshWishes, guestsOf, personColor } from './party-model.js';
import { centerOf, type Flight } from './PartyParts.js';

/** Lässt neue Wünsche von der Person in die Lichtwand fliegen. */
export function useWishFlights(
  session: JamSession | null,
  wallRef: RefObject<LightWallHandle | null>,
  wallBoxRef: RefObject<HTMLElement | null>,
) {
  const reduceMotion = useReducedMotion() ?? false;
  const badgesRef = useRef(new Map<string, HTMLSpanElement>());
  const previousRef = useRef<JamSession | null>(null);
  const [flights, setFlights] = useState<Flight[]>([]);

  const registerBadge = useCallback(
    (key: string, node: HTMLSpanElement | null) => {
      if (node) badgesRef.current.set(key, node);
      else badgesRef.current.delete(key);
    },
    [],
  );

  useEffect(() => {
    const previous = previousRef.current;
    previousRef.current = session;
    if (!previous || !session || previous.id !== session.id) return;
    // Wer neu im Raum ist, schickt eine Welle über die Wand.
    for (const guest of guestsOf(session)) {
      if (!guestsOf(previous).some((g) => g.guestId === guest.guestId)) {
        wallRef.current?.ripple(personColor(guest.nickname), 0.5, 1);
      }
    }
    const wall = wallBoxRef.current;
    if (!wall || reduceMotion) return;
    const next = findFreshWishes(previous, session).flatMap(
      (wish): Flight[] => {
        const badge = badgesRef.current.get(wish.personKey);
        if (!badge) return [];
        return [
          {
            id: `${wish.personKey}-${wish.track.id}-${String(Date.now())}`,
            src: trackCoverUrl(wish.track, '128'),
            color: personColor(wish.name),
            from: centerOf(badge),
            to: centerOf(wall),
          },
        ];
      },
    );
    if (next.length > 0) setFlights((list) => [...list, ...next]);
  }, [session, reduceMotion, wallBoxRef, wallRef]);

  const land = useCallback(
    (flight: Flight) => {
      wallRef.current?.ripple(flight.color);
      setFlights((list) => list.filter((item) => item.id !== flight.id));
    },
    [wallRef],
  );

  return { flights, registerBadge, land };
}
