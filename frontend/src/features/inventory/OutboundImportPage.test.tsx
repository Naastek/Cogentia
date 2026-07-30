import { readFileSync } from 'node:fs';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureApiClient } from '../../api/client';
import type { RouteDefinition } from '../../app/routes';
import { getNotifications, resetNotificationsForTests } from '../../design-system';
import { setRuntimePermissions } from '../../lib/permission';
import { OutboundImportPage, OutboundImportWorkspace } from './OutboundImportPage';

const readSheetMock = vi.hoisted(() => vi.fn());

vi.mock('read-excel-file/browser', () => ({
  readSheet: readSheetMock
}));

type FetchCall = {
  method: string;
  url: string;
  contentType: string;
  body?: unknown;
};

type WarehouseCodePreviewRequestBody = {
  rows?: Array<Record<string, unknown>>;
};

type WarehouseCodePreviewFactory = (body: WarehouseCodePreviewRequestBody) => Record<string, unknown>;

const originalFetch = globalThis.fetch;

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    headers: { 'Content-Type': 'application/json' },
    status
  });
}

function previewPayload(overrides: Record<string, unknown> = {}) {
  return {
    batchId: 'OBI-PREVIEW-01',
    status: 'previewed',
    sourceFilename: '润佳仓出库.xlsx',
    templateType: 'runjia_chuzhou',
    warehouse: { id: 'WH-RJ', name: '安徽滁州润佳仓', matchedBy: '润佳/山药米饮' },
    period: { start: '2026-06-01', end: '2026-06-03' },
    rowCount: 8,
    skippedRows: { total: 3, byReason: { empty: 2, na: 1 } },
    unmatchedSkuCodes: ['SKU-UNKNOWN'],
    autoCreatableSkuCodes: ['SKU-UNKNOWN'],
    blockedSkuCodes: [],
    unmatchedSkuMappings: [{ skuCode: 'SKU-UNKNOWN', productName: '山药米饮' }],
    unmatchedShops: ['原始抖音店'],
    validationErrors: [],
    matched: { rows: 8, skuCodes: 7, shops: 7 },
    overwriteImpact: { totalRows: 4, totalQuantity: 12, scopes: [] },
    confirmable: false,
    recheckable: true,
    sourceFileRequired: false,
    ...overrides
  };
}

function confirmablePreview(overrides: Record<string, unknown> = {}) {
  return previewPayload({
    confirmable: true,
    unmatchedSkuCodes: [],
    autoCreatableSkuCodes: [],
    blockedSkuCodes: [],
    unmatchedSkuMappings: [],
    unmatchedShops: [],
    validationErrors: [],
    matched: { rows: 8, skuCodes: 8, shops: 8 },
    ...overrides
  });
}

function defaultWarehouseCodePreview(body: WarehouseCodePreviewRequestBody) {
  return {
    counts: { total: 1, create: 1, update: 0, unchanged: 0, error: 0 },
    rows: [
      {
        rowId: 'row-sku-unknown',
        rowNo: 1,
        action: 'create',
        productName: body.rows?.[0]?.productName,
        shippingCode: body.rows?.[0]?.shippingCode,
        warehouseName: body.rows?.[0]?.warehouseName,
        warehouseId: 'WH-RJ',
        errors: [],
        next: {
          productName: body.rows?.[0]?.productName,
          shippingCode: body.rows?.[0]?.shippingCode,
          warehouseName: body.rows?.[0]?.warehouseName,
          warehouseId: 'WH-RJ',
          salesUnitId: 'SU-HMR',
          formalSalesUnit: true
        }
      }
    ]
  };
}

function installOutboundImportFetch(
  previews: Array<Record<string, unknown>>,
  options: {
    platformShopCreate?: { status: number; payload: unknown };
    previewFileFailureAtCall?: number;
    previewFileFailurePayload?: unknown;
    restoredBatch?: Record<string, unknown>;
    restoredBatches?: Record<string, { status?: number; batch?: Record<string, unknown> }>;
    warehouseCodePreview?: WarehouseCodePreviewFactory;
  } = {}
) {
  const calls: FetchCall[] = [];
  const warehouseCodePreview = options.warehouseCodePreview ?? defaultWarehouseCodePreview;
  let previewFileCallCount = 0;
  globalThis.fetch = (async (input, init) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const headers = new Headers(init?.headers);
    const contentType = headers.get('Content-Type') ?? '';
    const body =
      init?.body && contentType.includes('application/json')
        ? JSON.parse(String(init.body))
        : init?.body instanceof ArrayBuffer
          ? { byteLength: init.body.byteLength }
          : undefined;
    calls.push({ method, url, contentType, body });

    if (new URL(url).pathname.endsWith('/inventory/warehouses') && method === 'GET') {
      return jsonResponse({
        data: [
          { id: 'WH-RJ', code: 'WH-RJ', name: '安徽滁州润佳仓', status: '启用', region: '安徽滁州', type: '履约仓' },
          { id: 'WH-JF', code: 'WH-JF', name: '湖南郴州景发仓', status: '启用', region: '湖南郴州', type: '履约仓' }
        ]
      });
    }

    if (new URL(url).pathname.includes('/outbound-import/batches/') && method === 'GET') {
      const batchId = decodeURIComponent(new URL(url).pathname.split('/').at(-1) ?? '');
      const configured = options.restoredBatches?.[batchId];
      if (configured?.status && configured.status !== 200) {
        return jsonResponse({ error: { code: 'NOT_FOUND', message: '导入批次不存在。' } }, configured.status);
      }
      return jsonResponse({ data: configured?.batch ?? options.restoredBatch ?? previewPayload({ batchId }) });
    }

    if (url.endsWith('/outbound-import/preview')) {
      return jsonResponse({ data: previews.shift() ?? previewPayload() }, 201);
    }

    if (url.includes('/outbound-import/preview-file')) {
      previewFileCallCount += 1;
      if (options.previewFileFailureAtCall === previewFileCallCount) {
        return jsonResponse(
          options.previewFileFailurePayload ?? { error: { code: 'OUTBOUND_PREVIEW_FAILED', message: '出库导入检查失败。' } },
          500
        );
      }
      return jsonResponse({ data: previews.shift() ?? previewPayload() }, 201);
    }

    if (url.endsWith('/outbound-import/confirm')) {
      return jsonResponse({
        data: previewPayload({
          confirmable: false,
          status: 'confirmed',
          unmatchedSkuCodes: [],
          unmatchedShops: [],
          matched: { rows: 8, skuCodes: 8, shops: 8 },
          insertedRows: 8,
          supersededRows: 4
        })
      });
    }

    if (url.endsWith('/platform-shops') && method === 'GET') {
      return jsonResponse({
        data: [
          {
            id: 'SHOP-DY-FZGH',
            shopCode: 'SHOP-DY-FZGH',
            channel: 'douyin_shop',
            platform: '抖音店铺',
            shop: '馥植广荟官方旗舰店',
            status: '启用'
          }
        ]
      });
    }

    if (url.endsWith('/platform-shops') && method === 'POST') {
      if (options.platformShopCreate) {
        return jsonResponse(options.platformShopCreate.payload, options.platformShopCreate.status);
      }
      return jsonResponse(
        {
          data: {
            id: 'SHOP-RAW-DY',
            shopCode: 'SHOP-RAW-DY',
            channel: body.channel,
            category: body.category,
            platform: body.platform,
            shop: body.shop,
            status: '启用'
          }
        },
        201
      );
    }

    if (url.endsWith('/platform-shop-aliases') && method === 'GET') {
      return jsonResponse({
        data: [
          {
            id: 'ALIAS-001',
            shopId: 'SHOP-DY-FZGH',
            shopCode: 'SHOP-DY-FZGH',
            platform: '抖音店铺',
            shop: '馥植广荟官方旗舰店',
            rawShopName: '别名原始店',
            normalizedRawShopName: '别名原始店',
            status: '启用'
          }
        ]
      });
    }

    if (url.endsWith('/platform-shop-aliases') && method === 'POST') {
      return jsonResponse({ data: { id: 'ALIAS-001', shopId: body.shopId, rawShopName: body.rawShopName, normalizedRawShopName: String(body.rawShopName ?? ''), status: '启用' } }, 201);
    }

    if (url.endsWith('/sales-units/warehouse-codes') && method === 'GET') {
      return jsonResponse({
        data: [
          {
            shippingCode: 'SHIP-MAP-01',
            warehouseId: 'WH-RJ',
            warehouseName: '安徽滁州润佳仓',
            salesUnitId: 'SU-HMR',
            salesUnitName: '山药米饮组合装',
            salesUnitKind: 'formal',
            mappingStatus: '已匹配'
          }
        ]
      });
    }

    if (url.endsWith('/sales-units/warehouse-codes/preview')) {
      return jsonResponse({
        data: warehouseCodePreview(body)
      });
    }

    if (url.endsWith('/sales-units/warehouse-codes/confirm')) {
      return jsonResponse({ data: { created: 1, updated: 0, skipped: 0 } });
    }

    return jsonResponse({ error: { code: 'NOT_FOUND', message: 'Not found' } }, 404);
  }) as typeof fetch;
  return calls;
}

async function fillBatchContext(input: { month?: string; warehouseName?: string } = {}) {
  selectDataMonth(input.month ?? '2026-06');
  fireEvent.click(await screen.findByRole('combobox', { name: '导入仓库' }));
  fireEvent.click(await screen.findByRole('option', { name: input.warehouseName ?? '安徽滁州润佳仓' }));
}

function selectDataMonth(month: string) {
  const [year, monthNumber] = month.split('-').map(Number);
  fireEvent.click(screen.getByRole('button', { name: /数据月份/ }));
  fireEvent.click(screen.getByRole('gridcell', { name: `${year}年${monthNumber}月` }));
}

function outboundPreviewFileCall(calls: FetchCall[]) {
  return calls.find((call) => call.url.includes('/outbound-import/preview-file'));
}

function outboundSheetRows() {
  return [
    ['原始单号', '仓库', '店铺', '货品编号', '货品名称', '货品数量', '物流单号', '付款时间', '发货时间'],
    ['SO-1', '润佳仓', '原始抖音店', 'SKU-UNKNOWN', '山药米饮', 1, 'EXP-1', '2026-06-01', '2026-06-03']
  ];
}

describe('OutboundImportPage', () => {
  beforeEach(() => {
    configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
    setRuntimePermissions(['inventory.manage']);
    readSheetMock.mockReset();
    readSheetMock.mockResolvedValue(outboundSheetRows());
    resetNotificationsForTests();
    window.history.pushState({}, '', '/');
  });

  afterEach(() => {
    setRuntimePermissions([]);
    globalThis.fetch = originalFetch;
    resetNotificationsForTests();
  });

  it('gates outbound import behind inventory.manage', () => {
    setRuntimePermissions([]);

    render(<OutboundImportPage />);

    expect(screen.getByText('当前角色不能查看仓库出库导入任务')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '检查文件' })).not.toBeInTheDocument();
  });

  it('renders an embedded workspace without a nested app shell or confirmation dialog', async () => {
    installOutboundImportFetch([confirmablePreview()]);
    const view = render(<OutboundImportWorkspace embedded />);

    expect(screen.getByLabelText('出库导入说明')).toHaveTextContent('选择月份、仓库和 xlsx 原档后检查');
    expect(screen.queryByRole('heading', { name: '仓库出库导入' })).not.toBeInTheDocument();
    expect(view.container.querySelector('.ds-app-shell')).toBeNull();

    await fillBatchContext();
    fireEvent.change(screen.getByLabelText('选择仓库出库 xlsx 文件'), {
      target: { files: [new File(['xlsx'], '润佳仓出库.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })] }
    });
    fireEvent.click(screen.getByRole('button', { name: '检查文件' }));

    expect(await screen.findByRole('heading', { name: '检查并确认', level: 3 })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '确认导入' })).not.toBeDisabled();
    expect(screen.queryByRole('dialog', { name: '出库导入确认' })).not.toBeInTheDocument();
  });

  it('notifies an embedded host only after outbound confirmation succeeds', async () => {
    const calls = installOutboundImportFetch([confirmablePreview()]);
    const onConfirmed = vi.fn();
    render(<OutboundImportWorkspace embedded onConfirmed={onConfirmed} />);

    await fillBatchContext();
    fireEvent.change(screen.getByLabelText('选择仓库出库 xlsx 文件'), {
      target: { files: [new File(['xlsx'], '润佳仓出库.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })] }
    });
    fireEvent.click(screen.getByRole('button', { name: '检查文件' }));
    fireEvent.click(await screen.findByRole('button', { name: '确认导入' }));

    await waitFor(() => expect(calls.some((call) => call.url.endsWith('/outbound-import/confirm'))).toBe(true));
    await waitFor(() => expect(onConfirmed).toHaveBeenCalledWith(expect.objectContaining({ batchId: 'OBI-PREVIEW-01', status: 'confirmed' })));
  });

  it('navigates a newly uploaded blocked preview directly to the conflict center', async () => {
    const calls = installOutboundImportFetch([previewPayload()]);
    let href = '';
    const listener = (event: Event) => {
      href = String((event as CustomEvent<{ href: string }>).detail.href);
    };
    window.addEventListener('rbos:navigate', listener);
    render(<OutboundImportPage />);
    await fillBatchContext();
    fireEvent.change(screen.getByLabelText('选择仓库出库 xlsx 文件'), {
      target: { files: [new File(['xlsx'], '润佳仓出库.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })] }
    });

    fireEvent.click(screen.getByRole('button', { name: '检查文件' }));

    await waitFor(() => expect(href).toBe('/inventory/outbound/import/conflicts?batchId=OBI-PREVIEW-01'));
    expect(screen.queryByRole('dialog', { name: '出库导入确认' })).not.toBeInTheDocument();
    expect(calls.some((call) => call.url.endsWith('/outbound-import/confirm'))).toBe(false);
    window.removeEventListener('rbos:navigate', listener);
  });

  it('restores a confirmable allowlisted batch from the query parameter and opens confirmation', async () => {
    window.history.pushState({}, '', '/inventory/outbound/import?batchId=OBI-PREVIEW-01');
    const restoredBatch = previewPayload({
      confirmable: true,
      unmatchedSkuCodes: [],
      unmatchedSkuMappings: [],
      unmatchedShops: [],
      validationErrors: [],
      matched: { rows: 8, skuCodes: 8, shops: 8 }
    });
    const calls = installOutboundImportFetch([], { restoredBatch });

    render(<OutboundImportPage />);

    expect(await screen.findByRole('dialog', { name: '出库导入确认' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '确认导入' })).not.toBeDisabled();
    expect(screen.getByRole('button', { name: '导入手工订单' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '线下店铺' })).toBeDisabled();
    expect(calls).toContainEqual({
      method: 'GET',
      url: 'http://127.0.0.1:8787/api/outbound-import/batches/OBI-PREVIEW-01',
      contentType: '',
      body: undefined
    });
  });

  it('shows authoritative batch history to sales-data viewers without exposing write controls', async () => {
    setRuntimePermissions(['salesData.view']);
    window.history.pushState({}, '', '/sales/data-import/outbound?batchId=OBI-HISTORY-01');
    const calls = installOutboundImportFetch([], {
      restoredBatch: confirmablePreview({
        batchId: 'OBI-HISTORY-01',
        confirmable: false,
        recheckable: false,
        status: 'confirmed',
        sourceFilename: '六月出库.xlsx'
      })
    });
    const route: RouteDefinition = {
      id: 'sales-data-outbound',
      path: '/sales/data-import/outbound',
      title: '仓库出库导入',
      centerId: 'sales',
      pageId: 'sales-data-import',
      visibilityPageKey: 'sales.sales-data-import',
      type: 'workflow',
      permission: 'salesData.view',
      releaseStatus: 'released'
    };

    render(<OutboundImportPage route={route} />);

    expect(await screen.findByText('只读任务历史')).toBeInTheDocument();
    expect(screen.getByText(/上传、重新检查和确认操作需要出库导入操作权限/)).toBeInTheDocument();
    expect(screen.getAllByText(/六月出库\.xlsx/).length).toBeGreaterThan(0);
    expect(screen.getByText('已恢复只读任务历史；当前角色不能重新检查或确认导入。')).toBeInTheDocument();
    expect(screen.queryByText('当前角色不能上传或确认仓库出库导入')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '检查文件' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '确认导入' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '重新检查' })).not.toBeInTheDocument();
    expect(calls).toContainEqual({
      method: 'GET',
      url: 'http://127.0.0.1:8787/api/outbound-import/batches/OBI-HISTORY-01',
      contentType: '',
      body: undefined
    });
  });

  it('redirects a restored blocked batch to its conflict center', async () => {
    window.history.pushState({}, '', '/inventory/outbound/import?batchId=OBI-PREVIEW-01');
    installOutboundImportFetch([], { restoredBatch: previewPayload() });
    let href = '';
    const listener = (event: Event) => {
      href = String((event as CustomEvent<{ href: string }>).detail.href);
    };
    window.addEventListener('rbos:navigate', listener);

    render(<OutboundImportPage />);

    await waitFor(() => expect(href).toBe('/inventory/outbound/import/conflicts?batchId=OBI-PREVIEW-01'));
    expect(screen.queryByRole('dialog', { name: '出库导入确认' })).not.toBeInTheDocument();
    window.removeEventListener('rbos:navigate', listener);
  });

  it('requires the source file instead of restoring confirmation for a legacy batch without source rows', async () => {
    window.history.pushState({}, '', '/inventory/outbound/import?batchId=OBI-PREVIEW-01');
    installOutboundImportFetch([], {
      restoredBatch: confirmablePreview({ recheckable: false, sourceFileRequired: true })
    });
    let href = '';
    const listener = (event: Event) => {
      href = String((event as CustomEvent<{ href: string }>).detail.href);
    };
    window.addEventListener('rbos:navigate', listener);

    render(<OutboundImportPage />);

    expect(await screen.findByText('历史导入批次缺少原始文件，请重新上传文件。')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: '出库导入确认' })).not.toBeInTheDocument();
    expect(href).toBe('');
    window.removeEventListener('rbos:navigate', listener);
  });

  it('routes a recovered voided batch to the read-only conflict state even if stale summary data says confirmable', async () => {
    window.history.pushState({}, '', '/inventory/outbound/import?batchId=OBI-PREVIEW-01');
    installOutboundImportFetch([], {
      restoredBatch: confirmablePreview({ status: 'voided', recheckable: false })
    });
    let href = '';
    const listener = (event: Event) => {
      href = String((event as CustomEvent<{ href: string }>).detail.href);
    };
    window.addEventListener('rbos:navigate', listener);

    render(<OutboundImportPage />);

    await waitFor(() => expect(href).toBe('/inventory/outbound/import/conflicts?batchId=OBI-PREVIEW-01'));
    expect(screen.queryByRole('dialog', { name: '出库导入确认' })).not.toBeInTheDocument();
    window.removeEventListener('rbos:navigate', listener);
  });

  it('clears a restored confirmation synchronously when the query changes and the new batch fails', async () => {
    const batchA = confirmablePreview({ batchId: 'OBI-A' });
    const calls = installOutboundImportFetch([], {
      restoredBatches: { 'OBI-A': { batch: batchA }, 'OBI-B': { status: 404 } }
    });
    window.history.pushState({}, '', '/inventory/outbound/import?batchId=OBI-A');
    const view = render(<OutboundImportPage />);
    expect(await screen.findByRole('dialog', { name: '出库导入确认' })).toBeInTheDocument();

    window.history.pushState({}, '', '/inventory/outbound/import?batchId=OBI-B');
    view.rerender(<OutboundImportPage />);
    expect(screen.queryByRole('dialog', { name: '出库导入确认' })).not.toBeInTheDocument();
    expect(await screen.findByText('导入批次不存在。')).toBeInTheDocument();
    expect(calls.some((call) => call.url.endsWith('/outbound-import/confirm'))).toBe(false);
  });

  it('shows data month and warehouse settings before file selection and sends them to preview', async () => {
    const calls = installOutboundImportFetch([confirmablePreview()]);

    render(<OutboundImportPage />);

    expect(screen.queryByRole('button', { name: '导入手工订单' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '线下店铺' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '数据月份，请选择月份' })).toBeInTheDocument();
    expect(screen.getByLabelText('月份起止时间')).toHaveTextContent('选择月份后自动显示');
    expect(screen.getByRole('combobox', { name: '导入仓库' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '检查文件' })).toBeDisabled();

    selectDataMonth('2026-05');
    expect(screen.getByLabelText('月份起止时间')).toHaveTextContent('2026-05-01 至 2026-05-31');

    await fillBatchContext({ warehouseName: '湖南郴州景发仓' });
    expect(screen.getByLabelText('月份起止时间')).toHaveTextContent('2026-06-01 至 2026-06-30');

    fireEvent.change(screen.getByLabelText('选择仓库出库 xlsx 文件'), {
      target: { files: [new File(['xlsx'], '郴州豆奶.xlsx', { type: 'application/zip' })] }
    });
    fireEvent.click(screen.getByRole('button', { name: '检查文件' }));

    await screen.findByRole('dialog', { name: '出库导入确认' });
    expect(screen.getByLabelText('出库导入检查结果')).toHaveTextContent('导入设定');
    expect(screen.getByRole('button', { name: '导入手工订单' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '线下店铺' })).toHaveAttribute('aria-pressed', 'false');
    const previewCall = outboundPreviewFileCall(calls);
    expect(previewCall?.url).toBe(
      'http://127.0.0.1:8787/api/outbound-import/preview-file?sourceFilename=%E9%83%B4%E5%B7%9E%E8%B1%86%E5%A5%B6.xlsx&warehouseId=WH-JF&settlementMonth=2026-06&sourceType=manual_order'
    );
  });

  it('opens matched mapping drawer without selecting an import file', async () => {
    const calls = installOutboundImportFetch([]);

    render(<OutboundImportPage />);

    fireEvent.click(screen.getByRole('button', { name: '查看已匹配映射' }));

    expect(await screen.findByRole('dialog', { name: '已匹配映射' })).toBeInTheDocument();
    expect(await screen.findByText('SHIP-MAP-01')).toBeInTheDocument();
    expect(screen.getByText('山药米饮组合装')).toBeInTheDocument();
    expect(screen.getByText('已匹配')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '店铺匹配' }));
    expect(await screen.findByText('别名原始店')).toBeInTheDocument();
    expect(screen.getAllByText('馥植广荟官方旗舰店').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: '仓库匹配' }));
    expect(await screen.findByText(/导入时以页面选择的仓库优先/)).toBeInTheDocument();
    expect(screen.getByText('WH-RJ')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('关键字过滤'), { target: { value: '景发' } });
    expect(screen.queryByText('安徽滁州润佳仓')).not.toBeInTheDocument();
    expect(screen.getByText('湖南郴州景发仓')).toBeInTheDocument();

    expect(calls.some((call) => call.url === 'http://127.0.0.1:8787/api/sales-units/warehouse-codes' && call.method === 'GET')).toBe(true);
    expect(calls.some((call) => call.url === 'http://127.0.0.1:8787/api/platform-shop-aliases' && call.method === 'GET')).toBe(true);
    expect(calls.some((call) => call.url === 'http://127.0.0.1:8787/api/inventory/warehouses?includeArchived=true' && call.method === 'GET')).toBe(true);
  });

  it('moves source type selection into the confirmation drawer and sends it on re-preview', async () => {
    const calls = installOutboundImportFetch([
      confirmablePreview({ sourceType: 'manual_order', sourceLabel: '导入手工订单' }),
      confirmablePreview({ sourceType: 'offline_shop', sourceLabel: '线下店铺' })
    ]);

    render(<OutboundImportPage />);
    expect(screen.queryByRole('button', { name: '导入手工订单' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '线下店铺' })).not.toBeInTheDocument();
    await fillBatchContext();

    fireEvent.change(screen.getByLabelText('选择仓库出库 xlsx 文件'), {
      target: { files: [new File(['xlsx'], '润佳仓出库.xlsx', { type: 'application/zip' })] }
    });
    fireEvent.click(screen.getByRole('button', { name: '检查文件' }));

    await screen.findByRole('dialog', { name: '出库导入确认' });
    expect(screen.getByRole('group', { name: '导入设定' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '线下店铺' }));
    expect(screen.getByRole('button', { name: '导入手工订单' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: '线下店铺' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: '重新检查' }));

    await waitFor(() => expect(calls.filter((call) => call.url.includes('/outbound-import/preview-file'))).toHaveLength(2));
    expect(calls.filter((call) => call.url.includes('/outbound-import/preview-file')).at(-1)?.url).toBe(
      'http://127.0.0.1:8787/api/outbound-import/preview-file?sourceFilename=%E6%B6%A6%E4%BD%B3%E4%BB%93%E5%87%BA%E5%BA%93.xlsx&warehouseId=WH-RJ&settlementMonth=2026-06&sourceType=offline_shop'
    );
  });

  it('requires re-preview before confirming after the drawer source type changes', async () => {
    installOutboundImportFetch([
      previewPayload({
        confirmable: true,
        sourceType: 'manual_order',
        sourceLabel: '导入手工订单',
        unmatchedSkuCodes: [],
        unmatchedSkuMappings: [],
        unmatchedShops: [],
        matched: { rows: 8, skuCodes: 8, shops: 8 }
      })
    ]);

    render(<OutboundImportPage />);
    await fillBatchContext();

    fireEvent.change(screen.getByLabelText('选择仓库出库 xlsx 文件'), {
      target: { files: [new File(['xlsx'], '润佳仓出库.xlsx', { type: 'application/zip' })] }
    });
    fireEvent.click(screen.getByRole('button', { name: '检查文件' }));

    expect(await screen.findByRole('button', { name: '确认导入' })).not.toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '线下店铺' }));

    expect(screen.getByRole('button', { name: '确认导入' })).toBeDisabled();
    expect(screen.getByText('导入设定已变更，需重新检查')).toBeInTheDocument();
    expect(screen.getByText('导入设定变更后必须重新检查；确认前不会使用旧批次写入。')).toBeInTheDocument();
  });

  it('invalidates an old confirmable preview when re-preview fails', async () => {
    const calls = installOutboundImportFetch(
      [
        previewPayload({
          confirmable: true,
          unmatchedSkuCodes: [],
          unmatchedSkuMappings: [],
          unmatchedShops: [],
          matched: { rows: 8, skuCodes: 8, shops: 8 }
        })
      ],
      {
        previewFileFailureAtCall: 2,
        previewFileFailurePayload: { error: { code: 'OUTBOUND_PREVIEW_FAILED', message: '重新检查失败，旧检查结果已失效。' } }
      }
    );

    render(<OutboundImportPage />);
    await fillBatchContext();

    fireEvent.change(screen.getByLabelText('选择仓库出库 xlsx 文件'), {
      target: { files: [new File(['xlsx'], '润佳仓出库.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })] }
    });
    fireEvent.click(screen.getByRole('button', { name: '检查文件' }));

    expect(await screen.findByRole('button', { name: '确认导入' })).not.toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '重新检查' }));

    expect(await screen.findByText('重新检查失败，旧检查结果已失效。')).toBeInTheDocument();
    expect(getNotifications()).toEqual(expect.arrayContaining([expect.objectContaining({ dedupeKey: 'outbound-import-preview', tone: 'error' })]));
    await waitFor(() => expect(screen.queryByRole('button', { name: '确认导入' })).not.toBeInTheDocument());
    expect(calls.filter((call) => call.url.includes('/outbound-import/preview-file'))).toHaveLength(2);
    expect(calls.some((call) => call.url === 'http://127.0.0.1:8787/api/outbound-import/confirm')).toBe(false);
  });

  it('does not carry a drawer-only source type into the next file preview', async () => {
    const calls = installOutboundImportFetch([
      confirmablePreview({ sourceType: 'manual_order', sourceLabel: '导入手工订单' }),
      confirmablePreview({ sourceType: 'manual_order', sourceLabel: '导入手工订单' })
    ]);

    render(<OutboundImportPage />);
    await fillBatchContext();

    fireEvent.change(screen.getByLabelText('选择仓库出库 xlsx 文件'), {
      target: { files: [new File(['xlsx'], '润佳仓出库.xlsx', { type: 'application/zip' })] }
    });
    fireEvent.click(screen.getByRole('button', { name: '检查文件' }));

    await screen.findByRole('dialog', { name: '出库导入确认' });
    fireEvent.click(screen.getByRole('button', { name: '线下店铺' }));
    fireEvent.click(screen.getByRole('button', { name: '关闭' }));

    fireEvent.change(screen.getByLabelText('选择仓库出库 xlsx 文件'), {
      target: { files: [new File(['xlsx'], '下一批.xlsx', { type: 'application/zip' })] }
    });
    fireEvent.click(screen.getByRole('button', { name: '检查文件' }));

    await waitFor(() => expect(calls.filter((call) => call.url.includes('/outbound-import/preview-file'))).toHaveLength(2));
    expect(calls.filter((call) => call.url.includes('/outbound-import/preview-file')).at(-1)?.url).toBe(
      'http://127.0.0.1:8787/api/outbound-import/preview-file?sourceFilename=%E4%B8%8B%E4%B8%80%E6%89%B9.xlsx&warehouseId=WH-RJ&settlementMonth=2026-06&sourceType=manual_order'
    );
  });

  it('wraps batch settings before the sidebar can clip the import form', () => {
    const css = readFileSync('src/features/inventory/OutboundPages.css', 'utf8');
    const batchBreakpoint = css.match(/@media \(max-width: 1120px\)\s*{[\s\S]*?\.outbound-page__batch-grid\s*{[^}]+}/)?.[0] ?? '';

    expect(batchBreakpoint).toContain('grid-template-columns: minmax(220px, 1fr) minmax(150px, 0.8fr);');
  });

  it('confirms a fully matched preview through the formal confirm endpoint', async () => {
    const calls = installOutboundImportFetch([confirmablePreview()]);

    render(<OutboundImportPage />);
    await fillBatchContext();
    fireEvent.change(screen.getByLabelText('选择仓库出库 xlsx 文件'), {
      target: { files: [new File(['xlsx'], '润佳仓出库.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })] }
    });
    fireEvent.click(screen.getByRole('button', { name: '检查文件' }));

    const confirmButton = await screen.findByRole('button', { name: '确认导入' });
    expect(confirmButton).not.toBeDisabled();
    fireEvent.click(confirmButton);

    await waitFor(() =>
      expect(calls).toContainEqual({
        method: 'POST',
        url: 'http://127.0.0.1:8787/api/outbound-import/confirm',
        contentType: 'application/json',
        body: { batchId: 'OBI-PREVIEW-01' }
      })
    );
    expect(await screen.findByText('出库导入完成：新增 8 行，覆盖 4 行。')).toBeInTheDocument();
    expect(getNotifications()).toEqual(expect.arrayContaining([expect.objectContaining({ dedupeKey: 'outbound-import-confirm', tone: 'success' })]));
  });

});
