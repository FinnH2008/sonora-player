/**
 * Ersetzt `utils/app-features`: Dieselbe Oberfläche sehen auch Party-Gäste auf
 * ihrem Handy. Nur in der App selbst kommt sie von dieser Adresse.
 */
export function isStandalone(): boolean {
  return window.location.hostname === '127.0.0.1';
}
