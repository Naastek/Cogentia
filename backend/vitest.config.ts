import { configDefaults, defineConfig } from 'vitest/config';
import { backendUnitTests } from './tests/helpers/testProjects.js';

export default defineConfig({
  test: {
    exclude: [...configDefaults.exclude, 'dist/**'],
    // Keep the established serial default. Benchmark concurrency explicitly with
    // --fileParallelism --maxWorkers=2; individual test cases remain serial.
    fileParallelism: false,
    hookTimeout: 30_000,
    testTimeout: 30_000,
    projects: [
      { extends: true, test: { name: 'unit', include: backendUnitTests } },
      {
        extends: true,
        test: {
          name: 'database',
          exclude: [...configDefaults.exclude, 'dist/**', ...backendUnitTests],
          globalSetup: ['./tests/globalSetup.ts']
        }
      }
    ]
  }
});
