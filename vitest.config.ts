import { defineConfig } from 'vitest/config';
import { engineAliases } from './vite.aliases.js';

export default defineConfig({
  resolve: { alias: engineAliases },
  test: {
    // Einlesen und Klanganalyse dauern auf langsamen Rechnern.
    testTimeout: 60_000,
    include: ['tests/**/*.test.ts'],
  },
});
