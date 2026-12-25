/**
 * Gehört die Musik nur zu diesem Rechner? Im Browser nie. Die Desktop-App
 * tauscht dieses Modul aus und bringt Sonora dann selbst mit. Die Oberfläche
 * lässt nur weg, was dort keinen Sinn hat: Dateien herunterladen, die schon da
 * sind, andere Konten und Zugänge für andere Geräte.
 */
export function isStandalone(): boolean {
  return false;
}
