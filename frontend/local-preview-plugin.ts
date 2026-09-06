import { closeSync, constants, fstatSync, openSync, readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ConfigEnv, Connect, Plugin } from 'vite';

const ACCOUNTS_PATH = '/__local-preview/accounts';
const SESSION_PATH = '/__local-preview/session';
const MAX_REQUEST_BODY_BYTES = 4 * 1024;
const MAX_BACKEND_RESPONSE_BYTES = 1024 * 1024;
const BACKEND_TIMEOUT_MS = 3_000;
const LOCAL_DATABASE_NAME = /^cogentia(?:-[a-z0-9]+)*-local$/;
const ACCOUNT_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const SAFE_ERROR_CODE = /^[A-Z][A-Z0-9_]{0,79}$/;
const SAFE_REQUEST_ID = /^[A-Za-z0-9_-]{1,128}$/;
const LOOPBACK_HOST = /^(?:127\.0\.0\.1|\[::1\])(?::(\d{1,5}))?$/;
const LOOPBACK_BACKEND_ORIGIN = /^http:\/\/(?:127\.0\.0\.1|\[::1\]):(\d{1,5})\/?$/;
const FRONTEND_ROOT = path.dirname(fileURLToPath(import.meta.url));
const REPOSITORY_ROOT = path.resolve(FRONTEND_ROOT, '..');

export interface LocalPreviewAccount {
  id: string;
  label: string;
  loginAccount: string;
  password: string;
}

export interface LocalPreviewManifest {
  backendUrl: string;
  databaseName: string;
  accounts: LocalPreviewAccount[];
}

interface LocalPreviewManifestFileStat {
  uid: number;
  mode: number;
  isFile(): boolean;
}

interface RequestSource {
  remoteAddress?: string;
  host?: string;
  origin?: string;
  requireOrigin: boolean;
}

interface LocalPreviewIntegration {
  enabled: boolean;
  defineValue: string;
  apiBaseUrl?: string;
  plugin?: Plugin;
}

class LocalPreviewHttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string
  ) {
    super(message);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireExactKeys(value: Record<string, unknown>, expected: string[], context: string) {
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  if (actual.length !== wanted.length || actual.some((key, index) => key !== wanted[index])) {
    throw new Error(`${context} contains unsupported or missing fields.`);
  }
}

function requiredString(value: unknown, field: string) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`Local preview manifest field ${field} must be a non-empty string.`);
  }
  return value;
}

function isLoopbackHostname(hostname: string) {
  return hostname === '127.0.0.1' || hostname === '[::1]';
}

function validateBackendUrl(value: unknown) {
  const raw = requiredString(value, 'backendUrl');
  const literalMatch = LOOPBACK_BACKEND_ORIGIN.exec(raw);
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('Local preview backendUrl must be a valid absolute URL.');
  }
  if (
    !literalMatch ||
    Number(literalMatch[1]) < 1 ||
    Number(literalMatch[1]) > 65_535 ||
    parsed.protocol !== 'http:' ||
    !isLoopbackHostname(parsed.hostname) ||
    !parsed.port ||
    parsed.username ||
    parsed.password ||
    parsed.pathname !== '/' ||
    parsed.search ||
    parsed.hash
  ) {
    throw new Error('Local preview backendUrl must be an explicit loopback HTTP origin with a port.');
  }
  return parsed.origin;
}

export function parseLocalPreviewManifest(value: unknown): LocalPreviewManifest {
  if (!isRecord(value)) {
    throw new Error('Local preview manifest must be a JSON object.');
  }
  requireExactKeys(value, ['backendUrl', 'databaseName', 'accounts'], 'Local preview manifest');
  const backendUrl = validateBackendUrl(value.backendUrl);
  const databaseName = requiredString(value.databaseName, 'databaseName');
  if (!LOCAL_DATABASE_NAME.test(databaseName)) {
    throw new Error('Local preview databaseName must match cogentia-*-local.');
  }
  if (!Array.isArray(value.accounts) || value.accounts.length === 0 || value.accounts.length > 50) {
    throw new Error('Local preview accounts must contain between 1 and 50 accounts.');
  }

  const seenIds = new Set<string>();
  const accounts = value.accounts.map((candidate, index) => {
    if (!isRecord(candidate)) {
      throw new Error(`Local preview account ${index} must be an object.`);
    }
    requireExactKeys(candidate, ['id', 'label', 'loginAccount', 'password'], `Local preview account ${index}`);
    const id = requiredString(candidate.id, `accounts[${index}].id`);
    if (!ACCOUNT_ID.test(id) || seenIds.has(id)) {
      throw new Error(`Local preview account id ${id} is invalid or duplicated.`);
    }
    seenIds.add(id);
    return {
      id,
      label: requiredString(candidate.label, `accounts[${index}].label`),
      loginAccount: requiredString(candidate.loginAccount, `accounts[${index}].loginAccount`),
      password: requiredString(candidate.password, `accounts[${index}].password`)
    };
  });
  if (!seenIds.has('admin')) {
    throw new Error('Local preview accounts must include the default admin account id.');
  }
  return { backendUrl, databaseName, accounts };
}

export function loadLocalPreviewManifest(
  configPath: string,
  repositoryRoot: string = REPOSITORY_ROOT
): LocalPreviewManifest {
  if (!path.isAbsolute(configPath)) {
    throw new Error('COGENTIA_LOCAL_PREVIEW_CONFIG must be an absolute file path.');
  }
  const lexicalRepositoryRoot = path.resolve(repositoryRoot);
  const lexicalPath = path.resolve(configPath);
  const realPath = realpathSync(configPath);
  if (
    isPathInside(lexicalRepositoryRoot, lexicalPath) ||
    isPathInside(realpathSync(repositoryRoot), realPath)
  ) {
    throw new Error('COGENTIA_LOCAL_PREVIEW_CONFIG must resolve outside the repository.');
  }
  const descriptor = openSync(realPath, constants.O_RDONLY | constants.O_NOFOLLOW);
  let parsed: unknown;
  try {
    assertLocalPreviewManifestFileSecurity(fstatSync(descriptor), process.getuid?.());
    try {
      parsed = JSON.parse(readFileSync(descriptor, 'utf8'));
    } catch {
      throw new Error('COGENTIA_LOCAL_PREVIEW_CONFIG must contain valid JSON.');
    }
  } finally {
    closeSync(descriptor);
  }
  return parseLocalPreviewManifest(parsed);
}

function isPathInside(parent: string, candidate: string) {
  const relative = path.relative(parent, candidate);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

export function assertLocalPreviewManifestFileSecurity(
  fileStat: LocalPreviewManifestFileStat,
  currentUserId: number | undefined
) {
  if (!fileStat.isFile()) {
    throw new Error('COGENTIA_LOCAL_PREVIEW_CONFIG must point to a regular file.');
  }
  if (currentUserId === undefined || fileStat.uid !== currentUserId) {
    throw new Error('COGENTIA_LOCAL_PREVIEW_CONFIG must be owned by the current user.');
  }
  if ((fileStat.mode & 0o7777) !== 0o600) {
    throw new Error('COGENTIA_LOCAL_PREVIEW_CONFIG permissions must be exactly 0600.');
  }
}

function parseHost(host: string) {
  const literalMatch = LOOPBACK_HOST.exec(host);
  if (!literalMatch || (literalMatch[1] !== undefined && (
    Number(literalMatch[1]) < 1 || Number(literalMatch[1]) > 65_535
  ))) {
    throw new LocalPreviewHttpError(403, 'LOCAL_PREVIEW_REQUEST_REJECTED', '本地预览请求来源无效。');
  }
  let parsed: URL;
  try {
    parsed = new URL(`http://${host}`);
  } catch {
    throw new LocalPreviewHttpError(403, 'LOCAL_PREVIEW_REQUEST_REJECTED', '本地预览请求来源无效。');
  }
  if (!isLoopbackHostname(parsed.hostname) || parsed.username || parsed.password || parsed.pathname !== '/') {
    throw new LocalPreviewHttpError(403, 'LOCAL_PREVIEW_REQUEST_REJECTED', '本地预览请求来源无效。');
  }
  return parsed;
}

function effectivePort(url: URL) {
  return url.port || (url.protocol === 'http:' ? '80' : '443');
}

function isLoopbackRemoteAddress(remoteAddress: string | undefined) {
  return remoteAddress === '127.0.0.1' || remoteAddress === '::1' || remoteAddress === '::ffff:127.0.0.1';
}

export function validateLocalPreviewRequestSource(source: RequestSource) {
  if (!isLoopbackRemoteAddress(source.remoteAddress) || !source.host) {
    throw new LocalPreviewHttpError(403, 'LOCAL_PREVIEW_REQUEST_REJECTED', '本地预览仅允许当前设备访问。');
  }
  const host = parseHost(source.host);
  if (!source.origin) {
    if (source.requireOrigin) {
      throw new LocalPreviewHttpError(403, 'LOCAL_PREVIEW_REQUEST_REJECTED', '本地预览登录请求缺少同源信息。');
    }
    return;
  }

  let origin: URL;
  if (!/^http:\/\/(?:127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/.test(source.origin)) {
    throw new LocalPreviewHttpError(403, 'LOCAL_PREVIEW_REQUEST_REJECTED', '本地预览请求来源无效。');
  }
  try {
    origin = new URL(source.origin);
  } catch {
    throw new LocalPreviewHttpError(403, 'LOCAL_PREVIEW_REQUEST_REJECTED', '本地预览请求来源无效。');
  }
  if (
    origin.protocol !== 'http:' ||
    !isLoopbackHostname(origin.hostname) ||
    origin.username ||
    origin.password ||
    origin.pathname !== '/' ||
    origin.search ||
    origin.hash ||
    origin.hostname !== host.hostname ||
    effectivePort(origin) !== effectivePort(host)
  ) {
    throw new LocalPreviewHttpError(403, 'LOCAL_PREVIEW_REQUEST_REJECTED', '本地预览请求必须来自当前页面。');
  }
}

function setPrivateJsonHeaders(response: ServerResponse) {
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.setHeader('Cache-Control', 'no-store, max-age=0');
  response.setHeader('Pragma', 'no-cache');
  response.setHeader('X-Content-Type-Options', 'nosniff');
}

function setClickjackingProtectionHeaders(response: ServerResponse) {
  response.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
  response.setHeader('X-Frame-Options', 'DENY');
}

function sendJson(response: ServerResponse, status: number, payload: unknown) {
  if (response.headersSent || response.destroyed) return;
  setPrivateJsonHeaders(response);
  response.statusCode = status;
  response.end(JSON.stringify(payload));
}

function sendError(response: ServerResponse, error: LocalPreviewHttpError) {
  sendJson(response, error.status, { error: { code: error.code, message: error.message } });
}

async function readRequestJson(request: IncomingMessage) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const rawChunk of request) {
    const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk);
    size += chunk.byteLength;
    if (size > MAX_REQUEST_BODY_BYTES) {
      throw new LocalPreviewHttpError(413, 'LOCAL_PREVIEW_PAYLOAD_TOO_LARGE', '本地预览请求内容过大。');
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch {
    throw new LocalPreviewHttpError(400, 'INVALID_LOCAL_PREVIEW_PAYLOAD', '本地预览请求内容不是有效的 JSON。');
  }
}

function hasCredential(value: string, accounts: LocalPreviewAccount[]) {
  const normalized = value.toLocaleLowerCase();
  return accounts.some((account) =>
    [account.loginAccount, account.password].some((credential) => normalized.includes(credential.toLocaleLowerCase()))
  );
}

function sanitizedBackendError(payload: unknown, accounts: LocalPreviewAccount[]) {
  const error = isRecord(payload) && isRecord(payload.error) ? payload.error : undefined;
  const code = typeof error?.code === 'string' && SAFE_ERROR_CODE.test(error.code)
    ? error.code
    : 'LOCAL_PREVIEW_LOGIN_FAILED';
  const rawMessage = typeof error?.message === 'string' && error.message.length <= 300
    ? error.message
    : '本地预览账号登录失败。';
  const message = hasCredential(rawMessage, accounts) ? '本地预览账号登录失败。' : rawMessage;
  const requestId = typeof error?.requestId === 'string' && SAFE_REQUEST_ID.test(error.requestId)
    ? error.requestId
    : undefined;
  return { error: { code, message, ...(requestId ? { requestId } : {}) } };
}

function isAuthSessionResponse(payload: unknown) {
  return isRecord(payload) && isRecord(payload.data) && typeof payload.data.token === 'string' && isRecord(payload.data.user);
}

async function parseBackendResponse(response: Response) {
  const body = await response.text();
  if (Buffer.byteLength(body) > MAX_BACKEND_RESPONSE_BYTES) {
    throw new LocalPreviewHttpError(502, 'LOCAL_PREVIEW_BACKEND_INVALID_RESPONSE', '本地预览后端响应无效。');
  }
  try {
    return JSON.parse(body) as unknown;
  } catch {
    throw new LocalPreviewHttpError(502, 'LOCAL_PREVIEW_BACKEND_INVALID_RESPONSE', '本地预览后端响应无效。');
  }
}

async function verifyLocalPreviewBackend(manifest: LocalPreviewManifest, fetchImpl: typeof fetch) {
  let response: Response;
  try {
    response = await fetchImpl(new URL('/health/local-preview', manifest.backendUrl), {
      method: 'GET',
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(BACKEND_TIMEOUT_MS),
      headers: { Accept: 'application/json' }
    });
  } catch {
    throw new LocalPreviewHttpError(502, 'LOCAL_PREVIEW_BACKEND_UNAVAILABLE', '本地预览后端不可用。');
  }
  if (!response.ok) {
    throw new LocalPreviewHttpError(503, 'LOCAL_PREVIEW_BACKEND_INELIGIBLE', '本地预览后端未通过本地数据库检查。');
  }
  const payload = await parseBackendResponse(response);
  const data = isRecord(payload) && isRecord(payload.data) ? payload.data : undefined;
  if (data?.eligible !== true || data.databaseName !== manifest.databaseName) {
    throw new LocalPreviewHttpError(503, 'LOCAL_PREVIEW_BACKEND_INELIGIBLE', '本地预览后端未通过本地数据库检查。');
  }
}

async function loginWithAccount(
  response: ServerResponse,
  manifest: LocalPreviewManifest,
  account: LocalPreviewAccount,
  fetchImpl: typeof fetch
) {
  await verifyLocalPreviewBackend(manifest, fetchImpl);
  let backendResponse: Response;
  try {
    backendResponse = await fetchImpl(new URL('/api/auth/login', manifest.backendUrl), {
      method: 'POST',
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(BACKEND_TIMEOUT_MS),
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ loginAccount: account.loginAccount, password: account.password })
    });
  } catch {
    throw new LocalPreviewHttpError(502, 'LOCAL_PREVIEW_BACKEND_UNAVAILABLE', '本地预览后端不可用。');
  }
  const payload = await parseBackendResponse(backendResponse);
  if (!backendResponse.ok) {
    sendJson(response, backendResponse.status, sanitizedBackendError(payload, manifest.accounts));
    return;
  }
  if (!isAuthSessionResponse(payload)) {
    throw new LocalPreviewHttpError(502, 'LOCAL_PREVIEW_BACKEND_INVALID_RESPONSE', '本地预览后端响应无效。');
  }
  sendJson(response, backendResponse.status, payload);
}

function requestHeader(request: IncomingMessage, name: 'host' | 'origin' | 'content-type') {
  const value = request.headers[name];
  return Array.isArray(value) ? undefined : value;
}

export function createLocalPreviewMiddleware(
  manifest: LocalPreviewManifest,
  fetchImpl: typeof fetch = globalThis.fetch
): Connect.NextHandleFunction {
  return (request, response, next) => {
    setClickjackingProtectionHeaders(response);
    const requestUrl = new URL(request.url ?? '/', 'http://local-preview.invalid');
    if (requestUrl.pathname !== ACCOUNTS_PATH && requestUrl.pathname !== SESSION_PATH) {
      next();
      return;
    }

    void (async () => {
      if (requestUrl.search) {
        throw new LocalPreviewHttpError(404, 'LOCAL_PREVIEW_ROUTE_NOT_FOUND', '本地预览接口不存在。');
      }
      const isSession = requestUrl.pathname === SESSION_PATH;
      validateLocalPreviewRequestSource({
        remoteAddress: request.socket.remoteAddress,
        host: requestHeader(request, 'host'),
        origin: requestHeader(request, 'origin'),
        requireOrigin: isSession
      });
      const expectedMethod = isSession ? 'POST' : 'GET';
      if (request.method !== expectedMethod) {
        response.setHeader('Allow', expectedMethod);
        throw new LocalPreviewHttpError(405, 'LOCAL_PREVIEW_METHOD_NOT_ALLOWED', '本地预览请求方法不受支持。');
      }
      if (!isSession) {
        sendJson(response, 200, {
          accounts: manifest.accounts.map(({ id, label }) => ({ id, label })),
          defaultAccountId: 'admin'
        });
        return;
      }
      const contentType = requestHeader(request, 'content-type');
      if (!contentType || !/^application\/json(?:\s*;|$)/i.test(contentType)) {
        throw new LocalPreviewHttpError(415, 'LOCAL_PREVIEW_CONTENT_TYPE_REQUIRED', '本地预览登录请求必须使用 JSON。');
      }
      const payload = await readRequestJson(request);
      if (!isRecord(payload) || Object.keys(payload).length !== 1 || typeof payload.accountId !== 'string') {
        throw new LocalPreviewHttpError(400, 'INVALID_LOCAL_PREVIEW_PAYLOAD', '请选择有效的本地预览账号。');
      }
      const account = manifest.accounts.find(({ id }) => id === payload.accountId);
      if (!account) {
        throw new LocalPreviewHttpError(400, 'INVALID_LOCAL_PREVIEW_ACCOUNT', '请选择有效的本地预览账号。');
      }
      await loginWithAccount(response, manifest, account, fetchImpl);
    })().catch((error: unknown) => {
      sendError(
        response,
        error instanceof LocalPreviewHttpError
          ? error
          : new LocalPreviewHttpError(500, 'LOCAL_PREVIEW_INTERNAL_ERROR', '本地预览登录暂不可用。')
      );
    });
  };
}

function pluginForManifest(manifest: LocalPreviewManifest, fetchImpl: typeof fetch): Plugin {
  return {
    name: 'cogentia-local-preview',
    apply: 'serve',
    configureServer(server) {
      const configuredHost = server.config.server.host;
      if (configuredHost !== '127.0.0.1' && configuredHost !== '::1') {
        throw new Error('Cogentia local preview requires an explicit loopback Vite server host.');
      }
      server.middlewares.use(createLocalPreviewMiddleware(manifest, fetchImpl));
    }
  };
}

export function createLocalPreviewPlugin(
  configPath: string,
  fetchImpl: typeof fetch = globalThis.fetch,
  repositoryRoot: string = REPOSITORY_ROOT
): Plugin {
  return pluginForManifest(loadLocalPreviewManifest(configPath, repositoryRoot), fetchImpl);
}

export function resolveLocalPreviewIntegration(
  configEnv: Pick<ConfigEnv, 'command' | 'isPreview'>,
  environment: NodeJS.ProcessEnv = process.env,
  repositoryRoot: string = REPOSITORY_ROOT
): LocalPreviewIntegration {
  const configPath = environment.COGENTIA_LOCAL_PREVIEW_CONFIG;
  const enabled = configEnv.command === 'serve' && configEnv.isPreview !== true && Boolean(configPath);
  if (!enabled || !configPath) return { enabled: false, defineValue: JSON.stringify('false') };
  const manifest = loadLocalPreviewManifest(configPath, repositoryRoot);
  return {
    enabled: true,
    defineValue: JSON.stringify('true'),
    apiBaseUrl: `${manifest.backendUrl}/api`,
    plugin: pluginForManifest(manifest, globalThis.fetch)
  };
}
