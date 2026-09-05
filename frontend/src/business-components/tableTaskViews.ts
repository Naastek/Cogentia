import type { DataTableBuiltInView } from '@ds';

/** Compose task layouts from the columns actually available to the current page. */
export function tableTaskView(columns: readonly { key: string }[], viewId: string, name: string, keys: readonly string[], filters: Record<string, unknown> = {}): DataTableBuiltInView {
  const available = new Set(columns.map((column) => column.key));
  const columnOrder = keys.filter((key) => available.has(key));
  const visible = new Set(columnOrder);
  return { viewId, name, filters, layout: {
    columnOrder,
    hiddenColumnKeys: columns.map((column) => column.key).filter((key) => !visible.has(key)),
    frozenColumns: columnOrder.slice(0, 1).map((key) => ({ key, side: 'left' as const })),
    sorts: []
  } };
}
