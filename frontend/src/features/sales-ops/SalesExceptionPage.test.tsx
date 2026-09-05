import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureApiClient } from '../../api/client';
import { setRuntimePermissions } from '../../lib/permission';
import { SalesExceptionPage } from './SalesExceptionPage';

const originalFetch = globalThis.fetch;

function chooseSelectOption(label: string, option: string) {
  fireEvent.click(screen.getByRole('combobox', { name: label }));
  fireEvent.click(screen.getByRole('option', { name: option }));
}

describe('SalesExceptionPage', () => {
  beforeEach(() => {
    configureApiClient({ baseUrl: 'http://sales-exception.test/api' });
    setRuntimePermissions(['salesData.view', 'salesData.import']);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    setRuntimePermissions([]);
    window.history.replaceState({}, '', '/');
  });

  it('renders summary, server filters, warning/blocking rows, detail links, and refreshes after recalculation', async () => {
    let afterRecalculate = false;
    const calls: string[] = [];
    globalThis.fetch = vi.fn(async (input, init) => {
      const url = String(input);
      calls.push(`${init?.method ?? 'GET'} ${url}`);
      if (url.endsWith('/sales-exceptions/filter-options')) {
        return new Response(JSON.stringify({ data: {
          states: [{ label: '经销商价格缺失', value: 'price_missing' }],
          platforms: [{ label: '抖音', value: '抖音' }, { label: '天猫', value: '天猫' }],
          shops: [{ label: '华东经销商', value: 'SHOP-1', platform: '抖音' }],
          salesUnits: [{ label: 'SKU-A', value: 'SKU-A' }],
          warehouses: [{ label: '湖南仓', value: '湖南仓' }]
        } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/sales-exceptions/exception%3ASDE-1/recalculate')) {
        afterRecalculate = true;
        return new Response(JSON.stringify({ data: { authoritative: true, outcome: 'resolved', exception: null } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/sales-exceptions/exception%3ASDE-1')) {
        return new Response(JSON.stringify({ data: {
          id: 'exception:SDE-1', type: 'dealer_price_missing', title: '经销商价格缺失', severity: 'blocking', state: 'price_missing', status: 'open',
          platform: '抖音', shopId: 'SHOP-1', shopName: '华东经销商', orderNo: 'ORDER-1', skuCodes: ['SKU-A'], warehouses: [], settlementMonth: '2026-06',
          sourceDetails: { sourceCount: 1, sourceIdsMasked: true }, resolutionTarget: { label: '维护经销商价格', href: '/sales/shops?shopId=SHOP-1&panel=dealer-prices' }, recalculable: true
        } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
      const rows = afterRecalculate ? [{
        id: 'reconciliation:SSO-2:reference_amount_warning', type: 'reference_amount_warning', title: '参考金额差异', severity: 'warning', state: 'reference_amount_warning', status: 'open',
        platform: '天猫', shopId: 'SHOP-2', orderNo: 'ORDER-2', skuCodes: [], warehouses: ['湖南仓'], settlementMonth: '2026-06', recalculable: true
      }] : [{
        id: 'exception:SDE-1', type: 'dealer_price_missing', title: '经销商价格缺失', severity: 'blocking', state: 'price_missing', status: 'open',
        platform: '抖音', shopId: 'SHOP-1', orderNo: 'ORDER-1', skuCodes: ['SKU-A'], warehouses: [], settlementMonth: '2026-06', recalculable: true
      }, {
        id: 'reconciliation:SSO-2:reference_amount_warning', type: 'reference_amount_warning', title: '参考金额差异', severity: 'warning', state: 'reference_amount_warning', status: 'open',
        platform: '天猫', shopId: 'SHOP-2', orderNo: 'ORDER-2', skuCodes: [], warehouses: ['湖南仓'], settlementMonth: '2026-06', recalculable: true
      }];
      return new Response(JSON.stringify({ data: rows, meta: { total: rows.length, page: 1, pageSize: 20 }, summary: { total: rows.length, blocking: afterRecalculate ? 0 : 1, warning: 1 } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;

    render(<SalesExceptionPage futureWriteApis />);
    expect(await screen.findByRole('heading', { name: '销售异常中心' })).toBeInTheDocument();
    expect(screen.getByText('阻断异常')).toBeInTheDocument();
    expect(screen.getByText('提示异常')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('combobox', { name: '平台条件' })).toBeEnabled());
    chooseSelectOption('平台条件', '抖音');
    fireEvent.click(screen.getByRole('button', { name: '查询' }));
    await waitFor(() => expect(calls.some((call) => call.includes('platform=%E6%8A%96%E9%9F%B3'))).toBe(true));
    chooseSelectOption('平台条件', '全部平台');
    expect(screen.getByRole('button', { name: '清空筛选' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '清空筛选' }));
    await waitFor(() => expect(calls.at(-1)).not.toContain('platform='));
    expect(screen.queryByRole('button', { name: '清空筛选' })).not.toBeInTheDocument();

    fireEvent.click((await screen.findByText('ORDER-1')).closest('tr')!);
    fireEvent.click(screen.getByRole('button', { name: '查看 ORDER-1' }));
    const drawer = await screen.findByRole('dialog', { name: '异常详情' });
    expect(within(drawer).getByText('源记录 1 条（标识已隐藏）')).toBeInTheDocument();
    expect(within(drawer).getByRole('button', { name: '前往维护经销商价格' })).toBeInTheDocument();
    fireEvent.click(within(drawer).getByRole('button', { name: '重新计算' }));
    await waitFor(() => expect(screen.queryByText('ORDER-1')).not.toBeInTheDocument());
    expect(calls.filter((call) => call.includes('/sales-exceptions?')).length).toBeGreaterThan(1);
    expect(screen.queryByRole('button', { name: /标记已解决/ })).not.toBeInTheDocument();
  });

  it('uses validated workspace month and exact state links as the initial server filters', async () => {
    window.history.replaceState({}, '', '/sales/exceptions?month=2026-07&state=price_missing&extra=keep');
    const calls: string[] = [];
    globalThis.fetch = vi.fn(async (input) => {
      const url = String(input);
      calls.push(url);
      if (url.endsWith('/sales-exceptions/filter-options')) {
        return new Response(JSON.stringify({ data: { states: [], platforms: [], shops: [], salesUnits: [], warehouses: [] } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({ data: [], meta: { total: 0, page: 1, pageSize: 20 }, summary: { total: 0, blocking: 0, warning: 0 } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;

    render(<SalesExceptionPage />);

    await waitFor(() => expect(calls.some((call) => call.includes('/sales-exceptions?state=price_missing&month=2026-07'))).toBe(true));
    expect(window.location.search).toBe('?extra=keep&state=price_missing&month=2026-07');
    fireEvent.click(screen.getByRole('button', { name: '清空筛选' }));
    await waitFor(() => expect(window.location.search).toBe('?extra=keep'));
  });
});
