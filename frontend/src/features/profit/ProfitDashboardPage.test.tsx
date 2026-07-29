import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { configureApiClient } from '../../api/client';
import { setRuntimePermissions } from '../../lib/permission';
import { ProfitDashboardPage } from './ProfitDashboardPage';

const originalFetch = globalThis.fetch;

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    headers: { 'Content-Type': 'application/json' },
    status
  });
}

describe('ProfitDashboardPage', () => {
  beforeEach(() => {
    configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
    setRuntimePermissions(['profit.view']);
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/profit-dashboard/summary')) {
        return jsonResponse({ data: {} });
      }
      if (
        url.endsWith('/profit-dashboard/channel-contribution') ||
        url.endsWith('/profit-dashboard/influencers') ||
        url.endsWith('/profit-dashboard/sales-units') ||
        url.endsWith('/profit-dashboard/expense-ledger')
      ) {
        return jsonResponse({ data: [], meta: { total: 0 } });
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
    expect(screen.getByText('利润瀑布暂不可用')).toBeInTheDocument();
    expect(screen.getByText(/尚未接入 sales_orders，退款口径不完整/)).toBeInTheDocument();
  });

  it('labels each loading surface instead of leaving skeletons unexplained', () => {
    window.history.replaceState({}, '', '?state=loading');

    render(<ProfitDashboardPage futureWriteApis={false} />);

    expect(screen.getByRole('region', { name: '正在加载利润看板' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: '正在加载利润指标' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: '正在加载利润明细' })).toBeInTheDocument();
  });
});
