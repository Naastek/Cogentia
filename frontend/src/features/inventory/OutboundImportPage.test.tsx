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

function workbookInspectionPayload(overrides: Record<string, unknown> = {}) {
  return {
    sourceFilename: '润佳仓出库.xlsx',
    fingerprint: 'sha256:workbook-fixture',
    sheets: [
      {
        name: '出库明细',
        headerCandidates: [
          {
            rowNo: 3,
            matchLevel: 'recommended',
            recommendedAmountGranularity: 'package',
            columns: ['店铺名称', '货品编码', '货品数量', '订单编号', '发货日期', '实付金额', '收货地区', '收货地址'],
            sampleRows: [{ 店铺名称: '原始抖音店', 货品编码: 'SKU-UNKNOWN', 货品数量: 1, 订单编号: 'SO-1', 发货日期: '2026-06-03', 实付金额: 99, 收货地区: '广东省 深圳市 南山区', 收货地址: '21' }],
            recommendedFields: { shopName: '店铺名称', skuCode: '货品编码', quantity: '货品数量', orderNo: '订单编号', shippedAt: '发货日期', salesAmount: '实付金额', shippingAddress: '收货地区' },
            detectedAmountColumns: ['实付金额']
          },
          {
            rowNo: 5,
            matchLevel: 'recommended',
            columns: ['店铺', '货品编号', '数量', '订单号', '出库日期'],
            sampleRows: [],
            recommendedFields: { shopName: '店铺', skuCode: '货品编号', quantity: '数量', orderNo: '订单号', shippedAt: '出库日期' },
            detectedAmountColumns: []
          }
        ]
      },
      {
        name: '补充数据',
        headerCandidates: [{ rowNo: 1, matchLevel: 'recommended', columns: ['店铺', '货品编号', '数量', '订单号', '出库日期'], sampleRows: [], recommendedFields: { shopName: '店铺', skuCode: '货品编号', quantity: '数量', orderNo: '订单号', shippedAt: '出库日期' }, detectedAmountColumns: [] }]
      }
    ],
    ...overrides
  };
}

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
    previewFileResponse?: Promise<Response> | ((callNumber: number) => Promise<Response>);
    restoredBatch?: Record<string, unknown>;
    restoredBatches?: Record<string, { status?: number; batch?: Record<string, unknown> }>;
    warehouseCodePreview?: WarehouseCodePreviewFactory;
    inspection?: Record<string, unknown>;
    inspectionResponse?: Promise<Response>;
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
        return jsonResponse({ error: { code: 'NOT_FOUND', message: '找不到这次导入。' } }, configured.status);
      }
      return jsonResponse({ data: configured?.batch ?? options.restoredBatch ?? previewPayload({ batchId }) });
    }

    if (url.includes('/outbound-import/inspect-file')) {
      if (options.inspectionResponse) return options.inspectionResponse;
      return jsonResponse({ data: options.inspection ?? workbookInspectionPayload() }, 201);
    }

    if (url.endsWith('/outbound-import/preview')) {
      return jsonResponse({ data: previews.shift() ?? previewPayload() }, 201);
    }

    if (url.includes('/outbound-import/preview-file')) {
      previewFileCallCount += 1;
      if (options.previewFileResponse) {
        return typeof options.previewFileResponse === 'function'
          ? options.previewFileResponse(previewFileCallCount)
          : options.previewFileResponse;
      }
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
          supersededRows: 4,
          removedRows: 6,
          replacedBatchCount: 2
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

async function selectFileAndInspect(name = '润佳仓出库.xlsx') {
  fireEvent.change(screen.getByLabelText('选择仓库出库 xlsx 文件'), {
    target: { files: [new File(['xlsx'], name, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })] }
  });
  fireEvent.click(screen.getByRole('button', { name: '读取工作簿' }));
  await screen.findByLabelText('工作簿字段映射');
}

function selectDataMonth(month: string) {
  const [year, monthNumber] = month.split('-').map(Number);
  fireEvent.click(screen.getByRole('button', { name: /数据月份/ }));
  fireEvent.click(screen.getByRole('gridcell', { name: `${year}年${monthNumber}月` }));
}

function outboundPreviewFileCall(calls: FetchCall[]) {
  return calls.find((call) => call.url.includes('/outbound-import/preview-file'));
}

function outboundPreviewFileParams(calls: FetchCall[]) {
  const call = outboundPreviewFileCall(calls);
  return call ? new URL(call.url).searchParams : undefined;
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

    expect(screen.getByText('当前角色不能查看仓库出库导入')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '检查数据' })).not.toBeInTheDocument();
  });

  it('renders an embedded workspace without a nested app shell or confirmation dialog', async () => {
    installOutboundImportFetch([confirmablePreview({ settlementMonth: '2026-06' })]);
    const view = render(<OutboundImportWorkspace embedded />);

    expect(screen.getByLabelText('出库导入说明')).toHaveTextContent('选择月份、仓库和 xlsx 原档后开始检查。');
    expect(screen.queryByRole('heading', { name: '仓库出库导入' })).not.toBeInTheDocument();
    expect(view.container.querySelector('.ds-app-shell')).toBeNull();

    await fillBatchContext();
    await selectFileAndInspect();
    fireEvent.click(screen.getByRole('button', { name: '检查数据' }));

    expect(await screen.findByRole('heading', { name: '检查并确认', level: 3 })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^确认导入/ })).not.toBeDisabled();
    expect(screen.getByText('安徽滁州润佳仓 · 2026-06 数据将整体替换')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: '出库导入确认' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '最近导入' })).not.toBeInTheDocument();
  });

  it('notifies an embedded host only after outbound confirmation succeeds', async () => {
    const calls = installOutboundImportFetch([confirmablePreview()]);
    const onConfirmed = vi.fn();
    render(<OutboundImportWorkspace embedded onConfirmed={onConfirmed} />);

    await fillBatchContext();
    await selectFileAndInspect();
    fireEvent.click(screen.getByRole('button', { name: '检查数据' }));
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
    await selectFileAndInspect();

    fireEvent.click(screen.getByRole('button', { name: '检查数据' }));

    await waitFor(() => expect(href).toBe('/sales/volume/import/conflicts?batchId=OBI-PREVIEW-01'));
    expect(screen.queryByRole('dialog', { name: '出库导入确认' })).not.toBeInTheDocument();
    expect(calls.some((call) => call.url.endsWith('/outbound-import/confirm'))).toBe(false);
    window.removeEventListener('rbos:navigate', listener);
  });

  it('restores a confirmable allowlisted batch from the query parameter and opens confirmation', async () => {
    window.history.pushState({}, '', '/sales/volume?import=1&batchId=OBI-PREVIEW-01');
    const restoredBatch = previewPayload({
      confirmable: true,
      unmatchedSkuCodes: [],
      autoCreatableSkuCodes: [],
      unmatchedSkuMappings: [],
      unmatchedShops: [],
      validationErrors: [],
      matched: { rows: 8, skuCodes: 8, shops: 8 }
    });
    const calls = installOutboundImportFetch([], { restoredBatch });

    render(<OutboundImportPage />);

    expect(await screen.findByRole('dialog', { name: '出库导入确认' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^确认导入/ })).not.toBeDisabled();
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

    expect(await screen.findByText('历史只读')).toBeInTheDocument();
    expect(screen.getByText(/上传、重新检查和确认操作需要出库导入操作权限/)).toBeInTheDocument();
    expect(screen.getAllByText(/六月出库\.xlsx/).length).toBeGreaterThan(0);
    expect(screen.getByText('已恢复历史导入；当前角色不能重新检查或确认导入。')).toBeInTheDocument();
    expect(screen.queryByText('当前角色不能上传或确认仓库出库导入')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '检查数据' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '确认导入' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '重新检查' })).not.toBeInTheDocument();
    const historicalSnapshot = screen.getByLabelText('本次字段与金额快照');
    expect(historicalSnapshot).toHaveTextContent('工作表：历史批次');
    expect(historicalSnapshot).toHaveTextContent('表头：历史批次');
    expect(historicalSnapshot).toHaveTextContent('历史批次未保存字段映射');
    expect(historicalSnapshot).toHaveTextContent('金额未进入本批次');
    expect(historicalSnapshot).not.toHaveTextContent('金额快照');
    expect(calls).toContainEqual({
      method: 'GET',
      url: 'http://127.0.0.1:8787/api/outbound-import/batches/OBI-HISTORY-01',
      contentType: '',
      body: undefined
    });
  });

  it('restores a historical quantity-only batch from its mapping snapshot without reporting a missing amount mapping', async () => {
    window.history.pushState({}, '', '/sales/volume?import=1&batchId=OBI-QUANTITY-ONLY');
    installOutboundImportFetch([], {
      restoredBatch: confirmablePreview({
        batchId: 'OBI-QUANTITY-ONLY',
        status: 'confirmed',
        recheckable: false,
        mapping: {
          sheetName: '出库明细',
          headerRow: 3,
          quantityOnly: true,
          fields: { shopName: '店铺名称', quantity: '货品数量' },
          amount: { mapped: false, snapshotRows: 0, missingRows: 0 }
        }
      })
    });

    render(<OutboundImportPage />);

    const snapshot = await screen.findByLabelText('本次字段与金额快照');
    expect(snapshot).toHaveTextContent('工作表：出库明细');
    expect(snapshot).toHaveTextContent('本次仅导入数量');
    expect(snapshot).not.toHaveTextContent('金额：未映射/历史批次');
  });

  it('opens a replaced monthly batch as a retained audit summary', async () => {
    window.history.pushState({}, '', '/sales/volume?import=1&batchId=OBI-REPLACED');
    installOutboundImportFetch([], {
      restoredBatch: confirmablePreview({
        batchId: 'OBI-REPLACED',
        status: 'replaced',
        confirmable: false,
        recheckable: false,
        sourceFileRequired: false,
        replacedByBatchId: 'OBI-LATEST',
        replacedAt: '2026-08-07T08:00:00.000Z',
        mapping: undefined,
        region: undefined
      })
    });

    render(<OutboundImportPage />);

    expect(await screen.findByRole('dialog', { name: '出库导入确认' })).toBeInTheDocument();
    expect(screen.getByText('该月明细已被后续上传替换；当前仅保留导入审计摘要。')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '确认导入' })).not.toBeInTheDocument();
  });

  it('redirects a restored blocked batch to its conflict center', async () => {
    window.history.pushState({}, '', '/sales/volume?import=1&batchId=OBI-PREVIEW-01');
    installOutboundImportFetch([], { restoredBatch: previewPayload() });
    let href = '';
    const listener = (event: Event) => {
      href = String((event as CustomEvent<{ href: string }>).detail.href);
    };
    window.addEventListener('rbos:navigate', listener);

    render(<OutboundImportPage />);

    await waitFor(() => expect(href).toBe('/sales/volume/import/conflicts?batchId=OBI-PREVIEW-01'));
    expect(screen.queryByRole('dialog', { name: '出库导入确认' })).not.toBeInTheDocument();
    window.removeEventListener('rbos:navigate', listener);
  });

  it('requires the source file instead of restoring confirmation for a legacy batch without source rows', async () => {
    window.history.pushState({}, '', '/sales/volume?import=1&batchId=OBI-PREVIEW-01');
    installOutboundImportFetch([], {
      restoredBatch: confirmablePreview({ recheckable: false, sourceFileRequired: true })
    });
    let href = '';
    const listener = (event: Event) => {
      href = String((event as CustomEvent<{ href: string }>).detail.href);
    };
    window.addEventListener('rbos:navigate', listener);

    render(<OutboundImportPage />);

    expect(await screen.findByText('这次历史导入缺少原始文件，请重新上传文件。')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: '出库导入确认' })).not.toBeInTheDocument();
    expect(href).toBe('');
    window.removeEventListener('rbos:navigate', listener);
  });

  it('routes a recovered voided batch to the read-only conflict state even if stale summary data says confirmable', async () => {
    window.history.pushState({}, '', '/sales/volume?import=1&batchId=OBI-PREVIEW-01');
    installOutboundImportFetch([], {
      restoredBatch: confirmablePreview({ status: 'voided', recheckable: false })
    });
    let href = '';
    const listener = (event: Event) => {
      href = String((event as CustomEvent<{ href: string }>).detail.href);
    };
    window.addEventListener('rbos:navigate', listener);

    render(<OutboundImportPage />);

    await waitFor(() => expect(href).toBe('/sales/volume/import/conflicts?batchId=OBI-PREVIEW-01'));
    expect(screen.queryByRole('dialog', { name: '出库导入确认' })).not.toBeInTheDocument();
    window.removeEventListener('rbos:navigate', listener);
  });

  it('clears a restored confirmation synchronously when the query changes and the new batch fails', async () => {
    const batchA = confirmablePreview({ batchId: 'OBI-A' });
    const calls = installOutboundImportFetch([], {
      restoredBatches: { 'OBI-A': { batch: batchA }, 'OBI-B': { status: 404 } }
    });
    window.history.pushState({}, '', '/sales/volume?import=1&batchId=OBI-A');
    const view = render(<OutboundImportPage />);
    expect(await screen.findByRole('dialog', { name: '出库导入确认' })).toBeInTheDocument();

    window.history.pushState({}, '', '/sales/volume?import=1&batchId=OBI-B');
    view.rerender(<OutboundImportPage />);
    expect(screen.queryByRole('dialog', { name: '出库导入确认' })).not.toBeInTheDocument();
    expect(await screen.findByText('找不到这次导入。')).toBeInTheDocument();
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
    expect(screen.queryByRole('button', { name: '检查数据' })).not.toBeInTheDocument();

    selectDataMonth('2026-05');
    expect(screen.getByLabelText('月份起止时间')).toHaveTextContent('2026-05-01 至 2026-05-31');

    await fillBatchContext({ warehouseName: '湖南郴州景发仓' });
    expect(screen.getByLabelText('月份起止时间')).toHaveTextContent('2026-06-01 至 2026-06-30');

    await selectFileAndInspect('郴州豆奶.xlsx');
    fireEvent.click(screen.getByRole('button', { name: '检查数据' }));

    await screen.findByRole('dialog', { name: '出库导入确认' });
    expect(screen.getByLabelText('出库导入检查结果')).toHaveTextContent('导入设定');
    expect(screen.getByRole('button', { name: '导入手工订单' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '线下店铺' })).toHaveAttribute('aria-pressed', 'false');
    const previewParams = outboundPreviewFileParams(calls);
    expect(previewParams?.get('sourceFilename')).toBe('郴州豆奶.xlsx');
    expect(previewParams?.get('warehouseId')).toBe('WH-JF');
    expect(previewParams?.get('settlementMonth')).toBe('2026-06');
    expect(previewParams?.get('sourceType')).toBe('manual_order');
    expect(previewParams?.get('sheetName')).toBe('出库明细');
    expect(previewParams?.get('headerRow')).toBe('3');
    expect(previewParams?.get('workbookFingerprint')).toBe('sha256:workbook-fixture');
    expect(JSON.parse(previewParams?.get('fields') ?? '{}')).toMatchObject({ shopName: '店铺名称', skuCode: '货品编码', salesAmount: '实付金额' });
  });

  it('requires reading the workbook before preview, applies its recommended mapping, and keeps amount detection visible', async () => {
    const calls = installOutboundImportFetch([confirmablePreview()]);
    render(<OutboundImportPage />);
    await fillBatchContext();

    fireEvent.change(screen.getByLabelText('选择仓库出库 xlsx 文件'), {
      target: { files: [new File(['xlsx'], '六月出库.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })] }
    });

    expect(screen.queryByRole('button', { name: '检查数据' })).not.toBeInTheDocument();
    expect(calls.some((call) => call.url.includes('/outbound-import/preview-file'))).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: '读取工作簿' }));
    expect(await screen.findByLabelText('工作簿字段映射')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: '工作表' })).toHaveValue('出库明细');
    expect(screen.getByRole('combobox', { name: '表头行' })).toHaveValue('3');
    expect(screen.getAllByText('系统建议，已确认').length).toBeGreaterThan(0);
    expect(screen.getByText('金额已设置')).toBeInTheDocument();
    expect(screen.getByText('“实付金额”按包裹计入。')).toBeInTheDocument();
    expect(screen.queryByText(/检查后会显示可导入和缺失行数/)).not.toBeInTheDocument();
    expect(screen.getAllByText(/实付金额/).length).toBeGreaterThan(0);
    expect(screen.getByRole('combobox', { name: '收货地域（省/市/区）' })).toHaveValue('收货地区');
    expect(screen.getByText('优先选择收货地区/地域列；没有时再选择可用的收货地址')).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: '收货省份' })).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: '收货城市' })).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: '收货区县' })).not.toBeInTheDocument();
    expect(calls.some((call) => call.url.includes('/outbound-import/inspect-file?sourceFilename=%E5%85%AD%E6%9C%88%E5%87%BA%E5%BA%93.xlsx&warehouseId=WH-RJ'))).toBe(true);

    fireEvent.click(screen.getByRole('combobox', { name: '店铺' }));
    fireEvent.click(screen.getByRole('option', { name: '不匹配' }));
    expect(screen.getByText('需要选择')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '检查数据' })).toBeDisabled();
  });

  it('clears the stale workbook-reading message when its scope changes before inspection finishes', async () => {
    let resolveInspection!: (response: Response) => void;
    const inspectionResponse = new Promise<Response>((resolve) => { resolveInspection = resolve; });
    installOutboundImportFetch([], { inspectionResponse });
    render(<OutboundImportPage />);
    await fillBatchContext();
    fireEvent.change(screen.getByLabelText('选择仓库出库 xlsx 文件'), {
      target: { files: [new File(['xlsx'], '六月出库.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })] }
    });
    fireEvent.click(screen.getByRole('button', { name: '读取工作簿' }));
    expect(await screen.findByText('正在读取工作簿结构；不会写入任何出库记录。')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('combobox', { name: '导入仓库' }));
    fireEvent.click(await screen.findByRole('option', { name: '湖南郴州景发仓' }));
    expect(screen.queryByText('正在读取工作簿结构；不会写入任何出库记录。')).not.toBeInTheDocument();

    resolveInspection(jsonResponse({ data: workbookInspectionPayload() }, 201));
    await waitFor(() => expect(screen.queryByLabelText('工作簿字段映射')).not.toBeInTheDocument());
  });

  it('invalidates a checked preview when its workbook sheet, header, or mapping changes', async () => {
    const calls = installOutboundImportFetch([confirmablePreview()]);
    render(<OutboundImportPage />);
    await fillBatchContext();
    await selectFileAndInspect();
    fireEvent.click(screen.getByRole('button', { name: '检查数据' }));
    expect(await screen.findByRole('dialog', { name: '出库导入确认' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '关闭' }));

    fireEvent.click(screen.getByRole('combobox', { name: '表头行' }));
    fireEvent.click(screen.getByRole('option', { name: /第 5 行/ }));

    expect(screen.getByText('导入范围、文件或字段映射已变更，请重新检查。')).toBeInTheDocument();
    expect(screen.queryByText('最近导入')).not.toBeInTheDocument();
    expect(calls.filter((call) => call.url.includes('/outbound-import/preview-file'))).toHaveLength(1);
  });

  it('shows the checked workbook mapping and amount snapshot before confirmation', async () => {
    installOutboundImportFetch([
      confirmablePreview({
        mapping: {
          sheetName: '出库明细',
          headerRow: 3,
          fields: { shopName: '店铺名称', skuCode: '货品编码', quantity: '货品数量', orderNo: '订单编号', shippedAt: '发货日期', salesAmount: '实付金额' },
          amount: { mapped: true, sourceColumn: '实付金额', granularity: 'package', snapshotRows: 7, missingRows: 1 }
        }
      })
    ]);
    render(<OutboundImportPage />);
    await fillBatchContext();
    await selectFileAndInspect();
    fireEvent.click(screen.getByRole('button', { name: '检查数据' }));

    const snapshot = await screen.findByLabelText('本次字段与金额快照');
    expect(snapshot).toHaveTextContent('工作表：出库明细');
    expect(snapshot).toHaveTextContent('表头：第 3 行');
    expect(snapshot).toHaveTextContent('字段映射：店铺→店铺名称；货品编号→货品编码；出库数量→货品数量；订单号→订单编号；出库日期→发货日期；销售金额→实付金额');
    expect(snapshot).toHaveTextContent('金额快照 7/8 行');
    expect(screen.getByText('金额可导入 7 行')).toBeInTheDocument();
    expect(screen.getAllByText(/来源列“实付金额”，同一订单\/包裹只计算一次/).length).toBeGreaterThan(0);
  });

  it('keeps a sanitized amount snapshot useful without rendering an undefined source column', async () => {
    installOutboundImportFetch([
      confirmablePreview({
        mapping: {
          sheetName: '出库明细',
          headerRow: 3,
          fields: { shopName: '店铺名称', quantity: '货品数量' },
          amount: { mapped: true, granularity: 'line', snapshotRows: 6, missingRows: 2 }
        }
      })
    ]);
    render(<OutboundImportPage />);
    await fillBatchContext();
    await selectFileAndInspect();
    fireEvent.click(screen.getByRole('button', { name: '检查数据' }));

    const snapshot = await screen.findByLabelText('本次字段与金额快照');
    expect(snapshot).toHaveTextContent('金额快照 6/8 行');
    expect(screen.getByText(/金额来源列已脱敏，按每行记录计算/)).toBeInTheDocument();
    expect(snapshot).not.toHaveTextContent('undefined');
  });

  it('always imports quantity and amount without exposing a quantity-only mode', async () => {
    const calls = installOutboundImportFetch([confirmablePreview({
      mapping: {
        sheetName: '出库明细',
        headerRow: 3,
        fields: { salesAmount: '实付金额' },
        amount: { mapped: true, sourceColumn: '实付金额', granularity: 'line', snapshotRows: 8, missingRows: 0 }
      }
    })]);
    render(<OutboundImportPage />);
    await fillBatchContext();
    await selectFileAndInspect();
    expect(screen.queryByRole('button', { name: '导入金额' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '仅导入数量' })).not.toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: '销售金额' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: '检查数据' }));
    await waitFor(() => expect(calls.filter((call) => call.url.includes('/outbound-import/preview-file'))).toHaveLength(1));
    const params = new URL(calls.filter((call) => call.url.includes('/outbound-import/preview-file')).at(-1)?.url ?? 'http://test').searchParams;
    expect(params.has('quantityOnly')).toBe(false);
    expect(JSON.parse(params.get('fields') ?? '{}')).toMatchObject({ salesAmount: '实付金额' });
    expect((await screen.findByLabelText('本次字段与金额快照'))).toHaveTextContent('金额快照');
  });

  it('dismisses the preview operation when a stale preview response arrives after mapping changes', async () => {
    let resolvePreview!: (response: Response) => void;
    const pendingPreview = new Promise<Response>((resolve) => { resolvePreview = resolve; });
    installOutboundImportFetch([], { previewFileResponse: pendingPreview });
    render(<OutboundImportPage />);
    await fillBatchContext();
    await selectFileAndInspect();
    fireEvent.click(screen.getByRole('button', { name: '检查数据' }));
    await waitFor(() => expect(getNotifications().some((item) => item.open && item.tone === 'loading' && item.dedupeKey === 'outbound-import-preview')).toBe(true));

    fireEvent.click(screen.getByRole('combobox', { name: '店铺' }));
    fireEvent.click(screen.getByRole('option', { name: '不匹配' }));
    resolvePreview(jsonResponse({ data: confirmablePreview() }, 201));

    await waitFor(() => expect(getNotifications().filter((item) => item.open && item.tone === 'loading' && item.dedupeKey === 'outbound-import-preview')).toEqual([]));
    expect(screen.queryByRole('dialog', { name: '出库导入确认' })).not.toBeInTheDocument();
  });

  it('does not let an old stale preview dismiss the operation started by a newer preview', async () => {
    let resolveOldPreview!: (response: Response) => void;
    let resolveNewPreview!: (response: Response) => void;
    const oldPreview = new Promise<Response>((resolve) => { resolveOldPreview = resolve; });
    const newPreview = new Promise<Response>((resolve) => { resolveNewPreview = resolve; });
    installOutboundImportFetch([], { previewFileResponse: (callNumber) => callNumber === 1 ? oldPreview : newPreview });
    render(<OutboundImportPage />);
    await fillBatchContext();
    await selectFileAndInspect();

    fireEvent.click(screen.getByRole('button', { name: '检查数据' }));
    await waitFor(() => expect(getNotifications().some((item) => item.open && item.tone === 'loading' && item.dedupeKey === 'outbound-import-preview')).toBe(true));
    fireEvent.click(screen.getByRole('combobox', { name: '店铺' }));
    fireEvent.click(screen.getByRole('option', { name: '不匹配' }));
    fireEvent.click(screen.getByRole('combobox', { name: '店铺' }));
    fireEvent.click(screen.getByRole('option', { name: '店铺名称' }));
    fireEvent.click(screen.getByRole('button', { name: '检查数据' }));
    await waitFor(() => expect(getNotifications().some((item) => item.open && item.tone === 'loading' && item.dedupeKey === 'outbound-import-preview')).toBe(true));

    resolveOldPreview(jsonResponse({ data: confirmablePreview() }, 201));
    await waitFor(() => expect(getNotifications().some((item) => item.open && item.tone === 'loading' && item.dedupeKey === 'outbound-import-preview')).toBe(true));
    resolveNewPreview(jsonResponse({ data: confirmablePreview() }, 201));
    await waitFor(() => expect(getNotifications().filter((item) => item.open && item.tone === 'loading' && item.dedupeKey === 'outbound-import-preview')).toEqual([]));
  });

  it('opens matched mapping drawer without selecting an import file', async () => {
    const calls = installOutboundImportFetch([]);

    render(<OutboundImportPage />);

    fireEvent.click(screen.getByRole('button', { name: '查看系统已有映射' }));

    expect(await screen.findByRole('dialog', { name: '已匹配映射' })).toBeInTheDocument();
    expect(await screen.findByText('SHIP-MAP-01')).toBeInTheDocument();
    expect(screen.getByText('山药米饮组合装')).toBeInTheDocument();
    expect(screen.getByText('已匹配')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '店铺匹配' }));
    expect(await screen.findByText('别名原始店')).toBeInTheDocument();
    expect(screen.getAllByText('馥植广荟官方旗舰店').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: '仓库匹配' }));
    expect(await screen.findByText(/页面选择的仓库优先/)).toBeInTheDocument();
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

    await selectFileAndInspect();
    fireEvent.click(screen.getByRole('button', { name: '检查数据' }));

    await screen.findByRole('dialog', { name: '出库导入确认' });
    expect(screen.getByRole('group', { name: '导入设定' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '线下店铺' }));
    expect(screen.getByRole('button', { name: '导入手工订单' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: '线下店铺' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: '重新检查' }));

    await waitFor(() => expect(calls.filter((call) => call.url.includes('/outbound-import/preview-file'))).toHaveLength(2));
    expect(new URL(calls.filter((call) => call.url.includes('/outbound-import/preview-file')).at(-1)?.url ?? 'http://test').searchParams.get('sourceType')).toBe('offline_shop');
  });

  it('requires re-preview before confirming after the drawer source type changes', async () => {
    installOutboundImportFetch([
      previewPayload({
        confirmable: true,
        sourceType: 'manual_order',
        sourceLabel: '导入手工订单',
        unmatchedSkuCodes: [],
        autoCreatableSkuCodes: [],
        unmatchedSkuMappings: [],
        unmatchedShops: [],
        matched: { rows: 8, skuCodes: 8, shops: 8 }
      })
    ]);

    render(<OutboundImportPage />);
    await fillBatchContext();

    await selectFileAndInspect();
    fireEvent.click(screen.getByRole('button', { name: '检查数据' }));

    expect(await screen.findByRole('button', { name: /^确认导入/ })).not.toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '线下店铺' }));

    expect(screen.getByRole('button', { name: /^确认导入/ })).toBeDisabled();
    expect(screen.getByText('导入设定已变更，需重新检查')).toBeInTheDocument();
    expect(screen.getByText('导入设定变更后必须重新检查；确认前不会使用旧批次写入。')).toBeInTheDocument();
  });

  it('invalidates an old confirmable preview when re-preview fails', async () => {
    const calls = installOutboundImportFetch(
      [
        previewPayload({
          confirmable: true,
          unmatchedSkuCodes: [],
          autoCreatableSkuCodes: [],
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

    await selectFileAndInspect();
    fireEvent.click(screen.getByRole('button', { name: '检查数据' }));

    expect(await screen.findByRole('button', { name: /^确认导入/ })).not.toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '重新检查' }));

    expect(await screen.findByText('重新检查失败，旧检查结果已失效。')).toBeInTheDocument();
    expect(getNotifications()).toEqual(expect.arrayContaining([expect.objectContaining({ dedupeKey: 'outbound-import-preview', tone: 'error' })]));
    await waitFor(() => expect(screen.queryByRole('button', { name: /^确认导入/ })).not.toBeInTheDocument());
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

    await selectFileAndInspect();
    fireEvent.click(screen.getByRole('button', { name: '检查数据' }));

    await screen.findByRole('dialog', { name: '出库导入确认' });
    fireEvent.click(screen.getByRole('button', { name: '线下店铺' }));
    fireEvent.click(screen.getByRole('button', { name: '关闭' }));

    await selectFileAndInspect('下一批.xlsx');
    fireEvent.click(screen.getByRole('button', { name: '检查数据' }));

    await waitFor(() => expect(calls.filter((call) => call.url.includes('/outbound-import/preview-file'))).toHaveLength(2));
    const secondPreviewParams = new URL(calls.filter((call) => call.url.includes('/outbound-import/preview-file')).at(-1)?.url ?? 'http://test').searchParams;
    expect(secondPreviewParams.get('sourceFilename')).toBe('下一批.xlsx');
    expect(secondPreviewParams.get('sourceType')).toBe('manual_order');
  });

  it('wraps batch settings before the sidebar can clip the import form', () => {
    const css = readFileSync('src/features/inventory/OutboundPages.css', 'utf8');
    const batchBreakpoint = css.match(/@media \(max-width: 1120px\)\s*{[\s\S]*?\.outbound-page__batch-grid\s*{[^}]+}/)?.[0] ?? '';

    expect(batchBreakpoint).toContain('grid-template-columns: minmax(220px, 1fr) minmax(150px, 0.8fr);');
  });

  it('does not let check-bar copy colors override the shared primary button', () => {
    const css = readFileSync('src/features/inventory/OutboundPages.css', 'utf8');

    expect(css).toContain('.outbound-page__check-bar > div:first-child > span');
    expect(css).not.toMatch(/\.outbound-page__check-bar\s+span\s*[{,]/);
  });

  it('does not retain styling for the removed amount mode control', () => {
    const css = readFileSync('src/features/inventory/OutboundPages.css', 'utf8');

    expect(css).not.toContain('.outbound-page__amount-decision > .ds-segmented-control');
  });

  it('requires every pending good to be manually confirmed before final import confirmation', async () => {
    const pendingGoodsPreview = confirmablePreview({
      unmatchedSkuCodes: ['SKU-SECOND', 'SKU-UNKNOWN'],
      autoCreatableSkuCodes: ['SKU-SECOND', 'SKU-UNKNOWN'],
      unmatchedSkuMappings: [
        { skuCode: 'SKU-UNKNOWN', productName: '山药米饮' },
        { skuCode: 'SKU-SECOND', productName: '豆奶' }
      ]
    });
    const calls = installOutboundImportFetch([pendingGoodsPreview]);
    render(<OutboundImportPage />);
    await fillBatchContext();
    await selectFileAndInspect();
    fireEvent.click(screen.getByRole('button', { name: '检查数据' }));

    expect(await screen.findByText('将创建 2 个待校正货品')).toBeInTheDocument();
    const confirmButton = screen.getByRole('button', { name: '确认导入并创建 2 个待校正货品' });
    expect(confirmButton).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: /确认创建货品编号 SKU-UNKNOWN/ }));
    expect(confirmButton).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: /确认创建货品编号 SKU-SECOND/ }));
    expect(confirmButton).not.toBeDisabled();
    fireEvent.click(confirmButton);

    await waitFor(() => expect(calls).toContainEqual(expect.objectContaining({
      method: 'POST',
      url: 'http://127.0.0.1:8787/api/outbound-import/confirm',
      body: { batchId: 'OBI-PREVIEW-01', confirmedPendingGoodsCodes: ['SKU-UNKNOWN', 'SKU-SECOND'] }
    })));
  });

  it('confirms a fully matched preview through the formal confirm endpoint', async () => {
    const calls = installOutboundImportFetch([confirmablePreview()]);

    render(<OutboundImportPage />);
    await fillBatchContext();
    await selectFileAndInspect();
    fireEvent.click(screen.getByRole('button', { name: '检查数据' }));

    const confirmButton = await screen.findByRole('button', { name: '确认导入' });
    expect(confirmButton).not.toBeDisabled();
    fireEvent.click(confirmButton);

    await waitFor(() =>
      expect(calls).toContainEqual({
        method: 'POST',
        url: 'http://127.0.0.1:8787/api/outbound-import/confirm',
        contentType: 'application/json',
        body: { batchId: 'OBI-PREVIEW-01', confirmedPendingGoodsCodes: [] }
      })
    );
    expect(await screen.findByText(/出库导入完成：写入 8 行，覆盖当前有效数据 4 行，清理旧明细 6 行、旧批次 2 个/)).toBeInTheDocument();
    expect(getNotifications()).toEqual(expect.arrayContaining([expect.objectContaining({ dedupeKey: 'outbound-import-confirm', tone: 'success' })]));
  });

});
