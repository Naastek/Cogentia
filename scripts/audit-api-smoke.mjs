import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import net from 'node:net';
import { DatabaseSync } from 'node:sqlite';

function timestamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function sleep(ms) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

function argValue(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function randomSecret() {
  return randomBytes(32).toString('hex');
}

function freePort() {
  return new Promise((resolvePromise, reject) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : undefined;
      server.close(() => (port ? resolvePromise(port) : reject(new Error('No free port'))));
    });
    server.on('error', reject);
  });
}

function spawnLogged(command, args, options, logLines) {
  const child = spawn(command, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (chunk) => logLines.push(String(chunk)));
  child.stderr.on('data', (chunk) => logLines.push(String(chunk)));
  return child;
}

async function waitForHttp(url, timeoutMs = 30000) {
  const started = Date.now();
  let lastError;
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(url);
      if (response.ok) {
        return;
      }
      lastError = new Error(`HTTP ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await sleep(300);
  }
  throw lastError ?? new Error(`Timed out waiting for ${url}`);
}

async function requestJson(baseUrl, method, path, { token, body, expectedStatus } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      Accept: 'application/json',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const payload = await response.json().catch(() => ({}));
  if (expectedStatus !== undefined && response.status !== expectedStatus) {
    throw new Error(`${method} ${path} expected ${expectedStatus}, got ${response.status}: ${JSON.stringify(payload)}`);
  }
  return { status: response.status, payload };
}

async function startBackend(runtimeDir, outDir) {
  const port = await freePort();
  const dbPath = join(runtimeDir, 'api-smoke.sqlite');
  const authSecret = randomSecret();
  const initialPassword = `Initial-${randomBytes(8).toString('hex')}A1!`;
  const permanentPassword = `Permanent-${randomBytes(8).toString('hex')}A1!`;
  const env = {
    ...process.env,
    NODE_OPTIONS: '--disable-warning=ExperimentalWarning',
    NODE_ENV: 'development',
    DB_PATH: dbPath,
    PORT: String(port),
    AUTH_SECRET: authSecret,
    CORS_ORIGIN: `http://127.0.0.1:${port}`
  };
  const logs = [];

  const bootstrap = spawn('npm', [
    'run',
    'db:bootstrap-admin',
    '--',
    '--login-account',
    'audit-admin',
    '--name',
    'Audit Admin',
    '--initial-password',
    initialPassword,
    '--role-id',
    'system_admin'
  ], { cwd: resolve('backend'), env, stdio: ['ignore', 'pipe', 'pipe'] });
  bootstrap.stdout.on('data', (chunk) => logs.push(String(chunk)));
  bootstrap.stderr.on('data', (chunk) => logs.push(String(chunk)));
  const bootstrapExit = await new Promise((resolvePromise) => bootstrap.on('exit', resolvePromise));
  if (bootstrapExit !== 0) {
    throw new Error(`bootstrap admin failed: ${logs.join('')}`);
  }

  const child = spawnLogged('npx', ['tsx', 'src/server.ts'], { cwd: resolve('backend'), env }, logs);
  await waitForHttp(`http://127.0.0.1:${port}/health`);
  writeFileSync(join(outDir, 'backend-runtime.log'), logs.join(''));
  return { baseUrl: `http://127.0.0.1:${port}/api`, healthUrl: `http://127.0.0.1:${port}/health`, child, dbPath, initialPassword, permanentPassword };
}

function insertLockedMonth(dbPath, settlementMonth) {
  const db = new DatabaseSync(dbPath);
  try {
    db.prepare(
      `INSERT INTO month_close_snapshots (id, settlement_month, locked, snapshot_type, data_json)
       VALUES (?, ?, 1, 'month_close', '{}')`
    ).run(`SMOKE-LOCK-${settlementMonth}`, settlementMonth);
  } finally {
    db.close();
  }
}

async function runChecks(baseUrl, credentials, dbPath) {
  const checks = [];
  const record = async (id, description, fn) => {
    try {
      await fn();
      checks.push({ id, description, status: 'pass' });
    } catch (error) {
      checks.push({ id, description, status: 'fail', error: error instanceof Error ? error.message : String(error) });
    }
  };

  let token = '';
  let productId = '';
  let limitedToken = '';

  await record('unauthenticated-protected-api', 'Protected APIs reject missing auth with 401', async () => {
    const response = await requestJson(baseUrl, 'GET', '/products', { expectedStatus: 401 });
    if (response.payload.error?.code !== 'UNAUTHENTICATED') {
      throw new Error('Expected UNAUTHENTICATED');
    }
  });

  await record('initial-password-business-block', 'Initial-password users cannot access business APIs', async () => {
    const login = await requestJson(baseUrl, 'POST', '/auth/login', {
      body: { loginAccount: 'audit-admin', password: credentials.initialPassword },
      expectedStatus: 200
    });
    token = login.payload.data.token;
    const blocked = await requestJson(baseUrl, 'GET', '/products', { token, expectedStatus: 403 });
    if (blocked.payload.error?.code !== 'PASSWORD_RESET_REQUIRED') {
      throw new Error('Expected PASSWORD_RESET_REQUIRED');
    }
  });

  await record('password-change-token-sanitized', 'Password change succeeds without returning password material', async () => {
    const changed = await requestJson(baseUrl, 'POST', '/auth/password', {
      token,
      body: { currentPassword: credentials.initialPassword, newPassword: credentials.permanentPassword },
      expectedStatus: 200
    });
    token = changed.payload.data.token;
    const serialized = JSON.stringify(changed.payload);
    if (/passwordHash|currentPassword|newPassword/.test(serialized)) {
      throw new Error('Password material leaked in response');
    }
  });

  await record('product-sensitive-field-masking', 'Product cost/price snapshots are masked without product.field.view', async () => {
    for (const [kind, payload] of [
      ['brands', { name: 'Audit Brand', code: 'AB', owner: 'Audit Admin', status: '启用' }],
      ['categories', { name: 'Audit Category', code: 'AC', owner: 'Audit Admin', status: '启用' }],
      ['productCodeSegments', { name: 'Audit Segment', code: 'AS', owner: 'Audit Admin', status: '启用' }],
      ['specifications', { name: 'Audit Spec', code: 'ASP', owner: 'Audit Admin', status: '启用' }]
    ]) {
      await requestJson(baseUrl, 'POST', `/product-catalog/${kind}`, { token, body: payload, expectedStatus: 201 });
    }
    const product = await requestJson(baseUrl, 'POST', '/products', {
      token,
      body: {
        productCode: 'AUDIT-PRODUCT-001',
        productName: 'Audit Product',
        brandName: 'Audit Brand',
        category: 'Audit Category',
        productCodeSegment: 'Audit Segment',
        specification: 'Audit Spec',
        status: '启用'
      },
      expectedStatus: 201
    });
    productId = product.payload.data.productId;
    await requestJson(baseUrl, 'POST', `/products/${productId}/cost-versions`, {
      token,
      body: { effectiveFrom: '2026-01-01', estimatedBomCost: 12.34, changeReason: 'api smoke' },
      expectedStatus: 201
    });
    await requestJson(baseUrl, 'POST', `/products/${productId}/price-versions`, {
      token,
      body: { effectiveFrom: '2026-01-01', standardPrice: 56.78, floorPrice: 45.67, changeReason: 'api smoke' },
      expectedStatus: 201
    });
    await requestJson(baseUrl, 'POST', '/roles', {
      token,
      body: {
        id: 'audit_limited_viewer',
        label: 'Audit Limited Viewer',
        code: 'ALV',
        permissions: ['dashboard.view', 'product.view', 'audit.view'],
        sensitiveProfit: false,
        status: '启用'
      },
      expectedStatus: 201
    });
    await requestJson(baseUrl, 'POST', '/users', {
      token,
      body: {
        id: 'U-AUDIT-LIMITED',
        loginAccount: 'audit-limited',
        name: 'Audit Limited',
        roleId: 'audit_limited_viewer',
        status: '启用',
        initialPassword: credentials.initialPassword
      },
      expectedStatus: 201
    });
    const limitedInitial = await requestJson(baseUrl, 'POST', '/auth/login', {
      body: { loginAccount: 'audit-limited', password: credentials.initialPassword },
      expectedStatus: 200
    });
    const limitedChanged = await requestJson(baseUrl, 'POST', '/auth/password', {
      token: limitedInitial.payload.data.token,
      body: { currentPassword: credentials.initialPassword, newPassword: credentials.permanentPassword },
      expectedStatus: 200
    });
    limitedToken = limitedChanged.payload.data.token;
    const detail = await requestJson(baseUrl, 'GET', `/products/${productId}`, { token: limitedToken, expectedStatus: 200 });
    const costSnapshot = detail.payload.data.costVersions?.[0]?.snapshot;
    const priceSnapshot = detail.payload.data.priceVersions?.[0]?.snapshot;
    if (JSON.stringify(costSnapshot) !== '{}' || JSON.stringify(priceSnapshot) !== '{}') {
      throw new Error('Expected masked product snapshots for limited viewer');
    }
  });

  await record('audit-log-redaction', 'Audit logs redact product numeric fields without product.field.view', async () => {
    const audit = await requestJson(baseUrl, 'GET', '/audit-logs', { token: limitedToken, expectedStatus: 200 });
    const serialized = JSON.stringify(audit.payload);
    if (serialized.includes('12.34') || serialized.includes('56.78') || serialized.includes('45.67')) {
      throw new Error('Sensitive product numeric value leaked in audit logs');
    }
  });

  await record('future-write-gate', 'Future write APIs stay disabled by default', async () => {
    const response = await requestJson(baseUrl, 'POST', '/channel-quotes', {
      token,
      body: { channel: 'manual', channelLabel: 'Manual', salesUnitCode: 'AUDIT-SU', quotePrice: 1, floorPrice: 1, effectiveFrom: '2026-01-01' },
      expectedStatus: 404
    });
    if (response.payload.error?.code !== 'FUTURE_MODULE_NOT_ENABLED') {
      throw new Error('Expected FUTURE_MODULE_NOT_ENABLED');
    }
  });

  await record('locked-month-write-guard', 'Locked settlement months reject correction writes with 409', async () => {
    insertLockedMonth(dbPath, '2026-01');
    const response = await requestJson(baseUrl, 'POST', '/corrections', {
      token,
      body: { orderNo: 'AUDIT-ORDER-001', settlementMonth: '2026-01', partialRefundAmount: 1, reason: 'api smoke' },
      expectedStatus: 409
    });
    if (response.payload.error?.code !== 'SETTLEMENT_MONTH_LOCKED') {
      throw new Error('Expected SETTLEMENT_MONTH_LOCKED');
    }
  });

  return checks;
}

function markdownReport(report) {
  const lines = [
    '# Cogentia API Smoke Audit',
    '',
    `Generated at: ${report.generatedAt}`,
    `Base URL: ${report.baseUrl}`,
    `Runtime DB: ${report.runtimeDbPath}`,
    '',
    'All credentials were generated for the temporary runtime and are intentionally omitted.',
    '',
    '| Check | Result |',
    '|---|---|',
    ...report.checks.map((check) => `| ${check.description} | ${check.status}${check.error ? `: ${check.error.replace(/\|/g, '/')}` : ''} |`),
    ''
  ];
  return `${lines.join('\n')}\n`;
}

const outDir = resolve(argValue('--out') ?? process.env.AUDIT_OUTPUT_DIR ?? join('output/audit', `api-${timestamp()}`));
mkdirSync(outDir, { recursive: true });
const runtimeDir = join(outDir, 'runtime');
mkdirSync(runtimeDir, { recursive: true });

let backend;
try {
  backend = await startBackend(runtimeDir, outDir);
  const checks = await runChecks(backend.baseUrl, backend, backend.dbPath);
  const report = {
    generatedAt: new Date().toISOString(),
    baseUrl: backend.baseUrl,
    healthUrl: backend.healthUrl,
    runtimeDbPath: backend.dbPath,
    checks
  };
  writeFileSync(join(outDir, 'api-smoke-report.json'), `${JSON.stringify(report, null, 2)}\n`);
  writeFileSync(join(outDir, 'api-smoke-report.md'), markdownReport(report));
  const failed = checks.filter((check) => check.status !== 'pass');
  console.log(`API smoke audit written: ${join(outDir, 'api-smoke-report.md')}`);
  if (failed.length > 0) {
    process.exitCode = 1;
  }
} finally {
  backend?.child.kill('SIGTERM');
}
