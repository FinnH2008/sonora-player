import type { Place } from '../protocol.js';

/** Was die Oberfläche vom Koffer sieht. Liegt für sich, weil Kern und Oberfläche es teilen. */
export type PackKind = 'album' | 'playlist' | 'favorites' | 'track';

export interface PackView {
  kind: PackKind;
  id: string;
  title: string;
  subtitle: string;
  /** Album auf dem Server, dessen Cover passt. */
  coverId: string | null;
  /** Titel auf dem Handy, dessen Cover passt; geht auch ohne Server. */
  localCoverId: string | null;
  total: number;
  done: number;
  /** Angefangene Titel, zusammengezählt: 1.5 heißt anderthalb. */
  running: number;
  failed: number;
  problem: string | null;
}

export interface KofferView {
  login: { origin: string; name: string; username: string } | null;
  status:
    | 'signed-out'
    | 'done'
    | 'loading'
    | 'paused'
    | 'no-wifi'
    | 'no-place'
    | 'offline'
    | 'full';
  left: number;
  bytes: number;
  /** Platz, den der Koffer noch nutzen darf. */
  free: number | null;
  isCompact: boolean;
  isPaused: boolean;
  place: string | null;
  places: Place[];
  packs: PackView[];
}
