import { defineConfig, devices } from '@playwright/test';

function configuredPort(name: string) {
  const value = process.env[name];
  if (!value) throw new Error(`Run Playwright through npm run e2e so ${name} is allocated once.`);
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error(`${name} must be an available TCP port between 1024 and 65535.`);
  }
  return port;
}

const apiPort = configuredPort('COGENTIA_E2E_API_PORT');
const frontendPort = configuredPort('COGENTIA_E2E_FRONTEND_PORT');
if (frontendPort === apiPort) throw new Error('Playwright frontend and API ports must differ.');
const apiBaseUrl = `http://127.0.0.1:${apiPort}`;
const frontendBaseUrl = `http://127.0.0.1:${frontendPort}`;

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.pw.ts',
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  outputDir: '../output/playwright',
  use: {
    baseURL: frontendBaseUrl,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off'
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  // Both processes are test-owned. Playwright waits for their readiness endpoints
  // and terminates them after the run, so this suite never attaches to a developer's server.
  webServer: [
    {
      command: 'node e2e/mock-api-server.mjs',
      url: `${apiBaseUrl}/health`,
      reuseExistingServer: false,
      timeout: 30_000
    },
    {
      command: `VITE_API_BASE_URL=${apiBaseUrl}/api npm run dev -- --host 127.0.0.1 --port ${frontendPort} --strictPort`,
      url: frontendBaseUrl,
      reuseExistingServer: false,
      timeout: 30_000
    }
  ]
});
