import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { configureApiClient } from '../../api/client';
import type { WarehouseRecord } from '../../api/services/inventory';
import { WarehouseImportSettingsModal } from './WarehouseImportSettingsModal';

const originalFetch = globalThis.fetch;

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    headers: { 'Content-Type': 'application/json' },
    status
  });
}

describe('WarehouseImportSettingsModal', () => {
  const warehouse: WarehouseRecord = {
    id: 'WH-RUNJIA',
    name: '滁州润佳仓',
    status: '启用'
  };

  beforeEach(() => {
    configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('creates and removes shop mappings inside the selected warehouse settings', async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = [];
    let mappings: Array<Record<string, unknown>> = [];
    globalThis.fetch = (async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push({ url, method, body: typeof init?.body === 'string' ? init.body : undefined });
      if (url.endsWith('/platform-shops')) {
        return jsonResponse({
          data: [{ id: 'SHOP-TEST', shopCode: 'SHOP-TEST', shop: '测试旗舰店', platform: '抖音店铺', channel: 'douyin_shop', status: '启用' }]
        });
      }
      if (url.endsWith('/warehouse-shop-mappings?warehouseId=WH-RUNJIA') && method === 'GET') {
        return jsonResponse({ data: mappings });
      }
      if (url.endsWith('/warehouse-shop-mappings') && method === 'POST') {
        const body = JSON.parse(String(init?.body));
        const created = {
          id: 'WH-SHOP-001',
          warehouseId: 'WH-RUNJIA',
          warehouseName: '滁州润佳仓',
          shopId: 'SHOP-TEST',
          shopCode: 'SHOP-TEST',
          shop: '测试旗舰店',
          platform: '抖音店铺',
          matchingCode: body.matchingCode,
          normalizedMatchingCode: String(body.matchingCode).toLocaleLowerCase(),
          status: '启用'
        };
        mappings = [created];
        return jsonResponse({ data: created }, 201);
      }
      if (url.endsWith('/warehouse-shop-mappings/WH-SHOP-001') && method === 'DELETE') {
        const deleted = mappings[0];
        mappings = [];
        return jsonResponse({ data: deleted });
      }
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    render(
      <WarehouseImportSettingsModal
        canManage
        onClose={() => undefined}
        onSaved={() => undefined}
        warehouse={warehouse}
      />
    );

    expect(await screen.findByRole('dialog', { name: '滁州润佳仓 · 参数设置' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /店铺匹配/ })).toHaveAttribute('aria-selected', 'true');
    await screen.findByText('暂无仓库店铺匹配');
    fireEvent.change(screen.getByLabelText('仓库店铺编码'), { target: { value: 'RJ-SHOP-01' } });
    fireEvent.click(screen.getByRole('button', { name: '新增匹配' }));

    expect(await screen.findByText('RJ-SHOP-01')).toBeInTheDocument();
    expect(screen.getByText('测试旗舰店')).toBeInTheDocument();
    expect(calls).toContainEqual(expect.objectContaining({
      url: 'http://127.0.0.1:8787/api/warehouse-shop-mappings',
      method: 'POST',
      body: JSON.stringify({ warehouseId: 'WH-RUNJIA', shopId: 'SHOP-TEST', matchingCode: 'RJ-SHOP-01' })
    }));

    fireEvent.click(screen.getByRole('row', { name: /RJ-SHOP-01.*测试旗舰店/ }));
    fireEvent.click(screen.getByRole('button', { name: '删除匹配编码 RJ-SHOP-01' }));
    await waitFor(() => expect(screen.queryByText('RJ-SHOP-01')).not.toBeInTheDocument());
    expect(calls).toContainEqual(expect.objectContaining({
      url: 'http://127.0.0.1:8787/api/warehouse-shop-mappings/WH-SHOP-001',
      method: 'DELETE'
    }));
  });

  it('keeps warehouse parameters visible but read-only without manage permission', async () => {
    globalThis.fetch = (async (input) => {
      const url = String(input);
      if (url.endsWith('/platform-shops')) return jsonResponse({ data: [] });
      return jsonResponse({ data: [] });
    }) as typeof fetch;

    render(
      <WarehouseImportSettingsModal
        canManage={false}
        onClose={() => undefined}
        onSaved={() => undefined}
        warehouse={warehouse}
      />
    );

    expect(await screen.findByText('当前账号可查看参数，但没有仓库管理权限，不能修改。')).toBeInTheDocument();
    expect(screen.queryByLabelText('仓库店铺编码')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: '导入字段' }));
    expect(screen.getByText('当前账号可查看设置，但没有仓库管理权限，不能修改。')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: /工作表名称/ })).toBeDisabled();
  });
});
