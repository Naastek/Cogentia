import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { configureApiClient } from '../../api/client';
import { setRuntimePermissions } from '../../lib/permission';
import { ProfitDashboardPage } from './ProfitDashboardPage';

const originalFetch = globalThis.fetch;
let monthClose: Array<{ month: string; state: 'locked' }> = [];

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    headers: { 'Content-Type': 'application/json' },
    status
  });
}

describe('ProfitDashboardPage', () => {
  beforeEach(() => {
    monthClose = [];
    configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
    setRuntimePermissions(['profit.view']);
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.includes('/profit-dashboard/resource')) {
        return jsonResponse({ data: {
          summary: {}, channelContribution: [], influencers: [], salesUnits: [], expenseLedger: [],
          context: { scopeKey: 'quote-trial:all', selectedMonth: null, months: [], dateBasis: 'settlementMonth', source: 'active_quotes_and_recorded_expenses', calculation: 'trial', completeness: 'no_data', generatedAt: '2026-09-05T00:00:00.000Z', missingInputs: [], monthClose }
        } });
      }
      throw new Error(`Unexpected ProfitDashboardPage fetch: ${url}`);
    }) as typeof fetch;
  });

  afterEach(() => {
    setRuntimePermissions([]);
    globalThis.fetch = originalFetch;
    window.history.replaceState({}, '', '/');
  });

  it('keeps redacted profit values masked and does not fabricate a zero waterfall', async () => {
    render(<ProfitDashboardPage futureWriteApis={false} />);

    expect(await screen.findByRole('heading', { name: '成本与利润' })).toBeInTheDocument();
    expect(screen.getAllByText('¥••••').length).toBeGreaterThan(0);
    expect(screen.queryByText('¥0.00')).not.toBeInTheDocument();
    expect(screen.getByText('利润拆解暂不可用')).toBeInTheDocument();
    expect(screen.getByText(/退款口径尚未完整纳入，不能用于正式结算/)).toBeInTheDocument();
    expect(screen.getByText('报价试算收入')).toBeInTheDocument();
    expect(screen.queryByText('月结状态未接入')).not.toBeInTheDocument();
  });

  it('describes historical month-close records without marking the current page locked', async () => {
    monthClose = [{ month: '2026-09', state: 'locked' }];

    render(<ProfitDashboardPage futureWriteApis={false} />);

    expect(await screen.findByText('2026-09：历史月结记录（曾锁账）')).toBeInTheDocument();
    expect(screen.queryByText('已锁定')).not.toBeInTheDocument();
    expect(screen.getByText(/不能用于正式结算/)).toBeInTheDocument();
  });

  it('labels each loading surface instead of leaving skeletons unexplained', () => {
    window.history.replaceState({}, '', '?state=loading');

    render(<ProfitDashboardPage futureWriteApis={false} />);

    expect(screen.getByRole('region', { name: '正在加载利润看板' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: '正在加载利润指标' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: '正在加载利润明细' })).toBeInTheDocument();
  });
});
