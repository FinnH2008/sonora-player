// Prüft das lokale Backend gegen die Schemas aus Sonora. Aufruf wie build.mjs.
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const sonora = path.resolve(process.argv[2] ?? process.env.SONORA_DIR ?? path.join(here, '../../Sonora---Audio'));
const entry = createRequire(path.join(sonora, 'package.json')).resolve('vitest/node');
const { startVitest } = await import(pathToFileURL(entry).href);
const vitest = await startVitest('test', [], { root: here, watch: false, config: false }, {
  resolve: {
    alias: {
      '@sonora/core': path.join(sonora, 'packages/core/src/index.ts'),
      vitest: path.join(sonora, 'node_modules/vitest'),
    },
  },
  server: { fs: { strict: false } },
});
await vitest?.close();
