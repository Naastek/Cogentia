import { render, screen } from '@testing-library/react';
import { DataTable } from './Component';
import type { Column, DataTableFilterDef, DataTableFilterValue } from './types';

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
