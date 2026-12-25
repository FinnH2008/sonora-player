import path from 'node:path';

const vendor = (part: string) =>
  path.join(import.meta.dirname, 'vendor/sonora', part);

/** Wo die Pakete von Sonora liegen und womit die App `better-sqlite3` lädt. */
export const engineAliases = [
  { find: '@sonora/core', replacement: vendor('core/src/index.ts') },
  { find: '@sonora/db', replacement: vendor('db/src/index.ts') },
  { find: '@sonora/scanner', replacement: vendor('scanner/src/index.ts') },
  { find: '@sonora/subsonic', replacement: vendor('subsonic/src/index.ts') },
  {
    find: /^better-sqlite3$/,
    replacement: path.join(import.meta.dirname, 'src/engine/sqlite.ts'),
  },
  {
    find: 'better-sqlite3-original',
    replacement: path.join(
      import.meta.dirname,
      'node_modules/better-sqlite3/lib/index.js',
    ),
  },
];
