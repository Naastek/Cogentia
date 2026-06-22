import path from 'node:path';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    environmentOptions: {
      jsdom: {
        url: 'http://127.0.0.1:5173/'
      }
    },
    setupFiles: './src/test/setup.ts',
    globals: true
  },
  resolve: {
    alias: {
      '@ds': path.resolve(__dirname, 'src/design-system'),
      '@bc': path.resolve(__dirname, 'src/business-components'),
      '@lib': path.resolve(__dirname, 'src/lib'),
      '@types': path.resolve(__dirname, 'src/types')
    }
  }
});
