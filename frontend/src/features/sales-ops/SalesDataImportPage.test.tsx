import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { configureApiClient } from '../../api/client';
import { setRuntimePermissions } from '../../lib/permission';
import { SalesDataImportPage } from './SalesDataImportPage';

const originalFetch = globalThis.fetch;

describe('SalesDataImportPage', () => {
  beforeEach(() => {
    configureApiClient({ baseUrl: 'http://sales-data.test/api' });
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          data: { platformOrders: 12, stagedOrders: 7, postedOrders: 5, blockingExceptions: 2 }
        }),
        { headers: { 'Content-Type': 'application/json' }, status: 200 }
      )) as typeof fetch;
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
    await waitFor(() => {
      expect(screen.getByText('12')).toBeInTheDocument();
      expect(screen.getByText('7')).toBeInTheDocument();
      expect(screen.getByText('5')).toBeInTheDocument();
      expect(screen.getByText('2')).toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: '开始平台订单导入' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '开始仓库出库导入' })).not.toBeInTheDocument();
  });

  it('exposes start actions only with salesData.import', async () => {
    setRuntimePermissions(['salesData.view', 'salesData.import']);

    render(<SalesDataImportPage />);

    expect(await screen.findByRole('button', { name: '开始平台订单导入' })).toBeEnabled();
    expect(screen.getByRole('button', { name: '开始仓库出库导入' })).toBeEnabled();
  });
});
