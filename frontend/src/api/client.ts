import type { ApiResponse } from './types';
import {
  startSessionWatchdog,
  stopSessionWatchdog,
  updateSessionWatchdogCallbacks
} from './sessionWatchdog';

export interface ApiClientConfig {
  baseUrl: string;
}

const defaultApiClientConfig: ApiClientConfig = {
  baseUrl: import.meta.env.VITE_API_BASE_URL ?? 'http://127.0.0.1:8787/api'
};

let apiClientConfig: ApiClientConfig = { ...defaultApiClientConfig };
let memoryAuthToken: string | undefined;
let lastSessionExtendedAt = 0;

const RENEWED_AUTH_TOKEN_HEADER = 'x-renewed-auth-token';
const SESSION_LOGOUT_EVENT = 'rbos:logout';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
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
}

export function getApiClientConfig() {
  return apiClientConfig;
}

export function setApiAuthToken(token: string) {
  memoryAuthToken = token;
  lastSessionExtendedAt = Date.now();
  startSessionWatchdog({
    getLastApiResponseAt: getLastSessionExtendedAt,
    onIdle: expireApiSession,
    onKeepAlive: keepApiSessionAlive
  });
}

export function getStoredAuthToken() {
  return memoryAuthToken;
}

export function clearApiAuthToken() {
  memoryAuthToken = undefined;
  lastSessionExtendedAt = 0;
  stopSessionWatchdog();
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
  clearApiAuthToken();
  dispatchSessionLogoutEvent();
}

function applyRenewedAuthToken(response: Response, requestToken: string | undefined) {
  const renewedToken = response.headers.get(RENEWED_AUTH_TOKEN_HEADER);
  if (renewedToken && requestToken && getStoredAuthToken() === requestToken) {
    setApiAuthToken(renewedToken);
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

function recordApiResponse(response: Response, requestToken: string | undefined) {
  updateSessionWatchdogCallbacks({
    getLastApiResponseAt: getLastSessionExtendedAt,
    onIdle: expireApiSession,
    onKeepAlive: keepApiSessionAlive
  });
  applyRenewedAuthToken(response, requestToken);
}

async function parseApiError(response: Response) {
  let code = `HTTP_${response.status}`;
  let message = `API request failed: ${response.status}`;
  let details: unknown;
  try {
    const payload = (await response.json()) as { error?: { code?: unknown; message?: unknown; details?: unknown } };
    if (typeof payload.error?.code === 'string' && payload.error.code.trim()) {
      code = payload.error.code;
    }
    if (typeof payload.error?.message === 'string' && payload.error.message.trim()) {
      message = payload.error.message;
    }
    details = payload.error?.details;
  } catch {
    // Keep the generic HTTP error when the backend does not return JSON.
  }
  return { code, message, details };
}

async function throwApiError(response: Response, requestToken: string | undefined): Promise<never> {
  const { code, message, details } = await parseApiError(response);
  handleUnauthorizedResponse(response.status, code, requestToken);
  throw new ApiError(response.status, code, message, details);
}

export async function apiGet<T>(path: string): Promise<ApiResponse<T>> {
  const requestToken = getStoredAuthToken();
  const response = await fetch(joinUrl(apiClientConfig.baseUrl, path), {
    method: 'GET',
    headers: requestHeadersForToken(requestToken)
  });
  recordApiResponse(response, requestToken);

  if (!response.ok) {
    await throwApiError(response, requestToken);
  }

  return (await response.json()) as ApiResponse<T>;
}

export async function apiPost<TResponse, TBody extends Record<string, unknown> = Record<string, unknown>>(
  path: string,
  body: TBody
): Promise<ApiResponse<TResponse>> {
  const requestToken = getStoredAuthToken();
  const response = await fetch(joinUrl(apiClientConfig.baseUrl, path), {
    method: 'POST',
    headers: requestHeadersForToken(requestToken, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(body)
  });
  recordApiResponse(response, requestToken);

  if (!response.ok) {
    await throwApiError(response, requestToken);
  }

  return (await response.json()) as ApiResponse<TResponse>;
}

export async function apiPostBinary<TResponse>(path: string, body: BodyInit, contentType: string): Promise<ApiResponse<TResponse>> {
  const requestToken = getStoredAuthToken();
  const response = await fetch(joinUrl(apiClientConfig.baseUrl, path), {
    method: 'POST',
    headers: requestHeadersForToken(requestToken, { 'Content-Type': contentType }),
    body
  });
  recordApiResponse(response, requestToken);

  if (!response.ok) {
    await throwApiError(response, requestToken);
  }

  return (await response.json()) as ApiResponse<TResponse>;
}

export async function apiPatch<TResponse, TBody extends Record<string, unknown> = Record<string, unknown>>(
  path: string,
  body: TBody
): Promise<ApiResponse<TResponse>> {
  const requestToken = getStoredAuthToken();
  const response = await fetch(joinUrl(apiClientConfig.baseUrl, path), {
    method: 'PATCH',
    headers: requestHeadersForToken(requestToken, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(body)
  });
  recordApiResponse(response, requestToken);

  if (!response.ok) {
    await throwApiError(response, requestToken);
  }

  return (await response.json()) as ApiResponse<TResponse>;
}

export async function apiPut<TResponse, TBody extends Record<string, unknown> = Record<string, unknown>>(
  path: string,
  body: TBody
): Promise<ApiResponse<TResponse>> {
  const requestToken = getStoredAuthToken();
  const response = await fetch(joinUrl(apiClientConfig.baseUrl, path), {
    method: 'PUT',
    headers: requestHeadersForToken(requestToken, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(body)
  });
  recordApiResponse(response, requestToken);

  if (!response.ok) {
    await throwApiError(response, requestToken);
  }

  return (await response.json()) as ApiResponse<TResponse>;
}

export async function apiDelete<TResponse>(path: string): Promise<ApiResponse<TResponse>> {
  const requestToken = getStoredAuthToken();
  const response = await fetch(joinUrl(apiClientConfig.baseUrl, path), {
    method: 'DELETE',
    headers: requestHeadersForToken(requestToken)
  });
  recordApiResponse(response, requestToken);

  if (!response.ok) {
    await throwApiError(response, requestToken);
  }

  return (await response.json()) as ApiResponse<TResponse>;
}
