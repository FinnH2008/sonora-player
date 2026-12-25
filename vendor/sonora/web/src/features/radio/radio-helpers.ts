import type { InternetRadioStation, RadioStreamCodec } from '@sonora/core';

/** Lichtfarben der Sender. Jeder Sender behält seine Farbe. */
const STATION_TINTS = [
  '#e0523a',
  '#3f7fd9',
  '#2fa38d',
  '#9a62d6',
  '#d98a2b',
  '#d14f86',
  '#5a9e3f',
] as const;

export function stationTint(name: string): string {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return STATION_TINTS[hash % STATION_TINTS.length] ?? STATION_TINTS[0];
}

export function stationInitials(name: string): string {
  const words = name
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ');
  const [first = '', second = ''] = words;
  return (second ? first.slice(0, 1) + second.slice(0, 1) : first.slice(0, 2))
    .toUpperCase()
    .padEnd(1, 'R');
}

/** „Jazz, Deutschland“ */
export function describeStation(station: {
  genre: string | null;
  country: string | null;
}): string {
  return (
    [station.genre, station.country].filter(Boolean).join(', ') ||
    'Internetradio'
  );
}

export function describeStreamQuality(station: {
  codec: RadioStreamCodec;
  bitrateKbps: number | null;
}): string | null {
  if (station.codec === 'flac') return 'Verlustfrei';
  return station.bitrateKbps ? `${String(station.bitrateKbps)} kbit/s` : null;
}

/** Auf der Skala stehen Lieblingssender zuerst, dann alphabetisch. */
export function sortForDial(
  stations: readonly InternetRadioStation[],
): InternetRadioStation[] {
  return [...stations].sort(
    (a, b) =>
      Number(b.isFavorite) - Number(a.isFavorite) ||
      a.name.localeCompare(b.name, 'de'),
  );
}

/** 0 = genau auf dem Sender, 1 = genau dazwischen: So stark rauscht es. */
export function detuning(position: number, count: number): number {
  if (count === 0) return 1;
  const nearest = Math.max(0, Math.min(count - 1, Math.round(position)));
  return Math.min(1, Math.abs(position - nearest) * 2);
}

/** Adresse, unter der auch Lautsprecher im Heimnetz den Sender abspielen. */
export function buildSpeakerStreamUrl(
  station: Pick<InternetRadioStation, 'id' | 'codec'>,
  origin: string,
): string {
  const extension =
    station.codec === 'unknown' ? 'mp3' : (station.codec satisfies string);
  return `${origin}/dlna/radio/${encodeURIComponent(station.id)}.${extension}`;
}
