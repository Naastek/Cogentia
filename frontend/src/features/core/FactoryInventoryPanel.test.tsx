import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-09-06T12:00:00+08:00'));
    resetNotificationsForTests();
    configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
    setRuntimePermissions(['inventory.view', 'inventory.manage', 'cost.field.view', 'price.field.view']);
  });

  afterEach(() => {
    vi.useRealTimers();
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

  it('does not turn unvalued snapshot rows into zero money', async () => {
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
    expect(within(screen.getByRole('region', { name: '库存摘要' })).queryByText('¥0.00')).not.toBeInTheDocument();
    expect(screen.getByText('1 个批次')).toBeInTheDocument();
  });
  it('does not present an absent factory snapshot as a zero valuation', async () => {
    globalThis.fetch = (async (input) => {
      if (String(input).endsWith('/inventory/factories')) return response({ data: [{ id: 'FA-NO-SNAPSHOT', name: '本地验收无快照仓', status: '启用' }] });
      return response({ data: [] });
    }) as typeof fetch;
    render(<FactoryInventoryPanel products={[]} />);
    await screen.findByText('该工厂尚无库存快照。');
    const summary = screen.getByRole('region', { name: '库存摘要' });
    expect(within(summary).queryByText('¥0.00')).not.toBeInTheDocument();
    expect(within(summary).getAllByText('—')).toHaveLength(3);
  });

  it('preserves explicitly valued zero money', async () => {
    globalThis.fetch = (async (input) => {
      if (String(input).endsWith('/inventory/factories')) return response({ data: [{ id: 'FA-ZERO', name: '本地验收零货值仓', status: '启用' }] });
      return response({ data: [{ id: 'ZERO-ROW', productId: 'LOCAL-ZERO', productName: '本地验收产品', quantity: 0, costValue: 0, salesPriceValue: 0 }] });
    }) as typeof fetch;
    render(<FactoryInventoryPanel products={[]} />);
    await screen.findByText('1 个批次');
    expect(within(screen.getByRole('region', { name: '库存摘要' })).getAllByText('¥0.00')).toHaveLength(2);
  });

  it('keeps a failed snapshot unknown instead of reporting no inventory', async () => {
    globalThis.fetch = (async (input) => {
      if (String(input).endsWith('/inventory/factories')) return response({ data: [{ id: 'FA-FAILED', name: '本地验收失败仓', status: '启用' }] });
      return response({ error: { code: 'UNAVAILABLE' } }, 503);
    }) as typeof fetch;
    render(<FactoryInventoryPanel products={[]} />);
    const error = await screen.findByRole('alert');
    expect(error).toHaveTextContent('库存快照加载失败，统计不可用');
    const summary = screen.getByRole('region', { name: '库存摘要' });
    expect(within(summary).getAllByText('—')).toHaveLength(4);
    expect(summary).not.toHaveTextContent('尚无库存快照');
  });

  it('invalidates checked rows when pasted source changes and ignores an older in-flight check', async () => {
    let resolveFirstCheck: ((value: Response) => void) | undefined;
    let previewCalls = 0;
    globalThis.fetch = ((input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith('/inventory/factories') && method === 'GET') {
        return Promise.resolve(response({ data: [{ id: 'FA-CZ-01', name: '滁州生产工厂', status: '启用' }] }));
      }
      if (url.includes('/inventory/factory-snapshots?') && method === 'GET') return Promise.resolve(response({ data: [] }));
      if (url.endsWith('/inventory/factory-snapshots/preview') && method === 'POST') {
        previewCalls += 1;
        if (previewCalls === 1) return new Promise<Response>((resolve) => { resolveFirstCheck = resolve; });
        return Promise.resolve(response({ data: { cutoffDate: '2026-09-06', rows: [] } }));
      }
      return Promise.resolve(response({ data: [] }, 201));
    }) as typeof fetch;

    render(<FactoryInventoryPanel products={[{ productId: 'P-OAT', productCode: 'OAT-001', productName: '燕麦粉', brandName: '', specification: '', category: '原料', unit: 'kg', lifecycleStage: '在售', productOwner: '', productNote: '', isSellable: false, isStockManaged: true, status: '启用' }]} />);
    const source = await screen.findByLabelText('工厂仓库库存导入内容');
    fireEvent.change(source, { target: { value: '燕麦粉\t原料\t50\tkg' } });
    fireEvent.click(screen.getByRole('button', { name: '检查数据' }));
    await waitFor(() => expect(previewCalls).toBe(1));

    fireEvent.change(source, { target: { value: '燕麦粉\t原料\t99\tkg' } });
    expect(screen.getByRole('button', { name: '确认导入' })).toBeDisabled();
    resolveFirstCheck?.(response({ data: { cutoffDate: '2026-09-06', rows: [{ factoryId: 'FA-CZ-01', productId: 'P-OAT', productName: '燕麦粉', reportProductName: '旧数量', materialType: '原料', quantity: 50, unit: 'kg', matchStatus: 'matched', status: '启用' }] } }));
    await waitFor(() => expect(screen.queryByText('旧数量')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: '确认导入' })).toBeDisabled();
  });

  it('invalidates a checked import when its factory or cutoff date changes', async () => {
    // These calendar interactions must not depend on the machine's current month.
    vi.setSystemTime(new Date('2026-09-15T04:00:00Z'));
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith('/inventory/factories') && method === 'GET') {
        return response({ data: [{ id: 'FA-A', name: '工厂 A', status: '启用' }, { id: 'FA-B', name: '工厂 B', status: '启用' }] });
      }
      if (url.includes('/inventory/factory-snapshots?') && method === 'GET') return response({ data: [] });
      if (url.endsWith('/inventory/factory-snapshots/preview') && method === 'POST') {
        return response({ data: { cutoffDate: '2026-09-06', rows: [{ factoryId: 'FA-A', productId: 'P-OAT', productCode: 'OAT-001', productName: '燕麦粉', reportProductName: '待失效预览', materialType: '原料', quantity: 50, unit: 'kg', matchStatus: 'matched', status: '启用' }] } });
      }
      return response({ data: [] });
    }) as typeof fetch;

    render(<FactoryInventoryPanel products={[{ productId: 'P-OAT', productCode: 'OAT-001', productName: '燕麦粉', brandName: '', specification: '', category: '原料', unit: 'kg', lifecycleStage: '在售', productOwner: '', productNote: '', isSellable: false, isStockManaged: true, status: '启用' }]} />);
    fireEvent.change(await screen.findByLabelText('工厂仓库库存导入内容'), { target: { value: '燕麦粉\t原料\t50\tkg' } });
    fireEvent.click(screen.getByRole('button', { name: '检查数据' }));
    await screen.findByText('待失效预览');

    fireEvent.click(screen.getByRole('combobox', { name: '工厂仓库' }));
    fireEvent.click(screen.getByRole('option', { name: '工厂 B' }));
    await waitFor(() => expect(screen.queryByText('待失效预览')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: '确认导入' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: /工厂仓库库存截止日期/ }));
    fireEvent.click(screen.getByRole('button', { name: '选择具体日期' }));
    fireEvent.click(screen.getByRole('gridcell', { name: '2026年9月7日' }));
    await screen.findByRole('button', { name: /工厂仓库库存截止日期.*2026-09-07/ });
    expect(screen.getByRole('button', { name: '确认导入' })).toBeDisabled();
  });

  it('locks all import edits and allows only one confirmation while the request is in flight', async () => {
    let resolveConfirm: ((value: Response) => void) | undefined;
    let confirmCalls = 0;
    globalThis.fetch = ((input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith('/inventory/factories') && method === 'GET') return Promise.resolve(response({ data: [{ id: 'FA-CZ-01', name: '滁州生产工厂', status: '启用' }] }));
      if (url.includes('/inventory/factory-snapshots?') && method === 'GET') return Promise.resolve(response({ data: [] }));
      if (url.endsWith('/inventory/factory-snapshots/preview') && method === 'POST') return Promise.resolve(response({ data: { cutoffDate: '2026-09-06', rows: [{ factoryId: 'FA-CZ-01', productId: 'P-OAT', productCode: 'OAT-001', productName: '燕麦粉', reportProductName: '燕麦粉', materialType: '原料', quantity: 50, unit: 'kg', matchStatus: 'matched', status: '启用' }] } }));
      if (url.endsWith('/inventory/factory-snapshots/confirm') && method === 'POST') {
        confirmCalls += 1;
        return new Promise<Response>((resolve) => { resolveConfirm = resolve; });
      }
      return Promise.resolve(response({ data: [] }));
    }) as typeof fetch;

    render(<FactoryInventoryPanel products={[{ productId: 'P-OAT', productCode: 'OAT-001', productName: '燕麦粉', brandName: '', specification: '', category: '原料', unit: 'kg', lifecycleStage: '在售', productOwner: '', productNote: '', isSellable: false, isStockManaged: true, status: '启用' }]} />);
    fireEvent.change(await screen.findByLabelText('工厂仓库库存导入内容'), { target: { value: '燕麦粉\t原料\t50\tkg' } });
    fireEvent.click(screen.getByRole('button', { name: '检查数据' }));
    await screen.findByText('燕麦粉');

    const confirm = screen.getByRole('button', { name: '确认导入' });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await waitFor(() => expect(confirmCalls).toBe(1));
    expect(screen.getByLabelText('工厂仓库库存导入内容')).toBeDisabled();
    expect(screen.getByRole('combobox', { name: '工厂仓库' })).toBeDisabled();
    expect(screen.getByRole('combobox', { name: '燕麦粉 匹配产品' })).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: '跳过' })).toBeDisabled();
    resolveConfirm?.(response({ data: [] }, 201));
    await waitFor(() => expect(screen.getByLabelText('工厂仓库库存导入内容')).toHaveValue(''));
  });

});
