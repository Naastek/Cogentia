import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationProvider, resetNotificationsForTests } from '@ds';
import { clearApiGetCache, configureApiClient } from '../../api/client';
import { setRuntimePermissions } from '../../lib/permission';
import { SalesMonthlyStatsImportPage } from './SalesMonthlyStatsImportPage';
import { SalesMonthlyStatsPage } from './SalesMonthlyStatsPage';

const originalFetch = globalThis.fetch;
const originalCreateObjectURL = window.URL.createObjectURL;
const originalRevokeObjectURL = window.URL.revokeObjectURL;
const originalAnchorClick = HTMLAnchorElement.prototype.click;

function response(data: unknown, status = 200) {
  return new Response(JSON.stringify({ data }), { status, headers: { 'Content-Type': 'application/json' } });
}

const overview = {
  settlementMonth: '2026-07',
  locked: false,
  title: '26年7月销售提成',
  settlementCopy: '26年7月销售提成\n\n「陈君权」\n总销售额304856.6441\n投流费用扣除 pdd 补贴107,990.2\n总共计算提成部分196,866.4441',
  summary: {
    personCount: 1,
    totalQuantity: '2248',
    grossAmount: '304856.6441',
    feeNetAmount: '-107990.2',
    commissionAmount: '196866.4441'
  },
  people: [{
    id: 'SMSPN-1',
    settlementMonth: '2026-07',
    salespersonUserId: 'U-ECM-01',
    salespersonName: '陈君权',
    sourceFilename: '7月君权销量.xlsx',
    grossAmount: '304856.6441',
    totalQuantity: '2248',
    feeNetAmount: '-107990.2',
    commissionAmount: '196866.4441',
    hasRawFile: true,
    sheets: [
      { sheetName: '鹰嘴豆奶', lastRowNo: 3, quantity: '1500', amount: '106709.4063' },
      { sheetName: '鹰嘴豆奶试喝', lastRowNo: 3, quantity: '748', amount: '58305.8078' }
    ],
    fees: [{ id: 'SMSF-1', label: '投流费用扣除 pdd 补贴', amount: '107990.2', direction: 'subtract', note: '', sortOrder: 0 }],
    settlementBlock: '「陈君权」\n总销售额304856.6441'
  }]
};

const preview = {
  id: 'SMSP-1',
  settlementMonth: '2026-07',
  salespersonUserId: 'U-ECM-01',
  salespersonName: '陈君权',
  sourceFilename: '7月君权销量.xlsx',
  fingerprint: 'fp-1',
  sheets: [
    { sheetName: '鹰嘴豆奶', lastRowNo: 3, quantity: '1500', amount: '106709.4063' },
    { sheetName: '黑米奶', lastRowNo: 3, quantity: '748', amount: '58305.8078' }
  ],
  skippedSheets: [],
  totalQuantity: '2248',
  grossAmount: '165015.2141',
  existingPerson: null
};

describe('SalesMonthlyStatsPage', () => {
  beforeEach(() => {
    clearApiGetCache();
    configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
    setRuntimePermissions(['salesMonthlyStats.view', 'salesMonthlyStats.manage']);
    window.history.pushState({}, '', '/sales/monthly-stats?month=2026-07');
    window.URL.createObjectURL = vi.fn(() => 'blob:mock-blob-url');
    window.URL.revokeObjectURL = vi.fn();
    HTMLAnchorElement.prototype.click = vi.fn();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    window.URL.createObjectURL = originalCreateObjectURL;
    window.URL.revokeObjectURL = originalRevokeObjectURL;
    HTMLAnchorElement.prototype.click = originalAnchorClick;
    setRuntimePermissions([]);
    resetNotificationsForTests();
    clearApiGetCache();
  });

  it('shows monthly KPIs with total quantity, person details, fee adjustments, and settlement copy', async () => {
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.includes('/sales-monthly-stats?settlementMonth=2026-07')) return response(overview);
      throw new Error(`Unexpected request: ${url}`);
    }) as typeof fetch;

    render(<SalesMonthlyStatsPage />);

    expect(await screen.findByText('陈君权')).toBeInTheDocument();
    expect(screen.getAllByText(/304,856.6441/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/2,248/).length).toBeGreaterThan(0);
    expect(document.querySelector('.sales-monthly-stats__panel .ds-kpi-group')).toHaveClass('ds-kpi-group--flat');

    // 默认收起明细，点击展开后显示工作表明细与合并同类项
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /查看明细/ }));
    });
    expect(screen.getByText('鹰嘴豆奶')).toBeInTheDocument();
    expect(screen.getByText('鹰嘴豆奶试喝')).toBeInTheDocument();
    expect(screen.getByText('全部工作表合计')).toBeInTheDocument();

    // 切换到合并同类项模式
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /合并同类项/ }));
    });
    expect(screen.getByText('同类商品 / 规格合并')).toBeInTheDocument();
    expect(screen.getByText('包含工作表')).toBeInTheDocument();

    expect(screen.getByRole('button', { name: '导入销量附件' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '复制结算单' })).toBeInTheDocument();
    const detailHeading = screen.getByRole('heading', { name: '2026-07 销售明细' });
    expect(detailHeading.closest('.ds-section-header')?.querySelector('.ds-section-header__meta')).not.toBeInTheDocument();
    const settlementHeading = screen.getByRole('heading', { name: '结算单' });
    expect(detailHeading.compareDocumentPosition(settlementHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeGreaterThan(0);
  });

  it('keeps missing monthly KPI values empty instead of treating them as zero', async () => {
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.includes('/sales-monthly-stats?settlementMonth=2026-07')) return response({
        ...overview,
        summary: { ...overview.summary, grossAmount: null, totalQuantity: null, feeNetAmount: null, personCount: null },
        people: []
      });
      throw new Error(`Unexpected request: ${url}`);
    }) as typeof fetch;

    render(<SalesMonthlyStatsPage />);
    expect(await screen.findByText('当月销售总额')).toBeInTheDocument();
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(3);
    expect(screen.queryByText('¥0')).not.toBeInTheDocument();
  });

  it('supports temporary in-memory commission calculator that updates settlement copy without persistence', async () => {
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.includes('/sales-monthly-stats?settlementMonth=2026-07')) return response(overview);
      throw new Error(`Unexpected request: ${url}`);
    }) as typeof fetch;

    render(<SalesMonthlyStatsPage />);
    expect(await screen.findByText('陈君权')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '启用临时试算' }));
    });

    expect(screen.getByText('试算仅在当前页面有效，不会写入结算、审批或费用记录。')).toBeInTheDocument();

    // 点击预设 "设为 5%"
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '设为 5%' }));
    });

    // 预估提成即时更新 (196866.4441 * 5% = 9843.32)
    expect(screen.getByText(/预计提成: ¥9,843.32/)).toBeInTheDocument();
    expect(screen.getByText(/复制含提成结算单/)).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '清空试算' }));
    });
    expect(screen.queryByText(/预计提成: ¥9,843.32/)).not.toBeInTheDocument();
  });

  it('supports deleting a person record with confirmation dialog', async () => {
    let deletedPersonId: string | null = null;
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      if (url.includes('/sales-monthly-stats?settlementMonth=2026-07')) return response(overview);
      if (url.includes('/sales-monthly-stats/people/SMSPN-1') && init?.method === 'DELETE') {
        deletedPersonId = 'SMSPN-1';
        return response({
          ...overview,
          summary: { personCount: 0, totalQuantity: '0', grossAmount: '0', feeNetAmount: '0', commissionAmount: '0' },
          people: []
        });
      }
      throw new Error(`Unexpected request: ${url}`);
    }) as typeof fetch;

    render(<SalesMonthlyStatsPage />);
    expect(await screen.findByText('陈君权')).toBeInTheDocument();

    // 点击删除记录按钮
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '删除记录' }));
    });

    // 确认弹窗出现
    expect(screen.getByText(/确定要删除【陈君权】在 2026-07 的销售月度统计记录吗/)).toBeInTheDocument();

    // 点击确认删除
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '确认删除' }));
    });

    await waitFor(() => expect(deletedPersonId).toBe('SMSPN-1'));
  });

  it('provides single person and monthly overview XLSX download buttons and fee attachment uploader', async () => {
    const fetchedUrls: string[] = [];
    globalThis.fetch = (async (input) => {
      const url = String(input);
      fetchedUrls.push(url);
      if (url.includes('/sales-monthly-stats?settlementMonth=2026-07')) return response(overview);
      if (url.includes('/source-file')) return new Response(new Blob(['fake-excel']), { status: 200 });
      throw new Error(`Unexpected request: ${url}`);
    }) as typeof fetch;

    render(<SalesMonthlyStatsPage />);
    expect(await screen.findByText('陈君权')).toBeInTheDocument();

    // 顶部全月汇总导出按钮存在
    expect(screen.getByRole('button', { name: '导出全月汇总 (XLSX)' })).toBeInTheDocument();

    // 具备源文件的单人卡片显示下载源 XLSX 附件按钮
    const downloadBtn = screen.getByRole('button', { name: /下载.*源 XLSX 附件/ });
    expect(downloadBtn).toBeInTheDocument();

    // 点击下载触发 source-file 请求
    await act(async () => {
      fireEvent.click(downloadBtn);
    });
    expect(fetchedUrls.some((u) => u.includes('/source-file'))).toBe(true);

    // 展开明细查看费用图片凭证控件
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /查看明细/ }));
    });

    // 费用凭证上传控件存在
    expect(screen.getByRole('button', { name: '上传凭证图片' })).toBeInTheDocument();
  });
});

describe('SalesMonthlyStatsImportPage', () => {
  beforeEach(() => {
    clearApiGetCache();
    configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
    setRuntimePermissions(['salesMonthlyStats.view', 'salesMonthlyStats.manage']);
    window.history.pushState({}, '', '/sales/monthly-stats/import?month=2026-07&salespersonUserId=U-ECM-01');
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    setRuntimePermissions([]);
    resetNotificationsForTests();
    clearApiGetCache();
  });

  it('uses a design-system file button, auto-checks after selection, and shows an order-like sheet list', async () => {
    const previewPosts: Array<{ url: string; contentType: string }> = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      if (url.endsWith('/sales-monthly-stats/salespeople')) {
        return response([{ id: 'U-ECM-01', name: '陈君权', roleId: 'ecommerce_manager', roleLabel: '电商经理' }]);
      }
      if (url.includes('/sales-monthly-stats/previews') && !url.includes('/confirm')) {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        previewPosts.push({ url, contentType: headers['Content-Type'] ?? headers['content-type'] ?? '' });
        return response(preview, 201);
      }
      throw new Error(`Unexpected request: ${url}`);
    }) as typeof fetch;

    window.history.pushState({}, '', '/sales-monthly-stats/import?settlementMonth=2026-07&salespersonUserId=U-ECM-01');
    render(
      <NotificationProvider>
        <SalesMonthlyStatsImportPage />
      </NotificationProvider>
    );

    const filePickerButton = await screen.findByRole('button', { name: '销量附件' });
    expect(filePickerButton).toHaveAccessibleDescription('支持 .xlsx，选择后自动核对。');
    expect(screen.queryByRole('button', { name: '核对附件' })).not.toBeInTheDocument();
    const fileInput = screen.getByLabelText('销量附件文件');
    expect(fileInput).not.toBeVisible();

    await act(async () => {
      fireEvent.change(fileInput, {
        target: { files: [new File([new Uint8Array([80, 75])], '7月君权销量.xlsx', { type: 'application/zip' })] }
      });
    });

    expect(await screen.findByRole('heading', { name: '陈君权 核对清单' })).toBeInTheDocument();
    expect(screen.getByText('鹰嘴豆奶')).toBeInTheDocument();
    expect(screen.getAllByText(/106,?709.4063/).length).toBeGreaterThan(0);
    expect(screen.getByText('黑米奶')).toBeInTheDocument();
    expect(screen.getByText('全部工作表合计')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '确认纳入' })).toBeEnabled();
    expect(previewPosts).toHaveLength(1);
    expect(previewPosts[0]?.contentType).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  });

  it('returns to the originating monthly overview query and keeps the selected month', async () => {
    globalThis.fetch = (async (input) => {
      if (String(input).endsWith('/sales-monthly-stats/salespeople')) {
        return response([{ id: 'U-ECM-01', name: '陈君权', roleId: 'ecommerce_manager', roleLabel: '电商经理' }]);
      }
      throw new Error(`Unexpected request: ${String(input)}`);
    }) as typeof fetch;
    window.history.replaceState({ __cogentiaReturnPath: '/sales/monthly-stats?month=2026-06&scope=mine' }, '', '/sales/monthly-stats/import?month=2026-07');
    let href = '';
    const listener = (event: Event) => { href = String((event as CustomEvent<{ href: string }>).detail.href); };
    window.addEventListener('rbos:navigate', listener);
    render(<SalesMonthlyStatsImportPage />);

    await act(async () => { await Promise.resolve(); });
    fireEvent.click(screen.getByRole('button', { name: '返回总览' }));

    expect(href).toBe('/sales/monthly-stats?month=2026-07&scope=mine');
    window.removeEventListener('rbos:navigate', listener);
  });
});
