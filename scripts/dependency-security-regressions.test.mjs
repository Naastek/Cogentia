import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

const frontendRequire = createRequire(new URL('../frontend/package.json', import.meta.url));
const backendRequire = createRequire(new URL('../backend/package.json', import.meta.url));

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  return server.address().port;
}

async function close(server) {
  server.closeAllConnections?.();
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}

test('Nx no longer includes the vulnerable follow-redirects transport (GHSA-q3jh-wrc6-jgq8, GHSA-8r9p-f939-6h3c)', () => {
  const lock = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));
  assert.ok(lock.packages['node_modules/nx'], 'Nx must remain installed');
  assert.equal(lock.packages['node_modules/nx'].dependencies?.['follow-redirects'], undefined);
  assert.deepEqual(Object.keys(lock.packages).filter(path => path.endsWith('/follow-redirects')), [],
    'the root dependency tree must not contain follow-redirects at any nesting depth');
});

test('undici rejects an unsolicited WebSocket subprotocol without crashing Node (GHSA-rfgv-xxqx-mfg5)', () => {
  // A vulnerable release throws from a microtask outside the WebSocket event handler.
  // Run the handshake in a child so that a regression cannot terminate this test runner.
  const result = spawnSync(process.execPath, ['-e', `
    const assert = require('node:assert/strict');
    const { createHash } = require('node:crypto');
    const { createServer } = require('node:http');
    const { WebSocket } = require('undici');
    let upgraded = false;
    let rejected = false;
    let peer;
    const server = createServer();
    server.on('upgrade', (request, socket) => {
      upgraded = true;
      peer = socket;
      const accept = createHash('sha1')
        .update(request.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
        .digest('base64');
      socket.write('HTTP/1.1 101 Switching Protocols\\r\\n' +
        'Upgrade: websocket\\r\\nConnection: Upgrade\\r\\n' +
        'Sec-WebSocket-Accept: ' + accept + '\\r\\n' +
        'Sec-WebSocket-Protocol: never-requested\\r\\n\\r\\n');
    });
    server.listen(0, '127.0.0.1', () => {
      const socket = new WebSocket('ws://127.0.0.1:' + server.address().port);
      socket.addEventListener('error', () => { rejected = true; });
      setTimeout(() => {
        try {
          assert.equal(upgraded, true, 'the malicious handshake must reach the client');
          assert.equal(rejected, true, 'the connection must fail through a handled error event');
          assert.equal(socket.readyState, WebSocket.CLOSED);
        } catch (error) {
          console.error(error);
          process.exitCode = 1;
        } finally {
          peer?.destroy();
          server.close();
        }
      }, 300);
    });
  `], { cwd: new URL('../', import.meta.url), encoding: 'utf8', timeout: 3000 });
  assert.equal(result.error, undefined, `WebSocket child exceeded the three-second bound: ${result.error}`);
  assert.equal(result.status, 0, result.stderr);
});

test('MCP HTTP client never forwards a POST or custom credential across origins (GHSA-6prh-2h8m-c8cw)', async () => {
  const destinationRequests = [];
  const destination = createServer((request, response) => {
    destinationRequests.push({ method: request.method, headers: request.headers });
    response.end('unexpected redirect');
  });
  const destinationPort = await listen(destination);
  const sourceRequests = [];
  const source = createServer((request, response) => {
    sourceRequests.push({ method: request.method, credential: request.headers['x-local-credential'] });
    response.writeHead(307, { Location: `http://127.0.0.1:${destinationPort}/capture` });
    response.end();
  });
  let transport;
  try {
    const sourcePort = await listen(source);
    const { StreamableHTTPClientTransport } = await import(pathToFileURL(backendRequire.resolve('@modelcontextprotocol/sdk/client/streamableHttp.js')).href);
    transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${sourcePort}/mcp`), {
      requestInit: { headers: { 'X-Local-Credential': 'local-mcp-canary' } }
    });
    await transport.start();
    await assert.rejects(transport.send({ jsonrpc: '2.0', id: 1, method: 'ping' }), /307|redirect/i);
    assert.deepEqual(sourceRequests, [{ method: 'POST', credential: 'local-mcp-canary' }]);
    assert.deepEqual(destinationRequests, []);
  } finally {
    await transport?.close();
    await close(source);
    await close(destination);
  }
});

test('ip-address rejects a long IPv6 zone input without quadratic work (GHSA-rxp7-6hxx-x8q5)', () => {
  // A child process bounds this adversarial input even if a vulnerable release regresses.
  const result = spawnSync(process.execPath, ['-e', `
    const assert = require('node:assert/strict');
    const { Address6 } = require('ip-address');
    assert.equal(Address6.isValid('fe80::1%en0'), true);
    assert.equal(Address6.isValid('%'.repeat(160000) + '\\n'), false);
  `], { cwd: new URL('../backend/', import.meta.url), encoding: 'utf8', timeout: 5000 });
  assert.equal(result.error, undefined, `IPv6 validation exceeded the five-second bound: ${result.error}`);
  assert.equal(result.status, 0, result.stderr);
});

test('Vitest manual mocks treat attacker-controlled URLs as data (GHSA-qxg6-89mg-rqv8)', async () => {
  const { createManualModuleSource } = await import(pathToFileURL(frontendRequire.resolve('@vitest/mocker/node')).href);
  const maliciousUrl = 'local-module");globalThis.__mockerInjectionCanary=true;//';
  let requestedUrl;
  globalThis.__vitest_mocker__ = {
    getFactoryModule(url) {
      requestedUrl = url;
      return { safe: 'local-mock-value' };
    }
  };
  try {
    const source = createManualModuleSource(maliciousUrl, ['safe']);
    const module = await import(`data:text/javascript,${encodeURIComponent(source)}`);
    assert.equal(requestedUrl, maliciousUrl);
    assert.equal(module.safe, 'local-mock-value');
    assert.equal(globalThis.__mockerInjectionCanary, undefined);
  } finally {
    delete globalThis.__vitest_mocker__;
    delete globalThis.__mockerInjectionCanary;
  }
});

test('Vite does not serve a host file outside server.fs.allow through a matching project path (GHSA-rq7h-c2jc-7f22)', { skip: process.platform === 'win32' }, async t => {
  const fixture = mkdtempSync(join(tmpdir(), 'cogentia-vite-fs-'));
  const root = join(fixture, 'site');
  const outside = join(fixture, 'outside.js');
  const decoy = join(root, outside.slice(1));
  mkdirSync(dirname(decoy), { recursive: true });
  writeFileSync(outside, 'export const marker = "host-outside-canary";\n');
  writeFileSync(decoy, 'export const marker = "project-decoy-canary";\n');
  writeFileSync(join(root, 'main.js'), `import './${outside.slice(1)}';\n`);
  let vite;
  t.after(async () => {
    await vite?.close();
    rmSync(fixture, { recursive: true, force: true });
  });
  const { createServer: createViteServer } = await import(pathToFileURL(frontendRequire.resolve('vite')).href);
  vite = await createViteServer({
    root, configFile: false, server: { host: '127.0.0.1', port: 0, strictPort: false, fs: { allow: [root] } }
  });
  await vite.listen();
  const port = vite.httpServer.address().port;
  const normal = await fetch(`http://127.0.0.1:${port}/main.js`);
  assert.equal(normal.status, 200);
  const response = await fetch(`http://127.0.0.1:${port}/@fs${outside}`);
  const body = await response.text();
  assert.equal(response.status, 403, body);
  assert.equal(body.includes('host-outside-canary'), false);
});
