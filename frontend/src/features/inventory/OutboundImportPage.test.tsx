import { readFileSync } from 'node:fs';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureApiClient } from '../../api/client';
import { setRuntimePermissions } from '../../lib/permission';
import { OutboundImportPage } from './OutboundImportPage';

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
    unmatchedSkuMappings: [{ skuCode: 'SKU-UNKNOWN', productName: '山药米饮' }],
    unmatchedShops: ['原始抖音店'],
    validationErrors: [],
    matched: { rows: 8, skuCodes: 7, shops: 7 },
    overwriteImpact: { totalRows: 4, totalQuantity: 12, scopes: [] },
    confirmable: false,
    ...overrides
  };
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

    if (url.endsWith('/outbound-import/preview')) {
      return jsonResponse({ data: previews.shift() ?? previewPayload() }, 201);
    }

    if (url.includes('/outbound-import/preview-file')) {
      previewFileCallCount += 1;
      if (options.previewFileFailureAtCall === previewFileCallCount) {
        return jsonResponse(
          options.previewFileFailurePayload ?? { error: { code: 'OUTBOUND_PREVIEW_FAILED', message: '出库导入预览失败。' } },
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
  });

  afterEach(() => {
    setRuntimePermissions([]);
    globalThis.fetch = originalFetch;
  });

  it('gates outbound import behind inventory.manage', () => {
    setRuntimePermissions([]);

    render(<OutboundImportPage />);

    expect(screen.getByText('当前角色不能上传或确认仓库出库导入')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '生成预览' })).not.toBeInTheDocument();
  });

  it('shows data month and warehouse settings before file selection and sends them to preview', async () => {
    const calls = installOutboundImportFetch([previewPayload()]);

    render(<OutboundImportPage />);

    expect(screen.queryByRole('button', { name: '导入手工订单' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '线下店铺' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '数据月份，请选择月份' })).toBeInTheDocument();
    expect(screen.getByLabelText('月份起止时间')).toHaveTextContent('选择月份后自动显示');
    expect(screen.getByRole('combobox', { name: '导入仓库' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '生成预览' })).toBeDisabled();

    selectDataMonth('2026-05');
    expect(screen.getByLabelText('月份起止时间')).toHaveTextContent('2026-05-01 至 2026-05-31');

    await fillBatchContext({ warehouseName: '湖南郴州景发仓' });
    expect(screen.getByLabelText('月份起止时间')).toHaveTextContent('2026-06-01 至 2026-06-30');

    fireEvent.change(screen.getByLabelText('选择仓库出库 xlsx 文件'), {
      target: { files: [new File(['xlsx'], '郴州豆奶.xlsx', { type: 'application/zip' })] }
    });
    fireEvent.click(screen.getByRole('button', { name: '生成预览' }));

    await screen.findByRole('dialog', { name: '出库导入确认' });
    expect(screen.getByLabelText('出库导入预览摘要')).toHaveTextContent('导入设定');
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
      previewPayload({ sourceType: 'manual_order', sourceLabel: '导入手工订单' }),
      previewPayload({ sourceType: 'offline_shop', sourceLabel: '线下店铺' })
    ]);

    render(<OutboundImportPage />);
    expect(screen.queryByRole('button', { name: '导入手工订单' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '线下店铺' })).not.toBeInTheDocument();
    await fillBatchContext();

    fireEvent.change(screen.getByLabelText('选择仓库出库 xlsx 文件'), {
      target: { files: [new File(['xlsx'], '润佳仓出库.xlsx', { type: 'application/zip' })] }
    });
    fireEvent.click(screen.getByRole('button', { name: '生成预览' }));

    await screen.findByRole('dialog', { name: '出库导入确认' });
    expect(screen.getByRole('group', { name: '导入设定' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '线下店铺' }));
    expect(screen.getByRole('button', { name: '导入手工订单' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: '线下店铺' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: '重新预览' }));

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
    fireEvent.click(screen.getByRole('button', { name: '生成预览' }));

    expect(await screen.findByRole('button', { name: '确认导入' })).not.toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '线下店铺' }));

    expect(screen.getByRole('button', { name: '确认导入' })).toBeDisabled();
    expect(screen.getByText('导入设定已变更，需重新预览')).toBeInTheDocument();
    expect(screen.getByText('导入设定变更后必须重新预览；确认前不会使用旧批次写入。')).toBeInTheDocument();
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
        previewFileFailurePayload: { error: { code: 'OUTBOUND_PREVIEW_FAILED', message: '重新预览失败，旧预览已失效。' } }
      }
    );

    render(<OutboundImportPage />);
    await fillBatchContext();

    fireEvent.change(screen.getByLabelText('选择仓库出库 xlsx 文件'), {
      target: { files: [new File(['xlsx'], '润佳仓出库.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })] }
    });
    fireEvent.click(screen.getByRole('button', { name: '生成预览' }));

    expect(await screen.findByRole('button', { name: '确认导入' })).not.toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '重新预览' }));

    expect(await screen.findByText('重新预览失败，旧预览已失效。')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('button', { name: '确认导入' })).not.toBeInTheDocument());
    expect(calls.filter((call) => call.url.includes('/outbound-import/preview-file'))).toHaveLength(2);
    expect(calls.some((call) => call.url === 'http://127.0.0.1:8787/api/outbound-import/confirm')).toBe(false);
  });

  it('does not carry a drawer-only source type into the next file preview', async () => {
    const calls = installOutboundImportFetch([
      previewPayload({ sourceType: 'manual_order', sourceLabel: '导入手工订单' }),
      previewPayload({ sourceType: 'manual_order', sourceLabel: '导入手工订单' })
    ]);

    render(<OutboundImportPage />);
    await fillBatchContext();

    fireEvent.change(screen.getByLabelText('选择仓库出库 xlsx 文件'), {
      target: { files: [new File(['xlsx'], '润佳仓出库.xlsx', { type: 'application/zip' })] }
    });
    fireEvent.click(screen.getByRole('button', { name: '生成预览' }));

    await screen.findByRole('dialog', { name: '出库导入确认' });
    fireEvent.click(screen.getByRole('button', { name: '线下店铺' }));
    fireEvent.click(screen.getByRole('button', { name: '关闭' }));

    fireEvent.change(screen.getByLabelText('选择仓库出库 xlsx 文件'), {
      target: { files: [new File(['xlsx'], '下一批.xlsx', { type: 'application/zip' })] }
    });
    fireEvent.click(screen.getByRole('button', { name: '生成预览' }));

    await waitFor(() => expect(calls.filter((call) => call.url.includes('/outbound-import/preview-file'))).toHaveLength(2));
    expect(calls.filter((call) => call.url.includes('/outbound-import/preview-file')).at(-1)?.url).toBe(
      'http://127.0.0.1:8787/api/outbound-import/preview-file?sourceFilename=%E4%B8%8B%E4%B8%80%E6%89%B9.xlsx&warehouseId=WH-RJ&settlementMonth=2026-06&sourceType=manual_order'
    );
  });

  it('renders preview details and blocks confirm when shops or SKU codes are unmatched', async () => {
    const calls = installOutboundImportFetch([previewPayload()]);

    render(<OutboundImportPage />);
    await fillBatchContext();

    fireEvent.change(screen.getByLabelText('选择仓库出库 xlsx 文件'), {
      target: { files: [new File(['xlsx'], '润佳仓出库.xlsx', { type: 'application/zip' })] }
    });
    expect(await screen.findByText('已选择 润佳仓出库.xlsx，点击生成预览后由后端读取原档 sheet。')).toBeInTheDocument();
    expect(readSheetMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '生成预览' }));

    expect(await screen.findByRole('dialog', { name: '出库导入确认' })).toBeInTheDocument();
    expect(screen.getByLabelText('出库导入预览摘要')).toHaveTextContent('安徽滁州润佳仓');
    expect(screen.getByLabelText('出库导入预览摘要')).toHaveTextContent('空行 2 / 无效值 1');
    expect(screen.getByText('覆盖已有记录')).toBeInTheDocument();
    expect(screen.getAllByText('原始抖音店').length).toBeGreaterThan(0);
    expect(screen.getByText('SKU-UNKNOWN')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '确认导入' })).toBeDisabled();
    expect(screen.getByText(/未匹配或校验异常未解决前不可导入/)).toBeInTheDocument();
    const previewCall = outboundPreviewFileCall(calls);
    expect(previewCall?.body).toEqual({
      byteLength: 4
    });
    expect(previewCall?.contentType).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    expect(previewCall?.url).toBe('http://127.0.0.1:8787/api/outbound-import/preview-file?sourceFilename=%E6%B6%A6%E4%BD%B3%E4%BB%93%E5%87%BA%E5%BA%93.xlsx&warehouseId=WH-RJ&settlementMonth=2026-06&sourceType=manual_order');
  });

  it('stacks shop and SKU matching panels in the confirmation drawer', () => {
    const css = readFileSync('src/features/inventory/OutboundPages.css', 'utf8');
    const matchGridRule = css.match(/\.outbound-page__match-grid\s*{[^}]+}/)?.[0] ?? '';

    expect(matchGridRule).toContain('grid-template-columns: minmax(0, 1fr);');
    expect(matchGridRule).not.toContain('repeat(2');
  });

  it('wraps batch settings before the sidebar can clip the import form', () => {
    const css = readFileSync('src/features/inventory/OutboundPages.css', 'utf8');
    const batchBreakpoint = css.match(/@media \(max-width: 1120px\)\s*{[\s\S]*?\.outbound-page__batch-grid\s*{[^}]+}/)?.[0] ?? '';

    expect(batchBreakpoint).toContain('grid-template-columns: minmax(220px, 1fr) minmax(150px, 0.8fr);');
  });

  it('allows confirm after master data is resolved and preview is refreshed', async () => {
    const calls = installOutboundImportFetch([
      previewPayload(),
      previewPayload({
        confirmable: true,
        unmatchedSkuCodes: [],
        unmatchedShops: [],
        matched: { rows: 8, skuCodes: 8, shops: 8 }
      })
    ]);

    render(<OutboundImportPage />);
    await fillBatchContext();

    fireEvent.change(screen.getByLabelText('选择仓库出库 xlsx 文件'), {
      target: { files: [new File(['xlsx'], '润佳仓出库.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })] }
    });
    await screen.findByText('已选择 润佳仓出库.xlsx，点击生成预览后由后端读取原档 sheet。');
    fireEvent.click(screen.getByRole('button', { name: '生成预览' }));
    expect(await screen.findByRole('button', { name: '确认导入' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: '重新预览' }));

    await waitFor(() => expect(screen.getByRole('button', { name: '确认导入' })).not.toBeDisabled());
    expect(screen.getByText('全部匹配，可导入')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '确认导入' }));

    await waitFor(() =>
      expect(calls).toContainEqual({
        method: 'POST',
        url: 'http://127.0.0.1:8787/api/outbound-import/confirm',
        contentType: 'application/json',
        body: { batchId: 'OBI-PREVIEW-01' }
      })
    );
    expect(await screen.findByText('出库导入完成：新增 8 行，覆盖 4 行。')).toBeInTheDocument();
  });

  it('matches an unmatched shop to an existing shop without presenting alias creation language', async () => {
    setRuntimePermissions(['inventory.manage', 'platformShop.manage']);
    const calls = installOutboundImportFetch([
      previewPayload({ unmatchedSkuCodes: [], matched: { rows: 8, skuCodes: 8, shops: 7 } }),
      previewPayload({
        confirmable: true,
        unmatchedSkuCodes: [],
        unmatchedShops: [],
        matched: { rows: 8, skuCodes: 8, shops: 8 }
      })
    ]);

    render(<OutboundImportPage />);
    await fillBatchContext();

    fireEvent.change(screen.getByLabelText('选择仓库出库 xlsx 文件'), {
      target: { files: [new File(['xlsx'], '润佳仓出库.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })] }
    });
    await screen.findByText('已选择 润佳仓出库.xlsx，点击生成预览后由后端读取原档 sheet。');
    fireEvent.click(screen.getByRole('button', { name: '生成预览' }));
    expect(await screen.findAllByText('原始抖音店')).not.toHaveLength(0);
    expect(screen.getByRole('button', { name: '确认导入' })).toBeDisabled();

    fireEvent.click(await screen.findByRole('combobox', { name: '选择 原始抖音店 的规范店铺' }));
    fireEvent.click(await screen.findByRole('option', { name: /馥植广荟官方旗舰店/ }));
    expect(screen.queryByText(/创建店铺别名/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '匹配到此店铺 原始抖音店' }));
    await waitFor(() =>
      expect(calls).toContainEqual({
        method: 'POST',
        url: 'http://127.0.0.1:8787/api/platform-shop-aliases',
        contentType: 'application/json',
        body: { shopId: 'SHOP-DY-FZGH', rawShopName: '原始抖音店' }
      })
    );

    fireEvent.click(screen.getByRole('button', { name: '重新预览' }));

    await waitFor(() => expect(screen.getByRole('button', { name: '确认导入' })).not.toBeDisabled());
    expect(screen.getByText('全部匹配，可导入')).toBeInTheDocument();
  });

  it('creates a dealer for an unmatched shop name and enables confirm after re-preview', async () => {
    setRuntimePermissions(['inventory.manage', 'platformShop.manage']);
    const calls = installOutboundImportFetch([
      previewPayload({ unmatchedSkuCodes: [], unmatchedSkuMappings: [], matched: { rows: 8, skuCodes: 8, shops: 7 } }),
      previewPayload({
        confirmable: true,
        unmatchedSkuCodes: [],
        unmatchedSkuMappings: [],
        unmatchedShops: [],
        matched: { rows: 8, skuCodes: 8, shops: 8 }
      })
    ]);

    render(<OutboundImportPage />);
    await fillBatchContext();

    fireEvent.change(screen.getByLabelText('选择仓库出库 xlsx 文件'), {
      target: { files: [new File(['xlsx'], '润佳仓出库.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })] }
    });
    await screen.findByText('已选择 润佳仓出库.xlsx，点击生成预览后由后端读取原档 sheet。');
    fireEvent.click(screen.getByRole('button', { name: '生成预览' }));

    fireEvent.click(await screen.findByRole('button', { name: '创建经销商 原始抖音店' }));
    await waitFor(() =>
      expect(calls).toContainEqual({
        method: 'POST',
        url: 'http://127.0.0.1:8787/api/platform-shops',
        contentType: 'application/json',
        body: { shop: '原始抖音店', category: '渠道', platform: '手工渠道', channel: 'manual', status: '启用' }
      })
    );
    expect(await screen.findByText('已创建经销商 原始抖音店，请重新预览刷新结果。')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '重新预览' }));

    await waitFor(() => expect(screen.getByRole('button', { name: '确认导入' })).not.toBeDisabled());
    expect(screen.getByText('全部匹配，可导入')).toBeInTheDocument();
  });

  it('shows backend validation errors when dealer creation fails', async () => {
    setRuntimePermissions(['inventory.manage', 'platformShop.manage']);
    const calls = installOutboundImportFetch(
      [previewPayload({ unmatchedSkuCodes: [], unmatchedSkuMappings: [], matched: { rows: 8, skuCodes: 8, shops: 7 } })],
      {
        platformShopCreate: {
          status: 400,
          payload: { error: { code: 'INVALID_PLATFORM_SHOP_PAYLOAD', message: '店铺类别必须是自营或渠道。' } }
        }
      }
    );

    render(<OutboundImportPage />);
    await fillBatchContext();

    fireEvent.change(screen.getByLabelText('选择仓库出库 xlsx 文件'), {
      target: { files: [new File(['xlsx'], '润佳仓出库.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })] }
    });
    await screen.findByText('已选择 润佳仓出库.xlsx，点击生成预览后由后端读取原档 sheet。');
    fireEvent.click(screen.getByRole('button', { name: '生成预览' }));

    fireEvent.click(await screen.findByRole('button', { name: '创建经销商 原始抖音店' }));

    await screen.findByText('店铺类别必须是自营或渠道。');
    expect(calls.some((call) => call.method === 'POST' && call.url.endsWith('/platform-shops'))).toBe(true);
  });

  it('matches an unmatched SKU code through warehouse-code mapping and enables confirm after re-preview', async () => {
    setRuntimePermissions(['inventory.manage', 'salesUnit.edit']);
    const calls = installOutboundImportFetch([
      previewPayload({ unmatchedShops: [], matched: { rows: 8, skuCodes: 7, shops: 8 } }),
      previewPayload({
        confirmable: true,
        unmatchedSkuCodes: [],
        unmatchedSkuMappings: [],
        unmatchedShops: [],
        matched: { rows: 8, skuCodes: 8, shops: 8 }
      })
    ]);

    render(<OutboundImportPage />);
    await fillBatchContext();

    fireEvent.change(screen.getByLabelText('选择仓库出库 xlsx 文件'), {
      target: { files: [new File(['xlsx'], '润佳仓出库.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })] }
    });
    await screen.findByText('已选择 润佳仓出库.xlsx，点击生成预览后由后端读取原档 sheet。');
    fireEvent.click(screen.getByRole('button', { name: '生成预览' }));

    fireEvent.click(await screen.findByRole('button', { name: '匹配货品编号 SKU-UNKNOWN' }));
    await waitFor(() =>
      expect(calls).toContainEqual({
        method: 'POST',
        url: 'http://127.0.0.1:8787/api/sales-units/warehouse-codes/preview',
        contentType: 'application/json',
        body: { rows: [{ rowNo: 1, productName: '山药米饮', shippingCode: 'SKU-UNKNOWN', warehouseName: '安徽滁州润佳仓' }] }
      })
    );
    await waitFor(() =>
      expect(calls.some((call) => call.url === 'http://127.0.0.1:8787/api/sales-units/warehouse-codes/confirm' && call.method === 'POST')).toBe(true)
    );

    fireEvent.click(screen.getByRole('button', { name: '重新预览' }));

    await waitFor(() => expect(screen.getByRole('button', { name: '确认导入' })).not.toBeDisabled());
    expect(screen.getByText('全部匹配，可导入')).toBeInTheDocument();
  });

  it('does not auto-confirm SKU mapping when warehouse-code preview needs manual review', async () => {
    setRuntimePermissions(['inventory.manage', 'salesUnit.edit']);
    const calls = installOutboundImportFetch(
      [previewPayload({ unmatchedShops: [], matched: { rows: 8, skuCodes: 7, shops: 8 } })],
      {
        warehouseCodePreview: (body) => ({
          counts: { total: 1, create: 0, update: 1, unchanged: 0, error: 0 },
          rows: [
            {
              rowId: 'row-sku-unknown',
              rowNo: 1,
              action: 'update',
              productName: body.rows?.[0]?.productName,
              shippingCode: body.rows?.[0]?.shippingCode,
              warehouseName: body.rows?.[0]?.warehouseName,
              warehouseId: 'WH-RJ',
              warnings: ['将覆盖现有仓库编码'],
              errors: [],
              existing: { productName: '旧货品', shippingCode: body.rows?.[0]?.shippingCode, warehouseName: '其他仓' },
              next: { productName: body.rows?.[0]?.productName, shippingCode: body.rows?.[0]?.shippingCode, warehouseName: body.rows?.[0]?.warehouseName, warehouseId: 'WH-RJ' }
            }
          ]
        })
      }
    );

    render(<OutboundImportPage />);
    await fillBatchContext();

    fireEvent.change(screen.getByLabelText('选择仓库出库 xlsx 文件'), {
      target: { files: [new File(['xlsx'], '润佳仓出库.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })] }
    });
    await screen.findByText('已选择 润佳仓出库.xlsx，点击生成预览后由后端读取原档 sheet。');
    fireEvent.click(screen.getByRole('button', { name: '生成预览' }));

    fireEvent.click(await screen.findByRole('button', { name: '匹配货品编号 SKU-UNKNOWN' }));

    await screen.findByText('SKU-UNKNOWN 需要到仓库编码页确认新增或覆盖后，再重新预览出库导入。');
    expect(calls.some((call) => call.url === 'http://127.0.0.1:8787/api/sales-units/warehouse-codes/confirm' && call.method === 'POST')).toBe(false);
  });

  it('does not auto-confirm SKU mapping when it resolves only to an optional sales unit', async () => {
    setRuntimePermissions(['inventory.manage', 'salesUnit.edit']);
    const calls = installOutboundImportFetch(
      [previewPayload({ unmatchedShops: [], matched: { rows: 8, skuCodes: 7, shops: 8 } })],
      {
        warehouseCodePreview: (body) => ({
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
                salesUnitId: 'SU-OPTIONAL-ONLY'
              }
            }
          ]
        })
      }
    );

    render(<OutboundImportPage />);
    await fillBatchContext();

    fireEvent.change(screen.getByLabelText('选择仓库出库 xlsx 文件'), {
      target: { files: [new File(['xlsx'], '润佳仓出库.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })] }
    });
    await screen.findByText('已选择 润佳仓出库.xlsx，点击生成预览后由后端读取原档 sheet。');
    fireEvent.click(screen.getByRole('button', { name: '生成预览' }));

    fireEvent.click(await screen.findByRole('button', { name: '匹配货品编号 SKU-UNKNOWN' }));

    await screen.findByText('SKU-UNKNOWN 需要到仓库编码页确认新增或覆盖后，再重新预览出库导入。');
    expect(calls.some((call) => call.url === 'http://127.0.0.1:8787/api/sales-units/warehouse-codes/confirm' && call.method === 'POST')).toBe(false);
  });

  it('creates an optional sales unit for an unmatched SKU and refreshes preview in place', async () => {
    setRuntimePermissions(['inventory.manage', 'salesUnit.edit']);
    const calls = installOutboundImportFetch(
      [
        previewPayload({ unmatchedShops: [], matched: { rows: 8, skuCodes: 7, shops: 8 } }),
        previewPayload({
          confirmable: true,
          unmatchedSkuCodes: [],
          unmatchedSkuMappings: [],
          unmatchedShops: [],
          matched: { rows: 8, skuCodes: 8, shops: 8 }
        })
      ],
      {
        warehouseCodePreview: (body) => ({
          counts: { total: 1, create: 1, update: 0, unchanged: 0, error: 0 },
          rows: [
            {
              rowId: 'row-sku-new',
              rowNo: 1,
              action: 'create',
              productName: body.rows?.[0]?.productName,
              shippingCode: body.rows?.[0]?.shippingCode,
              warehouseName: body.rows?.[0]?.warehouseName,
              warehouseId: 'WH-RJ',
              warnings: ['未匹配到现有商品，确认后将创建待完善销售单元并绑定仓库编码'],
              errors: [],
              next: {
                productName: body.rows?.[0]?.productName,
                shippingCode: body.rows?.[0]?.shippingCode,
                warehouseName: body.rows?.[0]?.warehouseName,
                warehouseId: 'WH-RJ',
                createSalesUnit: true
              }
            }
          ]
        })
      }
    );

    render(<OutboundImportPage />);
    await fillBatchContext();

    fireEvent.change(screen.getByLabelText('选择仓库出库 xlsx 文件'), {
      target: { files: [new File(['xlsx'], '润佳仓出库.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })] }
    });
    await screen.findByText('已选择 润佳仓出库.xlsx，点击生成预览后由后端读取原档 sheet。');
    fireEvent.click(screen.getByRole('button', { name: '生成预览' }));

    fireEvent.click(await screen.findByRole('button', { name: '新建货品编号 SKU-UNKNOWN' }));
    const nameInput = await screen.findByLabelText('商品名称');
    expect(nameInput).toHaveValue('山药米饮');
    fireEvent.change(nameInput, { target: { value: '山药米饮新商品' } });
    fireEvent.click(screen.getByRole('button', { name: '新建并刷新预览' }));

    await waitFor(() =>
      expect(calls).toContainEqual({
        method: 'POST',
        url: 'http://127.0.0.1:8787/api/sales-units/warehouse-codes/preview',
        contentType: 'application/json',
        body: { rows: [{ rowNo: 1, productName: '山药米饮新商品', shippingCode: 'SKU-UNKNOWN', warehouseName: '安徽滁州润佳仓' }] }
      })
    );
    await waitFor(() => expect(calls.some((call) => call.url === 'http://127.0.0.1:8787/api/sales-units/warehouse-codes/confirm' && call.method === 'POST')).toBe(true));
    await waitFor(() => expect(calls.filter((call) => call.url.includes('/outbound-import/preview-file'))).toHaveLength(2));
    await waitFor(() => expect(screen.getByRole('button', { name: '确认导入' })).not.toBeDisabled());
    expect(screen.getByText('全部匹配，可导入')).toBeInTheDocument();
  });
});
