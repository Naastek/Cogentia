import type { ApiResponse } from './types';
import {
  startSessionWatchdog,
  stopSessionWatchdog,
  updateSessionWatchdogCallbacks
} from './sessionWatchdog';
import {
  clearVolatileSessionToken,
  restoreVolatileSessionToken,
  storeVolatileSessionToken
} from './volatileSessionBridge';

export interface ApiClientConfig {
  baseUrl: string;
}

export interface ApiGetOptions {
  cacheTtlMs?: number;
  cacheWarmDomain?: 'sales-dashboard' | 'inventory-dashboard';
  /** Share only an identical request that is currently pending; never retain its settled result. */
  dedupeInFlight?: boolean;
}

const defaultApiClientConfig: ApiClientConfig = {
  baseUrl: import.meta.env.VITE_API_BASE_URL ?? 'http://127.0.0.1:8787/api'
};

let apiClientConfig: ApiClientConfig = { ...defaultApiClientConfig };
let memoryAuthToken: string | undefined;
let authCacheIdentity = 0;
let lastSessionExtendedAt = 0;
const apiGetCache = new Map<string, { expiresAt: number; request: Promise<ApiResponse<unknown>> }>();
const apiGetInFlight = new Map<string, Promise<ApiResponse<unknown>>>();
const apiGetWarmTargets = new Map<string, { cacheTtlMs: number; domain: NonNullable<ApiGetOptions['cacheWarmDomain']> }>();
const MAX_API_GET_CACHE_ENTRIES = 200;
const MAX_API_GET_WARM_TARGETS = 8;
const API_GET_WARM_CONCURRENCY = 2;

const RENEWED_AUTH_TOKEN_HEADER = 'x-renewed-auth-token';
const SESSION_LOGOUT_EVENT = 'rbos:logout';
const TOKEN_REPLACING_AUTH_PATHS = new Set([
  '/auth/login',
  '/auth/logout',
  '/auth/password',
  '/auth/switch-user',
  '/auth/exit-switch'
]);

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  readonly requestId?: string;

  constructor(status: number, code: string, message: string, details?: unknown, requestId?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
  }
}

function joinUrl(baseUrl: string, path: string) {
  return `${baseUrl.replace(/\/$/, '')}/${path.replace(/^\//, '')}`;
}

function requestHeadersForToken(token: string | undefined, extra: Record<string, string> = {}) {
  const headers: Record<string, string> = { Accept: 'application/json', ...extra };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export function configureApiClient(config: Partial<ApiClientConfig>) {
  apiClientConfig = { ...apiClientConfig, ...config };
  clearApiGetCache();
}

export function getApiClientConfig() {
  return apiClientConfig;
}

export function clearApiGetCache() {
  apiGetCache.clear();
  apiGetInFlight.clear();
  apiGetWarmTargets.clear();
}

function invalidateApiGetCache() {
  apiGetCache.clear();
  apiGetInFlight.clear();
}

function apiGetIdentity(path: string) {
  return `${apiClientConfig.baseUrl}\u001f${authCacheIdentity}\u001f${path}`;
}

function rememberApiGetWarmTarget(path: string, cacheTtlMs: number, domain: NonNullable<ApiGetOptions['cacheWarmDomain']>) {
  apiGetWarmTargets.delete(path);
  apiGetWarmTargets.set(path, { cacheTtlMs, domain });
  while (apiGetWarmTargets.size > MAX_API_GET_WARM_TARGETS) {
    const oldestPath = apiGetWarmTargets.keys().next().value as string | undefined;
    if (!oldestPath) break;
    apiGetWarmTargets.delete(oldestPath);
  }
}

function cacheWarmDomainsForWrite(path: string) {
  const normalizedPath = path.split('?')[0] ?? path;
  const domains = new Set<NonNullable<ApiGetOptions['cacheWarmDomain']>>();
  if (/\/(outbound|sales|refund|month-close)/.test(normalizedPath)) domains.add('sales-dashboard');
  if (/\/inventory\//.test(normalizedPath)) domains.add('inventory-dashboard');
  return domains;
}

async function warmRecentApiGetCache(writePath: string) {
  const domains = cacheWarmDomainsForWrite(writePath);
  if (domains.size === 0) return;
  const targets = [...apiGetWarmTargets.entries()].filter(([, target]) => domains.has(target.domain));
  let nextIndex = 0;
  async function worker() {
    while (nextIndex < targets.length) {
      const [path, target] = targets[nextIndex] ?? [];
      nextIndex += 1;
      if (path && target) await apiGet(path, { cacheTtlMs: target.cacheTtlMs, cacheWarmDomain: target.domain }).catch(() => undefined);
    }
  }
  await Promise.all(Array.from({ length: Math.min(API_GET_WARM_CONCURRENCY, targets.length) }, () => worker()));
}

function refreshCacheAfterWrite(path: string) {
  invalidateApiGetCache();
  if (isTokenReplacingAuthPath(path)) {
    apiGetWarmTargets.clear();
    return;
  }
  void warmRecentApiGetCache(path);
}

function pruneApiGetCache(now: number) {
  for (const [key, entry] of apiGetCache) {
    if (entry.expiresAt <= now) {
      apiGetCache.delete(key);
    }
  }
  while (apiGetCache.size >= MAX_API_GET_CACHE_ENTRIES) {
    const oldestKey = apiGetCache.keys().next().value as string | undefined;
    if (!oldestKey) break;
    apiGetCache.delete(oldestKey);
  }
}

function applyApiAuthToken(token: string, options: { preserveGetCache?: boolean } = {}) {
  if (token !== memoryAuthToken && !options.preserveGetCache) {
    authCacheIdentity += 1;
    clearApiGetCache();
  }
  memoryAuthToken = token;
  lastSessionExtendedAt = Date.now();
  startSessionWatchdog({
    getLastApiResponseAt: getLastSessionExtendedAt,
    onIdle: expireApiSession,
    onKeepAlive: keepApiSessionAlive
  });
}

export function setApiAuthToken(token: string) {
  applyApiAuthToken(token);
  return storeVolatileSessionToken(token);
}

export function getStoredAuthToken() {
  return memoryAuthToken;
}

export async function restoreApiAuthToken() {
  if (memoryAuthToken) {
    return memoryAuthToken;
  }
  const restoredToken = await restoreVolatileSessionToken();
  if (restoredToken) {
    applyApiAuthToken(restoredToken);
  }
  return restoredToken;
}

export function clearApiAuthToken() {
  if (memoryAuthToken !== undefined) {
    authCacheIdentity += 1;
  }
  clearApiGetCache();
  memoryAuthToken = undefined;
  lastSessionExtendedAt = 0;
  stopSessionWatchdog();
  return clearVolatileSessionToken();
}

function getLastSessionExtendedAt() {
  return lastSessionExtendedAt;
}

async function keepApiSessionAlive() {
  try {
    await apiGet('/auth/me');
  } catch {
    // 401 responses are handled centrally; other keep-alive failures are silent.
  }
}

function dispatchSessionLogoutEvent() {
  window.dispatchEvent(new Event(SESSION_LOGOUT_EVENT));
}

function expireApiSession() {
  void clearApiAuthToken();
  dispatchSessionLogoutEvent();
}

function isTokenReplacingAuthPath(path: string) {
  const normalizedPath = path.split('?')[0]?.replace(/\/+$/, '') || '/';
  return TOKEN_REPLACING_AUTH_PATHS.has(normalizedPath);
}

async function applyRenewedAuthToken(response: Response, requestToken: string | undefined, requestPath: string) {
  if (isTokenReplacingAuthPath(requestPath)) {
    return;
  }
  const renewedToken = response.headers.get(RENEWED_AUTH_TOKEN_HEADER);
  if (renewedToken && requestToken && getStoredAuthToken() === requestToken) {
    applyApiAuthToken(renewedToken, { preserveGetCache: true });
    await storeVolatileSessionToken(renewedToken);
  }
}

function isCredentialAuthFailureCode(code: string) {
  return code === 'INVALID_CURRENT_PASSWORD' || code === 'INVALID_CREDENTIALS';
}

function handleUnauthorizedResponse(status: number, code: string, requestToken: string | undefined) {
  if (status !== 401 || !requestToken || getStoredAuthToken() !== requestToken || isCredentialAuthFailureCode(code)) {
    return;
  }
  expireApiSession();
}

async function recordApiResponse(response: Response, requestToken: string | undefined, requestPath: string) {
  updateSessionWatchdogCallbacks({
    getLastApiResponseAt: getLastSessionExtendedAt,
    onIdle: expireApiSession,
    onKeepAlive: keepApiSessionAlive
  });
  await applyRenewedAuthToken(response, requestToken, requestPath);
}

async function parseApiError(response: Response) {
  let code = `HTTP_${response.status}`;
  let message = `接口请求失败(HTTP ${response.status})`;
  let details: unknown;
  let requestId: string | undefined;
  try {
    const payload = (await response.json()) as { error?: { code?: unknown; message?: unknown; details?: unknown; requestId?: unknown } };
    if (typeof payload.error?.code === 'string' && payload.error.code.trim()) {
      code = payload.error.code;
    }
    if (typeof payload.error?.message === 'string' && payload.error.message.trim()) {
      message = payload.error.message;
    }
    details = payload.error?.details;
    if (typeof payload.error?.requestId === 'string' && payload.error.requestId.trim()) {
      requestId = payload.error.requestId.trim();
    }
  } catch {
    // Keep the generic HTTP error when the backend does not return JSON.
  }
  return { code, message, details, requestId };
}

async function throwApiError(response: Response, requestToken: string | undefined): Promise<never> {
  const { code, message, details, requestId } = await parseApiError(response);
  handleUnauthorizedResponse(response.status, code, requestToken);
  throw new ApiError(response.status, code, message, details, requestId);
}

async function requestApiGet<T>(path: string): Promise<ApiResponse<T>> {
  const requestToken = getStoredAuthToken();
  const response = await fetch(joinUrl(apiClientConfig.baseUrl, path), {
    method: 'GET',
    headers: requestHeadersForToken(requestToken)
  });
  await recordApiResponse(response, requestToken, path);

  if (!response.ok) {
    await throwApiError(response, requestToken);
  }

  return (await response.json()) as ApiResponse<T>;
}

export function apiGet<T>(path: string, options: ApiGetOptions = {}): Promise<ApiResponse<T>> {
  const cacheTtlMs = Math.max(0, options.cacheTtlMs ?? 0);
  if (cacheTtlMs === 0) {
    if (!options.dedupeInFlight) return requestApiGet(path);
    const requestKey = apiGetIdentity(path);
    const pending = apiGetInFlight.get(requestKey);
    if (pending) return pending as Promise<ApiResponse<T>>;
    const request = requestApiGet<T>(path).finally(() => {
      if (apiGetInFlight.get(requestKey) === request) apiGetInFlight.delete(requestKey);
    });
    apiGetInFlight.set(requestKey, request as Promise<ApiResponse<unknown>>);
    return request;
  }

  const cacheKey = apiGetIdentity(path);
  const cached = apiGetCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    apiGetCache.delete(cacheKey);
    apiGetCache.set(cacheKey, cached);
    if (options.cacheWarmDomain) rememberApiGetWarmTarget(path, cacheTtlMs, options.cacheWarmDomain);
    return cached.request as Promise<ApiResponse<T>>;
  }

  const request = requestApiGet<T>(path)
    .then((response) => {
      const current = apiGetCache.get(cacheKey);
      if (current?.request === request) {
        current.expiresAt = Date.now() + cacheTtlMs;
      }
      if (options.cacheWarmDomain) rememberApiGetWarmTarget(path, cacheTtlMs, options.cacheWarmDomain);
      return response;
    })
    .catch((error: unknown) => {
      const current = apiGetCache.get(cacheKey);
      if (current?.request === request) {
        apiGetCache.delete(cacheKey);
      }
      throw error;
    });
  pruneApiGetCache(Date.now());
  apiGetCache.set(cacheKey, {
    expiresAt: Date.now() + cacheTtlMs,
    request: request as Promise<ApiResponse<unknown>>
  });
  return request;
}

function responseFilename(response: Response) {
  const contentDisposition = response.headers.get('Content-Disposition') ?? '';
  const encoded = contentDisposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  if (!encoded) return undefined;
  try {
    return decodeURIComponent(encoded.trim());
  } catch {
    return undefined;
  }
}

export async function apiDownload(path: string, fallbackFilename: string) {
  const requestToken = getStoredAuthToken();
  const response = await fetch(joinUrl(apiClientConfig.baseUrl, path), {
    method: 'GET',
    headers: requestHeadersForToken(requestToken, {
      Accept: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    })
  });
  await recordApiResponse(response, requestToken, path);
  if (!response.ok) await throwApiError(response, requestToken);

  const objectUrl = URL.createObjectURL(await response.blob());
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = responseFilename(response) ?? fallbackFilename;
  anchor.hidden = true;
  document.body.append(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    URL.revokeObjectURL(objectUrl);
  }
}

export async function apiPost<TResponse, TBody extends Record<string, unknown> = Record<string, unknown>>(
  path: string,
  body: TBody
): Promise<ApiResponse<TResponse>> {
  invalidateApiGetCache();
  const requestToken = getStoredAuthToken();
  const response = await fetch(joinUrl(apiClientConfig.baseUrl, path), {
    method: 'POST',
    headers: requestHeadersForToken(requestToken, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(body)
  });
  await recordApiResponse(response, requestToken, path);

  if (!response.ok) {
    await throwApiError(response, requestToken);
  }

  const payload = (await response.json()) as ApiResponse<TResponse>;
  refreshCacheAfterWrite(path);
  return payload;
}

export async function apiPostBinary<TResponse>(path: string, body: BodyInit, contentType: string): Promise<ApiResponse<TResponse>> {
  invalidateApiGetCache();
  const requestToken = getStoredAuthToken();
  const response = await fetch(joinUrl(apiClientConfig.baseUrl, path), {
    method: 'POST',
    headers: requestHeadersForToken(requestToken, { 'Content-Type': contentType }),
    body
  });
  await recordApiResponse(response, requestToken, path);

  if (!response.ok) {
    await throwApiError(response, requestToken);
  }

  const payload = (await response.json()) as ApiResponse<TResponse>;
  refreshCacheAfterWrite(path);
  return payload;
}

export async function apiPatch<TResponse, TBody extends Record<string, unknown> = Record<string, unknown>>(
  path: string,
  body: TBody
): Promise<ApiResponse<TResponse>> {
  invalidateApiGetCache();
  const requestToken = getStoredAuthToken();
  const response = await fetch(joinUrl(apiClientConfig.baseUrl, path), {
    method: 'PATCH',
    headers: requestHeadersForToken(requestToken, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(body)
  });
  await recordApiResponse(response, requestToken, path);

  if (!response.ok) {
    await throwApiError(response, requestToken);
  }

  const payload = (await response.json()) as ApiResponse<TResponse>;
  refreshCacheAfterWrite(path);
  return payload;
}

export async function apiPut<TResponse, TBody extends Record<string, unknown> = Record<string, unknown>>(
  path: string,
  body: TBody
): Promise<ApiResponse<TResponse>> {
  invalidateApiGetCache();
  const requestToken = getStoredAuthToken();
  const response = await fetch(joinUrl(apiClientConfig.baseUrl, path), {
    method: 'PUT',
    headers: requestHeadersForToken(requestToken, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(body)
  });
  await recordApiResponse(response, requestToken, path);

  if (!response.ok) {
    await throwApiError(response, requestToken);
  }

  const payload = (await response.json()) as ApiResponse<TResponse>;
  refreshCacheAfterWrite(path);
  return payload;
}

export async function apiDelete<TResponse>(path: string): Promise<ApiResponse<TResponse>> {
  invalidateApiGetCache();
  const requestToken = getStoredAuthToken();
  const response = await fetch(joinUrl(apiClientConfig.baseUrl, path), {
    method: 'DELETE',
    headers: requestHeadersForToken(requestToken)
  });
  await recordApiResponse(response, requestToken, path);

  if (!response.ok) {
    await throwApiError(response, requestToken);
  }

  const payload = (await response.json()) as ApiResponse<TResponse>;
  refreshCacheAfterWrite(path);
  return payload;
}

export async function apiGetBlob(path: string): Promise<Blob> {
  const requestToken = getStoredAuthToken();
  const response = await fetch(joinUrl(apiClientConfig.baseUrl, path), {
    method: 'GET',
    headers: requestHeadersForToken(requestToken, { Accept: '*/*' })
  });
  await recordApiResponse(response, requestToken, path);

  if (!response.ok) {
    await throwApiError(response, requestToken);
  }

  return await response.blob();
}
