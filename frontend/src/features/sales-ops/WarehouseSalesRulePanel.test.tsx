import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { configureApiClient } from '../../api/client';
import { setRuntimeUser } from '../../lib/permission';
import { businessDateInShanghai } from '../../lib/businessDate';
import { getNotifications, resetNotificationsForTests } from '../../design-system';
import { WarehouseSalesRulePanel } from './WarehouseSalesRulePanel';

const originalFetch = globalThis.fetch;

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), { headers: { 'Content-Type': 'application/json' }, status });
}

describe('WarehouseSalesRulePanel', () => {
  beforeEach(() => {
    configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
    setRuntimeUser({
      id: 'U-SA-01',
      label: '销售助理',
      name: '王娇娇',
      permissions: ['salesData.view', 'dealerPrice.manage'],
      roleId: 'sales_assistant',
      source: 'real'
    });
    resetNotificationsForTests();
  });

  afterEach(() => {
    setRuntimeUser(undefined);
    globalThis.fetch = originalFetch;
  });

  it('shows configured warehouse amount fields and human-readable granularity labels', async () => {
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/inventory/warehouses')) {
        return jsonResponse({
          data: [
            { id: 'WH-AH-CZ', name: '安徽滁州润佳仓', status: '启用' },
            { id: 'WH-HN-CZ', name: '湖南郴州景发仓', status: '启用' }
          ]
        });
      }
      if (url.endsWith('/warehouse-sales-rules')) {
        return jsonResponse({
          data: [
            { id: 'WSR-AH-1', warehouseId: 'WH-AH-CZ', warehouseName: '安徽滁州润佳仓', templateType: 'runjia_chuzhou', amountField: '货品成交总价', amountGranularity: 'line', effectiveFrom: '2026-07-01', version: 1, status: 'active' },
            { id: 'WSR-HN-1', warehouseId: 'WH-HN-CZ', warehouseName: '湖南郴州景发仓', templateType: 'jingfa_chenzhou', amountField: '买家实付', amountGranularity: 'package', effectiveFrom: '2026-07-01', version: 1, status: 'active' }
          ]
        });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<WarehouseSalesRulePanel futureWriteApis />);

    const region = await screen.findByRole('region', { name: '仓库销售额字段规则' });
    expect(within(region).getByText('安徽滁州润佳仓')).toBeInTheDocument();
    expect(within(region).getByText('货品成交总价')).toBeInTheDocument();
    expect(within(region).getByText('SKU 行金额')).toBeInTheDocument();
    expect(within(region).getByText('湖南郴州景发仓')).toBeInTheDocument();
    expect(within(region).getByText('买家实付')).toBeInTheDocument();
    expect(within(region).getByText('包裹金额')).toBeInTheDocument();
  });

  it('creates an allowlisted rule through warehouse, field, and granularity selectors', async () => {
    const calls: Array<{ method: string; url: string; body?: Record<string, unknown> }> = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      calls.push({ method, url, body });
      if (url.endsWith('/inventory/warehouses')) {
        return jsonResponse({ data: [{ id: 'WH-HN-CZ', name: '湖南郴州景发仓', status: '启用' }] });
      }
      if (url.endsWith('/warehouse-sales-rules') && method === 'GET') {
        return jsonResponse({ data: [] });
      }
      if (url.endsWith('/warehouse-sales-rules') && method === 'POST') {
        return jsonResponse(
          {
            data: {
              id: 'WSR-HN-1',
              warehouseId: 'WH-HN-CZ',
              warehouseName: '湖南郴州景发仓',
              templateType: 'jingfa_chenzhou',
              amountField: '买家实付',
              amountGranularity: 'package',
              effectiveFrom: '2026-07-11',
              version: 1,
              status: 'active'
            }
          },
          201
        );
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<WarehouseSalesRulePanel futureWriteApis />);
    await screen.findByText('尚未配置仓库销售额字段规则');
    fireEvent.click(screen.getByRole('button', { name: '新增仓库规则' }));

    fireEvent.click(screen.getByRole('combobox', { name: '仓库' }));
    fireEvent.click(screen.getByRole('option', { name: '湖南郴州景发仓' }));
    fireEvent.click(screen.getByRole('combobox', { name: '导入模板' }));
    fireEvent.click(screen.getByRole('option', { name: '湖南郴州景发出库模板' }));
    fireEvent.click(screen.getByRole('combobox', { name: '销售额字段' }));
    fireEvent.click(screen.getByRole('option', { name: '买家实付' }));
    fireEvent.click(screen.getByRole('combobox', { name: '金额粒度' }));
    fireEvent.click(screen.getByRole('option', { name: '包裹金额' }));
    fireEvent.click(screen.getByRole('button', { name: '保存仓库规则' }));

    await waitFor(() =>
      expect(calls).toContainEqual({
        method: 'POST',
        url: 'http://127.0.0.1:8787/api/warehouse-sales-rules',
        body: expect.objectContaining({
          warehouseId: 'WH-HN-CZ',
          templateType: 'jingfa_chenzhou',
          amountField: '买家实付',
          amountGranularity: 'package',
          status: 'active'
        })
      })
    );
    await waitFor(() => expect(getNotifications().some((item) => item.message === '仓库销售额字段规则已保存。' && item.tone === 'success')).toBe(true));
  });

  it('archives a rule by creating a successor version', async () => {
    const calls: Array<{ method: string; url: string; body?: Record<string, unknown> }> = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      calls.push({ method, url, body });
      if (url.endsWith('/inventory/warehouses')) {
        return jsonResponse({ data: [{ id: 'WH-HN-CZ', name: '湖南郴州景发仓', status: '启用' }] });
      }
      if (url.endsWith('/warehouse-sales-rules') && method === 'GET') {
        return jsonResponse({
          data: [{ id: 'WSR-HN-1', warehouseId: 'WH-HN-CZ', warehouseName: '湖南郴州景发仓', templateType: 'jingfa_chenzhou', amountField: '买家实付', amountGranularity: 'package', effectiveFrom: '2026-07-01', version: 1, status: 'active' }]
        });
      }
      if (url.endsWith('/warehouse-sales-rules') && method === 'PATCH') {
        return jsonResponse({ data: { id: 'WSR-HN-2', warehouseId: 'WH-HN-CZ', warehouseName: '湖南郴州景发仓', templateType: 'jingfa_chenzhou', amountField: '买家实付', amountGranularity: 'package', effectiveFrom: body?.effectiveFrom, version: 2, status: 'archived' } });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    render(<WarehouseSalesRulePanel futureWriteApis />);
    fireEvent.click((await screen.findByText('买家实付')).closest('tr')!);
    fireEvent.click(await screen.findByRole('button', { name: '归档' }));

    await waitFor(() =>
      expect(calls).toContainEqual({
        method: 'PATCH',
        url: 'http://127.0.0.1:8787/api/warehouse-sales-rules',
        body: expect.objectContaining({ ruleId: 'WSR-HN-1', status: 'archived' })
      })
    );
    await waitFor(() => expect(getNotifications().some((item) => item.message === '仓库销售额字段规则已归档。' && item.tone === 'success')).toBe(true));
  });

  it('keeps the control read-only without the write permission or future-write capability', async () => {
    setRuntimeUser({
      id: 'U-SALES-01',
      label: '销售',
      name: '陈秉宏',
      permissions: ['salesData.view'],
      roleId: 'sales',
      source: 'real'
    });
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/inventory/warehouses') || url.endsWith('/warehouse-sales-rules')) {
        return jsonResponse({ data: [] });
      }
      return jsonResponse({ error: { code: 'NOT_FOUND' } }, 404);
    }) as typeof fetch;

    const view = render(<WarehouseSalesRulePanel futureWriteApis />);
    await screen.findByText('尚未配置仓库销售额字段规则');
    expect(screen.queryByRole('button', { name: '新增仓库规则' })).not.toBeInTheDocument();

    setRuntimeUser({
      id: 'U-SA-01',
      label: '销售助理',
      name: '王娇娇',
      permissions: ['salesData.view', 'dealerPrice.manage'],
      roleId: 'sales_assistant',
      source: 'real'
    });
    view.rerender(<WarehouseSalesRulePanel futureWriteApis={false} />);
    expect(screen.getByText('销售配置写入尚未开放')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '新增仓库规则' })).not.toBeInTheDocument();
  });

  it('uses the Asia/Shanghai business date for China morning defaults', () => {
    expect(businessDateInShanghai(new Date('2026-07-10T16:00:00.000Z'))).toBe('2026-07-11');
    expect(businessDateInShanghai(new Date('2026-07-10T23:59:59.000Z'))).toBe('2026-07-11');
  });
});
