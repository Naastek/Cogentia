import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureApiClient } from '../../api/client';
import { TablePreferenceProvider, type TablePreferenceAdapter } from '@ds';
import { setRuntimePermissions, setRuntimeUser } from '../../lib/permission';
import { SalesReconciliationPage } from './SalesReconciliationPage';

const originalFetch = globalThis.fetch;
const originalCreateObjectUrl = URL.createObjectURL;
const originalRevokeObjectUrl = URL.revokeObjectURL;
const originalAnchorClick = HTMLAnchorElement.prototype.click;

type RequestCall = { method: string; url: string; body?: string };

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function workbookResponse() {
  return new Response(new Uint8Array([0x50, 0x4b, 0x03, 0x04]), {
    status: 200,
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': "attachment; filename*=UTF-8''%E6%9C%88%E5%BA%A6%E5%87%BA%E5%BA%93%E5%AF%B9%E8%B4%A6_2026-08.xlsx"
    }
  });
}

function chooseSelectOption(label: string, option: string) {
  fireEvent.click(screen.getByRole('combobox', { name: label }));
  fireEvent.click(screen.getByRole('option', { name: option }));
}

function installFetch({
  firstLinePatchGate,
  locked = false,
  missingAmount = false,
  currentDamagedRule = 'keep_source'
}: {
  firstLinePatchGate?: Promise<void>;
  locked?: boolean;
  missingAmount?: boolean;
  currentDamagedRule?: 'keep_source' | 'zero';
} = {}) {
  const calls: RequestCall[] = [];
  globalThis.fetch = vi.fn(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? init.body : undefined;
    calls.push({ method, url, body });
    const parsed = new URL(url);

    if (parsed.pathname.endsWith('/reconciliation/filters')) {
      return jsonResponse({ data: {
        warehouses: [{ id: 'WH-HN', name: '湖南仓' }],
        shops: [{ id: 'SHOP-1', name: '旗舰店', platform: '天猫' }],
        products: [],
        salesUnits: [{ id: 'SU-1', name: '山药米饮' }]
      } });
    }
    if (parsed.pathname.endsWith('/outbound-dashboard/remark-options') && method === 'GET') {
      return jsonResponse({ data: [
        { id: 'ORO-DAMAGED', label: '破损', amountRule: currentDamagedRule, allowAmountOverride: false, createdBy: '管理员', createdAt: '2026-08-01T00:00:00Z', updatedAt: '2026-08-01T00:00:00Z' },
        { id: 'ORO-PROOF', label: '待补证', amountRule: 'keep_source', allowAmountOverride: false, createdBy: '管理员', createdAt: '2026-08-01T00:00:00Z', updatedAt: '2026-08-01T00:00:00Z' }
      ] });
    }
    if (parsed.pathname.endsWith('/outbound-dashboard/remark-options') && method === 'POST') {
      const input = JSON.parse(body ?? '{}');
      return jsonResponse({ data: { id: 'ORO-NEW', ...input, createdBy: '管理员', createdAt: '2026-08-11T00:00:00Z', updatedAt: '2026-08-11T00:00:00Z' } });
    }
    const optionPatchMatch = parsed.pathname.match(/\/outbound-dashboard\/remark-options\/(ORO-[A-Z]+)$/);
    if (optionPatchMatch && method === 'PATCH') {
      const input = JSON.parse(body ?? '{}');
      if (input.amountRule !== 'keep_source' && !input.confirmActiveDraftRecalculation) {
        return jsonResponse({ error: { code: 'OUTBOUND_RECONCILIATION_PROJECT_CHANGE_CONFIRMATION_REQUIRED', message: '需要确认',
          details: { automatic_line_count: 2, manual_line_count: 1 } } }, 409);
      }
      return jsonResponse({ data: { id: optionPatchMatch[1], ...input, createdBy: '管理员', createdAt: '2026-08-01T00:00:00Z', updatedAt: '2026-08-11T00:00:00Z' } });
    }
    if (parsed.pathname.endsWith('/outbound-dashboard/reconciliation-summary')) {
      return jsonResponse({ data: { totalRows: 2, importedAmountCents: 29700, reconciledAmountCents: 29700, differenceCents: 0, unresolvedAmountRows: 0,
        involvedOrderCount: 2, reconciledOrderCount: 2, pendingOrderCount: 0, statisticsSource: locked ? 'locked' : 'draft' } });
    }
    const remarkLineMatch = parsed.pathname.match(/\/outbound-dashboard\/lines\/(OBL-\d+)\/remark$/);
    if (remarkLineMatch && method === 'PATCH') {
      const lineId = remarkLineMatch[1];
      if (lineId === 'OBL-1' && firstLinePatchGate) await firstLinePatchGate;
      const payload = JSON.parse(body ?? '{}');
      const optionId = payload.optionId;
      const importedAllocationCents = lineId === 'OBL-1' ? 19800 : 9900;
      const amountRule = optionId === 'ORO-NEW' ? 'manual_refund' : 'keep_source';
      const reconciledAmountCents = amountRule === 'manual_refund'
        ? importedAllocationCents - payload.amountInputCents
        : importedAllocationCents;
      return jsonResponse({ data: {
        lineId,
        remarkOptionId: optionId,
        remarkLabel: optionId === 'ORO-NEW' ? '退货' : optionId === 'ORO-PROOF' ? '待补证' : '破损',
        amountRule,
        importedAllocationCents,
        amountInputCents: payload.amountInputCents,
        reconciledAmountCents,
        reconciliationDifferenceCents: reconciledAmountCents - importedAllocationCents,
        amountIsManual: amountRule === 'manual_refund',
        remarkUpdatedBy: '管理员',
        remarkUpdatedAt: '2026-08-11T08:30:00Z'
      } });
    }
    if (parsed.pathname.endsWith('/outbound-dashboard/lines/export')) return workbookResponse();
    if (parsed.pathname.endsWith('/reconciliation/lines')) {
      return jsonResponse({
        data: [{
          id: 'OBL-1', batchId: 'OBI-1', sourceFilename: '2026-08-湖南仓-本地验收-超长来源文件名称-用于验证省略号与悬停完整提示.xlsx', warehouseId: 'WH-HN', warehouseName: '湖南仓',
          shopId: 'SHOP-1', shopName: '旗舰店', shopPlatform: '天猫', salesUnitId: 'SU-1', salesUnitCode: 'YMD-01', salesUnitName: '山药米饮',
          sourceSkuCode: 'YMD-01', sourceProductName: '山药米饮', quantity: 2, outboundDate: '2026-08-05', paidDate: '2026-08-04',
          systemOrderNo: 'SYSTEM-1001', sourceSubOrderNo: 'SUB-1001', sourceValues: { '客服备注': '保留原表备注', '收件人电话': '13800000000' },
          orderNo: 'ORDER-1001', expressNo: 'EXP-1001', remarkOptionId: 'ORO-DAMAGED', remarkLabel: '破损', remarkUpdatedBy: '管理员',
          remarkUpdatedAt: '2026-08-06T08:00:00Z', amountCents: missingAmount ? undefined : 19800, importedAllocationCents: missingAmount ? undefined : 19800, reconciledAmountCents: missingAmount ? undefined : 19800, reconciliationDifferenceCents: missingAmount ? undefined : 0, amountRule: 'keep_source', amountStatus: missingAmount ? 'missing' : 'package_shared',
          amountGroupId: 'OAG-PACKAGE', amountGroupPeers: [
            { id: 'OBL-1', salesUnitCode: 'YMD-01', salesUnitName: '山药米饮', quantity: 2, importedAllocationCents: 19800 },
            { id: 'OBL-3', salesUnitCode: 'YMD-02', salesUnitName: '赠品杯', quantity: 1, importedAllocationCents: 0 }
          ]
        }, {
          id: 'OBL-2', batchId: 'OBI-1', sourceFilename: '8月湖南仓.xlsx', warehouseId: 'WH-HN', warehouseName: '湖南仓',
          shopId: 'SHOP-1', shopName: '旗舰店', shopPlatform: '天猫', salesUnitId: 'SU-1', salesUnitCode: 'YMD-01', salesUnitName: '山药米饮',
          sourceSkuCode: 'YMD-01', sourceProductName: '山药米饮', quantity: 1, outboundDate: '2026-08-06', paidDate: '2026-08-05',
          orderNo: 'ORDER-1002', expressNo: 'EXP-1002', amountCents: 9900, importedAllocationCents: 9900, reconciledAmountCents: 9900, reconciliationDifferenceCents: 0, amountRule: 'keep_source', amountStatus: 'included'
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
    setRuntimePermissions(['reconciliation.view', 'reconciliation.amount.field.view', 'reconciliation.source.field.view', 'reconciliation.edit', 'reconciliation.settings.manage', 'reconciliation.export']);
    URL.createObjectURL = vi.fn(() => 'blob:monthly-reconciliation');
    URL.revokeObjectURL = vi.fn();
    HTMLAnchorElement.prototype.click = vi.fn();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    URL.createObjectURL = originalCreateObjectUrl;
    URL.revokeObjectURL = originalRevokeObjectUrl;
    HTMLAnchorElement.prototype.click = originalAnchorClick;
    setRuntimePermissions([]);
    setRuntimeUser(undefined);
  });

  it('filters monthly rows, configures a refund project, saves a positive refund amount, and exports the statement', async () => {
    const calls = installFetch();
    const { container } = render(<SalesReconciliationPage />);

    expect(await screen.findByRole('heading', { name: '月度出库对账' })).toBeInTheDocument();
    expect(await screen.findByText('ORDER-1001')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /对账月份/ })).toBeInTheDocument();
    expect(screen.getByText('实时草稿统计')).toBeInTheDocument();
    const statisticsHelp = screen.getByRole('button', { name: '统计口径' });
    fireEvent.mouseEnter(statisticsHelp);
    expect(document.getElementById(statisticsHelp.getAttribute('aria-describedby') ?? '')).toHaveTextContent('金额与订单统计会随每次对账操作实时更新。');
    fireEvent.mouseLeave(statisticsHelp);
    expect(container.querySelector('.ds-filter-bar__header')).toBeNull();
    expect(screen.getByRole('button', { name: '对账项目设置' })).toBeInTheDocument();
    expect(container.querySelector('th[data-column-key="warehouseName"]')).toHaveAttribute('data-frozen', 'left');
    expect(container.querySelector('th[data-column-key="orderNo"]')).toHaveAttribute('data-frozen', 'left');
    expect(container.querySelector('th[data-column-key="remarkLabel"]')).toHaveAttribute('data-frozen', 'right');
    expect(container.querySelector('th[data-column-key="reconciledAmountCents"]')).toHaveAttribute('data-frozen', 'right');
    expect(container.querySelector('.sales-reconciliation__amount-hint')).toBeNull();
    const automaticAmountHelp = screen.getAllByRole('button', { name: '对账金额计算说明' })[0]!;
    fireEvent.mouseEnter(automaticAmountHelp);
    const automaticAmountTooltip = document.getElementById(automaticAmountHelp.getAttribute('aria-describedby') ?? '');
    expect(automaticAmountTooltip).toHaveTextContent('使用导入金额：导入分配金额 198.00 元，对账金额 = 198.00 元。');
    expect(automaticAmountTooltip).toHaveClass('ds-info-tooltip__content--visible');
    fireEvent.mouseLeave(automaticAmountHelp);

    chooseSelectOption('仓库', '湖南仓');
    await waitFor(() => expect(calls.some((call) => call.url.includes('warehouseId=WH-HN') && call.url.includes('dateFrom=') && call.url.includes('dateTo='))).toBe(true));

    expect(container.querySelector('th[data-column-key^="sourceValue-"]')).toHaveTextContent('原表 · 客服备注');
    expect(screen.getByText('保留原表备注')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '对账项目设置' }));
    expect(await screen.findByRole('dialog', { name: '对账项目设置' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('新项目名称'), { target: { value: '退货' } });
    chooseSelectOption('新项目金额处理方式', '填写退款金额');
    fireEvent.click(screen.getByRole('button', { name: '新增项目' }));

    await waitFor(() => expect(calls.some((call) => call.method === 'POST' && call.url.endsWith('/outbound-dashboard/remark-options') && call.body?.includes('manual_refund'))).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    chooseSelectOption('出库明细 SYSTEM-1001 / SUB-1001 / YMD-01 的对账项目', '退货');
    const refundInput = screen.getByLabelText('出库明细 SYSTEM-1001 的退款金额');
    expect(refundInput).toHaveValue('');
    fireEvent.change(refundInput, { target: { value: '20.00' } });
    fireEvent.click(screen.getByRole('button', { name: '保存出库明细 SYSTEM-1001 的对账' }));
    await waitFor(() => expect(calls.some((call) => call.method === 'PATCH' && call.url.endsWith('/outbound-dashboard/lines/OBL-1/remark') && call.body?.includes('"amountInputCents":2000'))).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: '导出对账单' }));
    await waitFor(() => expect(calls.filter((call) => call.url.includes('/outbound-dashboard/lines/export')).length).toBe(1));
    await waitFor(() => expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledTimes(1));
    expect(URL.createObjectURL).toHaveBeenCalledWith(expect.any(Blob));
    expect(document.querySelector('a[download="月度出库对账_2026-08.xlsx"]')).toBeNull();
  });

  it('keeps original-table search as a draft until search is submitted while dropdown filters apply immediately', async () => {
    const calls = installFetch();
    render(<SalesReconciliationPage />);

    expect(await screen.findByText('ORDER-1001')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('搜索原表内容'), { target: { value: '保留原表备注' } });
    expect(calls.some((call) => call.url.includes('/reconciliation/lines') && call.url.includes('search='))).toBe(false);

    chooseSelectOption('店铺', '旗舰店 · 天猫');
    await waitFor(() => expect(calls.some((call) => call.url.includes('/reconciliation/lines') && call.url.includes('shopId=SHOP-1'))).toBe(true));
    expect(calls.some((call) => call.url.includes('/reconciliation/lines') && call.url.includes('search=%E4%BF%9D%E7%95%99'))).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: '搜索' }));
    await waitFor(() => expect(calls.some((call) => call.url.includes('/reconciliation/lines') && call.url.includes('search=%E4%BF%9D%E7%95%99'))).toBe(true));
    expect(screen.queryByRole('button', { name: '应用' })).not.toBeInTheDocument();
  });

  it('preserves an edited applied search through dropdown changes and can clear it', async () => {
    const originalUrl = window.location.href;
    const seededUrl = new URL(originalUrl);
    seededUrl.search = '?search=%E6%97%A7%E5%85%B3%E9%94%AE%E8%AF%8D';
    window.history.replaceState({}, '', `${seededUrl.pathname}${seededUrl.search}`);
    const calls = installFetch();

    try {
      render(<SalesReconciliationPage />);
      expect(await screen.findByText('ORDER-1001')).toBeInTheDocument();
      const search = screen.getByLabelText('搜索原表内容');
      expect(search).toHaveValue('旧关键词');

      fireEvent.change(search, { target: { value: '新关键词' } });
      chooseSelectOption('仓库', '湖南仓');
      await waitFor(() => expect(calls.some((call) => call.url.includes('warehouseId=WH-HN'))).toBe(true));
      expect(search).toHaveValue('新关键词');

      fireEvent.click(screen.getByRole('button', { name: '搜索' }));
      await waitFor(() => {
        const latest = [...calls].reverse().find((call) => call.url.includes('/reconciliation/lines'));
        expect(new URL(latest?.url ?? 'http://sales-reconciliation.test/api/reconciliation/lines').searchParams.get('search')).toBe('新关键词');
      });

      fireEvent.change(search, { target: { value: '' } });
      fireEvent.click(screen.getByRole('button', { name: '搜索' }));
      await waitFor(() => {
        const latest = [...calls].reverse().find((call) => call.url.includes('/reconciliation/lines'));
        expect(new URL(latest?.url ?? 'http://sales-reconciliation.test/api/reconciliation/lines').searchParams.has('search')).toBe(false);
      });
    } finally {
      window.history.replaceState({}, '', originalUrl);
    }
  });

  it('preserves historical amount explanations while allowing reconciliation edits', async () => {
    const calls = installFetch({ currentDamagedRule: 'zero', locked: true });
    render(<SalesReconciliationPage />);

    expect(await screen.findByText('ORDER-1001')).toBeInTheDocument();
    expect(screen.getByText('历史月结统计')).toBeInTheDocument();
    expect(screen.queryByText('实时草稿统计')).not.toBeInTheDocument();
    const help = screen.getAllByRole('button', { name: '对账金额计算说明' })[0]!;
    fireEvent.mouseEnter(help);
    expect(document.getElementById(help.getAttribute('aria-describedby') ?? '')).toHaveTextContent('使用导入金额：导入分配金额 198.00 元，对账金额 = 198.00 元。当前展示历史月结快照的计算口径。');
    expect(screen.getByRole('combobox', { name: '出库明细 SYSTEM-1001 / SUB-1001 / YMD-01 的对账项目' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '保存出库明细 SYSTEM-1001 的对账' })).toBeDisabled();
    chooseSelectOption('出库明细 SYSTEM-1001 / SUB-1001 / YMD-01 的对账项目', '待补证');
    expect(screen.getByRole('button', { name: '保存出库明细 SYSTEM-1001 的对账' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: '保存出库明细 SYSTEM-1001 的对账' }));
    await waitFor(() => expect(calls.some((call) => call.method === 'PATCH' && call.url.endsWith('/lines/OBL-1/remark'))).toBe(true));
  });

  it('keeps missing imported amounts pending instead of displaying a fabricated zero formula', async () => {
    installFetch({ missingAmount: true });
    render(<SalesReconciliationPage />);

    expect(await screen.findByText('ORDER-1001')).toBeInTheDocument();
    const help = screen.getAllByRole('button', { name: '对账金额计算说明' })[0]!;
    fireEvent.mouseEnter(help);
    expect(document.getElementById(help.getAttribute('aria-describedby') ?? '')).toHaveTextContent('缺少导入金额：当前无法按“使用导入金额”计算，对账金额待确认。');
  });

  it('keeps compact reconciliation tables within the shared desktop control contract', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/features/sales-ops/SalesReconciliationPage.css'), 'utf8');
    expect(css).not.toMatch(/\.sales-reconciliation-page \.ds-table-density-compact\s*\{[^}]*--control-height:\s*30px;/s);
  });

  it('uses one-line ellipsis on hover-capable screens and restores wrapping without hover', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/design-system/components/TruncatedText/TruncatedText.css'), 'utf8');
    expect(css).toMatch(/\.ds-truncated-text\s*\{[^}]*overflow:\s*hidden;[^}]*text-overflow:\s*ellipsis;[^}]*white-space:\s*nowrap;/s);
    expect(css).toMatch(/@media \(hover:\s*none\)\s*\{[^}]*\.ds-truncated-text\s*\{[^}]*overflow:\s*visible;[^}]*white-space:\s*normal;/s);
  });

  it('keeps long reconciliation facts on one line and exposes the full value on hover and focus', async () => {
    const scrollWidthDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollWidth');
    const clientWidthDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    Object.defineProperty(HTMLElement.prototype, 'scrollWidth', {
      configurable: true,
      get() { return this.classList.contains('ds-truncated-text') ? 320 : 0; }
    });
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get() { return this.classList.contains('ds-truncated-text') ? 120 : 0; }
    });

    try {
      installFetch();
      render(<SalesReconciliationPage />);

      const orderNumber = await screen.findByText('ORDER-1001');
      expect(orderNumber).toHaveClass('ds-truncated-text');
      expect(orderNumber).toHaveAttribute('tabindex', '0');
      expect(orderNumber.closest('table')).toHaveClass('ds-table--fixed-layout');
      const sourceFilenameColumn = document.querySelector('col[data-column-key="sourceFilename"]') as HTMLTableColElement | null;
      expect(Number.parseFloat(sourceFilenameColumn?.style.width ?? '')).toBeLessThanOrEqual(280);

      fireEvent.mouseEnter(orderNumber);
      await waitFor(() => expect(orderNumber).toHaveAttribute('aria-describedby'));
      expect(document.getElementById(orderNumber.getAttribute('aria-describedby') ?? '')).toHaveTextContent('ORDER-1001');

      fireEvent.mouseLeave(orderNumber);
      fireEvent.focus(orderNumber);
      await waitFor(() => expect(orderNumber).toHaveAttribute('aria-describedby'));
      expect(document.getElementById(orderNumber.getAttribute('aria-describedby') ?? '')).toHaveTextContent('ORDER-1001');
    } finally {
      if (scrollWidthDescriptor) Object.defineProperty(HTMLElement.prototype, 'scrollWidth', scrollWidthDescriptor);
      else Reflect.deleteProperty(HTMLElement.prototype, 'scrollWidth');
      if (clientWidthDescriptor) Object.defineProperty(HTMLElement.prototype, 'clientWidth', clientWidthDescriptor);
      else Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
    }
  });

  it('allows different rows to save concurrently without dropping the second change', async () => {
    let releaseFirstPatch: () => void = () => undefined;
    const firstLinePatchGate = new Promise<void>((resolve) => { releaseFirstPatch = resolve; });
    const calls = installFetch({ firstLinePatchGate });
    render(<SalesReconciliationPage />);

    expect(await screen.findByText('ORDER-1002')).toBeInTheDocument();
    chooseSelectOption('出库明细 SYSTEM-1001 / SUB-1001 / YMD-01 的对账项目', '待补证');
    fireEvent.click(screen.getByRole('button', { name: '保存出库明细 SYSTEM-1001 的对账' }));
    await waitFor(() => expect(calls.some((call) => call.method === 'PATCH' && call.url.endsWith('/lines/OBL-1/remark'))).toBe(true));

    chooseSelectOption('出库明细 EXP-1002 的对账项目', '待补证');
    fireEvent.click(screen.getByRole('button', { name: '保存出库明细 ORDER-1002 的对账' }));
    await waitFor(() => expect(calls.some((call) => call.method === 'PATCH' && call.url.endsWith('/lines/OBL-2/remark'))).toBe(true));

    releaseFirstPatch();
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: '出库明细 SYSTEM-1001 / SUB-1001 / YMD-01 的对账项目' })).toHaveTextContent('待补证');
      expect(screen.getByRole('combobox', { name: '出库明细 EXP-1002 的对账项目' })).toHaveTextContent('待补证');
    });
  });

  it('confirms active draft recalculation while explaining manual and locked rows', async () => {
    const calls = installFetch();
    render(<SalesReconciliationPage />);

    expect(await screen.findByText('ORDER-1001')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '对账项目设置' }));
    chooseSelectOption('破损 金额处理方式', '金额归零');
    expect(screen.getByText('该行对账金额自动归 0。')).toBeInTheDocument();
    expect(screen.getByText('未保存')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: '保存修改' })[0]!);

    expect(await screen.findByRole('dialog', { name: '确认更新活跃月份的对账规则？' })).toHaveTextContent('将重算 2 行自动金额；1 行人工金额保持不变。历史月结快照保留。');
    fireEvent.click(screen.getByRole('button', { name: '应用新规则并重算' }));
    await waitFor(() => expect(calls.some((call) => call.method === 'PATCH'
      && call.url.endsWith('/outbound-dashboard/remark-options/ORO-DAMAGED')
      && call.body?.includes('confirmActiveDraftRecalculation'))).toBe(true));
  });

  it('offers only the four business amount rules and explains actual receipt input', async () => {
    installFetch();
    render(<SalesReconciliationPage />);

    expect(await screen.findByText('ORDER-1001')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '对账项目设置' }));
    fireEvent.click(screen.getByRole('combobox', { name: '破损 金额处理方式' }));
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      '使用导入金额（默认）', '填写实际收款', '填写退款金额', '金额归零'
    ]);
    fireEvent.click(screen.getByRole('option', { name: '填写实际收款' }));

    expect(screen.getByText('逐笔填写最终实际收到的金额。')).toBeInTheDocument();
    expect(screen.queryByText('自动金额可调整')).not.toBeInTheDocument();
  });

  it('removes package split controls while retaining the historical allocated amount', async () => {
    installFetch();
    render(<SalesReconciliationPage />);

    expect(await screen.findByText('ORDER-1001')).toBeInTheDocument();
    expect(screen.getByText('包裹金额按行分配')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '拆分包裹金额' })).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: '拆分包裹金额' })).not.toBeInTheDocument();
  });

  it('keeps client-side export behind the dedicated export permission', async () => {
    setRuntimePermissions(['reconciliation.view']);
    installFetch();
    render(<SalesReconciliationPage />);

    expect(await screen.findByText('ORDER-1001')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '导出对账单' })).not.toBeInTheDocument();
    expect(screen.getByText('当前账号可以查看对账明细，不能修改对账项目或对账金额。')).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: '导入分配金额' })).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: '金额状态' })).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: '原表 · 客服备注' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('搜索单号或货品')).toBeInTheDocument();
    expect(screen.queryByText('金额问题')).not.toBeInTheDocument();
  });

  it('applies an amount-review task view to the real server filters without overwriting the saved personal layout', async () => {
    const calls = installFetch();
    const save = vi.fn(async (_tableKey: string, value: unknown) => value as never);
    const adapter: TablePreferenceAdapter = {
      load: async () => ({ columnOrder: ['sourceFilename', 'orderNo'], hiddenColumnKeys: [], sorts: [] }),
      reset: async () => null,
      save,
      listViews: async () => ({ views: [], preferredViewId: null, preferredSource: 'legacy' })
    };
    setRuntimeUser({ id: 'reconciliation-operator', name: '对账专员', label: '对账专员', roleId: 'operator', source: 'real', permissions: ['reconciliation.view', 'reconciliation.amount.field.view', 'reconciliation.source.field.view', 'reconciliation.edit'] });

    render(<TablePreferenceProvider adapter={adapter}><SalesReconciliationPage /></TablePreferenceProvider>);

    fireEvent.click(await screen.findByRole('combobox', { name: '选择表格视图' }));
    fireEvent.click(screen.getByRole('option', { name: /金额待处理 · 内置/ }));
    await waitFor(() => expect(calls.some((call) => call.url.includes('amountIssue=any'))).toBe(true));
    expect(screen.getByRole('columnheader', { name: /金额状态/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '订单号筛选' })).not.toBeInTheDocument();
    expect(save).not.toHaveBeenCalled();
  });
});
