import {
  ConfigError,
  type JamDriftCorrectionResult,
  JamEventPayloadSchema,
  type JamSession,
  type PartyPermissions,
  type PartyReaction,
  type Track,
  MAX_JAM_QUEUE_ITEMS,
} from '@sonora/core';
import { useQueryClient } from '@tanstack/react-query';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { type PublicUserDto, sonoraApi } from '../../client.js';
import { useToast } from '../../design-system/components.js';
import type { JamPlaybackRemote } from '../../player/jam-remote.js';
import { usePlayer } from '../../player/PlayerContext.js';
import { buildInitialJamQueue, rulesOf } from './party-model.js';

type JamControl = Parameters<typeof sonoraApi.controlJamPlayback>[1];
export type GuestAction = Parameters<
  typeof sonoraApi.managePartyGuest
>[2]['action'];

/** Bei diesen Befehlen springt die Position, also sofort neu ansetzen. */
const JUMP_ACTIONS: ReadonlySet<JamControl['action']> = new Set([
  'seek',
  'next',
  'previous',
  'select_queue_index',
]);
const JUMP_REASONS = [...JUMP_ACTIONS].map((action) => `control:${action}`);

/** Merkt sich die Party über ein Neuladen hinweg, aber nur in diesem Tab. */
const STORAGE_KEY = 'sonora_party_session';

function readStoredSessionId(): string | null {
  try {
    return window.sessionStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function storeSessionId(sessionId: string | null): void {
  try {
    if (sessionId) window.sessionStorage.setItem(STORAGE_KEY, sessionId);
    else window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ohne Speicher endet die Party auf diesem Gerät eben beim Neuladen.
  }
}

export type ReactionListener = (reaction: PartyReaction, name: string) => void;

interface PartyContextValue {
  session: JamSession | null;
  /** Nach dem Neuladen: Die Party ist gemerkt, aber noch nicht da. */
  isRestoring: boolean;
  /** Zeitpunkt der letzten Positionsmeldung, für die laufende Zeitanzeige. */
  receivedAtMs: number;
  /** Host oder Administrator: darf steuern und Regeln setzen. */
  canControl: boolean;
  isLive: boolean;
  /** Ob dieses Gerät die Musik der Party abspielt. */
  isFollowing: boolean;
  driftMs: number | null;
  start: (options: {
    name: string;
    takeQueue: boolean;
    guestAccess: boolean;
  }) => Promise<boolean>;
  joinByCode: (code: string) => Promise<boolean>;
  enter: (sessionId: string, isMember: boolean) => Promise<void>;
  /** Zurück zur Übersicht, die Party läuft ohne dieses Gerät weiter. */
  stepOut: () => void;
  leave: () => Promise<void>;
  close: () => Promise<void>;
  reconnect: () => void;
  /** Spielt (wieder) die Musik der Party auf diesem Gerät. */
  follow: () => void;
  control: (control: JamControl) => Promise<void>;
  addTracks: (tracks: readonly Track[], playNext: boolean) => Promise<void>;
  suggest: (track: Track, note: string) => Promise<boolean>;
  resolveWish: (
    wishId: string,
    decision: 'accept' | 'reject',
    playNext?: boolean,
  ) => Promise<void>;
  vote: (trackId: string, isOn: boolean) => Promise<void>;
  react: (reaction: PartyReaction) => void;
  /** Meldet jede Reaktion aus dem Raum, bis die Rückgabe aufgerufen wird. */
  onReaction: (listener: ReactionListener) => () => void;
  setRules: (patch: Partial<PartyPermissions>) => Promise<void>;
  manageGuest: (guestId: string, action: GuestAction) => Promise<void>;
  invite: (username: string) => Promise<boolean>;
  transferHost: (userId: string) => Promise<void>;
}

const PartyContext = createContext<PartyContextValue | null>(null);

export function useParty(): PartyContextValue {
  const value = useContext(PartyContext);
  if (!value) {
    throw new ConfigError('useParty braucht einen PartyProvider');
  }
  return value;
}

/**
 * Hält die Party am Leben, egal welche Seite offen ist: eine Verbindung zum
 * Server, ein Stand, eine Stelle für alle Aktionen.
 */
export function PartyProvider({
  currentUser,
  children,
}: {
  currentUser: PublicUserDto;
  children: ReactNode;
}) {
  const { pushToast } = useToast();
  const queryClient = useQueryClient();
  const player = usePlayer();
  const { syncFromJamState, setJamRemote } = player;
  const playerRef = useRef(player);
  playerRef.current = player;

  const [sessionId, setSessionId] = useState<string | null>(
    readStoredSessionId,
  );
  const [session, setSession] = useState<JamSession | null>(null);
  const sessionRef = useRef<JamSession | null>(null);
  const [receivedAtMs, setReceivedAtMs] = useState(0);
  const [isLive, setIsLive] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  const [driftMs, setDriftMs] = useState<number | null>(null);
  // Nach einem Neuladen darf der Browser ohne Tippen keinen Ton starten.
  const [isFollowing, setIsFollowing] = useState(() => sessionId === null);
  const isFollowingRef = useRef(isFollowing);

  const reactionListeners = useRef(new Set<ReactionListener>());
  const onReaction = useCallback((listener: ReactionListener) => {
    const listeners = reactionListeners.current;
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  const setFollowing = useCallback((next: boolean) => {
    isFollowingRef.current = next;
    setIsFollowing(next);
  }, []);

  const report = useCallback(
    (error: unknown, fallback: string) => {
      pushToast(error instanceof Error ? error.message : fallback, 'danger');
    },
    [pushToast],
  );

  const syncPlayer = useCallback(
    (next: JamSession, forceSeek: boolean) => {
      if (!isFollowingRef.current) return;
      const correction: JamDriftCorrectionResult | null = syncFromJamState({
        tracks: next.queueTracks,
        currentIndex: next.currentIndex,
        isPlaying: next.isPlaying,
        serverPositionMs: next.currentPositionMs,
        elapsedSinceReceiptMs: 0,
        playbackRate: next.playbackRate,
        forceSeek,
      });
      if (correction) setDriftMs(Math.round(correction.driftMs));
    },
    [syncFromJamState],
  );

  const keep = useCallback((next: JamSession | null) => {
    sessionRef.current = next;
    setSession(next);
  }, []);

  const apply = useCallback(
    (next: JamSession, forceSeek = false) => {
      keep(next);
      setReceivedAtMs(Date.now());
      syncPlayer(next, forceSeek);
    },
    [keep, syncPlayer],
  );

  const open = useCallback(
    (next: JamSession) => {
      setFollowing(true);
      storeSessionId(next.id);
      setSessionId(next.id);
      apply(next, true);
      void queryClient.invalidateQueries({ queryKey: ['jams'] });
    },
    [apply, queryClient, setFollowing],
  );

  const forget = useCallback(() => {
    const wasPlayingHere =
      isFollowingRef.current && sessionRef.current?.isPlaying === true;
    setFollowing(false);
    if (wasPlayingHere) {
      window.dispatchEvent(new CustomEvent('sonora:pause-local-for-cast'));
    }
    storeSessionId(null);
    setSessionId(null);
    keep(null);
    setIsLive(false);
    setDriftMs(null);
    setFollowing(true);
    void queryClient.invalidateQueries({ queryKey: ['jams'] });
  }, [keep, queryClient, setFollowing]);

  useEffect(() => {
    if (!sessionId) return undefined;
    let isGone = false;
    let everOpened = false;
    const patch = (id: string, change: Partial<JamSession>) => {
      const current = sessionRef.current;
      if (!current || current.id !== id) return null;
      const next: JamSession = { ...current, ...change };
      keep(next);
      return next;
    };
    const source = new EventSource(sonoraApi.getJamEventsUrl(sessionId), {
      withCredentials: true,
    });
    source.onopen = () => {
      everOpened = true;
      if (!isGone) setIsLive(true);
    };
    source.onerror = () => {
      if (isGone) return;
      setIsLive(false);
      // Die gemerkte Party gibt es nicht mehr.
      if (!everOpened && source.readyState === EventSource.CLOSED) forget();
    };
    source.onmessage = (event: MessageEvent<string>) => {
      if (isGone) return;
      let raw: unknown;
      try {
        raw = JSON.parse(event.data);
      } catch {
        return;
      }
      const parsed = JamEventPayloadSchema.safeParse(raw);
      if (!parsed.success) return;
      const payload = parsed.data;
      switch (payload.type) {
        case 'jam:init':
          apply(payload.session, true);
          break;
        case 'jam:state':
          apply(
            payload.session,
            payload.reason === 'auto_advance' ||
              JUMP_REASONS.some((reason) => payload.reason.startsWith(reason)),
          );
          break;
        case 'jam:sync': {
          const next = patch(payload.sessionId, {
            revision: payload.revision,
            currentTrackId: payload.currentTrackId,
            currentIndex: payload.currentIndex,
            isPlaying: payload.isPlaying,
            basePositionMs: payload.basePositionMs,
            anchorServerTimeMs: payload.anchorServerTimeMs,
            currentPositionMs: payload.currentPositionMs,
            serverTimeMs: payload.serverTimeMs,
            playbackRate: payload.playbackRate,
          });
          if (next) {
            setReceivedAtMs(Date.now());
            syncPlayer(next, false);
          }
          break;
        }
        case 'jam:participants':
          patch(payload.sessionId, {
            hostUserId: payload.hostUserId,
            hostUsername: payload.hostUsername,
            participants: payload.participants,
          });
          break;
        case 'jam:suggestions':
          patch(payload.sessionId, { suggestions: payload.suggestions });
          break;
        case 'jam:reaction':
          for (const listener of reactionListeners.current) {
            listener(payload.reaction, payload.name);
          }
          break;
        case 'jam:host_changed':
          patch(payload.sessionId, {
            hostUserId: payload.newHostUserId,
            hostUsername: payload.newHostUsername,
            participants: payload.participants,
          });
          pushToast(
            `${payload.newHostUsername} leitet jetzt die Party`,
            'info',
          );
          break;
        case 'jam:closed':
          pushToast('Die Party ist zu Ende', 'info');
          forget();
          break;
      }
    };
    return () => {
      isGone = true;
      source.close();
    };
  }, [sessionId, retryKey, apply, forget, keep, pushToast, syncPlayer]);

  const isAdmin = currentUser.roleName === 'admin';
  const canControl =
    session !== null && (session.hostUserId === currentUser.id || isAdmin);
  const canControlRef = useRef(canControl);
  canControlRef.current = canControl;

  const start = useCallback<PartyContextValue['start']>(
    async ({ name, takeQueue, guestAccess }) => {
      const { queue, currentItem, isPlaying, getPositionSec } =
        playerRef.current;
      try {
        const needsSeed = takeQueue && queue.items.length === 0;
        const seedTracks = needsSeed
          ? (await sonoraApi.listTracks({ limit: 8 })).items
          : [];
        const seed = buildInitialJamQueue({
          seedWithCatalog: takeQueue,
          playerQueueIds: queue.items.map((item) => item.track.id),
          currentIndex: queue.currentIndex,
          currentTrackId: currentItem?.track.id ?? null,
          isPlaying,
          positionMs: Math.round(getPositionSec() * 1000),
          catalogTrackIds: seedTracks.map((track) => track.id),
        });
        const { session: created } = await sonoraApi.createJamSession({
          name: name.trim() || 'Party',
          initialTrackIds: seed.initialTrackIds,
          currentTrackId: seed.currentTrackId,
          isPlaying: seed.isPlaying,
          positionMs: seed.positionMs,
          ...(guestAccess
            ? {}
            : { partyPermissions: { guestAccessEnabled: false } }),
        });
        open(created);
        if (seed.wasTruncated) {
          pushToast(
            `Die Party nimmt höchstens ${String(MAX_JAM_QUEUE_ITEMS)} Titel mit`,
            'info',
          );
        }
        return true;
      } catch (error) {
        report(error, 'Die Party konnte nicht starten');
        return false;
      }
    },
    [open, pushToast, report],
  );

  const joinByCode = useCallback(
    async (code: string) => {
      try {
        const joined = await sonoraApi.joinJamByCode(code.trim().toUpperCase());
        open(joined.session);
        return true;
      } catch (error) {
        report(error, 'Diesen Code gibt es nicht');
        return false;
      }
    },
    [open, report],
  );

  const enter = useCallback(
    async (id: string, isMember: boolean) => {
      try {
        const entered = isMember
          ? await sonoraApi.getJamSession(id)
          : await sonoraApi.joinJamSession(id);
        open(entered.session);
      } catch (error) {
        report(error, 'Die Party lässt sich nicht öffnen');
      }
    },
    [open, report],
  );

  /** Führt eine Aktion auf der laufenden Party aus und meldet Fehler. */
  const act = useCallback(
    async <T,>(
      run: (id: string) => Promise<T>,
      fallback: string,
    ): Promise<T | null> => {
      const id = sessionRef.current?.id;
      if (!id) return null;
      try {
        return await run(id);
      } catch (error) {
        report(error, fallback);
        return null;
      }
    },
    [report],
  );

  const control = useCallback(
    async (command: JamControl) => {
      const result = await act(
        (id) => sonoraApi.controlJamPlayback(id, command),
        'Das hat gerade nicht geklappt',
      );
      if (result) apply(result.session, JUMP_ACTIONS.has(command.action));
    },
    [act, apply],
  );

  const suggest = useCallback(
    async (track: Track, note: string) => {
      const result = await act(async (id) => {
        await sonoraApi.suggestJamTrack(id, {
          trackId: track.id,
          note: note.trim() || null,
        });
        return sonoraApi.getJamSession(id);
      }, 'Der Wunsch kam nicht an');
      if (!result) return false;
      keep(result.session);
      pushToast(`„${track.title}“ gewünscht`, 'success');
      return true;
    },
    [act, keep, pushToast],
  );

  const addTracks = useCallback(
    async (tracks: readonly Track[], playNext: boolean) => {
      // Rückwärts, damit mehrere „als Nächstes“ ihre Reihenfolge behalten.
      const ordered = playNext ? [...tracks].reverse() : tracks;
      let added = 0;
      for (const track of ordered) {
        const result = await act(
          (id) =>
            sonoraApi.controlJamPlayback(id, {
              action: 'append_queue',
              trackId: track.id,
              playNext,
            }),
          `„${track.title}“ konnte nicht dazukommen`,
        );
        if (!result) break;
        added += 1;
        apply(result.session);
      }
      if (added === 0) return;
      const first = tracks[0];
      pushToast(
        added === 1 && first
          ? `„${first.title}“ ist in der Party`
          : `${String(added)} Titel sind in der Party`,
        'success',
      );
    },
    [act, apply, pushToast],
  );

  const stepOut = useCallback(() => {
    forget();
  }, [forget]);

  const leave = useCallback(async () => {
    const result = await act(
      (id) => sonoraApi.leaveJamSession(id),
      'Du bist noch in der Party',
    );
    if (result) forget();
  }, [act, forget]);

  const close = useCallback(async () => {
    const result = await act(
      (id) => sonoraApi.closeJamSession(id),
      'Die Party konnte nicht beendet werden',
    );
    if (result) forget();
  }, [act, forget]);

  const reconnect = useCallback(() => {
    setRetryKey((key) => key + 1);
  }, []);

  const follow = useCallback(() => {
    const current = sessionRef.current;
    setFollowing(true);
    if (!current) return;
    void act(
      (id) => sonoraApi.getJamSession(id),
      'Die Party antwortet gerade nicht',
    ).then((result) => {
      if (result) apply(result.session, true);
    });
  }, [act, apply, setFollowing]);

  const resolveWish = useCallback<PartyContextValue['resolveWish']>(
    async (wishId, decision, playNext = false) => {
      const result = await act(
        (id) =>
          sonoraApi.resolveJamSuggestion(id, wishId, { decision, playNext }),
        'Der Wunsch ließ sich nicht bearbeiten',
      );
      if (result) apply(result.session);
    },
    [act, apply],
  );

  const vote = useCallback(
    async (trackId: string, isOn: boolean) => {
      const result = await act(
        (id) => sonoraApi.voteForJamTrack(id, { trackId, isOn }),
        'Deine Stimme kam nicht an',
      );
      if (result) keep(result.session);
    },
    [act, keep],
  );

  const react = useCallback(
    (reaction: PartyReaction) => {
      void act(
        (id) => sonoraApi.sendJamReaction(id, reaction),
        'Das kam nicht an',
      );
    },
    [act],
  );

  const setRules = useCallback(
    async (change: Partial<PartyPermissions>) => {
      const before = sessionRef.current;
      if (before) {
        keep({
          ...before,
          partyPermissions: { ...rulesOf(before), ...change },
        });
      }
      const result = await act(
        (id) => sonoraApi.updatePartyPermissions(id, change),
        'Die Regel wurde nicht gespeichert',
      );
      if (result) keep(result.session);
      else if (before) keep(before);
    },
    [act, keep],
  );

  const manageGuest = useCallback(
    async (guestId: string, action: GuestAction) => {
      const result = await act(
        (id) => sonoraApi.managePartyGuest(id, guestId, { action }),
        'Das hat gerade nicht geklappt',
      );
      if (result) keep(result.session);
    },
    [act, keep],
  );

  const invite = useCallback(
    async (username: string) => {
      const result = await act(
        (id) => sonoraApi.inviteJamUser(id, { username: username.trim() }),
        'Die Einladung ging nicht raus',
      );
      if (!result) return false;
      keep(result.session);
      pushToast(`${username.trim()} ist eingeladen`, 'success');
      return true;
    },
    [act, keep, pushToast],
  );

  const transferHost = useCallback(
    async (userId: string) => {
      const result = await act(
        (id) => sonoraApi.transferJamHost(id, userId),
        'Die Übergabe hat nicht geklappt',
      );
      if (result) keep(result.session);
    },
    [act, keep],
  );

  // Dock, Player, Sperrbildschirm und Tastatur steuern die Party mit.
  useEffect(() => {
    if (!sessionId) return undefined;
    const hostOnly = (run: () => void) => {
      if (canControlRef.current) run();
      else pushToast('Das kann nur, wer die Party leitet', 'info');
    };
    const send = (command: JamControl) => {
      hostOnly(() => {
        void control(command);
      });
    };
    const remote: JamPlaybackRemote = {
      toggle: () => {
        if (canControlRef.current) {
          void control({
            action: sessionRef.current?.isPlaying ? 'pause' : 'play',
          });
          return;
        }
        // Wer nur mithört, hält das eigene Gerät an, nicht die Party.
        window.dispatchEvent(new CustomEvent('sonora:pause-local-for-cast'));
      },
      next: () => {
        send({ action: 'next' });
      },
      previous: () => {
        send({ action: 'previous' });
      },
      seekTo: (seconds) => {
        send({
          action: 'seek',
          positionMs: Math.max(0, Math.round(seconds * 1000)),
        });
      },
      selectIndex: (index) => {
        send({ action: 'select_queue_index', index, isPlaying: true });
      },
      removeIndex: (index) => {
        send({ action: 'remove_queue_index', index });
      },
      move: (fromIndex, toIndex) => {
        send({ action: 'move_queue_item', fromIndex, toIndex });
      },
      add: (tracks, playNext) => {
        if (canControlRef.current) {
          void addTracks(tracks, playNext);
          return;
        }
        for (const track of tracks) void suggest(track, '');
      },
      onDetach: () => {
        if (!isFollowingRef.current) return;
        setFollowing(false);
        pushToast(
          'Dieses Gerät spielt jetzt nicht mehr die Party. Sie läuft weiter.',
          'info',
        );
      },
    };
    setJamRemote(remote);
    return () => {
      setJamRemote(null);
    };
  }, [
    sessionId,
    control,
    addTracks,
    suggest,
    pushToast,
    setFollowing,
    setJamRemote,
  ]);

  const value = useMemo<PartyContextValue>(
    () => ({
      session,
      isRestoring: sessionId !== null && session === null,
      receivedAtMs,
      canControl,
      isLive,
      isFollowing,
      driftMs,
      start,
      joinByCode,
      enter,
      stepOut,
      leave,
      close,
      reconnect,
      follow,
      control,
      addTracks,
      suggest,
      resolveWish,
      vote,
      react,
      onReaction,
      setRules,
      manageGuest,
      invite,
      transferHost,
    }),
    [
      session,
      sessionId,
      receivedAtMs,
      canControl,
      isLive,
      isFollowing,
      driftMs,
      start,
      joinByCode,
      enter,
      stepOut,
      leave,
      close,
      reconnect,
      follow,
      control,
      addTracks,
      suggest,
      resolveWish,
      vote,
      react,
      onReaction,
      setRules,
      manageGuest,
      invite,
      transferHost,
    ],
  );

  return (
    <PartyContext.Provider value={value}>{children}</PartyContext.Provider>
  );
}
