import type { ApiResponse, AuthSessionDto } from '../api/types';

export interface LocalPreviewAccount { id: string; label: string }
export interface LocalPreviewAccounts { accounts: LocalPreviewAccount[]; defaultAccountId: string }

export function isLocalPreviewEnabled() {
  return import.meta.env.DEV && import.meta.env.VITE_LOCAL_PREVIEW_ENABLED === 'true'
    && ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);
}

export function isManualPreviewLogin() {
  return new URLSearchParams(window.location.search).get('previewLogin') === 'manual';
}

export function navigatePreviewLogin(manual: boolean) {
  const url = new URL(window.location.href);
  if (manual) url.searchParams.set('previewLogin', 'manual');
  else url.searchParams.delete('previewLogin');
  window.location.assign(url.toString());
}

export async function listLocalPreviewAccounts(signal?: AbortSignal): Promise<LocalPreviewAccounts> {
  const response = await fetch('/__local-preview/accounts', { signal, cache: 'no-store', credentials: 'omit' });
  if (!response.ok) throw new Error('本地验收入口未就绪，请检查本地预览服务。');
  return response.json();
}

// The server exchanges local fixture credentials through the real login API.
// Only the normal short-lived session reaches the document; passwords never do.
export async function loginLocalPreview(accountId: string, signal?: AbortSignal): Promise<ApiResponse<AuthSessionDto>> {
  const response = await fetch('/__local-preview/session', {
    method: 'POST', signal, cache: 'no-store', credentials: 'omit',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accountId })
  });
  if (!response.ok) throw new Error('本地验收账户暂时无法进入，请重试或打开登录页。');
  return response.json();
}
