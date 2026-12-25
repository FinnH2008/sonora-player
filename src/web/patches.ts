/** Stellen der Sonora-Oberfläche, die auf dem Handy anders sind: vorher, nachher. */
export const PATCHES: Record<string, readonly (readonly [string, string])[]> = {
  'main.tsx': [
    ["import { ConfigError }", "import '@app/boot.js';\nimport { KofferSheet } from '@app/koffer/KofferSheet.js';\nimport { ConfigError }"],
    ['        <App />', '        <App />\n        {window.SonoraNative ? <KofferSheet /> : null}'],
    [
      'createRoot(rootElement).render(',
`window.sonoraRefresh = () =>
  void queryClient.invalidateQueries({
    // Der Koffer zeigt den Server, nicht die Musik auf dem Handy.
    predicate: ({ queryKey }) => queryKey[0] !== 'koffer',
  });
createRoot(rootElement).render(`,
    ],
    // Die App liefert alles selbst. Ein zweiter Zwischenspeicher zeigte nach Updates Altes.
    [
      'import.meta.env.PROD &&',
      "import.meta.env.PROD &&\n  window.location.hostname !== '127.0.0.1' &&",
    ],
  ],
  // Sonst fehlen die Abstände und Größen, die nur in src/web vorkommen.
  'index.css': [
    [
      "@import 'tailwindcss';",
      "@import 'tailwindcss';\n@source '../../../../src/web';",
    ],
  ],
  'studio/MoreSheet.tsx': [
    [
      "import { isStandalone }",
      "import { AppRows } from '@app/AppRows.js';\nimport { openKoffer } from '@app/koffer/api.js';\nimport { CaseIcon } from '@app/koffer/CaseIcon.js';\nimport { isStandalone }",
    ],
    ["id: StudioNavSection | 'speakers';", "id: StudioNavSection | 'speakers' | 'koffer';"],
    [
      '  const list: Destination[] = [',
      `  const list: Destination[] = [
    ...(window.SonoraNative
      ? [
          {
            id: 'koffer' as const,
            label: 'Koffer',
            hint: 'Musik mitnehmen',
            icon: <CaseIcon size={22} />,
            tint: '#f2a65a',
          },
        ]
      : []),`,
    ],
    [
      "if (id === 'speakers') onOpenSpeakers();",
      "if (id === 'koffer') openKoffer();\n    else if (id === 'speakers') onOpenSpeakers();",
    ],
    ['Musik von diesem Rechner', 'Musik auf diesem Handy'],
    [
      '      {isStandalone() ? null : (',
      '      {window.SonoraNative ? <AppRows Row={Row} onClose={onClose} /> : null}\n      {isStandalone() ? null : (',
    ],
  ],
  'features/catalog/HomeCatalogView.tsx': [
    [
      "import { sonoraApi }",
      "import { openKoffer } from '@app/koffer/api.js';\nimport { sonoraApi }",
    ],
    [
      `              Lege deine eigenen Lieder (FLAC, MP3, WAV, M4A, Opus) in{' '}
              <code className="sn-text-primary font-mono">/music</code> ab oder
              binde weitere Ordner unter „Verwaltung“ ein.`,
      `              Kopiere Musik auf das Handy oder die SD-Karte, Sonora findet sie
              von selbst. Oder hol sie mit dem Koffer von deinem Server.`,
    ],
    ['{props.onOpenSetup ? (', '{window.SonoraNative ? ('],
    ['onClick={props.onOpenSetup}', 'onClick={openKoffer}'],
    ['Einrichtungs-Assistent starten', 'Koffer packen'],
    ['{props.onOpenAdmin ? (', '{!window.SonoraNative && props.onOpenAdmin ? ('],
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
