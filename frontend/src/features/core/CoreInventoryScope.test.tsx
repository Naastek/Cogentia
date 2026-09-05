import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { configureApiClient } from '../../api/client';
import { routeDefinitions } from '../../app/routes';
import { setRuntimePermissions } from '../../lib/permission';
import { InventoryFulfillmentPage } from './CorePages';

const originalFetch = globalThis.fetch;
const inventoryRoute = routeDefinitions.find((route) => route.id === 'inventory');

if (!inventoryRoute) {
  throw new Error('inventory route is missing');
}

function response(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), { headers: { 'Content-Type': 'application/json' }, status });
}

function installInventoryFetch({ snapshots = [], goodsSnapshots = [], snapshotStatus = 200 }: {
  snapshots?: Array<Record<string, unknown>>;
  goodsSnapshots?: Array<Record<string, unknown>>;
  snapshotStatus?: number;
} = {}) {
  globalThis.fetch = (async (input, init) => {
    const url = String(input);
    if (url.endsWith('/inventory/warehouses') && (init?.method ?? 'GET') === 'GET') {
      return response({
        data: [
          { id: 'WH-PRODUCT', name: '产品快照仓', status: '启用' },
          { id: 'WH-GOODS', name: '货品快照仓', status: '启用' },
          { id: 'WH-OLD', name: '旧快照仓', status: '启用' },
          { id: 'WH-MISSING', name: '待补快照仓', status: '启用' },
          { id: 'WH-DISABLED', name: '停用仓', status: '停用' }
        ]
      });
    }
    if (url.includes('/inventory/goods-snapshots?')) return response({ data: goodsSnapshots });
    if (url.includes('/inventory/snapshots?')) return response(snapshotStatus === 200 ? { data: snapshots } : { error: { code: 'SNAPSHOT_UNAVAILABLE' } }, snapshotStatus);
    return response({ error: { code: 'NOT_FOUND' } }, 404);
  }) as typeof fetch;
}

describe('InventoryFulfillmentPage scope deep links', () => {
  beforeEach(() => {
    configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
    setRuntimePermissions(['inventory.view']);
  });

  afterEach(() => {
    cleanup();
    globalThis.fetch = originalFetch;
    setRuntimePermissions([]);
    window.history.replaceState({}, '', '/');
  });

  it('hydrates a missing-snapshot deep link, excludes either exact snapshot source, and keeps its managed query current', async () => {
    window.history.replaceState({}, '', '/inventory?workspace=warehouses&snapshot=missing&cutoffDate=2026-08-31&source=workbench#coverage');
    installInventoryFetch({
      snapshots: [
        { id: 'INV-PRODUCT', warehouseId: 'WH-PRODUCT', cutoffDate: '2026-08-31' },
        { id: 'INV-OLD', warehouseId: 'WH-OLD', cutoffDate: '2026-08-30' }
      ],
      goodsSnapshots: [{ id: 'GINV-GOODS', warehouseId: 'WH-GOODS', cutoffDate: '2026-08-31' }]
    });

    render(<InventoryFulfillmentPage route={inventoryRoute} />);

    expect(await screen.findByText('仓库管理')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: '仅看 2026-08-31 缺少快照的启用仓库' })).toBeChecked();
    expect(screen.getByRole('button', { name: '仓库快照日期，当前 2026-08-31' })).toBeInTheDocument();
    expect(await screen.findByText('旧快照仓')).toBeInTheDocument();
    expect(screen.getByText('待补快照仓')).toBeInTheDocument();
    expect(screen.queryByText('产品快照仓')).not.toBeInTheDocument();
    expect(screen.queryByText('货品快照仓')).not.toBeInTheDocument();
    expect(screen.queryByText('停用仓')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('checkbox', { name: '仅看 2026-08-31 缺少快照的启用仓库' }));
    await waitFor(() => {
      const query = new URLSearchParams(window.location.search);
      expect(query.get('workspace')).toBe('warehouses');
      expect(query.has('snapshot')).toBe(false);
      expect(query.get('cutoffDate')).toBe('2026-08-31');
      expect(query.get('source')).toBe('workbench');
      expect(window.location.hash).toBe('#coverage');
    });

    fireEvent.click(screen.getByRole('tab', { name: '库存概览' }));
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('workspace')).toBe('overview'));
  });

  it('states that a failed snapshot request cannot determine missing warehouses', async () => {
    window.history.replaceState({}, '', '/inventory?workspace=warehouses&snapshot=missing&cutoffDate=2026-08-31');
    installInventoryFetch({ snapshotStatus: 503 });

    render(<InventoryFulfillmentPage route={inventoryRoute} />);

    expect(await screen.findByText('无法核对缺失快照')).toBeInTheDocument();
    expect(screen.getByText('快照加载失败，请重试后再判断仓库覆盖。')).toBeInTheDocument();
    expect(screen.queryByText('暂无仓库')).not.toBeInTheDocument();
  });
});
