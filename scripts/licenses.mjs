/**
 * Schreibt THIRD-PARTY.txt: die Lizenzen aller Pakete, die in der App stecken.
 * Vorher `scripts/build-ffmpeg.sh` und `node scripts/fetch-node.mjs`.
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const BUNDLED = [
  '@fastify/cookie',
  '@fastify/static',
  '@noble/hashes',
  '@tanstack/react-query',
  'better-sqlite3',
  'fastify',
  'motion',
  'music-metadata',
  'react',
  'react-dom',
  'tailwindcss',
  'unorm',
  'zod',
];

function findPackage(name, from) {
  const paths = createRequire(path.join(from, 'x.js')).resolve.paths(name);
  for (const base of paths ?? []) {
    const directory = path.join(base, name);
    if (fs.existsSync(path.join(directory, 'package.json'))) {
      return fs.realpathSync(directory);
    }
  }
  throw new Error(`Paket fehlt: ${name}`);
}

const found = new Map();
function collect(name, from) {
  if (found.has(name)) return;
  const directory = findPackage(name, from);
  const { version, license, dependencies } = JSON.parse(
    fs.readFileSync(path.join(directory, 'package.json'), 'utf8'),
  );
  const file = fs
    .readdirSync(directory)
    .find((entry) => /^licen[cs]e/i.test(entry));
  found.set(name, {
    version,
    license,
    text: file
      ? fs.readFileSync(path.join(directory, file), 'utf8').trim()
      : `Lizenz: ${license}`,
  });
  // better-sqlite3 lädt mit seinen Paketen nur fertige Dateien. Die stecken nicht in der App.
  if (name === 'better-sqlite3') return;
  for (const child of Object.keys(dependencies ?? {})) {
    if (child !== 'tslib' && !child.startsWith('@types/')) {
      collect(child, directory);
    }
  }
}
for (const name of BUNDLED) collect(name, root);

const fonts = path.join(root, 'vendor/sonora/web/public/fonts');
const parts = [
  `Sonora für Android steht unter der AGPL-3.0-only (siehe LICENSE).
Darin stecken diese freien Programme, Pakete und Schriften.

FFmpeg 8.0.1 liegt als eigenes Programm bei, gebaut mit scripts/build-ffmpeg.sh
unter der LGPL-2.1 oder neuer. Darin: LAME 3.100 (LGPL-2.0 oder neuer) und Opus
1.5.2 (BSD-3-Clause). Quelltexte: https://github.com/FFmpeg/FFmpeg (n8.0.1),
https://lame.sourceforge.io, https://github.com/xiph/opus (v1.5.2)

Node.js 18.20.4 stammt aus https://github.com/nodejs-mobile/nodejs-mobile und
steht unter der MIT-Lizenz. SQLite ist gemeinfrei. Die C++-Bibliothek von LLVM
(libc++) steht unter Apache-2.0 mit LLVM-Ausnahme.`,
  ...[
    ['FFmpeg 8.0.1 (LGPL-2.1-or-later)', 'build/ffmpeg/ffmpeg-8.0.1/COPYING.LGPLv2.1'],
    ['LAME 3.100 (LGPL-2.0-or-later)', 'build/ffmpeg/lame-3.100/COPYING'],
    ['Opus 1.5.2 (BSD-3-Clause)', 'build/ffmpeg/opus-1.5.2/COPYING'],
    ['Node.js 18.20.4 (MIT und weitere)', 'build/node-host/LICENSE'],
  ].map(
    ([title, file]) =>
      `${title}\n\n${fs.readFileSync(path.join(root, file), 'utf8').trim()}`,
  ),
  ...[...found]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(
      ([name, { version, license, text }]) =>
        `${name} ${version} (${license})\n\n${text}`,
    ),
  ...['Inter', 'InterTight'].map(
    (name) =>
      `Schrift ${name} (OFL-1.1)\n\n${fs.readFileSync(path.join(fonts, `OFL-${name}.txt`), 'utf8').trim()}`,
  ),
];
fs.writeFileSync(
  path.join(root, 'THIRD-PARTY.txt'),
  `${parts.join(`\n\n${'-'.repeat(78)}\n\n`)}\n`,
);
console.log([...found].map(([n, p]) => `${n} ${p.license}`).join('\n'));
