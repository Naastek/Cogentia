import { fireEvent, render, screen } from '@testing-library/react';
import { DataTable } from './Component';
import { normalizeColumnOrder, type Column, type DataTableFilterDef, type DataTableFilterValue } from './types';

type RangeRow = Record<string, unknown> & {
  id: string;
  label: string;
  effectiveFrom: string;
  effectiveTo: string | null;
};

type DateRow = Record<string, unknown> & {
  id: string;
  label: string;
  shipDate: string;
};

const rangeColumns: Array<Column<RangeRow>> = [
  { key: 'label', title: '名称' },
  { key: 'effectiveFrom', title: '开始日期' }
];

const rangeFilters: Array<DataTableFilterDef<RangeRow>> = [
  {
    key: 'effectiveDateRange',
    label: '生效日期',
    type: 'dateRange',
    getRowRange: (row) => ({ from: row.effectiveFrom, to: row.effectiveTo })
  }
];

const rangeRows: RangeRow[] = [
  { id: 'july', label: '七月交集', effectiveFrom: '2026-06-01', effectiveTo: '2026-07-15' },
  { id: 'august', label: '八月开放', effectiveFrom: '2026-08-01', effectiveTo: null }
];

function renderRangeTable(filterValue: DataTableFilterValue) {
  return render(
    <DataTable
      columns={rangeColumns}
      filters={rangeFilters}
      filterValue={filterValue}
      rowKey="id"
      rows={rangeRows}
    />
  );
}

describe('DataTable dateRange filters', () => {
  it('matches rows when the row range intersects the selected range', () => {
    renderRangeTable({ effectiveDateRange: { from: '2026-07-01', to: '2026-07-31' } });

    expect(screen.getByText('七月交集')).toBeInTheDocument();
    expect(screen.queryByText('八月开放')).not.toBeInTheDocument();
  });

  it('treats one-sided selected ranges as open intervals', () => {
    const { rerender } = renderRangeTable({ effectiveDateRange: { from: '2026-08-15', to: '' } });

    expect(screen.queryByText('七月交集')).not.toBeInTheDocument();
    expect(screen.getByText('八月开放')).toBeInTheDocument();

    rerender(
      <DataTable
        columns={rangeColumns}
        filters={rangeFilters}
        filterValue={{ effectiveDateRange: { from: '', to: '2026-06-15' } }}
        rowKey="id"
        rows={rangeRows}
      />
    );

    expect(screen.getByText('七月交集')).toBeInTheDocument();
    expect(screen.queryByText('八月开放')).not.toBeInTheDocument();
  });

  it('falls back to a degenerate row date range when getRowRange is omitted', () => {
    const rows: DateRow[] = [
      { id: 'match', label: '单日命中', shipDate: '2026-07-10' },
      { id: 'miss', label: '单日未命中', shipDate: '2026-07-11' }
    ];

    render(
      <DataTable
        columns={[
          { key: 'label', title: '名称' },
          { key: 'shipDate', title: '发货日期' }
        ]}
        filters={[{ key: 'shipDateRange', field: 'shipDate', label: '发货日期', type: 'dateRange' }]}
        filterValue={{ shipDateRange: { from: '2026-07-10', to: '2026-07-10' } }}
        rowKey="id"
        rows={rows}
      />
    );

    expect(screen.getByText('单日命中')).toBeInTheDocument();
    expect(screen.queryByText('单日未命中')).not.toBeInTheDocument();
  });
});

describe('DataTable column ordering', () => {
  const columns = [
    { key: 'name' as const, sortable: true, title: '名称' },
    { key: 'amount' as const, title: '金额', type: 'money' as const },
    { key: 'status' as const, title: '状态' },
    { key: 'action' as const, title: '操作' }
  ];
  const rows = [{ id: '1', name: '报价 A', amount: 69, status: '已生效', action: '查看' }];

  function renderedColumnKeys(container: HTMLElement) {
    return {
      body: Array.from(container.querySelectorAll('tbody td[data-column-key]'), (cell) => cell.getAttribute('data-column-key')),
      colgroup: Array.from(container.querySelectorAll('colgroup col[data-column-key]'), (col) => col.getAttribute('data-column-key')),
      header: Array.from(container.querySelectorAll('thead th[data-column-key]'), (header) => header.getAttribute('data-column-key'))
    };
  }

  it('normalizes missing, duplicate, new, and action column keys', () => {
    expect(normalizeColumnOrder(columns, ['status', 'removed', 'name', 'status', 'action'])).toEqual(['status', 'name', 'amount', 'action']);
    expect(normalizeColumnOrder(columns, ['action', 'amount'])).toEqual(['amount', 'name', 'status', 'action']);
  });

  it('reorders header, body, and colgroup together from the dedicated grip only', () => {
    const onColumnOrderChange = vi.fn();
    const { container } = render(
      <DataTable
        columns={columns}
        defaultColumnOrder={['status', 'removed', 'name', 'action']}
        onColumnOrderChange={onColumnOrderChange}
        rowKey="id"
        rows={rows}
      />
    );

    expect(renderedColumnKeys(container)).toEqual({
      body: ['status', 'name', 'amount', 'action'],
      colgroup: ['status', 'name', 'amount', 'action'],
      header: ['status', 'name', 'amount', 'action']
    });
    expect(screen.queryByRole('button', { name: '移动操作列顺序' })).not.toBeInTheDocument();
    expect(container.querySelector('th[data-column-key="status"]')).not.toHaveAttribute('draggable');

    const nameGrip = screen.getByRole('button', { name: '移动名称列顺序' });
    const statusGrip = screen.getByRole('button', { name: '移动状态列顺序' });
    expect(nameGrip).toHaveAttribute('draggable', 'true');

    fireEvent.dragStart(nameGrip);
    fireEvent.dragEnter(statusGrip);
    fireEvent.drop(statusGrip);

    expect(onColumnOrderChange).toHaveBeenLastCalledWith(['name', 'status', 'amount', 'action']);
    expect(renderedColumnKeys(container)).toEqual({
      body: ['name', 'status', 'amount', 'action'],
      colgroup: ['name', 'status', 'amount', 'action'],
      header: ['name', 'status', 'amount', 'action']
    });
  });

  it('supports pointer reordering while preserving title click sorting', () => {
    const twoRows = [
      { id: '2', name: '报价 B', amount: 120, status: '已失效', action: '查看' },
      { id: '1', name: '报价 A', amount: 69, status: '已生效', action: '查看' }
    ];
    const { container } = render(<DataTable columns={columns} rowKey="id" rows={twoRows} />);

    fireEvent.click(screen.getByRole('button', { name: '名称' }));
    expect(Array.from(container.querySelectorAll('tbody tr'), (row) => row.textContent)).toEqual([
      expect.stringContaining('报价 A'),
      expect.stringContaining('报价 B')
    ]);

    const amountGrip = screen.getByRole('button', { name: '移动金额列顺序' });
    const nameGrip = screen.getByRole('button', { name: '移动名称列顺序' });
    fireEvent.pointerDown(amountGrip, { button: 0, buttons: 1 });
    fireEvent.pointerEnter(nameGrip, { buttons: 1 });
    fireEvent.pointerUp(nameGrip);

    expect(renderedColumnKeys(container).header).toEqual(['amount', 'name', 'status', 'action']);
    expect(container.querySelector('.ds-table__sort')).toHaveAttribute('data-active', 'true');

    const statusGrip = screen.getByRole('button', { name: '移动状态列顺序' });
    fireEvent.pointerDown(statusGrip, { button: 0, buttons: 1 });
    fireEvent.pointerUp(document.body);
    fireEvent.pointerEnter(nameGrip);

    expect(renderedColumnKeys(container).header).toEqual(['amount', 'name', 'status', 'action']);
  });

  it('moves focused column grips with arrow keys and keeps title sorting keyboard-activatable', () => {
    const onColumnOrderChange = vi.fn();
    const twoRows = [
      { id: '2', name: '报价 B', amount: 120, status: '已失效', action: '查看' },
      { id: '1', name: '报价 A', amount: 69, status: '已生效', action: '查看' }
    ];
    const { container } = render(<DataTable columns={columns} onColumnOrderChange={onColumnOrderChange} rowKey="id" rows={twoRows} />);

    const nameGrip = screen.getByRole('button', { name: '移动名称列顺序' });
    expect(nameGrip).toHaveAttribute('aria-keyshortcuts', 'ArrowLeft ArrowRight');
    expect(nameGrip).toHaveAttribute('aria-description', '当前第 1 列，共 3 列。使用左右方向键移动。');

    nameGrip.focus();
    fireEvent.keyDown(nameGrip, { key: 'ArrowRight' });

    expect(onColumnOrderChange).toHaveBeenLastCalledWith(['amount', 'name', 'status', 'action']);
    expect(renderedColumnKeys(container).header).toEqual(['amount', 'name', 'status', 'action']);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '移动名称列顺序' }));

    const movedNameGrip = screen.getByRole('button', { name: '移动名称列顺序' });
    expect(movedNameGrip).toHaveAttribute('aria-description', '当前第 2 列，共 3 列。使用左右方向键移动。');
    fireEvent.keyDown(movedNameGrip, { key: 'ArrowLeft' });
    expect(renderedColumnKeys(container).header).toEqual(['name', 'amount', 'status', 'action']);

    const sortButton = container.querySelector('.ds-table__sort') as HTMLButtonElement;
    sortButton.focus();
    fireEvent.click(sortButton, { detail: 0 });

    expect(sortButton).toHaveAttribute('data-active', 'true');
    expect(Array.from(container.querySelectorAll('tbody tr'), (row) => row.textContent)).toEqual([
      expect.stringContaining('报价 A'),
      expect.stringContaining('报价 B')
    ]);
  });

  it('deduplicates repeated drag and pointer targets for controlled owners', () => {
    const onColumnOrderChange = vi.fn();
    render(<DataTable columns={columns} columnOrder={['name', 'amount', 'status', 'action']} onColumnOrderChange={onColumnOrderChange} rowKey="id" rows={rows} />);

    const nameGrip = screen.getByRole('button', { name: '移动名称列顺序' });
    const amountGrip = screen.getByRole('button', { name: '移动金额列顺序' });
    fireEvent.dragStart(nameGrip);
    fireEvent.dragEnter(amountGrip);
    fireEvent.dragEnter(amountGrip);
    fireEvent.dragEnter(amountGrip);
    fireEvent.dragEnter(nameGrip);
    fireEvent.dragEnter(amountGrip);

    expect(onColumnOrderChange).toHaveBeenCalledTimes(1);
    expect(onColumnOrderChange).toHaveBeenLastCalledWith(['amount', 'name', 'status', 'action']);

    fireEvent.dragEnd(nameGrip);
    onColumnOrderChange.mockClear();
    fireEvent.pointerDown(nameGrip, { button: 0, buttons: 1 });
    fireEvent.pointerEnter(amountGrip, { buttons: 1 });
    fireEvent.pointerEnter(amountGrip, { buttons: 1 });
    fireEvent.pointerEnter(amountGrip, { buttons: 1 });
    fireEvent.pointerEnter(nameGrip, { buttons: 1 });
    fireEvent.pointerEnter(amountGrip, { buttons: 1 });

    expect(onColumnOrderChange).toHaveBeenCalledTimes(1);
    expect(onColumnOrderChange).toHaveBeenLastCalledWith(['amount', 'name', 'status', 'action']);
  });

  it('allows an uncontrolled drag to reverse across the same target in one gesture', () => {
    const onColumnOrderChange = vi.fn();
    const twoColumns = [
      { key: 'name' as const, title: '名称' },
      { key: 'amount' as const, title: '金额', type: 'money' as const },
      { key: 'action' as const, title: '操作' }
    ];
    const { container } = render(<DataTable columns={twoColumns} onColumnOrderChange={onColumnOrderChange} rowKey="id" rows={rows} />);

    const nameGrip = screen.getByRole('button', { name: '移动名称列顺序' });
    const amountGrip = screen.getByRole('button', { name: '移动金额列顺序' });
    vi.spyOn(amountGrip, 'getBoundingClientRect').mockReturnValue({ left: 100, width: 100 } as DOMRect);

    fireEvent.dragStart(nameGrip);
    fireEvent(amountGrip, new MouseEvent('dragenter', { bubbles: true, clientX: 180 }));
    expect(renderedColumnKeys(container).header).toEqual(['amount', 'name', 'action']);

    const reorderedNameGrip = screen.getByRole('button', { name: '移动名称列顺序' });
    const reorderedAmountGrip = screen.getByRole('button', { name: '移动金额列顺序' });
    vi.spyOn(reorderedAmountGrip, 'getBoundingClientRect').mockReturnValue({ left: 100, width: 100 } as DOMRect);
    fireEvent(reorderedNameGrip, new MouseEvent('dragenter', { bubbles: true, clientX: 180 }));
    fireEvent(reorderedAmountGrip, new MouseEvent('dragenter', { bubbles: true, clientX: 180 }));
    fireEvent(reorderedAmountGrip, new MouseEvent('dragenter', { bubbles: true, clientX: 148 }));
    fireEvent(reorderedAmountGrip, new MouseEvent('dragenter', { bubbles: true, clientX: 152 }));
    expect(onColumnOrderChange).toHaveBeenCalledTimes(1);
    expect(renderedColumnKeys(container).header).toEqual(['amount', 'name', 'action']);

    fireEvent(reorderedAmountGrip, new MouseEvent('dragenter', { bubbles: true, clientX: 120 }));

    expect(onColumnOrderChange).toHaveBeenCalledTimes(2);
    expect(onColumnOrderChange).toHaveBeenLastCalledWith(['name', 'amount', 'action']);
    expect(renderedColumnKeys(container).header).toEqual(['name', 'amount', 'action']);
  });

  it('keeps controlled order unchanged until its owner updates the prop', () => {
    const onColumnOrderChange = vi.fn();
    const { container, rerender } = render(
      <DataTable columns={columns} columnOrder={['amount', 'name', 'action']} onColumnOrderChange={onColumnOrderChange} rowKey="id" rows={rows} />
    );

    fireEvent.dragStart(screen.getByRole('button', { name: '移动名称列顺序' }));
    fireEvent.dragEnter(screen.getByRole('button', { name: '移动金额列顺序' }));

    expect(onColumnOrderChange).toHaveBeenLastCalledWith(['name', 'amount', 'status', 'action']);
    expect(renderedColumnKeys(container).header).toEqual(['amount', 'name', 'status', 'action']);

    rerender(<DataTable columns={columns} columnOrder={['name', 'amount', 'status', 'action']} onColumnOrderChange={onColumnOrderChange} rowKey="id" rows={rows} />);
    expect(renderedColumnKeys(container).header).toEqual(['name', 'amount', 'status', 'action']);
  });

  it('exports columns in the normalized displayed order', () => {
    const onExport = vi.fn();
    render(
      <DataTable
        columns={columns}
        defaultColumnOrder={['status', 'name']}
        rowKey="id"
        rows={rows}
        toolbar={{ export: { onExport, scope: 'quotes' } }}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: '导出' }));

    expect(onExport.mock.calls[0]?.[0].columns.map((column: Column<(typeof rows)[number]>) => column.key)).toEqual(['status', 'name', 'amount', 'action']);
  });
});
