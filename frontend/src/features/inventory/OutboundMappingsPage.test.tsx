import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureApiClient } from '../../api/client';
import { setRuntimePermissions } from '../../lib/permission';
import { OutboundMappingsPage } from './OutboundMappingsPage';

const originalFetch = globalThis.fetch;

function jsonResponse(payload: unknown) {
  return new Response(JSON.stringify(payload), { headers: { 'Content-Type': 'application/json' }, status: 200 });
}

describe('OutboundMappingsPage', () => {
  const calls: Array<{ url: string; method: string; body?: unknown }> = [];

  beforeEach(() => {
    calls.length = 0;
    configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
    setRuntimePermissions(['outbound.view', 'salesUnit.edit']);
    globalThis.fetch = vi.fn(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
      calls.push({ url, method, body });
      if (url.endsWith('/sales-units/warehouse-codes') && method === 'GET') {
        return jsonResponse({ data: [
          {
            shippingCode: 'SHIP-YM-01',
            warehouseId: 'WH-RJ',
            warehouseName: '安徽滁州润佳',
            salesUnitId: 'SU-OLD',
            goodsCode: 'YM-OLD',
            salesUnitName: '山药米饮旧包装',
            salesUnitKind: 'formal',
            codeReviewStatus: 'confirmed',
            mappingStatus: '已匹配',
            activeRecordCount: 12,
            historicalRecordCount: 15,
            historicalDifferentCount: 3,
            latestImportedAt: '2026-07-08T08:30:00.000Z',
            latestBatchId: 'OBI-20260708'
          },
          {
            shippingCode: 'SHIP-CONFIRMED-OPTIONAL',
            warehouseId: 'WH-RJ',
            warehouseName: '安徽滁州润佳',
            salesUnitId: 'SU-CONFIRMED-OPTIONAL',
            goodsCode: 'CONFIRMED-OPTIONAL',
            salesUnitName: '已确认历史货品',
            salesUnitKind: 'optional',
            codeReviewStatus: 'confirmed',
            mappingStatus: '已匹配',
            activeRecordCount: 1,
            historicalRecordCount: 1,
            historicalDifferentCount: 0,
            latestImportedAt: '2026-07-08T08:30:00.000Z',
            latestBatchId: 'OBI-CONFIRMED'
          },
          {
            shippingCode: 'SHIP-UNMATCHED',
            warehouseId: 'WH-RJ',
            warehouseName: '安徽滁州润佳',
            salesUnitId: '',
            salesUnitName: '未关联导入商品',
            salesUnitKind: 'unmatched',
            codeReviewStatus: '',
            mappingStatus: '未关联货品',
            activeRecordCount: 0,
            historicalRecordCount: 0,
            historicalDifferentCount: 0,
            latestImportedAt: '',
            latestBatchId: ''
          },
          {
            shippingCode: 'SHIP-PENDING',
            warehouseId: 'WH-RJ',
            warehouseName: '安徽滁州润佳',
            salesUnitId: 'SU-PENDING',
            goodsCode: 'PENDING-GOODS',
            salesUnitName: '待校正货品',
            salesUnitKind: 'optional',
            codeReviewStatus: 'pending',
            mappingStatus: '待校正货品',
            activeRecordCount: 1,
            historicalRecordCount: 1,
            historicalDifferentCount: 0,
            latestImportedAt: '2026-07-08T08:30:00.000Z',
            latestBatchId: 'OBI-PENDING'
          }
        ] });
      }
      if (url.endsWith('/goods') && method === 'GET') {
        return jsonResponse({ data: [
          { salesUnitId: 'SU-OLD', salesUnitCode: 'YM-OLD', name: '山药米饮旧包装', status: '启用' },
          { salesUnitId: 'SU-NEW', salesUnitCode: 'YM-NEW', name: '山药米饮新包装', status: '启用' },
          { salesUnitId: 'SU-DOT', salesUnitCode: 'YM-DOT', name: '山药·米饮', status: '启用' }
        ] });
      }
      if (url.endsWith('/sales-units/warehouse-codes/preview') && method === 'POST') {
        const selected = (body as { rows: Array<{ productName: string; salesUnitId: string }> }).rows[0];
        return jsonResponse({ data: {
          counts: { total: 1, create: 0, update: 1, unchanged: 0, error: 0 },
          rows: [{
            rowId: '1', rowNo: 1, action: 'update', productName: selected.productName, shippingCode: 'SHIP-YM-01',
            warehouseName: '安徽滁州润佳', warehouseId: 'WH-RJ', salesUnitId: selected.salesUnitId, errors: [],
            next: { productName: selected.productName, shippingCode: 'SHIP-YM-01', warehouseName: '安徽滁州润佳', warehouseId: 'WH-RJ', salesUnitId: selected.salesUnitId },
            previewSignature: 'signed-preview'
          }]
        } });
      }
      if (url.endsWith('/sales-units/warehouse-codes/confirm') && method === 'POST') {
        return jsonResponse({ data: { created: 0, updated: 1, skipped: 0 } });
      }
      throw new Error(`Unexpected request: ${method} ${url}`);
    }) as typeof fetch;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    setRuntimePermissions([]);
    globalThis.fetch = originalFetch;
  });

  it('shows the imported-to-goods relationship and saves an exact goods selection for future imports', async () => {
    render(<OutboundMappingsPage />);

    expect(await screen.findByRole('heading', { name: '货品匹配管理' })).toBeInTheDocument();
    expect(screen.getByText('SHIP-YM-01')).toBeInTheDocument();
    expect(screen.getByText('山药米饮旧包装')).toBeInTheDocument();
    expect(screen.getByText('YM-OLD')).toBeInTheDocument();
    expect(screen.queryByText('SU-OLD')).not.toBeInTheDocument();
    expect(screen.getByRole('row', { name: /SHIP-CONFIRMED-OPTIONAL/ })).toHaveTextContent('已匹配');
    expect(screen.getByRole('row', { name: /SHIP-CONFIRMED-OPTIONAL/ })).not.toHaveTextContent('待校正货品');
    expect(screen.getByRole('row', { name: /SHIP-PENDING/ })).toHaveTextContent('待校正货品');
    expect(screen.getByText('未关联货品')).toBeInTheDocument();
    expect(screen.getByText('需校正匹配').parentElement).toHaveTextContent('2');
    expect(screen.getByText('3 行不同')).toBeInTheDocument();
    expect(screen.queryByText('OBI-20260708')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('combobox', { name: '筛选匹配状态' }));
    fireEvent.click(screen.getByRole('option', { name: '已匹配' }));
    expect(screen.getByRole('row', { name: /SHIP-CONFIRMED-OPTIONAL/ })).toBeInTheDocument();
    expect(screen.queryByRole('row', { name: /SHIP-PENDING/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('row', { name: /SHIP-UNMATCHED/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('combobox', { name: '筛选匹配状态' }));
    fireEvent.click(screen.getByRole('option', { name: '需校正匹配' }));
    expect(screen.getByRole('row', { name: /SHIP-PENDING/ })).toBeInTheDocument();
    expect(screen.getByRole('row', { name: /SHIP-UNMATCHED/ })).toBeInTheDocument();
    expect(screen.queryByRole('row', { name: /SHIP-CONFIRMED-OPTIONAL/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('combobox', { name: '筛选匹配状态' }));
    fireEvent.click(screen.getByRole('option', { name: '全部状态' }));

    fireEvent.click(screen.getByRole('row', { name: /SHIP-YM-01/ }));
    fireEvent.click(screen.getByRole('button', { name: /修改/ }));
    expect(screen.getByRole('dialog', { name: '修改货品匹配' })).toHaveTextContent('YM-OLD');
    expect(screen.getByRole('dialog', { name: '修改货品匹配' })).not.toHaveTextContent('SU-OLD');
    fireEvent.click(screen.getByRole('combobox', { name: '选择新的匹配货品' }));
    fireEvent.click(screen.getByRole('option', { name: 'YM-NEW（山药米饮新包装）' }));
    fireEvent.click(screen.getByRole('button', { name: '保存匹配' }));

    await waitFor(() => expect(calls.some((call) => call.url.endsWith('/sales-units/warehouse-codes/confirm') && call.method === 'POST')).toBe(true));
    expect(calls).toContainEqual(expect.objectContaining({
      url: 'http://127.0.0.1:8787/api/sales-units/warehouse-codes/preview',
      method: 'POST',
      body: { rows: [{
        rowNo: 1,
        productName: '山药米饮新包装',
        shippingCode: 'SHIP-YM-01',
        warehouseName: '安徽滁州润佳',
        salesUnitId: 'SU-NEW'
      }] }
    }));
    expect(screen.queryByRole('dialog', { name: '修改货品匹配' })).not.toBeInTheDocument();
  });

  it('keeps editing controls read-only without salesUnit.edit', async () => {
    setRuntimePermissions(['outbound.view']);
    render(<OutboundMappingsPage />);

    expect(await screen.findByText('SHIP-YM-01')).toBeInTheDocument();
    expect(screen.getByText('只读')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('row', { name: /SHIP-YM-01/ }));
    expect(screen.getByRole('button', { name: /修改/ })).toBeDisabled();
    expect(calls.some((call) => call.url.endsWith('/goods'))).toBe(false);
  });

  it('preserves a middle dot in an original goods name through mapping confirmation', async () => {
    render(<OutboundMappingsPage />);

    fireEvent.click(await screen.findByRole('row', { name: /SHIP-YM-01/ }));
    fireEvent.click(screen.getByRole('button', { name: /修改/ }));
    fireEvent.click(screen.getByRole('combobox', { name: '选择新的匹配货品' }));
    fireEvent.click(screen.getByRole('option', { name: 'YM-DOT（山药·米饮）' }));
    fireEvent.click(screen.getByRole('button', { name: '保存匹配' }));

    await waitFor(() => expect(calls).toContainEqual(expect.objectContaining({
      url: 'http://127.0.0.1:8787/api/sales-units/warehouse-codes/preview',
      method: 'POST',
      body: { rows: [{
        rowNo: 1,
        productName: '山药·米饮',
        shippingCode: 'SHIP-YM-01',
        warehouseName: '安徽滁州润佳',
        salesUnitId: 'SU-DOT'
      }] }
    })));
    await waitFor(() => expect(calls).toContainEqual(expect.objectContaining({
      url: 'http://127.0.0.1:8787/api/sales-units/warehouse-codes/confirm',
      method: 'POST',
      body: { rows: [expect.objectContaining({
        productName: '山药·米饮',
        next: expect.objectContaining({ productName: '山药·米饮', salesUnitId: 'SU-DOT' })
      })] }
    })));
  });

  it('returns to the filtered sales workspace that opened mappings', async () => {
    window.history.replaceState({ __cogentiaReturnPath: '/sales/volume?view=details&warehouseId=WH-RJ' }, '', '/sales/volume/mappings');
    let href = '';
    const listener = (event: Event) => { href = String((event as CustomEvent<{ href: string }>).detail.href); };
    window.addEventListener('rbos:navigate', listener);
    render(<OutboundMappingsPage />);

    fireEvent.click(await screen.findByRole('button', { name: '返回销售数据' }));

    expect(href).toBe('/sales/volume?view=details&warehouseId=WH-RJ');
    window.removeEventListener('rbos:navigate', listener);
  });
});
