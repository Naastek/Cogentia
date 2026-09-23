import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearApiGetCache, configureApiClient } from '../../api/client';
import { getNotifications, resetNotificationsForTests } from '../../design-system';
import { setRuntimePermissions, setRuntimeUser } from '../../lib/permission';
import type { RouteDefinition } from '../../app/routes';
import { FeishuIntegrationPage } from './FeishuIntegrationPage';

const originalFetch = globalThis.fetch;
const route: RouteDefinition = {
  id: 'integration-feishu', path: '/integration/feishu', title: '飞书集成', centerId: 'integration', pageId: 'feishu', type: 'settings', permission: 'integration.view', releaseStatus: 'released'
};

function config(overrides: Record<string, unknown> = {}) {
  return {
    configured: false, enabled: false, appId: null, appSecretConfigured: false, sourceUrl: null, peopleTableId: null, periodTableId: null, summaryTableId: null,
    bindings: [], revision: 2, lastSyncedAt: null, lastSyncStatus: 'idle', lastSyncMessage: null, writesEnabled: true, syncIntervalMinutes: 1440,
    ...overrides
  };
}

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify({ data }), { status, headers: { 'content-type': 'application/json' } });
}

function fillRequiredFields() {
  fireEvent.change(screen.getByLabelText('飞书 App ID'), { target: { value: 'cli_assessment' } });
  fireEvent.change(screen.getByLabelText('绩效来源地址'), { target: { value: 'https://example.feishu.cn/wiki/assessment' } });
  fireEvent.change(screen.getByLabelText('人员配置表 ID'), { target: { value: 'tblPeople' } });
  fireEvent.change(screen.getByLabelText('月度绩效周期表 ID'), { target: { value: 'tblPeriod' } });
  fireEvent.change(screen.getByLabelText('月度汇总表 ID'), { target: { value: 'tblSummary' } });
}

describe('FeishuIntegrationPage', () => {
  beforeEach(() => {
    clearApiGetCache();
    resetNotificationsForTests();
    configureApiClient({ baseUrl: 'http://integration.test/api' });
    setRuntimePermissions(['integration.view', 'integration.manage', 'integration.credentials.manage']);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    setRuntimePermissions([]);
    setRuntimeUser(undefined);
    clearApiGetCache();
  });

  it('clears the app secret after the server confirms it was saved', async () => {
    globalThis.fetch = vi.fn(async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/integration/feishu') && init?.method === 'GET') return jsonResponse(config());
      if (path.endsWith('/integration/feishu') && init?.method === 'PUT') return jsonResponse(config({ configured: true, appId: 'cli_assessment', appSecretConfigured: true, revision: 3 }));
      return jsonResponse([]);
    }) as typeof fetch;
    render(<FeishuIntegrationPage route={route} />);
    const secret = await screen.findByLabelText('飞书 App Secret');
    fireEvent.change(secret, { target: { value: 'secret-never-renders-again' } });
    fillRequiredFields();
    fireEvent.click(screen.getByRole('button', { name: '保存飞书配置' }));
    await waitFor(() => expect(secret).toHaveValue(''));
    expect(globalThis.fetch).toHaveBeenCalledWith('http://integration.test/api/integration/feishu', expect.objectContaining({ method: 'PUT', body: expect.stringContaining('secret-never-renders-again') }));
    expect(screen.getByPlaceholderText('已保存；如需替换请重新输入')).toBeInTheDocument();
  });

  it('keeps the draft intact and reports a version conflict without a success notification', async () => {
    globalThis.fetch = vi.fn(async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/integration/feishu') && init?.method === 'GET') return jsonResponse(config());
      if (path.endsWith('/integration/feishu') && init?.method === 'PUT') {
        return new Response(JSON.stringify({ error: { code: 'VERSION_CONFLICT', message: '配置已被其他管理员更新' } }), { status: 409, headers: { 'content-type': 'application/json' } });
      }
      return jsonResponse([]);
    }) as typeof fetch;
    render(<FeishuIntegrationPage route={route} />);
    const secret = await screen.findByLabelText('飞书 App Secret');
    fireEvent.change(secret, { target: { value: 'still-in-the-draft' } });
    fillRequiredFields();
    fireEvent.click(screen.getByRole('button', { name: '保存飞书配置' }));
    await waitFor(() => expect(getNotifications().some((notice) => notice.tone === 'error' && String(notice.message).includes('飞书集成配置保存失败'))).toBe(true));
    expect(secret).toHaveValue('still-in-the-draft');
    expect(getNotifications().some((notice) => notice.tone === 'success' && String(notice.message).includes('飞书集成配置已保存'))).toBe(false);
  });

  it('preserves an in-progress comma-separated summary record entry and parses it only when saving', async () => {
    const initialConfig = config({
      bindings: [{ personRecordId: 'recPerson', detailTableId: 'tblDetail', summaryRecordIds: ['recSummaryOld'], periodRecordIds: [] }]
    });
    globalThis.fetch = vi.fn(async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/integration/feishu') && init?.method === 'GET') return jsonResponse(initialConfig);
      if (path.endsWith('/integration/feishu') && init?.method === 'PUT') return jsonResponse(initialConfig);
      return jsonResponse([]);
    }) as typeof fetch;
    render(<FeishuIntegrationPage route={route} />);
    const summaryIds = await screen.findByLabelText('月度汇总记录 ID 1');
    fireEvent.change(summaryIds, { target: { value: 'recOne,' } });
    expect(summaryIds).toHaveValue('recOne,');
    fireEvent.change(summaryIds, { target: { value: 'recOne,recTwo' } });
    expect(summaryIds).toHaveValue('recOne,recTwo');
    fireEvent.click(screen.getByRole('button', { name: '保存飞书配置' }));
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith('http://integration.test/api/integration/feishu', expect.objectContaining({
      method: 'PUT', body: expect.stringContaining('"summaryRecordIds":["recOne","recTwo"]')
    })));
  });

  it('allows manual sync with integration management while keeping configuration fields read-only without credential management', async () => {
    setRuntimePermissions(['integration.view', 'integration.manage']);
    globalThis.fetch = vi.fn(async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/integration/feishu') && init?.method === 'GET') return jsonResponse(config({ configured: true, enabled: true }));
      if (path.endsWith('/integration/feishu/sync') && init?.method === 'POST') return jsonResponse({ syncedAt: '2026-10-01T00:00:00.000Z', employeeCount: 1, documentCount: 1, warnings: [] });
      return jsonResponse([]);
    }) as typeof fetch;
    render(<FeishuIntegrationPage route={route} />);
    expect(await screen.findByText('凭证权限受限')).toBeInTheDocument();
    expect(screen.getByLabelText('飞书 App Secret')).toBeDisabled();
    expect(screen.getByRole('button', { name: '保存飞书配置' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '立即拉取' }));
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith('http://integration.test/api/integration/feishu/sync', expect.objectContaining({ method: 'POST' })));
  });
});
