import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { configureApiClient } from '../../api/client';
import { getNotifications, resetNotificationsForTests } from '../../design-system';
import { setRuntimePermissions } from '../../lib/permission';
import { FactoryInventoryPanel } from './FactoryInventoryPanel';

const originalFetch = globalThis.fetch;

async function expectFloatingNotification(text: string) {
  await waitFor(() => expect(getNotifications().some((notice) => String(notice.message).includes(text))).toBe(true));
}

function response(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), { headers: { 'Content-Type': 'application/json' }, status });
}

describe('FactoryInventoryPanel', () => {
  beforeEach(() => {
    resetNotificationsForTests();
    configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
    setRuntimePermissions(['inventory.view', 'inventory.manage', 'cost.field.view', 'price.field.view']);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    setRuntimePermissions([]);
  });

  it('shows both valuation layers and confirms a checked factory inventory import', async () => {
    const requests: Array<{ method: string; url: string; body?: unknown }> = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      requests.push({ method, url, body });
      if (url.endsWith('/inventory/factories') && method === 'GET') {
        return response({ data: [{ id: 'FA-CZ-01', code: 'FA-CZ-01', name: '滁州生产工厂', status: '启用', region: '安徽', materialScope: '原料、包材', productCount: 1, latestInventoryDate: '2026-08-10' }] });
      }
      if (url.includes('/inventory/factory-snapshots?') && method === 'GET') {
        return response({ data: [{ id: 'FINV-1', factoryId: 'FA-CZ-01', factoryName: '滁州生产工厂', productId: 'P-OAT', productCode: 'OAT-001', productName: '燕麦粉', materialType: '原料', quantity: 120, unit: 'kg', currentCost: 8.5, costValue: 1020, currentSalesPrice: 15, salesPriceValue: 1800, status: '启用' }] });
      }
      if (url.endsWith('/inventory/factory-snapshots/preview') && method === 'POST') {
        return response({ data: { cutoffDate: '2026-08-11', rows: [{ factoryId: 'FA-CZ-01', factoryName: '滁州生产工厂', productId: 'P-OAT', productCode: 'OAT-001', productName: '燕麦粉', reportProductName: '燕麦粉', materialType: '原料', quantity: 50, unit: 'kg', matchStatus: 'matched', status: '启用' }] } });
      }
      if (url.endsWith('/inventory/factory-snapshots/confirm') && method === 'POST') {
        return response({ data: [] }, 201);
      }
      return response({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<FactoryInventoryPanel products={[{ productId: 'P-OAT', productCode: 'OAT-001', productName: '燕麦粉', brandName: '测试品牌', specification: '25kg', category: '原料', unit: 'kg', lifecycleStage: '在售', productOwner: '测试用户', productNote: '', isSellable: false, isStockManaged: true, status: '启用' }]} />);

    expect(await screen.findAllByText('¥1,020.00')).toHaveLength(2);
    expect(screen.getAllByText('¥1,800.00')).toHaveLength(2);
    expect(screen.getByRole('columnheader', { name: /^成本货值/ })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /^销售价货值/ })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('工厂仓库库存导入内容'), { target: { value: '燕麦粉\t原料\t50\tkg\tRM-2609\t2027-09-01\t待投产' } });
    fireEvent.click(screen.getByRole('button', { name: '检查数据' }));
    await expectFloatingNotification('检查完成：共 1 行；未匹配产品需指定或跳过。');
    fireEvent.click(screen.getByRole('button', { name: '确认导入' }));
    await waitFor(() => expect(requests.some((request) => request.method === 'POST' && request.url.endsWith('/inventory/factory-snapshots/confirm'))).toBe(true));
    expect(requests.find((request) => request.url.endsWith('/inventory/factory-snapshots/confirm'))?.body).toMatchObject({ cutoffDate: expect.any(String), rows: [expect.objectContaining({ factoryId: 'FA-CZ-01', productId: 'P-OAT', materialType: '原料', quantity: 50 })] });
  });

  it('keeps missing valuation separate from a real zero-valued snapshot', async () => {
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      if (url.endsWith('/inventory/factories') && (init?.method ?? 'GET') === 'GET') {
        return response({ data: [{ id: 'FA-CZ-01', name: '滁州生产工厂', status: '启用', latestInventoryDate: '2026-08-10' }] });
      }
      if (url.includes('/inventory/factory-snapshots?')) {
        return response({ data: [{ id: 'FINV-2', factoryId: 'FA-CZ-01', productId: 'P-OAT', productCode: 'OAT-001', productName: '燕麦粉', quantity: 0, unit: 'kg', batchNo: 'RM-UNKNOWN', status: '启用' }] });
      }
      return response({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<FactoryInventoryPanel products={[]} />);

    expect(await screen.findAllByText('1 个批次无法估值')).toHaveLength(2);
    expect(screen.getAllByText('¥0.00')).toHaveLength(2);
    expect(screen.getByText(/快照 · 1 个批次/)).toBeInTheDocument();
  });
});
