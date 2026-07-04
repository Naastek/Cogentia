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

function installChannelQuoteFetch({
  quotes,
  history = []
}: {
  quotes: QuoteWithProfit[];
  history?: QuoteHistoryRecord[];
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

    if (url.includes('/month-close/') && method === 'GET') {
      return jsonResponse({ error: { code: 'NOT_FOUND', message: '未锁账' } }, 404);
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
    expect(screen.queryByText('预估商品成本')).not.toBeInTheDocument();
    expect(screen.queryByText('预估履约成本')).not.toBeInTheDocument();
    expect(screen.queryByText('预估利润')).not.toBeInTheDocument();
    expect(screen.queryByText('预估利润率')).not.toBeInTheDocument();
    expect(screen.queryByText('undefined')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '渠道费用规则' })).not.toBeInTheDocument();

    await waitFor(() => {
      expect(requests.some((request) => request.url.endsWith('/channel-quotes/influencer-commissions'))).toBe(false);
    });
  });

  it('blocks users without quote.view before fetching protected quote data', () => {
    const { requests } = installChannelQuoteFetch({ quotes: [quoteFixture()] });
    setRuntimePermissions([]);

    render(<ChannelQuotePage />);

    expect(screen.getByText('无权限查看')).toBeInTheDocument();
    expect(screen.getByText('quote.view')).toBeInTheDocument();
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

    expect(await screen.findByText('预估商品成本')).toBeInTheDocument();
    expect(screen.getByText('预估履约成本')).toBeInTheDocument();
    expect(screen.getByText('预估利润')).toBeInTheDocument();
    expect(screen.getByText('预估利润率')).toBeInTheDocument();
    expect(screen.getByText('¥35.00')).toBeInTheDocument();
    expect(screen.getByText('¥5.00')).toBeInTheDocument();
    expect(screen.getByText('¥80.00')).toBeInTheDocument();
    expect(screen.getByText('66.7%')).toBeInTheDocument();
    expect(screen.queryByText('undefined')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '详情' }));

    const drawer = await screen.findByRole('dialog', { name: '报价 CQ-001' });
    expect(within(drawer).getByText('预估商品成本')).toBeInTheDocument();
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
    expect(screen.queryByText('预估商品成本')).not.toBeInTheDocument();
    expect(screen.queryByText('预估履约成本')).not.toBeInTheDocument();
    expect(screen.queryByText('预估利润')).not.toBeInTheDocument();
    expect(screen.queryByText('预估利润率')).not.toBeInTheDocument();
    expect(screen.queryByText('安全')).not.toBeInTheDocument();
    expect(screen.queryByText('低于底价')).not.toBeInTheDocument();
    expect(screen.queryByText('undefined')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '详情' }));

    const drawer = await screen.findByRole('dialog', { name: '报价 CQ-001' });
    const drawerHeader = drawer.querySelector('.ds-modal__header');
    expect(drawerHeader).not.toBeNull();
    expect(within(drawerHeader as HTMLElement).getByText('已生效')).toBeInTheDocument();
    expect(within(drawer).queryByText('预估商品成本')).not.toBeInTheDocument();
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
    expect(options).toMatchObject({ sheet: '渠道报价' });
    expect(requests.some((request) => request.url.endsWith('/channel-quotes/influencer-commissions'))).toBe(false);
  });
});
