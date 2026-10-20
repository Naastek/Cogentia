import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { notification } from '@ds';
import * as feedback from '../../app/feedbackAdapter';
import { configureApiClient } from '../../api/client';
import { setRuntimePermissions } from '../../lib/permission';
import { SalesExceptionPage } from './SalesExceptionPage';

const originalFetch = globalThis.fetch;

function exampleException(orderNo: string) {
  return { id: `exception:${orderNo}`, type: 'dealer_price_missing', title: '经销商价格缺失', severity: 'blocking', state: 'price_missing', status: 'open',
    platform: '抖音', shopId: 'SHOP-1', shopName: '验收店铺', orderNo, skuCodes: ['SKU-A'], warehouses: ['验收仓'], settlementMonth: '2026-06', recalculable: true };
}

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
}

function listResponse(orderNo?: string) {
  const data = orderNo ? [exampleException(orderNo)] : [];
  return jsonResponse({ data, summary: { total: data.length, blocking: data.length, warning: 0 }, meta: { total: data.length, page: 1, pageSize: 20 } });
}

function pendingResponse() {
  let resolve!: (value: Response) => void;
  const promise = new Promise<Response>((done) => { resolve = done; });
  return { promise, resolve };
}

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
    const drawer = await screen.findByRole('dialog', { name: '异常详情' });
    expect(await within(drawer).findByText('源记录 1 条（标识已隐藏）')).toBeInTheDocument();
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

    await waitFor(() => expect(calls.some((call) => { const url = new URL(call); return url.pathname.endsWith('/sales-exceptions') && url.searchParams.get('state') === 'price_missing' && url.searchParams.get('month') === '2026-07'; })).toBe(true));
    expect(window.location.search).toBe('?extra=keep&state=price_missing&month=2026-07');
    fireEvent.click(screen.getByRole('button', { name: '清空筛选' }));
    await waitFor(() => expect(window.location.search).toBe('?extra=keep'));
  });

  it('shows unknown summaries while loading and a single error state on an initial failure', async () => {
    const pending = pendingResponse();
    globalThis.fetch = vi.fn((input) => String(input).includes('filter-options') ? Promise.resolve(jsonResponse({ data: {} })) : pending.promise) as typeof fetch;
    render(<SalesExceptionPage />);
    const summary = screen.getByRole('region', { name: '异常摘要' });
    expect(summary).not.toHaveTextContent('0');
    await act(async () => pending.resolve(jsonResponse({ error: { code: 'UNAVAILABLE' } }, 503)));
    expect(await screen.findByText('销售异常暂时不可用')).toBeInTheDocument();
    expect(screen.queryByText('暂无销售异常')).not.toBeInTheDocument();
    expect(summary).not.toHaveTextContent('0');
  });

  it('only accepts the latest filter response even when the older request resolves last', async () => {
    const earlier = pendingResponse();
    globalThis.fetch = vi.fn((input) => {
      const url = String(input);
      if (url.includes('filter-options')) return Promise.resolve(jsonResponse({ data: {} }));
      if (url.includes('orderNo=LATEST')) return Promise.resolve(listResponse('LATEST'));
      return earlier.promise;
    }) as typeof fetch;
    render(<SalesExceptionPage />);
    fireEvent.change(screen.getByRole('textbox', { name: '订单筛选' }), { target: { value: 'LATEST' } });
    fireEvent.click(screen.getByRole('button', { name: '查询' }));
    expect(await screen.findByText('LATEST')).toBeInTheDocument();
    await act(async () => earlier.resolve(listResponse('OLDER')));
    expect(screen.queryByText('OLDER')).not.toBeInTheDocument();
    expect(screen.getByText('LATEST')).toBeInTheDocument();
  });

  it('removes previous results after a submitted filter fails and recovers on retry', async () => {
    let failed = true;
    globalThis.fetch = vi.fn(async (input) => {
      const url = String(input);
      if (url.includes('filter-options')) return jsonResponse({ data: {} });
      return url.includes('orderNo=NEW') ? failed ? jsonResponse({ error: { code: 'UNAVAILABLE' } }, 503) : listResponse('NEW') : listResponse('OLD');
    }) as typeof fetch;
    render(<SalesExceptionPage />);
    expect(await screen.findByText('OLD')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: '订单筛选' }), { target: { value: 'NEW' } });
    fireEvent.click(screen.getByRole('button', { name: '查询' }));
    expect(await screen.findByText('销售异常暂时不可用')).toBeInTheDocument();
    expect(screen.queryByText('OLD')).not.toBeInTheDocument();
    expect(screen.queryByText('当前筛选没有异常')).not.toBeInTheDocument();
    failed = false;
    fireEvent.click(screen.getByRole('button', { name: /重试/ }));
    expect(await screen.findByText('NEW')).toBeInTheDocument();
    expect(screen.queryByText('销售异常暂时不可用')).not.toBeInTheDocument();
  });

  it('opens a row with one keyboard action and does not reopen a closed detail after a late response', async () => {
    const detail = pendingResponse();
    globalThis.fetch = vi.fn((input) => {
      const url = String(input);
      if (url.includes('filter-options')) return Promise.resolve(jsonResponse({ data: {} }));
      if (url.includes('/exception%3A')) return detail.promise;
      return Promise.resolve(listResponse('KEYBOARD'));
    }) as typeof fetch;
    render(<SalesExceptionPage />);
    const row = (await screen.findByText('KEYBOARD')).closest('tr')!;
    fireEvent.keyDown(row, { key: 'Enter' });
    const drawer = await screen.findByRole('dialog', { name: '异常详情' });
    fireEvent.click(within(drawer).getByRole('button', { name: '关闭' }));
    await act(async () => detail.resolve(jsonResponse({ data: exampleException('KEYBOARD') })));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '异常详情' })).not.toBeInTheDocument());
    expect(window.location.search).not.toContain('exceptionId');
  });

  it('restores the selected exception and full filter context without offering disabled recalculation', async () => {
    window.history.replaceState({}, '', '/sales/exceptions?month=2026-06&state=price_missing&shopId=SHOP-1&orderNo=RETURN&exceptionId=exception%3ARETURN');
    const calls: string[] = [];
    globalThis.fetch = vi.fn(async (input) => {
      const url = String(input);
      calls.push(url);
      if (url.includes('filter-options')) return jsonResponse({ data: {} });
      if (url.includes('/exception%3A')) return jsonResponse({ data: exampleException('RETURN') });
      return listResponse('RETURN');
    }) as typeof fetch;
    render(<SalesExceptionPage />);
    const drawer = await screen.findByRole('dialog', { name: '异常详情' });
    expect(await within(drawer).findByText(/返回此页检查最新状态/)).toBeInTheDocument();
    expect(within(drawer).queryByRole('button', { name: '重新计算' })).not.toBeInTheDocument();
    expect(calls.some((url) => url.includes('shopId=SHOP-1') && url.includes('orderNo=RETURN'))).toBe(true);
  });
  it('keeps returned page context and explains when the selected exception no longer exists', async () => {
    window.history.replaceState({}, '', '/sales/exceptions?state=reference_amount_warning&page=3&exceptionId=exception%3ARESOLVED');
    const calls: string[] = [];
    globalThis.fetch = vi.fn(async (input) => {
      const url = String(input); calls.push(url);
      if (url.includes('filter-options')) return jsonResponse({ data: {} });
      if (url.includes('/exception%3A')) return jsonResponse({ error: { code: 'SALES_EXCEPTION_NOT_FOUND' } }, 404);
      return listResponse();
    }) as typeof fetch;
    render(<SalesExceptionPage />);
    expect(await screen.findByText('该异常已不在当前异常列表中')).toBeInTheDocument();
    expect(screen.queryByText('异常详情暂时不可用')).not.toBeInTheDocument();
    expect(calls.some((url) => url.includes('page=3') && url.includes('state=reference_amount_warning'))).toBe(true);
  });

  function mockHistory(options: { resolvable?: boolean; resolutionActions?: Array<'apply' | 'dismiss'>; fail?: boolean } = {}) {
    let resolved = false;
    const row = { ...exampleException('HISTORY'), resolvable: options.resolvable ?? true, resolutionActions: options.resolutionActions, recalculable: false };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('filter-options')) return jsonResponse({ data: {} });
      if (url.endsWith('/resolve')) {
        if (options.fail) return jsonResponse({ error: { code: 'INTERNAL_ERROR', message: '处理失败' } }, 500);
        resolved = true;
        return jsonResponse({ data: { id: row.id, status: 'resolved', outcome: JSON.parse(String(init?.body)).action } });
      }
      if (url.includes('/exception%3A')) return jsonResponse({ data: { ...row, resolvable: !resolved && row.resolvable } });
      return jsonResponse({ data: resolved ? [] : [row], summary: { total: resolved ? 0 : 1, blocking: 0, warning: 1 } });
    });
    globalThis.fetch = fetchMock as typeof fetch;
    return fetchMock;
  }

  it.each([
    { capable: false, resolvable: true, permission: true, visible: false },
    { capable: true, resolvable: false, permission: true, visible: false },
    { capable: true, resolvable: true, permission: false, visible: true },
    { capable: true, resolvable: true, permission: true, visible: true }
  ])('gates history actions by capability, item and permission: %j', async ({ capable, resolvable, permission, visible }) => {
    setRuntimePermissions(permission ? ['salesException.manage'] : []);
    mockHistory({ resolvable });
    render(<SalesExceptionPage futureWriteApis={capable} />);
    fireEvent.click((await screen.findByText('HISTORY')).closest('tr')!);
    const drawer = await screen.findByRole('dialog', { name: '异常详情' });
    await within(drawer).findByText('经销商价格缺失');
    for (const name of ['应用历史调整', '忽略']) {
      const button = within(drawer).queryByRole('button', { name });
      if (!visible) expect(button).not.toBeInTheDocument();
      else if (permission) expect(button).toBeEnabled();
      else expect(button).toBeDisabled();
    }
    if (visible && !permission) expect(within(drawer).getByText(/缺少销售异常管理权限/)).toBeInTheDocument();
  });

  it('only offers actions allowed by resolutionActions', async () => {
    setRuntimePermissions(['salesException.manage']);
    mockHistory({ resolutionActions: ['dismiss'] });
    render(<SalesExceptionPage futureWriteApis />);
    fireEvent.click((await screen.findByText('HISTORY')).closest('tr')!);
    expect(await screen.findByRole('button', { name: '忽略' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: '应用历史调整' })).not.toBeInTheDocument();
  });

  it.each(['apply', 'dismiss'] as const)('confirms %s and refreshes list and selected detail on success', async (action) => {
    setRuntimePermissions(['salesException.manage']);
    const requests = mockHistory();
    const success = vi.spyOn(notification, 'success');
    render(<SalesExceptionPage futureWriteApis />);
    fireEvent.click((await screen.findByText('HISTORY')).closest('tr')!);
    fireEvent.click(await screen.findByRole('button', { name: action === 'apply' ? '应用历史调整' : '忽略' }));
    const confirm = screen.getByRole('dialog', { name: action === 'apply' ? '应用历史调整' : '忽略历史调整' });
    expect(within(confirm).getByText(action === 'apply' ? /按当前来源重新聚合/ : /保留记录但不重算/)).toBeInTheDocument();
    expect(requests.mock.calls.filter(([url]) => String(url).endsWith('/resolve'))).toHaveLength(0);
    fireEvent.click(within(confirm).getByRole('button', { name: action === 'apply' ? '确认应用' : '确认忽略' }));
    await waitFor(() => expect(success).toHaveBeenCalledWith(action === 'apply' ? '历史调整已应用，历史订单已按当前来源重新聚合。' : '已忽略历史调整，记录保留且未重新计算。'));
    await waitFor(() => expect(screen.queryByRole('button', { name: '应用历史调整' })).not.toBeInTheDocument());
    const writes = requests.mock.calls.filter(([url]) => String(url).endsWith('/resolve'));
    expect(writes).toHaveLength(1);
    expect(writes[0][0]).toBe('http://sales-exception.test/api/sales-exceptions/exception%3AHISTORY/resolve');
    expect(writes[0][1]?.method).toBe('POST');
    expect(JSON.parse(String(writes[0][1]?.body))).toEqual({ action });
    expect(requests.mock.calls.filter(([url]) => String(url).includes('/sales-exceptions?'))).toHaveLength(2);
    expect(requests.mock.calls.filter(([url]) => String(url).endsWith('/exception%3AHISTORY'))).toHaveLength(2);
    success.mockRestore();
  });

  it('retains the confirmation and detail after failure and allows retry without duplicate pending writes', async () => {
    setRuntimePermissions(['salesException.manage']);
    const requests = mockHistory({ fail: true });
    const failure = vi.spyOn(feedback, 'notifyApiError');
    render(<SalesExceptionPage futureWriteApis />);
    fireEvent.click((await screen.findByText('HISTORY')).closest('tr')!);
    fireEvent.click(await screen.findByRole('button', { name: '应用历史调整' }));
    const confirm = screen.getByRole('dialog', { name: '应用历史调整' });
    fireEvent.click(within(confirm).getByRole('button', { name: '确认应用' }));
    expect(within(confirm).getByRole('button', { name: '确认应用' })).toBeDisabled();
    expect(within(confirm).getByRole('button', { name: '确认应用' })).toHaveAttribute('aria-busy', 'true');
    fireEvent.click(within(confirm).getByRole('button', { name: '确认应用' }));
    expect(within(confirm).getByRole('button', { name: '取消' })).toBeDisabled();
    await waitFor(() => expect(failure).toHaveBeenCalled());
    expect(within(confirm).getByRole('button', { name: '确认应用' })).toBeEnabled();
    expect(screen.getByRole('dialog', { name: '异常详情' })).toHaveTextContent('HISTORY');
    expect(requests.mock.calls.filter(([url]) => String(url).includes('/sales-exceptions?'))).toHaveLength(1);
    fireEvent.click(within(confirm).getByRole('button', { name: '确认应用' }));
    await waitFor(() => expect(failure).toHaveBeenCalledTimes(2));
    expect(requests.mock.calls.filter(([url]) => String(url).endsWith('/resolve'))).toHaveLength(2);
    failure.mockRestore();
  });

});
