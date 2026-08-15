import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationProvider } from '@ds';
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
  '订单编号', '出库单编号', '原始子订单号', '店铺', '货品编号', '货品数量', '原始单号', '物流单号', '发货时间', '货品成交总价',
  '收件人省份', '收件人城市', '收件人区县', '收件人地址（包含省市区）', '货品名称', '付款时间'
];

const recommendedFields = {
  systemOrderNo: '订单编号',
  sourceDocumentNo: '出库单编号',
  sourceSubOrderNo: '原始子订单号',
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
        sheets: [{ name: 'Sheet1', headerCandidates: [{ rowNo: 1, columns, recommendedFields, recommendedAmountGranularity: 'package' }] }]
      }
    });
  });

  it('shows the saved field mapping in a compact dialog until the user starts updating it', async () => {
    importTemplateMocks.getBinding.mockResolvedValueOnce({
      data: {
        warehouseId: 'WH-RJ',
        kind: 'inventory',
        templateId: 'TPL-INVENTORY-1',
        bindingVersion: 2,
        updatedAt: '2026-08-14T00:00:00.000Z',
        updatedBy: '测试管理员',
        template: {
          id: 'TPL-INVENTORY-1',
          name: '润佳库存表头',
          version: 2,
          sourceFilename: '润佳库存表头.csv',
          sheetName: 'CSV',
          headerRow: 1,
          columns: ['货品编号', '货品名称', '库存', '可用库存'],
          fields: { goodsCode: '货品编号', goodsName: '货品名称', quantity: '库存' }
        }
      }
    });
    render(<WarehouseTemplateSettingsModal canManage kind="inventory" onClose={vi.fn()} onSaved={vi.fn()} warehouse={{ id: 'WH-RJ', name: '滁州润佳云仓', status: '启用' }} />);

    const dialog = screen.getByRole('dialog', { name: '滁州润佳云仓 · 库存模板设置' });
    expect(dialog).not.toHaveClass('ds-overlay-surface--modal-workspace');
    expect(within(dialog).getByRole('heading', { name: '当前库存模板' })).toBeInTheDocument();
    expect(await screen.findByRole('region', { name: '当前字段匹配' })).toHaveTextContent('货品编号货品编号');
    expect(screen.getByRole('region', { name: '当前字段匹配' })).toHaveTextContent('货品名称货品名称');
    expect(screen.getByRole('region', { name: '当前字段匹配' })).toHaveTextContent('库存数量库存');

    fireEvent.click(screen.getByRole('button', { name: '编辑模板内容' }));
    expect(dialog).toHaveClass('ds-overlay-surface--modal-workspace');
    expect(importTemplateMocks.inspect).not.toHaveBeenCalled();
    expect(screen.getByRole('textbox', { name: '模板名称' })).toHaveValue('润佳库存表头');
    expect(screen.getByRole('combobox', { name: '库存数量对应的表格列' })).toHaveValue('库存');
    expect(screen.getByRole('button', { name: '保存为 V3' })).toBeDisabled();

    fireEvent.click(screen.getByRole('combobox', { name: '库存数量对应的表格列' }));
    fireEvent.click(await screen.findByRole('option', { name: '可用库存' }));
    expect(screen.getByRole('button', { name: '保存为 V3' })).toBeEnabled();

    fireEvent.click(screen.getByRole('combobox', { name: '库存数量对应的表格列' }));
    fireEvent.click(await screen.findByRole('option', { name: '库存' }));
    expect(screen.getByRole('button', { name: '保存为 V3' })).toBeDisabled();

    fireEvent.click(screen.getByRole('combobox', { name: '库存数量对应的表格列' }));
    fireEvent.click(await screen.findByRole('option', { name: '可用库存' }));

    fireEvent.click(screen.getByRole('button', { name: '保存为 V3' }));
    await waitFor(() => expect(importTemplateMocks.update).toHaveBeenCalledWith('WH-RJ', 'inventory', {
      expectedBindingVersion: 2,
      name: '润佳库存表头',
      sourceFilename: '润佳库存表头.csv',
      sheetName: 'CSV',
      headerRow: 1,
      columns: ['货品编号', '货品名称', '库存', '可用库存'],
      fields: { goodsCode: '货品编号', goodsName: '货品名称', quantity: '可用库存' }
    }));
  });

  it('groups key mappings with system-order or CK compatibility and keeps optional fields collapsed', async () => {
    render(<WarehouseTemplateSettingsModal canManage kind="outbound" onClose={vi.fn()} onSaved={vi.fn()} warehouse={{ id: 'WH-RJ', name: '滁州润佳云仓', status: '启用' }} />);

    expect(screen.getByRole('heading', { name: '当前出库模板' })).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: '上传模板' }));
    fireEvent.change(screen.getByLabelText('上传出库模板设置空模板'), { target: { files: [new File(['header'], '润佳出库表头.xlsx')] } });

    expect(await screen.findByRole('heading', { name: '关键字段' })).toBeInTheDocument();
    expect(screen.getByText('系统单号 / CK 单号二选一')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: '系统单号对应的表格列' })).toHaveValue('订单编号');
    expect(screen.getByRole('combobox', { name: 'CK 单号对应的表格列' })).toHaveValue('出库单编号');
    expect(screen.getByRole('combobox', { name: '出库日期对应的表格列' })).toHaveValue('发货时间');
    expect(screen.queryByRole('combobox', { name: '货品名称对应的表格列' })).not.toBeInTheDocument();
    expect(screen.queryByText(/来源列/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '显示 2 项' }));
    expect(screen.getByRole('combobox', { name: '货品名称对应的表格列' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: '付款日期对应的表格列' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('combobox', { name: '系统单号对应的表格列' }));
    fireEvent.click(await screen.findByRole('option', { name: '不读取' }));
    expect(screen.queryByText('系统单号或 CK 单号至少选择一项。')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('combobox', { name: 'CK 单号对应的表格列' }));
    fireEvent.click(await screen.findByRole('option', { name: '不读取' }));
    expect(screen.getByText('系统单号或 CK 单号至少选择一项。')).toBeInTheDocument();
  });

  it('keeps unused duplicate source columns out of field choices without blocking the template', async () => {
    importTemplateMocks.inspect.mockResolvedValueOnce({
      data: {
        sourceFilename: '景发郴州云仓表头.xlsx',
        fingerprint: 'sha256:jingfa',
        containsData: false,
        sheets: [{
          name: 'sheet',
          headerCandidates: [{
            rowNo: 1,
            columns: [...columns, '商品零售价', '商品零售价'],
            recommendedFields,
            recommendedAmountGranularity: 'package'
          }]
        }]
      }
    });
    render(<WarehouseTemplateSettingsModal canManage kind="outbound" onClose={vi.fn()} onSaved={vi.fn()} warehouse={{ id: 'WH-JF', name: '景发郴州云仓', status: '启用' }} />);

    fireEvent.click(await screen.findByRole('button', { name: '上传模板' }));
    fireEvent.change(screen.getByLabelText('上传出库模板设置空模板'), { target: { files: [new File(['header'], '景发郴州云仓表头.xlsx')] } });

    const amountField = await screen.findByRole('combobox', { name: '销售金额对应的表格列' });
    fireEvent.click(amountField);
    expect(screen.queryByRole('option', { name: '商品零售价' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '设置当前模板' })).toBeEnabled();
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

  it('presents the completed save as a centered acknowledgement instead of an inline notice', async () => {
    render(
      <NotificationProvider>
        <WarehouseTemplateSettingsModal
          canManage
          kind="outbound"
          onClose={vi.fn()}
          onSaved={vi.fn()}
          warehouse={{ id: 'WH-RJ', name: '滁州润佳云仓', status: '启用' }}
        />
      </NotificationProvider>
    );

    fireEvent.click(await screen.findByRole('button', { name: '上传模板' }));
    fireEvent.change(screen.getByLabelText('上传出库模板设置空模板'), {
      target: { files: [new File(['header'], '润佳出库表头.xlsx')] }
    });
    fireEvent.click(await screen.findByRole('button', { name: '设置当前模板' }));

    const acknowledgement = await screen.findByRole('alertdialog', { name: '模板已更新' });
    expect(acknowledgement).toHaveTextContent('当前模板已更新为“润佳出库表头 V1”；后续导入只使用这个版本。');
    expect(screen.getByRole('button', { name: '知道了' })).toHaveFocus();
    expect(screen.queryByText('当前模板已更新为“润佳出库表头 V1”；后续导入只使用这个版本。')?.closest('.ds-feedback-notice')).toBeNull();
  });
});
