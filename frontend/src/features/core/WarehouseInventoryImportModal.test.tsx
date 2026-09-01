import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getNotifications, resetNotificationsForTests, TablePreferenceProvider } from '../../design-system';
import { tablePreferenceAdapter } from '../../app/tablePreferenceAdapter';
import { ApiError } from '../../api/client';
import { WarehouseInventoryImportModal } from './WarehouseInventoryImportModal';
import type { WarehouseRecord } from '../../api/services/inventory';

const { previewGoodsInventorySnapshot, confirmGoodsInventorySnapshot, createGoods, updateGoods, getWarehouseImportTemplateBinding, inspectImportTemplateFile, listImportTemplates } = vi.hoisted(() => ({
  previewGoodsInventorySnapshot: vi.fn(),
  confirmGoodsInventorySnapshot: vi.fn(),
  createGoods: vi.fn(),
  updateGoods: vi.fn(),
  getWarehouseImportTemplateBinding: vi.fn(),
  inspectImportTemplateFile: vi.fn(),
  listImportTemplates: vi.fn()
}));

async function expectFloatingNotification(text: string) {
  await waitFor(() => expect(getNotifications().some((notice) => String(notice.message).includes(text))).toBe(true));
}

vi.mock('../../api/services/inventory', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/services/inventory')>();
  return {
    ...actual,
    previewGoodsInventorySnapshot,
    confirmGoodsInventorySnapshot
  };
});
vi.mock('../../api/services/products', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/services/products')>();
  return { ...actual, createGoods, updateGoods };
});
vi.mock('../../api/services/importTemplates', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/services/importTemplates')>();
  return { ...actual, getWarehouseImportTemplateBinding, inspectImportTemplateFile, listImportTemplates };
});

function renderModal(
  onConfirmed = vi.fn(),
  onGoodsChanged = vi.fn(),
  canEditGoods = true,
  warehouses: WarehouseRecord[] = [{ id: 'WH-AH-CZ', name: '安徽滁州润佳', status: '启用' }]
) {
  const mapping = warehouses[0]?.inventoryImportSettings?.fields ?? { goodsCode: '货品编号', goodsName: '货品名称', quantity: '库存' };
  const template = { id: 'IT-INVENTORY-V1', templateKey: 'IT-INVENTORY', version: 1, name: '测试库存模板', kind: 'inventory', status: 'active', sourceFilename: '空模板.xlsx', sheetName: 'Sheet1', headerRow: 1, columns: Object.values(mapping), fields: mapping, createdAt: '2026-08-13T00:00:00.000Z', createdBy: '测试管理员' };
  listImportTemplates.mockResolvedValue({ data: [template] });
  getWarehouseImportTemplateBinding.mockResolvedValue({ data: { warehouseId: warehouses[0]?.id ?? 'WH-AH-CZ', kind: 'inventory', templateId: template.id, bindingVersion: 1, updatedAt: '2026-08-13T00:00:00.000Z', updatedBy: '测试管理员', template } });
  inspectImportTemplateFile.mockResolvedValue({ data: {
    sourceFilename: '库存.xlsx',
    fingerprint: 'fixture',
    containsData: true,
    sheets: [{ name: 'Sheet1', headerCandidates: [{ rowNo: 1, columns: Object.values(mapping), recommendedFields: mapping, validation: { valid: true, missing: [], extraColumns: [] } }] }],
    inventoryData: {
      sheetName: 'Sheet1',
      headerRow: 1,
      columns: Object.values(mapping),
      fields: mapping,
      rows: [
        { importedGoodsCode: 'GOODS-001', importedGoodsName: '自动匹配货品', goodsCode: 'GOODS-001', goodsName: '自动匹配货品', quantity: 10 },
        { importedGoodsCode: 'OLD-CODE', importedGoodsName: '旧系统货品', goodsCode: 'OLD-CODE', goodsName: '旧系统货品', quantity: 4 }
      ]
    }
  } });
  render(
    <TablePreferenceProvider adapter={tablePreferenceAdapter}>
      <WarehouseInventoryImportModal
        canEditGoods={canEditGoods}
        cutoffDate="2026-08-12"
        defaultWarehouseId="WH-AH-CZ"
        goods={[
          { goodsId: 'GOODS-1', goodsCode: 'GOODS-001', goodsName: '自动匹配货品', status: '启用' },
          { goodsId: 'GOODS-2', goodsCode: 'GOODS-002', goodsName: '人工匹配货品', status: '启用' }
        ]}
        onConfirmed={onConfirmed}
        onGoodsChanged={onGoodsChanged}
        onOpenChange={vi.fn()}
        open
        warehouses={warehouses}
      />
    </TablePreferenceProvider>
  );
}

describe('WarehouseInventoryImportModal', () => {
  beforeEach(() => {
    resetNotificationsForTests();
    previewGoodsInventorySnapshot.mockReset();
    confirmGoodsInventorySnapshot.mockReset();
    createGoods.mockReset();
    updateGoods.mockReset();
    getWarehouseImportTemplateBinding.mockReset();
    inspectImportTemplateFile.mockReset();
    listImportTemplates.mockReset();
    createGoods.mockResolvedValue({ data: { goodsId: 'GOODS-CREATED', goodsCode: 'OLD-CODE', goodsName: '新建货品', status: '启用' } });
    updateGoods.mockResolvedValue({ data: { goodsId: 'GOODS-1', goodsCode: 'GOODS-001', goodsName: '修改后名称', status: '启用' } });
    previewGoodsInventorySnapshot.mockResolvedValue({
      data: {
        cutoffDate: '2026-08-12',
        warehouseId: 'WH-AH-CZ',
        warehouseName: '安徽滁州润佳',
        rows: [
          {
            cutoffDate: '2026-08-12', warehouseId: 'WH-AH-CZ', warehouseName: '安徽滁州润佳',
            importedGoodsCode: 'GOODS-001', importedGoodsName: '自动匹配货品', goodsId: 'GOODS-1',
            goodsCode: 'GOODS-001', goodsName: '自动匹配货品', quantity: 10, matchStatus: 'matched'
          },
          {
            cutoffDate: '2026-08-12', warehouseId: 'WH-AH-CZ', warehouseName: '安徽滁州润佳',
            importedGoodsCode: 'OLD-CODE', importedGoodsName: '旧系统货品', goodsId: '', goodsCode: '', goodsName: '',
            quantity: 4, matchStatus: 'unmatched'
          }
        ]
      }
    });
    confirmGoodsInventorySnapshot.mockResolvedValue({ data: [] });
  });

  it('keeps the inventory form large before preview and applies the selected warehouse inventory field mapping', async () => {
    renderModal(vi.fn(), vi.fn(), true, [{
      id: 'WH-AH-CZ',
      name: '湖南郴州景发',
      status: '启用',
      inventoryImportSettings: {
        fields: { goodsCode: '库存编码', goodsName: '库存名称', quantity: '可用库存' }
      }
    }]);
    inspectImportTemplateFile.mockResolvedValue({ data: {
      sourceFilename: '郴州库存.xlsx', fingerprint: 'fixture', containsData: true,
      sheets: [{ name: 'Sheet1', headerCandidates: [{ rowNo: 1, columns: ['库存编码', '库存名称', '可用库存'], recommendedFields: {}, validation: { valid: true, missing: [], extraColumns: [] } }] }],
      inventoryData: {
        sheetName: 'Sheet1', headerRow: 1, columns: ['库存编码', '库存名称', '可用库存'],
        fields: { goodsCode: '库存编码', goodsName: '库存名称', quantity: '可用库存' },
        rows: [{ importedGoodsCode: 'GOODS-001', importedGoodsName: '郴州文件名称', goodsCode: 'GOODS-001', goodsName: '郴州文件名称', quantity: 12 }]
      }
    } });

    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(document.querySelector('.warehouse-inventory-import__preview')).not.toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: '导入仓库库存' })).toHaveClass('ds-overlay-surface--modal-lg');
    expect(screen.getByRole('dialog', { name: '导入仓库库存' })).not.toHaveClass('ds-overlay-surface--modal-workspace');

    const file = new File(['placeholder'], '郴州库存.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    fireEvent.change(screen.getByLabelText('选择库存文件'), { target: { files: [file] } });

    await waitFor(() => expect(previewGoodsInventorySnapshot).toHaveBeenCalledWith(expect.objectContaining({
      rows: expect.arrayContaining([expect.objectContaining({ goodsCode: 'GOODS-001', goodsName: '郴州文件名称', quantity: 12 })])
    })));
    expect(screen.getByRole('combobox', { name: '货品编号对应列' })).toHaveTextContent('库存编码');
    expect(screen.getByRole('combobox', { name: '货品名称对应列' })).toHaveTextContent('库存名称');
    expect(screen.getByRole('combobox', { name: '库存数量对应列' })).toHaveTextContent('可用库存');
  });

  it('rejects unfamiliar headers until the warehouse current template is updated', async () => {
    renderModal();
    inspectImportTemplateFile.mockRejectedValue(new ApiError(
      422,
      'IMPORT_TEMPLATE_COLUMNS_MISMATCH',
      '缺少关键列：“货品编号”（模板列“货品编号”）、“货品名称”（模板列“货品名称”）、“库存数量”（模板列“库存”）。'
    ));
    const file = new File(['placeholder'], '自定义库存.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    fireEvent.change(screen.getByLabelText('选择库存文件'), { target: { files: [file] } });

    await waitFor(() => expect(inspectImportTemplateFile).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('button', { name: '解锁本次模板' })).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: '货品编号对应列' })).not.toBeInTheDocument();
    expect(previewGoodsInventorySnapshot).not.toHaveBeenCalled();
  });

  it('prevents confirmation until an unmatched source code is mapped from the searchable dropdown', async () => {
    const onConfirmed = vi.fn();
    renderModal(onConfirmed);

    const file = new File(['placeholder'], '库存模板.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    fireEvent.change(screen.getByLabelText('选择库存文件'), { target: { files: [file] } });

    await expectFloatingNotification('已读取 2 行；已默认排除 0 行零库存，还有 1 行需要通过下拉选单匹配。');
    expect(screen.getByRole('button', { name: '还有 1 行待匹配' })).toBeDisabled();
    const previewRegion = screen.getByRole('table').closest('.warehouse-inventory-import__preview');
    expect(previewRegion).toHaveClass('ds-scrollarea');
    expect(previewRegion).not.toContainElement(screen.getByRole('button', { name: '还有 1 行待匹配' }));
    expect(screen.getByRole('columnheader', { name: /货品编号\s*上传文件/ })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /货品编号\s*Cogentia/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '选择 CSV / XLSX' })).toHaveClass('ds-button--primary');

    const matchedRow = screen.getByText('GOODS-001').closest('tr');
    expect(matchedRow).toHaveTextContent('已自动匹配');

    const combobox = screen.getByRole('combobox', { name: 'OLD-CODE 匹配货品' });
    expect(combobox).toHaveTextContent('请选择 Cogentia 货品');
    fireEvent.click(combobox);
    fireEvent.click(screen.getByRole('option', { name: 'GOODS-002 · 人工匹配货品' }));

    fireEvent.click(screen.getByRole('button', { name: '确认导入 2 行' }));
    await waitFor(() => expect(confirmGoodsInventorySnapshot).toHaveBeenCalledTimes(1));
    expect(confirmGoodsInventorySnapshot).toHaveBeenCalledWith(expect.objectContaining({
      cutoffDate: '2026-08-12',
      warehouseId: 'WH-AH-CZ',
      rows: expect.arrayContaining([
        expect.objectContaining({ importedGoodsCode: 'OLD-CODE', goodsId: 'GOODS-2', goodsCode: 'GOODS-002', matchStatus: 'manual' })
      ])
    }));
    expect(onConfirmed).toHaveBeenCalledWith('WH-AH-CZ', '2026-08-12');
    expect(screen.queryByText(/库存已导入：/)).not.toBeInTheDocument();
  });

  it('shows warehouse and Cogentia names in separate columns when an automatic code match has a different name', async () => {
    previewGoodsInventorySnapshot.mockResolvedValue({
      data: {
        rows: [{
          cutoffDate: '2026-08-12', warehouseId: 'WH-AH-CZ', warehouseName: '安徽滁州润佳',
          importedGoodsCode: 'GOODS-001', importedGoodsName: '仓库旧名称', goodsId: 'GOODS-1',
          goodsCode: 'GOODS-001', goodsName: '自动匹配货品', quantity: 10, matchStatus: 'matched', nameMismatch: true
        }]
      }
    });
    renderModal();

    const file = new File(['placeholder'], '名称不同.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    fireEvent.change(screen.getByLabelText('选择库存文件'), { target: { files: [file] } });

    expect(await screen.findByText('已自动匹配 · 名称不同')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /货品名称\s*上传文件/ })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /货品名称\s*Cogentia/ })).toBeInTheDocument();
    const row = screen.getByText('仓库旧名称').closest('tr') as HTMLElement;
    expect(row).toHaveTextContent('自动匹配货品');
    expect(row.querySelector('.warehouse-inventory-import__match-status')).toHaveTextContent('已自动匹配 · 名称不同');
  });

  it('sorts unmatched actionable rows ahead of already matched and skipped rows', async () => {
    renderModal();
    const file = new File(['placeholder'], '库存模板.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    fireEvent.change(screen.getByLabelText('选择库存文件'), { target: { files: [file] } });

    const unmatchedRow = (await screen.findByText('OLD-CODE')).closest('tr') as HTMLElement;
    const matchedRow = screen.getByText('GOODS-001').closest('tr') as HTMLElement;
    expect(unmatchedRow.compareDocumentPosition(matchedRow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('creates an absent goods-center record from the source code and matches the row', async () => {
    const onGoodsChanged = vi.fn();
    renderModal(vi.fn(), onGoodsChanged);
    const file = new File(['placeholder'], '库存模板.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    fireEvent.change(screen.getByLabelText('选择库存文件'), { target: { files: [file] } });

    const combobox = await screen.findByRole('combobox', { name: 'OLD-CODE 匹配货品' });
    fireEvent.click(combobox);
    const menu = screen.getByRole('listbox', { name: 'OLD-CODE 匹配货品' }).parentElement as HTMLElement;
    expect(menu).toHaveClass('warehouse-inventory-import__goods-menu');
    fireEvent.click(screen.getByRole('button', { name: '创建货品 OLD-CODE' }));
    const editor = await screen.findByRole('dialog', { name: '创建 Cogentia 货品' });
    const nameInput = within(editor).getByRole('textbox', { name: 'Cogentia 货品名称' });
    fireEvent.change(nameInput, { target: { value: '仓库新货品' } });
    fireEvent.click(within(editor).getByRole('button', { name: '创建并匹配' }));

    await waitFor(() => expect(createGoods).toHaveBeenCalledWith({
      goodsCode: 'OLD-CODE',
      goodsName: '仓库新货品',
      goodsStatus: '启用',
      goodsComponents: []
    }));
    expect(onGoodsChanged).toHaveBeenCalledWith(expect.objectContaining({ goodsId: 'GOODS-CREATED' }));
    expect(screen.getByRole('button', { name: '确认导入 2 行' })).toBeEnabled();
  });

  it('keeps goods creation and name editing unavailable without goods edit permission', async () => {
    renderModal(vi.fn(), vi.fn(), false);
    const file = new File(['placeholder'], '库存模板.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    fireEvent.change(screen.getByLabelText('选择库存文件'), { target: { files: [file] } });

    const combobox = await screen.findByRole('combobox', { name: 'OLD-CODE 匹配货品' });
    fireEvent.click(combobox);
    expect(screen.getByText('需要货品编辑权限才能创建')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '创建货品 OLD-CODE' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '编辑 Cogentia 货品名称 GOODS-001' })).not.toBeInTheDocument();
  });

  it('keeps the unmatched row recoverable when creating goods fails', async () => {
    createGoods.mockRejectedValueOnce(new Error('duplicate'));
    renderModal();
    const file = new File(['placeholder'], '库存模板.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    fireEvent.change(screen.getByLabelText('选择库存文件'), { target: { files: [file] } });

    const combobox = await screen.findByRole('combobox', { name: 'OLD-CODE 匹配货品' });
    fireEvent.click(combobox);
    fireEvent.click(screen.getByRole('button', { name: '创建货品 OLD-CODE' }));
    fireEvent.click(await screen.findByRole('button', { name: '创建并匹配' }));

    await expectFloatingNotification('货品保存失败');
    expect(screen.getByRole('dialog', { name: '创建 Cogentia 货品' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '还有 1 行待匹配' })).toBeDisabled();
  });

  it('updates the Cogentia name from its dedicated name column', async () => {
    const onGoodsChanged = vi.fn();
    renderModal(vi.fn(), onGoodsChanged);
    const file = new File(['placeholder'], '库存模板.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    fireEvent.change(screen.getByLabelText('选择库存文件'), { target: { files: [file] } });

    fireEvent.click(await screen.findByRole('button', { name: '编辑 Cogentia 货品名称 GOODS-001' }));
    const editor = await screen.findByRole('dialog', { name: '修改 Cogentia 货品名称' });
    fireEvent.change(within(editor).getByRole('textbox', { name: 'Cogentia 货品名称' }), { target: { value: '修改后名称' } });
    fireEvent.click(within(editor).getByRole('button', { name: '保存名称' }));

    await waitFor(() => expect(updateGoods).toHaveBeenCalledWith('GOODS-1', { goodsName: '修改后名称' }));
    expect(onGoodsChanged).toHaveBeenCalledWith(expect.objectContaining({ goodsName: '修改后名称' }));
    expect(await screen.findByText('修改后名称')).toBeInTheDocument();
  });

  it('excludes an unmatched zero-inventory formula row by default and allows importing the matched rows', async () => {
    previewGoodsInventorySnapshot.mockResolvedValue({
      data: {
        rows: [
          {
            cutoffDate: '2026-08-12', warehouseId: 'WH-AH-CZ', warehouseName: '安徽滁州润佳',
            importedGoodsCode: 'GOODS-001', importedGoodsName: '自动匹配货品', goodsId: 'GOODS-1',
            goodsCode: 'GOODS-001', goodsName: '自动匹配货品', quantity: 2823, matchStatus: 'matched'
          },
          {
            cutoffDate: '2026-08-12', warehouseId: 'WH-AH-CZ', warehouseName: '安徽滁州润佳',
            importedGoodsCode: 'OLD-CODE', importedGoodsName: '旧系统零库存货品', goodsId: '', goodsCode: '', goodsName: '',
            quantity: 0, matchStatus: 'unmatched'
          }
        ]
      }
    });
    renderModal();
    inspectImportTemplateFile.mockResolvedValue({ data: {
      sourceFilename: '库存公式.xlsx', fingerprint: 'fixture', containsData: true,
      sheets: [{ name: 'Sheet1', headerCandidates: [{ rowNo: 1, columns: ['货品编号', '货品名称', '库存'], recommendedFields: {}, validation: { valid: true, missing: [], extraColumns: [] } }] }],
      inventoryData: {
        sheetName: 'Sheet1', headerRow: 1, columns: ['货品编号', '货品名称', '库存'],
        fields: { goodsCode: '货品编号', goodsName: '货品名称', quantity: '库存' },
        rows: [
          { importedGoodsCode: 'GOODS-001', importedGoodsName: '自动匹配货品', goodsCode: 'GOODS-001', goodsName: '自动匹配货品', quantity: 2823 },
          { importedGoodsCode: 'OLD-CODE', importedGoodsName: '旧系统零库存货品', goodsCode: 'OLD-CODE', goodsName: '旧系统零库存货品', quantity: 0 }
        ]
      }
    } });

    const file = new File(['placeholder'], '库存公式.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    fireEvent.change(screen.getByLabelText('选择库存文件'), { target: { files: [file] } });

    await waitFor(() => expect(previewGoodsInventorySnapshot).toHaveBeenCalledWith(expect.objectContaining({
      rows: expect.arrayContaining([
        expect.objectContaining({ goodsCode: 'GOODS-001', quantity: 2823 }),
        expect.objectContaining({ goodsCode: 'OLD-CODE', quantity: 0 })
      ])
    })));
    await expectFloatingNotification('已读取 2 行；已默认排除 1 行零库存，其余货品已匹配，可确认导入。');
    expect(screen.getByRole('checkbox', { name: 'OLD-CODE 不导入' })).toBeChecked();
    expect(screen.getAllByText('待匹配')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: '确认导入 1 行' }));

    await waitFor(() => expect(confirmGoodsInventorySnapshot).toHaveBeenCalledWith(expect.objectContaining({
      rows: expect.arrayContaining([
        expect.objectContaining({ importedGoodsCode: 'GOODS-001', skip: false }),
        expect.objectContaining({ importedGoodsCode: 'OLD-CODE', quantity: 0, skip: true })
      ])
    })));
  });

  it('unwraps Excel formula text used by the supplied Runjia CSV before preview matching', async () => {
    previewGoodsInventorySnapshot.mockResolvedValue({ data: { rows: [] } });
    renderModal();
    inspectImportTemplateFile.mockResolvedValue({ data: {
      sourceFilename: '润佳库存.csv', fingerprint: 'fixture', containsData: true,
      sheets: [{ name: 'CSV', headerCandidates: [{ rowNo: 1, columns: ['货品编号', '货品名称', '仓储库存'], recommendedFields: {}, validation: { valid: true, missing: [], extraColumns: [] } }] }],
      inventoryData: {
        sheetName: 'CSV', headerRow: 1, columns: ['货品编号', '货品名称', '仓储库存'],
        fields: { goodsCode: '货品编号', goodsName: '货品名称', quantity: '仓储库存' },
        rows: [{ importedGoodsCode: 'LRTCZWDBYL', importedGoodsName: '零乳糖纯甄我滴包邮啦', goodsCode: 'LRTCZWDBYL', goodsName: '零乳糖纯甄我滴包邮啦', quantity: 9 }]
      }
    } });
    const runjiaCsv = '\uFEFF货品编号,货品名称,仓储库存\r\n"=""LRTCZWDBYL""","=""零乳糖纯甄我滴包邮啦""",9\r\n';
    const file = new File([runjiaCsv], '润佳库存.csv', { type: 'text/csv' });

    fireEvent.change(screen.getByLabelText('选择库存文件'), { target: { files: [file] } });

    await waitFor(() => expect(previewGoodsInventorySnapshot).toHaveBeenCalledTimes(1));
    expect(previewGoodsInventorySnapshot).toHaveBeenCalledWith(expect.objectContaining({
      rows: [{
        importedGoodsCode: 'LRTCZWDBYL',
        importedGoodsName: '零乳糖纯甄我滴包邮啦',
        goodsCode: 'LRTCZWDBYL',
        goodsName: '零乳糖纯甄我滴包邮啦',
        quantity: 9
      }]
    }));
  });

  it('keeps the dialog open and reports failure when the confirmed snapshot cannot be refreshed', async () => {
    const onConfirmed = vi.fn().mockRejectedValue(new Error('refresh failed'));
    renderModal(onConfirmed);
    const file = new File(['placeholder'], '库存模板.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    fireEvent.change(screen.getByLabelText('选择库存文件'), { target: { files: [file] } });
    await expectFloatingNotification('已读取 2 行；已默认排除 0 行零库存，还有 1 行需要通过下拉选单匹配。');
    const combobox = screen.getByRole('combobox', { name: 'OLD-CODE 匹配货品' });
    fireEvent.click(combobox);
    fireEvent.click(screen.getByRole('option', { name: 'GOODS-002 · 人工匹配货品' }));
    fireEvent.click(screen.getByRole('button', { name: '确认导入 2 行' }));
    await expectFloatingNotification('库存已成功写入，但明细刷新失败');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});
