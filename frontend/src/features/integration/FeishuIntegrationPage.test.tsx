import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearApiGetCache, configureApiClient } from '../../api/client';
import { setRuntimePermissions, setRuntimeUser } from '../../lib/permission';
import type { RouteDefinition } from '../../app/routes';
import { FeishuIntegrationPage } from './FeishuIntegrationPage';

const originalFetch = globalThis.fetch;
const route: RouteDefinition = {
  id: 'integration-feishu', path: '/integration/feishu', title: '飞书集成', centerId: 'integration', pageId: 'feishu', type: 'settings', permission: 'integration.view', releaseStatus: 'released'
};

function jsonResponse(data: unknown) {
  return new Response(JSON.stringify({ data }), { headers: { 'content-type': 'application/json' } });
}

function config(overrides: Record<string, unknown> = {}) {
  return {
    configured: true, enabled: true, appId: 'cli_assessment', appSecretConfigured: true, sourceUrl: 'https://example.feishu.cn/wiki/assessment', peopleTableId: 'tblPeople', periodTableId: 'tblPeriod', summaryTableId: 'tblSummary', bindings: [], revision: 2, lastSyncedAt: '2026-10-01T00:00:00.000Z', lastSyncStatus: 'success', lastSyncMessage: null, writesEnabled: true, syncIntervalMinutes: 1440,
    ...overrides
  };
}

function sourceStatus(name = '祝慧婷', overrides: Record<string, unknown> = {}) {
  return {
    configured: true, enabled: true, writesEnabled: true, lastSyncedAt: '2026-10-01T00:00:00.000Z', lastSyncStatus: 'success', lastSyncMessage: null, sourceUrl: 'https://example.feishu.cn/wiki/assessment', peopleTableId: 'tblPeople', syncIntervalMinutes: 1440, mappingMode: 'people-table',
    sources: [{ id: `rec-${name}`, personRecordId: `rec-${name}`, name, employeeNo: 'GH00030', department: '人事部', position: '人事专员', detailTableId: 'tblDetail', detailTableName: `${name}绩效明细`, detailUrl: `https://example.feishu.cn/base/${name}`, status: 'ready', message: null, documentCount: 2 }],
    ...overrides
  };
}

function installFetch(currentConfig = config(), currentStatus = sourceStatus()) {
  globalThis.fetch = vi.fn(async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith('/integration/feishu') && init?.method === 'GET') return jsonResponse(currentConfig);
    if (path.endsWith('/assessment/source-status')) return jsonResponse(currentStatus);
    if (path.endsWith('/integration/feishu') && init?.method === 'PUT') return jsonResponse({ ...currentConfig, revision: 3 });
    if (path.endsWith('/integration/feishu/sync')) return jsonResponse({ syncedAt: '2026-10-01T01:00:00.000Z', employeeCount: 1, documentCount: 2, warnings: [] });
    return jsonResponse([]);
  }) as typeof fetch;
}

describe('FeishuIntegrationPage', () => {
  beforeEach(() => {
    clearApiGetCache();
    configureApiClient({ baseUrl: 'http://integration.test/api' });
    setRuntimePermissions(['integration.view', 'integration.manage', 'integration.credentials.manage']);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    setRuntimePermissions([]);
    setRuntimeUser(undefined);
    clearApiGetCache();
  });

  it('uses the people-table mapping as the primary source view and keeps credentials inside settings', async () => {
    installFetch();
    render(<FeishuIntegrationPage route={route} />);
    expect(await screen.findByText('祝慧婷')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '祝慧婷绩效明细' })).toHaveAttribute('href', 'https://example.feishu.cn/base/祝慧婷');
    expect(screen.queryByLabelText('飞书 App Secret')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '连接设置' }));
    expect(await screen.findByLabelText('飞书 App Secret')).toHaveValue('');
    expect(screen.getByRole('heading', { name: '数据表设置' })).toBeVisible();
  });

  it('clears stale source rows and reloads the server source report after saving', async () => {
    let saved = false;
    const initial = config();
    globalThis.fetch = vi.fn(async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/integration/feishu') && init?.method === 'GET') return jsonResponse(initial);
      if (path.endsWith('/assessment/source-status')) return jsonResponse(saved ? sourceStatus('李明', { sourceUrl: 'https://example.feishu.cn/wiki/new' }) : sourceStatus('祝慧婷'));
      if (path.endsWith('/integration/feishu') && init?.method === 'PUT') { saved = true; return jsonResponse({ ...initial, sourceUrl: 'https://example.feishu.cn/wiki/new', revision: 3 }); }
      return jsonResponse([]);
    }) as typeof fetch;
    render(<FeishuIntegrationPage route={route} />);
    expect(await screen.findByText('祝慧婷')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '连接设置' }));
    fireEvent.click(screen.getByRole('button', { name: '保存设置' }));
    expect(await screen.findByText('李明')).toBeVisible();
    expect(screen.queryByText('祝慧婷')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: '李明绩效明细' })).toHaveAttribute('href', 'https://example.feishu.cn/base/李明');
  });

  it('preserves and sends legacy period record IDs only in the historical mapping section', async () => {
    installFetch(config({ bindings: [{ personRecordId: 'rec-person', detailTableId: 'tbl-detail', summaryRecordIds: ['rec-summary'], periodRecordIds: ['rec-period'] }] }));
    render(<FeishuIntegrationPage route={route} />);
    fireEvent.click(await screen.findByRole('button', { name: '连接设置' }));
    fireEvent.click(screen.getByRole('button', { name: '兼容旧人员映射' }));
    const periodIds = screen.getByLabelText('周期记录 ID 1');
    expect(periodIds).toHaveValue('rec-period');
    fireEvent.change(periodIds, { target: { value: 'rec-period-next' } });
    fireEvent.click(screen.getByRole('button', { name: '保存设置' }));
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith('http://integration.test/api/integration/feishu', expect.objectContaining({ method: 'PUT', body: expect.stringContaining('"periodRecordIds":["rec-period-next"]') })));
  });

  it('saves empty optional summary and period table IDs without changing the people table', async () => {
    installFetch();
    render(<FeishuIntegrationPage route={route} />);
    fireEvent.click(await screen.findByRole('button', { name: '连接设置' }));
    fireEvent.change(screen.getByLabelText('月度汇总表 ID'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('月度绩效周期表 ID'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: '保存设置' }));
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith('http://integration.test/api/integration/feishu', expect.objectContaining({
      method: 'PUT', body: expect.stringContaining('"periodTableId":"","summaryTableId":""')
    })));
    expect(globalThis.fetch).toHaveBeenCalledWith('http://integration.test/api/integration/feishu', expect.objectContaining({ body: expect.stringContaining('"peopleTableId":"tblPeople"') }));
  });

  it('asks before closing settings after only the app secret changes', async () => {
    installFetch();
    render(<FeishuIntegrationPage route={route} />);
    fireEvent.click(await screen.findByRole('button', { name: '连接设置' }));
    fireEvent.change(screen.getByLabelText('飞书 App Secret'), { target: { value: 'new-secret' } });
    fireEvent.click(screen.getAllByRole('button', { name: '关闭' }).at(-1)!);
    expect(await screen.findByRole('heading', { name: '放弃未保存的连接设置？' })).toBeVisible();
    expect(screen.getByLabelText('飞书 App Secret')).toHaveValue('new-secret');
  });
});
