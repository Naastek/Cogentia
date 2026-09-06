import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';

const require = createRequire(import.meta.url);
const playwrightCli = require.resolve('@playwright/test/cli');

function configuredPort(name) {
  const value = process.env[name];
  if (!value) return undefined;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error(`${name} must be an available TCP port between 1024 and 65535.`);
  }
  return port;
}

async function availablePort() {
  return await new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close();
        reject(new Error('Failed to reserve an E2E port.'));
        return;
      }
      server.close((error) => error ? reject(error) : resolve(address.port));
    });
  });
}

const apiPort = configuredPort('COGENTIA_E2E_API_PORT') ?? await availablePort();
let frontendPort = configuredPort('COGENTIA_E2E_FRONTEND_PORT') ?? await availablePort();
while (frontendPort === apiPort) frontendPort = await availablePort();

const child = spawn(process.execPath, [playwrightCli, 'test', ...process.argv.slice(2)], {
  stdio: 'inherit',
  env: {
    ...process.env,
    // Login canaries always exercise normal authentication, even when the
    // developer's .env.local enables convenient acceptance-role sessions.
    COGENTIA_LOCAL_PREVIEW_CONFIG: '',
    COGENTIA_E2E_API_PORT: String(apiPort),
    COGENTIA_E2E_FRONTEND_PORT: String(frontendPort),
    COGENTIA_E2E_FRONTEND_ORIGIN: `http://127.0.0.1:${frontendPort}`,
    COGENTIA_E2E_API_BASE_URL: `http://127.0.0.1:${apiPort}`
  }
});

process.once('SIGINT', () => child.kill('SIGINT'));
process.once('SIGTERM', () => child.kill('SIGTERM'));
child.once('error', (error) => {
  console.error(error);
  process.exitCode = 1;
});
child.once('exit', (code, signal) => {
  process.exitCode = signal ? 1 : (code ?? 1);
});
