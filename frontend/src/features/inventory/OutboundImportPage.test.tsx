import { readFileSync } from 'node:fs';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureApiClient } from '../../api/client';
import type { RouteDefinition } from '../../app/routes';
import { getNotifications, resetNotificationsForTests } from '../../design-system';
import { setRuntimePermissions } from '../../lib/permission';
import { businessDateInShanghai } from '../../lib/businessDate';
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

async function expectFloatingNotification(text: string) {
  await waitFor(() => expect(getNotifications().some((notice) => String(notice.message).includes(text))).toBe(true));
}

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
            columns: ['系统单号', '平台子单号', '店铺名称', '货品编码', '货品数量', '订单编号', '发货日期', '实付金额', '收货地区', '收货地址'],
            sampleRows: [{ 系统单号: 'SYS-1', 平台子单号: 'SUB-1', 店铺名称: '原始抖音店', 货品编码: 'SKU-UNKNOWN', 货品数量: 1, 订单编号: 'SO-1', 发货日期: '2026-06-03', 实付金额: 99, 收货地区: '广东省 深圳市 南山区', 收货地址: '21' }],
            recommendedFields: { systemOrderNo: '系统单号', sourceSubOrderNo: '平台子单号', shopName: '店铺名称', skuCode: '货品编码', quantity: '货品数量', orderNo: '订单编号', shippedAt: '发货日期', salesAmount: '实付金额', shippingAddress: '收货地区' },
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
    writeMode: 'incremental',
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
    batchResponses?: Record<string, Array<Record<string, unknown>>>;
    warehouseCodePreview?: WarehouseCodePreviewFactory;
    inspection?: Record<string, unknown>;
    inspectionResponse?: Promise<Response>;
    sourceArchiveResponse?: Promise<Response>;
    sourceArchiveResponses?: Array<{ status: number; payload: unknown }>;
    confirmResponse?: Promise<Response>;
    confirmResponses?: Array<{ status: number; payload: unknown }>;
    templateFields?: Record<string, string>;
  } = {}
) {
  const calls: FetchCall[] = [];
  const warehouseCodePreview = options.warehouseCodePreview ?? defaultWarehouseCodePreview;
  let previewFileCallCount = 0;
  let outboundTemplate = {
    id: 'IT-OUTBOUND-V1', templateKey: 'IT-OUTBOUND', version: 1, name: '测试出库模板', kind: 'outbound', status: 'active',
    sourceFilename: '空模板.xlsx', sheetName: '出库明细', headerRow: 3,
    columns: ['系统单号', '平台子单号', '店铺名称', '货品编码', '货品数量', '订单编号', '发货日期', '实付金额', '收货地区'],
    fields: options.templateFields ?? { systemOrderNo: '系统单号', sourceSubOrderNo: '平台子单号', shopName: '店铺名称', skuCode: '货品编码', quantity: '货品数量', orderNo: '订单编号', shippedAt: '发货日期', salesAmount: '实付金额', shippingAddress: '收货地区' },
    amountGranularity: 'package', legacyTemplateType: 'jingfa_chenzhou', createdAt: '2026-08-13T00:00:00.000Z', createdBy: '测试管理员'
  };
  let outboundBindingVersion = 1;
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

    if (new URL(url).pathname.endsWith('/import-templates') && method === 'GET') {
      return jsonResponse({ data: [outboundTemplate] });
    }

    if (new URL(url).pathname.endsWith('/import-template-bindings/outbound') && method === 'GET') {
      const warehouseId = new URL(url).pathname.split('/').at(-3) ?? 'WH-RJ';
      return jsonResponse({ data: { warehouseId, kind: 'outbound', templateId: outboundTemplate.id, bindingVersion: outboundBindingVersion, updatedAt: '2026-08-13T00:00:00.000Z', updatedBy: '测试管理员', template: outboundTemplate } });
    }

    if (new URL(url).pathname.endsWith('/import-templates/outbound/current') && method === 'PUT') {
      const warehouseId = new URL(url).pathname.split('/').at(-4) ?? 'WH-RJ';
      outboundBindingVersion += 1;
      outboundTemplate = {
        ...outboundTemplate,
        id: `IT-OUTBOUND-V${outboundBindingVersion}`,
        version: outboundBindingVersion,
        name: body.name,
        sourceFilename: body.sourceFilename,
        sheetName: body.sheetName,
        headerRow: body.headerRow,
        columns: body.columns,
        fields: body.fields,
        amountGranularity: body.amountGranularity
      };
      return jsonResponse({ data: { warehouseId, kind: 'outbound', templateId: outboundTemplate.id, bindingVersion: outboundBindingVersion, updatedAt: '2026-08-15T00:00:00.000Z', updatedBy: '测试管理员', template: outboundTemplate } });
    }

    if (new URL(url).pathname.includes('/outbound-import/batches/') && method === 'GET') {
      const batchId = decodeURIComponent(new URL(url).pathname.split('/').at(-1) ?? '');
      const sequenced = options.batchResponses?.[batchId]?.shift();
      if (sequenced) return jsonResponse({ data: sequenced });
      const configured = options.restoredBatches?.[batchId];
      if (configured?.status && configured.status !== 200) {
        return jsonResponse({ error: { code: 'NOT_FOUND', message: '找不到这次导入。' } }, configured.status);
      }
      return jsonResponse({ data: configured?.batch ?? options.restoredBatch ?? previewPayload({ batchId }) });
    }

    if (url.includes('/outbound-import/source-files') && method === 'POST') {
      if (options.sourceArchiveResponse) return options.sourceArchiveResponse;
      const configured = options.sourceArchiveResponses?.shift();
      if (configured) return jsonResponse(configured.payload, configured.status);
      const params = new URL(url).searchParams;
      return jsonResponse({ data: {
        sourceFileId: 'OSF-TEST-01',
        sourceFilename: params.get('sourceFilename') ?? '润佳仓出库.xlsx',
        warehouseId: params.get('warehouseId'),
        createdAt: '2026-09-07T00:00:00.000Z',
        uploadedBy: '测试管理员',
        byteSize: 4,
        sha256: 'test-sha256'
      } }, 201);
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
      if (options.confirmResponse) return options.confirmResponse;
      const configured = options.confirmResponses?.shift();
      if (configured) return jsonResponse(configured.payload, configured.status);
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

    if (url.endsWith('/warehouse-shop-mappings') && method === 'GET') {
      return jsonResponse({
        data: [
          {
            id: 'WH-SHOP-001',
            warehouseId: 'WH-RJ',
            warehouseName: '安徽滁州润佳仓',
            shopId: 'SHOP-DY-FZGH',
            shopCode: 'SHOP-DY-FZGH',
            platform: '抖音店铺',
            shop: '馥植广荟官方旗舰店',
            matchingCode: '库存来源店铺值',
            normalizedMatchingCode: '库存来源店铺值',
            status: '启用'
          }
        ]
      });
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
  await selectDataMonth(input.month ?? '2026-06');
  fireEvent.click(await screen.findByRole('combobox', { name: '导入仓库' }));
  fireEvent.click(await screen.findByRole('option', { name: input.warehouseName ?? '安徽滁州润佳仓' }));
}

async function selectFileAndInspect(name = '润佳仓出库.xlsx') {
  fireEvent.change(screen.getByLabelText('选择仓库出库 xlsx 文件'), {
    target: { files: [new File(['xlsx'], name, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })] }
  });
  await screen.findByLabelText('当前模板匹配结果');
  await screen.findByLabelText('字段映射');
}

async function selectDataMonth(month: string) {
  const [year, monthNumber] = month.split('-').map(Number);
  fireEvent.click(screen.getByRole('button', { name: /数据月份/ }));
  fireEvent.click(screen.getByRole('gridcell', { name: `${year}年${monthNumber}月` }));
  await waitFor(() => expect(screen.queryByRole('gridcell', { name: `${year}年${monthNumber}月` })).not.toBeInTheDocument());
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

  it('automatically previews a valid uploaded workbook without confirming it', async () => {
    const calls = installOutboundImportFetch([confirmablePreview({ settlementMonth: '2026-06' })]);
    const view = render(<OutboundImportWorkspace embedded />);

    expect(screen.queryByLabelText('出库导入说明')).not.toBeInTheDocument();
    expect(screen.getByRole('list', { name: '流程步骤' })).toHaveTextContent('1. 文件2. 映射3. 检查4. 确认');
    expect(view.container.querySelector('[aria-current=step]')).toHaveTextContent('1. 文件');
    expect(screen.queryByRole('heading', { name: '仓库出库导入' })).not.toBeInTheDocument();
    expect(view.container.querySelector('.ds-app-shell')).toBeNull();

    await fillBatchContext();
    await selectFileAndInspect();

    expect(await screen.findByRole('heading', { name: '检查并确认', level: 3 })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^确认导入/ })).not.toBeDisabled();
    expect(screen.getByText('将替换 4 行、12 件原数据；确认前不会写入。')).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: '出库导入确认' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '最近导入' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '检查数据' })).not.toBeInTheDocument();
    expect(calls.filter((call) => call.url.includes('/outbound-import/preview-file'))).toHaveLength(1);
    expect(calls.some((call) => call.url.endsWith('/outbound-import/confirm'))).toBe(false);
  });

  it('archives the selected workbook before inspection and reuses the archived id for inspection and preview', async () => {
    const calls = installOutboundImportFetch([confirmablePreview({ settlementMonth: '2026-06' })]);
    render(<OutboundImportWorkspace embedded />);

    await fillBatchContext();
    await selectFileAndInspect();

    const archiveCall = calls.find((call) => call.url.includes('/outbound-import/source-files'));
    expect(archiveCall).toMatchObject({ method: 'POST', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const inspectCall = calls.find((call) => call.url.includes('/outbound-import/inspect-file'));
    const previewCall = calls.find((call) => call.url.includes('/outbound-import/preview-file'));
    expect(inspectCall).toMatchObject({ method: 'POST', contentType: 'application/json', body: {} });
    expect(previewCall).toMatchObject({ method: 'POST', contentType: 'application/json', body: {} });
    expect(new URL(inspectCall?.url ?? 'http://test').searchParams.get('sourceFileId')).toBe('OSF-TEST-01');
    expect(new URL(previewCall?.url ?? 'http://test').searchParams.get('sourceFileId')).toBe('OSF-TEST-01');
  });

  it('archives the in-memory original again when switching to another warehouse', async () => {
    const calls = installOutboundImportFetch([confirmablePreview()], {
      sourceArchiveResponses: [
        { status: 201, payload: { data: { sourceFileId: 'OSF-RJ', sourceFilename: '切仓.xlsx', warehouseId: 'WH-RJ', createdAt: '2026-09-07T00:00:00.000Z', uploadedBy: '测试管理员', byteSize: 4, sha256: 'rj' } } },
        { status: 201, payload: { data: { sourceFileId: 'OSF-JF', sourceFilename: '切仓.xlsx', warehouseId: 'WH-JF', createdAt: '2026-09-07T00:01:00.000Z', uploadedBy: '测试管理员', byteSize: 4, sha256: 'jf' } } }
      ]
    });
    render(<OutboundImportWorkspace embedded />);

    await fillBatchContext();
    await selectFileAndInspect('切仓.xlsx');
    fireEvent.click(await screen.findByRole('button', { name: '收起检查结果' }));
    await screen.findByRole('combobox', { name: '导入仓库' });
    fireEvent.click(screen.getByRole('combobox', { name: '导入仓库' }));
    fireEvent.click(await screen.findByRole('option', { name: '湖南郴州景发仓' }));

    await waitFor(() => expect(calls.filter((call) => call.url.includes('/outbound-import/source-files'))).toHaveLength(2));
    const archiveCalls = calls.filter((call) => call.url.includes('/outbound-import/source-files'));
    expect(new URL(archiveCalls[1]!.url).searchParams.get('warehouseId')).toBe('WH-JF');
    await waitFor(() => expect(calls.filter((call) => call.url.includes('/outbound-import/inspect-file')).at(-1)?.url).toContain('sourceFileId=OSF-JF'));
  });

  it('keeps the original warehouse selected when a restored original cannot be re-archived from this browser', async () => {
    const calls = installOutboundImportFetch([], { inspection: workbookInspectionPayload({ sourceFileId: 'OSF-RJ' }) });
    render(<OutboundImportWorkspace embedded restoreSourceFileId="OSF-RJ" restoreSourceFilename="已归档.xlsx" restoreWarehouseId="WH-RJ" />);

    await screen.findByLabelText('字段映射');
    fireEvent.click(screen.getByRole('combobox', { name: '导入仓库' }));
    fireEvent.click(await screen.findByRole('option', { name: '湖南郴州景发仓' }));

    expect(await screen.findByText('当前原始文件已归档到原仓库；请重新选择文件后再切换仓库。')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: '导入仓库' })).toHaveValue('WH-RJ');
    expect(calls.filter((call) => call.url.includes('/outbound-import/source-files'))).toHaveLength(0);
  });

  it('uses the re-assigned source id returned while assigning an unallocated original to its first warehouse', async () => {
    const calls = installOutboundImportFetch([confirmablePreview({ sourceFileId: 'OSF-JF' })], {
      inspection: workbookInspectionPayload({ sourceFileId: 'OSF-JF' })
    });
    render(<OutboundImportWorkspace embedded restoreSourceFileId="OSF-UNALLOCATED" restoreSourceFilename="待分配.xlsx" />);

    await fillBatchContext({ warehouseName: '湖南郴州景发仓' });
    await waitFor(() => expect(calls.some((call) => call.url.includes('/outbound-import/inspect-file') && call.url.includes('sourceFileId=OSF-UNALLOCATED') && call.url.includes('warehouseId=WH-JF'))).toBe(true));
    await waitFor(() => expect(outboundPreviewFileParams(calls)?.get('sourceFileId')).toBe('OSF-JF'));
    expect(calls.filter((call) => call.url.includes('/outbound-import/source-files'))).toHaveLength(0);
  });

  it('keeps the re-assigned source id when first-warehouse inspection fails after the server re-archives it', async () => {
    const onStateChange = vi.fn();
    installOutboundImportFetch([], {
      inspectionResponse: Promise.resolve(jsonResponse({ error: { code: 'INVALID_WORKBOOK', message: '解析失败', details: { sourceFileId: 'OSF-JF-REASSIGNED' } } }, 422))
    });
    render(<OutboundImportWorkspace embedded onStateChange={onStateChange} restoreSourceFileId="OSF-UNALLOCATED" restoreSourceFilename="待分配.xlsx" />);

    await fillBatchContext({ warehouseName: '湖南郴州景发仓' });
    await waitFor(() => expect(onStateChange).toHaveBeenLastCalledWith(expect.objectContaining({ sourceFileId: 'OSF-JF-REASSIGNED', warehouseId: 'WH-JF' })));
  });

  it('keeps the replacement source id supplied with a preview failure', async () => {
    const onStateChange = vi.fn();
    installOutboundImportFetch([], {
      previewFileFailureAtCall: 1,
      previewFileFailurePayload: { error: { code: 'OUTBOUND_PREVIEW_FAILED', message: '检查失败', details: { sourceFileId: 'OSF-PREVIEW-REASSIGNED' } } }
    });
    render(<OutboundImportWorkspace embedded onStateChange={onStateChange} />);

    await fillBatchContext();
    await selectFileAndInspect('预览失败.xlsx');
    await waitFor(() => expect(onStateChange).toHaveBeenLastCalledWith(expect.objectContaining({ sourceFileId: 'OSF-PREVIEW-REASSIGNED', warehouseId: 'WH-RJ' })));
  });

  it('does not inspect an unarchived workbook and makes a failed archive retryable', async () => {
    const calls = installOutboundImportFetch([], {
      sourceArchiveResponses: [{ status: 500, payload: { error: { code: 'SOURCE_ARCHIVE_FAILED', message: '保存失败' } } }]
    });
    render(<OutboundImportWorkspace embedded />);

    await fillBatchContext();
    fireEvent.change(screen.getByLabelText('选择仓库出库 xlsx 文件'), {
      target: { files: [new File(['xlsx'], '保存失败.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })] }
    });
    expect(await screen.findByText('原始文件尚未归档')).toBeInTheDocument();
    expect(calls.some((call) => call.url.includes('/outbound-import/inspect-file'))).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: '重试保存原始文件' }));
    await screen.findByLabelText('当前模板匹配结果');
    expect(calls.filter((call) => call.url.includes('/outbound-import/source-files'))).toHaveLength(2);
  });

  it('keeps an archived original available when later workbook inspection fails', async () => {
    const calls = installOutboundImportFetch([], {
      inspectionResponse: Promise.resolve(jsonResponse({ error: { code: 'INVALID_WORKBOOK', message: '解析失败' } }, 422))
    });
    render(<OutboundImportWorkspace embedded />);

    await fillBatchContext();
    fireEvent.change(screen.getByLabelText('选择仓库出库 xlsx 文件'), {
      target: { files: [new File(['xlsx'], '解析失败.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })] }
    });
    await waitFor(() => expect(calls.some((call) => call.url.includes('/outbound-import/inspect-file'))).toBe(true));
    expect(screen.getByText('原始文件已归档；等待选择导入仓库。')).toBeInTheDocument();
    expect(calls.some((call) => call.url.includes('/outbound-import/source-files'))).toBe(true);
    expect(calls.some((call) => call.url.includes('/outbound-import/preview-file'))).toBe(false);
  });

  it('explains that a retired archived original was replaced instead of offering a stale restore', async () => {
    installOutboundImportFetch([], {
      inspectionResponse: Promise.resolve(jsonResponse({ error: { code: 'OUTBOUND_SOURCE_FILE_CONTENT_RETIRED', message: '原件已替换' } }, 410))
    });
    render(<OutboundImportWorkspace embedded />);

    await fillBatchContext();
    fireEvent.change(screen.getByLabelText('选择仓库出库 xlsx 文件'), {
      target: { files: [new File(['xlsx'], '已替换.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })] }
    });
    expect(await screen.findByText('该原始文件已被新上传替换，可查看已确认月度数据或重新选择文件。')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '重新读取' })).not.toBeInTheDocument();
  });

  it('keeps a collapsed embedded preview available for the user to resume confirmation', async () => {
    installOutboundImportFetch([confirmablePreview({ settlementMonth: '2026-06' })]);
    render(<OutboundImportWorkspace embedded />);

    await fillBatchContext();
    await selectFileAndInspect();
    expect(await screen.findByRole('heading', { name: '检查并确认', level: 3 })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '收起检查结果' }));

    expect(screen.getByText('尚未确认导入')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '查看检查结果' }));
    expect(await screen.findByRole('heading', { name: '检查并确认', level: 3 })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '确认导入' })).toBeEnabled();
  });

  it('keeps a blocked preview in the current flow and offers its conflict handler', async () => {
    const calls = installOutboundImportFetch([previewPayload()]);
    const navigations: string[] = [];
    const onNavigate = (event: Event) => navigations.push((event as CustomEvent<{ href: string }>).detail.href);
    window.addEventListener('rbos:navigate', onNavigate);
    render(<OutboundImportWorkspace embedded />);

    await fillBatchContext();
    await selectFileAndInspect();

    expect(await screen.findByLabelText('出库导入检查结果')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '处理导入问题' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: '确认导入' })).not.toBeInTheDocument();
    expect(calls.some((call) => call.url.endsWith('/outbound-import/confirm'))).toBe(false);
    expect(navigations).toEqual([]);
    window.removeEventListener('rbos:navigate', onNavigate);
  });

  it('automatically rechecks an uploaded workbook when a valid import range changes', async () => {
    const calls = installOutboundImportFetch([confirmablePreview(), confirmablePreview({ batchId: 'OBI-PREVIEW-02' })]);
    render(<OutboundImportWorkspace embedded />);

    await fillBatchContext();
    await selectFileAndInspect();
    await waitFor(() => expect(calls.filter((call) => call.url.includes('/outbound-import/preview-file'))).toHaveLength(1));

    await selectDataMonth('2026-07');

    await waitFor(() => expect(calls.filter((call) => call.url.includes('/outbound-import/preview-file'))).toHaveLength(2));
    const latestParams = new URL(calls.filter((call) => call.url.includes('/outbound-import/preview-file')).at(-1)?.url ?? 'http://test').searchParams;
    expect(latestParams.get('dateFrom')).toBe('2026-07-01');
    expect(latestParams.get('dateTo')).toBe('2026-07-31');
  });

  it('stops after an automatic preview failure until the user explicitly retries', async () => {
    const calls = installOutboundImportFetch([confirmablePreview()], {
      previewFileFailureAtCall: 1,
      previewFileFailurePayload: { error: { code: 'OUTBOUND_PREVIEW_FAILED', message: '检查失败，请人工重试。' } }
    });
    render(<OutboundImportWorkspace embedded />);

    await fillBatchContext();
    await selectFileAndInspect();

    await expectFloatingNotification('出库导入检查失败，请检查文件名、权限或模板。');
    expect(calls.filter((call) => call.url.includes('/outbound-import/preview-file'))).toHaveLength(1);
    expect(screen.getByText('自动检查未完成')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '重新检查' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: '重新检查' }));

    await waitFor(() => expect(calls.filter((call) => call.url.includes('/outbound-import/preview-file'))).toHaveLength(2));
    expect(await screen.findByRole('button', { name: '确认导入' })).toBeEnabled();
  });

  it('notifies an embedded host only after outbound confirmation succeeds', async () => {
    const calls = installOutboundImportFetch([confirmablePreview()]);
    const onConfirmed = vi.fn();
    const onStateChange = vi.fn();
    render(<OutboundImportWorkspace embedded onConfirmed={onConfirmed} onStateChange={onStateChange} />);

    await fillBatchContext();
    await selectFileAndInspect();
    await waitFor(() => expect(onStateChange).toHaveBeenLastCalledWith(expect.objectContaining({ batchId: 'OBI-PREVIEW-01', pending: true, busy: false })));
    fireEvent.click(await screen.findByRole('button', { name: '确认导入' }));

    await waitFor(() => expect(calls.some((call) => call.url.endsWith('/outbound-import/confirm'))).toBe(true));
    await waitFor(() => expect(onConfirmed).toHaveBeenCalledWith(expect.objectContaining({ batchId: 'OBI-PREVIEW-01', status: 'confirmed' })));
    await waitFor(() => expect(onStateChange).toHaveBeenLastCalledWith(expect.objectContaining({ pending: false, busy: false })));
  });

  it('polls automatic background preview and confirmation until the batch is fully confirmed', async () => {
    const batchId = 'OBI-ASYNC-01';
    const calls = installOutboundImportFetch([], {
      previewFileResponse: Promise.resolve(jsonResponse({
        data: confirmablePreview({
          batchId,
          status: 'processing',
          confirmable: false,
          processing: { stage: 'queued', processedRows: 0, totalRows: 2_001, progress: 0 }
        })
      }, 202)),
      confirmResponse: Promise.resolve(jsonResponse({
        data: confirmablePreview({
          batchId,
          status: 'confirming',
          confirmable: false,
          processing: { stage: 'confirming', processedRows: 0, totalRows: 2_001, progress: 5 }
        })
      }, 202)),
      batchResponses: {
        [batchId]: [
          confirmablePreview({ batchId, rowCount: 2_001 }),
          confirmablePreview({
            batchId,
            status: 'reconciling',
            confirmable: false,
            processing: { stage: 'reconciling', processedRows: 2_001, totalRows: 2_001, progress: 90 }
          }),
          confirmablePreview({ batchId, status: 'confirmed', confirmable: false, insertedRows: 2_001 })
        ]
      }
    });
    const onConfirmed = vi.fn();
    render(<OutboundImportWorkspace embedded onConfirmed={onConfirmed} />);

    await fillBatchContext();
    await selectFileAndInspect();
    fireEvent.click(await screen.findByRole('button', { name: '确认导入' }, { timeout: 3_000 }));

    await waitFor(() => expect(onConfirmed).toHaveBeenCalledWith(expect.objectContaining({ batchId, status: 'confirmed', insertedRows: 2_001 })), { timeout: 4_000 });
    expect(calls.filter((call) => call.url.includes(`/outbound-import/batches/${batchId}`))).toHaveLength(3);
  });

  it('keeps a newly uploaded blocked preview in context until its conflict handler is chosen', async () => {
    const calls = installOutboundImportFetch([previewPayload()]);
    let href = '';
    const listener = (event: Event) => {
      href = String((event as CustomEvent<{ href: string }>).detail.href);
    };
    window.addEventListener('rbos:navigate', listener);
    render(<OutboundImportPage />);
    await fillBatchContext();
    await selectFileAndInspect();


    expect(await screen.findByLabelText('出库导入检查结果')).toBeInTheDocument();
    expect(href).toBe('');
    fireEvent.click(screen.getByRole('button', { name: '处理导入问题' }));
    await waitFor(() => expect(href).toBe('/sales/volume/import/conflicts?batchId=OBI-PREVIEW-01'));
    expect(screen.getByRole('dialog', { name: '出库导入确认' })).toBeInTheDocument();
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
    expect(screen.queryByRole('button', { name: '导入手工订单' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '线下店铺' })).not.toBeInTheDocument();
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
    await expectFloatingNotification('已恢复历史导入；当前角色不能重新检查或确认导入。');
    expect(screen.queryByText('当前角色不能上传或确认仓库出库导入')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '检查数据' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '确认导入' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '重新检查' })).not.toBeInTheDocument();
    const historicalSnapshot = screen.getByLabelText('出库导入检查结果');
    expect(historicalSnapshot).toHaveTextContent('仓库：安徽滁州润佳仓；选择范围：未选择月份；文件日期：2026-06-01 至 2026-06-03');
    expect(historicalSnapshot).toHaveTextContent('本批次没有金额快照');
    expect(historicalSnapshot).toHaveTextContent('已确认导入，仅展示最终结果。');
    expect(historicalSnapshot).not.toHaveTextContent('字段映射');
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

    const snapshot = await screen.findByLabelText('出库导入检查结果');
    expect(snapshot).toHaveTextContent('数量已导入，金额未导入');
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
    expect(screen.getByLabelText('出库导入检查结果')).toHaveTextContent('已被后续导入替换，仅保留审计摘要。');
    expect(screen.getByText('已被后续导入替换')).toBeInTheDocument();
    expect(screen.queryByText('全部匹配，可导入')).not.toBeInTheDocument();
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

  it('restores an equivalent completed preview as a result link without confirmation or an unfinished-work warning', async () => {
    const onStateChange = vi.fn();
    const onOpenRelatedBatch = vi.fn();
    const calls = installOutboundImportFetch([], {
      restoredBatch: confirmablePreview({ confirmable: false, recheckable: false, recoveryTask: { taskState: 'completed_elsewhere', reason: '同一文件已通过另一批次确认完成。', relatedBatchId: 'OBI-COMPLETED' } })
    });
    render(<OutboundImportWorkspace embedded restoreBatchId="OBI-PREVIEW-01" onStateChange={onStateChange} onOpenRelatedBatch={onOpenRelatedBatch} />);
    expect(await screen.findByText('此文件已有完成记录')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^确认导入/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '重新检查' })).not.toBeInTheDocument();
    await waitFor(() => expect(onStateChange).toHaveBeenLastCalledWith(expect.objectContaining({ pending: false, busy: false })));
    fireEvent.click(screen.getByRole('button', { name: '查看完成记录' }));
    expect(onOpenRelatedBatch).toHaveBeenCalledWith('OBI-COMPLETED');
    expect(calls.filter((call) => call.url.endsWith('/outbound-import/confirm'))).toHaveLength(0);
  });

  it('requires reviewing the later import before submitting a historical preview and keeps a comparison entry', async () => {
    const onStateChange = vi.fn();
    const onOpenRelatedBatch = vi.fn();
    installOutboundImportFetch([], {
      restoredBatch: confirmablePreview({ recoveryTask: { taskState: 'historical_review', reason: '同一日期范围已有后续导入，请先核对差异。', relatedBatchId: 'OBI-LATER' } })
    });
    render(<OutboundImportWorkspace embedded restoreBatchId="OBI-PREVIEW-01" onStateChange={onStateChange} onOpenRelatedBatch={onOpenRelatedBatch} />);
    expect(await screen.findByText('历史预览需要核实')).toBeInTheDocument();
    await waitFor(() => expect(onStateChange).toHaveBeenLastCalledWith(expect.objectContaining({ batchId: 'OBI-PREVIEW-01', pending: true, busy: false })));
    expect(screen.getByRole('button', { name: /^确认导入/ })).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: /^我已核对后续导入，仍需提交本批次/ }));
    await waitFor(() => expect(screen.getByRole('button', { name: /^确认导入/ })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: '查看后续导入' }));
    expect(onOpenRelatedBatch).toHaveBeenCalledWith('OBI-LATER');
  });

  it('reads a concurrently completed equivalent batch after a definitive rejection without replaying confirmation', async () => {
    const calls = installOutboundImportFetch([confirmablePreview()], {
      confirmResponses: [{ status: 409, payload: { error: { code: 'OUTBOUND_IMPORT_COMPLETED_ELSEWHERE', message: '此文件已有完成记录。', details: { relatedBatchId: 'OBI-COMPLETED' } } } }],
      restoredBatch: confirmablePreview({ confirmable: false, recheckable: false, recoveryTask: { taskState: 'completed_elsewhere', reason: '同一文件已通过另一批次确认完成。', relatedBatchId: 'OBI-COMPLETED' } })
    });
    render(<OutboundImportPage />);
    await fillBatchContext();
    await selectFileAndInspect();
    fireEvent.click(await screen.findByRole('button', { name: '确认导入' }));
    expect(await screen.findByText('此文件已有完成记录')).toBeInTheDocument();
    expect(calls.filter((call) => call.url.endsWith('/outbound-import/confirm'))).toHaveLength(1);
    expect(calls.filter((call) => call.method === 'GET' && call.url.includes('/outbound-import/batches/'))).toHaveLength(1);
    expect(screen.queryByRole('button', { name: '确认导入' })).not.toBeInTheDocument();
  });

  it('keeps a legacy checked result actionable when its original file was never archived', async () => {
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

    expect(await screen.findByText('此导入未保存原始文件，可继续处理已恢复的检查结果。')).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: '出库导入确认' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^确认导入/ })).toBeEnabled();
    expect(screen.queryByRole('button', { name: '重试保存原始文件' })).not.toBeInTheDocument();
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
    await expectFloatingNotification('导入恢复失败，请稍后重试。');
    expect(screen.queryByText('找不到这次导入。')).not.toBeInTheDocument();
    expect(calls.some((call) => call.url.endsWith('/outbound-import/confirm'))).toBe(false);
  });

  it.each([403, 404, 410])('clears an unavailable restored batch after HTTP %s so a new import is possible', async (status) => {
    installOutboundImportFetch([], { restoredBatches: { 'OBI-GONE': { status } } });
    window.history.replaceState({}, '', '/sales/volume/import?batchId=OBI-GONE&pendingImportBatchId=OBI-GONE');
    const onStateChange = vi.fn();
    render(<OutboundImportWorkspace restoreBatchId="OBI-GONE" onStateChange={onStateChange} />);
    await waitFor(() => expect(onStateChange).toHaveBeenLastCalledWith(expect.objectContaining({ batchId: null, pending: false, busy: false })));
    expect(new URLSearchParams(window.location.search).has('batchId')).toBe(false);
    expect(new URLSearchParams(window.location.search).has('pendingImportBatchId')).toBe(false);
    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });

  it('keeps a temporarily unavailable restore recoverable after a server failure', async () => {
    installOutboundImportFetch([], { restoredBatches: { 'OBI-RETRY': { status: 500 } } });
    const onStateChange = vi.fn();
    render(<OutboundImportWorkspace embedded restoreBatchId="OBI-RETRY" onStateChange={onStateChange} />);
    await waitFor(() => expect(onStateChange).toHaveBeenLastCalledWith(expect.objectContaining({ batchId: 'OBI-RETRY', pending: true, busy: false })));
  });

  it('defaults to the current month and first active warehouse while keeping both editable', async () => {
    const calls = installOutboundImportFetch([confirmablePreview()]);

    render(<OutboundImportPage />);

    expect(screen.queryByRole('button', { name: '导入手工订单' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '线下店铺' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: `数据月份，当前 ${businessDateInShanghai().slice(0, 7)}` })).toBeInTheDocument();
    expect(screen.queryByLabelText('月份起止时间')).not.toBeInTheDocument();
    expect(await screen.findByRole('combobox', { name: '导入仓库' })).toHaveValue('WH-RJ');
    expect(screen.getByRole('button', { name: '选择 xlsx 文件' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: '检查数据' })).not.toBeInTheDocument();

    await selectDataMonth('2026-05');
    fireEvent.click(screen.getByRole('combobox', { name: '导入仓库' }));
    fireEvent.click(await screen.findByRole('option', { name: '湖南郴州景发仓' }));

    await selectFileAndInspect('郴州豆奶.xlsx');

    await screen.findByRole('dialog', { name: '出库导入确认' });
    expect(screen.getByLabelText('出库导入检查结果')).toHaveTextContent('本次检查结果');
    expect(screen.queryByText('导入设定')).not.toBeInTheDocument();
    const previewParams = outboundPreviewFileParams(calls);
    expect(previewParams?.get('sourceFilename')).toBe('郴州豆奶.xlsx');
    expect(previewParams?.get('warehouseId')).toBe('WH-JF');
    expect(previewParams?.get('settlementMonth')).toBe('2026-05');
    expect(previewParams?.has('sourceType')).toBe(false);
    expect(previewParams?.has('sheetName')).toBe(false);
    expect(previewParams?.has('headerRow')).toBe(false);
    expect(previewParams?.has('fields')).toBe(false);
    expect(previewParams?.has('templateOverride')).toBe(false);
    expect(previewParams?.get('templateId')).toBeTruthy();
    expect(previewParams?.get('templateBindingVersion')).toBe('1');
    expect(previewParams?.get('workbookFingerprint')).toBe('sha256:workbook-fixture');
  });

  it('opens the exact-date calendar directly and offers full replacement for the selected range', async () => {
    installOutboundImportFetch([confirmablePreview()]);
    render(<OutboundImportPage />);

    await screen.findByRole('combobox', { name: '导入仓库' });

    fireEvent.click(screen.getByRole('button', { name: '精确日期' }));

    expect(screen.queryByRole('button', { name: /数据月份/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /精确导入日期/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '覆盖数据' })).toBeEnabled();
    expect(screen.queryByText(/覆盖数据会以本次文件替换所选精确日期范围/)).not.toBeInTheDocument();
    const modeRow = screen.getByRole('button', { name: '精确日期' }).closest('.outbound-page__mode-row');
    expect(modeRow).toContainElement(screen.getByRole('button', { name: '覆盖数据' }));

    const styles = readFileSync(`${process.cwd()}/src/features/inventory/OutboundPages.css`, 'utf8');
    const modeControlRule = styles.match(/\.outbound-page__mode-row\s+\.ds-segmented-control\s*\{[^}]+\}/)?.[0] ?? '';
    expect(modeControlRule).toContain('justify-self: start;');
  });

  it('sends exact-date full replacement and requires the range confirmation', async () => {
    const initialMonth = businessDateInShanghai().slice(0, 7);
    const calls = installOutboundImportFetch([confirmablePreview(), confirmablePreview({
      importScope: { mode: 'exact_date', start: `${initialMonth}-01`, end: `${initialMonth}-31` },
      writeMode: 'replace_scope',
      overwriteImpact: { totalRows: 3, totalQuantity: 8, scopes: [] }
    })]);
    render(<OutboundImportPage />);
    fireEvent.click(screen.getByRole('button', { name: '精确日期' }));
    await waitFor(() => expect(screen.getByRole('combobox', { name: '导入仓库' })).toHaveValue('WH-RJ'));
    await selectFileAndInspect('精确日期全量覆盖.xlsx');

    fireEvent.click(screen.getByRole('button', { name: '覆盖数据' }));
    fireEvent.click(within(await screen.findByRole('dialog', { name: '确认使用覆盖数据' })).getByRole('button', { name: '继续使用覆盖模式' }));

    const previewDialog = await screen.findByRole('dialog', { name: '出库导入确认' });
    expect(previewDialog).toHaveTextContent('覆盖数据：新文件作为');
    const confirmButton = within(previewDialog).getByRole('button', { name: '确认覆盖数据并导入' });
    expect(confirmButton).toBeDisabled();
    fireEvent.click(within(previewDialog).getByRole('checkbox', { name: /我确认以本次文件覆盖/ }));
    fireEvent.click(confirmButton);

    const previewParams = new URL(calls.filter((call) => call.url.includes('/outbound-import/preview-file')).at(-1)?.url ?? 'http://test').searchParams;
    expect(previewParams?.get('scopeMode')).toBe('exact_date');
    expect(previewParams?.get('writeMode')).toBe('replace_scope');
    expect(previewParams?.get('dateFrom')).toBeTruthy();
    expect(previewParams?.get('dateTo')).toBeTruthy();
    const confirmCall = calls.find((call) => call.url.endsWith('/outbound-import/confirm'));
    expect(confirmCall?.body).toMatchObject({ confirmScopeOverwrite: true });
    expect(await within(previewDialog).findByRole('button', { name: '已确认导入' })).toBeDisabled();
  });

  it('reads the workbook automatically and keeps the field mapping selectors visible before checking', async () => {
    const calls = installOutboundImportFetch([confirmablePreview()]);
    render(<OutboundImportPage />);
    await fillBatchContext();

    fireEvent.change(screen.getByLabelText('选择仓库出库 xlsx 文件'), {
      target: { files: [new File(['xlsx'], '六月出库.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })] }
    });

    await waitFor(() => expect(calls.some((call) => call.url.includes('/outbound-import/preview-file'))).toBe(true));

    const summary = await screen.findByLabelText('当前模板匹配结果');
    expect(summary).toHaveTextContent('出库明细（第 3 行表头）');
    expect(summary).not.toHaveTextContent('模板匹配完成');
    expect(summary).not.toHaveTextContent('业务字段');
    expect(summary).not.toHaveTextContent('销售金额');
    expect(summary).not.toHaveTextContent('收货地域');
    expect(screen.queryByText('已按当前模板读取工作簿，可以检查数据。')).not.toBeInTheDocument();
    expect(getNotifications()).toEqual(expect.arrayContaining([
      expect.objectContaining({ message: '已读取工作簿，系统将自动检查数据。', tone: 'success' })
    ]));
    expect(screen.getByLabelText('字段映射')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '读取工作簿' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '调整识别' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '检查数据' })).not.toBeInTheDocument();

    expect(screen.getByRole('combobox', { name: '工作表' })).toHaveValue('出库明细');
    expect(screen.getByRole('combobox', { name: '表头行' })).toHaveValue('3');
    expect(screen.getAllByText('模板选择').length).toBeGreaterThan(0);
    expect(screen.queryByText('系统建议，已确认')).not.toBeInTheDocument();
    expect(screen.queryByText('手动选择')).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: '金额口径' })).not.toBeInTheDocument();
    expect(screen.queryByText('金额已设置')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '写入设置' })).not.toBeInTheDocument();
    expect(screen.queryByText('业务与地域字段已映射')).not.toBeInTheDocument();
    expect(screen.queryByText(/检查后会显示可导入和缺失行数/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '选填字段映射' }));
    expect(screen.getAllByText(/实付金额/).length).toBeGreaterThan(0);
    expect(screen.getByRole('combobox', { name: '合并地域' })).toHaveValue('收货地区');
    expect(screen.getByText('包含省市区的合并地址列，系统将自动解析并标准化')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: '收货省份' })).toHaveValue('');
    expect(screen.getByRole('combobox', { name: '收货城市' })).toHaveValue('');
    expect(screen.getByRole('combobox', { name: '收货区县' })).toHaveValue('');
    expect(screen.queryByLabelText('工作表样例')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '样例数据' })).not.toBeInTheDocument();
    expect(calls.some((call) => call.url.includes('/outbound-import/inspect-file?sourceFilename=%E5%85%AD%E6%9C%88%E5%87%BA%E5%BA%93.xlsx&warehouseId=WH-RJ'))).toBe(true);

    expect(screen.getByRole('combobox', { name: '店铺' })).toBeDisabled();
    expect(screen.getByRole('combobox', { name: '销售金额' }).closest('.outbound-page__field-mapping-row')).not.toHaveClass('is-amount');
    fireEvent.click(screen.getByRole('button', { name: '解锁并修改模板' }));
    expect(screen.getByRole('dialog', { name: '解锁并修改当前模板' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '确认解锁' }));

    expect(screen.getByRole('combobox', { name: '系统单号' })).toBeEnabled();
    expect(screen.getAllByText('当前模板').length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: '检查数据' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('combobox', { name: '系统单号' }));
    fireEvent.click(await screen.findByRole('option', { name: '收货地址' }));
    expect(screen.getByText('待保存修改')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '保存映射' }));

    await waitFor(() => expect(screen.getByRole('combobox', { name: '系统单号' })).toBeDisabled());
    const updateCall = calls.find((call) => new URL(call.url).pathname.endsWith('/import-templates/outbound/current'));
    expect(updateCall).toMatchObject({ method: 'PUT', body: expect.objectContaining({ expectedBindingVersion: 1, fields: expect.objectContaining({ systemOrderNo: '收货地址' }) }) });
    await expectFloatingNotification('模板对应关系已保存为 V2');
    expect(screen.queryByRole('button', { name: '检查数据' })).not.toBeInTheDocument();

    await screen.findByRole('dialog', { name: '出库导入确认' });
    const previewParams = new URL(calls.filter((call) => call.url.includes('/outbound-import/preview-file')).at(-1)?.url ?? 'http://test').searchParams;
    expect(previewParams?.get('templateId')).toBe('IT-OUTBOUND-V2');
    expect(previewParams?.get('templateBindingVersion')).toBe('2');
  });

  it('让待保存但不完整的模板修改可以触发明确校验', async () => {
    installOutboundImportFetch([confirmablePreview()]);
    render(<OutboundImportPage />);
    await fillBatchContext();

    fireEvent.change(screen.getByLabelText('选择仓库出库 xlsx 文件'), {
      target: { files: [new File(['xlsx'], '六月出库.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })] }
    });
    await screen.findByLabelText('当前模板匹配结果');

    fireEvent.click(screen.getByRole('button', { name: '解锁并修改模板' }));
    fireEvent.click(screen.getByRole('button', { name: '确认解锁' }));
    fireEvent.click(screen.getByRole('combobox', { name: '出库数量' }));
    fireEvent.click(await screen.findByRole('option', { name: '不匹配' }));

    const saveButton = screen.getByRole('button', { name: '保存映射' });
    expect(saveButton).toBeEnabled();
    fireEvent.click(saveButton);

    await expectFloatingNotification('请完成唯一身份、数量和出库日期映射，并清除重复选择或地域映射冲突。');
  });

  it('automatically accepts exact system identity columns without unlocking a legacy template', async () => {
    const calls = installOutboundImportFetch([confirmablePreview()], {
      templateFields: {
        sourceDocumentNo: '收货地址',
        shopName: '店铺名称',
        skuCode: '货品编码',
        quantity: '货品数量',
        orderNo: '订单编号',
        shippedAt: '发货日期',
        salesAmount: '实付金额',
        shippingAddress: '收货地区'
      }
    });
    render(<OutboundImportPage />);
    await fillBatchContext();
    await selectFileAndInspect('旧模板新文件.xlsx');

    expect(screen.getByRole('combobox', { name: '系统单号' })).toHaveValue('系统单号');
    expect(screen.getByRole('combobox', { name: '明细子单号' })).toHaveValue('平台子单号');
    expect(screen.getAllByText('系统识别')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: '检查数据' })).not.toBeInTheDocument();

    await screen.findByRole('dialog', { name: '出库导入确认' });
    expect(calls.some((call) => new URL(call.url).pathname.endsWith('/import-templates/outbound/current'))).toBe(false);
  });

  it('re-homes the Runjia order field when official identity recognition displaces a legacy mapping', async () => {
    installOutboundImportFetch([confirmablePreview()], {
      templateFields: {
        systemOrderNo: '原始单号',
        sourceDocumentNo: '出库单编号',
        sourceSubOrderNo: '子单原始单号',
        shopName: '店铺',
        skuCode: '货品编号',
        productName: '货品名称',
        quantity: '货品数量',
        orderNo: '订单编号',
        expressNo: '物流单号',
        paidAt: '付款时间',
        shippedAt: '发货时间',
        salesAmount: '货品成交总价',
        shippingAddress: '收货地区'
      },
      inspection: workbookInspectionPayload({
        sheets: [{
          name: '出库明细',
          headerCandidates: [{
            rowNo: 3,
            matchLevel: 'recommended',
            columns: ['订单编号', '原始单号', '子单原始单号', '原始子订单号', '出库单编号', '店铺', '货品编号', '货品名称', '货品数量', '物流单号', '付款时间', '发货时间', '货品成交总价', '收货地区'],
            sampleRows: [],
            recommendedFields: {
              systemOrderNo: '订单编号',
              sourceDocumentNo: '出库单编号',
              sourceSubOrderNo: '原始子订单号',
              shopName: '店铺',
              skuCode: '货品编号',
              productName: '货品名称',
              quantity: '货品数量',
              orderNo: '原始单号',
              expressNo: '物流单号',
              paidAt: '付款时间',
              shippedAt: '发货时间',
              salesAmount: '货品成交总价',
              shippingAddress: '收货地区'
            },
            detectedAmountColumns: ['货品成交总价']
          }]
        }]
      })
    });
    render(<OutboundImportPage />);
    await fillBatchContext();
    await selectFileAndInspect('润佳新版出库.xlsx');

    expect(screen.getByRole('combobox', { name: '系统单号' })).toHaveValue('订单编号');
    expect(screen.getByRole('combobox', { name: '明细子单号' })).toHaveValue('原始子订单号');
    fireEvent.click(screen.getByRole('button', { name: '选填字段映射' }));
    expect(screen.getByRole('combobox', { name: '订单号' })).toHaveValue('原始单号');
    expect(screen.queryByRole('button', { name: '检查数据' })).not.toBeInTheDocument();
  });

  it('lets template managers unlock a workbook whose sheet no longer matches the current template', async () => {
    installOutboundImportFetch([], {
      inspection: workbookInspectionPayload({
        sheets: [{
          name: '新版出库明细',
          headerCandidates: [{
            rowNo: 1,
            matchLevel: 'recommended',
            columns: ['系统单号', '平台子单号', '店铺名称', '货品编码', '货品数量', '订单编号', '发货日期', '实付金额', '收货地区'],
            sampleRows: [],
            recommendedFields: { systemOrderNo: '系统单号', sourceSubOrderNo: '平台子单号', shopName: '店铺名称', skuCode: '货品编码', quantity: '货品数量', orderNo: '订单编号', shippedAt: '发货日期', salesAmount: '实付金额', shippingAddress: '收货地区' },
            detectedAmountColumns: ['实付金额']
          }]
        }]
      })
    });
    render(<OutboundImportPage />);
    await fillBatchContext();
    fireEvent.change(screen.getByLabelText('选择仓库出库 xlsx 文件'), {
      target: { files: [new File(['xlsx'], '新版出库.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })] }
    });

    expect(await screen.findByLabelText('当前模板匹配结果')).toHaveTextContent('需要更新模板');
    expect(screen.getByText('工作簿与当前模板的工作表或表头行不一致，请更新模板或更换文件。')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '解锁并修改模板' }));
    fireEvent.click(screen.getByRole('button', { name: '确认解锁' }));
    expect(screen.getByRole('combobox', { name: '工作表' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: '检查数据' })).not.toBeInTheDocument();
  });

  it('keeps template changes read-only for import operators without warehouse management permission', async () => {
    setRuntimePermissions(['outbound.import']);
    installOutboundImportFetch([]);
    render(<OutboundImportPage />);

    await waitFor(() => expect(screen.getByRole('button', { name: '选择 xlsx 文件' })).toBeEnabled());
    await selectFileAndInspect('只读模板.xlsx');

    expect(screen.getByRole('combobox', { name: '系统单号' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: '解锁并修改模板' })).not.toBeInTheDocument();
    expect(screen.getByText('当前模板已锁定；需仓库管理权限才能修改')).toBeInTheDocument();
  });

  it('automatically reads a selected file with the default warehouse', async () => {
    const calls = installOutboundImportFetch([]);
    render(<OutboundImportPage />);
    await waitFor(() => expect(screen.getByRole('combobox', { name: '导入仓库' })).toHaveValue('WH-RJ'));
    await waitFor(() => expect(screen.getByRole('button', { name: '选择 xlsx 文件' })).toBeEnabled());
    fireEvent.change(screen.getByLabelText('选择仓库出库 xlsx 文件'), {
      target: { files: [new File(['xlsx'], '六月出库.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })] }
    });
    expect(await screen.findByLabelText('当前模板匹配结果')).toHaveTextContent('出库明细（第 3 行表头）');
    expect(screen.queryByRole('button', { name: '检查数据' })).not.toBeInTheDocument();
    expect(calls.some((call) => call.url.includes('/outbound-import/inspect-file?sourceFilename=%E5%85%AD%E6%9C%88%E5%87%BA%E5%BA%93.xlsx&warehouseId=WH-RJ'))).toBe(true);
    await screen.findByRole('dialog', { name: '出库导入确认' });
  });

  it('invalidates a checked preview before changing to monthly overwrite', async () => {
    const calls = installOutboundImportFetch([confirmablePreview()]);
    render(<OutboundImportPage />);
    await fillBatchContext();
    await selectFileAndInspect();
    expect(await screen.findByRole('dialog', { name: '出库导入确认' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    const previewCallsBeforeChangingWriteMode = calls.filter((call) => call.url.includes('/outbound-import/preview-file')).length;

    fireEvent.click(screen.getByRole('button', { name: '覆盖数据' }));
    const overwriteDialog = await screen.findByRole('dialog', { name: '确认使用覆盖数据' });
    fireEvent.click(within(overwriteDialog).getByRole('button', { name: '继续使用覆盖模式' }));

    await expectFloatingNotification('已选择覆盖导入；检查通过后需进行二次确认。');
    expect(screen.queryByText('最近导入')).not.toBeInTheDocument();
    await screen.findByRole('dialog', { name: '出库导入确认' });
    expect(calls.filter((call) => call.url.includes('/outbound-import/preview-file'))).toHaveLength(previewCallsBeforeChangingWriteMode + 1);
  });

  it('keeps mapping controls before checking and shows only decision-critical confirmation details', async () => {
    installOutboundImportFetch([
      confirmablePreview({
        skippedRows: { total: 3, byReason: { empty: 1, na: 1, total: 1 } },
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
    expect(screen.getByLabelText('字段映射')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '选填字段映射' }));
    expect(screen.getByRole('combobox', { name: '店铺' })).toHaveValue('店铺名称');

    const snapshot = await screen.findByLabelText('出库导入检查结果');
    expect(screen.queryByText('工作簿与字段识别')).not.toBeInTheDocument();
    expect(document.querySelectorAll('.outbound-page__check-card')).toHaveLength(1);
    expect(snapshot).toHaveTextContent('导入范围仓库：安徽滁州润佳仓；选择范围：未选择月份；文件日期：2026-06-01 至 2026-06-03');
    expect(snapshot).toHaveTextContent('写入内容8 行出库数量；金额可导入 7 行');
    expect(snapshot).toHaveTextContent('覆盖提醒将替换 4 行、12 件原数据；确认前不会写入。');
    expect(snapshot).toHaveTextContent('自动处理已忽略 1 条合计行；已忽略 1 条空白行；已忽略 1 条全 NA 行');
    expect(snapshot).toHaveTextContent('需关注1 行缺少金额');
    expect(snapshot).not.toHaveTextContent('工作表／表头');
    expect(snapshot).not.toHaveTextContent('字段映射');
    expect(snapshot).not.toHaveTextContent('来源列“实付金额”');
  });

  it('requires two confirmations before replacing the selected warehouse month', async () => {
    const calls = installOutboundImportFetch([confirmablePreview(), confirmablePreview({
      settlementMonth: '2026-06',
      writeMode: 'replace_month',
      overwriteImpact: { totalRows: 12, totalQuantity: 40, scopes: [] }
    })]);
    render(<OutboundImportPage />);
    await fillBatchContext();
    await selectFileAndInspect();
    const initialPreviewDialog = await screen.findByRole('dialog', { name: '出库导入确认' });
    fireEvent.click(within(initialPreviewDialog).getByRole('button', { name: '关闭' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '出库导入确认' })).not.toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: '覆盖数据' }));
    const modeDialog = await screen.findByRole('dialog', { name: '确认使用覆盖数据' });
    fireEvent.click(within(modeDialog).getByRole('button', { name: '继续使用覆盖模式' }));

    await waitFor(() => expect(screen.getByRole('dialog', { name: '出库导入确认' })).toHaveTextContent('覆盖数据：新文件作为 2026-06 的唯一依据'));
    const previewDialog = screen.getByRole('dialog', { name: '出库导入确认' });
    expect(previewDialog).toHaveTextContent('覆盖数据：新文件作为 2026-06 的唯一依据');
    const confirmButton = within(previewDialog).getByRole('button', { name: '确认覆盖数据并导入' });
    expect(confirmButton).toBeDisabled();
    fireEvent.click(within(previewDialog).getByRole('checkbox', { name: /我确认以本次文件覆盖 2026-06/ }));
    expect(confirmButton).toBeEnabled();
    fireEvent.click(confirmButton);

    await waitFor(() => expect(calls.some((call) => call.url.includes('writeMode=replace_month'))).toBe(true));
    const confirmCall = calls.find((call) => call.url.endsWith('/outbound-import/confirm'));
    expect(confirmCall?.body).toMatchObject({ confirmScopeOverwrite: true });
  });

  it('keeps manual reconciliation records protected and never retries a replacement import', async () => {
    const calls = installOutboundImportFetch([confirmablePreview(), confirmablePreview({
      settlementMonth: '2026-06',
      writeMode: 'replace_month',
      overwriteImpact: { totalRows: 12, totalQuantity: 40, scopes: [] }
    })], {
      confirmResponses: [{
        status: 409,
        payload: {
          error: {
            code: 'OUTBOUND_IMPORT_RECONCILIATION_PROTECTED',
            message: '所选范围已有人工对账记录，不能覆盖删除。请改用增量导入以保留对账项目和人工金额。',
            details: { remarkCount: 1 }
          }
        }
      }]
    });
    render(<OutboundImportPage />);
    await fillBatchContext();
    await selectFileAndInspect();
    const initialPreviewDialog = await screen.findByRole('dialog', { name: '出库导入确认' });
    fireEvent.click(within(initialPreviewDialog).getByRole('button', { name: '关闭' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '出库导入确认' })).not.toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: '覆盖数据' }));
    fireEvent.click(within(await screen.findByRole('dialog', { name: '确认使用覆盖数据' })).getByRole('button', { name: '继续使用覆盖模式' }));
    await waitFor(() => expect(screen.getByRole('dialog', { name: '出库导入确认' })).toHaveTextContent('覆盖数据：新文件作为 2026-06 的唯一依据'));
    const previewDialog = screen.getByRole('dialog', { name: '出库导入确认' });
    fireEvent.click(within(previewDialog).getByRole('checkbox', { name: /我确认以本次文件覆盖 2026-06/ }));
    fireEvent.click(within(previewDialog).getByRole('button', { name: '确认覆盖数据并导入' }));

    await expectFloatingNotification('所选范围已有人工对账记录，不能覆盖。请改用增量导入以保留对账项目和人工金额。');
    expect(getNotifications().some((notice) => String(notice.message).includes('不能覆盖删除'))).toBe(false);
    expect(screen.queryByRole('dialog', { name: '确认删除人工备注' })).not.toBeInTheDocument();
    expect(calls.filter((call) => call.url.endsWith('/outbound-import/confirm'))).toHaveLength(1);
    expect(calls.find((call) => call.url.endsWith('/outbound-import/confirm'))?.body).not.toContain('confirmRemarkDeletionCount');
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

    const snapshot = await screen.findByLabelText('出库导入检查结果');
    expect(snapshot).toHaveTextContent('金额可导入 6 行');
    expect(snapshot).toHaveTextContent('2 行缺少金额');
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
    fireEvent.click(screen.getByRole('button', { name: '选填字段映射' }));
    expect(screen.getByRole('combobox', { name: '销售金额' })).toBeDisabled();

    await waitFor(() => expect(calls.filter((call) => call.url.includes('/outbound-import/preview-file'))).toHaveLength(1));
    const params = new URL(calls.filter((call) => call.url.includes('/outbound-import/preview-file')).at(-1)?.url ?? 'http://test').searchParams;
    expect(params.has('quantityOnly')).toBe(false);
    expect(params.has('fields')).toBe(false);
    expect((await screen.findByLabelText('出库导入检查结果'))).toHaveTextContent('金额可导入 8 行');
  });

  it('dismisses the preview operation when a stale preview response arrives after write-mode changes', async () => {
    let resolvePreview!: (response: Response) => void;
    const pendingPreview = new Promise<Response>((resolve) => { resolvePreview = resolve; });
    installOutboundImportFetch([], { previewFileResponse: pendingPreview });
    render(<OutboundImportPage />);
    await fillBatchContext();
    await selectFileAndInspect();
    await waitFor(() => expect(getNotifications().some((item) => item.open && item.tone === 'loading' && item.dedupeKey === 'outbound-import-preview')).toBe(true));

    fireEvent.click(screen.getByRole('button', { name: '覆盖数据' }));
    fireEvent.click(within(await screen.findByRole('dialog', { name: '确认使用覆盖数据' })).getByRole('button', { name: '继续使用覆盖模式' }));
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

    await waitFor(() => expect(getNotifications().some((item) => item.open && item.tone === 'loading' && item.dedupeKey === 'outbound-import-preview')).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: '覆盖数据' }));
    fireEvent.click(within(await screen.findByRole('dialog', { name: '确认使用覆盖数据' })).getByRole('button', { name: '继续使用覆盖模式' }));
    await waitFor(() => expect(getNotifications().some((item) => item.open && item.tone === 'loading' && item.dedupeKey === 'outbound-import-preview')).toBe(true));

    resolveOldPreview(jsonResponse({ data: confirmablePreview() }, 201));
    await waitFor(() => expect(getNotifications().some((item) => item.open && item.tone === 'loading' && item.dedupeKey === 'outbound-import-preview')).toBe(true));
    resolveNewPreview(jsonResponse({ data: confirmablePreview() }, 201));
    await waitFor(() => expect(getNotifications().filter((item) => item.open && item.tone === 'loading' && item.dedupeKey === 'outbound-import-preview')).toEqual([]));
  });

  it('keeps existing mapping rules available from the optional recognition settings', async () => {
    const calls = installOutboundImportFetch([]);

    render(<OutboundImportPage />);
    await fillBatchContext();
    await selectFileAndInspect();

    fireEvent.click(screen.getByRole('button', { name: '查看已有规则' }));

    const mappingDialog = await screen.findByRole('dialog', { name: '已匹配映射' });
    expect(mappingDialog).toBeInTheDocument();
    expect(await screen.findByText('SHIP-MAP-01')).toBeInTheDocument();
    expect(screen.getByText('山药米饮组合装')).toBeInTheDocument();
    expect(screen.getByText('已匹配')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '店铺匹配' }));
    expect(await screen.findByText('库存来源店铺值')).toBeInTheDocument();
    expect(screen.getAllByText('馥植广荟官方旗舰店').length).toBeGreaterThan(0);
    expect(screen.getAllByText('安徽滁州润佳仓').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: '仓库匹配' }));
    expect(await screen.findByText(/页面选择的仓库优先/)).toBeInTheDocument();
    expect(screen.getByText('WH-RJ')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('关键字过滤'), { target: { value: '景发' } });
    expect(within(mappingDialog).queryByText('安徽滁州润佳仓')).not.toBeInTheDocument();
    expect(within(mappingDialog).getByText('湖南郴州景发仓')).toBeInTheDocument();

    expect(calls.some((call) => call.url === 'http://127.0.0.1:8787/api/sales-units/warehouse-codes' && call.method === 'GET')).toBe(true);
    expect(calls.some((call) => call.url === 'http://127.0.0.1:8787/api/warehouse-shop-mappings' && call.method === 'GET')).toBe(true);
    expect(calls.some((call) => call.url === 'http://127.0.0.1:8787/api/inventory/warehouses?includeArchived=true' && call.method === 'GET')).toBe(true);
  });

  it('keeps source classification out of the confirmation controls and rechecks from file data', async () => {
    const calls = installOutboundImportFetch([
      confirmablePreview({ sourceType: 'manual_order', sourceLabel: '导入手工订单' }),
      confirmablePreview({ sourceType: 'manual_order', sourceLabel: '导入手工订单' })
    ]);

    render(<OutboundImportPage />);
    expect(screen.queryByRole('button', { name: '导入手工订单' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '线下店铺' })).not.toBeInTheDocument();
    await fillBatchContext();

    await selectFileAndInspect();

    await screen.findByRole('dialog', { name: '出库导入确认' });
    expect(screen.queryByRole('group', { name: '导入设定' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '导入手工订单' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '线下店铺' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '重新检查' }));

    await waitFor(() => expect(calls.filter((call) => call.url.includes('/outbound-import/preview-file'))).toHaveLength(2));
    expect(new URL(calls.filter((call) => call.url.includes('/outbound-import/preview-file')).at(-1)?.url ?? 'http://test').searchParams.has('sourceType')).toBe(false);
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

    expect(await screen.findByRole('button', { name: /^确认导入/ })).not.toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '重新检查' }));

    await expectFloatingNotification('出库导入检查失败，请检查文件名、权限或模板。');
    expect(screen.queryByText('重新检查失败，旧检查结果已失效。')).not.toBeInTheDocument();
    expect(getNotifications()).toEqual(expect.arrayContaining([expect.objectContaining({ dedupeKey: 'outbound-import-preview', tone: 'error' })]));
    await waitFor(() => expect(screen.queryByRole('button', { name: /^确认导入/ })).not.toBeInTheDocument());
    expect(calls.filter((call) => call.url.includes('/outbound-import/preview-file'))).toHaveLength(2);
    expect(calls.some((call) => call.url === 'http://127.0.0.1:8787/api/outbound-import/confirm')).toBe(false);
  });

  it('does not send a manual source classification for the next file preview', async () => {
    const calls = installOutboundImportFetch([
      confirmablePreview({ sourceType: 'manual_order', sourceLabel: '导入手工订单' }),
      confirmablePreview({ sourceType: 'manual_order', sourceLabel: '导入手工订单' })
    ]);

    render(<OutboundImportPage />);
    await fillBatchContext();

    await selectFileAndInspect();

    await screen.findByRole('dialog', { name: '出库导入确认' });
    fireEvent.click(screen.getByRole('button', { name: '关闭' }));

    await selectFileAndInspect('下一批.xlsx');

    await waitFor(() => expect(calls.filter((call) => call.url.includes('/outbound-import/preview-file'))).toHaveLength(2));
    const secondPreviewParams = new URL(calls.filter((call) => call.url.includes('/outbound-import/preview-file')).at(-1)?.url ?? 'http://test').searchParams;
    expect(secondPreviewParams.get('sourceFilename')).toBe('下一批.xlsx');
    expect(secondPreviewParams.has('sourceType')).toBe(false);
  });

  it('wraps batch settings before the sidebar can clip the import form', () => {
    const css = readFileSync('src/features/inventory/OutboundPages.css', 'utf8');
    const batchBreakpoint = css.match(/@media \(max-width: 1120px\)\s*{[\s\S]*?\.outbound-page__batch-grid\s*{[^}]+}/)?.[0] ?? '';

    expect(batchBreakpoint).toContain('grid-template-columns: repeat(2, minmax(220px, 1fr));');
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

  it('lists missing express numbers as non-blocking problem rows and imports the blank value', async () => {
    const calls = installOutboundImportFetch([confirmablePreview({
      validationErrors: [{
        rowNo: 1261,
        field: 'expressNo',
        code: 'EXPRESS_NO_REQUIRED',
        value: '',
        message: '出库单号/快递单号为空；原表行仍会按唯一身份导入。',
        nonBlocking: true
      }]
    })]);
    render(<OutboundImportPage />);
    await fillBatchContext();
    await selectFileAndInspect();

    expect(await screen.findByText('第 1261 行')).toBeInTheDocument();
    expect(screen.getByText('空值')).toBeInTheDocument();
    expect(screen.getByText(/原表行仍会按唯一身份导入/)).toBeInTheDocument();
    expect(screen.getByText('留空并导入')).toBeInTheDocument();
    expect(within(screen.getByLabelText('出库导入检查结果')).queryByText('1 个问题行将保留原值导入')).not.toBeInTheDocument();
    expect(screen.getAllByText('1 个问题行将保留原值导入')).toHaveLength(1);
    const confirmButton = screen.getByRole('button', { name: '确认导入' });
    expect(confirmButton).not.toBeDisabled();
    fireEvent.click(confirmButton);

    await waitFor(() => expect(calls).toContainEqual(expect.objectContaining({
      method: 'POST',
      url: 'http://127.0.0.1:8787/api/outbound-import/confirm',
      body: {
        batchId: 'OBI-PREVIEW-01',
        confirmedPendingGoodsCodes: []
      }
    })));
  });

  it('leaves region correction counts to the actionable post-import region workspace', async () => {
    installOutboundImportFetch([confirmablePreview({
      region: { ambiguous: 0, unmatched: 1, missing: 0 }
    })]);
    render(<OutboundImportPage />);
    await fillBatchContext();
    await selectFileAndInspect();

    await screen.findByRole('dialog', { name: '出库导入确认' });
    expect(screen.queryByText(/地域待识别/)).not.toBeInTheDocument();
  });

  it('reads server state after a lost confirmation response and polls to completion without replaying the write', async () => {
    const calls = installOutboundImportFetch([confirmablePreview()], {
      confirmResponses: [{ status: 504, payload: { error: { code: 'GATEWAY_TIMEOUT', message: 'timeout' } } }],
      batchResponses: {
        'OBI-PREVIEW-01': [
          confirmablePreview({ status: 'reconciling', confirmable: false, processing: { stage: 'reconciling', progress: 90 } }),
          confirmablePreview({ status: 'confirmed', confirmable: false })
        ]
      }
    });
    render(<OutboundImportPage />);
    await fillBatchContext();
    await selectFileAndInspect();
    fireEvent.click(await screen.findByRole('button', { name: '确认导入' }));
    expect(await screen.findByRole('button', { name: '已确认导入' }, { timeout: 3000 })).toBeDisabled();
    expect(calls.filter((call) => call.url.endsWith('/outbound-import/confirm'))).toHaveLength(1);
    expect(calls.filter((call) => call.method === 'GET' && call.url.includes('/outbound-import/batches/'))).toHaveLength(2);
    expect(screen.queryByText('导入结果尚未核实')).not.toBeInTheDocument();
  });

  it('keeps an uncertain confirmation recoverable and queries status without submitting again', async () => {
    const restoredBatches: Record<string, { status?: number; batch?: Record<string, unknown> }> = {
      'OBI-PREVIEW-01': { status: 503 }
    };
    const calls = installOutboundImportFetch([confirmablePreview()], {
      confirmResponses: [{ status: 502, payload: { error: { code: 'BAD_GATEWAY', message: 'unavailable' } } }],
      restoredBatches
    });
    render(<OutboundImportPage />);
    await fillBatchContext();
    await selectFileAndInspect();
    fireEvent.click(await screen.findByRole('button', { name: '确认导入' }));
    expect(await screen.findByText('导入结果尚未核实')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '确认导入' })).toBeDisabled();
    restoredBatches['OBI-PREVIEW-01'] = { batch: confirmablePreview({ status: 'confirmed', confirmable: false }) };
    fireEvent.click(screen.getByRole('button', { name: '查询导入状态' }));
    expect(await screen.findByRole('button', { name: '已确认导入' })).toBeDisabled();
    expect(calls.filter((call) => call.url.endsWith('/outbound-import/confirm'))).toHaveLength(1);
    expect(screen.queryByText('导入结果尚未核实')).not.toBeInTheDocument();
  });

  it('does not convert a definitive confirmation rejection into a recovery success', async () => {
    const calls = installOutboundImportFetch([confirmablePreview()], {
      confirmResponses: [{ status: 409, payload: { error: { code: 'OUTBOUND_IMPORT_BATCH_NOT_CONFIRMABLE', message: '批次不可确认。' } } }],
      restoredBatch: confirmablePreview({ status: 'confirmed', confirmable: false })
    });
    render(<OutboundImportPage />);
    await fillBatchContext();
    await selectFileAndInspect();
    fireEvent.click(await screen.findByRole('button', { name: '确认导入' }));
    await expectFloatingNotification('这次导入暂不能确认');
    expect(calls.filter((call) => call.method === 'GET' && call.url.includes('/outbound-import/batches/'))).toHaveLength(0);
    expect(screen.queryByRole('button', { name: '已确认导入' })).not.toBeInTheDocument();
  });

  it('confirms a fully matched preview through the formal confirm endpoint', async () => {
    let resolveConfirm!: (response: Response) => void;
    const confirmResponse = new Promise<Response>((resolve) => { resolveConfirm = resolve; });
    const calls = installOutboundImportFetch([confirmablePreview()], { confirmResponse });

    render(<OutboundImportPage />);
    await fillBatchContext();
    await selectFileAndInspect();

    const confirmButton = await screen.findByRole('button', { name: '确认导入' });
    await waitFor(() => expect(getNotifications().filter((notice) =>
      notice.open && notice.message === '检查通过，尚未写入数据，请点击确认导入。'
    )).toHaveLength(1));
    expect(confirmButton).not.toBeDisabled();
    fireEvent.click(confirmButton);

    await waitFor(() => {
      expect(calls).toContainEqual({
        method: 'POST',
        url: 'http://127.0.0.1:8787/api/outbound-import/confirm',
        contentType: 'application/json',
        body: { batchId: 'OBI-PREVIEW-01', confirmedPendingGoodsCodes: [] }
      });
      expect(getNotifications().filter((notice) =>
        notice.open && notice.tone === 'loading' && notice.message === '正在确认出库导入'
      )).toHaveLength(1);
    });
    resolveConfirm(jsonResponse({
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
    }));
    await expectFloatingNotification('增量导入已完成；新增或更新的明细已生效，归档 4 行旧明细');
    expect(getNotifications().filter((notice) =>
      notice.open && String(notice.message).startsWith('增量导入已完成；新增或更新的明细已生效，归档 4 行旧明细')
    )).toHaveLength(1);
    expect(getNotifications()).toEqual(expect.arrayContaining([expect.objectContaining({ dedupeKey: 'outbound-import-confirm', tone: 'success' })]));
  });

});
