/** Stellen der Sonora-Oberfläche, die auf dem Handy anders sind: vorher, nachher. */
export const PATCHES: Record<string, readonly (readonly [string, string])[]> = {
  'main.tsx': [
    ["import { ConfigError }", "import '@app/boot.js';\nimport { ConfigError }"],
    [
      'createRoot(rootElement).render(',
      'window.sonoraRefresh = () => void queryClient.invalidateQueries();\ncreateRoot(rootElement).render(',
    ],
    // Die App liefert alles selbst. Ein zweiter Zwischenspeicher zeigte nach Updates Altes.
    [
      'import.meta.env.PROD &&',
      "import.meta.env.PROD &&\n  window.location.hostname !== '127.0.0.1' &&",
    ],
  ],
  'studio/MoreSheet.tsx': [
    [
      "import { isStandalone }",
      "import { AppRows } from '@app/AppRows.js';\nimport { isStandalone }",
    ],
    ['Musik von diesem Rechner', 'Musik auf diesem Handy'],
    [
      '      {isStandalone() ? null : (',
      '      {window.SonoraNative ? <AppRows Row={Row} onClose={onClose} /> : null}\n      {isStandalone() ? null : (',
    ],
  ],
  'features/admin/MusicPanel.tsx': [
    [
      `Weitere Ordner wählst du oben links unter „Auf diesem Rechner“
              aus.`,
      'Kopiere Musik in den Speicher oder auf die SD-Karte. Sonora findet sie von selbst.',
    ],
  ],
  'features/admin/ai-model.ts': [
    [
      'Sonora findet kein Ollama auf diesem Rechner. Installiere es von ollama.com und starte es.',
      'Die KI ist zu groß für das Handy. Installiere Ollama auf einem Computer im Heimnetz und trage unten seine Adresse ein.',
    ],
  ],
  'features/playlists/DescribePage.tsx': [
    [
      'Installiere Ollama auf diesem Rechner und schalte sie in der Verwaltung unter „KI“ ein.',
      'Sie läuft über Ollama auf einem Computer im Heimnetz. Einschalten kannst du sie in der Verwaltung unter „KI“.',
    ],
  ],
  'features/alarm/AlarmView.tsx': [
    [
      'Dafür muss der Rechner an sein und Sonora laufen.',
      'Dafür muss das Handy an und im WLAN sein.',
    ],
  ],
  'features/radio/StationDirectory.tsx': [["'dieser Rechner'", "'das Handy'"]],
};
