import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { configureApiClient } from '../../api/client';
import { setRuntimePermissions } from '../../lib/permission';
import { SalesAttributionPage } from './SalesAttributionPage';

const originalFetch = globalThis.fetch;

function response(data: unknown) {
  return new Response(JSON.stringify({ data }), { headers: { 'Content-Type': 'application/json' } });
}

describe('SalesAttributionPage', () => {
  beforeEach(() => {
    configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
    setRuntimePermissions(['sales.attribution.view', 'sales.attribution.manage', 'sales.view']);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    setRuntimePermissions([]);
  });

  it('loads assignable users, user sales totals, and monthly order attribution', async () => {
    let amountRequested = false;
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/sales-attributions/user-options')) {
        return response([{ id: 'U-PM-01', name: '蔡燕', roleId: 'product_manager', roleLabel: '产品经理' }]);
      }
      if (url.includes('/sales-attributions?month=')) {
        return response({
          settlementMonth: '2026-08', locked: false,
          summary: { totalOrders: 1, assignedOrders: 1, unassignedOrders: 0, missingOrderNumberLines: 0 },
          userSummary: [{ userId: 'U-PM-01', userName: '蔡燕', roleLabel: '产品经理', orderCount: 1, quantity: 2 }],
          rows: [{ id: 'SHOP-1:order-1001', shopId: 'SHOP-1', shopName: '测试店铺', orderNo: 'ORDER-1001', quantity: 2, firstDate: '2026-08-01', lastDate: '2026-08-01', attributedUserId: 'U-PM-01', attributedUserName: '蔡燕', attributedUserRole: '产品经理', version: 1 }]
        });
      }
      if (url.includes('/sales-data-workspace/amounts?')) {
        amountRequested = true;
        return response({ summary: { salesAmountCents: 12800, amountMissingRows: 0, amountIdentityConflict: 0 }, trend: [], dimensions: { warehouses: [], shops: [], salesUnits: [], shopSalesUnits: [], salesAttributions: [{ id: 'U-PM-01', name: '蔡燕', roleLabel: '产品经理', salesAmountCents: 12800 }] } });
      }
      throw new Error(`Unexpected request: ${url}`);
    }) as typeof fetch;

    render(<SalesAttributionPage />);

    expect(await screen.findByRole('heading', { name: /用户销售汇总/ })).toBeInTheDocument();
    expect(screen.getAllByText('蔡燕').length).toBeGreaterThan(0);
    expect(screen.getByText('ORDER-1001')).toBeInTheDocument();
    expect(screen.getByText('已分配 1')).toBeInTheDocument();
    expect(screen.getByText('销售金额')).toBeInTheDocument();
    expect(amountRequested).toBe(true);
  });
});
