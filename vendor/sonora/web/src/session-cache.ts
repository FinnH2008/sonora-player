import type { QueryClient } from '@tanstack/react-query';
import type { PublicUserDto } from './client.js';

export const SESSION_BOOTSTRAP_QUERY_KEY = ['auth', 'bootstrap'] as const;

export interface SessionBootstrap {
  authenticated: boolean;
  user: PublicUserDto | null;
  setupRequired: boolean;
  setupTokenRequired: boolean;
}

const REMEMBERED_SESSION_KEY = 'sonora:last-session';

function isRememberedUser(value: unknown): value is PublicUserDto {
  return (
    typeof value === 'object' &&
    value !== null &&
    'id' in value &&
    typeof value.id === 'string' &&
    'username' in value &&
    typeof value.username === 'string' &&
    'roleName' in value &&
    typeof value.roleName === 'string'
  );
}

/**
 * Die zuletzt bestätigte Sitzung. Damit steht die App beim Öffnen sofort da,
 * statt erst auf den Server zu warten. Gespeichert ist nur, wer angemeldet
 * war, kein Zugangsschlüssel: Ob die Sitzung noch gilt, entscheidet weiter der
 * Server, und ohne ihn kommen keine Daten.
 */
export function loadRememberedSession(): SessionBootstrap | undefined {
  try {
    const raw = window.localStorage.getItem(REMEMBERED_SESSION_KEY);
    const user: unknown = raw ? JSON.parse(raw) : null;
    if (!isRememberedUser(user)) return undefined;
    return {
      authenticated: true,
      user,
      setupRequired: false,
      setupTokenRequired: false,
    };
  } catch {
    return undefined;
  }
}

/** Merkt sich die Sitzung oder vergisst sie nach dem Abmelden. */
export function rememberSession(user: PublicUserDto | null): void {
  try {
    if (user) {
      window.localStorage.setItem(REMEMBERED_SESSION_KEY, JSON.stringify(user));
    } else {
      window.localStorage.removeItem(REMEMBERED_SESSION_KEY);
    }
  } catch {
    // Ohne Speicher (z. B. privates Fenster) startet die App wie bisher.
  }
}

/**
 * Wechselt die Sitzung (Anmelden/Abmelden), ohne die Anmeldeabfrage selbst
 * zu verwerfen: Daten des alten Kontos werden entfernt, der Sitzungsstatus
 * wird sofort gesetzt (die Oberfläche schaltet ohne Neuladen um) und danach
 * beim Server bestätigt.
 */
export function applySessionChange(
  queryClient: QueryClient,
  user: PublicUserDto | null,
): void {
  queryClient.removeQueries({
    predicate: (query) => query.queryKey[0] !== 'auth',
  });
  queryClient.setQueryData<SessionBootstrap>(
    SESSION_BOOTSTRAP_QUERY_KEY,
    (prev) => ({
      setupRequired: false,
      setupTokenRequired: false,
      ...prev,
      authenticated: user !== null,
      user,
    }),
  );
  void queryClient.invalidateQueries({ queryKey: ['auth'] });
}
