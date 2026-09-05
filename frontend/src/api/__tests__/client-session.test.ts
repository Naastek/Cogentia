import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  apiGet,
  apiPost,
  clearApiAuthToken,
  configureApiClient,
  getStoredAuthToken,
  setApiAuthToken
} from '../client';
import { changePassword, login } from '../services/auth';
import { getProfitDashboardResource } from '../services/profitDashboard';
import { getWorkbenchTasks } from '../services/workbenchTasks';
import {
  SESSION_IDLE_LIMIT_MS,
  SESSION_KEEPALIVE_AFTER_MS,
  SESSION_KEEPALIVE_RETRY_AFTER_MS,
  SESSION_WATCHDOG_INTERVAL_MS
} from '../sessionWatchdog';

type FetchCall = Parameters<typeof fetch>;
type FetchHandler = (input: FetchCall[0], init?: FetchCall[1]) => Response | Promise<Response>;

const originalFetch = globalThis.fetch;

function jsonResponse(payload: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(payload), {
    headers: { 'Content-Type': 'application/json', ...headers },
    status
  });
}

function installFetch(handler: FetchHandler) {
  const calls: FetchCall[] = [];
  globalThis.fetch = (async (input, init) => {
    calls.push([input, init]);
    return handler(input, init);
  }) as typeof fetch;
  return calls;
}

function installFetchQueue(responses: Response[]) {
  return installFetch(() => {
    const response = responses.shift();
    if (!response) {
      throw new Error('No queued response for fetch call');
    }
    return response;
  });
}

function installUnauthorizedFetch() {
  return installFetch(() => jsonResponse({ error: { code: 'UNAUTHENTICATED', message: 'expired' } }, 401));
}

function createDeferredResponse() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((nextResolve) => {
    resolve = nextResolve;
  });
  return { promise, resolve };
}

class NameKeyedSharedWorker {
  static readonly names: string[] = [];
  static readonly tokens = new Map<string, string | undefined>();
  readonly port: MessagePort;

  static reset() {
    NameKeyedSharedWorker.names.length = 0;
    NameKeyedSharedWorker.tokens.clear();
  }

  addEventListener() {}

  constructor(_scriptUrl: string | URL, options?: string | WorkerOptions) {
    const name = typeof options === 'string' ? options : options?.name ?? '';
    NameKeyedSharedWorker.names.push(name);
    const port = {
      onmessage: null as ((event: MessageEvent) => void) | null,
      postMessage(message: { action: 'clear' | 'get' | 'set'; id: number; token?: string }) {
        if (message.action === 'set') {
          NameKeyedSharedWorker.tokens.set(name, message.token);
        } else if (message.action === 'clear') {
          NameKeyedSharedWorker.tokens.delete(name);
        }
        queueMicrotask(() => {
          port.onmessage?.(new MessageEvent('message', {
            data: { id: message.id, token: NameKeyedSharedWorker.tokens.get(name) }
          }));
        });
      },
      start() {}
    };
    this.port = port as unknown as MessagePort;
  }
}

async function expectRejectedRequest() {
  await expect(apiGet('/secure')).rejects.toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });
}

describe('API client session handling', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-10T00:00:00.000Z'));
    configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
    clearApiAuthToken();
  });

  afterEach(() => {
    clearApiAuthToken();
    vi.useRealTimers();
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('replaces the in-memory token from the renewal response header', async () => {
    setApiAuthToken('old-token');
    installFetch(() => jsonResponse({ data: { ok: true } }, 200, { 'x-renewed-auth-token': 'renewed-token' }));

    await apiGet('/secure');

    expect(getStoredAuthToken()).toBe('renewed-token');
  });

  it('deduplicates opted-in GET requests and automatically rebuilds hot cache entries after writes', async () => {
    const calls = installFetch(() => jsonResponse({ data: { ok: true } }));

    await Promise.all([
      apiGet('/cached-center', { cacheTtlMs: 10_000, cacheWarmDomain: 'sales-dashboard' }),
      apiGet('/cached-center', { cacheTtlMs: 10_000, cacheWarmDomain: 'sales-dashboard' })
    ]);
    await apiGet('/cached-center', { cacheTtlMs: 10_000, cacheWarmDomain: 'sales-dashboard' });

    expect(calls).toHaveLength(1);

    await apiPost('/sales-data/refresh', {});
    expect(calls).toHaveLength(3);
    await apiGet('/cached-center', { cacheTtlMs: 10_000, cacheWarmDomain: 'sales-dashboard' });

    expect(calls).toHaveLength(3);
  });

  it('coalesces only simultaneous resource reads and starts a fresh request after success or failure', async () => {
    const firstResponse = createDeferredResponse();
    let requestCount = 0;
    const calls = installFetch(() => {
      requestCount += 1;
      if (requestCount === 1) return firstResponse.promise;
      if (requestCount === 2) return jsonResponse({ error: { code: 'RESOURCE_FAILED', message: '暂时失败' } }, 503);
      return jsonResponse({ data: { month: '2026-08', tasks: [] } });
    });

    const first = getWorkbenchTasks({ month: '2026-08' });
    const duplicate = getWorkbenchTasks({ month: '2026-08' });
    expect(calls).toHaveLength(1);
    firstResponse.resolve(jsonResponse({ data: { month: '2026-08', tasks: [] } }));
    await Promise.all([first, duplicate]);

    await expect(getWorkbenchTasks({ month: '2026-08' })).rejects.toMatchObject({ status: 503, code: 'RESOURCE_FAILED' });
    await getWorkbenchTasks({ month: '2026-08' });
    await getWorkbenchTasks({ month: '2026-08' });
    expect(calls).toHaveLength(4);
  });

  it('opts the profit resource into in-flight coalescing without retaining the normalized result', async () => {
    const pending = createDeferredResponse();
    let requestCount = 0;
    const payload = {
      data: {
        context: { monthClose: [] },
        summary: {},
        channelContribution: [],
        influencers: [],
        salesUnits: [],
        expenseLedger: []
      }
    };
    const calls = installFetch(() => {
      requestCount += 1;
      return requestCount === 1 ? pending.promise : jsonResponse(payload);
    });

    const first = getProfitDashboardResource('2026-08');
    const duplicate = getProfitDashboardResource('2026-08');
    expect(calls).toHaveLength(1);
    pending.resolve(jsonResponse(payload));
    await Promise.all([first, duplicate]);

    await getProfitDashboardResource('2026-08');
    expect(calls).toHaveLength(2);
  });

  it('isolates in-flight resources by query and authentication identity without stale cleanup races', async () => {
    const oldAccountResponse = createDeferredResponse();
    const differentMonthResponse = createDeferredResponse();
    const newAccountResponse = createDeferredResponse();
    const responses = [oldAccountResponse, differentMonthResponse, newAccountResponse];
    const calls = installFetch(() => responses[calls.length - 1]!.promise);
    setApiAuthToken('account-a');

    const oldAccount = getWorkbenchTasks({ month: '2026-08' });
    const differentMonth = getWorkbenchTasks({ month: '2026-09' });
    expect(calls).toHaveLength(2);
    setApiAuthToken('account-b');
    const newAccount = getWorkbenchTasks({ month: '2026-08' });
    expect(calls).toHaveLength(3);

    oldAccountResponse.resolve(jsonResponse({ data: { month: '2026-08', tasks: [] } }));
    await oldAccount;
    const duplicateNewAccount = getWorkbenchTasks({ month: '2026-08' });
    expect(calls).toHaveLength(3);
    differentMonthResponse.resolve(jsonResponse({ data: { month: '2026-09', tasks: [] } }));
    newAccountResponse.resolve(jsonResponse({ data: { month: '2026-08', tasks: [] } }));
    await Promise.all([differentMonth, newAccount, duplicateNewAccount]);
  });

  it('invalidates in-flight coalescing on base URL changes and writes while late reads remain harmless', async () => {
    const initialRead = createDeferredResponse();
    const configuredRead = createDeferredResponse();
    const readBeforeWriteResponse = createDeferredResponse();
    const postResponse = createDeferredResponse();
    const afterWriteRead = createDeferredResponse();
    const getResponses = [initialRead, configuredRead, readBeforeWriteResponse, afterWriteRead];
    let getIndex = 0;
    const calls = installFetch((input, init) => {
      if (init?.method === 'POST') return postResponse.promise;
      void input;
      const response = getResponses[getIndex];
      getIndex += 1;
      if (!response) throw new Error('Unexpected GET request');
      return response.promise;
    });

    const beforeConfig = getWorkbenchTasks();
    configureApiClient({ baseUrl: 'http://resource.test/api' });
    const afterConfig = getWorkbenchTasks();
    expect(calls).toHaveLength(2);
    initialRead.resolve(jsonResponse({ data: { month: null, tasks: [] } }));
    await beforeConfig;
    expect(getWorkbenchTasks()).toBe(afterConfig);

    configuredRead.resolve(jsonResponse({ data: { month: null, tasks: [] } }));
    await afterConfig;
    const readBeforeWrite = getWorkbenchTasks();
    const write = apiPost('/resource/refresh', {});
    postResponse.resolve(jsonResponse({ data: { ok: true } }));
    await write;
    const readAfterWrite = getWorkbenchTasks();
    readBeforeWriteResponse.resolve(jsonResponse({ data: { month: null, tasks: [] } }));
    await readBeforeWrite;
    expect(getWorkbenchTasks()).toBe(readAfterWrite);
    afterWriteRead.resolve(jsonResponse({ data: { month: null, tasks: [] } }));
    await readAfterWrite;
  });

  it('does not replay protected warm targets with an old identity after token-replacing auth writes', async () => {
    setApiAuthToken('old-token');
    const calls = installFetch(() => jsonResponse({ data: { ok: true } }));

    await apiGet('/sales-dashboard-v2/summary', { cacheTtlMs: 10_000, cacheWarmDomain: 'sales-dashboard' });
    await apiPost('/auth/logout', {});

    expect(calls).toHaveLength(2);
  });

  it('keeps opted-in GET cache entries across sliding token renewal for the same session', async () => {
    setApiAuthToken('old-token');
    const calls = installFetch(() =>
      jsonResponse({ data: { ok: true } }, 200, { 'x-renewed-auth-token': 'renewed-token' })
    );

    await apiGet('/cached-center', { cacheTtlMs: 10_000 });
    await apiGet('/cached-center', { cacheTtlMs: 10_000 });

    expect(getStoredAuthToken()).toBe('renewed-token');
    expect(calls).toHaveLength(1);
  });

  it('does not retain a stale GET started while a write is still pending', async () => {
    const writeResponse = createDeferredResponse();
    let getCount = 0;
    const calls = installFetch((_input, init) => {
      if (init?.method === 'POST') {
        return writeResponse.promise;
      }
      getCount += 1;
      return jsonResponse({ data: { version: getCount === 1 ? 'before-write' : getCount === 2 ? 'stale-during-write' : 'after-write' } });
    });

    await apiGet('/cached-center', { cacheTtlMs: 10_000 });
    const write = apiPost('/cached-center/refresh', {});
    await apiGet('/cached-center', { cacheTtlMs: 10_000 });
    writeResponse.resolve(jsonResponse({ data: { ok: true } }));
    await write;

    const refreshed = await apiGet<{ version: string }>('/cached-center', { cacheTtlMs: 10_000 });

    expect(refreshed.data.version).toBe('after-write');
    expect(calls).toHaveLength(4);
  });

  it('never reuses a cached GET response across auth-token changes or past its TTL', async () => {
    const calls = installFetch(() => jsonResponse({ data: { ok: true } }));
    setApiAuthToken('first-token');

    await apiGet('/cached-sensitive', { cacheTtlMs: 1_000 });
    setApiAuthToken('second-token');
    await apiGet('/cached-sensitive', { cacheTtlMs: 1_000 });
    vi.advanceTimersByTime(1_001);
    await apiGet('/cached-sensitive', { cacheTtlMs: 1_000 });

    expect(calls).toHaveLength(3);
  });

  it('uses a Chinese fallback message when an API error omits its message', async () => {
    installFetch(() => jsonResponse({ error: { code: 'UPSTREAM_ERROR' } }, 502));

    await expect(apiGet('/upstream-error')).rejects.toMatchObject({
      code: 'UPSTREAM_ERROR',
      message: '接口请求失败(HTTP 502)',
      status: 502
    });
  });

  it('does not let a late renewal response overwrite a newer token', async () => {
    setApiAuthToken('old-token');
    const deferred = createDeferredResponse();
    installFetch(() => deferred.promise);

    const request = apiGet('/secure');
    expect(getStoredAuthToken()).toBe('old-token');

    setApiAuthToken('new-token');
    deferred.resolve(jsonResponse({ data: { ok: true } }, 200, { 'x-renewed-auth-token': 'old-renewed-token' }));
    await request;

    expect(getStoredAuthToken()).toBe('new-token');
  });

  it('clears the token and dispatches one logout event for authenticated 401 responses only', async () => {
    setApiAuthToken('expired-token');
    installUnauthorizedFetch();
    const logoutEvents: string[] = [];
    window.addEventListener('rbos:logout', () => logoutEvents.push(getStoredAuthToken() ?? 'cleared'));

    await expectRejectedRequest();
    await expectRejectedRequest();

    expect(getStoredAuthToken()).toBeUndefined();
    expect(logoutEvents).toEqual(['cleared']);
  });

  it('ignores a late 401 response for a token that is no longer current', async () => {
    setApiAuthToken('old-token');
    const deferred = createDeferredResponse();
    installFetch(() => deferred.promise);
    const logoutListener = vi.fn();
    window.addEventListener('rbos:logout', logoutListener);

    const request = apiGet('/secure');
    setApiAuthToken('new-token');
    deferred.resolve(jsonResponse({ error: { code: 'UNAUTHENTICATED', message: 'expired' } }, 401));

    await expect(request).rejects.toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });
    expect(getStoredAuthToken()).toBe('new-token');
    expect(logoutListener).not.toHaveBeenCalled();
  });

  it('does not dispatch logout for unauthenticated 401 responses', async () => {
    installUnauthorizedFetch();
    const logoutListener = vi.fn();
    window.addEventListener('rbos:logout', logoutListener);

    await expectRejectedRequest();

    expect(logoutListener).not.toHaveBeenCalled();
  });

  it('preserves the backend request id on API errors', async () => {
    installFetch(() =>
      jsonResponse(
        {
          error: {
            code: 'LOGIN_RATE_LIMITED',
            message: '登录失败次数过多，请稍后再试。',
            requestId: 'req-login-429'
          }
        },
        429
      )
    );

    await expect(apiGet('/secure')).rejects.toMatchObject({
      status: 429,
      code: 'LOGIN_RATE_LIMITED',
      requestId: 'req-login-429'
    });
  });

  it('does not dispatch logout when changing password with a wrong current password', async () => {
    setApiAuthToken('active-token');
    installFetch(() => jsonResponse({ error: { code: 'INVALID_CURRENT_PASSWORD', message: 'wrong password' } }, 401));
    const logoutListener = vi.fn();
    window.addEventListener('rbos:logout', logoutListener);

    await expect(apiPost('/auth/password', { currentPassword: 'wrong', newPassword: 'new-password' })).rejects.toMatchObject({
      status: 401,
      code: 'INVALID_CURRENT_PASSWORD'
    });

    expect(getStoredAuthToken()).toBe('active-token');
    expect(logoutListener).not.toHaveBeenCalled();
  });

  it('keeps credential endpoint body tokens authoritative over renewal headers', async () => {
    const calls = installFetchQueue([
      jsonResponse({ data: { token: 'login-body-token', user: { id: 'U-1' } } }, 200, {
        'x-renewed-auth-token': 'login-header-token'
      }),
      jsonResponse({ data: { token: 'password-body-token', user: { id: 'U-1' } } }, 200, {
        'x-renewed-auth-token': 'password-header-token'
      })
    ]);

    await login('admin', 'password');
    expect(getStoredAuthToken()).toBe('login-body-token');

    await changePassword('current-password', 'new-password');

    expect(calls).toHaveLength(2);
    expect(getStoredAuthToken()).toBe('password-body-token');
  });

  it('ignores renewal headers on auth endpoints that replace the current token', async () => {
    setApiAuthToken('actor-token');
    installFetch(() => jsonResponse({ data: { token: 'switched-user-token' } }, 200, {
      'x-renewed-auth-token': 'stale-actor-renewal'
    }));

    await apiPost('/auth/switch-user', { userId: 'U-TARGET-01' });

    expect(getStoredAuthToken()).toBe('actor-token');
  });

  it('clears the token and dispatches logout after 90 idle minutes', async () => {
    setApiAuthToken('active-token');
    const logoutListener = vi.fn();
    window.addEventListener('rbos:logout', logoutListener);

    vi.advanceTimersByTime(SESSION_IDLE_LIMIT_MS);

    expect(getStoredAuthToken()).toBeUndefined();
    expect(logoutListener).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('resets the idle timer on activity events', async () => {
    setApiAuthToken('active-token');
    const logoutListener = vi.fn();
    window.addEventListener('rbos:logout', logoutListener);

    vi.advanceTimersByTime(SESSION_IDLE_LIMIT_MS - SESSION_WATCHDOG_INTERVAL_MS);
    window.dispatchEvent(new KeyboardEvent('keydown'));
    vi.advanceTimersByTime(SESSION_WATCHDOG_INTERVAL_MS);

    expect(getStoredAuthToken()).toBe('active-token');
    expect(logoutListener).not.toHaveBeenCalled();

    vi.advanceTimersByTime(SESSION_IDLE_LIMIT_MS);

    expect(getStoredAuthToken()).toBeUndefined();
    expect(logoutListener).toHaveBeenCalledTimes(1);
  });

  it('checks expiration immediately when the document becomes visible', () => {
    setApiAuthToken('active-token');
    const logoutListener = vi.fn();
    window.addEventListener('rbos:logout', logoutListener);
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });

    vi.advanceTimersByTime(SESSION_IDLE_LIMIT_MS - SESSION_WATCHDOG_INTERVAL_MS);
    vi.setSystemTime(Date.now() + SESSION_WATCHDOG_INTERVAL_MS);
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));

    expect(getStoredAuthToken()).toBeUndefined();
    expect(logoutListener).toHaveBeenCalledTimes(1);
  });

  it('removes intervals and activity listeners when stopped', () => {
    setApiAuthToken('active-token');
    const logoutListener = vi.fn();
    window.addEventListener('rbos:logout', logoutListener);

    clearApiAuthToken();
    window.dispatchEvent(new Event('pointerdown'));
    vi.advanceTimersByTime(SESSION_IDLE_LIMIT_MS + SESSION_WATCHDOG_INTERVAL_MS);

    expect(logoutListener).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps active sessions alive when there has been no recent API response', async () => {
    setApiAuthToken('active-token');
    const calls = installFetchQueue([
      jsonResponse({ data: { id: 'U-1' } }, 200, { 'x-renewed-auth-token': 'keepalive-token' })
    ]);

    vi.advanceTimersByTime(SESSION_KEEPALIVE_AFTER_MS);
    await vi.runOnlyPendingTimersAsync();

    expect(calls).toContainEqual([
      'http://127.0.0.1:8787/api/auth/me',
      expect.objectContaining({ method: 'GET' })
    ]);
    expect(getStoredAuthToken()).toBe('keepalive-token');
  });

  it('does not suppress keepalive after repeated API errors without renewal', async () => {
    setApiAuthToken('active-token');
    const responses = [
      jsonResponse({ error: { code: 'FORBIDDEN', message: 'forbidden' } }, 403),
      jsonResponse({ error: { code: 'HTTP_500', message: 'server error' } }, 500),
      jsonResponse({ data: { id: 'U-1' } }, 200, { 'x-renewed-auth-token': 'keepalive-token' })
    ];
    const calls = installFetchQueue(responses);

    await vi.advanceTimersByTimeAsync(SESSION_KEEPALIVE_AFTER_MS - SESSION_WATCHDOG_INTERVAL_MS);
    await expect(apiGet('/forbidden')).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
    await expect(apiGet('/server-error')).rejects.toMatchObject({ status: 500, code: 'HTTP_500' });
    await vi.advanceTimersByTimeAsync(SESSION_WATCHDOG_INTERVAL_MS);

    expect(calls).toContainEqual([
      'http://127.0.0.1:8787/api/auth/me',
      expect.objectContaining({ method: 'GET' })
    ]);
    expect(getStoredAuthToken()).toBe('keepalive-token');
  });

  it('backs off failed keepalive attempts for at least five minutes', async () => {
    vi.setSystemTime(new Date('2026-07-10T01:00:00.000Z'));
    setApiAuthToken('active-token');

    installFetch(() => jsonResponse({ data: { ok: true } }));
    await apiGet('/touch');

    const calls = installFetch(() => Promise.reject(new Error('network unavailable')));

    await vi.advanceTimersByTimeAsync(SESSION_KEEPALIVE_AFTER_MS);

    expect(calls).toHaveLength(1);
    window.dispatchEvent(new KeyboardEvent('keydown'));

    await vi.advanceTimersByTimeAsync(SESSION_KEEPALIVE_RETRY_AFTER_MS - SESSION_WATCHDOG_INTERVAL_MS);

    expect(calls).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(SESSION_WATCHDOG_INTERVAL_MS);

    expect(calls).toHaveLength(2);
  });

  it('does not persist tokens to storage or cookies', async () => {
    const originalLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const originalSessionStorage = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
    const localStorageSet = vi.fn();
    const sessionStorageSet = vi.fn();
    const cookieBefore = document.cookie;
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: { getItem: vi.fn(() => null), setItem: localStorageSet }
    });
    Object.defineProperty(globalThis, 'sessionStorage', {
      configurable: true,
      value: { getItem: vi.fn(() => null), setItem: sessionStorageSet }
    });

    try {
      setApiAuthToken('memory-only-token');
      installFetch(() => jsonResponse({ data: { ok: true } }, 200, { 'x-renewed-auth-token': 'memory-only-renewed' }));

      await apiGet('/secure');

      expect(getStoredAuthToken()).toBe('memory-only-renewed');
      expect(localStorageSet).not.toHaveBeenCalled();
      expect(sessionStorageSet).not.toHaveBeenCalled();
      expect(document.cookie).toBe(cookieBefore);
    } finally {
      if (originalLocalStorage) {
        Object.defineProperty(globalThis, 'localStorage', originalLocalStorage);
      }
      if (originalSessionStorage) {
        Object.defineProperty(globalThis, 'sessionStorage', originalSessionStorage);
      }
    }
  });

  it('restores the authenticated session after a page reload without browser storage', async () => {
    const originalSharedWorker = Object.getOwnPropertyDescriptor(globalThis, 'SharedWorker');
    const originalGetEntriesByType = Object.getOwnPropertyDescriptor(performance, 'getEntriesByType');
    NameKeyedSharedWorker.reset();

    Object.defineProperty(globalThis, 'SharedWorker', {
      configurable: true,
      value: NameKeyedSharedWorker
    });

    try {
      vi.resetModules();
      const currentClient = await import('../client');
      await currentClient.setApiAuthToken('same-tab-session-token');
      const currentTabId = window.sessionStorage.getItem('cogentia:volatile-session-tab-id');

      Object.defineProperty(performance, 'getEntriesByType', {
        configurable: true,
        value: (entryType: string) => entryType === 'navigation' ? [{ type: 'reload' }] : []
      });
      Reflect.deleteProperty(window, '__cogentiaVolatileSessionTabId__');
      vi.resetModules();
      const reloadedClient = await import('../client');
      expect(reloadedClient.getStoredAuthToken()).toBeUndefined();

      await reloadedClient.restoreApiAuthToken();

      expect(reloadedClient.getStoredAuthToken()).toBe('same-tab-session-token');
      expect(NameKeyedSharedWorker.names).toHaveLength(2);
      expect(NameKeyedSharedWorker.names[1]).toBe(NameKeyedSharedWorker.names[0]);
      expect(window.sessionStorage.getItem('cogentia:volatile-session-tab-id')).toBe(currentTabId);
      expect(window.sessionStorage.getItem('cogentia:volatile-session-tab-id')).not.toContain('same-tab-session-token');
      await currentClient.clearApiAuthToken();
      await reloadedClient.clearApiAuthToken();
    } finally {
      vi.resetModules();
      if (originalSharedWorker) {
        Object.defineProperty(globalThis, 'SharedWorker', originalSharedWorker);
      } else {
        Reflect.deleteProperty(globalThis, 'SharedWorker');
      }
      if (originalGetEntriesByType) {
        Object.defineProperty(performance, 'getEntriesByType', originalGetEntriesByType);
      } else {
        Reflect.deleteProperty(performance, 'getEntriesByType');
      }
      Reflect.deleteProperty(window, '__cogentiaVolatileSessionTabId__');
      window.sessionStorage.removeItem('cogentia:volatile-session-tab-id');
    }
  });

  it('does not inherit the opener token when a new tab receives copied session storage', async () => {
    const originalSharedWorker = Object.getOwnPropertyDescriptor(globalThis, 'SharedWorker');
    NameKeyedSharedWorker.reset();
    NameKeyedSharedWorker.tokens.set('cogentia-auth-session:copied-tab-id', 'opener-token');
    window.sessionStorage.setItem('cogentia:volatile-session-tab-id', 'copied-tab-id');
    Reflect.deleteProperty(window, '__cogentiaVolatileSessionTabId__');
    Object.defineProperty(globalThis, 'SharedWorker', {
      configurable: true,
      value: NameKeyedSharedWorker
    });

    try {
      vi.resetModules();
      const newTabClient = await import('../client');

      await newTabClient.restoreApiAuthToken();

      expect(newTabClient.getStoredAuthToken()).toBeUndefined();
      expect(NameKeyedSharedWorker.names).toHaveLength(1);
      expect(NameKeyedSharedWorker.names[0]).not.toBe('cogentia-auth-session:copied-tab-id');
      expect(NameKeyedSharedWorker.names[0]).not.toBe('cogentia-auth-session');
      await newTabClient.clearApiAuthToken();
    } finally {
      vi.resetModules();
      if (originalSharedWorker) {
        Object.defineProperty(globalThis, 'SharedWorker', originalSharedWorker);
      } else {
        Reflect.deleteProperty(globalThis, 'SharedWorker');
      }
      Reflect.deleteProperty(window, '__cogentiaVolatileSessionTabId__');
      window.sessionStorage.removeItem('cogentia:volatile-session-tab-id');
    }
  });

  it('fails closed with distinct worker names when session storage is unavailable', async () => {
    const originalSharedWorker = Object.getOwnPropertyDescriptor(globalThis, 'SharedWorker');
    const originalSessionStorage = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
    NameKeyedSharedWorker.reset();
    Object.defineProperty(globalThis, 'SharedWorker', {
      configurable: true,
      value: NameKeyedSharedWorker
    });
    Object.defineProperty(globalThis, 'sessionStorage', {
      configurable: true,
      value: {
        getItem() {
          throw new DOMException('blocked', 'SecurityError');
        },
        setItem() {
          throw new DOMException('blocked', 'SecurityError');
        }
      }
    });

    try {
      Reflect.deleteProperty(window, '__cogentiaVolatileSessionTabId__');
      vi.resetModules();
      const currentDocumentClient = await import('../client');
      await currentDocumentClient.setApiAuthToken('document-only-token');
      const currentWorkerName = NameKeyedSharedWorker.names[0];

      Reflect.deleteProperty(window, '__cogentiaVolatileSessionTabId__');
      vi.resetModules();
      const nextDocumentClient = await import('../client');
      await nextDocumentClient.restoreApiAuthToken();

      expect(currentWorkerName).not.toBe('cogentia-auth-session');
      expect(NameKeyedSharedWorker.names[1]).not.toBe('cogentia-auth-session');
      expect(NameKeyedSharedWorker.names[1]).not.toBe(currentWorkerName);
      expect(nextDocumentClient.getStoredAuthToken()).toBeUndefined();
      await currentDocumentClient.clearApiAuthToken();
      await nextDocumentClient.clearApiAuthToken();
    } finally {
      vi.resetModules();
      if (originalSharedWorker) {
        Object.defineProperty(globalThis, 'SharedWorker', originalSharedWorker);
      } else {
        Reflect.deleteProperty(globalThis, 'SharedWorker');
      }
      if (originalSessionStorage) {
        Object.defineProperty(globalThis, 'sessionStorage', originalSessionStorage);
      }
      Reflect.deleteProperty(window, '__cogentiaVolatileSessionTabId__');
    }
  });
});
