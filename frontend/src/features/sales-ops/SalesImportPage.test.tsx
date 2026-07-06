import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureApiClient } from '../../api/client';
import { setRuntimePermissions } from '../../lib/permission';
import { SalesImportPage } from './SalesImportPage';

const readSheetMock = vi.hoisted(() => vi.fn());

vi.mock('read-excel-file/browser', () => ({
  default: readSheetMock,
  readSheet: readSheetMock
}));

type FetchCall = {
  method: string;
  url: string;
  body?: unknown;
};

const originalFetch = globalThis.fetch;

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    headers: { 'Content-Type': 'application/json' },
    status
  });
}

function installSalesImportFetch(previewOverrides: Record<string, unknown> = {}) {
  const calls: FetchCall[] = [];
  globalThis.fetch = (async (input, init) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, url, body });

    if (url.endsWith('/sales-import/preview')) {
      return jsonResponse({
        data: {
          batchId: 'BATCH-PERIODIC-001',
          status: '待确认',
          rows: [
            { rowNo: 1, order_no: 'DY-001', platform_sku: 'SKU-CP-BOX', amount: 58, quantity: 1, ownerUser: 'U-EC-01 / 陈君权' },
            { rowNo: 2, order_no: 'DY-002', platform_sku: 'SKU-HMR-BOX', amount: 129, quantity: 2, owner_user: 'U-SALE-02 / 周舟' },
            { rowNo: 3, order_no: 'DY-003', platform_sku: 'SKU-HSJ-JAR', amount: 39.9, quantity: 1, 负责人: 'U-SALE-03 / 林澈' },
            { rowNo: 4, order_no: 'DY-004', platform_sku: 'SKU-UNKNOWN', amount: 9.9, quantity: 1 }
          ],
          fieldMapping: [{ sourceField: 'platform_sku', targetField: 'salesUnitCode', required: true }],
          validationErrors: [],
          ...previewOverrides
        }
      });
    }

    if (url.endsWith('/sales-import/confirm')) {
      return jsonResponse({ data: { batchId: 'BATCH-PERIODIC-001', status: '已确认' } });
    }

    if (url.endsWith('/sales-orders')) {
      return jsonResponse({ data: { id: 'SO-MANUAL-001', status: '已创建' } }, 201);
    }

    return jsonResponse({ error: { code: 'NOT_FOUND', message: 'Not found' } }, 404);
  }) as typeof fetch;
  return calls;
}

function chooseSelectOption(label: string, option: string) {
  const trigger = screen.getByRole('combobox', { name: label });
  if (trigger.getAttribute('aria-expanded') !== 'true') {
    fireEvent.click(trigger);
  }
  fireEvent.click(screen.getByRole('option', { name: option }));
}

describe('SalesImportPage', () => {
  beforeEach(() => {
    configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
    setRuntimePermissions(['sales.import']);
    readSheetMock.mockReset();
  });

  afterEach(() => {
    setRuntimePermissions([]);
    globalThis.fetch = originalFetch;
  });

  it('gates the page on the sales.import permission', () => {
    setRuntimePermissions([]);

    render(<SalesImportPage />);

    expect(screen.getByText('无权限查看')).toBeInTheDocument();
    expect(screen.getByText('sales.import')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '生成预览' })).not.toBeInTheDocument();
  });

  it('keeps the upload page focused and sends the selected shop as import context', async () => {
    const calls = installSalesImportFetch();

    render(<SalesImportPage />);

    expect(screen.getByRole('heading', { name: '数据上传' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '数据导入设置' })).not.toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: '数据来源' })).toHaveValue('douyin_shop');
    expect(screen.getByLabelText('店铺名称')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '店铺定期上传入口' })).not.toBeInTheDocument();
    expect(screen.queryByText('定期上传入口')).not.toBeInTheDocument();
    expect(screen.queryByText('定期上传')).not.toBeInTheDocument();
    expect(screen.queryByText(/sales\.import/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/识别字段|SKU 字段|每日\/每周上传订单明细/)).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '仓库出库匹配' })).not.toBeInTheDocument();

    chooseSelectOption('数据来源', '小红书');
    fireEvent.change(screen.getByLabelText('店铺名称'), { target: { value: '馥植旗舰店' } });
    expect(screen.getByRole('combobox', { name: '数据来源' })).toHaveValue('xiaohongshu');

    fireEvent.click(screen.getByRole('button', { name: '生成预览' }));

    expect(await screen.findByLabelText('预览批次辅助信息')).toHaveTextContent('BATCH-PERIODIC-001');
    expect(screen.getByLabelText('预览批次辅助信息')).toHaveTextContent('来源：小红书');
    expect(screen.getByLabelText('预览批次辅助信息')).toHaveTextContent('店铺：馥植旗舰店');
    expect(calls[0]?.body).toMatchObject({
      csv: 'order_no,sales_unit_code,amount,quantity,owner_user,platform,shop\nXHS-018,SKU-HMR-BOX,129,1,U-SALE-02 / 周舟,小红书,馥植旗舰店'
    });
    expect(screen.queryByRole('columnheader', { name: '来源字段' })).not.toBeInTheDocument();
  });

  it('requires a shop name before generating a batch preview', () => {
    const calls = installSalesImportFetch();

    render(<SalesImportPage />);

    fireEvent.click(screen.getByRole('button', { name: '生成预览' }));

    expect(screen.getByRole('status')).toHaveTextContent('请输入店铺名称后再生成预览。');
    expect(calls).toEqual([]);
  });

  it('uses the page-level shop name even when the file contains a shop column', async () => {
    const calls = installSalesImportFetch();

    render(<SalesImportPage />);

    fireEvent.change(screen.getByLabelText('店铺名称'), { target: { value: '馥植旗舰店' } });
    fireEvent.change(screen.getByLabelText('销售 CSV / 粘贴数据'), {
      target: { value: 'order_no,platform_sku,shop,amount,quantity\nDY-001,SKU-CP-BOX,旧店铺,58,1' }
    });
    fireEvent.click(screen.getByRole('button', { name: '生成预览' }));

    await screen.findByText('U-EC-01 / 陈君权');

    expect(calls[0]?.body).toMatchObject({
      csv: 'order_no,sales_unit_code,shop,amount,quantity,platform\nDY-001,SKU-CP-BOX,馥植旗舰店,58,1,抖音'
    });
  });

  it('shows the import settings shortcut only when the user can view integration settings', () => {
    render(<SalesImportPage />);
    expect(screen.queryByRole('link', { name: '数据导入设置' })).not.toBeInTheDocument();

    setRuntimePermissions(['sales.import', 'api.view']);
    render(<SalesImportPage />);

    expect(screen.getByRole('link', { name: '数据导入设置' })).toHaveAttribute('href', '/integration/import-templates');
  });

  it('accepts store Excel uploads and sends the normalized sheet rows through preview', async () => {
    const calls = installSalesImportFetch();
    readSheetMock.mockResolvedValue([
      ['order_no', 'item_code', 'amount', 'quantity', 'owner_user', 'buyer_note'],
      ['XHS-019', 'SKU-HMR-BOX', 129, 1, 'U-SALE-02 / 周舟', 'ACME, Inc "VIP"']
    ]);

    render(<SalesImportPage />);

    chooseSelectOption('数据来源', '小红书');
    fireEvent.change(screen.getByLabelText('店铺名称'), { target: { value: '馥植旗舰店' } });
    fireEvent.change(screen.getByLabelText('选择 Excel / CSV 文件'), {
      target: {
        files: [new File(['binary'], '小红书店铺销售表.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })]
      }
    });

    expect(await screen.findByText('已读取文件：小红书店铺销售表.xlsx')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '生成预览' }));

    expect(await screen.findByText('U-EC-01 / 陈君权')).toBeInTheDocument();
    expect(calls[0]?.body).toMatchObject({
      csv: 'order_no,sales_unit_code,amount,quantity,owner_user,buyer_note,platform,shop\nXHS-019,SKU-HMR-BOX,129,1,U-SALE-02 / 周舟,"ACME, Inc ""VIP""",小红书,馥植旗舰店'
    });
  });

  it('previews periodic platform uploads with settlement month and displays recognized owner fallbacks', async () => {
    const calls = installSalesImportFetch();

    render(<SalesImportPage />);

    chooseSelectOption('数据来源', '抖音');
    fireEvent.change(screen.getByLabelText('店铺名称'), { target: { value: '馥植广荟食品专卖店' } });
    fireEvent.change(screen.getByLabelText('结算月份'), { target: { value: '2026-06' } });
    fireEvent.change(screen.getByLabelText('销售 CSV / 粘贴数据'), {
      target: { value: 'order_no,platform_sku,amount,quantity\nDY-001,SKU-CP-BOX,58,1' }
    });
    fireEvent.click(screen.getByRole('button', { name: '生成预览' }));

    expect(await screen.findByRole('columnheader', { name: '自动解析负责人' })).toBeInTheDocument();
    expect(await screen.findByText('U-EC-01 / 陈君权')).toBeInTheDocument();
    expect(screen.getByText('U-SALE-02 / 周舟')).toBeInTheDocument();
    expect(screen.getByText('U-SALE-03 / 林澈')).toBeInTheDocument();
    expect(screen.getByText('未识别')).toBeInTheDocument();
    expect(screen.queryByText('undefined')).not.toBeInTheDocument();

    expect(calls[0]).toMatchObject({
      method: 'POST',
      url: 'http://127.0.0.1:8787/api/sales-import/preview',
      body: {
        csv: 'order_no,sales_unit_code,amount,quantity,platform,shop\nDY-001,SKU-CP-BOX,58,1,抖音,馥植广荟食品专卖店',
        settlementMonth: '2026-06'
      }
    });
    expect(await screen.findByRole('status')).toHaveTextContent('已生成预览：4 行。');

    fireEvent.click(screen.getByRole('button', { name: '确认入账' }));

    await waitFor(() =>
      expect(calls).toContainEqual({
        method: 'POST',
        url: 'http://127.0.0.1:8787/api/sales-import/confirm',
        body: { batchId: 'BATCH-PERIODIC-001' }
      })
    );
  });

  it('normalizes platform SKU headers before preview so confirm stores sales units', async () => {
    const calls = installSalesImportFetch();

    render(<SalesImportPage />);

    chooseSelectOption('数据来源', '小红书');
    fireEvent.change(screen.getByLabelText('店铺名称'), { target: { value: '馥植旗舰店' } });
    fireEvent.change(screen.getByLabelText('销售 CSV / 粘贴数据'), {
      target: { value: 'order_no,item_code,amount,quantity\nXHS-018,SKU-HMR-BOX,129,1' }
    });
    fireEvent.click(screen.getByRole('button', { name: '生成预览' }));

    await screen.findByText('U-EC-01 / 陈君权');

    expect(calls[0]?.body).toMatchObject({
      csv: 'order_no,sales_unit_code,amount,quantity,platform,shop\nXHS-018,SKU-HMR-BOX,129,1,小红书,馥植旗舰店'
    });
  });

  it('uploads a manual sales order through the sales-orders endpoint', async () => {
    const calls = installSalesImportFetch();

    render(<SalesImportPage />);

    fireEvent.change(screen.getByLabelText('手工单订单号'), { target: { value: 'SO-MANUAL-001' } });
    chooseSelectOption('手工单平台', '小红书');
    fireEvent.change(screen.getByLabelText('店铺'), { target: { value: '馥植旗舰店' } });
    fireEvent.change(screen.getByLabelText('销售单元编码'), { target: { value: 'SKU-HMR-BOX' } });
    fireEvent.change(screen.getByLabelText('负责人'), { target: { value: 'U-SALE-02 / 周舟' } });
    fireEvent.change(screen.getByLabelText('销售金额'), { target: { value: '128.5' } });
    fireEvent.change(screen.getByLabelText('销售数量'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('退款金额'), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('退货数量'), { target: { value: '1' } });
    fireEvent.change(screen.getByLabelText('手工单结算月份'), { target: { value: '2026-06' } });
    fireEvent.change(screen.getByLabelText('订单日期'), { target: { value: '2026-06-20' } });
    fireEvent.click(screen.getByRole('button', { name: '上传手工单' }));

    await waitFor(() =>
      expect(calls).toContainEqual({
        method: 'POST',
        url: 'http://127.0.0.1:8787/api/sales-orders',
        body: {
          orders: [
            {
              orderNo: 'SO-MANUAL-001',
              platform: '小红书',
              shop: '馥植旗舰店',
              salesUnitCode: 'SKU-HMR-BOX',
              ownerUser: 'U-SALE-02 / 周舟',
              amount: 128.5,
              quantity: 2,
              refundAmount: 10,
              returnQuantity: 1,
              settlementMonth: '2026-06',
              orderDate: '2026-06-20'
            }
          ]
        }
      })
    );
    expect(await screen.findByText('手工单已提交，后端校验通过后进入销售订单。')).toHaveAttribute('role', 'status');
  });

  it('treats importedRows without a change handler as initial local rows', async () => {
    const calls = installSalesImportFetch();

    render(<SalesImportPage importedRows={[{ id: 'SR-EXISTING', orderNo: 'SO-EXISTING', paidAmount: 99 }]} />);

    expect(screen.queryByText('已暂存导入行：1')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('店铺名称'), { target: { value: '馥植旗舰店' } });
    fireEvent.click(screen.getByRole('button', { name: '生成预览' }));
    await screen.findByText('U-EC-01 / 陈君权');
    fireEvent.click(screen.getByRole('button', { name: '确认入账' }));

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('导入批次已确认入账：4 行进入销售订单。'));
    expect(calls).toContainEqual({
      method: 'POST',
      url: 'http://127.0.0.1:8787/api/sales-import/confirm',
      body: { batchId: 'BATCH-PERIODIC-001' }
    });
  });

  it('keeps confirmation disabled when preview validation errors are present', async () => {
    const calls = installSalesImportFetch({
      status: '待修正',
      validationErrors: [{ rowNo: 1, field: 'amount', message: '销售金额不能为空' }]
    });

    render(<SalesImportPage />);

    fireEvent.change(screen.getByLabelText('店铺名称'), { target: { value: '馥植旗舰店' } });
    fireEvent.click(screen.getByRole('button', { name: '生成预览' }));

    expect(await screen.findByText('销售金额不能为空')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '确认入账' })).toBeDisabled();
    expect(calls.some((call) => call.url.endsWith('/sales-import/confirm'))).toBe(false);
  });

  it('does not show unrelated planned warehouse matching content on the import page', () => {
    const calls = installSalesImportFetch();

    render(<SalesImportPage />);

    expect(screen.queryByRole('heading', { name: '仓库出库匹配' })).not.toBeInTheDocument();
    expect(screen.queryByText('规划中')).not.toBeInTheDocument();
    expect(screen.queryByText('进行中')).not.toBeInTheDocument();
    expect(screen.queryByText('敬请期待')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '出库匹配暂不可用' })).not.toBeInTheDocument();
    expect(calls).toEqual([]);
  });
});
