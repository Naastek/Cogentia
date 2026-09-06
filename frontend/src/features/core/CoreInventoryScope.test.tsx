import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureApiClient } from '../../api/client';
import { routeDefinitions } from '../../app/routes';
import { setRuntimePermissions } from '../../lib/permission';
import { InventoryFulfillmentPage } from './CorePages';

vi.mock('./WarehouseInventoryImportModal', () => ({
  WarehouseInventoryImportModal: ({ onConfirmed }: { onConfirmed: (warehouseId: string, cutoffDate: string) => void | Promise<void> }) => (
    <button onClick={() => void onConfirmed('WH-PRODUCT', '2026-08-31')} type="button">确认导入库存快照</button>
  )
}));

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
  snapshotStatus?: number | (() => number);
} = {}) {
  const snapshotRequests: string[] = [];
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
    if (url.includes('/inventory/snapshots?')) {
      snapshotRequests.push(url);
      const status = typeof snapshotStatus === 'function' ? snapshotStatus() : snapshotStatus;
      return response(status === 200 ? { data: snapshots } : { error: { code: 'SNAPSHOT_UNAVAILABLE' } }, status);
    }
    return response({ error: { code: 'NOT_FOUND' } }, 404);
  }) as typeof fetch;
  return { snapshotRequests };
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

  it('restores the selected warehouse summary when import confirmation refreshes an initially failed snapshot', async () => {
    let snapshotsAvailable = false;
    window.history.replaceState({}, '', '/inventory?cutoffDate=2026-08-31');
    setRuntimePermissions(['inventory.view', 'inventory.manage', 'salesUnit.edit']);
    const { snapshotRequests } = installInventoryFetch({
      snapshots: [{
        id: 'INV-PRODUCT',
        warehouseId: 'WH-PRODUCT',
        warehouseName: '产品快照仓',
        cutoffDate: '2026-08-31',
        productCode: 'PRODUCT-001',
        productName: '导入后产品',
        pieceQuantity: 5,
        status: '有效'
      }],
      snapshotStatus: () => snapshotsAvailable ? 200 : 503
    });

    render(<InventoryFulfillmentPage route={inventoryRoute} />);

    expect(await screen.findByText('库存快照加载失败，当前筛选结果不可用。')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('combobox', { name: '仓库' }));
    fireEvent.click(await screen.findByRole('option', { name: '产品快照仓' }));
    await waitFor(() => {
      expect(snapshotRequests.some((request) => {
        const query = new URL(request).searchParams;
        return query.get('warehouseId') === 'WH-PRODUCT' && query.get('cutoffDate') === '2026-08-31';
      })).toBe(true);
    });
    expect(screen.getByText('库存快照加载失败，当前筛选结果不可用。')).toBeInTheDocument();

    snapshotsAvailable = true;
    fireEvent.click(screen.getByRole('button', { name: '确认导入库存快照' }));

    await waitFor(() => {
      expect(snapshotRequests.filter((request) => {
        const query = new URL(request).searchParams;
        return query.get('warehouseId') === 'WH-PRODUCT' && query.get('cutoffDate') === '2026-08-31';
      })).toHaveLength(2);
    });
    expect(await screen.findByText('5 件')).toBeInTheDocument();
    expect(screen.queryByText('所选范围内的产品级库存散件总数。')).not.toBeInTheDocument();
    expect(screen.getByText('5 件')).toBeInTheDocument();
    expect(screen.queryByText('库存快照加载失败，当前筛选结果不可用。')).not.toBeInTheDocument();
  });
});
