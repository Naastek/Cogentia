import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearApiGetCache, configureApiClient } from '../../api/client';
import { setRuntimePermissions } from '../../lib/permission';
import { SupplyChainIntegrationSection } from './SupplyChainIntegrationSection';

const originalFetch = globalThis.fetch;

describe('SupplyChainIntegrationSection', () => {
  beforeEach(() => {
    clearApiGetCache();
    configureApiClient({ baseUrl: 'http://integration.test/api' });
    setRuntimePermissions(['integration.view', 'integration.manage']);
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
    setRuntimePermissions([]);
    clearApiGetCache();
  });

  it('saves an enabled connection with a server-supported numeric schedule', async () => {
    const config = {
      configured: true, enabled: true, revision: 1, writesEnabled: true, credentialsConfigured: true,
      sourceUrl: 'https://example.feishu.cn/base/BaseSupply123',
      tableIds: { warehouses: 'tblWarehouses', batches: 'tblBatches', periods: 'tblPeriods', policies: 'tblPolicies', arrivals: 'tblArrivals' },
      syncIntervalMinutes: 1440, lastSyncStatus: 'idle', lastSyncedAt: null, lastSyncMessage: null
    };
    let saved: Record<string, unknown> | undefined;
    globalThis.fetch = vi.fn(async (_input, init) => {
      if (init?.method === 'PUT') saved = JSON.parse(String(init.body)) as Record<string, unknown>;
      return new Response(JSON.stringify({ data: { ...config, ...saved } }), { headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    render(<SupplyChainIntegrationSection />);
    fireEvent.click(await screen.findByRole('button', { name: '供应链连接设置' }));
    fireEvent.click(screen.getByRole('combobox', { name: '供应链同步频率' }));
    expect(screen.queryByRole('option', { name: '不设自动同步' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('option', { name: '每 6 小时' }));
    fireEvent.click(screen.getByRole('button', { name: '保存设置' }));
    await waitFor(() => expect(saved).toMatchObject({ enabled: true, expectedRevision: 1, syncIntervalMinutes: 360 }));
  });
});
