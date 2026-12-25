/**
 * Die Adresse, unter der andere Geräte diesen Server erreichen. Im Browser ist
 * das die Adresse der Seite. Die Desktop-App bringt die Oberfläche selbst mit
 * und tauscht dieses Modul gegen eines, das ihren Server kennt.
 */
export function serverOrigin(): string {
  return window.location.origin;
}
