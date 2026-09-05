import { useId, useState } from 'react';
import { BookmarkPlus, Ellipsis } from 'lucide-react';
import { Button, Checkbox, Input, Select } from '../../primitives';
import { DropdownMenu, Popover } from '../../overlays';
import { ConfirmDialog } from '../ConfirmDialog';
import type { SavedTableViewScope } from './TablePreferenceAdapter';
import type { SelectableTableView } from './useTableViews';

interface SavedViewControlsProps {
  apply: (view: SelectableTableView) => void;
  canShareRole: boolean;
  canShareSystem: boolean;
  canWrite: boolean;
  create: (name: string, scope: SavedTableViewScope, makeDefault: boolean) => Promise<void>;
  deleteSelected: () => Promise<boolean>;
  pending: boolean;
  preferredViewId: string | null;
  ready: boolean;
  selectedView?: SelectableTableView;
  selectedViewId: string;
  setSelectedViewId: (viewId: string) => void;
  setPreferred: () => Promise<void>;
  updateSelected: () => Promise<void>;
  views: SelectableTableView[];
}

function scopeLabel(view: SelectableTableView) {
  if (view.kind === 'built-in') return '内置';
  if (view.scope === 'personal') return '我的';
  if (view.scope === 'role') return '角色';
  return '系统';
}

export function SavedViewControls(props: SavedViewControlsProps) {
  const [saveOpen, setSaveOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [name, setName] = useState('');
  const [scope, setScope] = useState<SavedTableViewScope>('personal');
  const [makeDefault, setMakeDefault] = useState(false);
  const makeDefaultId = useId();
  const editableSelected = props.selectedView?.kind === 'saved' && (props.selectedView.scope === 'personal' || props.selectedView.scope === 'role' && props.canShareRole || props.selectedView.scope === 'system' && props.canShareSystem);
  const deletableSelected = props.selectedView?.kind === 'saved' && props.selectedView.scope === 'personal';
  const scopeOptions = [
    { value: 'personal', label: '仅自己' },
    ...(props.canShareRole ? [{ value: 'role', label: '当前角色' }] : []),
    ...(props.canShareSystem ? [{ value: 'system', label: '全员系统视图' }] : [])
  ];

  async function save() {
    const resolvedName = name.trim();
    if (!resolvedName) return;
    try {
      await props.create(resolvedName, scope, makeDefault);
      setName('');
      setMakeDefault(false);
      setScope('personal');
      setSaveOpen(false);
    } catch {
      // The hook owns the user-facing error and keeps the form open for retry.
    }
  }

  return <div className="ds-table-saved-views" aria-label="表格视图">
    <Select
      ariaLabel="选择表格视图"
      disabled={!props.ready}
      onValueChange={(viewId) => {
        const view = props.views.find((candidate) => candidate.viewId === viewId);
        if (view) props.apply(view);
        else props.setSelectedViewId('');
      }}
      options={[
        { value: '', label: '当前布局' },
        ...props.views.map((view) => ({ value: view.viewId, label: `${view.name} · ${scopeLabel(view)}${props.preferredViewId === view.viewId ? ' · 首选' : ''}` }))
      ]}
      value={props.selectedViewId}
    />
    {props.canWrite ? <Popover
      ariaLabel="保存表格视图"
      contentClassName="ds-table-saved-views__save"
      onOpenChange={setSaveOpen}
      open={saveOpen}
      placement="bottom-end"
      trigger={<Button disabled={!props.ready} leadingIcon={<BookmarkPlus aria-hidden size={16} />} variant="secondary">保存视图</Button>}
    >
      <strong>保存当前视图</strong>
      <Input aria-label="视图名称" maxLength={60} onChange={(event) => setName(event.target.value)} placeholder="例如：日常处理" value={name} />
      {scopeOptions.length > 1 ? <Select ariaLabel="视图共享范围" onValueChange={(value) => setScope(value as SavedTableViewScope)} options={scopeOptions} value={scope} /> : null}
      <Checkbox checked={makeDefault} id={makeDefaultId} label="同时设为我的首选视图" onChange={(event) => setMakeDefault(event.target.checked)} />
      <div className="ds-table-saved-views__save-actions">
        <Button onClick={() => setSaveOpen(false)} variant="ghost">取消</Button>
        <Button disabled={!name.trim()} loading={props.pending} loadingLabel="正在保存" onClick={() => void save()} variant="primary">保存</Button>
      </div>
    </Popover> : null}
    {props.canWrite && props.selectedView ? <DropdownMenu
      ariaLabel="视图更多操作"
      contentClassName="ds-table-column-settings__menu"
      onOpenChange={setMenuOpen}
      open={menuOpen}
      trigger={<Button aria-label="视图更多操作" leadingIcon={<Ellipsis aria-hidden size={16} />} variant="ghost" />}
    >
      <button disabled={props.pending || props.preferredViewId === props.selectedView.viewId} onClick={() => { setMenuOpen(false); void props.setPreferred(); }} role="menuitem" type="button">设为我的首选视图</button>
      {editableSelected ? <button disabled={props.pending} onClick={() => { setMenuOpen(false); void props.updateSelected(); }} role="menuitem" type="button">用当前设置更新</button> : null}
      {deletableSelected ? <button onClick={() => { setMenuOpen(false); setDeleteOpen(true); }} role="menuitem" type="button">删除个人视图</button> : null}
    </DropdownMenu> : null}
    <ConfirmDialog
      confirmText="删除视图"
      description={props.selectedView ? `删除「${props.selectedView.name}」后无法恢复，表格数据不会受影响。` : undefined}
      loading={props.pending}
      onCancel={() => setDeleteOpen(false)}
      onConfirm={() => { void props.deleteSelected().then((deleted) => { if (deleted) setDeleteOpen(false); }); }}
      open={deleteOpen}
      risk="danger"
      title="确认删除个人视图？"
    />
  </div>;
}
