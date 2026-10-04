import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearApiGetCache, configureApiClient } from '../../api/client';
import { setRuntimePermissions } from '../../lib/permission';
import type { RouteDefinition } from '../../app/routes';
import { SupplyChainIntegrationSection } from '../integration/SupplyChainIntegrationSection';
import { SupplyChainPage } from './SupplyChainPage';

const originalFetch = globalThis.fetch;
const route: RouteDefinition = { id: 'inventory', path: '/inventory', title: '供应链库存', centerId: 'inventory', pageId: 'inventory', type: 'analytics', permission: 'inventory.view', releaseStatus: 'released' };

function response(data: unknown, status = 200) {
  return new Response(JSON.stringify({ data }), { status, headers: { 'content-type': 'application/json' } });
}

function config(overrides: Record<string, unknown> = {}) {
  return {
    configured: false, enabled: false, sourceUrl: null,
    tableIds: { warehouses: null, batches: null, periods: null, policies: null, arrivals: null },
    revision: 1, syncIntervalMinutes: null, lastSyncedAt: null, lastSyncStatus: 'idle', lastSyncMessage: null,
    writesEnabled: true, credentialsConfigured: true, ...overrides
  };
}

describe('SupplyChain UI', () => {
  beforeEach(() => {
    clearApiGetCache();
    configureApiClient({ baseUrl: 'http://supply.test/api' });
    setRuntimePermissions(['inventory.view', 'inventory.manage', 'integration.manage']);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    setRuntimePermissions([]);
    clearApiGetCache();
  });

  it('keeps an empty supply-chain source unconfigured and validates the five table mappings before enabling it', async () => {
    let savedBody = '';
    globalThis.fetch = vi.fn(async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/integration/feishu/supply-chain') && init?.method === 'GET') return response(config());
      if (path.endsWith('/integration/feishu/supply-chain') && init?.method === 'PUT') {
        savedBody = String(init.body);
        return response(config({ configured: true, enabled: true, revision: 2 }));
      }
      return response({});
    }) as typeof fetch;
    render(<SupplyChainIntegrationSection />);
    fireEvent.click(await screen.findByRole('button', { name: '供应链连接设置' }));
    fireEvent.click(screen.getByRole('switch', { name: '启用供应链同步' }));
    fireEvent.click(screen.getByRole('button', { name: '保存设置' }));
    expect(await screen.findByText('请填写有效的飞书 Wiki 地址和全部 tbl 开头的数据表 ID。')).toBeVisible();
    fireEvent.change(screen.getByLabelText('供应链 Wiki 地址'), { target: { value: 'https://example.feishu.cn/wiki/supply' } });
    for (const label of ['仓库表', '批次表', '期间填报表', '效期与补货规则表', '到货计划表']) {
      fireEvent.change(screen.getByLabelText(label), { target: { value: 'tblExample' } });
    }
    fireEvent.click(screen.getByRole('button', { name: '保存设置' }));
    await waitFor(() => expect(savedBody).toContain('"expectedRevision":1'));
    expect(savedBody).toContain('"enabled":true');
    expect(savedBody).toContain('"warehouses":"tblExample"');
  });

  it('disables configuration writes when the server marks the integration read-only', async () => {
    globalThis.fetch = vi.fn(async () => response(config({ writesEnabled: false }))) as typeof fetch;
    render(<SupplyChainIntegrationSection />);
    expect(await screen.findByRole('button', { name: '供应链连接设置' })).toBeDisabled();
  });

  it('puts connection setup ahead of unavailable inventory controls when no source is configured', async () => {
    globalThis.fetch = vi.fn(async () => response({ configured: false, summary: null })) as typeof fetch;
    render(<SupplyChainPage route={route} />);
    expect(await screen.findByRole('button', { name: '打开连接设置' })).toBeVisible();
    expect(screen.getByText('先连接飞书填报')).toBeVisible();
    expect(screen.queryByRole('combobox', { name: '仓库' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: '库存总览' })).not.toBeInTheDocument();
    expect(screen.queryByText('0')).not.toBeInTheDocument();
  });

  it('reports a dashboard loading error instead of rendering missing values as stock', async () => {
    globalThis.fetch = vi.fn(async () => response({ message: 'offline' }, 500)) as typeof fetch;
    render(<SupplyChainPage route={route} />);
    expect(await screen.findByText('供应链库存加载失败')).toBeVisible();
    expect(screen.queryByText('0')).not.toBeInTheDocument();
  });

  it('refreshes failed sync status so stale ready production advice is removed', async () => {
    let dashboardReads = 0;
    const baseDashboard = {
      configured: true, sourceUrl: 'https://example.feishu.cn/wiki/supply', asOfDate: '2026-09-29', lastSyncedAt: '2026-09-29T00:00:00.000Z', lastSyncStatus: 'success', lastSyncMessage: null, dataStatus: 'current', versionId: 'version-1',
      warehouses: [{ id: 'warehouse-a', name: '华东仓', status: '启用' }], goods: [], products: [{ id: 'product-a', name: '测试产品', unit: '盒' }], policies: [], arrivals: [], periods: [], batches: [], alerts: [],
      summary: { warehouseCount: 1, goodCount: 1, batchCount: 0, confirmedPeriodCount: 0, alertCount: 0, readyForecastCount: 1 }, issues: [], reliable: true
    };
    globalThis.fetch = vi.fn(async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/inventory/supply-chain') && init?.method === 'GET') {
        dashboardReads += 1;
        return response({
          ...baseDashboard,
          lastSyncStatus: dashboardReads === 1 ? 'success' : 'failed',
          lastSyncMessage: dashboardReads === 1 ? null : '飞书连接已拒绝访问。',
          reliable: dashboardReads === 1,
          forecasts: [{ productId: 'product-a', productName: '测试产品', warehouseId: 'warehouse-a', status: dashboardReads === 1 ? 'ready' : 'blocked', reliable: dashboardReads === 1, averageDailyDemand: 2, availableQuantity: 0, arrivalsBeforeReplenishment: 0, reorderPoint: 4, suggestedProduction: dashboardReads === 1 ? 10 : null, demandPeriodCount: 2, demandDays: 14, reasons: dashboardReads === 1 ? [] : ['飞书连接已拒绝访问。'] }]
        });
      }
      if (path.endsWith('/inventory/supply-chain/sync') && init?.method === 'POST') return response({ message: 'sync failed' }, 500);
      return response({ message: 'unexpected request' }, 500);
    }) as typeof fetch;
    render(<SupplyChainPage route={route} />);
    fireEvent.click(await screen.findByRole('tab', { name: '生产建议' }));
    expect(await screen.findByText('可执行')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '同步' }));
    expect(await screen.findByText('最近一次同步失败')).toBeVisible();
    expect(await screen.findByText('已阻断')).toBeVisible();
    expect(screen.queryByText('可执行')).not.toBeInTheDocument();
    expect(dashboardReads).toBe(2);
  });

  it('loads inventory data with inventory.view only and never requests integration configuration', async () => {
    setRuntimePermissions(['inventory.view']);
    globalThis.fetch = vi.fn(async (input) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/inventory/supply-chain')) return response({
        configured: true, sourceUrl: 'https://example.feishu.cn/wiki/newSupply', versionSourceUrl: 'https://example.feishu.cn/wiki/oldSupply', sourceChanged: true, asOfDate: '2026-09-28', lastSyncedAt: null, lastSyncStatus: 'idle', lastSyncMessage: null, versionId: null,
        warehouses: [{ id: 'warehouse-a', name: '华东仓', frequency: 'week', status: '启用' }], goods: [], products: [], policies: [], arrivals: [], periods: [], batches: [{ id: 'batch-a', warehouseId: 'warehouse-a', goodsName: '测试货品', goodsCode: 'SKU-A', batchNo: 'B-1', unit: '件', latestClosing: 10, latestClosingDate: '2026-09-28', latestClosingStatus: 'current', shelfLifeProgress: 0.2, expired: false, expiryDate: '2026-12-31', sourceRecordUrl: 'https://example.feishu.cn/base/record-a' }], alerts: [{ batchId: 'batch-a', warehouseId: 'warehouse-a', goodsCode: 'SKU-A', level: 'one_third', shelfLifeProgress: 0.2, productionDate: '2026-01-01', expiryDate: '2026-12-31' }], forecasts: [],
        summary: { warehouseCount: 1, goodCount: 1, batchCount: 1, confirmedPeriodCount: 0, alertCount: 0, readyForecastCount: 0 }, issues: [], reliable: false
      });
      return response({ message: 'forbidden' }, 403);
    }) as typeof fetch;
    render(<SupplyChainPage route={route} />);
    expect(await screen.findByText('库存批次')).toBeVisible();
    expect(screen.getByText('2026-12-31')).toBeVisible();
    fireEvent.click(screen.getByRole('tab', { name: '效期预警' }));
    expect(await screen.findByText('2026-12-31')).toBeVisible();
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(String((globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls[0]?.[0])).toContain('/inventory/supply-chain');
    expect(screen.queryByRole('button', { name: '同步' })).not.toBeInTheDocument();
    const source = screen.getByRole('link', { name: '飞书来源' });
    expect(source).toHaveAttribute('href', 'https://example.feishu.cn/base/record-a');
    source.focus();
    expect(source).toHaveFocus();
    fireEvent.click(screen.getByRole('tab', { name: '仓库与规则' }));
    expect(screen.getByRole('link', { name: '飞书来源' })).toHaveAttribute('href', 'https://example.feishu.cn/wiki/oldSupply');
  });
});
