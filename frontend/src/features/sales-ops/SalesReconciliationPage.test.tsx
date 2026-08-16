import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureApiClient } from '../../api/client';
import { setRuntimePermissions } from '../../lib/permission';
import { SalesReconciliationPage } from './SalesReconciliationPage';

const writeExcelFileMocks = vi.hoisted(() => ({
  toFile: vi.fn().mockResolvedValue(undefined),
  writeExcelFile: vi.fn()
}));

vi.mock('write-excel-file/browser', () => ({
  default: writeExcelFileMocks.writeExcelFile.mockImplementation(() => ({ toFile: writeExcelFileMocks.toFile }))
}));

const originalFetch = globalThis.fetch;

type RequestCall = { method: string; url: string; body?: string };

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

function chooseSelectOption(label: string, option: string) {
  fireEvent.click(screen.getByRole('combobox', { name: label }));
  fireEvent.click(screen.getByRole('option', { name: option }));
}

function installFetch({ firstLinePatchGate }: { firstLinePatchGate?: Promise<void> } = {}) {
  const calls: RequestCall[] = [];
  globalThis.fetch = vi.fn(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? init.body : undefined;
    calls.push({ method, url, body });
    const parsed = new URL(url);

    if (parsed.pathname.endsWith('/outbound-dashboard/filters')) {
      return jsonResponse({ data: {
        warehouses: [{ id: 'WH-HN', name: '湖南仓' }],
        shops: [{ id: 'SHOP-1', name: '旗舰店', platform: '天猫' }],
        products: [],
        salesUnits: [{ id: 'SU-1', name: '山药米饮' }]
      } });
    }
    if (parsed.pathname.endsWith('/outbound-dashboard/remark-options') && method === 'GET') {
      return jsonResponse({ data: [
        { id: 'ORO-DAMAGED', label: '破损', createdBy: '管理员', createdAt: '2026-08-01T00:00:00Z', updatedAt: '2026-08-01T00:00:00Z' },
        { id: 'ORO-PROOF', label: '待补证', createdBy: '管理员', createdAt: '2026-08-01T00:00:00Z', updatedAt: '2026-08-01T00:00:00Z' }
      ] });
    }
    if (parsed.pathname.endsWith('/outbound-dashboard/remark-options') && method === 'POST') {
      const label = JSON.parse(body ?? '{}').label;
      return jsonResponse({ data: { id: 'ORO-NEW', label, createdBy: '管理员', createdAt: '2026-08-11T00:00:00Z', updatedAt: '2026-08-11T00:00:00Z' } });
    }
    const remarkLineMatch = parsed.pathname.match(/\/outbound-dashboard\/lines\/(OBL-\d+)\/remark$/);
    if (remarkLineMatch && method === 'PATCH') {
      const lineId = remarkLineMatch[1];
      if (lineId === 'OBL-1' && firstLinePatchGate) await firstLinePatchGate;
      const optionId = JSON.parse(body ?? '{}').optionId;
      return jsonResponse({ data: {
        lineId,
        remarkOptionId: optionId,
        remarkLabel: optionId === 'ORO-NEW' ? '退货' : optionId === 'ORO-PROOF' ? '待补证' : '破损',
        remarkUpdatedBy: '管理员',
        remarkUpdatedAt: '2026-08-11T08:30:00Z'
      } });
    }
    if (parsed.pathname.endsWith('/outbound-dashboard/lines') || parsed.pathname.endsWith('/outbound-dashboard/lines/export')) {
      return jsonResponse({
        data: [{
          id: 'OBL-1', batchId: 'OBI-1', sourceFilename: '8月湖南仓.xlsx', warehouseId: 'WH-HN', warehouseName: '湖南仓',
          shopId: 'SHOP-1', shopName: '旗舰店', shopPlatform: '天猫', salesUnitId: 'SU-1', salesUnitCode: 'YMD-01', salesUnitName: '山药米饮',
          sourceSkuCode: 'YMD-01', sourceProductName: '山药米饮', quantity: 2, outboundDate: '2026-08-05', paidDate: '2026-08-04',
          systemOrderNo: 'SYSTEM-1001', sourceSubOrderNo: 'SUB-1001', sourceValues: { '客服备注': '保留原表备注', '收件人电话': '13800000000' },
          orderNo: 'ORDER-1001', expressNo: 'EXP-1001', remarkOptionId: 'ORO-DAMAGED', remarkLabel: '破损', remarkUpdatedBy: '管理员',
          remarkUpdatedAt: '2026-08-06T08:00:00Z', amountCents: 19800, amountStatus: 'included'
        }, {
          id: 'OBL-2', batchId: 'OBI-1', sourceFilename: '8月湖南仓.xlsx', warehouseId: 'WH-HN', warehouseName: '湖南仓',
          shopId: 'SHOP-1', shopName: '旗舰店', shopPlatform: '天猫', salesUnitId: 'SU-1', salesUnitCode: 'YMD-01', salesUnitName: '山药米饮',
          sourceSkuCode: 'YMD-01', sourceProductName: '山药米饮', quantity: 1, outboundDate: '2026-08-06', paidDate: '2026-08-05',
          orderNo: 'ORDER-1002', expressNo: 'EXP-1002', amountCents: 9900, amountStatus: 'included'
        }],
        meta: { total: 2, page: 1, pageSize: 50 }
      });
    }
    return jsonResponse({ data: [] });
  }) as typeof fetch;
  return calls;
}

describe('SalesReconciliationPage', () => {
  beforeEach(() => {
    configureApiClient({ baseUrl: 'http://sales-reconciliation.test/api' });
    setRuntimePermissions(['salesData.view', 'salesData.import', 'sales.view', 'quote.field.view', 'export.excel']);
    writeExcelFileMocks.writeExcelFile.mockClear();
    writeExcelFileMocks.toFile.mockClear();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    setRuntimePermissions([]);
  });

  it('filters monthly warehouse rows, freezes identity/actions, and creates a project inside the select menu', async () => {
    const calls = installFetch();
    const { container } = render(<SalesReconciliationPage />);

    expect(await screen.findByRole('heading', { name: '月度出库对账' })).toBeInTheDocument();
    expect(await screen.findByText('ORDER-1001')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /对账月份/ })).toBeInTheDocument();
    expect(container.querySelector('th[data-column-key="warehouseName"]')).toHaveAttribute('data-frozen', 'left');
    expect(container.querySelector('th[data-column-key="orderNo"]')).toHaveAttribute('data-frozen', 'left');
    expect(container.querySelector('th[data-column-key="amountStatus"]')).toHaveAttribute('data-frozen', 'right');
    expect(container.querySelector('th[data-column-key="remarkLabel"]')).toHaveAttribute('data-frozen', 'right');

    chooseSelectOption('仓库', '湖南仓');
    fireEvent.click(screen.getByRole('button', { name: '应用' }));
    await waitFor(() => expect(calls.some((call) => call.url.includes('warehouseId=WH-HN') && call.url.includes('dateFrom=') && call.url.includes('dateTo='))).toBe(true));

    expect(container.querySelector('th[data-column-key="sourceValue-0"]')).toHaveTextContent('原表 · 客服备注');
    expect(screen.getByText('保留原表备注')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('combobox', { name: '出库明细 SYSTEM-1001 / SUB-1001 / YMD-01 的对账项目' }));
    const createAction = screen.getByRole('button', { name: '新增对账项目' });
    expect(createAction.closest('.ds-select__footer')).toBeInTheDocument();
    fireEvent.click(createAction);
    fireEvent.change(screen.getByLabelText('新项目名称'), { target: { value: '退货' } });
    fireEvent.click(screen.getByRole('button', { name: '添加并选中' }));

    await waitFor(() => expect(calls.some((call) => call.method === 'POST' && call.url.endsWith('/outbound-dashboard/remark-options') && call.body?.includes('退货'))).toBe(true));
    await waitFor(() => expect(calls.some((call) => call.method === 'PATCH' && call.url.endsWith('/outbound-dashboard/lines/OBL-1/remark') && call.body?.includes('ORO-NEW'))).toBe(true));
    expect(await screen.findByRole('combobox', { name: '出库明细 SYSTEM-1001 / SUB-1001 / YMD-01 的对账项目' })).toHaveTextContent('退货');
    fireEvent.click(screen.getByRole('button', { name: '导出对账单' }));
    await waitFor(() => expect(calls.filter((call) => call.url.includes('/outbound-dashboard/lines/export')).length).toBe(1));
    await waitFor(() => expect(writeExcelFileMocks.toFile).toHaveBeenCalledWith(expect.stringContaining('月度出库对账')));
  });

  it('allows different rows to save concurrently without dropping the second change', async () => {
    let releaseFirstPatch: () => void = () => undefined;
    const firstLinePatchGate = new Promise<void>((resolve) => { releaseFirstPatch = resolve; });
    const calls = installFetch({ firstLinePatchGate });
    render(<SalesReconciliationPage />);

    expect(await screen.findByText('ORDER-1002')).toBeInTheDocument();
    chooseSelectOption('出库明细 SYSTEM-1001 / SUB-1001 / YMD-01 的对账项目', '待补证');
    await waitFor(() => expect(calls.some((call) => call.method === 'PATCH' && call.url.endsWith('/lines/OBL-1/remark'))).toBe(true));

    chooseSelectOption('出库明细 EXP-1002 的对账项目', '待补证');
    await waitFor(() => expect(calls.some((call) => call.method === 'PATCH' && call.url.endsWith('/lines/OBL-2/remark'))).toBe(true));

    releaseFirstPatch();
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: '出库明细 SYSTEM-1001 / SUB-1001 / YMD-01 的对账项目' })).toHaveTextContent('待补证');
      expect(screen.getByRole('combobox', { name: '出库明细 EXP-1002 的对账项目' })).toHaveTextContent('待补证');
    });
  });

  it('keeps client-side export behind the dedicated export permission', async () => {
    setRuntimePermissions(['salesData.view']);
    installFetch();
    render(<SalesReconciliationPage />);

    expect(await screen.findByText('ORDER-1001')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '导出对账单' })).not.toBeInTheDocument();
    expect(screen.getByText('当前账号可以查看对账明细，不能修改对账项目。')).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: '导入金额' })).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: '金额状态' })).not.toBeInTheDocument();
    expect(screen.queryByText('金额问题')).not.toBeInTheDocument();
  });
});
