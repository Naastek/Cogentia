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
    unmatchedShops: ['原始抖音店'],
    validationErrors: [],
    matched: { rows: 8, skuCodes: 7, shops: 7 },
    overwriteImpact: { totalRows: 4, totalQuantity: 12, scopes: [] },
    confirmable: false,
    ...overrides
  };
}

function installOutboundImportFetch(previews: Array<Record<string, unknown>>) {
  const calls: FetchCall[] = [];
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

    if (url.endsWith('/outbound-import/preview')) {
      return jsonResponse({ data: previews.shift() ?? previewPayload() }, 201);
    }

    if (url.includes('/outbound-import/preview-file')) {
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

    if (url.endsWith('/platform-shops')) {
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

    if (url.endsWith('/platform-shop-aliases')) {
      return jsonResponse({ data: { id: 'ALIAS-001', shopId: body.shopId, rawShopName: body.rawShopName, normalizedRawShopName: String(body.rawShopName ?? ''), status: '启用' } }, 201);
    }

    return jsonResponse({ error: { code: 'NOT_FOUND', message: 'Not found' } }, 404);
  }) as typeof fetch;
  return calls;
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

  it('renders preview details and blocks confirm when shops or SKU codes are unmatched', async () => {
    const calls = installOutboundImportFetch([previewPayload()]);

    render(<OutboundImportPage />);

    fireEvent.change(screen.getByLabelText('选择仓库出库 xlsx 文件'), {
      target: { files: [new File(['xlsx'], '润佳仓出库.xlsx', { type: 'application/zip' })] }
    });
    expect(await screen.findByText('已选择 润佳仓出库.xlsx，点击生成预览后由后端读取原档 sheet。')).toBeInTheDocument();
    expect(readSheetMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '生成预览' }));

    expect(await screen.findByRole('dialog', { name: '出库导入确认' })).toBeInTheDocument();
    expect(screen.getByLabelText('出库导入预览摘要')).toHaveTextContent('安徽滁州润佳仓');
    expect(screen.getByLabelText('出库导入预览摘要')).toHaveTextContent('空行 2 / NA 1');
    expect(screen.getByText('覆盖已有记录')).toBeInTheDocument();
    expect(screen.getAllByText('原始抖音店').length).toBeGreaterThan(0);
    expect(screen.getByText('SKU-UNKNOWN')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '确认导入' })).toBeDisabled();
    expect(screen.getByText(/未匹配或校验异常未解决前不可导入/)).toBeInTheDocument();
    expect(calls[0]?.body).toEqual({
      byteLength: 4
    });
    expect(calls[0]?.contentType).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    expect(calls[0]?.url).toBe('http://127.0.0.1:8787/api/outbound-import/preview-file?sourceFilename=%E6%B6%A6%E4%BD%B3%E4%BB%93%E5%87%BA%E5%BA%93.xlsx');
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

  it('creates a shop alias for an unmatched shop and enables confirm after re-preview', async () => {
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

    fireEvent.change(screen.getByLabelText('选择仓库出库 xlsx 文件'), {
      target: { files: [new File(['xlsx'], '润佳仓出库.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })] }
    });
    await screen.findByText('已选择 润佳仓出库.xlsx，点击生成预览后由后端读取原档 sheet。');
    fireEvent.click(screen.getByRole('button', { name: '生成预览' }));
    expect(await screen.findAllByText('原始抖音店')).not.toHaveLength(0);
    expect(screen.getByRole('button', { name: '确认导入' })).toBeDisabled();

    fireEvent.click(await screen.findByRole('combobox', { name: '选择 原始抖音店 的规范店铺' }));
    fireEvent.click(await screen.findByRole('option', { name: /馥植广荟官方旗舰店/ }));
    fireEvent.click(screen.getByRole('button', { name: '创建店铺别名 原始抖音店' }));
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
});
