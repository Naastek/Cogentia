import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationProvider, resetNotificationsForTests } from '@ds';
import { clearApiGetCache, configureApiClient } from '../../api/client';
import { setRuntimePermissions } from '../../lib/permission';
import { SalesMonthlyStatsImportPage } from './SalesMonthlyStatsImportPage';
import { SalesMonthlyStatsPage } from './SalesMonthlyStatsPage';

const originalFetch = globalThis.fetch;
const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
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
  settlementCopy: '26年7月销售提成\n\n「陈君权」\n总销售额304856.64\n减：投流费用扣除 pdd 补贴107,990.20\n总共计算提成部分196,866.44',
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
    settlementBlock: '「陈君权」\n总销售额304856.64\n减：投流费用扣除 pdd 补贴107,990.20\n总共计算提成部分196,866.44'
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
    if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard);
    else Reflect.deleteProperty(navigator, 'clipboard');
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
    expect(screen.getAllByText(/304,856.64/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/2,248/).length).toBeGreaterThan(0);
    expect(document.querySelector('.sales-monthly-stats__panel .ds-kpi-group')).toHaveClass('ds-kpi-group--compact');

    // 默认收起明细，点击展开后显示工作表明细与合并同类项
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^明细/ }));
    });
    expect(screen.getByText('鹰嘴豆奶')).toBeInTheDocument();
    expect(screen.getByText('鹰嘴豆奶试喝')).toBeInTheDocument();
    expect(screen.getByText('¥106,709.41')).toBeInTheDocument();
    expect(screen.queryByText('¥106,709.4063')).not.toBeInTheDocument();
    expect(screen.getByText('合计')).toBeInTheDocument();

    // 切换到合并同类项模式
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /合并同类项/ }));
    });
    expect(screen.getByText('同类商品 / 规格合并')).toBeInTheDocument();
    expect(screen.getByText('包含工作表')).toBeInTheDocument();

    expect(screen.getByRole('button', { name: '导入销量附件' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '复制结算单' })).toBeInTheDocument();
    const detailHeading = screen.getByRole('heading', { name: '销售明细' });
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
      fireEvent.click(screen.getByRole('button', { name: '提成试算' }));
    });

    expect(screen.getByText('仅本页试算，刷新后清空。')).toBeInTheDocument();

    // 点击预设 "设为 5%"
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '设为 5%' }));
    });

    // 预估提成即时更新 (196866.4441 * 5% = 9843.32)
    expect(document.querySelector('.sales-monthly-stats__calc-payout')).toHaveTextContent('预计提成: ¥9,843.32');
    expect(screen.getByText(/复制结算单/)).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '清空试算' }));
    });
    expect(document.querySelector('.sales-monthly-stats__calc-payout')).toHaveTextContent('—');
  });

  it.each(['2', '2%', ' 2％ ', '0%', '100%'])('includes rate %s in displayed and copied settlement when calculator is collapsed', async (raw) => {
    globalThis.fetch = vi.fn(async () => response(overview)) as typeof fetch;
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    render(<SalesMonthlyStatsPage />);
    await screen.findByText('陈君权');
    fireEvent.click(screen.getByRole('button', { name: '提成试算' }));
    fireEvent.change(screen.getByRole('textbox', { name: '陈君权提成比例' }), { target: { value: raw } });
    const rate = Number(raw.trim().replace(/[%％]$/, '').trim());
    const copy = document.querySelector('.sales-monthly-stats__settlement-copy')!.textContent!;
    expect(copy).toContain(`提成比例: ${rate}%`);
    expect(copy).toContain('总共计算提成部分196,866.44');
    expect(copy).toContain('预计应发提成: ¥');
    if (rate === 2) expect(copy).toContain('预计应发提成: ¥3,937.33');
    fireEvent.click(screen.getByRole('button', { name: '收起试算' }));
    fireEvent.click(screen.getByRole('button', { name: '复制结算单' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(copy));
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
  });

  it('rounds a half-cent commission using decimal arithmetic', async () => {
    globalThis.fetch = (async () => response({ ...overview, people: [{ ...overview.people[0], commissionAmount: '100.5' }] })) as typeof fetch;
    render(<SalesMonthlyStatsPage />);
    await screen.findByText('陈君权');
    fireEvent.click(screen.getByRole('button', { name: '提成试算' }));
    fireEvent.change(screen.getByRole('textbox', { name: '陈君权提成比例' }), { target: { value: '1%' } });
    expect(document.querySelector('.sales-monthly-stats__calc-payout')).toHaveTextContent('预计提成: ¥1.01');
    expect(document.querySelector('.sales-monthly-stats__settlement-copy')).toHaveTextContent('预计应发提成: ¥1.01');
  });

  it('preserves cents for large valid decimal amounts in the base, payout, and copy', async () => {
    globalThis.fetch = (async () => response({ ...overview, people: [{ ...overview.people[0], commissionAmount: '90071992547409.93' }] })) as typeof fetch;
    render(<SalesMonthlyStatsPage />);
    await screen.findByText('陈君权');
    fireEvent.click(screen.getByRole('button', { name: '提成试算' }));
    fireEvent.change(screen.getByRole('textbox', { name: '陈君权提成比例' }), { target: { value: '100%' } });
    expect(document.querySelector('.sales-monthly-stats__calc-base')).toHaveTextContent('¥90,071,992,547,409.93');
    expect(document.querySelector('.sales-monthly-stats__calc-payout')).toHaveTextContent('¥90,071,992,547,409.93');
    expect(document.querySelector('.sales-monthly-stats__settlement-copy')).toHaveTextContent('预计应发提成: ¥90,071,992,547,409.93');
  });

  it.each(['-2', '101%', 'Infinity', '1e2', '2%%', '%'])('rejects invalid rate %s and blocks copying', async (raw) => {
    globalThis.fetch = (async () => response(overview)) as typeof fetch;
    render(<SalesMonthlyStatsPage />);
    await screen.findByText('陈君权');
    fireEvent.click(screen.getByRole('button', { name: '提成试算' }));
    fireEvent.change(screen.getByRole('textbox', { name: '陈君权提成比例' }), { target: { value: raw } });
    expect(screen.getByRole('alert')).toHaveTextContent('请输入 0–100 的比例');
    expect(screen.getByRole('button', { name: '复制结算单' })).toBeDisabled();
  });

  it('saves separate platform deductions without expanding sheets and recalculates the trial from the saved base', async () => {
    let savedFees: unknown;
    const initial = { ...overview, people: [{ ...overview.people[0], fees: [{ ...overview.people[0].fees[0], note: '保留原有备注' }] }] };
    globalThis.fetch = (async (_input, init) => {
      if (init?.method === 'PUT') {
        savedFees = JSON.parse(String(init.body)).fees;
        return response({ ...overview, people: [{ ...overview.people[0], commissionAmount: '195616.4441',
          fees: [...initial.people[0].fees, { id: 'SMSF-2', label: '抖音投流费', amount: '1250', direction: 'subtract', note: '', sortOrder: 1 }],
          settlementBlock: '「陈君权」\n总销售额304856.64\n减：投流费用扣除 pdd 补贴107,990.20\n减：抖音投流费1,250\n总共计算提成部分195,616.44' }] });
      }
      return response(initial);
    }) as typeof fetch;
    render(<SalesMonthlyStatsPage />);
    await screen.findByText('陈君权');
    fireEvent.click(screen.getByRole('button', { name: '提成试算' }));
    fireEvent.change(screen.getByRole('textbox', { name: '陈君权提成比例' }), { target: { value: '2%' } });
    fireEvent.click(screen.getByRole('button', { name: '投流与费用' }));
    expect(screen.queryByText('鹰嘴豆奶')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '添加费用' }));
    fireEvent.change(screen.getAllByRole('textbox', { name: '费用名称' })[1], { target: { value: '抖音投流费' } });
    fireEvent.change(screen.getAllByRole('textbox', { name: '金额' })[1], { target: { value: '1250' } });
    fireEvent.click(screen.getByRole('button', { name: '保存费用' }));
    await waitFor(() => expect(savedFees).toEqual([
      expect.objectContaining({ label: '投流费用扣除 pdd 补贴', note: '保留原有备注', direction: 'subtract' }),
      expect.objectContaining({ label: '抖音投流费', amount: '1250', direction: 'subtract' })
    ]));
    await waitFor(() => expect(document.querySelector('.sales-monthly-stats__settlement-copy')).toHaveTextContent('预计应发提成: ¥3,912.33'));
    expect(document.querySelector('.sales-monthly-stats__settlement-copy')).toHaveTextContent('抖音投流费1,250');
  });

  it.each([{ locked: true, manage: true }, { locked: false, manage: false }])('uses manage permission regardless of historical month state: %j', async ({ locked, manage }) => {
    if (!manage) setRuntimePermissions(['salesMonthlyStats.view']);
    globalThis.fetch = (async () => response({ ...overview, locked })) as typeof fetch;
    render(<SalesMonthlyStatsPage />);
    await screen.findByText('陈君权');
    fireEvent.click(screen.getByRole('button', { name: '投流与费用' }));
    for (const control of [screen.getByRole('button', { name: '保存费用' }), screen.getByRole('button', { name: '添加费用' }), screen.getByRole('textbox', { name: '金额' })]) {
      if (manage) expect(control).toBeEnabled();
      else expect(control).toBeDisabled();
    }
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
      fireEvent.click(screen.getByRole('button', { name: '陈君权更多操作' }));
    });
    await act(async () => {
      fireEvent.click(await screen.findByRole('menuitem', { name: '删除记录' }));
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
    fireEvent.click(screen.getByRole('button', { name: '陈君权更多操作' }));
    const downloadBtn = screen.getByRole('menuitem', { name: '下载原始附件' });
    expect(downloadBtn).toBeInTheDocument();

    // 点击下载触发 source-file 请求
    await act(async () => {
      fireEvent.click(downloadBtn);
    });
    expect(fetchedUrls.some((u) => u.includes('/source-file'))).toBe(true);

    // 展开明细查看费用图片凭证控件
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^明细/ }));
    });

    fireEvent.click(screen.getByRole('button', { name: '投流与费用' }));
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
    expect(screen.getAllByText(/106,?709.41/).length).toBeGreaterThan(0);
    expect(screen.getByText('黑米奶')).toBeInTheDocument();
    expect(screen.getByText('合计')).toBeInTheDocument();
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
