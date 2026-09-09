import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    exclude: [...configDefaults.exclude, 'dist/**'],
    globalSetup: ['./tests/globalSetup.ts'],
    hookTimeout: 30_000,
    testTimeout: 30_000
  }
});
