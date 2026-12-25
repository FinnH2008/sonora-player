import { transformAsync } from '@babel/core';
import unicodeProperties from '@babel/plugin-transform-unicode-property-regex';
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { engineAliases } from './vite.aliases.js';

const root = import.meta.dirname;

/** Der Kern liest seine Tabellen beim Start aus einzelnen SQL-Dateien. */
function migrations(): Plugin {
  return {
    name: 'sonora-migrations',
    closeBundle() {
      fs.cpSync(
        path.join(root, 'vendor/sonora/db/migrations'),
        path.join(root, 'dist/engine/migrations'),
        { recursive: true },
      );
    },
  };
}

/** Node für Android kennt kein `\\p{L}` in Regexen, siehe src/engine/without-icu.ts. */
function plainRegexes(): Plugin {
  return {
    name: 'sonora-plain-regexes',
    async renderChunk(code) {
      if (!code.includes('\\p{')) return null;
      const result = await transformAsync(code, {
        babelrc: false,
        configFile: false,
        compact: false,
        sourceType: 'module',
        plugins: [unicodeProperties],
      });
      return result?.code ? { code: result.code, map: null } : null;
    },
  };
}

/** Der Sonora-Kern, der in der App auf Node läuft. */
export default defineConfig({
  ssr: { noExternal: true, target: 'node' },
  resolve: { alias: engineAliases },
  plugins: [plainRegexes(), migrations()],
  publicDir: false,
  build: {
    ssr: 'src/engine/index.ts',
    outDir: 'dist/engine',
    emptyOutDir: true,
    target: 'node18',
    rollupOptions: { output: { format: 'es', entryFileNames: 'index.mjs', chunkFileNames: '[name]-[hash].mjs' } },
  },
});
