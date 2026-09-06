// @vitest-environment node

import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createLocalPreviewMiddleware,
  assertLocalPreviewManifestFileSecurity,
  loadLocalPreviewManifest,
  parseLocalPreviewManifest,
  resolveLocalPreviewIntegration,
  validateLocalPreviewRequestSource,
  type LocalPreviewManifest
} from './local-preview-plugin';

const secretLogin = 'local-admin@example.test';
const secretPassword = 'local-preview-password';
const manifest: LocalPreviewManifest = {
  backendUrl: 'http://127.0.0.1:18947',
  databaseName: 'cogentia-reconciliation-local',
  accounts: [
    { id: 'admin', label: '管理员', loginAccount: secretLogin, password: secretPassword },
    { id: 'sales', label: '销售经理', loginAccount: 'local-sales@example.test', password: 'sales-password' }
  ]
};

const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

async function invokeMiddleware(
  fetchImpl: typeof fetch,
  input: { path: string; method?: string; origin?: string; body?: string }
) {
  const middleware = createLocalPreviewMiddleware(manifest, fetchImpl);
  const host = '127.0.0.1:5173';
  const request = Readable.from(input.body === undefined ? [] : [input.body]) as IncomingMessage;
  request.url = input.path;
  request.method = input.method ?? 'GET';
  request.headers = {
    host,
    ...(input.origin ? { origin: input.origin } : {}),
    ...(input.body === undefined ? {} : { 'content-type': 'application/json' })
  };
  Object.defineProperty(request, 'socket', { value: { remoteAddress: '127.0.0.1' } });

  const headers = new Map<string, string>();
  let responseBody = '';
  let resolveEnd: (() => void) | undefined;
  const ended = new Promise<void>((resolve) => { resolveEnd = resolve; });
  const response = {
    destroyed: false,
    headersSent: false,
    statusCode: 200,
    setHeader(name: string, value: string | number | readonly string[]) {
      headers.set(name.toLocaleLowerCase(), String(value));
      return this;
    },
    end(chunk?: string) {
      responseBody = chunk ?? '';
      this.headersSent = true;
      resolveEnd?.();
      return this;
    }
  } as unknown as ServerResponse;
  let calledNext = false;
  middleware(request, response, () => {
    calledNext = true;
    resolveEnd?.();
  });
  await ended;
  return { status: response.statusCode, body: responseBody, headers, calledNext };
}

function validHealthResponse() {
  return new Response(JSON.stringify({ data: {
    eligible: true,
    databaseName: 'cogentia-reconciliation-local'
  } }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' }
  });
}

function writeManifestFile() {
  const directory = mkdtempSync(path.join(tmpdir(), 'cogentia-local-preview-test-'));
  temporaryDirectories.push(directory);
  const file = path.join(directory, 'manifest.json');
  writeFileSync(file, JSON.stringify(manifest), { mode: 0o600 });
  return file;
}

describe('local preview manifest', () => {
  it('accepts only an explicit loopback backend and a local database name', () => {
    expect(parseLocalPreviewManifest(manifest)).toEqual(manifest);
    expect(() => parseLocalPreviewManifest({ ...manifest, backendUrl: 'https://example.com:18947' })).toThrow(/loopback/);
    expect(() => parseLocalPreviewManifest({ ...manifest, backendUrl: 'http://localhost:18947' })).toThrow(/loopback/);
    expect(() => parseLocalPreviewManifest({ ...manifest, backendUrl: 'http://2130706433:18947' })).toThrow(/loopback/);
    expect(() => parseLocalPreviewManifest({ ...manifest, databaseName: 'cogentia-production' })).toThrow(/databaseName/);
  });

  it('requires an external, current-user-owned manifest with exact 0600 permissions', () => {
    const manifestFile = writeManifestFile();
    expect(loadLocalPreviewManifest(manifestFile)).toEqual(manifest);
    expect(() => loadLocalPreviewManifest(fileURLToPath(import.meta.url))).toThrow(/outside the repository/);
    expect(() => assertLocalPreviewManifestFileSecurity(
      { uid: 501, mode: 0o100644, isFile: () => true },
      501
    )).toThrow(/0600/);
    expect(() => assertLocalPreviewManifestFileSecurity(
      { uid: 502, mode: 0o100600, isFile: () => true },
      501
    )).toThrow(/current user/);
  });

  it('rejects a repository or public path even when its symlink resolves to an external 0600 manifest', () => {
    const manifestFile = writeManifestFile();
    const publicTestDirectory = mkdtempSync(path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      'public',
      '.local-preview-manifest-test-'
    ));
    temporaryDirectories.push(publicTestDirectory);
    const publicLink = path.join(publicTestDirectory, 'preview.json');
    symlinkSync(manifestFile, publicLink);

    expect(() => loadLocalPreviewManifest(publicLink)).toThrow(/outside the repository/);
  });

  it('is absent by default and from build and preview, while defining the Vite flag as a string', () => {
    const noConfig = resolveLocalPreviewIntegration({ command: 'serve', isPreview: false }, {});
    expect(noConfig).toEqual({ enabled: false, defineValue: JSON.stringify('false') });

    for (const configEnv of [
      { command: 'build' as const, isPreview: false },
      { command: 'serve' as const, isPreview: true }
    ]) {
      const integration = resolveLocalPreviewIntegration(configEnv, {
        COGENTIA_LOCAL_PREVIEW_CONFIG: '/path/that/must/not/be/read.json'
      });
      expect(integration.plugin).toBeUndefined();
      expect(integration.defineValue).toBe(JSON.stringify('false'));
    }

    const enabled = resolveLocalPreviewIntegration(
      { command: 'serve', isPreview: false },
      { COGENTIA_LOCAL_PREVIEW_CONFIG: writeManifestFile() }
    );
    expect(enabled.enabled).toBe(true);
    expect(enabled.plugin?.name).toBe('cogentia-local-preview');
    expect(enabled.defineValue).toBe(JSON.stringify('true'));
    expect(enabled.apiBaseUrl).toBe('http://127.0.0.1:18947/api');
  });
});

describe('local preview request source policy', () => {
  it('rejects a non-loopback remote address, DNS-rebinding host, and cross-origin POST', () => {
    expect(() => validateLocalPreviewRequestSource({
      remoteAddress: '192.0.2.10', host: '127.0.0.1:5173', requireOrigin: false
    })).toThrow(/当前设备/);
    expect(() => validateLocalPreviewRequestSource({
      remoteAddress: '127.0.0.1', host: 'attacker.example:5173', requireOrigin: false
    })).toThrow(/来源无效/);
    expect(() => validateLocalPreviewRequestSource({
      remoteAddress: '127.0.0.1', host: '2130706433:5173', requireOrigin: false
    })).toThrow(/来源无效/);
    expect(() => validateLocalPreviewRequestSource({
      remoteAddress: '127.0.0.1',
      host: '127.0.0.1:5173',
      origin: 'http://127.0.0.1:5174',
      requireOrigin: true
    })).toThrow(/当前页面/);
    expect(() => validateLocalPreviewRequestSource({
      remoteAddress: '127.0.0.1', host: '127.0.0.1:5173', requireOrigin: true
    })).toThrow(/同源信息/);
  });
});

describe('local preview middleware', () => {
  it('returns account ids and labels without credentials or CORS headers', async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const response = await invokeMiddleware(fetchImpl, { path: '/__local-preview/accounts' });

    expect(response.status).toBe(200);
    expect(JSON.parse(response.body)).toEqual({
      accounts: [{ id: 'admin', label: '管理员' }, { id: 'sales', label: '销售经理' }],
      defaultAccountId: 'admin'
    });
    expect(response.body).not.toContain(secretLogin);
    expect(response.body).not.toContain(secretPassword);
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(response.headers.get('access-control-allow-origin')).toBeUndefined();
    expect(response.headers.get('content-security-policy')).toBe("frame-ancestors 'none'");
    expect(response.headers.get('x-frame-options')).toBe('DENY');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('sets clickjacking protection before passing ordinary pages to Vite', async () => {
    const response = await invokeMiddleware(vi.fn<typeof fetch>(), { path: '/ordinary-page' });
    expect(response.calledNext).toBe(true);
    expect(response.headers.get('content-security-policy')).toBe("frame-ancestors 'none'");
    expect(response.headers.get('x-frame-options')).toBe('DENY');
  });

  it('checks development health and delegates login to the formal backend endpoint', async () => {
    const session = { data: { token: 'local-session-token', user: { id: 'admin-user', name: '管理员' } } };
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(validHealthResponse())
      .mockResolvedValueOnce(new Response(JSON.stringify(session), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      }));
    const response = await invokeMiddleware(fetchImpl, {
      path: '/__local-preview/session',
      method: 'POST',
      origin: 'http://127.0.0.1:5173',
      body: JSON.stringify({ accountId: 'admin' })
    });

    expect(response.status).toBe(200);
    expect(JSON.parse(response.body)).toEqual(session);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(String(fetchImpl.mock.calls[0]?.[0])).toBe('http://127.0.0.1:18947/health/local-preview');
    expect(fetchImpl.mock.calls[0]?.[1]).toMatchObject({ method: 'GET', redirect: 'error' });
    expect(String(fetchImpl.mock.calls[1]?.[0])).toBe('http://127.0.0.1:18947/api/auth/login');
    expect(fetchImpl.mock.calls[1]?.[1]).toMatchObject({
      method: 'POST',
      redirect: 'error',
      body: JSON.stringify({ loginAccount: secretLogin, password: secretPassword })
    });
  });

  it('refuses login when backend does not prove the manifest database identity', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({
      data: { eligible: true, databaseName: 'cogentia-other-local' }
    }), { status: 200 }));
    const response = await invokeMiddleware(fetchImpl, {
      path: '/__local-preview/session',
      method: 'POST',
      origin: 'http://127.0.0.1:5173',
      body: JSON.stringify({ accountId: 'admin' })
    });

    expect(response.status).toBe(503);
    expect(JSON.parse(response.body)).toEqual({ error: {
      code: 'LOCAL_PREVIEW_BACKEND_INELIGIBLE',
      message: '本地预览后端未通过本地数据库检查。'
    } });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('rejects a request body larger than the local preview limit', async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const response = await invokeMiddleware(fetchImpl, {
      path: '/__local-preview/session',
      method: 'POST',
      origin: 'http://127.0.0.1:5173',
      body: JSON.stringify({ accountId: 'admin', padding: 'x'.repeat(5_000) })
    });

    expect(response.status).toBe(413);
    expect(JSON.parse(response.body).error.code).toBe('LOCAL_PREVIEW_PAYLOAD_TOO_LARGE');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('sanitizes backend login errors that contain manifest credentials', async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(validHealthResponse())
      .mockResolvedValueOnce(new Response(JSON.stringify({
        error: {
          code: 'INVALID_CREDENTIALS',
          message: `Rejected ${secretLogin} with ${secretPassword}`,
          details: { password: secretPassword }
        }
      }), { status: 401 }));
    const response = await invokeMiddleware(fetchImpl, {
      path: '/__local-preview/session',
      method: 'POST',
      origin: 'http://127.0.0.1:5173',
      body: JSON.stringify({ accountId: 'admin' })
    });

    expect(response.status).toBe(401);
    expect(JSON.parse(response.body)).toEqual({
      error: { code: 'INVALID_CREDENTIALS', message: '本地预览账号登录失败。' }
    });
    expect(response.body).not.toContain(secretLogin);
    expect(response.body).not.toContain(secretPassword);
  });
});
