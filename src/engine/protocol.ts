/**
 * App und Kern sprechen über eine Leitung im Datenordner der App, eine Zeile
 * JSON je Nachricht. Gegenstück in Kotlin: Engine.kt
 */
export type ToEngine =
  /** Ordner mit Musik. Kommt beim Start und wenn Android neue Musik meldet. */
  | { type: 'music'; folders: string[] }
  /** Die Klanganalyse rechnet lange und läuft nur am Ladekabel. */
  | { type: 'charging'; value: boolean };

export type FromEngine =
  | { type: 'ready'; origin: string; token: string }
  /** Etwas an der Mediathek hat sich geändert, die Oberfläche soll nachladen. */
  | { type: 'changed' }
  /** Dann muss das Handy wach sein. `null`: kein Wecker gestellt. */
  | { type: 'alarm'; at: number | null };
