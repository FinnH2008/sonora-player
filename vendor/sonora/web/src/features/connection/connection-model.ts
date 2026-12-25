import { serverOrigin } from '../../utils/server-origin.js';

export interface PageAddress {
  protocol: string;
  hostname: string;
  port: string;
}

export type ConnectionKind =
  /** Nur auf diesem Gerät, da liest niemand mit. */
  | 'local'
  /** Verschlüsselt, mit unserem oder einem anderen Zertifikat. */
  | 'secure'
  /** Lesbar für alle im selben Netz. */
  | 'open';

export function connectionKind(page: PageAddress): ConnectionKind {
  if (page.protocol === 'https:') return 'secure';
  return page.hostname === 'localhost' ||
    page.hostname === '127.0.0.1' ||
    page.hostname === '[::1]'
    ? 'local'
    : 'open';
}

/** Die Adresse des Servers; in der Windows-App ist sie nicht die der Seite. */
export function serverAddress(): PageAddress | null {
  const origin = typeof window === 'undefined' ? '' : serverOrigin();
  return URL.canParse(origin) ? new URL(origin) : null;
}

/** Wie der Server gerade erreicht wird. */
export function currentConnection(): ConnectionKind {
  const address = serverAddress();
  return address ? connectionKind(address) : 'local';
}

/** Dieselbe Adresse, nur verschlüsselt. */
export function secureOrigin(page: PageAddress, port: number): string {
  return `https://${page.hostname}${port === 443 ? '' : `:${String(port)}`}`;
}

export const CERTIFICATE_STEPS: ReadonlyArray<{
  device: string;
  steps: readonly string[];
}> = [
  {
    device: 'iPhone und iPad',
    steps: [
      'Zertifikat in Safari laden und „Zulassen“ tippen.',
      'Einstellungen öffnen, oben „Profil geladen“ wählen und installieren.',
      'Allgemein, Info, Zertifikatsvertrauenseinstellungen: Sonora einschalten.',
    ],
  },
  {
    device: 'Android',
    steps: [
      'Zertifikat laden.',
      'In den Einstellungen nach „CA-Zertifikat“ suchen und die Datei auswählen.',
    ],
  },
  {
    device: 'Windows',
    steps: [
      'Zertifikat laden, doppelt anklicken und „Zertifikat installieren“ wählen.',
      'Als Speicher „Vertrauenswürdige Stammzertifizierungsstellen“ angeben.',
    ],
  },
  {
    device: 'Mac',
    steps: [
      'Zertifikat laden und doppelt anklicken.',
      'In der Schlüsselbundverwaltung Sonora öffnen und „Immer vertrauen“ wählen.',
    ],
  },
];
