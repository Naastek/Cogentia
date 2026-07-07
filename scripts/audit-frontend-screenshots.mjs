import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import net from 'node:net';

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
  return payload;
}

async function bootstrapRuntime(outDir) {
  const runtimeDir = join(outDir, 'runtime');
  mkdirSync(runtimeDir, { recursive: true });
  const backendPort = await freePort();
  const frontendPort = await freePort();
  const dbPath = join(runtimeDir, 'frontend-audit.sqlite');
  const initialPassword = `Initial-${randomBytes(8).toString('hex')}A1!`;
  const permanentPassword = `Permanent-${randomBytes(8).toString('hex')}A1!`;
  const authSecret = randomSecret();
  const backendEnv = {
    ...process.env,
    NODE_OPTIONS: '--disable-warning=ExperimentalWarning',
    NODE_ENV: 'development',
    DB_PATH: dbPath,
    PORT: String(backendPort),
    AUTH_SECRET: authSecret,
    CORS_ORIGIN: `http://127.0.0.1:${frontendPort}`
  };
  const backendLogs = [];
  const frontendLogs = [];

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
  ], { cwd: resolve('backend'), env: backendEnv, stdio: ['ignore', 'pipe', 'pipe'] });
  bootstrap.stdout.on('data', (chunk) => backendLogs.push(String(chunk)));
  bootstrap.stderr.on('data', (chunk) => backendLogs.push(String(chunk)));
  const bootstrapExit = await new Promise((resolvePromise) => bootstrap.on('exit', resolvePromise));
  if (bootstrapExit !== 0) {
    throw new Error(`bootstrap admin failed: ${backendLogs.join('')}`);
  }

  const backend = spawnLogged('npx', ['tsx', 'src/server.ts'], { cwd: resolve('backend'), env: backendEnv }, backendLogs);
  await waitForHttp(`http://127.0.0.1:${backendPort}/health`);
  const apiBaseUrl = `http://127.0.0.1:${backendPort}/api`;

  let login = await requestJson(apiBaseUrl, 'POST', '/auth/login', {
    body: { loginAccount: 'audit-admin', password: initialPassword },
    expectedStatus: 200
  });
  const changed = await requestJson(apiBaseUrl, 'POST', '/auth/password', {
    token: login.data.token,
    body: { currentPassword: initialPassword, newPassword: permanentPassword },
    expectedStatus: 200
  });
  login = changed;
  const token = login.data.token;

  for (const [kind, payload] of [
    ['brands', { name: 'Audit Brand', code: 'AB', owner: 'Audit Admin', status: '启用' }],
    ['categories', { name: 'Audit Category', code: 'AC', owner: 'Audit Admin', status: '启用' }],
    ['productCodeSegments', { name: 'Audit Segment', code: 'AS', owner: 'Audit Admin', status: '启用' }],
    ['specifications', { name: 'Audit Spec', code: 'ASP', owner: 'Audit Admin', status: '启用' }]
  ]) {
    await requestJson(apiBaseUrl, 'POST', `/product-catalog/${kind}`, { token, body: payload, expectedStatus: 201 });
  }
  const product = await requestJson(apiBaseUrl, 'POST', '/products', {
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
  const productId = product.data.productId;
  await requestJson(apiBaseUrl, 'POST', `/products/${productId}/cost-versions`, {
    token,
    body: { effectiveFrom: '2026-01-01', estimatedBomCost: 12.34, changeReason: 'frontend audit fixture' },
    expectedStatus: 201
  });
  await requestJson(apiBaseUrl, 'POST', `/products/${productId}/price-versions`, {
    token,
    body: { effectiveFrom: '2026-01-01', standardPrice: 56.78, floorPrice: 45.67, changeReason: 'frontend audit fixture' },
    expectedStatus: 201
  });
  const salesUnit = await requestJson(apiBaseUrl, 'POST', '/sales-units', {
    token,
    body: { productId, salesUnitCode: 'AUDIT-SU-001', name: 'Audit Sales Unit', components: [{ productId, quantity: 1 }], status: '启用' },
    expectedStatus: 201
  });
  const db = new DatabaseSync(dbPath);
  try {
    db.prepare(
      `INSERT INTO month_close_batches (id, settlement_month, locked, status, diff_json, data_json)
       VALUES ('AUDIT-MC-2026-06', '2026-06', 0, '未锁账', '{}', ?)`
    ).run(JSON.stringify({ batchId: 'AUDIT-MC-2026-06', settlementMonth: '2026-06', locked: false, status: '未锁账' }));
  } finally {
    db.close();
  }

  const frontendEnv = {
    ...process.env,
    VITE_API_BASE_URL: apiBaseUrl,
    VITE_APP_BASE_PATH: '',
    VITE_ASSET_BASE: '/'
  };
  const frontend = spawnLogged('npm', ['run', 'dev', '--', '--port', String(frontendPort), '--strictPort'], { cwd: resolve('frontend'), env: frontendEnv }, frontendLogs);
  await waitForHttp(`http://127.0.0.1:${frontendPort}`);

  writeFileSync(join(outDir, 'backend-runtime.log'), backendLogs.join(''));
  writeFileSync(join(outDir, 'frontend-runtime.log'), frontendLogs.join(''));

  return {
    backend,
    frontend,
    apiBaseUrl,
    frontendUrl: `http://127.0.0.1:${frontendPort}`,
    dbPath,
    loginAccount: 'audit-admin',
    password: permanentPassword,
    productId,
    salesUnitId: salesUnit.data.salesUnitId
  };
}

async function loadPlaywright() {
  const require = createRequire(import.meta.url);
  const candidatePaths = [
    process.env.PLAYWRIGHT_NODE_PATH,
    ...(process.env.NODE_PATH ? process.env.NODE_PATH.split(':') : [])
  ].filter(Boolean);
  for (const candidatePath of candidatePaths) {
    try {
      const resolved = require.resolve('playwright', { paths: [candidatePath] });
      return require(resolved);
    } catch {
      // Try the next explicit package path.
    }
  }
  try {
    return require('playwright');
  } catch (error) {
    throw new Error(
      `Playwright is not available. Install it outside the repo and pass its node_modules path, for example:\n` +
        `npm install --prefix /tmp/cogentia-playwright playwright\n` +
        `PLAYWRIGHT_NODE_PATH=/tmp/cogentia-playwright/node_modules node scripts/audit-frontend-screenshots.mjs\n` +
        `${error instanceof Error ? error.message : String(error)}`
    );
  }
}

async function login(page, runtime) {
  await page.goto(runtime.frontendUrl, { waitUntil: 'networkidle' });
  await page.getByLabel('登录账号').fill(runtime.loginAccount);
  await page.getByLabel('密码').fill(runtime.password);
  await page.getByRole('button', { name: '登录' }).click();
  await page.getByRole('heading', { name: /工作台|经营工作台|凝识/ }).waitFor({ timeout: 15000 }).catch(async () => {
    await page.waitForLoadState('networkidle');
  });
}

async function navigateWithinApp(page, path) {
  await page.evaluate((href) => {
    window.dispatchEvent(new CustomEvent('rbos:navigate', { detail: { href } }));
  }, path);
  await page.waitForLoadState('networkidle').catch(() => undefined);
  await page.waitForTimeout(400);
}

async function pageDiagnostics(page) {
  return page.evaluate(() => {
    const viewportWidth = window.innerWidth;
    const horizontalOverflow = document.documentElement.scrollWidth > viewportWidth + 2;
    const outOfViewport = Array.from(document.querySelectorAll('button, input, select, textarea, [role="button"], [role="dialog"], [role="menu"]'))
      .map((element) => {
        const rect = element.getBoundingClientRect();
        const label = element.getAttribute('aria-label') || element.textContent?.trim().slice(0, 80) || element.tagName.toLowerCase();
        return {
          label,
          left: Math.round(rect.left),
          right: Math.round(rect.right),
          top: Math.round(rect.top),
          bottom: Math.round(rect.bottom),
          width: Math.round(rect.width),
          height: Math.round(rect.height)
        };
      })
      .filter((rect) => rect.width > 0 && rect.height > 0 && (rect.left < -2 || rect.right > viewportWidth + 2))
      .slice(0, 20);
    const dialogs = Array.from(document.querySelectorAll('[role="dialog"]')).map((element) => element.textContent?.trim().slice(0, 80) ?? '');
    const h1 = document.querySelector('h1')?.textContent?.trim() ?? '';
    return { h1, horizontalOverflow, outOfViewport, dialogs };
  });
}

async function maybeOpenInteraction(page, routeId) {
  const buttonNamesByRoute = {
    products: [/新增产品|新建产品|创建产品/],
    'product-detail-cost': [/新增成本|成本版本|新增版本/],
    'sales-units': [/新增商品|新增销售单元|创建商品/],
    'sales-import': [/导入|保存导入记录/],
    inventory: [/导入库存|每日库存粘贴导入|新增仓库/],
    'system-users': [/新增用户|创建用户/],
    'system-roles': [/新增角色|创建角色/]
  };
  const names = buttonNamesByRoute[routeId] ?? [];
  for (const name of names) {
    const button = page.getByRole('button', { name }).first();
    if (await button.count()) {
      const disabled = await button.isDisabled().catch(() => true);
      if (!disabled) {
        await button.click().catch(() => undefined);
        await page.waitForTimeout(300);
        return String(name);
      }
    }
  }
  return undefined;
}

function markdownReport(report) {
  const lines = [
    '# Cogentia Frontend Screenshot Audit',
    '',
    `Generated at: ${report.generatedAt}`,
    `Frontend URL: ${report.frontendUrl}`,
    `Runtime DB: ${report.runtimeDbPath}`,
    '',
    'Screenshots use a temporary audit database with synthetic fixture data.',
    '',
    '## Screenshots',
    '',
    '| Viewport | Route | Screenshot | Diagnostics |',
    '|---|---|---|---|'
  ];
  for (const shot of report.screenshots) {
    const diagnostics = [
      shot.diagnostics.horizontalOverflow ? 'horizontal-overflow' : '',
      shot.diagnostics.outOfViewport.length ? `offscreen:${shot.diagnostics.outOfViewport.length}` : '',
      shot.interactionOpened ? `interaction:${shot.interactionOpened}` : ''
    ].filter(Boolean).join(', ') || 'ok';
    lines.push(`| ${shot.viewport} | ${shot.path} | ${shot.screenshot} | ${diagnostics} |`);
  }
  lines.push('');
  lines.push('## Console Errors');
  lines.push('');
  lines.push('```json');
  lines.push(JSON.stringify(report.consoleErrors, null, 2));
  lines.push('```');
  lines.push('');
  lines.push('## Failed Requests');
  lines.push('');
  lines.push('```json');
  lines.push(JSON.stringify(report.failedRequests, null, 2));
  lines.push('```');
  lines.push('');
  return `${lines.join('\n')}\n`;
}

const outDir = resolve(argValue('--out') ?? process.env.AUDIT_OUTPUT_DIR ?? join('output/audit', `frontend-${timestamp()}`));
mkdirSync(outDir, { recursive: true });
const screenshotDir = join(outDir, 'screenshots');
mkdirSync(screenshotDir, { recursive: true });

let runtime;
let browser;
try {
  runtime = await bootstrapRuntime(outDir);
  const { chromium } = await loadPlaywright();
  browser = await chromium.launch();
  const context = await browser.newContext({ locale: 'zh-CN' });
  const page = await context.newPage();
  const consoleErrors = [];
  const failedRequests = [];
  page.on('console', (message) => {
    if (message.type() === 'error') {
      consoleErrors.push({ text: message.text(), location: message.location() });
    }
  });
  page.on('requestfailed', (request) => {
    failedRequests.push({ url: request.url(), failure: request.failure()?.errorText ?? 'unknown' });
  });
  await login(page, runtime);

  const routes = [
    { id: 'workbench', path: '/workbench' },
    { id: 'products', path: '/products' },
    { id: 'product-detail-overview', path: `/products/${encodeURIComponent(runtime.productId)}` },
    { id: 'product-detail-cost', path: `/products/${encodeURIComponent(runtime.productId)}?tab=cost` },
    { id: 'sales-units', path: '/sales-units' },
    { id: 'sales-dashboard', path: '/sales/dashboard' },
    { id: 'sales-import', path: '/sales/import' },
    { id: 'sales-owner-rules', path: '/sales/owner-rules' },
    { id: 'sales-quotes', path: '/sales/quotes' },
    { id: 'inventory', path: '/inventory' },
    { id: 'profit', path: '/profit' },
    { id: 'month-close', path: '/month-close' },
    { id: 'performance', path: '/performance' },
    { id: 'system-users', path: '/system/users' },
    { id: 'system-roles', path: '/system/roles' },
    { id: 'system-permissions', path: '/system/permissions' },
    { id: 'integration-api-keys', path: '/integration/api-keys' },
    { id: 'legacy-profit-dashboard', path: '/profit-dashboard' },
    { id: 'not-found', path: '/does-not-exist' }
  ];
  const viewports = [
    { name: 'desktop', width: 1440, height: 900 },
    { name: 'mobile', width: 390, height: 844 }
  ];
  const screenshots = [];

  for (const viewport of viewports) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    for (const route of routes) {
      await navigateWithinApp(page, route.path);
      const interactionOpened = await maybeOpenInteraction(page, route.id);
      const safeName = `${viewport.name}-${route.id}`.replace(/[^a-z0-9_-]+/gi, '-');
      const screenshotPath = join(screenshotDir, `${safeName}.png`);
      await page.screenshot({ path: screenshotPath, fullPage: true });
      screenshots.push({
        viewport: viewport.name,
        path: route.path,
        resolvedPath: await page.evaluate(() => `${window.location.pathname}${window.location.search}`),
        screenshot: screenshotPath,
        interactionOpened,
        diagnostics: await pageDiagnostics(page)
      });
      if (interactionOpened) {
        await page.keyboard.press('Escape').catch(() => undefined);
        await page.waitForTimeout(200);
      }
    }
  }

  const report = {
    generatedAt: new Date().toISOString(),
    frontendUrl: runtime.frontendUrl,
    apiBaseUrl: runtime.apiBaseUrl,
    runtimeDbPath: runtime.dbPath,
    screenshots,
    consoleErrors,
    failedRequests
  };
  writeFileSync(join(outDir, 'frontend-screenshot-report.json'), `${JSON.stringify(report, null, 2)}\n`);
  writeFileSync(join(outDir, 'frontend-screenshot-report.md'), markdownReport(report));
  console.log(`Frontend screenshot audit written: ${join(outDir, 'frontend-screenshot-report.md')}`);
  if (consoleErrors.length > 0 || failedRequests.length > 0 || screenshots.some((shot) => shot.diagnostics.horizontalOverflow)) {
    process.exitCode = 1;
  }
} finally {
  await browser?.close().catch(() => undefined);
  runtime?.frontend.kill('SIGTERM');
  runtime?.backend.kill('SIGTERM');
}
