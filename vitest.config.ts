import { defineConfig } from 'vitest/config';
import { engineAliases } from './vite.aliases.js';

export default defineConfig({
  resolve: { alias: engineAliases },
  test: { include: ['tests/**/*.test.ts'] },
});
