import path from 'node:path';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { resolveLocalPreviewIntegration } from './local-preview-plugin';

export default defineConfig((configEnv) => {
  const fileEnvironment = loadEnv(configEnv.mode, __dirname, 'COGENTIA_');
  const localPreview = resolveLocalPreviewIntegration(
    configEnv,
    { ...fileEnvironment, ...process.env },
    path.resolve(__dirname, '..')
  );
  return {
    base: process.env.VITE_ASSET_BASE ?? '/',
    define: {
      'import.meta.env.VITE_LOCAL_PREVIEW_ENABLED': localPreview.defineValue,
      ...(localPreview.apiBaseUrl
        ? { 'import.meta.env.VITE_API_BASE_URL': JSON.stringify(localPreview.apiBaseUrl) }
        : {})
    },
    plugins: [react(), ...(localPreview.plugin ? [localPreview.plugin] : [])],
    server: localPreview.enabled ? { host: '127.0.0.1' } : undefined,
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('/node_modules/')) {
              if (id.includes('/react/') || id.includes('/react-dom/') || id.includes('/scheduler/')) {
                return 'react-vendor';
              }
              if (id.includes('/@phosphor-icons/react/')) {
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
  };
});
