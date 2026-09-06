import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App } from '../App';
import { clearApiAuthToken, configureApiClient, getStoredAuthToken, setApiAuthToken } from '../api/client';
import { isLocalPreviewEnabled } from './localPreview';

const accounts = [{ id: 'admin', label: '系统管理员' }, { id: 'readOnly', label: '仅查看无金额' }];
const user = (id: string) => ({ id, name: `本地验收·${id}`, roleId: id === 'admin' ? 'system_admin' : 'local_read_only', roleLabel: id === 'admin' ? '系统管理员' : '仅查看无金额', permissions: [], visiblePages: [], passwordResetRequired: false });
function response(data: unknown, status = 200) { return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } }); }
let logins: string[];
let failSwitch = false;
beforeEach(async () => {
  await clearApiAuthToken();
  configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
  vi.stubEnv('VITE_LOCAL_PREVIEW_ENABLED', 'true');
  window.history.replaceState({}, '', '/account/me');
  logins = [];
  failSwitch = false;
  globalThis.fetch = vi.fn(async (input, init) => {
    const url = String(input);
    if (url === '/__local-preview/accounts') return response({ accounts, defaultAccountId: 'admin' });
    if (url === '/__local-preview/session') {
      const { accountId } = JSON.parse(String(init?.body));
      logins.push(accountId);
      if (failSwitch && accountId !== 'admin') return response({}, 503);
      return response({ data: { user: user(accountId), token: `local-token-${accountId}` } });
    }
    if (url.endsWith('/auth/me') || url.endsWith('/users/me')) return response({ data: user('admin') });
    if (url.endsWith('/auth/login')) return response({ data: { user: user('readOnly'), token: 'manual-login-token' } });
    return response({ data: [] });
  });
});
afterEach(async () => { vi.unstubAllEnvs(); await clearApiAuthToken(); });

it('enters as administrator without presenting the login form', async () => {
  render(<App />);
  expect(screen.queryByLabelText('密码')).not.toBeInTheDocument();
  expect(await screen.findByRole('region', { name: '本地验收角色切换' })).toHaveTextContent('当前角色：系统管理员');
  expect(logins).toEqual(['admin']);
  expect(getStoredAuthToken()).toBe('local-token-admin');
});

it('switches real session tokens and allows a restricted role to return to administrator', async () => {
  render(<App />);
  await screen.findByRole('region', { name: '本地验收角色切换' });
  fireEvent.click(screen.getByRole('combobox', { name: '验收角色' }));
  fireEvent.click(screen.getByRole('option', { name: '仅查看无金额' }));
  await waitFor(() => expect(getStoredAuthToken()).toBe('local-token-readOnly'));
  expect(screen.getByRole('region', { name: '本地验收角色切换' })).toHaveTextContent('当前角色：仅查看无金额');
  fireEvent.click(screen.getByRole('combobox', { name: '验收角色' }));
  fireEvent.click(screen.getByRole('option', { name: '系统管理员' }));
  await waitFor(() => expect(getStoredAuthToken()).toBe('local-token-admin'));
});

it('keeps the current role and token when a switch fails', async () => {
  render(<App />);
  await screen.findByRole('region', { name: '本地验收角色切换' });
  failSwitch = true;
  fireEvent.click(screen.getByRole('combobox', { name: '验收角色' }));
  fireEvent.click(screen.getByRole('option', { name: '仅查看无金额' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('仍保留当前角色');
  expect(getStoredAuthToken()).toBe('local-token-admin');
});

it('leaves manual-login mode at the login page and offers a return to preview', async () => {
  await setApiAuthToken('previous-preview-token');
  window.history.replaceState({}, '', '/account/me?previewLogin=manual');
  render(<App />);
  expect(await screen.findByRole('button', { name: '返回管理员预览' })).toBeInTheDocument();
  expect(logins).toEqual([]);
  expect(screen.queryByRole('region', { name: '本地验收角色切换' })).not.toBeInTheDocument();
});

it('is disabled without explicit opt-in and in a production build', () => {
  vi.stubEnv('VITE_LOCAL_PREVIEW_ENABLED', 'false');
  expect(isLocalPreviewEnabled()).toBe(false);
  vi.stubEnv('VITE_LOCAL_PREVIEW_ENABLED', 'true');
  vi.stubEnv('DEV', false);
  expect(isLocalPreviewEnabled()).toBe(false);
});

it('keeps a manually authenticated role after its landing redirect removes the query', async () => {
  window.history.replaceState({}, '', '/sales/volume?previewLogin=manual');
  render(<App />);
  fireEvent.change(screen.getByRole('textbox', { name: '登录账号' }), { target: { value: 'manual-user' } });
  fireEvent.change(screen.getByLabelText('密码'), { target: { value: 'test-password' } });
  fireEvent.click(screen.getByRole('button', { name: '登录' }));
  await waitFor(() => expect(getStoredAuthToken()).toBe('manual-login-token'));
  expect(window.location.search).toBe('');
  expect(screen.getByRole('region', { name: '本地验收角色切换' })).toHaveTextContent('当前角色：仅查看无金额');
  expect(logins).toEqual([]);
});
