import { useEffect, useMemo, useRef, useState } from 'react';
import { getRuntimeUser } from '@lib/permission';
import { notification } from '../../overlays';
import type { DataTableBuiltInView, DataTableFilterValue, DataTableSavedViewsConfig } from './types';
import { useTablePreferenceAdapter, type SavedTableView, type SavedTableViewScope, type TablePreferenceValue } from './TablePreferenceAdapter';

export type SelectableTableView =
  | (DataTableBuiltInView & { kind: 'built-in' })
  | (SavedTableView & { kind: 'saved' });

interface UseTableViewsOptions {
  applyLayout: (layout: TablePreferenceValue) => void;
  baseLayoutLoaded: boolean;
  currentFilters: DataTableFilterValue;
  onApplyFilters: (filters: DataTableFilterValue) => void;
  savedViews?: DataTableSavedViewsConfig;
  snapshotLayout: () => TablePreferenceValue;
  tableKey: string;
}

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message.trim() && error.message.length <= 120 ? error.message : fallback;
}

function isSavedViewList(value: unknown): value is { views: SavedTableView[]; preferredViewId: string | null } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const list = value as Record<string, unknown>;
  if (!Array.isArray(list.views) || (list.preferredViewId !== null && typeof list.preferredViewId !== 'string')) return false;
  return list.views.every((candidate) => {
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return false;
    const view = candidate as Record<string, unknown>;
    return typeof view.viewId === 'string' && typeof view.tableKey === 'string' && typeof view.name === 'string'
      && (view.scope === 'personal' || view.scope === 'role' || view.scope === 'system')
      && Number.isInteger(view.version) && view.version as number > 0
      && view.layout !== null && typeof view.layout === 'object' && !Array.isArray(view.layout)
      && view.filters !== null && typeof view.filters === 'object' && !Array.isArray(view.filters);
  });
}

export function useTableViews(options: UseTableViewsOptions) {
  const adapter = useTablePreferenceAdapter();
  const runtimeUser = getRuntimeUser();
  const enabled = Boolean(options.savedViews && adapter?.listViews && runtimeUser?.id);
  const canWrite = Boolean(enabled && adapter?.createView && adapter.updateView && adapter.deleteView && adapter.setPreferredView && !runtimeUser?.impersonation?.readOnly);
  const [saved, setSaved] = useState<SavedTableView[]>([]);
  const [preferredViewId, setPreferredViewId] = useState<string | null>(null);
  const [selectedViewId, setSelectedViewId] = useState('');
  const [pending, setPending] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const generationRef = useRef(0);
  const appliedDefaultRef = useRef('');
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const builtIn = useMemo(() => (options.savedViews?.builtInViews ?? []).map((view) => ({ ...view, kind: 'built-in' as const })), [options.savedViews?.builtInViews]);
  const views = useMemo<SelectableTableView[]>(() => [...builtIn, ...saved.map((view) => ({ ...view, kind: 'saved' as const }))], [builtIn, saved]);
  const selectedView = views.find((view) => view.viewId === selectedViewId);
  const canShareRole = Boolean(runtimeUser?.roleId === 'system_admin' || runtimeUser?.permissions.includes('role.manage'));
  const canShareSystem = runtimeUser?.roleId === 'system_admin';

  function apply(view: SelectableTableView) {
    optionsRef.current.applyLayout(view.layout);
    optionsRef.current.onApplyFilters({ ...(view.filters ?? {}) });
    setSelectedViewId(view.viewId);
  }

  useEffect(() => {
    const generation = generationRef.current + 1;
    generationRef.current = generation;
    setSaved([]);
    setPreferredViewId(null);
    setSelectedViewId('');
    setLoaded(false);
    setLoadFailed(false);
    appliedDefaultRef.current = '';
    if (!enabled || !adapter?.listViews) {
      setLoaded(true);
      return undefined;
    }
    void adapter.listViews(options.tableKey).then((result) => {
      if (generationRef.current !== generation) return;
      if (!isSavedViewList(result)) throw new Error('INVALID_TABLE_VIEW_RESPONSE');
      setSaved(result.views);
      setPreferredViewId(result.preferredViewId);
      setLoaded(true);
    }).catch(() => {
      if (generationRef.current !== generation) return;
      setLoaded(true);
      setLoadFailed(true);
      notification.error('具名视图加载失败，已保留当前表格布局。');
    });
    return () => { generationRef.current += 1; };
  }, [adapter, enabled, options.tableKey, runtimeUser?.id]);

  useEffect(() => {
    if (!loaded || !options.baseLayoutLoaded || !preferredViewId) return;
    const context = `${runtimeUser?.id ?? ''}:${options.tableKey}:${preferredViewId}`;
    if (appliedDefaultRef.current === context) return;
    const preferred = [...builtIn, ...saved.map((view) => ({ ...view, kind: 'saved' as const }))].find((view) => view.viewId === preferredViewId);
    if (!preferred) return;
    appliedDefaultRef.current = context;
    apply(preferred);
  }, [builtIn, loaded, options.baseLayoutLoaded, options.tableKey, preferredViewId, runtimeUser?.id, saved]);

  async function create(name: string, scope: SavedTableViewScope, makeDefault: boolean) {
    if (!canWrite || !adapter?.createView || pending) return;
    setPending(true);
    try {
      const created = await adapter.createView(options.tableKey, {
        name,
        scope,
        ...(scope === 'role' ? { ownerId: runtimeUser?.roleId } : {}),
        layout: optionsRef.current.snapshotLayout(),
        filters: optionsRef.current.currentFilters,
        isDefault: false
      });
      setSaved((current) => [...current, created]);
      setSelectedViewId(created.viewId);
      if (makeDefault && adapter.setPreferredView) {
        const result = await adapter.setPreferredView(options.tableKey, created.viewId);
        setPreferredViewId(result.preferredViewId);
      }
      notification.success('视图已保存。');
    } catch (error) {
      notification.error(errorMessage(error, '保存视图失败，请稍后重试。'));
      throw error;
    } finally {
      setPending(false);
    }
  }

  async function updateSelected() {
    if (!canWrite || !adapter?.updateView || selectedView?.kind !== 'saved' || pending) return;
    setPending(true);
    try {
      const updated = await adapter.updateView(options.tableKey, selectedView.viewId, {
        version: selectedView.version,
        layout: optionsRef.current.snapshotLayout(),
        filters: optionsRef.current.currentFilters
      });
      setSaved((current) => current.map((view) => view.viewId === updated.viewId ? updated : view));
      notification.success('视图已更新。');
    } catch (error) {
      notification.error(errorMessage(error, '更新视图失败，请刷新后重试。'));
    } finally {
      setPending(false);
    }
  }

  async function deleteSelected() {
    if (!canWrite || !adapter?.deleteView || selectedView?.kind !== 'saved' || selectedView.scope !== 'personal' || pending) return false;
    setPending(true);
    try {
      await adapter.deleteView(options.tableKey, selectedView.viewId, selectedView.version);
      setSaved((current) => current.filter((view) => view.viewId !== selectedView.viewId));
      if (preferredViewId === selectedView.viewId) setPreferredViewId(null);
      setSelectedViewId('');
      notification.success('个人视图已删除。');
      return true;
    } catch (error) {
      notification.error(errorMessage(error, '删除视图失败，请刷新后重试。'));
      return false;
    } finally {
      setPending(false);
    }
  }

  async function setPreferred() {
    if (!canWrite || !adapter?.setPreferredView || !selectedView || pending) return;
    setPending(true);
    try {
      const result = await adapter.setPreferredView(options.tableKey, selectedView.viewId);
      setPreferredViewId(result.preferredViewId);
      notification.success('已设为你的首选视图。');
    } catch (error) {
      notification.error(errorMessage(error, '设置首选视图失败，请稍后重试。'));
    } finally {
      setPending(false);
    }
  }

  return {
    apply,
    canWrite: canWrite && !loadFailed,
    canShareRole,
    canShareSystem,
    create,
    deleteSelected,
    enabled: enabled && !loadFailed,
    loaded,
    pending,
    preferredViewId,
    ready: loaded && options.baseLayoutLoaded,
    selectedView,
    selectedViewId,
    setPreferred,
    setSelectedViewId,
    updateSelected,
    views
  };
}
