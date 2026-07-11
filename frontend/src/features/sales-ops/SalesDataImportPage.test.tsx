import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { configureApiClient } from '../../api/client';
import { setRuntimePermissions } from '../../lib/permission';
import { SalesDataImportPage } from './SalesDataImportPage';

const originalFetch = globalThis.fetch;

describe('SalesDataImportPage', () => {
  beforeEach(() => {
    configureApiClient({ baseUrl: 'http://sales-data.test/api' });
    globalThis.fetch = (async (input) => {
      const data = String(input).endsWith('/sales-data/tasks')
        ? [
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
    expect(screen.getByRole('heading', { name: '任务历史' })).toBeInTheDocument();
    expect(await screen.findByText('六月出库.xlsx')).toBeInTheDocument();
    expect(screen.getByText('安徽滁州润佳仓')).toBeInTheDocument();
    expect(screen.getByText('18')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText('12')).toBeInTheDocument();
      expect(screen.getByText('7')).toBeInTheDocument();
      expect(screen.getByText('5')).toBeInTheDocument();
      expect(screen.getByText('2')).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: '开始平台订单导入' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '开始仓库出库导入' })).not.toBeInTheDocument();
    expect(screen.queryByText('暂无任务历史')).not.toBeInTheDocument();
  });

  it('exposes start actions only with salesData.import', async () => {
    setRuntimePermissions(['salesData.view', 'salesData.import']);

    render(<SalesDataImportPage />);

    expect(await screen.findByRole('button', { name: '开始平台订单导入' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '开始仓库出库导入' })).toBeEnabled();
  });
});
