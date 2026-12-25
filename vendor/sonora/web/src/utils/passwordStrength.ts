export function evaluatePasswordStrength(password: string): {
  score: number;
  label: string;
} {
  if (password.length < 8) {
    return { score: 1, label: 'Mindestens 8 Zeichen' };
  }
  let score = 2;
  if (password.length >= 12) score += 1;
  if (/[A-Z]/.test(password) && /[a-z]/.test(password)) score += 1;
  if (/[0-9]/.test(password) || /[^A-Za-z0-9]/.test(password)) score += 1;

  if (score >= 5) return { score, label: 'Sehr sicher' };
  if (score >= 4) return { score, label: 'Sicher' };
  return { score, label: 'Geht, ab 12 Zeichen ist es sicherer' };
}

/** Ohne leicht verwechselbare Zeichen (0/O, 1/l/I). */
const PASSWORD_ALPHABET =
  'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
const GROUPS = 4;
const GROUP_LENGTH = 4;

/** Zufälliges Passwort in Vierergruppen, gut abzuschreiben. */
export function suggestPassword(): string {
  const chars: string[] = [];
  // Werte über dem letzten Vielfachen verwerfen, damit jedes Zeichen gleich oft vorkommt.
  const limit = 256 - (256 % PASSWORD_ALPHABET.length);
  while (chars.length < GROUPS * GROUP_LENGTH) {
    for (const byte of crypto.getRandomValues(new Uint8Array(32))) {
      if (byte >= limit || chars.length >= GROUPS * GROUP_LENGTH) continue;
      chars.push(PASSWORD_ALPHABET.charAt(byte % PASSWORD_ALPHABET.length));
    }
  }
  return Array.from({ length: GROUPS }, (_, group) =>
    chars.slice(group * GROUP_LENGTH, (group + 1) * GROUP_LENGTH).join(''),
  ).join('-');
}
