import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getNotifications, resetNotificationsForTests } from '@ds';
import { configureApiClient } from '../../api/client';
import { setRuntimeUser } from '../../lib/permission';
import { DealerPricePanel } from './Component';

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
    resetNotificationsForTests();
    globalThis.fetch = originalFetch;
  });

  it('shows goods code, name, exact price, effective range, status, version, reason, and actions', async () => {
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/platform-shops/SHOP-DEALER/dealer-prices')) return jsonResponse({ data: [activePrice] });
      if (url.endsWith('/sales-units')) return jsonResponse({ data: [] });
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<DealerPricePanel futureWriteApis shopId="SHOP-DEALER" shopType="dealer" />);

    const region = await screen.findByRole('region', { name: '经销商货品价格' });
    expect(within(region).getByText('SKU-001')).toBeInTheDocument();
    expect(within(region).getByText('山药米饮组合装')).toBeInTheDocument();
    expect(within(region).getByText('¥42.40')).toBeInTheDocument();
    expect(within(region).getByText('2026-06-01 至 长期')).toBeInTheDocument();
    expect(within(region).getByText('启用')).toBeInTheDocument();
    expect(within(region).getByText('V1')).toBeInTheDocument();
    expect(within(region).getByText('经销商协议价')).toBeInTheDocument();
    expect(within(region).getByRole('button', { name: '新增价格版本' })).toBeInTheDocument();
    fireEvent.click(within(region).getByText('SKU-001').closest('tr')!);
    expect(screen.getByRole('button', { name: '归档' })).toBeInTheDocument();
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
    fireEvent.click(screen.getByRole('combobox', { name: '货品' }));
    fireEvent.click(screen.getByRole('option', { name: 'SKU-002 / 鹰嘴豆奶组合装' }));
    fireEvent.change(screen.getByLabelText('价格（元）'), { target: { value: '44.90' } });
    fireEvent.click(screen.getByRole('button', { name: /^生效日期/ }));
    fireEvent.click(screen.getByRole('gridcell', { name: '2026年7月' }));
    fireEvent.click(screen.getByRole('button', { name: '选择具体日期' }));
    fireEvent.click(screen.getByRole('gridcell', { name: '2026年7月1日' }));
    fireEvent.change(screen.getByLabelText('价格原因'), { target: { value: '季度协议价' } });
    fireEvent.click(screen.getByRole('button', { name: '保存价格版本' }));

    await waitFor(() => expect(calls).toContainEqual({
      method: 'POST',
      url: 'http://127.0.0.1:8787/api/platform-shops/SHOP-DEALER/dealer-prices',
      body: { salesUnitId: 'SU-002', priceCents: 4490, effectiveFrom: '2026-07-01', effectiveTo: null, reason: '季度协议价' }
    }));

    const originalRow = screen.getByText('SKU-001').closest('tr');
    expect(originalRow).not.toBeNull();
    fireEvent.click(originalRow as HTMLElement);
    fireEvent.click(screen.getByRole('button', { name: '归档' }));
    const archiveDialog = screen.getByRole('dialog', { name: '归档经销商价格版本' });
    fireEvent.click(within(archiveDialog).getByRole('button', { name: '归档价格版本' }));
    await waitFor(() => expect(calls).toContainEqual({
      method: 'POST',
      url: 'http://127.0.0.1:8787/api/dealer-prices/DP-1/archive',
      body: { reason: '手工归档' }
    }));
  });

  it('keeps incomplete price-version fields visible and associated with validation errors', async () => {
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/platform-shops/SHOP-DEALER/dealer-prices')) return jsonResponse({ data: [activePrice] });
      if (url.endsWith('/sales-units')) return jsonResponse({ data: [] });
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<DealerPricePanel futureWriteApis shopId="SHOP-DEALER" shopType="dealer" />);
    fireEvent.click(await screen.findByRole('button', { name: '新增价格版本' }));
    fireEvent.click(screen.getByRole('button', { name: '保存价格版本' }));

    expect(screen.getByText('请修正价格版本信息')).toBeInTheDocument();
    expect(screen.getByText('请选择商品。')).toBeInTheDocument();
    expect(screen.getByLabelText('价格（元）')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('button', { name: /^生效日期/ })).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('价格原因')).toHaveAttribute('aria-invalid', 'true');
  });

  it('keeps masked and read-only users free of price values and write actions', async () => {
    setRuntimeUser({ id: 'U-SALES-01', label: '销售', name: '陈秉宏', permissions: ['salesData.view'], roleId: 'sales', source: 'real' });
    globalThis.fetch = (async () => jsonResponse({ data: [{ ...activePrice, priceCents: null, priceMasked: true }] })) as typeof fetch;

    render(<DealerPricePanel futureWriteApis shopId="SHOP-DEALER" shopType="dealer" />);

    const region = await screen.findByRole('region', { name: '经销商货品价格' });
    expect(await within(region).findByText('已脱敏')).toBeInTheDocument();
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
    expect(await screen.findByText('仅经销商店铺维护货品价格')).toBeInTheDocument();
  });

  it('keeps a visible title and close action before a price file is selected', async () => {
    globalThis.fetch = (async () => jsonResponse({ data: [] })) as typeof fetch;
    render(<DealerPricePanel futureWriteApis shopId="SHOP-DEALER" shopType="dealer" />);
    fireEvent.click(await screen.findByRole('button', { name: '导入价格表' }));
    const dialog = screen.getByRole('dialog', { name: '导入经销商价格表' });
    expect(within(dialog).getByRole('heading', { name: '导入经销商价格表' })).toBeVisible();
    fireEvent.click(within(dialog).getByRole('button', { name: '关闭导入经销商价格表' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '导入经销商价格表' })).not.toBeInTheDocument());
  });

  it('checks a workbook in an import drawer and keeps conflict confirmation disabled', async () => {
    const calls: Array<{ method: string; url: string }> = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push({ method, url });
      if (url.endsWith('/platform-shops/SHOP-DEALER/dealer-prices')) return jsonResponse({ data: [activePrice] });
      if (url.endsWith('/sales-units')) return jsonResponse({ data: [] });
      if (url.includes('/dealer-price-import/check-file')) return jsonResponse({ data: {
        batchId: 'DPI-DIRTY', shopId: 'SHOP-DEALER', status: 'checked', canConfirm: false,
        summary: { additions: 1, priceChanges: 1, deactivations: 1, conflicts: 2, errors: 1 },
        conflicts: [{ rowNo: 3, skuCode: 'SKU-003', effectiveFrom: '2026-07-01', code: 'DEALER_PRICE_RANGE_CONFLICT', message: '价格区间与现有版本重叠。' }],
        errors: [{ rowNo: 4, skuCode: 'SKU-004', code: 'DEALER_PRICE_INVALID_DECIMAL', message: '经销商单价最多保留两位小数。' }]
      } }, 201);
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<DealerPricePanel futureWriteApis shopId="SHOP-DEALER" shopType="dealer" />);
    fireEvent.click(await screen.findByRole('button', { name: '导入价格表' }));
    const drawer = screen.getByRole('dialog', { name: '导入经销商价格表' });
    const file = new File(['xlsx'], 'dealer-price.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    fireEvent.change(within(drawer).getByLabelText('选择价格表'), { target: { files: [file] } });
    fireEvent.click(within(drawer).getByRole('button', { name: '检查文件' }));

    expect(await within(drawer).findByText('新增 1')).toBeInTheDocument();
    expect(within(drawer).getByText('调价 1')).toBeInTheDocument();
    expect(within(drawer).getByText('停用 1')).toBeInTheDocument();
    expect(within(drawer).getByText('冲突 2')).toBeInTheDocument();
    expect(within(drawer).getByText('错误 1')).toBeInTheDocument();
    expect(within(drawer).getByText('SKU-003')).toBeInTheDocument();
    expect(within(drawer).getByText('价格区间与现有版本重叠。')).toBeInTheDocument();
    expect(within(drawer).getByRole('button', { name: '确认导入' })).toBeDisabled();
    expect(calls).toContainEqual(expect.objectContaining({ method: 'POST', url: expect.stringContaining('/dealer-price-import/check-file?shopId=SHOP-DEALER') }));
  });

  it('confirms only the latest clean server check and refreshes the price list', async () => {
    let listCalls = 0;
    const calls: Array<{ method: string; url: string }> = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push({ method, url });
      if (url.endsWith('/platform-shops/SHOP-DEALER/dealer-prices')) {
        listCalls += 1;
        return jsonResponse({ data: listCalls > 1 ? [{ ...activePrice, id: 'DP-2', salesUnitCode: 'SKU-NEW' }] : [activePrice] });
      }
      if (url.endsWith('/sales-units')) return jsonResponse({ data: [] });
      if (url.includes('/dealer-price-import/check-file')) return jsonResponse({ data: {
        batchId: 'DPI-CLEAN', shopId: 'SHOP-DEALER', status: 'checked', canConfirm: true,
        summary: { additions: 1, priceChanges: 0, deactivations: 0, conflicts: 0, errors: 0 }, conflicts: [], errors: []
      } }, 201);
      if (url.endsWith('/dealer-price-import/DPI-CLEAN/confirm')) return jsonResponse({ data: {
        batchId: 'DPI-CLEAN', shopId: 'SHOP-DEALER', status: 'confirmed', canConfirm: false,
        summary: { additions: 1, priceChanges: 0, deactivations: 0, conflicts: 0, errors: 0 }, conflicts: [], errors: []
      } });
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<DealerPricePanel futureWriteApis shopId="SHOP-DEALER" shopType="dealer" />);
    fireEvent.click(await screen.findByRole('button', { name: '导入价格表' }));
    const drawer = screen.getByRole('dialog', { name: '导入经销商价格表' });
    fireEvent.change(within(drawer).getByLabelText('选择价格表'), { target: { files: [new File(['xlsx'], 'clean.xlsx')] } });
    fireEvent.click(within(drawer).getByRole('button', { name: '检查文件' }));
    const confirm = await within(drawer).findByRole('button', { name: '确认导入' });
    await waitFor(() => expect(confirm).toBeEnabled());
    fireEvent.click(confirm);
    const confirmDialog = screen.getByRole('dialog', { name: '确认导入经销商价格表' });
    fireEvent.click(within(confirmDialog).getByRole('button', { name: '确认导入' }));

    await waitFor(() => expect(calls).toContainEqual({ method: 'POST', url: 'http://127.0.0.1:8787/api/dealer-price-import/DPI-CLEAN/confirm' }));
    await waitFor(() => expect(listCalls).toBe(2));
    await waitFor(() => expect(getNotifications()).toEqual(expect.arrayContaining([
      expect.objectContaining({ message: '经销商价格表已导入', tone: 'success' })
    ])));
  });
});
