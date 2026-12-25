import { z } from 'zod';

type RawIssue = Parameters<z.core.$ZodErrorMap>[0];

function limitMessage(
  origin: string,
  limit: number | bigint,
  isMinimum: boolean,
): string {
  const amount = String(limit);
  if (origin === 'string') {
    if (isMinimum && Number(limit) <= 1) {
      return 'Hier fehlt noch etwas.';
    }
    return isMinimum
      ? `Das ist zu kurz, es braucht mindestens ${amount} Zeichen.`
      : `Das ist zu lang, höchstens ${amount} Zeichen.`;
  }
  if (origin === 'array' || origin === 'set') {
    return isMinimum
      ? `Wähle mindestens ${amount} aus.`
      : `Das sind zu viele, höchstens ${amount}.`;
  }
  return isMinimum
    ? `Der Wert muss mindestens ${amount} sein.`
    : `Der Wert darf höchstens ${amount} sein.`;
}

/** German wording for rules that bring no message of their own. */
export function describeValidationIssue(issue: RawIssue): string {
  switch (issue.code) {
    case 'too_small':
      return limitMessage(issue.origin, issue.minimum, true);
    case 'too_big':
      return limitMessage(issue.origin, issue.maximum, false);
    case 'invalid_type':
      return issue.input === undefined
        ? 'Es fehlt eine Angabe.'
        : 'Eine Angabe hat das falsche Format.';
    case 'invalid_format':
      return issue.format === 'url'
        ? 'Das ist keine gültige Adresse.'
        : 'Eine Angabe hat das falsche Format.';
    case 'invalid_value':
      return 'Diese Auswahl gibt es nicht.';
    case 'unrecognized_keys':
      return `Diese Angaben kennt Sonora nicht: ${issue.keys.join(', ')}.`;
    default:
      return 'Eine Angabe ist ungültig.';
  }
}

/** Applies the wording to every schema, it reaches the web app unchanged. */
export function applyGermanValidationMessages(): void {
  z.config({ customError: describeValidationIssue });
}
