import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { configureApiClient } from '../../api/client';
import { setRuntimePermissions } from '../../lib/permission';
import { OutboundImportConflictPage } from './OutboundImportConflictPage';

type FetchCall = { method: string; url: string; body?: unknown };
type FetchOptions = {
  batch?: Record<string, unknown>;
  batchStatus?: number;
  warehouseCodePreview?: Record<string, unknown>;
  shops?: Array<Record<string, unknown>>;
  aliasFailure?: { status: number; message: string };
  shopCreateFailure?: { status: number; message: string };
  recheckBatch?: Record<string, unknown>;
};

const originalFetch = globalThis.fetch;

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    headers: { 'Content-Type': 'application/json' },
    status
  });
}

function conflictBatch(overrides: Record<string, unknown> = {}) {
  return {
    batchId: 'OBI-123',
    status: 'previewed',
    sourceFilename: '润佳仓出库.xlsx',
    sourceType: 'manual_order',
    settlementMonth: '2026-06',
    templateType: 'runjia_chuzhou',
    warehouse: { id: 'WH-AH-CZ', name: '安徽滁州润佳仓', matchedBy: '页面选择' },
    period: { start: '2026-06-01', end: '2026-06-03' },
    rowCount: 8,
    skippedRows: { total: 1, byReason: { empty: 1, na: 0 } },
    unmatchedSkuCodes: ['HSJMD'],
    unmatchedSkuMappings: [{ skuCode: 'HSJMD', productName: '花生酱抹刀' }],
    unmatchedShops: ['润佳旗舰店'],
    validationErrors: [{ rowNo: 5, field: 'quantity', code: 'INVALID_QUANTITY', value: '一箱', message: '数量必须为有效数字。' }],
    matched: { rows: 5, skuCodes: 7, shops: 7 },
    overwriteImpact: { totalRows: 0, totalQuantity: 0, scopes: [] },
    confirmable: false,
    ...overrides
  };
}

function installFetch(options: FetchOptions = {}) {
  const calls: FetchCall[] = [];
  globalThis.fetch = (async (input, init) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, url, body });
    if (url.endsWith('/outbound-import/batches/OBI-123') && method === 'GET') {
      return (options.batchStatus ?? 200) === 200
        ? jsonResponse({ data: options.batch ?? conflictBatch() })
        : jsonResponse({ error: { code: 'NOT_FOUND', message: '导入批次不存在。' } }, options.batchStatus);
    }
    if (url.endsWith('/outbound-import/batches/OBI-123/recheck') && method === 'POST') {
      return jsonResponse({ data: options.recheckBatch ?? options.batch ?? conflictBatch() });
    }
    if (url.endsWith('/sales-units/warehouse-codes/preview') && method === 'POST') {
      return jsonResponse({ data: options.warehouseCodePreview });
    }
    if (url.endsWith('/sales-units/warehouse-codes/confirm') && method === 'POST') {
      return jsonResponse({ data: { created: 1, updated: 0, skipped: 0 } });
    }
    if (url.endsWith('/platform-shops') && method === 'GET') {
      return jsonResponse({
        data: options.shops ?? [
          {
            id: 'SHOP-FZGH',
            shopCode: 'SHOP-FZGH',
            channel: 'douyin_shop',
            category: '自营',
            platform: '抖音店铺',
            shop: '馥植广荟官方旗舰店',
            status: '启用'
          }
        ]
      });
    }
    if (url.endsWith('/platform-shop-aliases') && method === 'POST') {
      return options.aliasFailure
        ? jsonResponse({ error: { code: 'SHOP_ALIAS_FAILED', message: options.aliasFailure.message } }, options.aliasFailure.status)
        : jsonResponse({ data: { id: 'ALIAS-NEW', shopId: body.shopId, rawShopName: body.rawShopName, status: '启用' } }, 201);
    }
    if (url.endsWith('/platform-shops') && method === 'POST') {
      return options.shopCreateFailure
        ? jsonResponse({ error: { code: 'SHOP_CREATE_FAILED', message: options.shopCreateFailure.message } }, options.shopCreateFailure.status)
        : jsonResponse({ data: { id: 'SHOP-RJ', shopCode: 'SHOP-RJ', shop: body.shop, category: body.category, platform: body.platform, channel: body.channel, status: '启用' } }, 201);
    }
    return jsonResponse({ error: { code: 'NOT_FOUND', message: 'Not found' } }, 404);
  }) as typeof fetch;
  return calls;
}

describe('OutboundImportConflictPage', () => {
  beforeEach(() => {
    configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
    setRuntimePermissions(['inventory.manage', 'platformShop.manage', 'salesUnit.edit']);
    window.history.pushState({}, '', '/inventory/outbound/import/conflicts?batchId=OBI-123');
  });

  afterEach(() => {
    setRuntimePermissions([]);
    globalThis.fetch = originalFetch;
    window.history.pushState({}, '', '/');
  });

  it('loads the batch from the query parameter and filters the unified conflict table', async () => {
    const calls = installFetch();

    render(<OutboundImportConflictPage />);

    expect(await screen.findByRole('heading', { name: '处理导入冲突' })).toBeInTheDocument();
    expect(await screen.findByText('3 项待处理')).toBeInTheDocument();
    expect(screen.getByText('HSJMD')).toBeInTheDocument();
    expect(screen.getByText('润佳旗舰店')).toBeInTheDocument();
    expect(screen.getByText('数量必须为有效数字。')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '货品编号' }));

    expect(screen.getByText('HSJMD')).toBeInTheDocument();
    expect(screen.queryByText('润佳旗舰店')).not.toBeInTheDocument();
    expect(screen.queryByText('数量必须为有效数字。')).not.toBeInTheDocument();
    expect(calls).toContainEqual({
      method: 'GET',
      url: 'http://127.0.0.1:8787/api/outbound-import/batches/OBI-123',
      body: undefined
    });
  });

  it('requires a batch ID before making any API request', () => {
    window.history.pushState({}, '', '/inventory/outbound/import/conflicts');
    const calls = installFetch();

    render(<OutboundImportConflictPage />);

    expect(screen.getByText('缺少导入批次')).toBeInTheDocument();
    expect(screen.getByText('请从出库导入预览进入冲突处理。')).toBeInTheDocument();
    expect(calls).toHaveLength(0);
  });

  it('shows a not-found state when the batch no longer exists', async () => {
    installFetch({ batchStatus: 404 });

    render(<OutboundImportConflictPage />);

    expect(await screen.findByText('导入批次不存在')).toBeInTheDocument();
    expect(screen.getByText('导入批次不存在。')).toBeInTheDocument();
  });

  it('renders confirmed batches as read-only and hides write actions', async () => {
    installFetch({ batch: conflictBatch({ status: 'confirmed' }) });

    render(<OutboundImportConflictPage />);

    expect(await screen.findByText('批次已确认，仅供查看')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '重新检查' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /绑定现有商品/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /匹配到现有店铺/ })).not.toBeInTheDocument();
  });

  it('hides action-specific controls when the operator lacks their permissions', async () => {
    setRuntimePermissions(['inventory.manage']);
    installFetch();

    render(<OutboundImportConflictPage />);

    expect(await screen.findByText('3 项待处理')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /绑定现有商品/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /新建待完善商品/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /创建经销商/ })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('正在加载导入批次...')).not.toBeInTheDocument());
  });

  it('requires explicit confirmation before binding a unique optional sales unit', async () => {
    const calls = installFetch({
      batch: conflictBatch({ unmatchedShops: [], validationErrors: [] }),
      warehouseCodePreview: {
        counts: { total: 1, create: 1, update: 0, unchanged: 0, error: 0 },
        rows: [
          {
            rowId: 'sku-hsjmd',
            rowNo: 1,
            action: 'create',
            productName: '花生酱抹刀',
            shippingCode: 'HSJMD',
            warehouseName: '安徽滁州润佳仓',
            warehouseId: 'WH-AH-CZ',
            errors: [],
            next: {
              salesUnitId: 'SU-CA8D7AB7',
              productName: '花生酱抹刀',
              shippingCode: 'HSJMD',
              warehouseId: 'WH-AH-CZ'
            }
          }
        ]
      }
    });

    render(<OutboundImportConflictPage />);

    fireEvent.click(await screen.findByRole('button', { name: '检查货品编号 HSJMD' }));
    expect(await screen.findByText('发现同名待完善销售单元')).toBeInTheDocument();
    expect(calls.some((call) => call.url.endsWith('/sales-units/warehouse-codes/confirm'))).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: '绑定现有商品 HSJMD' }));
    const dialog = await screen.findByRole('dialog', { name: '确认绑定现有商品' });
    expect(dialog).toHaveTextContent('SU-CA8D7AB7');
    expect(calls.some((call) => call.url.endsWith('/sales-units/warehouse-codes/confirm'))).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: '确认绑定' }));

    await waitFor(() => expect(calls.some((call) => call.url.endsWith('/sales-units/warehouse-codes/confirm'))).toBe(true));
    expect(await screen.findByText('待重新检查')).toBeInTheDocument();
  });

  it('never guesses when warehouse-code matching is ambiguous', async () => {
    const calls = installFetch({
      batch: conflictBatch({ unmatchedShops: [], validationErrors: [] }),
      warehouseCodePreview: {
        counts: { total: 1, create: 0, update: 0, unchanged: 0, error: 1 },
        rows: [
          {
            rowId: 'sku-hsjmd',
            rowNo: 1,
            action: 'error',
            productName: '花生酱抹刀',
            shippingCode: 'HSJMD',
            warehouseName: '安徽滁州润佳仓',
            errors: ['匹配到多个同名销售单元，不能自动选择。']
          }
        ]
      }
    });

    render(<OutboundImportConflictPage />);
    fireEvent.click(await screen.findByRole('button', { name: '检查货品编号 HSJMD' }));

    expect(await screen.findByText('匹配到多个同名销售单元，不能自动选择。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '前往商品维护' })).toBeInTheDocument();
    expect(calls.some((call) => call.url.endsWith('/sales-units/warehouse-codes/confirm'))).toBe(false);
  });

  it('creates a named pending sales unit only after explicit confirmation', async () => {
    const calls = installFetch({
      batch: conflictBatch({ unmatchedShops: [], validationErrors: [] }),
      warehouseCodePreview: {
        counts: { total: 1, create: 1, update: 0, unchanged: 0, error: 0 },
        rows: [
          {
            rowId: 'sku-hsjmd',
            rowNo: 1,
            action: 'create',
            productName: '花生酱抹刀',
            shippingCode: 'HSJMD',
            warehouseName: '安徽滁州润佳仓',
            errors: [],
            warnings: ['未匹配到现有商品'],
            next: {
              productName: '花生酱抹刀',
              shippingCode: 'HSJMD',
              warehouseId: 'WH-AH-CZ',
              createSalesUnit: true
            }
          }
        ]
      }
    });

    render(<OutboundImportConflictPage />);
    fireEvent.click(await screen.findByRole('button', { name: '检查货品编号 HSJMD' }));

    expect(await screen.findByText('未找到可绑定商品')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '新建待完善商品 HSJMD' }));
    const nameInput = await screen.findByLabelText('输入 花生酱抹刀');
    fireEvent.change(nameInput, { target: { value: '花生酱抹刀' } });
    expect(calls.some((call) => call.url.endsWith('/sales-units/warehouse-codes/confirm'))).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: '确认新建' }));

    await waitFor(() => expect(calls.some((call) => call.url.endsWith('/sales-units/warehouse-codes/confirm'))).toBe(true));
    expect(await screen.findByText('待重新检查')).toBeInTheDocument();
  });

  it('matches an unmatched shop to the selected canonical shop after confirmation', async () => {
    const calls = installFetch({ batch: conflictBatch({ unmatchedSkuCodes: [], unmatchedSkuMappings: [], validationErrors: [] }) });

    render(<OutboundImportConflictPage />);

    const shopSelect = await screen.findByRole('combobox', { name: '选择 润佳旗舰店 的规范店铺' });
    await waitFor(() => expect(shopSelect).not.toBeDisabled());
    fireEvent.click(shopSelect);
    fireEvent.click(await screen.findByRole('option', { name: /馥植广荟官方旗舰店/ }));
    fireEvent.click(screen.getByRole('button', { name: '匹配到现有店铺 润佳旗舰店' }));
    expect(calls.some((call) => call.url.endsWith('/platform-shop-aliases') && call.method === 'POST')).toBe(false);
    fireEvent.click(await screen.findByRole('button', { name: '确认匹配' }));

    await waitFor(() =>
      expect(calls).toContainEqual({
        method: 'POST',
        url: 'http://127.0.0.1:8787/api/platform-shop-aliases',
        body: { shopId: 'SHOP-FZGH', rawShopName: '润佳旗舰店' }
      })
    );
    expect(await screen.findByText('待重新检查')).toBeInTheDocument();
  });

  it('cancels shop matching without creating an alias', async () => {
    const calls = installFetch({ batch: conflictBatch({ unmatchedSkuCodes: [], unmatchedSkuMappings: [], validationErrors: [] }) });
    render(<OutboundImportConflictPage />);

    await screen.findByRole('combobox', { name: '选择 润佳旗舰店 的规范店铺' });
    const matchButton = await screen.findByRole('button', { name: '匹配到现有店铺 润佳旗舰店' });
    await waitFor(() => expect(matchButton).not.toBeDisabled());
    fireEvent.click(matchButton);
    fireEvent.click(await screen.findByRole('button', { name: '取消' }));

    expect(calls.some((call) => call.url.endsWith('/platform-shop-aliases') && call.method === 'POST')).toBe(false);
  });

  it('creates a distributor when permitted and reports API failures without resolving the row', async () => {
    const calls = installFetch({
      batch: conflictBatch({ unmatchedSkuCodes: [], unmatchedSkuMappings: [], validationErrors: [] }),
      shopCreateFailure: { status: 400, message: '店铺类别必须是自营或渠道。' }
    });
    render(<OutboundImportConflictPage />);

    fireEvent.click(await screen.findByRole('button', { name: '创建经销商 润佳旗舰店' }));
    fireEvent.click(await screen.findByRole('button', { name: '确认创建' }));

    expect(await screen.findByText('店铺类别必须是自营或渠道。')).toBeInTheDocument();
    expect(screen.queryByText('待重新检查')).not.toBeInTheDocument();
    expect(calls.some((call) => call.url.endsWith('/platform-shops') && call.method === 'POST')).toBe(true);
  });

  it('marks only the created distributor row for recheck', async () => {
    const calls = installFetch({ batch: conflictBatch({ unmatchedSkuCodes: [], unmatchedSkuMappings: [], validationErrors: [] }) });
    render(<OutboundImportConflictPage />);

    fireEvent.click(await screen.findByRole('button', { name: '创建经销商 润佳旗舰店' }));
    fireEvent.click(await screen.findByRole('button', { name: '确认创建' }));

    await waitFor(() => expect(calls.some((call) => call.url.endsWith('/platform-shops') && call.method === 'POST')).toBe(true));
    expect(await screen.findByText('待重新检查')).toBeInTheDocument();
  });

  it('rechecks any previewed batch and replaces stale conflict counts in place', async () => {
    const calls = installFetch({
      batch: conflictBatch({ unmatchedSkuCodes: [], unmatchedSkuMappings: [], unmatchedShops: [], validationErrors: [] }),
      recheckBatch: conflictBatch({
        unmatchedSkuCodes: [],
        unmatchedSkuMappings: [],
        unmatchedShops: [],
        validationErrors: [{ rowNo: 9, field: 'orderNo', code: 'ORDER_REQUIRED', value: '', message: '订单号不能为空。' }]
      })
    });
    render(<OutboundImportConflictPage />);

    fireEvent.click(await screen.findByRole('button', { name: '重新检查' }));

    expect(await screen.findByText('1 项待处理')).toBeInTheDocument();
    expect(screen.getByText('订单号不能为空。')).toBeInTheDocument();
    expect(calls).toContainEqual({
      method: 'POST',
      url: 'http://127.0.0.1:8787/api/outbound-import/batches/OBI-123/recheck',
      body: {}
    });
    expect(calls.some((call) => call.url.endsWith('/outbound-import/confirm'))).toBe(false);
  });

  it('navigates back to the restored import batch when recheck becomes confirmable', async () => {
    const calls = installFetch({
      recheckBatch: conflictBatch({
        confirmable: true,
        unmatchedSkuCodes: [],
        unmatchedSkuMappings: [],
        unmatchedShops: [],
        validationErrors: [],
        matched: { rows: 8, skuCodes: 8, shops: 8 }
      })
    });
    let href = '';
    const listener = (event: Event) => {
      href = String((event as CustomEvent<{ href: string }>).detail.href);
    };
    window.addEventListener('rbos:navigate', listener);
    render(<OutboundImportConflictPage />);

    fireEvent.click(await screen.findByRole('button', { name: '重新检查' }));

    await waitFor(() => expect(href).toBe('/inventory/outbound/import?batchId=OBI-123'));
    expect(calls.some((call) => call.url.endsWith('/outbound-import/confirm'))).toBe(false);
    window.removeEventListener('rbos:navigate', listener);
  });

  it('shows immutable field conflict details and replaces the source file instead of editing values', async () => {
    installFetch({ batch: conflictBatch({ unmatchedSkuCodes: [], unmatchedSkuMappings: [], unmatchedShops: [] }) });
    let href = '';
    const listener = (event: Event) => {
      href = String((event as CustomEvent<{ href: string }>).detail.href);
    };
    window.addEventListener('rbos:navigate', listener);
    render(<OutboundImportConflictPage />);

    expect(await screen.findByText('第 5 行 / quantity')).toBeInTheDocument();
    expect(screen.getByText('一箱')).toBeInTheDocument();
    expect(screen.getByText('数量必须为有效数字。')).toBeInTheDocument();
    expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/订单号|数量|日期/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '替换文件' }));

    expect(href).toBe('/inventory/outbound/import');
    window.removeEventListener('rbos:navigate', listener);
  });
});
