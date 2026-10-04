import { readFileSync } from 'node:fs';
import { act, fireEvent, render as testingLibraryRender, screen, waitFor, within, type RenderOptions } from '@testing-library/react';
import { afterEach, beforeEach } from 'vitest';
import { useState, type ReactElement } from 'react';
import { configureApiClient } from '../../../api/client';
import { tablePreferenceAdapter } from '../../../app/tablePreferenceAdapter';
import { setRuntimeUser, type RuntimeUser } from '../../../lib/permission';
import { getNotifications, resetNotificationsForTests } from '../../overlays';
import { DetailDrawer } from '../DetailDrawer';
import { DataTable } from './Component';
import { registerScrollbarRail } from '../../scrollbars/scrollbarTarget';
import { normalizeColumnOrder, normalizeHiddenColumnKeys, type Column, type DataTableFilterDef, type DataTableFilterValue } from './types';
import { deriveTablePreferenceKey } from './useTablePreferences';
import { TablePreferenceProvider } from './TablePreferenceProvider';

type FetchCall = Parameters<typeof fetch>;
type FetchHandler = (input: FetchCall[0], init?: FetchCall[1]) => Response | Promise<Response>;

const originalFetch = globalThis.fetch;

function render(ui: ReactElement, options?: Omit<RenderOptions, 'wrapper'>) {
  return testingLibraryRender(ui, {
    ...options,
    wrapper: ({ children }) => (
      <TablePreferenceProvider adapter={tablePreferenceAdapter}>
        {children}
      </TablePreferenceProvider>
    )
  });
}

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    headers: { 'Content-Type': 'application/json' },
    status
  });
}

function installFetch(handler: FetchHandler) {
  const calls: FetchCall[] = [];
  globalThis.fetch = (async (input, init) => {
    calls.push([input, init]);
    return handler(input, init);
  }) as typeof fetch;
  return calls;
}

function fireDragEnterWithoutCoordinates(target: Element) {
  const event = new Event('dragenter', { bubbles: true, cancelable: true }) as DragEvent;
  Object.defineProperties(event, {
    clientX: { value: Number.NaN },
    clientY: { value: Number.NaN }
  });
  fireEvent(target, event);
}

function firePointerEnterWithoutCoordinates(target: Element) {
  const event = new Event('pointerover', { bubbles: true, cancelable: true }) as PointerEvent;
  Object.defineProperties(event, {
    clientX: { value: Number.NaN },
    clientY: { value: Number.NaN }
  });
  fireEvent(target, event);
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, reject, resolve };
}

function runtimeUser(overrides: Partial<RuntimeUser> = {}): RuntimeUser {
  return {
    id: 'U-01',
    label: '测试用户',
    name: '测试用户',
    permissions: [],
    roleId: 'operator',
    source: 'real',
    ...overrides
  };
}

beforeEach(() => {
  configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
  resetNotificationsForTests();
  setRuntimeUser(undefined);
  window.history.replaceState({}, '', '/');
});

afterEach(() => {
  resetNotificationsForTests();
  setRuntimeUser(undefined);
  globalThis.fetch = originalFetch;
});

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

describe('DataTable server-owned filtering', () => {
  it('never refilters a server page in all mode while preserving the legacy hybrid boolean mode', () => {
    const serverColumns: Array<Column<Record<string, unknown>>> = [
      { key: 'name', title: '名称' },
      { key: 'status', title: '状态' }
    ];
    const serverRows = [
      { id: 'visible', name: '服务端匹配行', status: 'active' },
      { id: 'also-visible', name: '服务端同页其他行', status: 'inactive' }
    ];
    const { rerender } = render(<DataTable columns={serverColumns} filterValue={{ status: 'active' }} manualFiltering="all" rowKey="id" rows={serverRows} />);

    expect(screen.getByText('服务端匹配行')).toBeInTheDocument();
    expect(screen.getByText('服务端同页其他行')).toBeInTheDocument();

    rerender(<DataTable columns={serverColumns} filterValue={{ status: 'active' }} manualFiltering rowKey="id" rows={serverRows} />);
    expect(screen.getByText('服务端匹配行')).toBeInTheDocument();
    expect(screen.queryByText('服务端同页其他行')).not.toBeInTheDocument();
  });

  it('does not expose generated column filters that a server-backed table cannot accept', () => {
    const serverColumns: Array<Column<Record<string, unknown>>> = [{ key: 'status', title: '状态' }];
    render(<DataTable columns={serverColumns} manualFiltering="all" rowKey="id" rows={[{ id: '1', status: 'active' }]} toolbar={{ columnToggle: true }} />);

    fireEvent.click(screen.getByRole('button', { name: '状态列表头更多操作' }));
    expect(screen.queryByRole('menuitem', { name: '筛选…' })).not.toBeInTheDocument();
  });
});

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

  it('normalizes hidden columns while preserving fixed and at least one business column', () => {
    expect(normalizeHiddenColumnKeys(columns, ['amount', 'missing', 'amount', 'action'])).toEqual(['amount']);
    expect(normalizeHiddenColumnKeys(columns, ['name', 'amount', 'status'])).toEqual(['amount', 'status']);
    expect(normalizeHiddenColumnKeys([{ ...columns[0], hideable: false }, ...columns.slice(1)], ['name', 'amount'])).toEqual(['amount']);
  });

  it('uses operation semantics instead of reserved keys when deciding which columns can move', () => {
    const semanticColumns = [
      { key: 'name' as const, title: '名称' },
      { key: 'action' as const, title: '状态' },
      { key: 'id' as const, reorderable: false, title: '操作' }
    ];
    const semanticRows = [{ id: 'row-1', name: '报价 A', action: '已生效' }];

    expect(normalizeColumnOrder(semanticColumns, ['id', 'action', 'name'])).toEqual(['action', 'name', 'id']);
    render(<DataTable columns={semanticColumns} rowKey="id" rows={semanticRows} />);

    expect(screen.getByRole('button', { name: '移动状态列顺序' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '移动操作列顺序' })).not.toBeInTheDocument();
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
      body: ['status', 'name', 'amount'],
      colgroup: ['status', 'name', 'amount'],
      header: ['status', 'name', 'amount']
    });
    expect(screen.queryByRole('button', { name: '移动操作列顺序' })).not.toBeInTheDocument();
    expect(container.querySelector('th[data-column-key="status"]')).not.toHaveAttribute('draggable');

    const nameGrip = screen.getByRole('button', { name: '移动名称列顺序' });
    const statusGrip = screen.getByRole('button', { name: '移动状态列顺序' });
    expect(nameGrip).toHaveAttribute('draggable', 'true');

    fireEvent.dragStart(nameGrip);
    fireDragEnterWithoutCoordinates(statusGrip);
    fireEvent.drop(statusGrip);

    expect(onColumnOrderChange).toHaveBeenLastCalledWith(['name', 'status', 'amount', 'action']);
    expect(renderedColumnKeys(container)).toEqual({
      body: ['name', 'status', 'amount'],
      colgroup: ['name', 'status', 'amount'],
      header: ['name', 'status', 'amount']
    });
  });

  it('uses the complete column as the drag preview and marks every cell in that column as dragging', () => {
    const setDragImage = vi.fn((preview: HTMLElement) => expect(preview.isConnected).toBe(true));
    const { container } = render(<DataTable columns={columns} rowKey="id" rows={rows} />);
    const nameGrip = screen.getByRole('button', { name: '移动名称列顺序' });

    fireEvent.dragStart(nameGrip, { dataTransfer: { setData: vi.fn(), setDragImage } });

    expect(setDragImage).toHaveBeenCalledTimes(1);
    const preview = setDragImage.mock.calls[0]?.[0] as HTMLElement;
    expect(preview).toHaveClass('ds-table-column-drag-preview');
    expect(preview.textContent).toContain('名称');
    expect(preview.textContent).toContain('报价 A');
    expect(container.querySelectorAll('[data-column-key="name"][data-column-dragging="true"]')).toHaveLength(rows.length + 1);

    fireEvent.dragEnd(nameGrip);
    expect(container.querySelector('[data-column-dragging="true"]')).not.toBeInTheDocument();
  });

  it('uses the gap between columns as the drop target and shows a full-height insertion line', () => {
    const { container } = render(<DataTable columns={columns} rowKey="id" rows={rows} />);
    const statusGrip = screen.getByRole('button', { name: '移动状态列顺序' });
    const nameHeader = container.querySelector('th[data-column-key="name"]') as HTMLTableCellElement;
    const amountHeader = container.querySelector('th[data-column-key="amount"]') as HTMLTableCellElement;
    const statusHeader = container.querySelector('th[data-column-key="status"]') as HTMLTableCellElement;
    const tableWrap = container.querySelector('.ds-table-wrap') as HTMLDivElement;
    vi.spyOn(nameHeader, 'getBoundingClientRect').mockReturnValue({ left: 0, right: 100, width: 100 } as DOMRect);
    vi.spyOn(amountHeader, 'getBoundingClientRect').mockReturnValue({ left: 100, width: 100 } as DOMRect);
    vi.spyOn(statusHeader, 'getBoundingClientRect').mockReturnValue({ left: 200, right: 300, width: 100 } as DOMRect);

    fireEvent.dragStart(statusGrip);
    fireEvent(tableWrap, new MouseEvent('dragover', { bubbles: true, clientX: 100 }));

    expect(container.querySelectorAll('[data-column-key="amount"][data-column-drop-indicator="before"]')).toHaveLength(rows.length + 1);
    expect(renderedColumnKeys(container).header).toEqual(['name', 'status', 'amount']);

    fireEvent.dragEnter(screen.getByRole('button', { name: '移动状态列顺序' }));
    expect(container.querySelectorAll('[data-column-key="amount"][data-column-drop-indicator="before"]')).toHaveLength(rows.length + 1);

    fireEvent.pointerCancel(screen.getByRole('button', { name: '移动状态列顺序' }));
    expect(container.querySelectorAll('[data-column-key="status"][data-column-dragging="true"]')).toHaveLength(rows.length + 1);
    expect(container.querySelectorAll('[data-column-key="amount"][data-column-drop-indicator="before"]')).toHaveLength(rows.length + 1);

    fireEvent.drop(tableWrap, { clientX: 100 });
    expect(container.querySelector('[data-column-drop-indicator]')).not.toBeInTheDocument();
    expect(renderedColumnKeys(container).header).toEqual(['name', 'status', 'amount']);
  });

  it('accepts the real left edge gap but ignores synthetic HTML5 drag coordinates', () => {
    const onColumnOrderChange = vi.fn();
    const { container } = render(<DataTable columns={columns} onColumnOrderChange={onColumnOrderChange} rowKey="id" rows={rows} />);
    const tableWrap = container.querySelector('.ds-table-wrap') as HTMLDivElement;
    for (const [key, left] of Object.entries({ name: 0, amount: 100, status: 200 })) {
      const header = container.querySelector(`th[data-column-key="${key}"]`) as HTMLTableCellElement;
      vi.spyOn(header, 'getBoundingClientRect').mockReturnValue({ left, right: left + 100, width: 100 } as DOMRect);
    }

    const statusGrip = screen.getByRole('button', { name: '移动状态列顺序' });
    fireEvent.dragStart(statusGrip);
    fireEvent(tableWrap, new MouseEvent('dragover', { bubbles: true, clientX: 0, clientY: 24 }));

    expect(onColumnOrderChange).toHaveBeenLastCalledWith(['status', 'name', 'amount', 'action']);
    expect(renderedColumnKeys(container).header).toEqual(['status', 'name', 'amount']);

    fireEvent.dragEnd(statusGrip);
    onColumnOrderChange.mockClear();
    fireEvent.dragStart(screen.getByRole('button', { name: '移动名称列顺序' }));
    fireEvent(tableWrap, new MouseEvent('dragover', { bubbles: true, clientX: 0, clientY: 0 }));

    expect(onColumnOrderChange).not.toHaveBeenCalled();
    expect(renderedColumnKeys(container).header).toEqual(['status', 'name', 'amount']);
  });

  it('uses the last column right edge as an after gap', () => {
    const onColumnOrderChange = vi.fn();
    const { container } = render(<DataTable columns={columns} onColumnOrderChange={onColumnOrderChange} rowKey="id" rows={rows} />);
    const tableWrap = container.querySelector('.ds-table-wrap') as HTMLDivElement;
    for (const [key, left] of Object.entries({ name: 0, amount: 100, status: 200 })) {
      const header = container.querySelector(`th[data-column-key="${key}"]`) as HTMLTableCellElement;
      vi.spyOn(header, 'getBoundingClientRect').mockReturnValue({ left, right: left + 100, width: 100 } as DOMRect);
    }

    fireEvent.dragStart(screen.getByRole('button', { name: '移动名称列顺序' }));
    fireEvent(tableWrap, new MouseEvent('dragover', { bubbles: true, clientX: 300, clientY: 24 }));

    expect(onColumnOrderChange).toHaveBeenLastCalledWith(['amount', 'status', 'name', 'action']);
    expect(container.querySelectorAll('[data-column-key="status"][data-column-drop-indicator="after"]')).toHaveLength(rows.length + 1);
    expect(renderedColumnKeys(container).header).toEqual(['amount', 'status', 'name']);
  });

  it('does not apply a target-relative fallback after a gap reorder when a later dragenter has synthetic coordinates', () => {
    const onColumnOrderChange = vi.fn();
    const { container } = render(<DataTable columns={columns} onColumnOrderChange={onColumnOrderChange} rowKey="id" rows={rows} />);
    const tableWrap = container.querySelector('.ds-table-wrap') as HTMLDivElement;
    for (const [key, left] of Object.entries({ name: 0, amount: 100, status: 200 })) {
      const header = container.querySelector(`th[data-column-key="${key}"]`) as HTMLTableCellElement;
      vi.spyOn(header, 'getBoundingClientRect').mockReturnValue({ left, right: left + 100, width: 100 } as DOMRect);
    }

    fireEvent.dragStart(screen.getByRole('button', { name: '移动状态列顺序' }));
    fireEvent(tableWrap, new MouseEvent('dragover', { bubbles: true, clientX: 0, clientY: 24 }));
    fireEvent(container.querySelector('th[data-column-key="name"]') as HTMLTableCellElement, new MouseEvent('dragenter', { bubbles: true, clientX: 0, clientY: 0 }));

    expect(onColumnOrderChange.mock.calls).toEqual([[['status', 'name', 'amount', 'action']]]);
    expect(renderedColumnKeys(container).header).toEqual(['status', 'name', 'amount']);
  });

  it('keeps gap geometry through header bubbling, supports the source-adjacent gap, and cleans up outside pointer release', () => {
    const { container } = render(<DataTable columns={columns} rowKey="id" rows={rows} />);
    const tableWrap = container.querySelector('.ds-table-wrap') as HTMLDivElement;
    const rects = { name: 0, amount: 100, status: 200 };
    for (const [key, left] of Object.entries(rects)) {
      const header = container.querySelector(`th[data-column-key="${key}"]`) as HTMLTableCellElement;
      vi.spyOn(header, 'getBoundingClientRect').mockReturnValue({ left, right: left + 100, width: 100 } as DOMRect);
    }

    const nameGrip = screen.getByRole('button', { name: '移动名称列顺序' });
    const statusHeader = container.querySelector('th[data-column-key="status"]') as HTMLTableCellElement;
    fireEvent.dragStart(nameGrip);
    fireEvent(statusHeader, new MouseEvent('dragenter', { bubbles: true, clientX: 201 }));
    expect(container.querySelectorAll('[data-column-key="status"][data-column-drop-indicator="before"]')).toHaveLength(rows.length + 1);
    fireEvent.dragEnd(nameGrip);

    const statusGrip = screen.getByRole('button', { name: '移动状态列顺序' });
    fireEvent.dragStart(statusGrip);
    fireEvent(tableWrap, new MouseEvent('dragover', { bubbles: true, clientX: 200 }));
    expect(container.querySelectorAll('[data-column-key="name"][data-column-drop-indicator="after"]')).toHaveLength(rows.length + 1);
    fireEvent.dragEnd(statusGrip);

    fireEvent.pointerDown(screen.getByRole('button', { name: '移动名称列顺序' }), { button: 0, buttons: 1 });
    firePointerEnterWithoutCoordinates(screen.getByRole('button', { name: '移动状态列顺序' }));
    expect(container.querySelector('[data-column-drop-indicator]')).toBeInTheDocument();
    fireEvent.pointerUp(document.body);
    expect(container.querySelector('[data-column-drop-indicator]')).not.toBeInTheDocument();
    expect(container.querySelector('[data-column-dragging="true"]')).not.toBeInTheDocument();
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
    firePointerEnterWithoutCoordinates(nameGrip);
    fireEvent.pointerUp(nameGrip);

    expect(renderedColumnKeys(container).header).toEqual(['amount', 'name', 'status']);
    expect(container.querySelector('.ds-table__sort')).toHaveAttribute('data-active', 'true');

    const statusGrip = screen.getByRole('button', { name: '移动状态列顺序' });
    fireEvent.pointerDown(statusGrip, { button: 0, buttons: 1 });
    fireEvent.pointerUp(document.body);
    fireEvent.pointerEnter(nameGrip);

    expect(renderedColumnKeys(container).header).toEqual(['amount', 'name', 'status']);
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
    expect(renderedColumnKeys(container).header).toEqual(['amount', 'name', 'status']);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '移动名称列顺序' }));

    const movedNameGrip = screen.getByRole('button', { name: '移动名称列顺序' });
    expect(movedNameGrip).toHaveAttribute('aria-description', '当前第 2 列，共 3 列。使用左右方向键移动。');
    fireEvent.keyDown(movedNameGrip, { key: 'ArrowLeft' });
    expect(renderedColumnKeys(container).header).toEqual(['name', 'amount', 'status']);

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
    fireDragEnterWithoutCoordinates(amountGrip);
    fireDragEnterWithoutCoordinates(amountGrip);
    fireDragEnterWithoutCoordinates(amountGrip);
    fireDragEnterWithoutCoordinates(nameGrip);
    fireDragEnterWithoutCoordinates(amountGrip);

    expect(onColumnOrderChange).toHaveBeenCalledTimes(1);
    expect(onColumnOrderChange).toHaveBeenLastCalledWith(['amount', 'name', 'status', 'action']);

    fireEvent.dragEnd(nameGrip);
    onColumnOrderChange.mockClear();
    fireEvent.pointerDown(nameGrip, { button: 0, buttons: 1 });
    firePointerEnterWithoutCoordinates(amountGrip);
    firePointerEnterWithoutCoordinates(amountGrip);
    firePointerEnterWithoutCoordinates(amountGrip);
    firePointerEnterWithoutCoordinates(nameGrip);
    firePointerEnterWithoutCoordinates(amountGrip);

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
    const amountHeader = container.querySelector('th[data-column-key="amount"]') as HTMLTableCellElement;
    vi.spyOn(amountHeader, 'getBoundingClientRect').mockReturnValue({ left: 100, width: 100 } as DOMRect);

    fireEvent.dragStart(nameGrip);
    fireEvent(amountHeader, new MouseEvent('dragover', { bubbles: true, clientX: 180 }));
    expect(renderedColumnKeys(container).header).toEqual(['amount', 'name']);

    const reorderedAmountHeader = container.querySelector('th[data-column-key="amount"]') as HTMLTableCellElement;
    vi.spyOn(reorderedAmountHeader, 'getBoundingClientRect').mockReturnValue({ left: 100, width: 100 } as DOMRect);
    fireEvent(reorderedAmountHeader, new MouseEvent('dragover', { bubbles: true, clientX: 120 }));

    expect(onColumnOrderChange).toHaveBeenCalledTimes(2);
    expect(onColumnOrderChange).toHaveBeenLastCalledWith(['name', 'amount', 'action']);
    expect(renderedColumnKeys(container).header).toEqual(['name', 'amount']);
  });

  it('keeps controlled order unchanged until its owner updates the prop', () => {
    const onColumnOrderChange = vi.fn();
    const { container, rerender } = render(
      <DataTable columns={columns} columnOrder={['amount', 'name', 'action']} onColumnOrderChange={onColumnOrderChange} rowKey="id" rows={rows} />
    );

    fireEvent.dragStart(screen.getByRole('button', { name: '移动名称列顺序' }));
    fireDragEnterWithoutCoordinates(screen.getByRole('button', { name: '移动金额列顺序' }));

    expect(onColumnOrderChange).toHaveBeenLastCalledWith(['name', 'amount', 'status', 'action']);
    expect(renderedColumnKeys(container).header).toEqual(['amount', 'name', 'status']);

    rerender(<DataTable columns={columns} columnOrder={['name', 'amount', 'status', 'action']} onColumnOrderChange={onColumnOrderChange} rowKey="id" rows={rows} />);
    expect(renderedColumnKeys(container).header).toEqual(['name', 'amount', 'status']);
  });

  it('exports columns in the normalized displayed order', () => {
    const onExport = vi.fn();
    render(
      <DataTable
        columns={columns}
        defaultColumnOrder={['status', 'name']}
        defaultHiddenColumnKeys={['amount']}
        rowKey="id"
        rows={rows}
        toolbar={{ export: { onExport, scope: 'quotes' } }}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: '导出' }));

    expect(onExport.mock.calls[0]?.[0].columns.map((column: Column<(typeof rows)[number]>) => column.key)).toEqual(['status', 'name']);
  });

  it('keeps hidden columns searchable without rendering them', () => {
    const searchRows = [
      { id: '1', name: '报价 A', amount: 69, status: '已生效', action: '查看' },
      { id: '2', name: '报价 B', amount: 120, status: '已失效', action: '查看' }
    ];
    const { container } = render(
      <DataTable
        columns={columns}
        defaultFilterValue={{ keyword: '已失效' }}
        defaultHiddenColumnKeys={['status']}
        quickSearch
        rowKey="id"
        rows={searchRows}
        toolbar={{ columnToggle: true }}
      />
    );

    expect(renderedColumnKeys(container).header).toEqual(['name', 'amount']);
    expect(container.querySelector('tbody')).toHaveTextContent('报价 B');
    expect(container.querySelector('tbody')).not.toHaveTextContent('报价 A');
    expect(container.querySelector('tbody')).not.toHaveTextContent('已失效');
  });

  it('preserves an in-place frozen column while other columns are hidden', () => {
    const { container } = render(<DataTable columns={columns} rowKey="id" rows={rows} toolbar={{ columnToggle: true }} />);

    fireEvent.click(screen.getByRole('button', { name: '名称列表头更多操作' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /原地冻结/ }));
    expect(container.querySelector('th[data-column-key="name"]')).toHaveAttribute('data-frozen', 'left');
    fireEvent.click(screen.getByRole('button', { name: '列设置' }));
    fireEvent.click(screen.getByRole('checkbox', { name: '金额' }));

    expect(container.querySelector('th[data-column-key="name"]')).toHaveAttribute('data-frozen', 'left');
  });

  it('keeps keyboard horizontal scrolling on the real viewport without a permanent mirror strip', () => {
    const clientWidthDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    const scrollWidthDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollWidth');
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get() { return this instanceof HTMLElement && this.classList.contains('ds-table-wrap') ? 300 : 0; }
    });
    Object.defineProperty(HTMLElement.prototype, 'scrollWidth', {
      configurable: true,
      get() { return this instanceof HTMLElement && this.classList.contains('ds-table-wrap') ? 900 : 0; }
    });
    try {
      const { container, rerender } = render(<DataTable columns={columns} rowKey="id" rows={[]} />);
      expect(screen.queryByRole('region', { name: '横向滚动表格' })).not.toBeInTheDocument();
      rerender(<DataTable columns={columns} rowKey="id" rows={rows} />);
      const tableWrap = container.querySelector('.ds-table-wrap') as HTMLDivElement;
      const scrollRegion = screen.getByRole('region', { name: '横向滚动表格' });
      expect(scrollRegion).toBe(tableWrap);
      expect(container.querySelector('.ds-table-horizontal-scroll')).toBeNull();

      fireEvent.keyDown(scrollRegion, { key: 'ArrowRight' });
      expect(tableWrap).toHaveProperty('scrollLeft', 240);
      fireEvent.keyDown(scrollRegion, { key: 'End' });
      expect(tableWrap).toHaveProperty('scrollLeft', 600);
    } finally {
      if (clientWidthDescriptor) Object.defineProperty(HTMLElement.prototype, 'clientWidth', clientWidthDescriptor);
      else delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
      if (scrollWidthDescriptor) Object.defineProperty(HTMLElement.prototype, 'scrollWidth', scrollWidthDescriptor);
      else delete (HTMLElement.prototype as { scrollWidth?: number }).scrollWidth;
    }
  });

  it('does not label a fitting table as horizontally scrollable', () => {
    const { container } = render(<DataTable columns={columns} rowKey="id" rows={rows} />);

    expect(screen.queryByRole('region', { name: '横向滚动表格' })).not.toBeInTheDocument();
    expect(container.querySelector('.ds-table-wrap')).not.toHaveAttribute('tabindex');
    expect(fireEvent.keyDown(container.querySelector('.ds-table-wrap')!, { key: 'End' })).toBe(true);
  });

  it('measures horizontal overflow after a loading table with existing rows becomes visible', () => {
    const clientWidthDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    const scrollWidthDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollWidth');
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get() { return this instanceof HTMLElement && this.classList.contains('ds-table-wrap') ? 300 : 0; }
    });
    Object.defineProperty(HTMLElement.prototype, 'scrollWidth', {
      configurable: true,
      get() { return this instanceof HTMLElement && this.classList.contains('ds-table-wrap') ? 900 : 0; }
    });
    try {
      const { rerender } = render(<DataTable columns={columns} loading rowKey="id" rows={rows} />);
      expect(screen.queryByRole('region', { name: '横向滚动表格' })).not.toBeInTheDocument();

      rerender(<DataTable columns={columns} rowKey="id" rows={rows} />);
      expect(screen.getByRole('region', { name: '横向滚动表格' })).toBeInTheDocument();
    } finally {
      if (clientWidthDescriptor) Object.defineProperty(HTMLElement.prototype, 'clientWidth', clientWidthDescriptor);
      else delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
      if (scrollWidthDescriptor) Object.defineProperty(HTMLElement.prototype, 'scrollWidth', scrollWidthDescriptor);
      else delete (HTMLElement.prototype as { scrollWidth?: number }).scrollWidth;
    }
  });

  it('opens and focuses a precise move picker in column settings from the header menu', async () => {
    render(<DataTable columns={columns} rowKey="id" rows={rows} toolbar={{ columnToggle: true }} />);

    expect(screen.queryByRole('combobox', { name: '选择名称列移动目标' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '名称列表头更多操作' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '移动到…' }));

    const moveTarget = screen.getByRole('combobox', { name: '选择名称列移动目标' });
    const dialog = screen.getByRole('dialog', { name: '列设置' });
    expect(within(dialog).getByRole('heading', { name: '移动「名称」' })).toBeInTheDocument();
    expect(moveTarget).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: '移至所选列之前' })).toBeInTheDocument();
    await waitFor(() => expect(moveTarget).toHaveFocus());
  });

  it('keeps grouped columns adjacent when an older layout separated them', () => {
    const groupedColumns = [
      { key: 'name' as const, title: '名称' },
      { columnGroup: 'reconciliation-amount', key: 'project' as const, title: '对账项目' },
      { columnGroup: 'reconciliation-amount', key: 'amount' as const, title: '金额处理' },
      { key: 'status' as const, title: '状态' },
      { key: 'action' as const, title: '操作' }
    ];

    expect(normalizeColumnOrder(groupedColumns, ['name', 'project', 'status', 'amount', 'action'])).toEqual(['name', 'project', 'amount', 'status', 'action']);
  });

  it('moves and freezes a grouped column from column settings with keyboard controls', () => {
    const groupedColumns = [
      { key: 'name' as const, title: '名称' },
      { columnGroup: 'reconciliation-amount', key: 'project' as const, title: '对账项目' },
      { columnGroup: 'reconciliation-amount', key: 'amount' as const, title: '金额处理', type: 'money' as const },
      { key: 'status' as const, title: '状态' },
      { key: 'action' as const, title: '操作' }
    ];
    const groupedRows = [{ action: '查看', amount: 10, id: '1', name: '报价 A', project: '项目 A', status: '已生效' }];
    const { container } = render(<DataTable columns={groupedColumns} rowKey="id" rows={groupedRows} toolbar={{ columnToggle: true }} />);

    fireEvent.click(screen.getByRole('button', { name: '列设置' }));
    fireEvent.keyDown(screen.getByRole('button', { name: '移动对账项目列设置顺序' }), { key: 'ArrowDown' });
    expect(renderedColumnKeys(container).header).toEqual(['name', 'status', 'project', 'amount']);

    fireEvent.click(screen.getByRole('button', { name: '对账项目列更多操作' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /原地冻结/ }));
    expect(screen.getByRole('button', { name: '列设置' })).toHaveAttribute('aria-expanded', 'true');
    expect(container.querySelector('th[data-column-key="project"]')).toHaveAttribute('data-frozen', 'left');
    expect(container.querySelector('th[data-column-key="amount"]')).toHaveAttribute('data-frozen', 'left');
    expect(renderedColumnKeys(container).header).toEqual(['name', 'status', 'project', 'amount']);
  });

  it('reorders columns when a settings drag handle is dragged onto another settings row', () => {
    const { container } = render(<DataTable columns={columns} rowKey="id" rows={rows} toolbar={{ columnToggle: true }} />);

    fireEvent.click(screen.getByRole('button', { name: '列设置' }));
    const nameHandle = screen.getByRole('button', { name: '移动名称列设置顺序' });
    const statusHandle = screen.getByRole('button', { name: '移动状态列设置顺序' });
    const statusSetting = statusHandle.closest('[data-column-settings-key="status"]') as HTMLDivElement;
    vi.spyOn(statusSetting, 'getBoundingClientRect').mockReturnValue({ height: 40, top: 100 } as DOMRect);

    expect(nameHandle).toHaveAttribute('draggable', 'true');
    fireEvent.dragStart(nameHandle);
    // Browsers cancel the pointer stream when a native HTML drag takes over.
    fireEvent.pointerCancel(nameHandle);
    fireEvent.dragOver(statusSetting, { clientY: 130 });
    fireEvent.drop(statusSetting, { clientY: 130 });

    expect(renderedColumnKeys(container).header).toEqual(['amount', 'status', 'name']);
  });

  it('uses one compact header menu for header and column-settings-row context actions', () => {
    const sortableRows = [
      { id: '2', name: '报价 B', amount: 120, status: '已失效', action: '查看' },
      { id: '1', name: '报价 A', amount: 69, status: '已生效', action: '查看' }
    ];
    const { container } = render(
      <DataTable
        columns={columns}
        filters={[{ field: 'status', key: 'status', label: '状态', options: [{ label: '已生效', value: '已生效' }], type: 'select' }]}
        rowKey="id"
        rows={sortableRows}
        toolbar={{ columnToggle: true }}
      />
    );

    expect(screen.getByRole('button', { name: '名称列表头更多操作' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '移动名称列顺序' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '冻结名称列' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '筛选状态列' })).not.toBeInTheDocument();

    fireEvent.contextMenu(container.querySelector('th[data-column-key="name"]') as HTMLTableCellElement, { clientX: 120, clientY: 40 });
    expect(screen.getByRole('menu', { name: '名称列操作' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitem', { name: '升序' }));
    expect(Array.from(container.querySelectorAll('tbody tr'), (row) => row.textContent)).toEqual([
      expect.stringContaining('报价 A'),
      expect.stringContaining('报价 B')
    ]);

    fireEvent.click(screen.getByRole('button', { name: '状态列表头更多操作' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '筛选…' }));
    expect(screen.getByRole('group', { name: '状态筛选选单' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('option', { name: '已生效' }));
    expect(container.querySelector('tbody')).toHaveTextContent('报价 A');
    expect(container.querySelector('tbody')).not.toHaveTextContent('报价 B');

    fireEvent.click(screen.getByRole('button', { name: '列设置' }));
    const nameSetting = screen.getByRole('button', { name: '移动名称列设置顺序' }).closest('[data-column-settings-key="name"]') as HTMLDivElement;
    fireEvent.contextMenu(nameSetting, { clientX: 160, clientY: 80 });
    expect(screen.getByRole('menu', { name: '名称列操作' })).toBeInTheDocument();
  });

  it('keeps an open multi-select filter when its registered custom scrollbar rail is dragged', () => {
    const options = Array.from({ length: 60 }, (_, index) => ({ label: `选项 ${index + 1}`, value: `option-${index + 1}` }));
    render(
      <DataTable
        columns={columns}
        filters={[{ field: 'status', key: 'status', label: '状态', options, type: 'multiSelect' }]}
        rowKey="id"
        rows={rows}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: '状态筛选' }));
    const filterLayer = screen.getByRole('group', { name: '状态筛选选单' });
    const listbox = screen.getByRole('listbox', { name: '状态' });
    expect(screen.getAllByRole('option')).toHaveLength(60);
    listbox.dataset.dsScrollport = '';
    const rail = document.createElement('div');
    rail.dataset.dsScrollbar = '';
    rail.dataset.scrollport = listbox.id;
    document.body.append(rail);
    registerScrollbarRail(rail, listbox);

    fireEvent.pointerDown(rail, { button: 0 });
    expect(filterLayer).toBeInTheDocument();
    expect(listbox).toBeInTheDocument();

    const fakeRail = document.createElement('div');
    fakeRail.dataset.dsScrollbar = '';
    fakeRail.dataset.scrollport = listbox.id;
    document.body.append(fakeRail);
    fireEvent.pointerDown(fakeRail, { button: 0 });

    expect(screen.queryByRole('group', { name: '状态筛选选单' })).not.toBeInTheDocument();
    rail.remove();
    fakeRail.remove();
  });

  it('pins without rewriting base order, restores it when unpinned, and reorders only the pinned partition', () => {
    const { container } = render(
      <DataTable columns={columns} defaultColumnOrder={['amount', 'name', 'status', 'action']} rowKey="id" rows={rows} toolbar={{ columnToggle: true }} />
    );

    fireEvent.click(screen.getByRole('button', { name: '名称列表头更多操作' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /置顶到最左侧/ }));
    expect(renderedColumnKeys(container).header).toEqual(['name', 'amount', 'status']);
    expect(container.querySelector('th[data-column-key="name"]')).toHaveAttribute('data-fixed-mode', 'pinned');

    fireEvent.click(screen.getByRole('button', { name: '金额列表头更多操作' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /置顶到最左侧/ }));
    expect(renderedColumnKeys(container).header).toEqual(['amount', 'name', 'status']);

    fireEvent.click(screen.getByRole('button', { name: '列设置' }));
    fireEvent.keyDown(screen.getByRole('button', { name: '移动名称列设置顺序' }), { key: 'ArrowUp' });
    expect(renderedColumnKeys(container).header).toEqual(['name', 'amount', 'status']);

    fireEvent.click(screen.getByRole('button', { name: '名称列更多操作' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '取消固定' }));
    expect(renderedColumnKeys(container).header).toEqual(['amount', 'name', 'status']);
  });

  it('applies pin and in-place freeze mutually exclusively to every related column', () => {
    const groupedColumns = [
      { key: 'name' as const, title: '名称' },
      { columnGroup: 'reconciliation-amount', key: 'project' as const, title: '对账项目' },
      { columnGroup: 'reconciliation-amount', key: 'amount' as const, title: '金额处理', type: 'money' as const },
      { key: 'status' as const, title: '状态' },
      { key: 'action' as const, title: '操作' }
    ];
    const groupedRows = [{ action: '查看', amount: 10, id: '1', name: '报价 A', project: '项目 A', status: '已生效' }];
    const { container } = render(<DataTable columns={groupedColumns} rowKey="id" rows={groupedRows} toolbar={{ columnToggle: true }} />);

    fireEvent.click(screen.getByRole('button', { name: '对账项目列表头更多操作' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /原地冻结/ }));
    expect(container.querySelector('th[data-column-key="project"]')).toHaveAttribute('data-fixed-mode', 'in-place');
    expect(container.querySelector('th[data-column-key="amount"]')).toHaveAttribute('data-fixed-mode', 'in-place');

    fireEvent.click(screen.getByRole('button', { name: '对账项目列表头更多操作' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /置顶到最左侧/ }));
    expect(renderedColumnKeys(container).header).toEqual(['project', 'amount', 'name', 'status']);
    expect(container.querySelector('th[data-column-key="project"]')).toHaveAttribute('data-fixed-mode', 'pinned');
    expect(container.querySelector('th[data-column-key="amount"]')).toHaveAttribute('data-fixed-mode', 'pinned');

    fireEvent.click(screen.getByRole('button', { name: '对账项目列表头更多操作' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '取消固定' }));
    expect(renderedColumnKeys(container).header).toEqual(['name', 'project', 'amount', 'status']);
    expect(container.querySelector('th[data-column-key="project"]')).not.toHaveAttribute('data-frozen');
    expect(container.querySelector('th[data-column-key="amount"]')).not.toHaveAttribute('data-frozen');
  });

  it('shows and hides every member of a column group together from column settings', () => {
    const groupedColumns = [
      { key: 'name' as const, title: '名称' },
      { columnGroup: 'reconciliation-amount', key: 'project' as const, title: '对账项目' },
      { columnGroup: 'reconciliation-amount', key: 'amount' as const, title: '金额处理', type: 'money' as const },
      { key: 'status' as const, title: '状态' },
      { key: 'action' as const, title: '操作' }
    ];
    const groupedRows = [{ action: '查看', amount: 10, id: '1', name: '报价 A', project: '项目 A', status: '已生效' }];
    const { container } = render(<DataTable columns={groupedColumns} rowKey="id" rows={groupedRows} toolbar={{ columnToggle: true }} />);

    fireEvent.click(screen.getByRole('button', { name: '列设置' }));
    fireEvent.click(screen.getByRole('checkbox', { name: '对账项目' }));
    expect(renderedColumnKeys(container).header).toEqual(['name', 'status']);
    expect(screen.getByRole('checkbox', { name: '对账项目' })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: '金额处理' })).not.toBeChecked();

    fireEvent.click(screen.getByRole('checkbox', { name: '对账项目' }));
    expect(renderedColumnKeys(container).header).toEqual(['name', 'project', 'amount', 'status']);
    expect(screen.getByRole('checkbox', { name: '对账项目' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: '金额处理' })).toBeChecked();
  });

  it('keeps clear-sort unavailable for a legacy controlled single sort and available for an uncontrolled sort', () => {
    const controlled = render(
      <DataTable columns={columns} rowKey="id" rows={rows} sort={{ direction: 'asc', field: 'name' }} sortMode="single" toolbar={{ columnToggle: true }} />
    );

    fireEvent.click(screen.getByRole('button', { name: '名称列表头更多操作' }));
    expect(screen.queryByRole('menuitem', { name: '清除排序' })).not.toBeInTheDocument();
    controlled.unmount();

    const { container } = render(<DataTable columns={columns} rowKey="id" rows={rows} toolbar={{ columnToggle: true }} />);
    fireEvent.click(screen.getByRole('button', { name: '名称列表头更多操作' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '升序' }));
    expect(container.querySelector('th[data-column-key="name"] [aria-label="升序"]')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '名称列表头更多操作' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '清除排序' }));
    expect(container.querySelector('th[data-column-key="name"] [aria-label="升序"]')).not.toBeInTheDocument();
  });
});

describe('DataTable account-backed preferences', () => {
  const columns = [
    { key: 'name' as const, sortable: true, title: '名称' },
    { key: 'amount' as const, sortable: true, title: '金额', type: 'money' as const },
    { key: 'status' as const, sortable: true, title: '状态' },
    { key: 'action' as const, title: '操作' }
  ];
  const rows = [
    { id: '1', name: '报价 A', amount: 69, status: '已生效', action: '查看' },
    { id: '2', name: '报价 B', amount: 120, status: '已失效', action: '查看' }
  ];

  function headerKeys(container: HTMLElement) {
    return Array.from(container.querySelectorAll('thead th[data-column-key]'), (header) => header.getAttribute('data-column-key'));
  }

  function rowTexts(container: HTMLElement) {
    return Array.from(container.querySelectorAll('tbody tr'), (row) => row.textContent ?? '');
  }

  function restoreDefaultLayout() {
    fireEvent.click(screen.getByRole('button', { name: '布局更多操作' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '恢复默认布局' }));
  }

  it('sanitizes punctuation-only explicit keys to the backend grammar deterministically', () => {
    const first = deriveTablePreferenceKey('/products', 'id', '///::');
    const second = deriveTablePreferenceKey('/products', 'id', '///::');

    expect(first).toBe(second);
    expect(first).not.toBe('///::');
    expect(first).toMatch(/^(?=.{1,200}$)(?=.*[A-Za-z0-9])[A-Za-z0-9._:/,|=-]+$/);
  });

  it('loads the resolved personal value ahead of code defaults', async () => {
    setRuntimeUser(runtimeUser());
    installFetch(() =>
      jsonResponse({
        data: {
          source: 'personal',
          tableKey: 'quotes-table',
          value: {
            columnOrder: ['status', 'name', 'amount', 'action'],
            columnWidths: { name: 360 },
            hiddenColumnKeys: ['amount'],
            sorts: [{ field: 'amount', direction: 'desc' }]
          }
        }
      })
    );

    const { container } = render(
      <DataTable columns={columns} defaultColumnOrder={['name', 'amount', 'status', 'action']} preferenceKey="quotes-table" rowKey="id" rows={rows} />
    );

    await waitFor(() => expect(headerKeys(container)).toEqual(['status', 'name']));
    expect(container.querySelector('col[data-column-key="name"]')).toHaveStyle({ width: '360px' });
    expect(rowTexts(container)[0]).toContain('报价 B');
  });

  it('saves current column order, manual widths, and every active sort', async () => {
    setRuntimeUser(runtimeUser());
    const calls = installFetch((_input, init) =>
      init?.method === 'GET'
        ? jsonResponse({ data: { source: 'code', tableKey: 'quotes-table', value: null } })
        : jsonResponse({ data: { source: 'personal', tableKey: 'quotes-table', value: JSON.parse(String(init?.body)) } })
    );
    render(
      <DataTable
        columns={columns}
        defaultFilterValue={{ keyword: '报价' }}
        preferenceKey="quotes-table"
        rowKey="id"
        rows={rows}
        toolbar={{ columnToggle: true, densityToggle: true }}
      />
    );
    await waitFor(() => expect(calls).toHaveLength(1));

    fireEvent.click(screen.getByRole('button', { name: '列设置' }));
    const statusHandle = screen.getByRole('button', { name: '移动状态列设置顺序' });
    fireEvent.keyDown(statusHandle, { key: 'ArrowUp' });
    fireEvent.keyDown(screen.getByRole('button', { name: '移动状态列设置顺序' }), { key: 'ArrowUp' });
    fireEvent.click(screen.getByRole('button', { name: '名称列表头更多操作' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '升序' }));
    fireEvent.click(screen.getByRole('button', { name: '金额列表头更多操作' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '升序' }));
    const nameResizer = screen.getByRole('separator', { name: '调整名称列宽' });
    fireEvent.keyDown(nameResizer, { key: 'ArrowRight' });
    const savedNameWidth = Number(nameResizer.getAttribute('aria-valuenow'));
    fireEvent.click(within(screen.getByRole('dialog', { name: '列设置' })).getByRole('button', { name: '保存我的布局' }));

    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[1]).toEqual([
      'http://127.0.0.1:8787/api/table-preferences/quotes-table',
      expect.objectContaining({
        body: JSON.stringify({
          columnOrder: ['status', 'name', 'amount', 'action'],
          columnWidths: { name: savedNameWidth },
          hiddenColumnKeys: [],
          frozenColumns: [],
          pinnedColumns: [],
          sorts: [
            { field: 'name', direction: 'asc' },
            { field: 'amount', direction: 'asc' }
          ]
        }),
        method: 'PUT'
      })
    ]);
  });

  it('changes visible columns immediately and persists them with the current view', async () => {
    setRuntimeUser(runtimeUser());
    const calls = installFetch((_input, init) =>
      init?.method === 'GET'
        ? jsonResponse({ data: { source: 'code', tableKey: 'quotes-table', value: null } })
        : jsonResponse({ data: { source: 'personal', tableKey: 'quotes-table', value: JSON.parse(String(init?.body)) } })
    );
    const { container } = render(
      <DataTable columns={columns} preferenceKey="quotes-table" rowKey="id" rows={rows} toolbar={{ columnToggle: true }} />
    );
    await waitFor(() => expect(calls).toHaveLength(1));

    fireEvent.click(screen.getByRole('button', { name: '列设置' }));
    fireEvent.click(screen.getByRole('checkbox', { name: '金额' }));

    expect(headerKeys(container)).toEqual(['name', 'status']);
    expect(screen.getByText('2/3 列')).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('dialog', { name: '列设置' })).getByRole('button', { name: '保存我的布局' }));

    await waitFor(() => expect(calls).toHaveLength(2));
    expect(JSON.parse(String(calls[1]?.[1]?.body))).toEqual(expect.objectContaining({ hiddenColumnKeys: ['amount'] }));
  });

  it('persists and restores frozen column placements with the layout', async () => {
    setRuntimeUser(runtimeUser());
    const calls = installFetch((_input, init) =>
      init?.method === 'GET'
        ? jsonResponse({
            data: {
              source: 'personal',
              tableKey: 'quotes-table',
              value: { columnOrder: ['name', 'amount', 'status', 'action'], frozenColumns: [{ key: 'amount', side: 'right' }], sorts: [] }
            }
          })
        : jsonResponse({ data: { source: 'personal', tableKey: 'quotes-table', value: JSON.parse(String(init?.body)) } })
    );
    const { container } = render(<DataTable columns={columns} preferenceKey="quotes-table" rowKey="id" rows={rows} toolbar={{ columnToggle: true }} />);

    await waitFor(() => expect(container.querySelector('th[data-column-key="amount"]')).toHaveAttribute('data-frozen', 'right'));
    fireEvent.click(screen.getByRole('button', { name: '列设置' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: '列设置' })).getByRole('button', { name: '保存我的布局' }));

    await waitFor(() => expect(calls).toHaveLength(2));
    expect(JSON.parse(String(calls[1]?.[1]?.body))).toEqual(expect.objectContaining({ frozenColumns: [{ key: 'amount', side: 'right' }] }));
  });

  it('keeps code frozen defaults for legacy preferences and honors an explicit unfreeze-all layout', async () => {
    setRuntimeUser(runtimeUser());
    const frozenColumns = [{ ...columns[0], frozen: 'left' as const }, ...columns.slice(1)];
    let explicitEmpty = false;
    installFetch(() => jsonResponse({
      data: {
        source: 'personal',
        tableKey: 'quotes-table',
        value: explicitEmpty
          ? { columnOrder: ['name', 'amount', 'status', 'action'], frozenColumns: [], sorts: [] }
          : { columnOrder: ['name', 'amount', 'status', 'action'], sorts: [] }
      }
    }));
    const { container, rerender } = render(<DataTable columns={frozenColumns} preferenceKey="quotes-table" rowKey="id" rows={rows} toolbar={{ columnToggle: true }} />);

    await waitFor(() => expect(container.querySelector('th[data-column-key="name"]')).toHaveAttribute('data-frozen', 'left'));
    explicitEmpty = true;
    rerender(<DataTable columns={frozenColumns} preferenceKey="second-quotes-table" rowKey="id" rows={rows} toolbar={{ columnToggle: true }} />);
    await waitFor(() => expect(container.querySelector('th[data-column-key="name"]')).not.toHaveAttribute('data-frozen'));
  });

  it('adds only newly introduced code-default frozen columns without resetting existing placements', () => {
    const initialColumns = [
      { frozen: 'left' as const, key: 'name' as const, title: '名称' },
      { key: 'status' as const, title: '状态' },
      { key: 'action' as const, title: '操作' }
    ];
    const expandedColumns = [
      ...initialColumns.slice(0, 2),
      { frozen: 'right' as const, key: 'amount' as const, title: '金额' },
      initialColumns[2]
    ];
    const conditionalRows = [{ action: '查看', amount: 10, id: '1', name: '报价 A', status: '已生效' }];
    const { container, rerender } = render(<DataTable columns={initialColumns} rowKey="id" rows={conditionalRows} toolbar={{ columnToggle: true }} />);

    expect(container.querySelector('th[data-column-key="name"]')).toHaveAttribute('data-frozen', 'left');
    rerender(<DataTable columns={expandedColumns} rowKey="id" rows={conditionalRows} toolbar={{ columnToggle: true }} />);
    expect(container.querySelector('th[data-column-key="name"]')).toHaveAttribute('data-frozen', 'left');
    expect(container.querySelector('th[data-column-key="amount"]')).toHaveAttribute('data-frozen', 'right');
  });

  it('reconciles a loaded layout when asynchronous source columns arrive later', async () => {
    setRuntimeUser(runtimeUser());
    installFetch(() => jsonResponse({
      data: {
        source: 'personal',
        tableKey: 'quotes-table',
        value: {
          columnOrder: ['sourceValue-0', 'name', 'amount', 'status', 'action'],
          columnWidths: { 'sourceValue-0': 320 },
          frozenColumns: [{ key: 'sourceValue-0', side: 'left' }],
          sorts: []
        }
      }
    }));
    const initialColumns = columns.filter((column) => column.key !== 'status');
    const rowsWithSource = rows.map((row) => ({ ...row, 'sourceValue-0': '原表备注' }));
    const sourceColumn: Column<(typeof rowsWithSource)[number]> = { key: 'sourceValue-0', title: '原表 · 订单备注' };
    const { container, rerender } = render(<DataTable columns={initialColumns} preferenceKey="quotes-table" rowKey="id" rows={rowsWithSource} toolbar={{ columnToggle: true }} />);

    await waitFor(() => expect(headerKeys(container)).toEqual(['name', 'amount']));
    rerender(<DataTable columns={[...initialColumns, sourceColumn]} preferenceKey="quotes-table" rowKey="id" rows={rowsWithSource} toolbar={{ columnToggle: true }} />);

    await waitFor(() => expect(headerKeys(container)).toEqual(['sourceValue-0', 'name', 'amount']));
    expect(container.querySelector('col[data-column-key="sourceValue-0"]')).toHaveStyle({ width: '320px' });
    expect(container.querySelector('th[data-column-key="sourceValue-0"]')).toHaveAttribute('data-frozen', 'left');
  });

  it('keeps a restored system layout when asynchronous source columns arrive after a personal layout', async () => {
    setRuntimeUser(runtimeUser());
    installFetch((_input, init) => {
      if (init?.method === 'DELETE') {
        return jsonResponse({
          data: {
            source: 'system',
            tableKey: 'quotes-table',
            value: { columnOrder: ['sourceValue-0', 'name', 'amount', 'action'], sorts: [] }
          }
        });
      }
      return jsonResponse({
        data: {
          source: 'personal',
          tableKey: 'quotes-table',
          value: { columnOrder: ['amount', 'sourceValue-0', 'name', 'action'], sorts: [] }
        }
      });
    });
    const initialColumns = columns.filter((column) => column.key !== 'status');
    const rowsWithSource = rows.map((row) => ({ ...row, 'sourceValue-0': '原表备注' }));
    const sourceColumn: Column<(typeof rowsWithSource)[number]> = { key: 'sourceValue-0', title: '原表 · 订单备注' };
    const { container, rerender } = render(<DataTable columns={initialColumns} preferenceKey="quotes-table" rowKey="id" rows={rowsWithSource} toolbar={{ columnToggle: true }} />);

    await waitFor(() => expect(headerKeys(container)).toEqual(['amount', 'name']));
    restoreDefaultLayout();
    await waitFor(() => expect(headerKeys(container)).toEqual(['name', 'amount']));

    rerender(<DataTable columns={[...initialColumns, sourceColumn]} preferenceKey="quotes-table" rowKey="id" rows={rowsWithSource} toolbar={{ columnToggle: true }} />);
    await waitFor(() => expect(headerKeys(container)).toEqual(['sourceValue-0', 'name', 'amount']));
  });

  it('does not overwrite a later user column move when asynchronous source columns arrive', async () => {
    setRuntimeUser(runtimeUser());
    installFetch(() => jsonResponse({
      data: {
        source: 'personal',
        tableKey: 'quotes-table',
        value: { columnOrder: ['sourceValue-0', 'name', 'amount', 'action'], sorts: [] }
      }
    }));
    const initialColumns = columns.filter((column) => column.key !== 'status');
    const rowsWithSource = rows.map((row) => ({ ...row, 'sourceValue-0': '原表备注' }));
    const sourceColumn: Column<(typeof rowsWithSource)[number]> = { key: 'sourceValue-0', title: '原表 · 订单备注' };
    const { container, rerender } = render(<DataTable columns={initialColumns} preferenceKey="quotes-table" rowKey="id" rows={rowsWithSource} toolbar={{ columnToggle: true }} />);

    await waitFor(() => expect(headerKeys(container)).toEqual(['name', 'amount']));
    fireEvent.click(screen.getByRole('button', { name: '列设置' }));
    fireEvent.keyDown(screen.getByRole('button', { name: '移动金额列设置顺序' }), { key: 'ArrowUp' });
    expect(headerKeys(container)).toEqual(['amount', 'name']);

    rerender(<DataTable columns={[...initialColumns, sourceColumn]} preferenceKey="quotes-table" rowKey="id" rows={rowsWithSource} toolbar={{ columnToggle: true }} />);
    await waitFor(() => expect(headerKeys(container)).toEqual(['amount', 'name', 'sourceValue-0']));
  });

  it('keeps fixed columns visible while allowing other columns to stay hidden', async () => {
    setRuntimeUser(runtimeUser());
    installFetch(() => jsonResponse({ data: { source: 'code', tableKey: 'quotes-table', value: null } }));
    render(
      <DataTable
        columns={[{ ...columns[0], hideable: false }, ...columns.slice(1)]}
        defaultHiddenColumnKeys={['amount', 'status']}
        preferenceKey="quotes-table"
        rowKey="id"
        rows={rows}
        toolbar={{ columnToggle: true }}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: '列设置' }));
    expect(screen.getByRole('checkbox', { name: '名称' })).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: '金额' })).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: '状态' })).not.toBeChecked();
  });

  it('restores the resolved system value immediately after deleting the personal value', async () => {
    setRuntimeUser(runtimeUser());
    const calls = installFetch((_input, init) => {
      if (init?.method === 'DELETE') {
        return jsonResponse({
          data: {
            source: 'system',
            tableKey: 'quotes-table',
            value: {
              columnOrder: ['amount', 'name', 'status', 'action'],
              sorts: [{ field: 'name', direction: 'desc' }]
            }
          }
        });
      }
      return jsonResponse({
        data: {
          source: 'personal',
          tableKey: 'quotes-table',
          value: {
            columnOrder: ['status', 'name', 'amount', 'action'],
            sorts: [{ field: 'amount', direction: 'desc' }]
          }
        }
      });
    });
    const { container } = render(<DataTable columns={columns} preferenceKey="quotes-table" rowKey="id" rows={rows} />);
    await waitFor(() => expect(headerKeys(container)[0]).toBe('status'));

    restoreDefaultLayout();

    await waitFor(() => expect(calls.some(([, init]) => init?.method === 'DELETE')).toBe(true));
    await waitFor(() => expect(headerKeys(container)).toEqual(['amount', 'name', 'status']));
    expect(rowTexts(container)[0]).toContain('报价 B');
  });

  it('does not let a deferred load overwrite a later restore action', async () => {
    setRuntimeUser(runtimeUser());
    const pendingLoad = deferred<Response>();
    const calls = installFetch((_input, init) =>
      init?.method === 'DELETE'
        ? jsonResponse({
            data: {
              source: 'system',
              tableKey: 'quotes-table',
              value: { columnOrder: ['amount', 'name', 'status', 'action'], sorts: [{ field: 'name', direction: 'desc' }] }
            }
          })
        : pendingLoad.promise
    );
    const { container } = render(<DataTable columns={columns} preferenceKey="quotes-table" rowKey="id" rows={rows} />);

    await waitFor(() => expect(calls).toHaveLength(1));
    restoreDefaultLayout();
    await waitFor(() => expect(headerKeys(container)).toEqual(['amount', 'name', 'status']));

    await act(async () => {
      pendingLoad.resolve(
        jsonResponse({
          data: {
            source: 'personal',
            tableKey: 'quotes-table',
            value: { columnOrder: ['status', 'name', 'amount', 'action'], sorts: [{ field: 'amount', direction: 'desc' }] }
          }
        })
      );
      await pendingLoad.promise;
    });
    await waitFor(() => expect(calls).toHaveLength(2));

    expect(headerKeys(container)).toEqual(['amount', 'name', 'status']);
    expect(rowTexts(container)[0]).toContain('报价 B');
  });

  it('does not let a deferred load overwrite state saved later', async () => {
    setRuntimeUser(runtimeUser());
    const pendingLoad = deferred<Response>();
    const calls = installFetch((_input, init) =>
      init?.method === 'PUT'
        ? jsonResponse({ data: { source: 'personal', tableKey: 'quotes-table', value: JSON.parse(String(init.body)) } })
        : pendingLoad.promise
    );
    const { container } = render(<DataTable columns={columns} preferenceKey="quotes-table" rowKey="id" rows={rows} />);

    await waitFor(() => expect(calls).toHaveLength(1));
    fireEvent.dragStart(screen.getByRole('button', { name: '移动状态列顺序' }));
    fireDragEnterWithoutCoordinates(screen.getByRole('button', { name: '移动名称列顺序' }));
    expect(headerKeys(container)[0]).toBe('status');
    fireEvent.click(screen.getByRole('button', { name: '保存我的布局' }));
    await waitFor(() => expect(calls).toHaveLength(2));

    await act(async () => {
      pendingLoad.resolve(
        jsonResponse({
          data: {
            source: 'personal',
            tableKey: 'quotes-table',
            value: { columnOrder: ['amount', 'name', 'status', 'action'], sorts: [{ field: 'amount', direction: 'desc' }] }
          }
        })
      );
      await pendingLoad.promise;
    });

    expect(headerKeys(container)[0]).toBe('status');
  });

  it('allows task tables to opt out of saved layouts without reading or writing preferences', async () => {
    setRuntimeUser(runtimeUser({ roleId: 'system_admin' }));
    const calls = installFetch(() => jsonResponse({ data: { source: 'code', tableKey: 'task-table', value: null } }));
    render(<DataTable columns={columns} preferenceKey="task-table" preferences={false} rowKey="id" rows={rows} />);
    expect(screen.getByText('报价 A')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '保存我的布局' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '恢复默认布局' })).not.toBeInTheDocument();
    await act(async () => { await Promise.resolve(); });
    expect(calls).toHaveLength(0);
  });

  it('offers restore to writers through the keyboard-accessible layout menu and limits system save to administrators', async () => {
    installFetch(() => jsonResponse({ data: { source: 'code', tableKey: 'quotes-table', value: null } }));
    setRuntimeUser(runtimeUser({ roleId: 'system_admin' }));
    const { rerender } = render(<DataTable columns={columns} preferenceKey="quotes-table" rowKey="id" rows={rows} />);

    const trigger = await screen.findByRole('button', { name: '布局更多操作' });
    expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
    expect(screen.getByRole('button', { name: '保存我的布局' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: '恢复默认布局' })).not.toBeInTheDocument();
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    expect(screen.getByRole('menu', { name: '布局更多操作' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: '恢复默认布局' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: '设为全员默认布局' })).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('menu', { name: '布局更多操作' }), { key: 'Escape' });
    await waitFor(() => expect(trigger).toHaveAttribute('aria-expanded', 'false'));

    setRuntimeUser(runtimeUser());
    rerender(<DataTable columns={columns} preferenceKey="quotes-table" rowKey="id" rows={rows} />);
    fireEvent.click(screen.getByRole('button', { name: '布局更多操作' }));
    expect(screen.getByRole('menuitem', { name: '恢复默认布局' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: '设为全员默认布局' })).not.toBeInTheDocument();

    setRuntimeUser(runtimeUser({ impersonation: { active: true, readOnly: true } }));
    rerender(<DataTable columns={columns} preferenceKey="quotes-table" rowKey="id" rows={rows} />);

    expect(screen.queryByRole('button', { name: '布局更多操作' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '保存我的布局' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '恢复默认布局' })).not.toBeInTheDocument();
  });

  it('keeps rows usable and emits a toast when preference loading fails', async () => {
    setRuntimeUser(runtimeUser());
    installFetch(() => jsonResponse({ error: { code: 'BROKEN', message: '失败' } }, 500));
    const { container } = render(<DataTable columns={columns} preferenceKey="quotes-table" rowKey="id" rows={rows} />);

    await waitFor(() => expect(getNotifications()).toContainEqual(expect.objectContaining({ tone: 'error' })));
    expect(screen.getByText('报价 A')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '金额' }));
    expect(rowTexts(container)[0]).toContain('报价 A');
  });

  it('preserves code column and sort defaults when the server resolves no preference', async () => {
    setRuntimeUser(runtimeUser());
    installFetch(() => jsonResponse({ data: { source: 'code', tableKey: 'quotes-table', value: null } }));
    const { container } = render(
      <DataTable
        columns={columns}
        defaultColumnOrder={['amount', 'name', 'status', 'action']}
        preferenceKey="quotes-table"
        rowKey="id"
        rows={rows}
        sort={{ field: 'amount', direction: 'desc' }}
      />
    );

    await waitFor(() => expect(screen.getByRole('button', { name: '保存我的布局' })).toBeInTheDocument());
    expect(headerKeys(container)).toEqual(['amount', 'name', 'status']);
    expect(rowTexts(container)[0]).toContain('报价 B');
  });

  it('restores the initial controlled column order when no system value exists', async () => {
    setRuntimeUser(runtimeUser());
    installFetch((_input, init) =>
      init?.method === 'DELETE'
        ? jsonResponse({ data: { source: 'code', tableKey: 'quotes-table', value: null } })
        : jsonResponse({
            data: {
              source: 'personal',
              tableKey: 'quotes-table',
              value: { columnOrder: ['status', 'name', 'amount', 'action'], sorts: [] }
            }
          })
    );

    function ControlledTable() {
      const [columnOrder, setColumnOrder] = useState(['amount', 'name', 'status', 'action']);
      return (
        <DataTable
          columns={columns}
          columnOrder={columnOrder}
          onColumnOrderChange={setColumnOrder}
          preferenceKey="quotes-table"
          rowKey="id"
          rows={rows}
        />
      );
    }

    const { container } = render(<ControlledTable />);
    await waitFor(() => expect(headerKeys(container)[0]).toBe('status'));
    restoreDefaultLayout();

    await waitFor(() => expect(headerKeys(container)).toEqual(['amount', 'name', 'status']));
  });

  it('derives a stable default key from route and row key', async () => {
    window.history.replaceState({}, '', '/products?view=list');
    setRuntimeUser(runtimeUser());
    const calls = installFetch(() => jsonResponse({ data: { source: 'code', tableKey: '/products:id', value: null } }));
    render(<DataTable columns={columns} rowKey="id" rows={rows} />);

    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.[0]).toBe('http://127.0.0.1:8787/api/table-preferences/%2Fproducts%3Aid');
    expect(deriveTablePreferenceKey('/products', 'id')).toBe('/products:id');
  });

  it('keeps a loaded preference when conditional columns appear and appends them in code order', async () => {
    window.history.replaceState({}, '', '/products');
    setRuntimeUser(runtimeUser());
    const calls = installFetch(() =>
      jsonResponse({
        data: {
          source: 'personal',
          tableKey: '/products:id',
          value: { columnOrder: ['status', 'name', 'action'], sorts: [] }
        }
      })
    );
    const initialColumns = columns.filter((column) => column.key !== 'amount');
    const { container, rerender } = render(<DataTable columns={initialColumns} rowKey="id" rows={rows} />);
    await waitFor(() => expect(headerKeys(container)).toEqual(['status', 'name']));

    rerender(<DataTable columns={columns} rowKey="id" rows={rows} />);

    expect(headerKeys(container)).toEqual(['status', 'name', 'amount']);
    await Promise.resolve();
    expect(calls).toHaveLength(1);
  });

  it('derives a new key when a mounted table is reused on another route', async () => {
    window.history.replaceState({}, '', '/products');
    setRuntimeUser(runtimeUser());
    const calls = installFetch((input) => jsonResponse({ data: { source: 'code', tableKey: decodeURIComponent(String(input).split('/').at(-1) ?? ''), value: null } }));
    const { rerender } = render(<DataTable columns={columns} rowKey="id" rows={rows} />);
    await waitFor(() => expect(calls).toHaveLength(1));

    window.history.replaceState({}, '', '/quotes');
    rerender(<DataTable columns={columns} rowKey="id" rows={rows} />);

    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls.map(([input]) => input)).toEqual([
      'http://127.0.0.1:8787/api/table-preferences/%2Fproducts%3Aid',
      'http://127.0.0.1:8787/api/table-preferences/%2Fquotes%3Aid'
    ]);
  });

  it('resets to keyed code defaults when the runtime user changes and resolves null', async () => {
    setRuntimeUser(runtimeUser({ id: 'U-01' }));
    let requestCount = 0;
    const calls = installFetch(() => {
      requestCount += 1;
      return requestCount === 1
        ? jsonResponse({
            data: {
              source: 'personal',
              tableKey: 'quotes-table',
              value: { columnOrder: ['status', 'name', 'amount', 'action'], sorts: [{ field: 'amount', direction: 'desc' }] }
            }
          })
        : jsonResponse({ data: { source: 'code', tableKey: 'quotes-table', value: null } });
    });
    const { container, rerender } = render(<DataTable columns={columns} preferenceKey="quotes-table" rowKey="id" rows={rows} />);
    await waitFor(() => expect(headerKeys(container)[0]).toBe('status'));
    expect(rowTexts(container)[0]).toContain('报价 B');

    setRuntimeUser(runtimeUser({ id: 'U-02' }));
    rerender(<DataTable columns={columns} preferenceKey="quotes-table" rowKey="id" rows={rows} />);

    await waitFor(() => expect(calls).toHaveLength(2));
    await waitFor(() => expect(headerKeys(container)).toEqual(['name', 'amount', 'status']));
    expect(rowTexts(container)[0]).toContain('报价 A');
  });

  it('resets to keyed code defaults when an in-place key switch load fails', async () => {
    setRuntimeUser(runtimeUser());
    const calls = installFetch((input) =>
      String(input).includes('first-table')
        ? jsonResponse({
            data: {
              source: 'personal',
              tableKey: 'first-table',
              value: { columnOrder: ['status', 'name', 'amount', 'action'], sorts: [{ field: 'amount', direction: 'desc' }] }
            }
          })
        : jsonResponse({ error: { code: 'BROKEN', message: '失败' } }, 500)
    );
    const { container, rerender } = render(<DataTable columns={columns} preferenceKey="first-table" rowKey="id" rows={rows} />);
    await waitFor(() => expect(headerKeys(container)[0]).toBe('status'));

    rerender(<DataTable columns={columns} preferenceKey="second-table" rowKey="id" rows={rows} />);

    await waitFor(() => expect(calls).toHaveLength(2));
    await waitFor(() => expect(getNotifications()).toContainEqual(expect.objectContaining({ tone: 'error' })));
    expect(headerKeys(container)).toEqual(['name', 'amount', 'status']);
    expect(rowTexts(container)[0]).toContain('报价 A');
  });

  it('skips preference requests and controls for no-permission tables', async () => {
    setRuntimeUser(runtimeUser());
    const calls = installFetch(() => jsonResponse({ data: { source: 'code', tableKey: 'quotes-table', value: null } }));

    render(<DataTable columns={columns} noPermission preferenceKey="quotes-table" requiredPermission="quote.view" rowKey="id" rows={rows} />);
    await Promise.resolve();

    expect(calls).toHaveLength(0);
    expect(screen.queryByRole('button', { name: '保存我的布局' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '恢复默认布局' })).not.toBeInTheDocument();
  });

  it('keeps preference controls available when an authenticated table is empty', async () => {
    setRuntimeUser(runtimeUser());
    installFetch(() => jsonResponse({ data: { source: 'code', tableKey: 'quotes-table', value: null } }));
    render(
      <DataTable
        columns={columns}
        emptyState={{ title: '暂无报价', description: '创建后会显示在这里。' }}
        preferenceKey="quotes-table"
        rowKey="id"
        rows={[]}
      />
    );

    expect(await screen.findByRole('button', { name: '保存我的布局' })).toBeInTheDocument();
    expect(screen.getByText('暂无报价')).toBeInTheDocument();
    expect(screen.getByText('创建后会显示在这里。')).toBeInTheDocument();
  });

  it('distinguishes a truly empty data set from an empty filtered result', () => {
    const emptyState = { title: '暂无报价', description: '创建后会显示在这里。' };
    const filters: Array<DataTableFilterDef<Record<string, unknown>>> = [{ key: 'status', label: '状态', type: 'select', options: [{ label: '生效', value: 'active' }] }];
    const { rerender } = render(<DataTable columns={columns} emptyState={emptyState} filters={filters} rowKey="id" rows={[]} />);

    expect(screen.getByText('暂无报价')).toBeInTheDocument();
    expect(screen.queryByText('无匹配数据')).not.toBeInTheDocument();

    rerender(<DataTable columns={columns} emptyState={emptyState} filterValue={{ status: 'active' }} filters={filters} rowKey="id" rows={[]} />);

    expect(screen.getByText('无匹配数据')).toBeInTheDocument();
    expect(screen.getByText('调整筛选条件后可查看其他记录。')).toBeInTheDocument();
  });

  it('stretches nested business action groups across the built-in row action menu', () => {
    const style = document.createElement('style');
    style.textContent = [
      readFileSync('src/design-system/styles.css', 'utf8'),
      readFileSync('src/features/core/CorePages.css', 'utf8')
    ].join('\n');
    document.head.append(style);

    try {
      const warehouseRows = [{ id: 'WH-01', name: '华东仓', action: '' }];
      const warehouseColumns: Array<Column<(typeof warehouseRows)[number]>> = [
        { key: 'name', title: '仓库' },
        {
          key: 'action',
          title: '操作',
          render: () => (
            <div className="core-page__row-actions">
              <button className="ds-button" type="button">查看产品</button>
              <button className="ds-button" type="button">编辑</button>
              <button className="ds-button ds-button--danger" type="button">归档</button>
            </div>
          )
        }
      ];

      render(<DataTable columns={warehouseColumns} onRowClick={() => undefined} rowKey="id" rows={warehouseRows} />);
      fireEvent.click(screen.getByText('华东仓').closest('tr') as HTMLTableRowElement);

      const menu = screen.getByRole('toolbar', { name: '行操作选单' });
      const actionGroup = menu.querySelector<HTMLElement>('.core-page__row-actions');
      const actionButtons = actionGroup?.querySelectorAll<HTMLButtonElement>('button');

      expect(actionGroup).not.toBeNull();
      expect(actionGroup?.parentElement).toHaveClass('ds-table-row-action-menu__content');
      expect(getComputedStyle(actionGroup?.parentElement as HTMLElement).display).toBe('grid');
      expect(getComputedStyle(actionGroup as HTMLElement).display).toBe('contents');
      expect(actionButtons).toHaveLength(3);
      expect(Array.from(actionButtons ?? [], (button) => getComputedStyle(button).width)).toEqual(['100%', '100%', '100%']);
    } finally {
      style.remove();
    }
  });

  it('prefers an explicit dialog row activation over the built-in action menu', () => {
    const onRowClick = vi.fn();
    const warehouseRows = [{ id: 'WH-01', name: '华东仓', actions: '' }];
    const warehouseColumns: Array<Column<(typeof warehouseRows)[number]>> = [
      { key: 'name', title: '仓库' },
      { key: 'actions', title: '操作', render: () => <button type="button">查看产品</button> }
    ];

    render(
      <DataTable
        columns={warehouseColumns}
        onRowClick={onRowClick}
        rowActivationHasPopup="dialog"
        rowKey="id"
        rows={warehouseRows}
      />
    );
    fireEvent.click(screen.getByText('华东仓').closest('tr') as HTMLTableRowElement);

    expect(onRowClick).toHaveBeenCalledWith(warehouseRows[0], expect.anything());
    expect(screen.queryByRole('toolbar', { name: '行操作选单' })).not.toBeInTheDocument();
  });

  it('runs a business action before closing the built-in row action menu', () => {
    vi.useFakeTimers();
    const onImportSettings = vi.fn();
    const warehouseRows = [{ id: 'WH-01', name: '华东仓', action: '' }];
    const warehouseColumns: Array<Column<(typeof warehouseRows)[number]>> = [
      { key: 'name', title: '仓库' },
      {
        key: 'action',
        title: '操作',
        render: () => (
          <div className="core-page__row-actions">
            <button onClick={onImportSettings} type="button">导入设置</button>
          </div>
        )
      }
    ];

    try {
      render(<DataTable columns={warehouseColumns} onRowClick={() => undefined} rowKey="id" rows={warehouseRows} />);
      fireEvent.click(screen.getByText('华东仓').closest('tr') as HTMLTableRowElement);
      fireEvent.click(screen.getByRole('button', { name: '导入设置' }));

      expect(onImportSettings).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('toolbar', { name: '行操作选单' })).toBeInTheDocument();

      act(() => vi.runAllTimers());
      expect(screen.queryByRole('toolbar', { name: '行操作选单' })).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not let an old action close a replacement row action menu', () => {
    vi.useFakeTimers();
    const warehouseRows = [
      { id: 'WH-01', name: '华东仓', action: '' },
      { id: 'WH-02', name: '华南仓', action: '' }
    ];
    const warehouseColumns: Array<Column<(typeof warehouseRows)[number]>> = [
      { key: 'name', title: '仓库' },
      {
        key: 'action',
        title: '操作',
        render: (row) => (
          <div className="core-page__row-actions">
            <button
              onClick={(event) => {
                event.stopPropagation();
                if (row.id === 'WH-01') {
                  fireEvent.click(screen.getByText('华南仓').closest('tr') as HTMLTableRowElement);
                }
              }}
              type="button"
            >
              操作{row.name}
            </button>
          </div>
        )
      }
    ];

    try {
      render(<DataTable columns={warehouseColumns} onRowClick={() => undefined} rowKey="id" rows={warehouseRows} />);
      fireEvent.click(screen.getByText('华东仓').closest('tr') as HTMLTableRowElement);
      fireEvent.click(screen.getByRole('button', { name: '操作华东仓' }));
      expect(screen.getByRole('button', { name: '操作华南仓' })).toBeInTheDocument();

      act(() => vi.runAllTimers());
      expect(screen.getByRole('button', { name: '操作华南仓' })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps row actions operable when the menu is opened from the keyboard', () => {
    vi.useFakeTimers();
    const onEdit = vi.fn();
    const warehouseRows = [{ id: 'WH-01', name: '华东仓', action: '' }];
    const warehouseColumns: Array<Column<(typeof warehouseRows)[number]>> = [
      { key: 'name', title: '仓库' },
      {
        key: 'action',
        title: '操作',
        render: () => <button onClick={onEdit} type="button">编辑</button>
      }
    ];

    try {
      render(<DataTable columns={warehouseColumns} onRowClick={() => undefined} rowKey="id" rows={warehouseRows} />);
      const row = screen.getByText('华东仓').closest('tr') as HTMLTableRowElement;
      fireEvent.keyDown(row, { key: 'Enter' });
      fireEvent.click(screen.getByRole('button', { name: '编辑' }));

      expect(onEdit).toHaveBeenCalledTimes(1);
      act(() => vi.runAllTimers());
      expect(screen.queryByRole('toolbar', { name: '行操作选单' })).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('DataTable overlay-contained layers', () => {
  function renderInDetailDrawer(children: ReactElement) {
    return render(<DetailDrawer onClose={() => undefined} open title="导入任务详情">{children}</DetailDrawer>);
  }

  it('closes row actions after their table scrolls or the viewport resizes', () => {
    const actionRows = [{ id: 'WH-01', name: '华东仓', action: '' }];
    const actionColumns: Array<Column<(typeof actionRows)[number]>> = [
      { key: 'name', title: '仓库' },
      { key: 'action', title: '操作', render: () => <button type="button">编辑</button> }
    ];
    const { container } = render(<DataTable columns={actionColumns} onRowClick={() => undefined} rowKey="id" rows={actionRows} />);
    const row = screen.getByText('华东仓').closest('tr') as HTMLTableRowElement;

    fireEvent.click(row);
    const menu = screen.getByRole('toolbar', { name: '行操作选单' });
    const action = within(menu).getByRole('button', { name: '编辑' });
    action.focus();
    fireEvent.scroll(menu);
    expect(menu).toBeInTheDocument();

    fireEvent.scroll(container.querySelector('.ds-table-wrap') as HTMLElement);
    expect(screen.queryByRole('toolbar', { name: '行操作选单' })).not.toBeInTheDocument();
    expect(row).toHaveFocus();

    fireEvent.click(row);
    const reopenedAction = within(screen.getByRole('toolbar', { name: '行操作选单' })).getByRole('button', { name: '编辑' });
    reopenedAction.focus();
    fireEvent.resize(window);
    expect(screen.queryByRole('toolbar', { name: '行操作选单' })).not.toBeInTheDocument();
    expect(row).toHaveFocus();
  });

  it('keeps built-in row actions inside their DetailDrawer surface', () => {
    const actionRows = [{ id: 'WH-01', name: '华东仓', action: '' }];
    const actionColumns: Array<Column<(typeof actionRows)[number]>> = [
      { key: 'name', title: '仓库' },
      { key: 'action', title: '操作', render: () => <button type="button">编辑</button> }
    ];
    const { unmount } = renderInDetailDrawer(<DataTable columns={actionColumns} onRowClick={() => undefined} rowKey="id" rows={actionRows} />);

    try {
      const drawerSurface = screen.getByRole('dialog', { name: '导入任务详情' });
      vi.spyOn(drawerSurface, 'getBoundingClientRect').mockReturnValue({ left: 40, top: 60 } as DOMRect);
      fireEvent.click(screen.getByText('华东仓').closest('tr') as HTMLTableRowElement, { clientX: 200, clientY: 100 });

      const menu = screen.getByRole('toolbar', { name: '行操作选单' });
      expect(menu.parentElement).toBe(drawerSurface);
      expect(menu).toHaveStyle({ left: '160px', position: 'absolute', top: '48px' });
    } finally {
      unmount();
    }
  });

});
