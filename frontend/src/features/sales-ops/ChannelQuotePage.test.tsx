import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureApiClient } from '../../api/client';
import type { ChannelQuoteRecord, QuoteHistoryRecord } from '../../api/services/channelQuotes';
import { setRuntimePermissions } from '../../lib/permission';
import { ChannelQuotePage } from './ChannelQuotePage';

const writeExcelFileMocks = vi.hoisted(() => {
  const toFile = vi.fn(() => Promise.resolve());
  return {
    toFile,
    writeExcelFile: vi.fn(() => ({ toFile }))
  };
});

vi.mock('write-excel-file/browser', () => ({
  default: writeExcelFileMocks.writeExcelFile
}));

type FetchRequest = {
  method: string;
  url: string;
};

type QuoteWithProfit = ChannelQuoteRecord & {
  estimatedProductCost?: number;
  estimatedFulfillmentCost?: number;
  estimatedProfit?: number;
  estimatedProfitRate?: number;
};

const originalFetch = globalThis.fetch;

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    headers: { 'Content-Type': 'application/json' },
    status
  });
}

function quoteFixture(overrides: Partial<QuoteWithProfit> = {}): QuoteWithProfit {
  return {
    belowFloor: false,
    channel: 'douyin_shop',
    channelLabel: '抖音店铺',
    commissionBase: '报价金额',
    commissionMode: 'fixed_fee',
    commissionModeLabel: '固定服务费',
    commissionRate: 0.1,
    currentVersionId: 'VER-001',
    discountType: '无优惠',
    discountValue: '无',
    effectiveFrom: '2026-06-01',
    effectiveTo: null,
    fixedFee: 5,
    floorPrice: 100,
    id: 'CQ-001',
    ownerUser: 'U-SALES-01 / 林青',
    productRef: 'PRD-001',
    quotePrice: 120,
    quoteStatus: 'active',
    quoteVersion: 'v1',
    salesUnitCode: 'SU-001',
    salesUnitName: '凝识体验套装',
    settlementMethod: '月结',
    settlementMonth: '2026-06',
    shop: '凝识旗舰店',
    status: '已生效',
    versions: [{ id: 'VER-001', versionNo: 'v1', status: '已生效', effectiveFrom: '2026-06-01', effectiveTo: null, createdAt: '2026-06-01' }],
    vsFloorPct: 20,
    ...overrides
  };
}

function quoteFixtureWithoutStatus(overrides: Partial<QuoteWithProfit> = {}): QuoteWithProfit {
  const quote = { ...quoteFixture(overrides) } as Record<string, unknown>;
  delete quote.status;
  return quote as QuoteWithProfit;
}

function historyFixture(overrides: Partial<QuoteHistoryRecord> = {}): QuoteHistoryRecord {
  return {
    channel: 'douyin_shop',
    channelLabel: '抖音店铺',
    changeReason: '初始化',
    commissionMode: 'fixed_fee',
    commissionModeLabel: '固定服务费',
    createdBy: 'U-SALES-01 / 林青',
    discount: '无优惠',
    effectiveFrom: '2026-06-01',
    effectiveTo: null,
    id: 'HIST-001',
    quoteId: 'CQ-001',
    quotePrice: 120,
    quoteVersion: 'v1',
    salesUnitCode: 'SU-001',
    status: '已生效',
    ...overrides
  };
}

function dateCellName(value: string) {
  const [year, month, day] = value.split('-').map(Number);
  return `${year}年${month}月${day}日`;
}

function monthCellName(value: string) {
  const [year, month] = value.split('-').map(Number);
  return `${year}年${month}月`;
}

function chooseDateRange(from: string, to: string) {
  fireEvent.click(screen.getByRole('button', { name: /生效日期，选择日期范围/ }));
  fireEvent.click(screen.getByRole('gridcell', { name: monthCellName(from) }));
  fireEvent.click(screen.getByRole('button', { name: '选择具体日期' }));
  fireEvent.click(screen.getByRole('gridcell', { name: dateCellName(from) }));
  fireEvent.click(screen.getByRole('gridcell', { name: dateCellName(to) }));
}

function chooseOpenEndedDateRangeFrom(from: string) {
  fireEvent.click(screen.getByRole('button', { name: /生效日期，选择日期范围/ }));
  fireEvent.click(screen.getByRole('gridcell', { name: monthCellName(from) }));
  fireEvent.click(screen.getByRole('button', { name: '选择具体日期' }));
  fireEvent.click(screen.getByRole('gridcell', { name: dateCellName(from) }));
  fireEvent.click(screen.getByRole('button', { name: '应用' }));
}

function installChannelQuoteFetch({
  commissions = [],
  quotes,
  history = [],
  salesUnits = []
}: {
  commissions?: Array<Record<string, unknown>>;
  quotes: QuoteWithProfit[];
  history?: QuoteHistoryRecord[];
  salesUnits?: Array<Record<string, unknown>>;
}) {
  const requests: FetchRequest[] = [];
  globalThis.fetch = (async (input, init) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    requests.push({ method, url });

    if (url.endsWith('/channel-quotes') && method === 'GET') {
      return jsonResponse({ data: quotes });
    }

    if (url.endsWith('/channel-quotes/history') && method === 'GET') {
      return jsonResponse({ data: history });
    }

    if (url.endsWith('/channel-quotes/influencer-commissions') && method === 'GET') {
      return jsonResponse({ data: commissions });
    }

    if (url.endsWith('/sales-units') && method === 'GET') {
      return jsonResponse({ data: salesUnits });
    }

    if (url.includes('/month-close/') && method === 'GET') {
      return jsonResponse({ data: { settlementMonth: '2026-07', locked: true } });
    }

    throw new Error(`Unexpected ChannelQuotePage fetch: ${method} ${url}`);
  }) as typeof fetch;

  return { requests };
}

describe('ChannelQuotePage', () => {
  beforeEach(() => {
    configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
    writeExcelFileMocks.writeExcelFile.mockClear();
    writeExcelFileMocks.toFile.mockClear();
  });

  afterEach(() => {
    setRuntimePermissions([]);
    globalThis.fetch = originalFetch;
  });

  it('hides profit columns and blocks when the backend omits profit fields', async () => {
    const { requests } = installChannelQuoteFetch({ quotes: [quoteFixtureWithoutStatus()] });
    setRuntimePermissions(['quote.view']);

    render(<ChannelQuotePage />);

    const quoteId = await screen.findByText('CQ-001');
    expect(quoteId).toBeInTheDocument();
    const quoteRow = quoteId.closest('tr');
    expect(quoteRow).not.toBeNull();
    expect(within(quoteRow as HTMLTableRowElement).getByText('已生效')).toBeInTheDocument();
    expect(screen.queryByText('预估货品成本')).not.toBeInTheDocument();
    expect(screen.queryByText('预估履约成本')).not.toBeInTheDocument();
    expect(screen.queryByText('预估利润')).not.toBeInTheDocument();
    expect(screen.queryByText('预估利润率')).not.toBeInTheDocument();
    expect(screen.queryByText('undefined')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '渠道费用规则' })).not.toBeInTheDocument();

    await waitFor(() => {
      expect(requests.some((request) => request.url.endsWith('/channel-quotes/influencer-commissions'))).toBe(true);
    });
    expect(requests.some((request) => request.url.endsWith('/sales-units'))).toBe(false);
  });

  it('filters current quotes by overlapping effective date ranges and can clear the filter', async () => {
    installChannelQuoteFetch({
      quotes: [
        quoteFixture({ effectiveFrom: '2026-06-01', effectiveTo: '2026-07-15', id: 'CQ-JULY', quoteStatus: 'active', salesUnitCode: 'SU-JULY' }),
        quoteFixture({ effectiveFrom: '2026-08-01', effectiveTo: null, id: 'CQ-AUG', quoteStatus: 'future', salesUnitCode: 'SU-AUG' })
      ]
    });
    setRuntimePermissions(['quote.view']);

    render(<ChannelQuotePage />);

    expect(await screen.findByText('CQ-JULY')).toBeInTheDocument();
    expect(screen.getByText('CQ-AUG')).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole('button', { name: '生效起列表头更多操作' })[0]);
    fireEvent.click(screen.getByRole('menuitem', { name: '筛选…' }));
    chooseDateRange('2026-07-01', '2026-07-31');

    expect(screen.getAllByRole('button', { name: '生效起列表头更多操作' })[0].closest('th')?.querySelector('[aria-label="已筛选"]')).toBeInTheDocument();
    expect(screen.getByText('CQ-JULY')).toBeInTheDocument();
    expect(screen.queryByText('CQ-AUG')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '移除筛选 生效日期: 2026-07-01 至 2026-07-31' }));

    expect(screen.getByText('CQ-JULY')).toBeInTheDocument();
    expect(screen.getByText('CQ-AUG')).toBeInTheDocument();
  });

  it('filters quote history with one-sided effective date ranges', async () => {
    installChannelQuoteFetch({
      quotes: [quoteFixture()],
      history: [
        historyFixture({ effectiveFrom: '2026-06-01', effectiveTo: '2026-07-15', id: 'HIST-ENDS', quoteId: 'CQ-HIST-ENDS', salesUnitCode: 'SU-HIST-ENDS' }),
        historyFixture({ effectiveFrom: '2026-08-01', effectiveTo: null, id: 'HIST-OPEN', quoteId: 'CQ-HIST-OPEN', salesUnitCode: 'SU-HIST-OPEN', status: '待生效' })
      ]
    });
    setRuntimePermissions(['quote.view']);

    render(<ChannelQuotePage />);

    expect(await screen.findByText('CQ-HIST-ENDS')).toBeInTheDocument();
    expect(screen.getByText('CQ-HIST-OPEN')).toBeInTheDocument();

    const historyRegion = screen.getByLabelText('报价历史表格');
    fireEvent.click(within(historyRegion).getByRole('button', { name: '生效日期筛选' }));
    chooseOpenEndedDateRangeFrom('2026-07-16');

    expect(within(historyRegion).queryByText('CQ-HIST-ENDS')).not.toBeInTheDocument();
    expect(within(historyRegion).getByText('CQ-HIST-OPEN')).toBeInTheDocument();
  });

  it('blocks users without quote.view before fetching protected quote data', () => {
    const { requests } = installChannelQuoteFetch({ quotes: [quoteFixture()] });
    setRuntimePermissions([]);

    render(<ChannelQuotePage />);

    expect(screen.getByText('无权限查看')).toBeInTheDocument();
    expect(screen.getByText('如需使用，请联系系统管理员调整角色权限。')).toBeInTheDocument();
    expect(requests).toEqual([]);
  });

  it('shows profit columns and drawer fields when the backend provides profit fields', async () => {
    installChannelQuoteFetch({
      quotes: [
        quoteFixtureWithoutStatus({
          estimatedFulfillmentCost: 5,
          estimatedProductCost: 35,
          estimatedProfit: 80,
          estimatedProfitRate: 0.6667
        })
      ]
    });
    setRuntimePermissions(['quote.view', 'quote.field.view']);

    render(<ChannelQuotePage />);

    expect(await screen.findByText('预估货品成本')).toBeInTheDocument();
    expect(screen.getByText('预估履约成本')).toBeInTheDocument();
    expect(screen.getByText('预估利润')).toBeInTheDocument();
    expect(screen.getByText('预估利润率')).toBeInTheDocument();
    expect(screen.getByText('¥35.00')).toBeInTheDocument();
    expect(screen.getByText('¥5.00')).toBeInTheDocument();
    expect(screen.getByText('¥80.00')).toBeInTheDocument();
    expect(screen.getByText('66.7%')).toBeInTheDocument();
    expect(screen.queryByText('undefined')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('CQ-001').closest('tr')!);
    fireEvent.click(screen.getByRole('button', { name: '详情' }));

    const drawer = await screen.findByRole('dialog', { name: '报价 CQ-001' });
    expect(within(drawer).getByText('预估货品成本')).toBeInTheDocument();
    expect(within(drawer).getByText('预估履约成本')).toBeInTheDocument();
    expect(within(drawer).getByText('预估利润')).toBeInTheDocument();
    expect(within(drawer).getByText('预估利润率')).toBeInTheDocument();
    expect(within(drawer).getAllByText('¥35.00').length).toBeGreaterThan(0);
    expect(within(drawer).getAllByText('¥5.00').length).toBeGreaterThan(0);
    expect(within(drawer).getAllByText('¥80.00').length).toBeGreaterThan(0);
    expect(within(drawer).getAllByText('66.7%').length).toBeGreaterThan(0);
  });

  it('hides profit columns and drawer fields when profit fields are present but permission is missing', async () => {
    installChannelQuoteFetch({
      quotes: [
        quoteFixtureWithoutStatus({
          estimatedFulfillmentCost: 5,
          estimatedProductCost: 35,
          estimatedProfit: 80,
          estimatedProfitRate: 0.6667
        })
      ]
    });
    setRuntimePermissions(['quote.view']);

    render(<ChannelQuotePage />);

    expect(await screen.findByText('CQ-001')).toBeInTheDocument();
    expect(screen.queryByText('预估货品成本')).not.toBeInTheDocument();
    expect(screen.queryByText('预估履约成本')).not.toBeInTheDocument();
    expect(screen.queryByText('预估利润')).not.toBeInTheDocument();
    expect(screen.queryByText('预估利润率')).not.toBeInTheDocument();
    expect(screen.queryByText('安全')).not.toBeInTheDocument();
    expect(screen.queryByText('低于底价')).not.toBeInTheDocument();
    expect(screen.queryByText('undefined')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('CQ-001').closest('tr')!);
    fireEvent.click(screen.getByRole('button', { name: '详情' }));

    const drawer = await screen.findByRole('dialog', { name: '报价 CQ-001' });
    const drawerHeader = drawer.querySelector('.ds-modal__header');
    expect(drawerHeader).not.toBeNull();
    expect(within(drawerHeader as HTMLElement).getByText('已生效')).toBeInTheDocument();
    expect(within(drawer).queryByText('预估货品成本')).not.toBeInTheDocument();
    expect(within(drawer).queryByText('预估履约成本')).not.toBeInTheDocument();
    expect(within(drawer).queryByText('预估利润')).not.toBeInTheDocument();
    expect(within(drawer).queryByText('预估利润率')).not.toBeInTheDocument();
    expect(within(drawer).queryByText('低于底价风险')).not.toBeInTheDocument();
  });

  it('exports only quote and history tables after the fee-rule sheet is removed', async () => {
    const { requests } = installChannelQuoteFetch({ quotes: [quoteFixtureWithoutStatus()] });
    setRuntimePermissions(['quote.view', 'export.excel']);

    render(<ChannelQuotePage />);

    expect(await screen.findByText('CQ-001')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: '导出' })[0]);

    await waitFor(() => {
      expect(writeExcelFileMocks.writeExcelFile).toHaveBeenCalled();
    });
    const writeCalls = writeExcelFileMocks.writeExcelFile.mock.calls as unknown as Array<[unknown[][], Record<string, unknown>]>;
    const lastCall = writeCalls.at(-1);
    expect(lastCall).toBeDefined();
    if (!lastCall) {
      throw new Error('Expected export rows to be passed to writeExcelFile');
    }
    const [rows, options] = lastCall;
    expect(rows.flat()).toContain('当前报价');
    expect(rows.flat()).toContain('报价历史');
    expect(rows.flat()).toContain('已生效');
    expect(rows.flat()).not.toContain('达人费用规则');
    expect(rows.flat()).not.toContain('规则编号');
    expect(options).toMatchObject({ sheet: '店铺报价' });
    expect(requests.some((request) => request.url.endsWith('/channel-quotes/influencer-commissions'))).toBe(true);
  });

  it('uses goods master data for quote candidates and loads real influencer commission rows', async () => {
    const { requests } = installChannelQuoteFetch({
      commissions: [
        {
          id: 'IC-REAL-01',
          commissionMode: 'cps_percentage',
          commissionModeLabel: '纯佣',
          commissionBase: '实付金额',
          rate: 0.2,
          fixedFee: null,
          tierSummary: '固定 20%',
          settlementMethod: '月结',
          relatedChannel: '抖音店铺',
          relatedInfluencer: '真实达人',
          effectiveFrom: '2026-07-01',
          effectiveTo: null,
          status: '已生效'
        }
      ],
      quotes: [],
      salesUnits: [
        {
          salesUnitId: 'SU-MASTER-01',
          salesUnitCode: 'SU-MASTER-01',
          name: '商品主数据候选',
          productId: 'P-MASTER-01',
          status: '启用'
        }
      ]
    });
    setRuntimePermissions(['quote.view', 'quote.create', 'salesUnit.view']);

    render(<ChannelQuotePage futureWriteApis />);

    expect(await screen.findByText('IC-REAL-01')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('combobox', { name: '货品编号' }));
    expect(screen.getByRole('option', { name: 'SU-MASTER-01 / 商品主数据候选' })).toBeInTheDocument();
    expect(requests.some((request) => request.url.endsWith('/sales-units'))).toBe(true);
  });

  it('allows new quotes without consulting historical month locks', async () => {
    const { requests } = installChannelQuoteFetch({ quotes: [quoteFixture()] });
    setRuntimePermissions(['quote.view', 'quote.create', 'salesUnit.view']);
    render(<ChannelQuotePage futureWriteApis />);
    fireEvent.click(await screen.findByText('CQ-001'));
    expect(screen.getByRole('button', { name: '新增报价' })).toBeEnabled();
    expect(requests.some((request) => request.url.includes('/month-close/'))).toBe(false);
  });

  it('hides future quote writes and explains read-only mode when capabilities are disabled', async () => {
    installChannelQuoteFetch({ quotes: [quoteFixture()] });
    setRuntimePermissions(['quote.view', 'quote.create']);

    render(<ChannelQuotePage futureWriteApis={false} />);

    expect(await screen.findByText('CQ-001')).toBeInTheDocument();
    expect(screen.getByText('当前仅支持查看，编辑功能尚未开放。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '新增报价' })).toBeDisabled();
    expect(screen.queryByRole('heading', { name: '新增报价' })).not.toBeInTheDocument();
  });

  it('accepts nullable redacted quote fields without rendering them as zero', async () => {
    installChannelQuoteFetch({
      quotes: [quoteFixture({ belowFloor: undefined, floorPrice: null, quotePrice: null })]
    });
    setRuntimePermissions(['quote.view']);

    render(<ChannelQuotePage futureWriteApis={false} />);

    expect(await screen.findByText('CQ-001')).toBeInTheDocument();
    expect(screen.getAllByText('¥••••').length).toBeGreaterThan(0);
    expect(screen.queryByText('¥0.00')).not.toBeInTheDocument();
  });
});
