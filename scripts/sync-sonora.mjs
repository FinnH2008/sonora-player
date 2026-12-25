/**
 * Holt Oberfläche und Kern aus einem Sonora-Checkout nach vendor/sonora.
 *
 *   node scripts/sync-sonora.mjs ../sonora
 *
 * Unter vendor/ wird nichts von Hand geändert: Was die Desktop-App anders
 * macht, liegt in src/web und wird beim Bauen eingesetzt (vite.config.ts).
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.resolve(process.argv[2] ?? '../sonora');
const target = path.join(root, 'vendor/sonora');

if (!fs.existsSync(path.join(source, 'packages/web/src/App.tsx'))) {
  console.error(`Kein Sonora-Checkout: ${source}`);
  process.exit(1);
}

const git = (...args) =>
  execFileSync('git', ['-C', source, ...args], { encoding: 'utf8' }).trim();
if (git('status', '--porcelain', 'packages') !== '') {
  console.error(
    'Der Checkout hat ungesicherte Änderungen. Bitte erst committen.',
  );
  process.exit(1);
}

fs.rmSync(target, { recursive: true, force: true });
const PARTS = [
  'core/src',
  'db/migrations',
  'db/src',
  'scanner/src',
  'server/src',
  'subsonic/src',
  'web/index.html',
  'web/public',
  'web/src',
];
for (const part of PARTS) {
  fs.cpSync(path.join(source, 'packages', part), path.join(target, part), {
    recursive: true,
    filter: (file) =>
      !file.includes('__tests__') &&
      !file.endsWith('.test.ts') &&
      !file.endsWith('/public/sw.js') &&
      !file.endsWith('manifest.webmanifest'),
  });
}
fs.writeFileSync(
  path.join(target, 'VERSION.json'),
  `${JSON.stringify({ commit: git('rev-parse', 'HEAD') }, null, 2)}\n`,
);
console.log(`Übernommen: ${git('rev-parse', '--short', 'HEAD')}`);
