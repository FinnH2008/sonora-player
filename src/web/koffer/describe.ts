import type { KofferView, PackView } from '../../engine/koffer/view.js';

export function formatBytes(bytes: number): string {
  const gigabytes = bytes / 1e9;
  return gigabytes >= 1
    ? `${gigabytes.toFixed(1).replace('.', ',')} GB`
    : `${String(Math.round(bytes / 1e6))} MB`;
}

export function countSongs(count: number): string {
  return `${String(count)} Titel`;
}

/** Ein Satz dazu, was der Koffer gerade tut oder worauf er wartet. */
export function describeStatus(view: KofferView): string {
  const left = `Noch ${countSongs(view.left)}`;
  switch (view.status) {
    case 'loading':
      return `Lädt noch ${countSongs(view.left)}`;
    case 'paused':
      return `${left}, angehalten`;
    case 'no-wifi':
      return `${left}. Weiter geht es im WLAN.`;
    case 'offline':
      return `${left}. Dein Server ist gerade nicht erreichbar.`;
    case 'full':
      return `${left}, aber der Speicher ist voll.`;
    case 'no-place':
      return `${left}. Die gewählte SD-Karte fehlt.`;
    default:
      return view.packs.length > 0 ? 'Alles dabei' : 'Noch leer';
  }
}

export function describePack(pack: PackView): string {
  if (pack.problem) return pack.problem;
  const count =
    pack.done < pack.total
      ? `${String(pack.done)} von ${countSongs(pack.total)}`
      : countSongs(pack.total);
  return pack.kind === 'track' ? pack.subtitle : `${pack.subtitle} · ${count}`;
}

/** Zwischen 0 und 1. */
export function progressOf({ done, running, total }: PackView): number {
  return total === 0 ? 0 : Math.min(1, (done + running) / total);
}
