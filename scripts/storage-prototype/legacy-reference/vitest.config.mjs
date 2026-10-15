import { fileURLToPath } from 'node:url';
export default {
  resolve: { alias: { vitest: fileURLToPath(new URL('../../../backend/node_modules/vitest/dist/index.js', import.meta.url)) } },
  test: { include: ['scripts/storage-prototype/legacy-reference/*.test.ts'], globalSetup: [], maxWorkers: 1, fileParallelism: false }
};
