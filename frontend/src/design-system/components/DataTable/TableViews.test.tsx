import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setRuntimeUser } from '../../../lib/permission';
import { DataTable } from './Component';
import { TablePreferenceProvider } from './TablePreferenceProvider';
import type { SavedTableView, TablePreferenceAdapter } from './TablePreferenceAdapter';
import { standardDataTableTaskViewIds, type Column } from './types';

const columns: Array<Column<{ id: string; name: string; amount: number }>> = [
  { key: 'name', title: '名称', sortable: true },
  { key: 'amount', title: '金额', sortable: true }
];
const rows = [{ id: '1', name: '甲', amount: 10 }];

afterEach(() => setRuntimeUser(undefined));

function savedView(overrides: Partial<SavedTableView> = {}): SavedTableView {
  return {
    viewId: 'view_daily', tableKey: 'products.main', scope: 'personal', name: '日常处理', version: 1, isDefault: false,
    layout: { columnOrder: ['name', 'amount'], hiddenColumnKeys: ['amount'], sorts: [{ field: 'name', direction: 'desc' }] },
    filters: { status: 'pending' },
    ...overrides
  };
}

function setup(view = savedView()) {
  const onFilterChange = vi.fn();
  const deleteView = vi.fn(async () => undefined);
  const setPreferredView = vi.fn(async (_tableKey: string, viewId: string | null) => ({
    views: [view],
    preferredViewId: viewId,
    preferredSource: viewId ? 'personal' as const : 'legacy' as const,
  }));
  const adapter: TablePreferenceAdapter = {
    load: async () => ({ columnOrder: ['amount', 'name'], sorts: [] }),
    reset: async () => null,
    save: async (_tableKey, value) => value,
    listViews: async () => ({ views: [view], preferredViewId: null, preferredSource: 'legacy' }),
    createView: async (_tableKey, input) => savedView({ name: input.name, scope: input.scope, layout: input.layout, filters: input.filters }),
    updateView: async (_tableKey, _viewId, input) => savedView({ version: input.version + 1, layout: input.layout ?? view.layout, filters: input.filters ?? view.filters }),
    deleteView,
    setPreferredView
  };
  setRuntimeUser({ id: 'U-1', name: '测试用户', label: '测试用户', roleId: 'operator', source: 'real', permissions: ['product.view'] });
  render(<TablePreferenceProvider adapter={adapter}><DataTable
    columns={columns}
    filterValue={{}}
    onFilterChange={onFilterChange}
    preferenceKey="products.main"
    rowKey="id"
    rows={rows}
    savedViews={{ builtInViews: [{ viewId: standardDataTableTaskViewIds.sourceTrace, name: '来源追溯', layout: { columnOrder: ['amount', 'name'], sorts: [] }, filters: { status: 'trace' } }] }}
  /></TablePreferenceProvider>);
  return { deleteView, onFilterChange, setPreferredView };
}

async function selectOption(selectLabel: string, optionName: string | RegExp) {
  const select = await screen.findByRole('combobox', { name: selectLabel });
  await waitFor(() => expect(select).toBeEnabled());
  fireEvent.click(select);
  fireEvent.click(await screen.findByRole('option', { name: optionName }));
}

describe('DataTable named views', () => {
  it('switches a saved view with its layout and allowlisted filters while retaining legacy default initially', async () => {
    const { onFilterChange } = setup();
    await screen.findByRole('combobox', { name: '选择表格视图' });

    expect(screen.getByRole('columnheader', { name: /金额/ })).toBeInTheDocument();
    await selectOption('选择表格视图', /日常处理/);

    await waitFor(() => expect(onFilterChange).toHaveBeenCalledWith({ status: 'pending' }));
    expect(screen.queryByRole('columnheader', { name: /金额/ })).not.toBeInTheDocument();
  });

  it('requires confirmation before deleting a personal saved view', async () => {
    const { deleteView } = setup();
    await selectOption('选择表格视图', /日常处理/);
    fireEvent.click(screen.getByRole('button', { name: '视图更多操作' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: '删除个人视图' }));

    expect(screen.getByRole('dialog', { name: '确认删除个人视图？' })).toBeInTheDocument();
    expect(deleteView).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '删除视图' }));
    await waitFor(() => expect(deleteView).toHaveBeenCalledWith('products.main', 'view_daily', 1));
  });

  it('lets the user explicitly choose a built-in preset as their personal default', async () => {
    const { setPreferredView } = setup();
    await selectOption('选择表格视图', /来源追溯/);
    fireEvent.click(screen.getByRole('button', { name: '视图更多操作' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: '设为我的首选视图' }));

    await waitFor(() => expect(setPreferredView).toHaveBeenCalledWith('products.main', standardDataTableTaskViewIds.sourceTrace));
  });

  it('keeps the legacy layout and disables named-view controls for a malformed list response', async () => {
    const adapter: TablePreferenceAdapter = {
      load: async () => ({ columnOrder: ['amount', 'name'], sorts: [] }),
      reset: async () => null,
      save: async (_tableKey, value) => value,
      listViews: async () => [] as unknown as Awaited<ReturnType<NonNullable<TablePreferenceAdapter['listViews']>>>
    };
    setRuntimeUser({ id: 'U-1', name: '测试用户', label: '测试用户', roleId: 'operator', source: 'real', permissions: ['product.view'] });
    render(<TablePreferenceProvider adapter={adapter}><DataTable columns={columns} preferenceKey="products.main" rowKey="id" rows={rows} savedViews={{ builtInViews: [] }} /></TablePreferenceProvider>);

    await waitFor(() => expect(screen.queryByRole('combobox', { name: '选择表格视图' })).not.toBeInTheDocument());
    expect(screen.getAllByRole('columnheader').map((header) => header.textContent)).toEqual(expect.arrayContaining([expect.stringMatching(/金额/), expect.stringMatching(/名称/)]));
  });
});
