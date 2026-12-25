import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { defineConfig, normalizePath, type Plugin } from 'vite';
import { PATCHES } from './src/web/patches.js';

const root = import.meta.dirname;
const vendor = normalizePath(path.join(root, 'vendor/sonora/web/src'));

/** Teile der Weboberfläche, die in der App anders arbeiten. */
const REPLACED = new Map([
  ['utils/app-features', 'src/web/app-features.ts'],
  ['utils/server-origin', 'src/web/server-origin.ts'],
]);

/**
 * Setzt ein, was die App anders macht. Fehlt eine Stelle, weil sich Sonora dort
 * geändert hat, bricht der Bau ab, statt sie still zu verlieren.
 */
function androidParts(): Plugin {
  const missing = new Set([...REPLACED.keys(), ...Object.keys(PATCHES)]);
  return {
    name: 'sonora-android-parts',
    enforce: 'pre',
    resolveId(source, importer) {
      if (!importer || !source.startsWith('.')) return null;
      if (!normalizePath(importer).startsWith(vendor)) return null;
      const target = normalizePath(
        path.relative(vendor, path.resolve(path.dirname(importer), source)),
      ).replace(/\.js$/, '');
      const own = REPLACED.get(target);
      if (!own) return null;
      missing.delete(target);
      return path.join(root, own);
    },
    transform(code, id) {
      const name = path.posix.relative(vendor, normalizePath(id));
      const patches = PATCHES[name];
      if (!patches) return null;
      missing.delete(name);
      let result = code;
      for (const [from, to] of patches) {
        const count = result.split(from).length - 1;
        if (count !== 1) {
          this.error(`${name}: ${String(count)} statt 1 Treffer für „${from}“`);
        }
        result = result.replace(from, () => to);
      }
      return { code: result, map: null };
    },
    buildEnd(error) {
      if (!error && missing.size > 0) {
        this.error(`Nicht angepasst: ${[...missing].join(', ')}`);
      }
    },
  };
}

/** Eine Oberfläche für beide: die App selbst und Party-Gäste im Browser. */
export default defineConfig({
  root: path.join(root, 'vendor/sonora/web'),
  plugins: [androidParts(), react(), tailwindcss()],
  resolve: {
    alias: {
      '@sonora/core': path.join(root, 'vendor/sonora/core/src/index.ts'),
      '@app': path.join(root, 'src/web'),
      react: path.join(root, 'node_modules/react'),
    },
  },
  build: {
    outDir: path.join(root, 'dist/page'),
    emptyOutDir: true,
    // Ältere WebViews werden in MainActivity.kt abgewiesen.
    target: 'chrome111',
  },
});
