import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureApiClient } from '../../api/client';
import { setRuntimePermissions } from '../../lib/permission';
import { getNotifications, resetNotificationsForTests } from '../../design-system';
import { RefundWorkbenchPage } from './RefundWorkbenchPage';

const originalFetch = globalThis.fetch;

const order = {
  id: 'ORDER-1', platform: '天猫', shopId: 'SHOP-1', shopName: '凝识旗舰店', orderNo: 'TM-001',
  settlementMonth: '2026-07', orderDate: '2026-07-02', postedAt: '2026-07-03', refundStatus: 'none',
  lineCount: 2, skuCodes: ['SKU-A', 'SKU-B'], expressNos: ['EXP-1'], draftCount: 0, pendingCount: 0, originalAmountCents: 15870
};

function detail(refundRecords: unknown[] = []) {
  return {
    ...order,
    originalAmountCents: 15870,
    confirmedRefundAmountCents: 0,
    remainingRefundAmountCents: 15870,
    lines: [
      { id: 'LINE-A', salesUnitId: 'SU-A', skuCode: 'SKU-A', quantity: 2, settlementMonth: '2026-07', expressNo: 'EXP-1', warehouseId: 'WH-1', originalAmountCents: 11880, confirmedRefundAmountCents: 0, remainingRefundAmountCents: 11880, confirmedReturnQuantity: 0, remainingReturnQuantity: 2 },
      { id: 'LINE-B', salesUnitId: 'SU-B', skuCode: 'SKU-B', quantity: 1, settlementMonth: '2026-07', expressNo: 'EXP-1', warehouseId: 'WH-1', originalAmountCents: 3990, confirmedRefundAmountCents: 0, remainingRefundAmountCents: 3990, confirmedReturnQuantity: 0, remainingReturnQuantity: 1 }
    ],
    refundRecords
  };
}

async function openOrderDetail() {
  fireEvent.click(await screen.findByRole('row', { name: /TM-001/ }));
  fireEvent.click(await screen.findByRole('button', { name: '处理 TM-001' }));
  return screen.findByRole('dialog', { name: '订单退款详情' });
}

function chooseSelectOption(label: string, option: string) {
  fireEvent.click(screen.getByRole('combobox', { name: label }));
  fireEvent.click(screen.getByRole('option', { name: option }));
}

describe('RefundWorkbenchPage', () => {
  beforeEach(() => {
    configureApiClient({ baseUrl: 'http://refund.test/api' });
    setRuntimePermissions(['salesData.view', 'salesRefund.manage']);
    resetNotificationsForTests();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    setRuntimePermissions([]);
  });

  it('renders the searchable large order table and opens line-addressable detail in a right drawer', async () => {
    const calls: string[] = [];
    globalThis.fetch = vi.fn(async (input, init) => {
      const url = String(input);
      calls.push(`${init?.method ?? 'GET'} ${url}`);
      if (url.endsWith('/sales-dashboard-v2/filter-options')) return new Response(JSON.stringify({ data: {
        platforms: [{ label: '天猫', value: '天猫' }],
        shops: [{ label: '凝识旗舰店', value: 'SHOP-1', platform: '天猫' }],
        salesUnits: [], combinations: [], warehouses: []
      } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      if (url.endsWith('/refund-workbench/orders/ORDER-1')) return new Response(JSON.stringify({ data: detail() }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      return new Response(JSON.stringify({ data: [order], meta: { total: 1, page: 1, pageSize: 20 } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;

    render(<RefundWorkbenchPage futureWriteApis />);
    expect(await screen.findByRole('heading', { name: '退款处理' })).toBeInTheDocument();
    expect(screen.getByText('TM-001')).toBeInTheDocument();
    chooseSelectOption('退款平台筛选', '天猫');
    chooseSelectOption('退款店铺筛选', '凝识旗舰店');
    fireEvent.change(screen.getByLabelText('订单或货品搜索'), { target: { value: 'SKU-A' } });
    fireEvent.click(screen.getByRole('button', { name: '查询订单' }));
    await waitFor(() => expect(calls.some((call) => call.includes('keyword=SKU-A') && call.includes('platform=%E5%A4%A9%E7%8C%AB') && call.includes('shopId=SHOP-1'))).toBe(true));

    const drawer = await openOrderDetail();
    expect(within(drawer).getByText('SKU-A')).toBeInTheDocument();
    expect(within(drawer).getByText('剩余可退 ¥158.70')).toBeInTheDocument();
    expect(within(drawer).getAllByRole('checkbox')).toHaveLength(2);
  });

  it('selects a whole order, saves integer-cent draft lines, and submits the saved draft', async () => {
    let savedId: string | undefined;
    const requests: Array<{ method: string; url: string; body?: unknown }> = [];
    globalThis.fetch = vi.fn(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      requests.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.endsWith('/refund-workbench/orders/ORDER-1')) return new Response(JSON.stringify({ data: detail(savedId ? [{ id: savedId, postedOrderId: 'ORDER-1', status: 'draft', refundType: 'return_refund', handler: '王娇娇', notes: '平台售后', totalRefundAmountCents: 9930, totalReturnQuantity: 2, createdBy: '王娇娇', createdAt: '2026-07-11', updatedAt: '2026-07-11', lines: [] }] : []) }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      if (url.endsWith('/sales-refund-records') && method === 'POST') {
        savedId = 'REFUND-1';
        return new Response(JSON.stringify({ data: { id: savedId, status: 'draft' } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.endsWith('/sales-refund-records/REFUND-1/submit')) return new Response(JSON.stringify({ data: { id: 'REFUND-1', status: 'pending' } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      return new Response(JSON.stringify({ data: [order], meta: { total: 1, page: 1, pageSize: 20 } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;

    render(<RefundWorkbenchPage futureWriteApis />);
    const drawer = await openOrderDetail();
    fireEvent.click(within(drawer).getByRole('button', { name: '选择整单' }));
    fireEvent.change(within(drawer).getByLabelText('SKU-A 实际退款金额'), { target: { value: '59.40' } });
    fireEvent.change(within(drawer).getByLabelText('SKU-A 退货数量'), { target: { value: '1' } });
    fireEvent.change(within(drawer).getByLabelText('SKU-B 实际退款金额'), { target: { value: '39.90' } });
    fireEvent.change(within(drawer).getByLabelText('SKU-B 退货数量'), { target: { value: '1' } });
    fireEvent.click(within(drawer).getByRole('combobox', { name: '退款类型' }));
    fireEvent.click(screen.getByRole('option', { name: '退货退款' }));
    fireEvent.change(within(drawer).getByLabelText('经办人'), { target: { value: '王娇娇' } });
    fireEvent.change(within(drawer).getByLabelText('退款备注'), { target: { value: '平台售后' } });
    fireEvent.click(within(drawer).getByRole('button', { name: '保存草稿' }));
    await waitFor(() => expect(requests.some((request) => request.method === 'POST' && request.url.endsWith('/sales-refund-records'))).toBe(true));
    expect(requests.find((request) => request.url.endsWith('/sales-refund-records'))?.body).toMatchObject({
      postedOrderId: 'ORDER-1', refundType: 'return_refund', handler: '王娇娇', notes: '平台售后',
      lines: [{ postedSalesLineId: 'LINE-A', refundAmountCents: 5940, returnQuantity: 1 }, { postedSalesLineId: 'LINE-B', refundAmountCents: 3990, returnQuantity: 1 }]
    });
    fireEvent.click(await within(drawer).findByRole('button', { name: '提交待核实' }));
    await waitFor(() => expect(requests.some((request) => request.url.endsWith('/sales-refund-records/REFUND-1/submit'))).toBe(true));
  });

  it('keeps reader and future-gated states read-only and shows later transition actions disabled', async () => {
    setRuntimePermissions(['salesData.view']);
    globalThis.fetch = vi.fn(async (input) => {
      const url = String(input);
      if (url.endsWith('/refund-workbench/orders/ORDER-1')) return new Response(JSON.stringify({ data: detail([{ id: 'PENDING-1', postedOrderId: 'ORDER-1', status: 'pending', refundType: 'refund_only', handler: '王娇娇', notes: '', totalRefundAmountCents: 100, totalReturnQuantity: 0, createdBy: '王娇娇', createdAt: '2026-07-11', updatedAt: '2026-07-11', lines: [] }]) }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      return new Response(JSON.stringify({ data: [order], meta: { total: 1, page: 1, pageSize: 20 } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;
    render(<RefundWorkbenchPage futureWriteApis={false} />);
    const drawer = await openOrderDetail();
    expect(within(drawer).getByText('待核实')).toBeInTheDocument();
    expect(within(drawer).queryByRole('button', { name: '确认退款' })).not.toBeInTheDocument();
    expect(within(drawer).queryByRole('button', { name: '保存草稿' })).not.toBeInTheDocument();
    expect(within(drawer).getByText('当前账号仅可查看退款记录。')).toBeInTheDocument();
  });

  it('shows per-line refundable context and requires an explicit dialog before confirming pending refunds', async () => {
    const pending = {
      id: 'PENDING-1', postedOrderId: 'ORDER-1', status: 'pending', refundType: 'return_refund', handler: '王娇娇', notes: '已核对',
      totalRefundAmountCents: 5940, totalReturnQuantity: 1, createdBy: '王娇娇', createdAt: '2026-07-11', updatedAt: '2026-07-11',
      lines: [{ postedSalesLineId: 'LINE-A', salesUnitId: 'SU-A', skuCode: 'SKU-A', settlementMonth: '2026-07', refundAmountCents: 5940, returnQuantity: 1 }]
    };
    let confirmed = false;
    const requests: Array<{ method: string; url: string; body?: unknown }> = [];
    globalThis.fetch = vi.fn(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      requests.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.endsWith('/sales-refund-records/PENDING-1/confirm') && method === 'POST') {
        confirmed = true;
        return new Response(JSON.stringify({ data: { ...pending, status: 'confirmed', confirmedBy: '王娇娇' } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.endsWith('/refund-workbench/orders/ORDER-1')) {
        return new Response(JSON.stringify({ data: detail([{ ...pending, status: confirmed ? 'confirmed' : 'pending' }]) }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({ data: [{ ...order, refundStatus: confirmed ? 'confirmed' : 'pending' }], meta: { total: 1, page: 1, pageSize: 20 } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;

    render(<RefundWorkbenchPage futureWriteApis />);
    const drawer = await openOrderDetail();
    const skuALine = within(drawer).getByText('SKU-A').closest('article')!;
    expect(within(skuALine).getByText('原销售 ¥118.80')).toBeInTheDocument();
    expect(within(skuALine).getByText('已确认 ¥0.00')).toBeInTheDocument();
    expect(within(skuALine).getByText('剩余可退 ¥118.80')).toBeInTheDocument();

    fireEvent.click(within(drawer).getByRole('button', { name: '确认退款' }));
    expect(requests.some((request) => request.url.endsWith('/confirm'))).toBe(false);
    const dialog = await screen.findByRole('dialog', { name: '确认退款' });
    expect(within(dialog).getByText(/确认后将按原销售月份计入净销售数据/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: '确认退款' }));
    await waitFor(() => expect(requests).toContainEqual(expect.objectContaining({
      method: 'POST', url: 'http://refund.test/api/sales-refund-records/PENDING-1/confirm', body: { confirm: true }
    })));
    await waitFor(() => expect(getNotifications().some((item) => item.message === '退款已确认并计入原销售月份。' && item.tone === 'success')).toBe(true));
  });

  it('shows derived locked-month adjustment totals and effects in the drawer', async () => {
    setRuntimePermissions(['salesData.view', 'salesRefund.manage', 'salesRefund.approve']);
    const confirmed = {
      id: 'REFUND-L', postedOrderId: 'ORDER-1', status: 'confirmed', refundType: 'return_refund', handler: '王娇娇', notes: '锁账月退款',
      totalRefundAmountCents: 3000, totalReturnQuantity: 1, createdBy: '王娇娇', createdAt: '2026-07-11', updatedAt: '2026-07-11', lines: [],
      adjustments: [{ id: 'ADJ-L', refundRecordId: 'REFUND-L', settlementMonth: '2026-06', status: 'pending_adjustment', requestedAt: '2026-07-11', requestedBy: '王娇娇', totalRefundAmountCents: 3000, totalReturnQuantity: 1, effects: [{ postedSalesLineId: 'LINE-A', salesUnitId: 'SU-A', settlementMonth: '2026-06', refundAmountCents: 3000, returnQuantity: 1 }] }]
    };
    globalThis.fetch = vi.fn(async (input) => {
      const url = String(input);
      if (url.endsWith('/refund-workbench/orders/ORDER-1')) return new Response(JSON.stringify({ data: detail([confirmed]) }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      return new Response(JSON.stringify({ data: [order], meta: { total: 1, page: 1, pageSize: 20 } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;
    render(<RefundWorkbenchPage futureWriteApis />);
    const drawer = await openOrderDetail();
    expect(await within(drawer).findByText(/2026-06 历史月份调整/)).toBeInTheDocument();
    expect(within(drawer).getAllByText(/¥30.00/).length).toBeGreaterThan(0);
    expect(within(drawer).getAllByText(/退货 1/).length).toBeGreaterThan(0);
  });

  it('uses a required in-app prompt for a refund reversal instead of a browser prompt', async () => {
    const confirmed = {
      id: 'REFUND-REVERSE', postedOrderId: 'ORDER-1', status: 'confirmed', refundType: 'refund_only', handler: '王娇娇', notes: '',
      totalRefundAmountCents: 3000, totalReturnQuantity: 0, createdBy: '王娇娇', createdAt: '2026-07-11', updatedAt: '2026-07-11', lines: []
    };
    const requests: Array<{ body?: unknown; method: string; url: string }> = [];
    globalThis.fetch = vi.fn(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      requests.push({ body: init?.body ? JSON.parse(String(init.body)) : undefined, method, url });
      if (url.endsWith('/sales-refund-records/REFUND-REVERSE/reverse')) {
        return new Response(JSON.stringify({ data: { ...confirmed, status: 'reversed' } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.endsWith('/refund-workbench/orders/ORDER-1')) return new Response(JSON.stringify({ data: detail([confirmed]) }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      return new Response(JSON.stringify({ data: [order], meta: { total: 1, page: 1, pageSize: 20 } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;

    render(<RefundWorkbenchPage futureWriteApis />);
    const drawer = await openOrderDetail();
    fireEvent.click(within(drawer).getByRole('button', { name: '冲销退款' }));
    const prompt = await screen.findByRole('dialog', { name: '冲销退款' });
    expect(within(prompt).getByLabelText('冲销原因')).toBeRequired();
    fireEvent.click(within(prompt).getByRole('button', { name: '确认冲销' }));
    expect(within(prompt).getByRole('alert')).toHaveTextContent('此项为必填项。');
    expect(requests.some((request) => request.url.endsWith('/reverse'))).toBe(false);
    fireEvent.change(screen.getByRole('textbox', { name: '冲销原因' }), { target: { value: '重复登记' } });
    fireEvent.click(screen.getByRole('button', { name: '确认冲销' }));
    await waitFor(() => expect(requests).toContainEqual(expect.objectContaining({
      body: { confirm: true, reason: '重复登记' }, method: 'POST', url: 'http://refund.test/api/sales-refund-records/REFUND-REVERSE/reverse'
    })));
  });
});
