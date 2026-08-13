import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TablePreferenceProvider } from '../../design-system';
import { tablePreferenceAdapter } from '../../app/tablePreferenceAdapter';
import { WarehouseInventoryImportModal } from './WarehouseInventoryImportModal';

const { readExcelFile, previewGoodsInventorySnapshot, confirmGoodsInventorySnapshot } = vi.hoisted(() => ({
  readExcelFile: vi.fn(),
  previewGoodsInventorySnapshot: vi.fn(),
  confirmGoodsInventorySnapshot: vi.fn()
}));

vi.mock('read-excel-file/browser', () => ({ default: readExcelFile }));
vi.mock('../../api/services/inventory', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/services/inventory')>();
  return {
    ...actual,
    previewGoodsInventorySnapshot,
    confirmGoodsInventorySnapshot
  };
});

function renderModal(onConfirmed = vi.fn()) {
  render(
    <TablePreferenceProvider adapter={tablePreferenceAdapter}>
      <WarehouseInventoryImportModal
        cutoffDate="2026-08-12"
        defaultWarehouseId="WH-AH-CZ"
        goods={[
          { goodsId: 'GOODS-1', goodsCode: 'GOODS-001', goodsName: '自动匹配货品', status: '启用' },
          { goodsId: 'GOODS-2', goodsCode: 'GOODS-002', goodsName: '人工匹配货品', status: '启用' }
        ]}
        onConfirmed={onConfirmed}
        onOpenChange={vi.fn()}
        open
        warehouses={[{ id: 'WH-AH-CZ', name: '安徽滁州润佳', status: '启用' }]}
      />
    </TablePreferenceProvider>
  );
}

describe('WarehouseInventoryImportModal', () => {
  beforeEach(() => {
    readExcelFile.mockReset();
    previewGoodsInventorySnapshot.mockReset();
    confirmGoodsInventorySnapshot.mockReset();
    readExcelFile.mockResolvedValue([
      ['货品编号', '货品名称', '库存'],
      ['GOODS-001', '自动匹配货品', 10],
      ['OLD-CODE', '旧系统货品', 4]
    ]);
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

  it('prevents confirmation until an unmatched source code is mapped from the searchable dropdown', async () => {
    const onConfirmed = vi.fn();
    renderModal(onConfirmed);

    const file = new File(['placeholder'], '库存模板.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    fireEvent.change(screen.getByLabelText('选择库存文件'), { target: { files: [file] } });

    expect(await screen.findByText('已读取 2 行；已默认排除 0 行零库存，还有 1 行需要通过下拉选单匹配。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '还有 1 行待匹配' })).toBeDisabled();
    const previewRegion = screen.getByRole('table').closest('.warehouse-inventory-import__preview');
    expect(previewRegion).toHaveClass('ds-scrollarea');
    expect(previewRegion).not.toContainElement(screen.getByRole('button', { name: '还有 1 行待匹配' }));
    expect(screen.getByRole('columnheader', { name: /货品编号\s*上传文件/ })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /货品编号\s*Cogentia/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '选择 CSV / XLSX' })).toHaveClass('ds-button--primary');

    const matchedRow = screen.getByText('自动匹配货品').closest('tr');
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
  });

  it('shows both warehouse and Cogentia names when an automatic code match has a different name', async () => {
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
    expect(screen.getByText('仓库里的名称').parentElement).toHaveTextContent('仓库旧名称');
    expect(screen.getByText('系统里的名称').parentElement).toHaveTextContent('自动匹配货品');
  });

  it('excludes an unmatched zero-inventory formula row by default and allows importing the matched rows', async () => {
    readExcelFile.mockResolvedValue([
      ['货品编号', '货品名称', '库存'],
      ['GOODS-001', '自动匹配货品', '="2,823"'],
      ['OLD-CODE', '旧系统零库存货品', '=0']
    ]);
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

    const file = new File(['placeholder'], '库存公式.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    fireEvent.change(screen.getByLabelText('选择库存文件'), { target: { files: [file] } });

    await waitFor(() => expect(previewGoodsInventorySnapshot).toHaveBeenCalledWith(expect.objectContaining({
      rows: expect.arrayContaining([
        expect.objectContaining({ goodsCode: 'GOODS-001', quantity: 2823 }),
        expect.objectContaining({ goodsCode: 'OLD-CODE', quantity: 0 })
      ])
    })));
    expect(await screen.findByText('已读取 2 行；已默认排除 1 行零库存，其余货品已匹配，可确认导入。')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'OLD-CODE 不导入' })).toBeChecked();
    expect(screen.getByText('待匹配')).toBeInTheDocument();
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
    expect(await screen.findByText('已读取 2 行；已默认排除 0 行零库存，还有 1 行需要通过下拉选单匹配。')).toBeInTheDocument();
    const combobox = screen.getByRole('combobox', { name: 'OLD-CODE 匹配货品' });
    fireEvent.click(combobox);
    fireEvent.click(screen.getByRole('option', { name: 'GOODS-002 · 人工匹配货品' }));
    fireEvent.click(screen.getByRole('button', { name: '确认导入 2 行' }));
    expect(await screen.findByText(/库存已成功写入，但明细刷新失败/)).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});
