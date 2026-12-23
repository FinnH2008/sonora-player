// Baut die Sonora-Weboberfläche samt lokalem Backend nach app/src/main/assets/www.
// Aufruf: node web/build.mjs [Pfad zum Sonora-Checkout]   (dort vorher: pnpm install)
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const sonora = path.resolve(process.argv[2] ?? process.env.SONORA_DIR ?? path.join(here, '../../Sonora---Audio'));
const web = path.join(sonora, 'packages/web');
const out = path.join(here, '../app/src/main/assets/www');
const load = async (name) => {
  const require = createRequire(path.join(web, 'package.json'));
  return import(pathToFileURL(require.resolve(name)).href);
};
const { build } = await load('vite');
const react = (await load('@vitejs/plugin-react')).default;
const tailwindcss = (await load('@tailwindcss/vite')).default;

/**
 * Kleine Anpassungen am Original. Jede Stelle muss genau einmal vorkommen, sonst bricht der Build ab:
 * So fällt auf, wenn sich Sonora an einer dieser Stellen geändert hat.
 */
const EMPTY_HINT = 'Kopiere Musik auf das Gerät oder die SD-Karte. Sie erscheint hier von selbst.';
const patches = {
  'src/main.tsx': [
    ['import.meta.env.PROD &&', 'false &&'],
    ['createRoot(rootElement).render(', 'window.sonoraRefresh = () => void queryClient.invalidateQueries();\ncreateRoot(rootElement).render('],
  ],
  // Funktionen, die den Server oder das Netz brauchen, stehen nicht im Menü.
  'src/studio/MoreSheet.tsx': [
    ['  return list;\n}', "  return list.filter((d) => !['radio', 'jam', 'upnp-remote', 'alarm', 'account'].includes(d.id));\n}"],
    ["{isAdmin ? 'Administrator' : 'Mitglied'}", 'Musik auf diesem Gerät'],
    [
      `        <Row
          index={rowIndex}
          icon={<LogoutIcon size={20} />}
          label="Abmelden"
          danger
          onClick={() => {
            onClose();
            onLogout();
          }}
        />`,
      `        <Row
          index={rowIndex++}
          icon={<SparkIcon size={20} />}
          label="Als Startbildschirm"
          trailing={
            <span className="text-[13px] text-[var(--st-text-2)]">
              {window.sonoraLocal.isHome() ? 'An' : 'Aus'}
            </span>
          }
          onClick={() => {
            onClose();
            window.sonoraLocal.toggleHome();
          }}
        />
        <Row
          index={rowIndex}
          icon={<SettingsIcon size={20} />}
          label="Android-Einstellungen"
          onClick={() => {
            onClose();
            window.sonoraLocal.openSettings();
          }}
        />`,
    ],
  ],
  'src/features/history/HistoryView.tsx': [["  { id: 'scrobbling', label: 'ListenBrainz' },\n", '']],
  'src/features/player/LyricsPanel.tsx': [['wurden weder ein eingebetteter Songtext noch\n              eine .lrc-Datei oder ein LRCLIB-Eintrag gefunden.', 'liegt keine gleichnamige .lrc-Datei neben dem Titel.']],
  'src/features/playlists/CreatePlaylist.tsx': [
    ['{CREATE_WAYS.map((way, index) => (', "{CREATE_WAYS.filter((way) => way.id !== 'describe').map((way, index) => ("],
  ],
  // Teilen, Herunterladen, Lautsprecher und Metadaten gibt es nur mit Server.
  'src/design-system/Sheet.tsx': [
    ['  const className = `st-focus flex min-h-[52px] w-full', `  if (
    href ||
    [
      'Als Karte teilen', 'Auf Lautsprecher spielen', 'Metadaten bearbeiten', 'Als M3U-Datei sichern', 'Musik herunterladen',
      'Offline verfügbar machen', 'Offline gespeichert', 'Wird offline gespeichert …',
    ].includes(label)
  ) {
    return null;
  }
  const className = \`st-focus flex min-h-[52px] w-full`],
  ],
  'src/design-system/components.tsx': [
    ['  const contentId = useId();\n\n  function toggle() {\n    const next = !isOpen;\n    if (!isControlled) {\n      setInternalOpen(next);', "  const contentId = useId();\n  if (title === 'Mit Studio-Effekt herunterladen') return null;\n\n  function toggle() {\n    const next = !isOpen;\n    if (!isControlled) {\n      setInternalOpen(next);"],
    ["  const control = (\n    <button\n      id={label ? id : undefined}", "  if (label === 'Für alle sichtbar') return null;\n  const control = (\n    <button\n      id={label ? id : undefined}"],
  ],
  'src/components/TrackActionSheet.tsx': [
    ['analysiert. Starte bei Bedarf die Analyse unter\n                      „Verwaltung“.', 'analysiert.'],
  ],
  'src/features/player/FullscreenPlayer.tsx': [
    ['aria-label="Lied teilen"', 'hidden aria-label="Lied teilen"'],
    ['className="st-focus flex h-11 w-11 cursor-pointer items-center justify-center rounded-full"\n        >\n          <ShareIcon',
      'className="hidden"\n        >\n          <ShareIcon'],
    ['grid w-full max-w-[480px] shrink-0 grid-cols-4 px-4', 'grid w-full max-w-[480px] shrink-0 grid-cols-3 px-4'],
    ['className="st-focus relative flex h-[52px] min-w-0 cursor-pointer flex-col items-center justify-center gap-1 rounded-2xl text-[11px] font-medium"\n          style={{\n            color: upnpCast',
      'className="hidden"\n          style={{\n            color: upnpCast'],
  ],
  'src/features/history/YearStory.tsx': [
    ['className="st-focus mx-auto flex h-12 cursor-pointer items-center gap-2 rounded-full bg-[#f4f4f2] px-6 text-[16px] font-semibold text-[#0b0b0d]"\n        >\n          <ShareIcon',
      'className="hidden"\n        >\n          <ShareIcon'],
  ],
  // Die Galaxie braucht die Klanganalyse des Servers.
  'src/App.tsx': [
    ["    { id: 'galaxy', label: 'Galaxie' },\n", ''],
  ],
  'src/features/catalog/HomeCatalogView.tsx': [
    ['{tracks.length > 0 && props.onOpenGalaxy ? (', '{false && props.onOpenGalaxy ? ('],
    ["Lege deine eigenen Lieder (FLAC, MP3, WAV, M4A, Opus) in{' '}\n              <code className=\"sn-text-primary font-mono\">/music</code> ab oder\n              binde weitere Ordner unter „Verwaltung“ ein.",
      'Kopiere Lieder (FLAC, MP3, WAV, M4A, Opus) auf das Gerät oder die\n              SD-Karte. Sie erscheinen hier von selbst.'],
  ],
  'src/features/catalog/AlbumsView.tsx': [['Scanne deine Mediathek oder binde unter „Verwaltung“ einen Musikordner ein.', EMPTY_HINT]],
  'src/features/catalog/ArtistsView.tsx': [['Scanne deine Mediathek oder binde unter „Verwaltung“ einen Musikordner ein.', EMPTY_HINT]],
  'src/views/TitlesView.tsx': [['Starte einen Scan unter „Verwaltung“ oder wechsle oben auf eine andere Mediathek.', EMPTY_HINT]],
  'src/features/command/CommandPalette.tsx': [
    ['const partyCode = parsePartyCodeCandidate(trimmed);', 'const partyCode = null as ReturnType<typeof parsePartyCodeCandidate>;'],
    ['    const quickActions: CommandPaletteItem[] = [];', `    const serverOnly = ['nav-jam', 'nav-alarm', 'nav-upnp-remote', 'nav-radio', 'nav-account', 'nav-admin'];
    const localActions = staticNavActions.filter((item) => !serverOnly.includes(item.id));
    staticNavActions.splice(0, staticNavActions.length, ...localActions);
    const quickActions: CommandPaletteItem[] = [];`],
  ],
};

function localPatches() {
  const open = new Set(Object.keys(patches));
  return {
    name: 'sonora-local',
    enforce: 'pre',
    transform(code, id) {
      const file = path.relative(web, id.split('?')[0]);
      if (!patches[file]) return null;
      open.delete(file);
      for (const [from, to] of patches[file]) {
        if (code.split(from).length !== 2) this.error(`${file}: Stelle nicht eindeutig gefunden:\n${from}`);
        code = code.replace(from, () => to);
      }
      return code;
    },
    buildEnd(error) {
      if (!error && open.size) this.error(`Nicht angepasst: ${[...open].join(', ')}`);
    },
    transformIndexHtml: { order: 'pre', handler: (html) => html.replace('<head>', '<head>\n    <script src="/boot.js"></script>') },
  };
}

const alias = { '@sonora/core': path.join(sonora, 'packages/core/src/index.ts') };
const target = 'chrome111';

await build({
  configFile: false, root: web, logLevel: 'warn', plugins: [localPatches(), react(), tailwindcss()], resolve: { alias },
  build: { outDir: out, emptyOutDir: true, target, chunkSizeWarningLimit: 2000 },
});
await build({
  configFile: false, root: here, logLevel: 'warn', publicDir: false, resolve: { alias },
  build: {
    outDir: out, emptyOutDir: false, target,
    lib: { entry: path.join(here, 'src/boot.ts'), formats: ['iife'], name: 'sonoraBoot', fileName: () => 'boot.js' },
  },
});

for (const unused of ['sw.js', 'manifest.webmanifest', 'favicon.ico', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png']) {
  fs.rmSync(path.join(out, unused), { force: true });
}
const git = (...args) => execFileSync('git', ['-C', sonora, ...args], { encoding: 'utf8' }).trim();
const changed = git('status', '--porcelain', '--', 'packages') ? ' (mit lokalen Änderungen)' : '';
fs.writeFileSync(path.join(out, 'SONORA_VERSION'), `${git('rev-parse', 'HEAD')}${changed}\n`);
console.log(`Oberfläche gebaut: ${path.relative(process.cwd(), out)}`);
