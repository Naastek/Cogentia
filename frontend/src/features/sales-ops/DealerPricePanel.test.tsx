import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { configureApiClient } from '../../api/client';
import { setRuntimeUser } from '../../lib/permission';
import { DealerPricePanel } from './DealerPricePanel';

const originalFetch = globalThis.fetch;

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), { headers: { 'Content-Type': 'application/json' }, status });
}

const activePrice = {
  id: 'DP-1',
  shopId: 'SHOP-DEALER',
  salesUnitId: 'SU-001',
  salesUnitCode: 'SKU-001',
  salesUnitName: '山药米饮组合装',
  priceCents: 4240,
  effectiveFrom: '2026-06-01',
  effectiveTo: null,
  status: 'active',
  version: 1,
  reason: '经销商协议价'
};

describe('DealerPricePanel', () => {
  beforeEach(() => {
    configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
    setRuntimeUser({ id: 'U-SA-01', label: '销售助理', name: '王娇娇', permissions: ['salesData.view', 'dealerPrice.manage'], roleId: 'sales_assistant', source: 'real' });
  });

  afterEach(() => {
    setRuntimeUser(undefined);
    globalThis.fetch = originalFetch;
  });

  it('shows SKU, name, exact price, effective range, status, version, reason, and actions', async () => {
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/platform-shops/SHOP-DEALER/dealer-prices')) return jsonResponse({ data: [activePrice] });
      if (url.endsWith('/sales-units')) return jsonResponse({ data: [] });
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<DealerPricePanel futureWriteApis shopId="SHOP-DEALER" shopType="dealer" />);

    const region = await screen.findByRole('region', { name: '经销商 SKU 价格' });
    expect(within(region).getByText('SKU-001')).toBeInTheDocument();
    expect(within(region).getByText('山药米饮组合装')).toBeInTheDocument();
    expect(within(region).getByText('¥42.40')).toBeInTheDocument();
    expect(within(region).getByText('2026-06-01 至 长期')).toBeInTheDocument();
    expect(within(region).getByText('启用')).toBeInTheDocument();
    expect(within(region).getByText('V1')).toBeInTheDocument();
    expect(within(region).getByText('经销商协议价')).toBeInTheDocument();
    expect(within(region).getByRole('button', { name: '新增价格版本' })).toBeInTheDocument();
    expect(within(region).getByRole('button', { name: '归档' })).toBeInTheDocument();
  });

  it('creates and archives versions through the dealer price APIs', async () => {
    const calls: Array<{ method: string; url: string; body?: Record<string, unknown> }> = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      calls.push({ method, url, body });
      if (url.endsWith('/platform-shops/SHOP-DEALER/dealer-prices') && method === 'GET') return jsonResponse({ data: [activePrice] });
      if (url.endsWith('/sales-units')) return jsonResponse({ data: [{ salesUnitId: 'SU-002', salesUnitCode: 'SKU-002', name: '鹰嘴豆奶组合装', status: '启用' }] });
      if (url.endsWith('/platform-shops/SHOP-DEALER/dealer-prices') && method === 'POST') {
        return jsonResponse({ data: { ...activePrice, id: 'DP-2', salesUnitId: 'SU-002', salesUnitCode: 'SKU-002', salesUnitName: '鹰嘴豆奶组合装', priceCents: 4490, version: 1 } }, 201);
      }
      if (url.endsWith('/dealer-prices/DP-1/archive') && method === 'POST') return jsonResponse({ data: { ...activePrice, status: 'archived', archiveReason: body?.reason } });
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<DealerPricePanel futureWriteApis shopId="SHOP-DEALER" shopType="dealer" />);
    fireEvent.click(await screen.findByRole('button', { name: '新增价格版本' }));
    fireEvent.click(screen.getByRole('combobox', { name: '商品' }));
    fireEvent.click(screen.getByRole('option', { name: 'SKU-002 / 鹰嘴豆奶组合装' }));
    fireEvent.change(screen.getByLabelText('价格（元）'), { target: { value: '44.90' } });
    fireEvent.change(screen.getByLabelText('生效日期'), { target: { value: '2026-07-01' } });
    fireEvent.change(screen.getByLabelText('价格原因'), { target: { value: '季度协议价' } });
    fireEvent.click(screen.getByRole('button', { name: '保存价格版本' }));

    await waitFor(() => expect(calls).toContainEqual({
      method: 'POST',
      url: 'http://127.0.0.1:8787/api/platform-shops/SHOP-DEALER/dealer-prices',
      body: { salesUnitId: 'SU-002', priceCents: 4490, effectiveFrom: '2026-07-01', effectiveTo: null, reason: '季度协议价' }
    }));

    const originalRow = screen.getByText('SKU-001').closest('tr');
    expect(originalRow).not.toBeNull();
    fireEvent.click(within(originalRow as HTMLElement).getByRole('button', { name: '归档' }));
    await waitFor(() => expect(calls).toContainEqual({
      method: 'POST',
      url: 'http://127.0.0.1:8787/api/dealer-prices/DP-1/archive',
      body: { reason: '手工归档' }
    }));
  });

  it('keeps masked and read-only users free of price values and write actions', async () => {
    setRuntimeUser({ id: 'U-SALES-01', label: '销售', name: '陈秉宏', permissions: ['salesData.view'], roleId: 'sales', source: 'real' });
    globalThis.fetch = (async () => jsonResponse({ data: [{ ...activePrice, priceCents: null, priceMasked: true }] })) as typeof fetch;

    render(<DealerPricePanel futureWriteApis shopId="SHOP-DEALER" shopType="dealer" />);

    const region = await screen.findByRole('region', { name: '经销商 SKU 价格' });
    expect(within(region).getByText('已脱敏')).toBeInTheDocument();
    expect(within(region).queryByText('¥42.40')).not.toBeInTheDocument();
    expect(within(region).queryByRole('button', { name: '新增价格版本' })).not.toBeInTheDocument();
    expect(within(region).queryByRole('button', { name: '归档' })).not.toBeInTheDocument();
  });

  it('explains when the selected shop is not a dealer or future writes are disabled', async () => {
    globalThis.fetch = (async () => jsonResponse({ data: [] })) as typeof fetch;
    const view = render(<DealerPricePanel futureWriteApis={false} shopId="SHOP-DEALER" shopType="dealer" />);
    expect(await screen.findByText('经销商价格写入尚未开放')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '新增价格版本' })).not.toBeInTheDocument();

    view.rerender(<DealerPricePanel futureWriteApis shopId="SHOP-SELF" shopType="self_operated" />);
    expect(await screen.findByText('仅经销商店铺维护 SKU 价格')).toBeInTheDocument();
  });
});
