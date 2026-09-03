import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NotificationProvider, resetNotificationsForTests } from '@ds';
import { clearApiGetCache, configureApiClient } from '../../api/client';
import { setRuntimePermissions } from '../../lib/permission';
import { SalesMonthlyStatsImportPage } from './SalesMonthlyStatsImportPage';
import { SalesMonthlyStatsPage } from './SalesMonthlyStatsPage';

const originalFetch = globalThis.fetch;

function response(data: unknown, status = 200) {
  return new Response(JSON.stringify({ data }), { status, headers: { 'Content-Type': 'application/json' } });
}

const overview = {
  settlementMonth: '2026-07',
  locked: false,
  title: '26年7月销售提成',
  settlementCopy: '26年7月销售提成\n\n「陈君权」\n总销售额304856.6441\n投流费用扣除 pdd 补贴107,990.2\n总共计算提成部分196,866.4441',
  summary: { personCount: 1, grossAmount: '304856.6441', feeNetAmount: '-107990.2', commissionAmount: '196866.4441' },
  people: [{
    id: 'SMSPN-1',
    settlementMonth: '2026-07',
    salespersonUserId: 'U-ECM-01',
    salespersonName: '陈君权',
    sourceFilename: '7月君权销量.xlsx',
    grossAmount: '304856.6441',
    feeNetAmount: '-107990.2',
    commissionAmount: '196866.4441',
    sheets: [{ sheetName: '鹰嘴豆奶', lastRowNo: 3, amount: '106709.4063' }],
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
    { sheetName: '鹰嘴豆奶', lastRowNo: 3, amount: '106709.4063' },
    { sheetName: '黑米奶', lastRowNo: 3, amount: '58305.8078' }
  ],
  skippedSheets: [],
  grossAmount: '164015.2141',
  existingPerson: null
};

describe('SalesMonthlyStatsPage', () => {
  beforeEach(() => {
    clearApiGetCache();
    configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
    setRuntimePermissions(['salesMonthlyStats.view', 'salesMonthlyStats.manage']);
    window.history.pushState({}, '', '/sales/monthly-stats?month=2026-07');
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    setRuntimePermissions([]);
    resetNotificationsForTests();
    clearApiGetCache();
  });

  it('shows monthly KPIs, person sheets, fees, and settlement copy below the detail list', async () => {
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.includes('/sales-monthly-stats?settlementMonth=2026-07')) return response(overview);
      throw new Error(`Unexpected request: ${url}`);
    }) as typeof fetch;

    render(<SalesMonthlyStatsPage />);

    expect(await screen.findByText('陈君权')).toBeInTheDocument();
    expect(screen.getAllByText('304856.6441').length).toBeGreaterThan(0);
    expect(screen.getByText('鹰嘴豆奶')).toBeInTheDocument();
    expect(screen.getByText('全部工作表合计')).toBeInTheDocument();
    expect(screen.getByText(/总共计算提成部分196,866.4441/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '导入销量附件' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '复制结算单' })).toBeInTheDocument();
    const detailHeading = screen.getByRole('heading', { name: '2026-07 销售明细' });
    const settlementHeading = screen.getByRole('heading', { name: '结算单文案' });
    expect(detailHeading.compareDocumentPosition(settlementHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeGreaterThan(0);
  });
});

describe('SalesMonthlyStatsImportPage', () => {
  beforeEach(() => {
    clearApiGetCache();
    configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
    setRuntimePermissions(['salesMonthlyStats.view', 'salesMonthlyStats.manage']);
    window.history.pushState({}, '', '/sales/monthly-stats/import?month=2026-07');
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

    render(
      <NotificationProvider>
        <SalesMonthlyStatsImportPage />
      </NotificationProvider>
    );

    expect(await screen.findByRole('button', { name: '选择销量附件' })).toBeInTheDocument();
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
    expect(screen.getByText('106709.4063')).toBeInTheDocument();
    expect(screen.getByText('黑米奶')).toBeInTheDocument();
    expect(screen.getByText('全部工作表合计')).toBeInTheDocument();
    expect(screen.getByText('总销售额 164015.2141')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '确认纳入' })).toBeEnabled();
    expect(previewPosts).toHaveLength(1);
    expect(previewPosts[0]?.contentType).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '重新核对' }));
    });
    await waitFor(() => expect(previewPosts).toHaveLength(2));
  });
});
