import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { configureApiClient } from '../../api/client';
import type { RouteDefinition } from '../../app/routes';
import { getNotifications, resetNotificationsForTests } from '../../design-system/overlays/NotificationStore';
import { setRuntimePermissions } from '../../lib/permission';
import { OutboundImportConflictPage } from './OutboundImportConflictPage';

type FetchCall = { method: string; url: string; body?: unknown };

async function expectFloatingNotification(text: string) {
  await waitFor(() => expect(getNotifications().some((notice) => String(notice.message).includes(text))).toBe(true));
}

async function expectLoadFailureWithCode() {
  expect(await screen.findByText('导入加载失败，请稍后重试。')).toBeInTheDocument();
  expect(screen.queryByText('OUTBOUND_BATCH_LOAD_FAILED')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '查看错误编号' }));
  expect(screen.getByText('OUTBOUND_BATCH_LOAD_FAILED')).toBeInTheDocument();
}

async function confirmShopMappingSave() {
  const confirmation = await screen.findByRole('dialog', { name: '确认保存店铺匹配' });
  fireEvent.click(within(confirmation).getByRole('button', { name: '确认保存' }));
}

type FetchOptions = {
  batch?: Record<string, unknown>;
  batchStatus?: number;
  batchResponses?: Array<Record<string, unknown>>;
  batches?: Record<string, { status?: number; batch?: Record<string, unknown> }>;
  warehouseCodePreview?: Record<string, unknown>;
  warehouseCodePreviews?: Array<Record<string, unknown>>;
  shops?: Array<Record<string, unknown>>;
  fieldValues?: Array<Record<string, unknown>>;
  shopMappingFailure?: { status: number; message: string };
  shopCreateFailure?: { status: number; message: string };
  recheckBatch?: Record<string, unknown>;
  recheckPollBatch?: Record<string, unknown>;
  warehouseConfirmFailure?: { status: number; message: string };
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
    recheckable: true,
    sourceFileRequired: false,
    ...overrides
  };
}

function newShopField() {
  return { sourceShopValue: '润佳旗舰店', normalizedSourceShopValue: '润佳旗舰店', sourceVariants: ['润佳旗舰店'], occurrenceCount: 8, firstSeenAt: null, lastSeenAt: null, mappingId: null, shopId: null, shopCode: null, platform: null, shop: null };
}

function installFetch(options: FetchOptions = {}) {
  const calls: FetchCall[] = [];
  let recheckStarted = false;
  globalThis.fetch = (async (input, init) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, url, body });
    const batchMatch = new URL(url).pathname.match(/\/outbound-import\/batches\/([^/]+)$/);
    if (batchMatch && method === 'GET') {
      const configured = options.batches?.[decodeURIComponent(batchMatch[1])];
      const status = configured?.status ?? options.batchStatus ?? 200;
      return status === 200
        ? jsonResponse({ data: recheckStarted && options.recheckPollBatch ? options.recheckPollBatch : options.batchResponses?.shift() ?? configured?.batch ?? options.batch ?? conflictBatch({ batchId: decodeURIComponent(batchMatch[1]) }) })
        : jsonResponse({ error: { code: 'NOT_FOUND', message: '找不到这次导入。' } }, status);
    }
    if (url.endsWith('/outbound-import/batches/OBI-123/recheck') && method === 'POST') {
      recheckStarted = true;
      return jsonResponse({ data: options.recheckBatch ?? options.batch ?? conflictBatch() });
    }
    if (url.endsWith('/sales-units/warehouse-codes/preview') && method === 'POST') {
      return jsonResponse({ data: options.warehouseCodePreviews?.shift() ?? options.warehouseCodePreview });
    }
    if (url.endsWith('/sales-units/warehouse-codes/confirm') && method === 'POST') {
      if (options.warehouseConfirmFailure) {
        return jsonResponse({ error: { code: 'WAREHOUSE_CODE_DRIFT', message: options.warehouseConfirmFailure.message } }, options.warehouseConfirmFailure.status);
      }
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
    if (url.endsWith('/warehouse-shop-mappings/warehouses') && method === 'GET') {
      return jsonResponse({ data: [{ id: 'WH-AH-CZ', name: '安徽滁州润佳仓', status: '启用' }, { id: 'WH-HN-CZ', name: '湖南郴州景发仓', status: '启用' }] });
    }
    if (url.endsWith('/shop-field-values') && method === 'GET') {
      return jsonResponse({ data: url.includes('WH-AH-CZ') ? options.fieldValues ?? [] : [] });
    }
    if (url.endsWith('/shop-field-mapping-jobs') && method === 'POST') {
      if (options.shopMappingFailure) return jsonResponse({ data: { id: body.id, warehouseId: 'WH-AH-CZ', status: 'failed', error: { statusCode: options.shopMappingFailure.status, code: 'WAREHOUSE_SHOP_MAPPING_FAILED' } } });
      const data = (options.fieldValues ?? []).map((row) => ({ ...row, shopId: body.assignments.find((item: Record<string, string>) => item.sourceShopValue === row.sourceShopValue)?.shopId ?? row.shopId }));
      options.fieldValues = data;
      return jsonResponse({ data: { id: body.id, warehouseId: 'WH-AH-CZ', status: 'succeeded', rows: data } });
    }
    if (url.endsWith('/warehouse-shop-mappings') && method === 'POST') {
      return options.shopMappingFailure
        ? jsonResponse({ error: { code: 'WAREHOUSE_SHOP_MAPPING_FAILED', message: options.shopMappingFailure.message } }, options.shopMappingFailure.status)
        : jsonResponse({ data: { id: 'WH-SHOP-NEW', warehouseId: body.warehouseId, shopId: body.shopId, matchingCode: body.matchingCode, status: '启用' } }, 201);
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
    resetNotificationsForTests();
    configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
    setRuntimePermissions(['inventory.manage', 'platformShop.manage', 'salesUnit.edit']);
    window.history.pushState({}, '', '/sales/volume/import/conflicts?batchId=OBI-123');
  });

  afterEach(() => {
    resetNotificationsForTests();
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
    expect(screen.getByRole('button', { name: '返回导入设置' })).toBeInTheDocument();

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
    window.history.pushState({}, '', '/sales/volume/import/conflicts');
    const calls = installFetch();

    render(<OutboundImportConflictPage />);

    expect(screen.getByText('缺少导入')).toBeInTheDocument();
    expect(screen.getByText('请从出库导入进入冲突处理。')).toBeInTheDocument();
    expect(calls).toHaveLength(0);
  });

  it('shows a not-found state when the batch no longer exists', async () => {
    installFetch({ batchStatus: 404 });

    render(<OutboundImportConflictPage />);

    await expectLoadFailureWithCode();
  });

  it('renders confirmed batches as read-only and hides write actions', async () => {
    installFetch({ batch: conflictBatch({ status: 'confirmed' }) });

    render(<OutboundImportConflictPage />);

    expect(await screen.findByText('批次已确认，仅供查看')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '重新检查' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /绑定现有货品/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /仓库店铺匹配/ })).not.toBeInTheDocument();
  });

  it('renders a redacted sales-owned conflict task for salesData.view users without write controls', async () => {
    setRuntimePermissions(['salesData.view']);
    window.history.pushState({}, '', '/sales/data-import/outbound/conflicts?batchId=OBI-123');
    const calls = installFetch({
      batch: conflictBatch({
        unmatchedSkuCodes: [],
        unmatchedSkuMappings: [],
        unmatchedShops: [],
        validationErrors: [],
        recheckable: false
      })
    });
    const route: RouteDefinition = {
      id: 'sales-data-outbound-conflicts',
      path: '/sales/data-import/outbound/conflicts',
      title: '处理导入冲突',
      centerId: 'sales',
      pageId: 'sales-data-import',
      visibilityPageKey: 'sales.sales-data-import',
      type: 'workflow',
      permission: 'salesData.view',
      releaseStatus: 'released'
    };

    render(<OutboundImportConflictPage route={route} />);

    expect(await screen.findByRole('heading', { name: '处理导入冲突' })).toBeInTheDocument();
    expect(screen.getByText('当前批次没有待处理冲突')).toBeInTheDocument();
    expect(screen.queryByText('当前角色不能查看或处理出库导入冲突')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '重新检查' })).not.toBeInTheDocument();
    expect(calls).toEqual([
      { method: 'GET', url: 'http://127.0.0.1:8787/api/outbound-import/batches/OBI-123', body: undefined }
    ]);
  });

  it('renders voided and other non-previewed batches as invalid read-only tasks', async () => {
    installFetch({ batch: conflictBatch({ status: 'voided', recheckable: false }) });

    render(<OutboundImportConflictPage />);

    expect(await screen.findByText('批次已作废，仅供查看')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '重新检查' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /建立或绑定货品/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /仓库店铺匹配/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /新建店铺/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /替换文件/ })).not.toBeInTheDocument();
  });

  it('hides action-specific controls when the operator lacks their permissions', async () => {
    setRuntimePermissions(['inventory.manage']);
    installFetch();

    render(<OutboundImportConflictPage />);

    expect(await screen.findByText('3 项待处理')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '建立或绑定货品 HSJMD' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /新建店铺/ })).not.toBeInTheDocument();
    expect(await screen.findByRole('button', { name: '仓库店铺匹配 润佳旗舰店' })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('正在加载导入...')).not.toBeInTheDocument());
  });

  it('requires explicit confirmation before binding a unique optional sales unit', async () => {
    const calls = installFetch({
      batch: conflictBatch({ unmatchedShops: [], validationErrors: [] }),
      warehouseCodePreview: {
        counts: { total: 1, create: 1, update: 0, unchanged: 0, error: 0 },
        rows: [
          {
            previewSignature: 'sig-optional-hsjmd',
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

    fireEvent.click(await screen.findByRole('button', { name: '建立或绑定货品 HSJMD' }));
    const dialog = await screen.findByRole('dialog', { name: '确认绑定现有货品' });
    expect(dialog).toHaveTextContent('SU-CA8D7AB7');
    expect(calls.some((call) => call.url.endsWith('/sales-units/warehouse-codes/confirm'))).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: '确认绑定' }));

    await waitFor(() => expect(calls.some((call) => call.url.endsWith('/sales-units/warehouse-codes/confirm'))).toBe(true));
    expect(calls).toContainEqual({
      method: 'POST',
      url: 'http://127.0.0.1:8787/api/sales-units/warehouse-codes/confirm',
      body: {
        rows: [{
          previewSignature: 'sig-optional-hsjmd',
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
        }]
      }
    });
    expect(await screen.findByText('待重新检查')).toBeInTheDocument();
    expect(screen.getByText('已处理 1 项 / 剩余 0 项')).toBeInTheDocument();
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
            errors: ['匹配到多个同名货品，不能自动选择。']
          }
        ]
      }
    });

    render(<OutboundImportConflictPage />);
    fireEvent.click(await screen.findByRole('button', { name: '建立或绑定货品 HSJMD' }));

    expect(await screen.findByText('匹配到多个同名货品，不能自动选择。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '前往货品中心 HSJMD' })).toBeInTheDocument();
    expect(calls.some((call) => call.url.endsWith('/sales-units/warehouse-codes/confirm'))).toBe(false);
  });

  it('creates a named pending sales unit only after explicit confirmation', async () => {
    const createWarning = '未匹配到现有货品，确认后将创建待校正货品并绑定货品编号';
    const initialSignedRow = {
      previewSignature: 'sig-create-initial',
      rowId: 'sku-hsjmd-initial',
      rowNo: 1,
      action: 'create',
      productName: '花生酱抹刀',
      shippingCode: 'HSJMD',
      warehouseName: '安徽滁州润佳仓',
      warehouseId: 'WH-AH-CZ',
      errors: [],
      warnings: [createWarning],
      next: {
        productName: '花生酱抹刀',
        shippingCode: 'HSJMD',
        warehouseId: 'WH-AH-CZ',
        createSalesUnit: true
      }
    };
    const freshSignedRow = {
      ...initialSignedRow,
      previewSignature: 'sig-create-fresh',
      rowId: 'sku-hsjmd-fresh'
    };
    const calls = installFetch({
      batch: conflictBatch({ unmatchedShops: [], validationErrors: [] }),
      warehouseCodePreviews: [
        { counts: { total: 1, create: 1, update: 0, unchanged: 0, error: 0 }, rows: [initialSignedRow] },
        { counts: { total: 1, create: 1, update: 0, unchanged: 0, error: 0 }, rows: [freshSignedRow] }
      ]
    });

    render(<OutboundImportConflictPage />);
    fireEvent.click(await screen.findByRole('button', { name: '建立或绑定货品 HSJMD' }));
    expect(await screen.findByRole('dialog', { name: '确认建立待校正货品' })).toHaveTextContent('将沿用导入编号 HSJMD');
    expect(calls.some((call) => call.url.endsWith('/sales-units/warehouse-codes/confirm'))).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: '确认新建' }));

    await waitFor(() => expect(calls).toContainEqual({
      method: 'POST',
      url: 'http://127.0.0.1:8787/api/sales-units/warehouse-codes/confirm',
      body: { rows: [freshSignedRow] }
    }));
    expect(calls).not.toContainEqual(expect.objectContaining({ body: { rows: [initialSignedRow] } }));
    expect(await screen.findByText('待重新检查')).toBeInTheDocument();
  });

  it('opens the shared mapping dialog for new source shops and rechecks after saving', async () => {
    const navigate = vi.fn();
    window.addEventListener('rbos:navigate', navigate);
    const calls = installFetch({
      fieldValues: [newShopField()],
      batch: conflictBatch({ unmatchedSkuCodes: [], unmatchedSkuMappings: [], validationErrors: [] }),
      recheckBatch: conflictBatch({ unmatchedShops: [], unmatchedSkuCodes: [], unmatchedSkuMappings: [], validationErrors: [], confirmable: true })
    });
    render(<OutboundImportConflictPage />);
    const dialog = await screen.findByRole('dialog', { name: '仓库店铺匹配' });
    expect(await within(dialog).findByText(/本次待匹配：润佳旗舰店/)).toBeInTheDocument();
    const select = await within(dialog).findByRole('button', { name: '添加关联：馥植广荟官方旗舰店 · 安徽滁州润佳仓' });
    fireEvent.click(select);
    fireEvent.click(await screen.findByRole('button', { name: '添加 润佳旗舰店' }));
    fireEvent.click(screen.getByRole('button', { name: '完成' }));
    expect(calls.some((call) => call.url.endsWith('/shop-field-mapping-jobs'))).toBe(false);
    fireEvent.click(within(dialog).getByRole('button', { name: '保存匹配（1）' }));
    const confirmation = await screen.findByRole('dialog', { name: '确认保存店铺匹配' });
    expect(within(confirmation).getByText(/包括已锁定月份/)).toBeInTheDocument();
    expect(calls.some((call) => call.url.endsWith('/shop-field-mapping-jobs'))).toBe(false);
    fireEvent.click(within(confirmation).getByRole('button', { name: '确认保存' }));
    await waitFor(() => expect(navigate).toHaveBeenCalled());
    expect(calls).toContainEqual(expect.objectContaining({ method: 'POST', url: 'http://127.0.0.1:8787/api/inventory/warehouses/WH-AH-CZ/shop-field-mapping-jobs', body: expect.objectContaining({ id: expect.stringMatching(/^WSMJ-/), assignments: [{ sourceShopValue: '润佳旗舰店', shopId: 'SHOP-FZGH', expectedShopId: null }] }) }));
    expect(calls.some((call) => call.url.endsWith('/OBI-123/recheck') && call.method === 'POST')).toBe(true);
    expect(navigate.mock.calls[0][0].detail.href).toContain('batchId=OBI-123');
    window.removeEventListener('rbos:navigate', navigate);
  });

  it('does not reopen automatically after dismissal but provides a manual entry', async () => {
    const calls = installFetch({ fieldValues: [newShopField()] });
    render(<OutboundImportConflictPage />);
    const dialog = await screen.findByRole('dialog', { name: '仓库店铺匹配' });
    fireEvent.click(within(dialog).getByRole('button', { name: '关闭' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '仓库店铺匹配' })).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: '店铺' }));
    expect(screen.queryByRole('dialog', { name: '仓库店铺匹配' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '仓库店铺匹配 润佳旗舰店' }));
    expect(await screen.findByRole('dialog', { name: '仓库店铺匹配' })).toBeInTheDocument();
    expect(calls.some((call) => call.url.endsWith('/shop-field-mapping-jobs') || call.url.endsWith('/recheck'))).toBe(false);
  });

  it('does not automatically open for an already mapped source', async () => {
    const calls = installFetch({ fieldValues: [{ ...newShopField(), shopId: 'SHOP-FZGH', mappingId: 'EXISTING' }] });
    render(<OutboundImportConflictPage />);
    await screen.findByRole('button', { name: '仓库店铺匹配 润佳旗舰店' });
    await waitFor(() => expect(calls.some((call) => call.url.endsWith('/shop-field-values'))).toBe(true));
    expect(screen.queryByRole('dialog', { name: '仓库店铺匹配' })).not.toBeInTheDocument();
  });

  it('does not offer editing for an importer without mapping permission', async () => {
    setRuntimePermissions(['salesData.view', 'salesData.import']);
    const calls = installFetch({ fieldValues: [newShopField()] });
    render(<OutboundImportConflictPage />);
    expect(await screen.findByText('缺少店铺匹配维护权限')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: '仓库店铺匹配' })).not.toBeInTheDocument();
    expect(calls.some((call) => call.url.endsWith('/shop-field-values'))).toBe(false);
  });

  it('allows a shop manager without import permission to map but never rechecks on their behalf', async () => {
    setRuntimePermissions(['outbound.view', 'platformShop.manage']);
    const calls = installFetch({ fieldValues: [newShopField()] });
    render(<OutboundImportConflictPage />);
    const dialog = await screen.findByRole('dialog', { name: '仓库店铺匹配' });
    fireEvent.click(await within(dialog).findByRole('button', { name: '添加关联：馥植广荟官方旗舰店 · 安徽滁州润佳仓' }));
    fireEvent.click(await screen.findByRole('button', { name: '添加 润佳旗舰店' }));
    fireEvent.click(screen.getByRole('button', { name: '完成' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '保存匹配（1）' }));
    await confirmShopMappingSave();
    expect(await screen.findByText('当前账号没有导入权限，请由有导入权限的账号重新检查这次导入。')).toBeInTheDocument();
    expect(screen.getByText('需要重新检查导入')).toBeInTheDocument();
    expect(calls.some((call) => call.method === 'POST' && call.url.endsWith('/shop-field-mapping-jobs'))).toBe(true);
    expect(calls.some((call) => call.url.endsWith('/recheck'))).toBe(false);
    expect(screen.queryByRole('button', { name: '重新检查' })).not.toBeInTheDocument();
  });

  it('does not open or write for confirmed history even when source values are unmatched', async () => {
    const calls = installFetch({ fieldValues: [newShopField()], batch: conflictBatch({ status: 'confirmed', recheckable: false }) });
    render(<OutboundImportConflictPage />);
    expect(await screen.findByText('批次已确认，仅供查看')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: '仓库店铺匹配' })).not.toBeInTheDocument();
    expect(calls.some((call) => call.url.endsWith('/shop-field-values'))).toBe(false);
  });

  it('keeps other conflicts visible after successful mapping and automatic recheck', async () => {
    const calls = installFetch({ fieldValues: [newShopField()], recheckBatch: conflictBatch({ unmatchedShops: [] }) });
    render(<OutboundImportConflictPage />);
    const dialog = await screen.findByRole('dialog', { name: '仓库店铺匹配' });
    fireEvent.click(await within(dialog).findByRole('button', { name: '添加关联：馥植广荟官方旗舰店 · 安徽滁州润佳仓' }));
    fireEvent.click(await screen.findByRole('button', { name: '添加 润佳旗舰店' }));
    fireEvent.click(screen.getByRole('button', { name: '完成' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '保存匹配（1）' }));
    await confirmShopMappingSave();
    expect(await screen.findByText('2 项待处理')).toBeInTheDocument();
    expect(screen.getByText('HSJMD')).toBeInTheDocument();
    expect(calls.some((call) => call.url.endsWith('/recheck'))).toBe(true);
  });

  it('creates a distributor when permitted and reports API failures without resolving the row', async () => {
    const calls = installFetch({
      batch: conflictBatch({ unmatchedSkuCodes: [], unmatchedSkuMappings: [], validationErrors: [] }),
      shopCreateFailure: { status: 400, message: '店铺类别必须是自营或渠道。' }
    });
    render(<OutboundImportConflictPage />);

    fireEvent.click(await screen.findByRole('button', { name: '新建店铺 润佳旗舰店' }));
    fireEvent.change((await screen.findByRole('dialog', { name: '新建店铺档案' })).querySelector('input[aria-label="店铺编码"]')!, { target: { value: 'SHOP-RJ' } });
    fireEvent.click(await screen.findByRole('button', { name: '创建店铺' }));

    await expectFloatingNotification('冲突处理失败，请稍后重试。');
    expect(screen.queryByText('店铺类别必须是自营或渠道。')).not.toBeInTheDocument();
    expect(screen.queryByText('待重新检查')).not.toBeInTheDocument();
    expect(calls.some((call) => call.url.endsWith('/platform-shops') && call.method === 'POST')).toBe(true);
  });

  it('marks only the created distributor row for recheck', async () => {
    const calls = installFetch({ batch: conflictBatch({ unmatchedSkuCodes: [], unmatchedSkuMappings: [], validationErrors: [] }) });
    render(<OutboundImportConflictPage />);

    fireEvent.click(await screen.findByRole('button', { name: '新建店铺 润佳旗舰店' }));
    const dialog = await screen.findByRole('dialog', { name: '新建店铺档案' });
    expect(dialog).toHaveTextContent('包括已锁定月份');
    expect(within(dialog).getByLabelText('店铺名称')).toHaveValue('润佳旗舰店');
    expect(within(dialog).getByRole('combobox', { name: '店铺类型' })).toBeInTheDocument();
    expect(calls.some((call) => call.url.endsWith('/platform-shops') && call.method === 'POST')).toBe(false);
    fireEvent.change(within(dialog).getByLabelText('店铺编码'), { target: { value: 'SHOP-RJ' } });
    fireEvent.change(within(dialog).getByLabelText('店铺名称'), { target: { value: '润佳规范店铺' } });
    fireEvent.change(within(dialog).getByLabelText('平台'), { target: { value: '手工渠道' } });
    fireEvent.change(within(dialog).getByLabelText('平台标识'), { target: { value: 'manual' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '创建店铺' }));

    await waitFor(() => expect(calls.some((call) => call.url.endsWith('/platform-shops') && call.method === 'POST')).toBe(true));
    expect(calls).toContainEqual({
      method: 'POST',
      url: 'http://127.0.0.1:8787/api/platform-shops',
      body: expect.objectContaining({ shopCode: 'SHOP-RJ', shop: '润佳规范店铺', shopType: 'dealer', category: '渠道', platform: '手工渠道', channel: 'manual' })
    });
    expect(calls).toContainEqual({
      method: 'POST',
      url: 'http://127.0.0.1:8787/api/warehouse-shop-mappings',
      body: { warehouseId: 'WH-AH-CZ', shopId: 'SHOP-RJ', matchingCode: '润佳旗舰店' }
    });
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

    await waitFor(() => expect(href).toBe('/sales/volume?import=1&batchId=OBI-123'));
    expect(getNotifications().filter((notification) => notification.open && notification.tone === 'loading')).toEqual([]);
    expect(getNotifications().some((notification) => notification.open && notification.tone === 'success' && notification.message === '重新检查完成，正在返回导入。')).toBe(true);
    expect(calls.some((call) => call.url.endsWith('/outbound-import/confirm'))).toBe(false);
    window.removeEventListener('rbos:navigate', listener);
  });

  it('returns to the filtered sales workspace while restoring the import batch', async () => {
    window.history.replaceState({ __cogentiaReturnPath: '/sales/volume?view=details&warehouseId=WH-AH-CZ&import=1' }, '', '/sales/volume/import/conflicts?batchId=OBI-123');
    installFetch();
    let href = '';
    const listener = (event: Event) => { href = String((event as CustomEvent<{ href: string }>).detail.href); };
    window.addEventListener('rbos:navigate', listener);
    render(<OutboundImportConflictPage />);

    fireEvent.click(await screen.findByRole('button', { name: '返回导入设置' }));

    expect(href).toBe('/sales/volume?view=details&warehouseId=WH-AH-CZ&import=1&batchId=OBI-123');
    window.removeEventListener('rbos:navigate', listener);
  });

  it('polls an automatically queued large-batch recheck until its conflicts are refreshed', async () => {
    installFetch({
      batch: conflictBatch(),
      recheckBatch: conflictBatch({ status: 'processing', confirmable: false, recheckable: false, processing: { stage: 'queued', processedRows: 0, totalRows: 2_001, progress: 0 } }),
      recheckPollBatch: conflictBatch({ unmatchedSkuCodes: [], unmatchedSkuMappings: [], unmatchedShops: [], validationErrors: [] })
    });
    render(<OutboundImportConflictPage />);

    fireEvent.click(await screen.findByRole('button', { name: '重新检查' }));

    expect(await screen.findByText('当前批次没有待处理冲突', {}, { timeout: 2_000 })).toBeInTheDocument();
    expect(getNotifications().some((notification) => notification.open && notification.tone === 'success' && notification.message === '重新检查完成，冲突列表已刷新。')).toBe(true);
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
    fireEvent.click(screen.getByRole('button', { name: '替换文件 第 5 行 quantity' }));

    expect(href).toBe('/sales/volume?import=1');
    window.removeEventListener('rbos:navigate', listener);
  });

  it('clears the previous batch synchronously when the query changes and the new load fails', async () => {
    const calls = installFetch({
      batches: {
        'OBI-A': { batch: conflictBatch({ batchId: 'OBI-A', unmatchedShops: [], validationErrors: [] }) },
        'OBI-B': { status: 404 }
      },
      warehouseCodePreview: {
        counts: { total: 1, create: 1, update: 0, unchanged: 0, error: 0 },
        rows: [{ previewSignature: 'sig-a', rowId: 'a', rowNo: 1, action: 'create', productName: '花生酱抹刀', shippingCode: 'HSJMD', warehouseName: '安徽滁州润佳仓', errors: [], next: { salesUnitId: 'SU-A' } }]
      }
    });
    window.history.pushState({}, '', '/sales/volume/import/conflicts?batchId=OBI-A');
    const view = render(<OutboundImportConflictPage />);
    fireEvent.click(await screen.findByRole('button', { name: '建立或绑定货品 HSJMD' }));
    expect(await screen.findByRole('dialog', { name: '确认绑定现有货品' })).toBeInTheDocument();

    window.history.pushState({}, '', '/sales/volume/import/conflicts?batchId=OBI-B');
    view.rerender(<OutboundImportConflictPage />);
    expect(screen.queryByRole('dialog', { name: '确认绑定现有货品' })).not.toBeInTheDocument();
    await expectLoadFailureWithCode();
    expect(calls.some((call) => call.url.endsWith('/sales-units/warehouse-codes/confirm'))).toBe(false);
  });

  it('fails closed when a warehouse-code preview would update existing data', async () => {
    const calls = installFetch({
      batch: conflictBatch({ unmatchedShops: [], validationErrors: [] }),
      warehouseCodePreview: {
        counts: { total: 1, create: 0, update: 1, unchanged: 0, error: 0 },
        rows: [{ previewSignature: 'sig-update', rowId: 'u', rowNo: 1, action: 'update', productName: '花生酱抹刀', shippingCode: 'HSJMD', errors: [], warnings: ['将覆盖现有货品编号'], next: { salesUnitId: 'SU-U' } }]
      }
    });
    render(<OutboundImportConflictPage />);
    fireEvent.click(await screen.findByRole('button', { name: '建立或绑定货品 HSJMD' }));
    expect(await screen.findByText('需要人工复核：将覆盖现有货品编号')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '前往货品中心 HSJMD' })).toBeInTheDocument();
    expect(calls.some((call) => call.url.endsWith('/sales-units/warehouse-codes/confirm'))).toBe(false);
  });

  it('fails closed when a fresh create preview gains a warning before confirmation', async () => {
    const initialRow = { previewSignature: 'sig-create-1', rowId: 'c1', rowNo: 1, action: 'create', productName: '花生酱抹刀', shippingCode: 'HSJMD', errors: [], warnings: [], next: { createSalesUnit: true } };
    const driftedRow = { ...initialRow, previewSignature: 'sig-create-2', warnings: ['货品状态已变化'] };
    const calls = installFetch({
      batch: conflictBatch({ unmatchedShops: [], validationErrors: [] }),
      warehouseCodePreviews: [
        { counts: { total: 1, create: 1, update: 0, unchanged: 0, error: 0 }, rows: [initialRow] },
        { counts: { total: 1, create: 1, update: 0, unchanged: 0, error: 0 }, rows: [driftedRow] }
      ]
    });
    render(<OutboundImportConflictPage />);
    fireEvent.click(await screen.findByRole('button', { name: '建立或绑定货品 HSJMD' }));
    await screen.findByRole('dialog', { name: '确认建立待校正货品' });
    fireEvent.click(screen.getByRole('button', { name: '确认新建' }));
    await expectFloatingNotification('冲突处理失败，请稍后重试。');
    expect(calls.some((call) => call.url.endsWith('/sales-units/warehouse-codes/confirm'))).toBe(false);
  });

  it('invalidates an existing-target resolution after signed confirmation fails', async () => {
    installFetch({
      batch: conflictBatch({ unmatchedShops: [], validationErrors: [] }),
      warehouseConfirmFailure: { status: 409, message: '货品状态已变化，请重新检查。' },
      warehouseCodePreview: {
        counts: { total: 1, create: 1, update: 0, unchanged: 0, error: 0 },
        rows: [{ previewSignature: 'sig-drift', rowId: 'd', rowNo: 1, action: 'create', productName: '花生酱抹刀', shippingCode: 'HSJMD', errors: [], next: { salesUnitId: 'SU-D' } }]
      }
    });
    render(<OutboundImportConflictPage />);
    fireEvent.click(await screen.findByRole('button', { name: '建立或绑定货品 HSJMD' }));
    fireEvent.click(await screen.findByRole('button', { name: '确认绑定' }));
    await expectFloatingNotification('冲突处理失败，请稍后重试。');
    expect(screen.getByRole('button', { name: '建立或绑定货品 HSJMD' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: '确认绑定现有货品' })).not.toBeInTheDocument();
  });

  it('binds a unique formal sales unit with the exact signed preview row', async () => {
    const signedRow = { previewSignature: 'sig-formal', rowId: 'f', rowNo: 1, action: 'create', productName: '花生酱抹刀', shippingCode: 'HSJMD', warehouseName: '安徽滁州润佳仓', warehouseId: 'WH-AH-CZ', errors: [], warnings: [], next: { salesUnitId: 'SU-F', formalSalesUnit: true } };
    const calls = installFetch({ batch: conflictBatch({ unmatchedShops: [], validationErrors: [] }), warehouseCodePreview: { counts: { total: 1, create: 1, update: 0, unchanged: 0, error: 0 }, rows: [signedRow] } });
    render(<OutboundImportConflictPage />);
    fireEvent.click(await screen.findByRole('button', { name: '建立或绑定货品 HSJMD' }));
    expect(await screen.findByRole('dialog', { name: '确认绑定现有货品' })).toHaveTextContent('正式货品“花生酱抹刀”（历史记录 SU-F）');
    fireEvent.click(await screen.findByRole('button', { name: '确认绑定' }));
    await waitFor(() => expect(calls).toContainEqual({ method: 'POST', url: 'http://127.0.0.1:8787/api/sales-units/warehouse-codes/confirm', body: { rows: [signedRow] } }));
    expect(getNotifications().filter((notification) => notification.open && notification.tone === 'loading')).toEqual([]);
    expect(getNotifications().some((notification) => notification.open && notification.tone === 'success' && notification.message === '主数据已更新，请重新检查当前批次。')).toBe(true);
  });

  it('preserves failed source mappings without rechecking or dismissing the shared dialog', async () => {
    const calls = installFetch({ fieldValues: [newShopField()], shopMappingFailure: { status: 409, message: '来源店铺匹配已变化，请重试。' } });
    render(<OutboundImportConflictPage />);
    const dialog = await screen.findByRole('dialog', { name: '仓库店铺匹配' });
    fireEvent.click(await within(dialog).findByRole('button', { name: '添加关联：馥植广荟官方旗舰店 · 安徽滁州润佳仓' }));
    fireEvent.click(await screen.findByRole('button', { name: '添加 润佳旗舰店' }));
    fireEvent.click(screen.getByRole('button', { name: '完成' }));
    fireEvent.click(within(dialog).getByRole('button', { name: '保存匹配（1）' }));
    await confirmShopMappingSave();
    await waitFor(() => expect(calls.some((call) => call.method === 'POST' && call.url.endsWith('/shop-field-mapping-jobs'))).toBe(true));
    expect(calls.some((call) => call.url.endsWith('/recheck'))).toBe(false);
    expect(screen.getByRole('dialog', { name: '仓库店铺匹配' })).toBeInTheDocument();
  });
});
