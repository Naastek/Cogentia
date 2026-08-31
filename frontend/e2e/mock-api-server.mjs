import { createServer } from 'node:http';

const host = '127.0.0.1';
const port = Number(process.env.COGENTIA_E2E_API_PORT);
const frontendOrigin = process.env.COGENTIA_E2E_FRONTEND_ORIGIN;
if (!Number.isInteger(port) || !frontendOrigin) {
  throw new Error('Playwright must provide COGENTIA_E2E_API_PORT and COGENTIA_E2E_FRONTEND_ORIGIN.');
}

const users = {
  operator: {
    id: 'E2E-OPERATOR',
    loginAccount: 'operator',
    name: '本地验收管理员',
    roleId: 'system_admin',
    roleLabel: '系统管理员',
    permissions: ['system.view'],
    passwordSet: true,
    passwordResetRequired: false
  },
  readonly: {
    id: 'E2E-READONLY',
    loginAccount: 'readonly',
    name: '本地只读账号',
    roleId: 'sales',
    roleLabel: '销售',
    permissions: ['salesData.view'],
    passwordSet: true,
    passwordResetRequired: false
  },
  reset: {
    id: 'E2E-RESET',
    loginAccount: 'reset-required',
    name: '本地初始密码账号',
    roleId: 'system_admin',
    roleLabel: '系统管理员',
    permissions: ['system.view'],
    passwordSet: true,
    passwordResetRequired: true
  }
};

function send(response, status, payload) {
  response.writeHead(status, {
    'access-control-allow-origin': frontendOrigin,
    'access-control-allow-headers': 'authorization, content-type, accept',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'content-type': 'application/json; charset=utf-8'
  });
  response.end(JSON.stringify(payload));
}

function sendError(response, status, code, message) {
  send(response, status, { error: { code, message, requestId: 'e2e-fixture' } });
}

function currentUser(request) {
  const token = request.headers.authorization?.replace(/^Bearer\s+/i, '');
  const userKey = typeof token === 'string' ? token.replace(/^e2e-token-/, '') : '';
  return users[userKey];
}

async function readJson(request) {
  let body = '';
  for await (const chunk of request) body += chunk;
  try {
    return JSON.parse(body || '{}');
  } catch {
    return {};
  }
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? '/', `http://${host}:${port}`);
  if (request.method === 'OPTIONS') {
    send(response, 204, {});
    return;
  }

  if (request.method === 'GET' && url.pathname === '/health') {
    // This endpoint proves readiness of the isolated E2E service only. The
    // production PostgreSQL health check stays covered by backend/Compose checks.
    send(response, 200, { data: { status: 'ok', environment: 'e2e-fixture' } });
    return;
  }

  if (request.method === 'POST' && url.pathname === '/api/auth/login') {
    const input = await readJson(request);
    const user = Object.values(users).find((candidate) => candidate.loginAccount === input.loginAccount);
    if (!user || input.password !== 'local-canary-password') {
      sendError(response, 401, 'INVALID_CREDENTIALS', '登录账号或密码不正确。');
      return;
    }
    const userKey = Object.entries(users).find(([, candidate]) => candidate === user)?.[0];
    send(response, 200, { data: { token: `e2e-token-${userKey}`, user } });
    return;
  }

  if (request.method === 'GET' && url.pathname === '/api/auth/me') {
    const user = currentUser(request);
    if (!user) {
      sendError(response, 401, 'UNAUTHENTICATED', '请先登录后再访问此接口。');
      return;
    }
    send(response, 200, { data: user });
    return;
  }

  if (request.method === 'GET' && url.pathname === '/api/capabilities') {
    const user = currentUser(request);
    if (!user) {
      sendError(response, 401, 'UNAUTHENTICATED', '请先登录后再访问此接口。');
      return;
    }
    send(response, 200, { data: { futureWriteApis: false, integrationWrites: false } });
    return;
  }

  sendError(response, 404, 'NOT_FOUND', 'E2E fixture does not implement this endpoint.');
});

server.listen(port, host, () => {
  console.info(`Cogentia E2E API fixture listening on http://${host}:${port}`);
});

function stop() {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5_000).unref();
}

process.once('SIGINT', stop);
process.once('SIGTERM', stop);
