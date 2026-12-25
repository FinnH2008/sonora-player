export type ServerSystem =
  'linux' | 'synology' | 'unraid' | 'truenas' | 'casaos' | 'windows';

/** Wie ein Musikordner auf dem jeweiligen System üblicherweise heißt. */
export const SERVER_SYSTEMS: readonly {
  id: ServerSystem;
  label: string;
  example: string;
}[] = [
  { id: 'linux', label: 'Linux', example: '/mnt/media/Musik' },
  { id: 'synology', label: 'Synology', example: '/volume1/music' },
  { id: 'unraid', label: 'Unraid', example: '/mnt/user/musik' },
  { id: 'truenas', label: 'TrueNAS', example: '/mnt/tank/musik' },
  { id: 'casaos', label: 'CasaOS', example: '/DATA/Media/Music' },
  { id: 'windows', label: 'Windows', example: 'D:/Musik' },
];

export function examplePath(system: ServerSystem): string {
  return (
    SERVER_SYSTEMS.find(({ id }) => id === system)?.example ??
    '/mnt/media/Musik'
  );
}

/** Räumt eine Eingabe auf, ohne ihren Sinn zu ändern. */
export function cleanHostPath(input: string): string {
  const path = input
    .replace(/[\r\n]+/g, '')
    .trim()
    .replace(/^(["'])(.*)\1$/, '$2');
  // Docker nimmt Windows-Pfade auch mit „/“, und das übersteht jede Datei.
  return /^[a-z]:[\\/]/i.test(path) ? path.replaceAll('\\', '/') : path;
}

/** Was an einem Pfad nicht stimmen kann; `null`, wenn er brauchbar aussieht. */
export function hostPathProblem(input: string): string | null {
  const path = cleanHostPath(input);
  if (path === '') return null;
  if (/^(?:\\\\|\/\/|[a-z]{2,}:\/\/)/i.test(path)) {
    return 'Das ist eine Netzwerkfreigabe. Binde sie zuerst auf dem Server ein und nimm dann den Ordner, unter dem sie dort liegt.';
  }
  if (path.startsWith('~')) {
    return 'Schreib den Pfad aus, zum Beispiel /home/name/Musik statt ~/Musik.';
  }
  if (path === '/') {
    return 'Das wäre der ganze Server. Gib den Ordner an, in dem deine Musik liegt.';
  }
  const isWindows = /^[a-z]:\//i.test(path);
  if (!isWindows && !path.startsWith('/')) {
    return 'Der Pfad muss vollständig sein und mit / beginnen, zum Beispiel /mnt/media/Musik.';
  }
  if (path.slice(isWindows ? 2 : 0).includes(':')) {
    return 'Mit einem Doppelpunkt im Pfad kommt Docker nicht zurecht. Benenne den Ordner um.';
  }
  return null;
}

/**
 * Zeile für die Datei .env. In einfachen Anführungszeichen nimmt Docker
 * Compose Leerzeichen, Dollarzeichen und Backslashes wörtlich.
 */
export function musicPathLine(input: string, example: string): string {
  const path = cleanHostPath(input) || example;
  return `MUSIC_HOST_PATH='${path.replaceAll("'", "\\'")}'`;
}
