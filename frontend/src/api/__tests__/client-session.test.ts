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
});
