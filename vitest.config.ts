import { defineConfig } from 'vitest/config';
import { engineAliases } from './vite.aliases.js';

export default defineConfig({
  resolve: { alias: engineAliases },
  test: {
    // Einlesen und Klanganalyse dauern auf langsamen Rechnern.
    testTimeout: 60_000,
    // Jede Probe startet eigene Kerne, und die suchen sich freie Ports.
    fileParallelism: false,
    include: ['tests/**/*.test.ts'],
  },
});
