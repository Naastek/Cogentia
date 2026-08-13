import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WarehouseTemplateSettingsModal } from './WarehouseTemplateSettingsModal';

const importTemplateMocks = vi.hoisted(() => ({
  getBinding: vi.fn(),
  inspect: vi.fn(),
  update: vi.fn()
}));

vi.mock('../../api/services/importTemplates', () => ({
  getWarehouseImportTemplateBinding: importTemplateMocks.getBinding,
  inspectImportTemplateFile: importTemplateMocks.inspect,
  updateWarehouseImportTemplate: importTemplateMocks.update
}));

const columns = [
  '出库单编号', '子单原始单号', '店铺', '货品编号', '货品数量', '原始单号', '物流单号', '发货时间', '货品成交总价',
  '收件人省份', '收件人城市', '收件人区县', '收件人地址（包含省市区）', '货品名称', '付款时间'
];

const recommendedFields = {
  sourceDocumentNo: '出库单编号',
  sourceSubOrderNo: '子单原始单号',
  shopName: '店铺',
  skuCode: '货品编号',
  quantity: '货品数量',
  orderNo: '原始单号',
  expressNo: '物流单号',
  shippedAt: '发货时间',
  salesAmount: '货品成交总价',
  shippingProvince: '收件人省份',
  shippingCity: '收件人城市',
  shippingDistrict: '收件人区县'
};

describe('WarehouseTemplateSettingsModal', () => {
  beforeEach(() => {
    importTemplateMocks.getBinding.mockReset().mockResolvedValue({ data: null });
    importTemplateMocks.update.mockReset().mockResolvedValue({
      data: { warehouseId: 'WH-RJ', kind: 'outbound', templateId: 'TPL-1', bindingVersion: 1, updatedAt: '2026-08-13T00:00:00.000Z', updatedBy: '测试管理员', template: { id: 'TPL-1', name: '润佳出库表头', version: 1, fields: recommendedFields } }
    });
    importTemplateMocks.inspect.mockReset().mockResolvedValue({
      data: {
        sourceFilename: '润佳出库表头.xlsx',
        fingerprint: 'sha256:test',
        containsData: false,
        sheets: [{ name: 'Sheet1', headerCandidates: [{ rowNo: 1, columns, recommendedFields, recommendedAmountGranularity: 'line' }] }]
      }
    });
  });

  it('groups nine required mappings and keeps optional fields collapsed', async () => {
    render(<WarehouseTemplateSettingsModal canManage kind="outbound" onClose={vi.fn()} onSaved={vi.fn()} warehouse={{ id: 'WH-RJ', name: '滁州润佳云仓', status: '启用' }} />);

    fireEvent.click(await screen.findByRole('button', { name: '上传模板' }));
    fireEvent.change(screen.getByLabelText('上传出库模板设置空模板'), { target: { files: [new File(['header'], '润佳出库表头.xlsx')] } });

    expect(await screen.findByRole('heading', { name: '必填字段' })).toBeInTheDocument();
    expect(screen.getByText('9 项')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: '出库单号（CK）对应的表格列' })).toHaveValue('出库单编号');
    expect(screen.getByRole('combobox', { name: '出库日期对应的表格列' })).toHaveValue('发货时间');
    expect(screen.queryByRole('combobox', { name: '货品名称对应的表格列' })).not.toBeInTheDocument();
    expect(screen.queryByText(/来源列/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '显示 2 项' }));
    expect(screen.getByRole('combobox', { name: '货品名称对应的表格列' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: '付款日期对应的表格列' })).toBeInTheDocument();
  });

  it('switches between complete-address recognition and province-city-district columns', async () => {
    render(<WarehouseTemplateSettingsModal canManage kind="outbound" onClose={vi.fn()} onSaved={vi.fn()} warehouse={{ id: 'WH-RJ', name: '滁州润佳云仓', status: '启用' }} />);

    fireEvent.click(await screen.findByRole('button', { name: '上传模板' }));
    fireEvent.change(screen.getByLabelText('上传出库模板设置空模板'), { target: { files: [new File(['header'], '润佳出库表头.xlsx')] } });

    await waitFor(() => expect(screen.getByRole('button', { name: '省 / 市 / 区分列' })).toHaveAttribute('aria-pressed', 'true'));
    expect(screen.getByRole('combobox', { name: '省对应的表格列' })).toHaveValue('收件人省份');
    expect(screen.getByRole('combobox', { name: '市对应的表格列' })).toHaveValue('收件人城市');
    expect(screen.getByRole('combobox', { name: '区对应的表格列' })).toHaveValue('收件人区县');

    fireEvent.click(screen.getByRole('button', { name: '识别完整地址' }));
    expect(screen.getByRole('combobox', { name: '包含省市区的完整地址列' })).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: '省对应的表格列' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '省 / 市 / 区分列' }));
    expect(screen.getByRole('combobox', { name: '省对应的表格列' })).toHaveValue('收件人省份');
    expect(screen.getByRole('combobox', { name: '市对应的表格列' })).toHaveValue('收件人城市');
    expect(screen.getByRole('combobox', { name: '区对应的表格列' })).toHaveValue('收件人区县');

    fireEvent.click(screen.getByRole('button', { name: '设置当前模板' }));
    await waitFor(() => expect(importTemplateMocks.update).toHaveBeenCalledWith('WH-RJ', 'outbound', expect.objectContaining({
      expectedBindingVersion: 0,
      fields: expect.objectContaining({
        shippingAddress: '',
        shippingProvince: '收件人省份',
        shippingCity: '收件人城市',
        shippingDistrict: '收件人区县'
      })
    })));
  });

  it('submits only the complete-address mapping when that region mode is active', async () => {
    render(<WarehouseTemplateSettingsModal canManage kind="outbound" onClose={vi.fn()} onSaved={vi.fn()} warehouse={{ id: 'WH-RJ', name: '滁州润佳云仓', status: '启用' }} />);

    fireEvent.click(await screen.findByRole('button', { name: '上传模板' }));
    fireEvent.change(screen.getByLabelText('上传出库模板设置空模板'), { target: { files: [new File(['header'], '润佳出库表头.xlsx')] } });
    await waitFor(() => expect(screen.getByRole('button', { name: '省 / 市 / 区分列' })).toHaveAttribute('aria-pressed', 'true'));

    fireEvent.click(screen.getByRole('button', { name: '识别完整地址' }));
    fireEvent.change(screen.getByRole('combobox', { name: '包含省市区的完整地址列' }), { target: { value: '收件人地址（包含省市区）' } });
    fireEvent.click(screen.getByRole('button', { name: '设置当前模板' }));

    await waitFor(() => expect(importTemplateMocks.update).toHaveBeenCalledWith('WH-RJ', 'outbound', expect.objectContaining({
      fields: expect.objectContaining({
        shippingAddress: '收件人地址（包含省市区）',
        shippingProvince: '',
        shippingCity: '',
        shippingDistrict: ''
      })
    })));
  });
});
