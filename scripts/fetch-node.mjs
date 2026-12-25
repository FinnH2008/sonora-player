/**
 * Lädt Node.js für Android (nodejs-mobile) und legt die Bibliotheken zur App.
 * Dazu dieselbe Fassung für diesen Rechner: Damit laufen die Tests des Kerns.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const VERSION = 'v18.20.4';
const SHA256 =
  'bd7321eaa1a7602fbe0bb87302df2d79d87835cf4363fbdd17c350dbb485c2af';
const ABIS = ['arm64-v8a', 'x86_64'];

const HOST_SHA256 =
  '592eb35c352c7c0c8c4b2ecf9c19d615e78de68c20b660eb74bd85f8c8395063';

const root = path.resolve(import.meta.dirname, '..');

/** Lädt ein Archiv, prüft es und packt es aus, sofern es noch fehlt. */
async function fetchArchive(name, url, sha256, unpack) {
  const target = path.join(root, 'build', name);
  if (fs.existsSync(target)) return target;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  const data = Buffer.from(await response.arrayBuffer());
  if (createHash('sha256').update(data).digest('hex') !== sha256) {
    throw new Error(`Prüfsumme stimmt nicht: ${url}`);
  }
  const partial = `${target}.teil`;
  fs.mkdirSync(partial, { recursive: true });
  const archive = path.join(partial, 'archiv');
  fs.writeFileSync(archive, data);
  unpack(archive, partial);
  fs.rmSync(archive);
  fs.renameSync(partial, target);
  return target;
}

const [android] = await Promise.all([
  fetchArchive(
    'node',
    `https://github.com/nodejs-mobile/nodejs-mobile/releases/download/${VERSION}/nodejs-mobile-${VERSION}-android.zip`,
    SHA256,
    (file, target) => execFileSync('unzip', ['-qo', file, '-d', target]),
  ),
  fetchArchive(
    'node-host',
    `https://nodejs.org/dist/${VERSION}/node-${VERSION}-linux-x64.tar.xz`,
    HOST_SHA256,
    (file, target) =>
      execFileSync('tar', ['xJf', file, '-C', target, '--strip-components=1']),
  ),
]);
for (const abi of ABIS) {
  const libs = path.join(root, 'app/src/main/jniLibs', abi);
  fs.mkdirSync(libs, { recursive: true });
  fs.copyFileSync(
    path.join(android, 'bin', abi, 'libnode.so'),
    path.join(libs, 'libnode.so'),
  );
}
