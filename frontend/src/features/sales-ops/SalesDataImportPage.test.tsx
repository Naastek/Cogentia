import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { configureApiClient } from '../../api/client';
import { setRuntimePermissions } from '../../lib/permission';
import { getNotifications, resetNotificationsForTests } from '../../design-system';
import { SalesDataImportPage } from './SalesDataImportPage';

const originalFetch = globalThis.fetch;

describe('SalesDataImportPage', () => {
  beforeEach(() => {
    configureApiClient({ baseUrl: 'http://sales-data.test/api' });
    resetNotificationsForTests();
    globalThis.fetch = (async (input) => {
      const data = String(input).endsWith('/sales-data/reconciliation')
        ? []
        : String(input).endsWith('/sales-data/tasks')
          ? [
            {
              batchId: 'POI-HISTORY-01',
              taskType: 'platform_order',
              taskLabel: '平台订单',
              status: 'checked',
              sourceFilename: '源文件已隐藏',
              sourceMasked: true,
              settlementMonth: '2026-06',
              platform: '抖音',
              shopId: 'SHOP-1',
              shopName: '自营旗舰店',
              rowCount: 22,
              issueCount: 1,
              createdAt: '2026-07-11T09:00:00.000Z'
            },
            {
              batchId: 'OBI-HISTORY-01',
              taskType: 'warehouse_outbound',
              taskLabel: '仓库出库',
              status: 'confirmed',
              sourceFilename: '六月出库.xlsx',
              settlementMonth: '2026-06',
              warehouseName: '安徽滁州润佳仓',
              rowCount: 18,
              issueCount: 0,
              createdAt: '2026-07-11T08:00:00.000Z'
            },
            {
              batchId: 'OBI-REPLACED-01',
              taskType: 'warehouse_outbound',
              taskLabel: '仓库出库',
              status: 'replaced',
              sourceFilename: '五月出库.xlsx',
              settlementMonth: '2026-05',
              warehouseName: '安徽滁州润佳仓',
              rowCount: 16,
              issueCount: 0,
              createdAt: '2026-06-11T08:00:00.000Z'
            }
          ]
        : { platformOrders: 12, stagedOrders: 7, postedOrders: 5, blockingExceptions: 2 };
      return new Response(JSON.stringify({ data }), { headers: { 'Content-Type': 'application/json' }, status: 200 });
    }) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    setRuntimePermissions([]);
  });

  it('shows both sales-owned import flows and readiness counts to read-only users', async () => {
    setRuntimePermissions(['salesData.view']);

    render(<SalesDataImportPage />);

    expect(screen.getByRole('heading', { name: '销售数据导入中心' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '平台订单' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '仓库出库' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '历史导入' })).toBeInTheDocument();
    expect(await screen.findByText('六月出库.xlsx')).toBeInTheDocument();
    expect(screen.getByText('源文件已隐藏')).toBeInTheDocument();
    expect(screen.getByText('抖音 · 自营旗舰店')).toBeInTheDocument();
    expect(screen.getByText('22')).toBeInTheDocument();
    expect(screen.getAllByText('安徽滁州润佳仓')).toHaveLength(2);
    expect(screen.getByText('18')).toBeInTheDocument();
    expect(screen.getByText('已被月度新版本替换')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText('12')).toBeInTheDocument();
      expect(screen.getByText('7')).toBeInTheDocument();
      expect(screen.getByText('5')).toBeInTheDocument();
      expect(screen.getByText('2')).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: '开始平台订单导入' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '开始平台订单导入' })).toHaveAttribute('title', expect.stringContaining('只有查看权限'));
    expect(screen.queryByRole('button', { name: '开始仓库出库导入' })).not.toBeInTheDocument();
    expect(screen.queryByText('暂无历史导入')).not.toBeInTheDocument();
  });

  it('links sales-data importers to the dedicated outbound import entry', async () => {
    setRuntimePermissions(['salesData.view', 'salesData.import']);
    const navigations: string[] = [];
    const onNavigate = (event: Event) => navigations.push((event as CustomEvent<{ href: string }>).detail.href);
    window.addEventListener('rbos:navigate', onNavigate);

    render(<SalesDataImportPage />);

    expect(await screen.findByRole('button', { name: '开始平台订单导入' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: '前往独立出库导入' }));
    expect(navigations).toEqual(['/sales/volume?import=1']);
    window.removeEventListener('rbos:navigate', onNavigate);
  });

  it('checks a platform workbook with explicit scope and requires the latest clean server check before confirm', async () => {
    setRuntimePermissions(['salesData.view', 'salesData.import']);
    const calls: string[] = [];
    let platformConfirmed = false;
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      calls.push(`${init?.method ?? 'GET'} ${url}`);
      if (url.endsWith('/sales-data/reconciliation')) return new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      if (url.endsWith('/sales-data/tasks')) return new Response(JSON.stringify({ data: platformConfirmed ? [{
        batchId: 'POI-1', taskType: 'platform_order', taskLabel: '平台订单', status: 'confirmed', sourceFilename: '六月平台订单.xlsx',
        settlementMonth: '2026-06', platform: '抖音', shopId: 'SHOP-1', shopName: '自营旗舰店', rowCount: 1, issueCount: 0, createdAt: '2026-07-11T00:00:00Z'
      }] : [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      if (url.endsWith('/sales-data/readiness')) return new Response(JSON.stringify({ data: { platformOrders: 0, stagedOrders: 0, postedOrders: 0, blockingExceptions: 0 } }), { status: 200 });
      if (url.includes('/platform-order-import/check-file')) return new Response(JSON.stringify({ data: {
        batchId: 'POI-1', platform: '抖音', shopId: 'SHOP-1', settlementMonth: '2026-06', amountField: '买家实付', status: 'checked', canConfirm: true,
        rows: [{ rowNo: 2, orderNo: '1234567890123456789012345', paidDate: '2026-06-18', amountCents: 4240, refundReference: { status: '', amountText: '' }, changeType: 'addition', priorVersion: 0 }],
        issues: [], summary: { additions: 1, unchanged: 0, sourceChanges: 0, errors: 0 }, createdAt: '2026-07-11T00:00:00Z', createdBy: '王娇娇'
      } }), { status: 201, headers: { 'Content-Type': 'application/json' } });
      if (url.endsWith('/platform-order-import/POI-1/confirm')) {
        const confirmAttempts = calls.filter((call) => call.includes('/platform-order-import/POI-1/confirm')).length;
        if (confirmAttempts === 1) return new Response(JSON.stringify({ error: { code: 'PLATFORM_ORDER_IMPORT_STALE_CHECK', message: '来源数据已变化，请重新检查文件后再确认。' } }), { status: 409, headers: { 'Content-Type': 'application/json' } });
        platformConfirmed = true;
        return new Response(JSON.stringify({ data: { status: 'confirmed', batchId: 'POI-1' } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;

    render(<SalesDataImportPage futureWriteApis />);
    fireEvent.click(await screen.findByRole('button', { name: '开始平台订单导入' }));
    fireEvent.change(screen.getByLabelText('平台'), { target: { value: '抖音' } });
    fireEvent.change(screen.getByLabelText('店铺 ID'), { target: { value: 'SHOP-1' } });
    fireEvent.change(screen.getByLabelText('数据月份'), { target: { value: '2026-06' } });
    fireEvent.change(screen.getByLabelText('订单金额字段'), { target: { value: '买家实付' } });
    const file = new File(['xlsx'], '六月平台订单.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    fireEvent.change(screen.getByLabelText('平台订单文件'), { target: { files: [file] } });
    fireEvent.click(screen.getByRole('button', { name: '检查文件' }));

    expect(await screen.findByText('1234567890123456789012345')).toBeInTheDocument();
    expect(screen.getByText('新增 1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '确认导入' })).toBeEnabled();
    fireEvent.change(screen.getByLabelText('订单金额字段'), { target: { value: '订单应付金额' } });
    expect(screen.getByRole('button', { name: '确认导入' })).toBeDisabled();
    expect(screen.getByText('范围或文件已变化，请重新检查文件。')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('订单金额字段'), { target: { value: '买家实付' } });
    fireEvent.click(screen.getByRole('button', { name: '检查文件' }));
    fireEvent.click(await screen.findByRole('button', { name: '确认导入' }));
    await waitFor(() => expect(getNotifications().some((item) => item.message === '来源数据已变化，请重新检查文件后再确认。' && item.tone === 'error')).toBe(true));
    expect(screen.getByText('范围或文件已变化，请重新检查文件。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '确认导入' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '检查文件' }));
    fireEvent.click(await screen.findByRole('button', { name: '确认导入' }));
    await waitFor(() => expect(getNotifications().some((item) => item.message === '平台订单批次已确认。' && item.tone === 'success')).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: '返回导入' }));
    expect(await screen.findByRole('row', { name: /六月平台订单.xlsx.*抖音 · 自营旗舰店/ })).toBeInTheDocument();
    expect(screen.getByText('抖音 · 自营旗舰店')).toBeInTheDocument();
    expect(calls.some((call) => call.includes('amountField=%E4%B9%B0%E5%AE%B6%E5%AE%9E%E4%BB%98'))).toBe(true);
  });

  it('shows exact self-operated reconciliation amounts, package and warehouse counts, and server state without an ignore action', async () => {
    setRuntimePermissions(['salesData.view', 'salesData.import', 'quote.field.view']);
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/sales-data/readiness')) return new Response(JSON.stringify({ data: { platformOrders: 1, stagedOrders: 1, postedOrders: 0, blockingExceptions: 1 } }), { status: 200 });
      if (url.endsWith('/sales-data/tasks')) return new Response(JSON.stringify({ data: [] }), { status: 200 });
      if (url.endsWith('/sales-data/reconciliation')) return new Response(JSON.stringify({ data: [{
        id: 'SSO-1', platform: '抖音', shopId: 'SHOP-1', orderNo: 'ORDER-SHORT', version: 1,
        status: 'amount_short', platformAmountCents: 1000, warehouseAmountCents: 999, differenceCents: -1,
        packageCount: 2, warehouseCount: 2, packages: ['包裹 · ***P-A', '包裹 · ***P-B'], warehouses: ['安徽滁州润佳仓', '湖南郴州景发仓'],
        postedLineCount: 0, settlementMonth: '2026-06', updatedAt: '2026-07-11T00:00:00Z'
      }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      return new Response(JSON.stringify({ data: [] }), { status: 200 });
    }) as typeof fetch;

    render(<SalesDataImportPage futureWriteApis />);

    expect(await screen.findByRole('heading', { name: '自营订单精确对账' })).toBeInTheDocument();
    expect(screen.getByText('ORDER-SHORT')).toBeInTheDocument();
    expect(screen.getByText('金额少 1 分')).toBeInTheDocument();
    expect(screen.getByText('10.00')).toBeInTheDocument();
    expect(screen.getByText('9.99')).toBeInTheDocument();
    expect(screen.getAllByText('2')).toHaveLength(2);
    expect(screen.getByText('包裹 · ***P-A、包裹 · ***P-B')).toBeInTheDocument();
    expect(screen.getByText('安徽滁州润佳仓、湖南郴州景发仓')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /忽略差异/ })).not.toBeInTheDocument();
  });

  it('shows missing dealer shop, goods code, pricing date and only clears the row from a server recalculation response', async () => {
    setRuntimePermissions(['salesData.view', 'salesData.import']);
    const navigations: string[] = [];
    const onNavigate = (event: Event) => navigations.push((event as CustomEvent<{ href: string }>).detail.href);
    window.addEventListener('rbos:navigate', onNavigate);
    let recalculationCalls = 0;
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      if (url.endsWith('/sales-data/readiness')) return new Response(JSON.stringify({ data: { platformOrders: 0, stagedOrders: 1, postedOrders: 0, blockingExceptions: 1 } }), { status: 200 });
      if (url.endsWith('/sales-data/tasks')) return new Response(JSON.stringify({ data: [] }), { status: 200 });
      const missing = {
        id: 'SSO-DEALER', platform: '线下经销', shopId: 'SHOP-DEALER', shopName: '华东经销商', orderNo: 'ORDER-MISSING', version: 1,
        status: 'price_missing', platformAmountCents: null, warehouseAmountCents: 0, differenceCents: null, dealerRevenueCents: 1000,
        pricingDate: '2026-06-12', pricingDateSource: 'earliest_outbound_date',
        missingPrices: [{ salesUnitId: 'SU-2', salesUnitCode: 'SKU-002', pricingDate: '2026-06-12' }],
        packageCount: 1, warehouseCount: 1, packages: ['包裹 · ***0001'], warehouses: ['安徽滁州润佳仓'],
        postedLineCount: 0, settlementMonth: '2026-06', updatedAt: '2026-07-11T00:00:00Z'
      };
      if (url.endsWith('/sales-data/reconciliation') && (init?.method ?? 'GET') === 'GET') {
        return new Response(JSON.stringify({ data: [missing] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.endsWith('/sales-data/reconciliation/recalculate')) {
        recalculationCalls += 1;
        return new Response(JSON.stringify({ data: missing }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;

    render(<SalesDataImportPage futureWriteApis />);

    expect((await screen.findAllByText('经销商价格缺失')).length).toBeGreaterThan(0);
    expect(screen.getByText(/华东经销商 · 定价日/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '维护华东经销商的 SKU-002 价格' })).toHaveTextContent('SKU-002');
    expect(screen.getByText(/定价日 2026-06-12/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '维护华东经销商的 SKU-002 价格' }));
    expect(navigations).toEqual(['/sales/shops?shopId=SHOP-DEALER&panel=dealer-prices']);
    fireEvent.click(screen.getByRole('button', { name: '重新计算 ORDER-MISSING' }));
    await waitFor(() => expect(recalculationCalls).toBe(1));
    expect(screen.getAllByText('经销商价格缺失').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: '维护华东经销商的 SKU-002 价格' })).toHaveTextContent('SKU-002');
    window.removeEventListener('rbos:navigate', onNavigate);
  });

  it('shows package attribution and locked historical-source states from the server', async () => {
    setRuntimePermissions(['salesData.view']);
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/sales-data/readiness')) return new Response(JSON.stringify({ data: { platformOrders: 2, stagedOrders: 2, postedOrders: 1, blockingExceptions: 1 } }), { status: 200 });
      if (url.endsWith('/sales-data/tasks')) return new Response(JSON.stringify({ data: [] }), { status: 200 });
      if (url.endsWith('/sales-data/reconciliation')) return new Response(JSON.stringify({ data: [
        {
          id: 'SSO-ATTR', platform: '抖音', shopId: 'SHOP-1', orderNo: 'ORDER-ATTR', version: 1,
          status: 'amount_attribution_pending', platformAmountCents: null, warehouseAmountCents: null, differenceCents: null,
          packageCount: 1, warehouseCount: 1, packages: ['包裹 · ***0001'], warehouses: ['安徽滁州润佳仓'],
          postedLineCount: 0, settlementMonth: '2026-06', updatedAt: '2026-07-11T00:00:00Z'
        },
        {
          id: 'SSO-LOCKED', platform: '抖音', shopId: 'SHOP-1', orderNo: 'ORDER-LOCKED', version: 2,
          status: 'posted', historicalAdjustmentPending: true, platformAmountCents: null, warehouseAmountCents: null, differenceCents: null,
          packageCount: 1, warehouseCount: 1, packages: ['包裹 · ***0002'], warehouses: ['湖南郴州景发仓'],
          postedLineCount: 1, settlementMonth: '2026-06', updatedAt: '2026-07-11T00:00:00Z'
        },
        {
          id: 'HSA-FIRST', platform: '抖音', shopId: 'SHOP-1', orderNo: 'ORDER-FIRST-LOCKED', version: 0,
          status: 'historical_adjustment_pending', historicalAdjustmentPending: true, platformAmountCents: null, warehouseAmountCents: null, differenceCents: null,
          packageCount: 1, warehouseCount: 1, packages: ['包裹 · ***0003'], warehouses: ['安徽滁州润佳仓'],
          postedLineCount: 0, settlementMonth: '2026-06', updatedAt: '2026-07-11T00:00:00Z'
        }
      ] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      return new Response(JSON.stringify({ data: [] }), { status: 200 });
    }) as typeof fetch;

    render(<SalesDataImportPage />);

    expect(await screen.findByText('组合货品金额归属待处理')).toBeInTheDocument();
    expect(screen.getByText('已入账 · 历史来源调整待审核').closest('[data-status]')).toHaveAttribute('data-status', 'warning');
    expect(screen.getByText('历史来源调整待审核').closest('[data-status]')).toHaveAttribute('data-status', 'warning');
  });
});
