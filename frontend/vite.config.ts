import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: process.env.VITE_ASSET_BASE ?? '/',
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('/node_modules/')) {
            if (id.includes('/react/') || id.includes('/react-dom/') || id.includes('/scheduler/')) {
              return 'react-vendor';
            }
            if (id.includes('/lucide-react/')) {
              return 'icons';
            }
            if (id.includes('/read-excel-file/') || id.includes('/write-excel-file/')) {
              return 'spreadsheet';
            }
            if (id.includes('/echarts/') || id.includes('/zrender/')) {
              return 'charts';
            }
            return 'vendor';
          }
          if (id.includes('/src/features/product/SalesUnitFormControl')) {
            return 'sales-unit-form-controls';
          }
          if (id.includes('/src/features/core/')) {
            return 'core-pages';
          }
          if (id.includes('/src/features/product/')) {
            return 'product-pages';
          }
          if (id.includes('/src/features/profit/')) {
            return 'profit-pages';
          }
          if (id.includes('/src/features/sales-ops/')) {
            return 'sales-ops-pages';
          }
          if (id.includes('/src/design-system/')) {
            return 'design-system';
          }
        }
      }
    }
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
