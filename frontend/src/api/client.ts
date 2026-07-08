import type { ApiResponse } from './types';

export interface ApiClientConfig {
  baseUrl: string;
}

const defaultApiClientConfig: ApiClientConfig = {
  baseUrl: import.meta.env.VITE_API_BASE_URL ?? 'http://127.0.0.1:8787/api'
};

let apiClientConfig: ApiClientConfig = { ...defaultApiClientConfig };
let memoryAuthToken: string | undefined;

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

function requestHeaders(extra: Record<string, string> = {}) {
  const token = getStoredAuthToken();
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
}

export function getStoredAuthToken() {
  return memoryAuthToken;
}

export function clearApiAuthToken() {
  memoryAuthToken = undefined;
}

async function throwApiError(response: Response): Promise<never> {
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
  throw new ApiError(response.status, code, message, details);
}

export async function apiGet<T>(path: string): Promise<ApiResponse<T>> {
  const response = await fetch(joinUrl(apiClientConfig.baseUrl, path), {
    method: 'GET',
    headers: requestHeaders()
  });

  if (!response.ok) {
    await throwApiError(response);
  }

  return (await response.json()) as ApiResponse<T>;
}

export async function apiPost<TResponse, TBody extends Record<string, unknown> = Record<string, unknown>>(
  path: string,
  body: TBody
): Promise<ApiResponse<TResponse>> {
  const response = await fetch(joinUrl(apiClientConfig.baseUrl, path), {
    method: 'POST',
    headers: requestHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(body)
  });

  if (!response.ok) {
    await throwApiError(response);
  }

  return (await response.json()) as ApiResponse<TResponse>;
}

export async function apiPostBinary<TResponse>(path: string, body: BodyInit, contentType: string): Promise<ApiResponse<TResponse>> {
  const response = await fetch(joinUrl(apiClientConfig.baseUrl, path), {
    method: 'POST',
    headers: requestHeaders({ 'Content-Type': contentType }),
    body
  });

  if (!response.ok) {
    await throwApiError(response);
  }

  return (await response.json()) as ApiResponse<TResponse>;
}

export async function apiPatch<TResponse, TBody extends Record<string, unknown> = Record<string, unknown>>(
  path: string,
  body: TBody
): Promise<ApiResponse<TResponse>> {
  const response = await fetch(joinUrl(apiClientConfig.baseUrl, path), {
    method: 'PATCH',
    headers: requestHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(body)
  });

  if (!response.ok) {
    await throwApiError(response);
  }

  return (await response.json()) as ApiResponse<TResponse>;
}

export async function apiPut<TResponse, TBody extends Record<string, unknown> = Record<string, unknown>>(
  path: string,
  body: TBody
): Promise<ApiResponse<TResponse>> {
  const response = await fetch(joinUrl(apiClientConfig.baseUrl, path), {
    method: 'PUT',
    headers: requestHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(body)
  });

  if (!response.ok) {
    await throwApiError(response);
  }

  return (await response.json()) as ApiResponse<TResponse>;
}

export async function apiDelete<TResponse>(path: string): Promise<ApiResponse<TResponse>> {
  const response = await fetch(joinUrl(apiClientConfig.baseUrl, path), {
    method: 'DELETE',
    headers: requestHeaders()
  });

  if (!response.ok) {
    await throwApiError(response);
  }

  return (await response.json()) as ApiResponse<TResponse>;
}
