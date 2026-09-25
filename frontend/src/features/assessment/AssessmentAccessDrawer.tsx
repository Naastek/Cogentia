import { useEffect, useRef, useState } from 'react';
import { Button, ConfirmDialog, ContextNote, DataTable, DetailDrawer, ErrorState, FormField, Input, LoadingState, Select, StatusBadge, type Column } from '@ds';
import { getApiErrorMessage } from '../../api/errorGuidance';
import { beginAppOperation } from '../../app/feedbackAdapter';
import { getAssessmentBindings, saveAssessmentBinding, type AssessmentBinding, type AssessmentBindingAccount, type AssessmentBindingEmployee } from '../../api/services/assessment';

type Snapshot = { accounts: AssessmentBindingAccount[]; employees: AssessmentBindingEmployee[]; bindings: AssessmentBinding[] };
type Draft = { accountUserId: string; employeeId: string; active: boolean };
type AccessRow = AssessmentBindingAccount & Record<string, unknown> & { binding?: AssessmentBinding; scope: string };
const tableLabel = (employee: AssessmentBindingEmployee) => [employee.name, employee.employeeNo, employee.department, employee.position].filter(Boolean).join(' · ');
function scopeLabel(account: AssessmentBindingAccount, binding: AssessmentBinding | undefined, sourceExists: boolean) {
  if (!account.active) return '账号已停用';
  if (account.canViewAll) return '全员可见';
  if (binding && !binding.active) return '已停用';
  if (binding && !sourceExists) return '来源已失效';
  if (!account.canViewAssessment) return binding?.active ? '已匹配 · 待开放查看' : '未开放考核页面';
  if (!binding) return '未匹配';
  return '已匹配';
}

export function AssessmentAccessDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [snapshot, setSnapshot] = useState<Snapshot>({ accounts: [], employees: [], bindings: [] });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [tableQuery, setTableQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [saveError, setSaveError] = useState('');
  const [confirmation, setConfirmation] = useState({ title: '', description: '' });
  const [confirmSave, setConfirmSave] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [closeAll, setCloseAll] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true); setError(''); setEditorOpen(false); setDraft(null); setQuery(''); setFilter('all');
    getAssessmentBindings().then(response => { if (!cancelled) setSnapshot(response.data); })
      .catch(cause => { if (!cancelled) setError(getApiErrorMessage(cause, '无法读取员工匹配，请稍后重试。')); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [open, retry]);

  const rows: AccessRow[] = snapshot.accounts.map(account => {
    const binding = snapshot.bindings.find(item => item.accountUserId === account.id);
    return { ...account, binding, scope: scopeLabel(account, binding, snapshot.employees.some(item => item.id === binding?.employeeId)) };
  });
  const filteredRows = rows.filter(row => (filter === 'all' || row.scope === filter) && [row.name, row.id, row.binding?.employeeName, row.binding?.employeeNo].filter(Boolean).join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const account = snapshot.accounts.find(item => item.id === draft?.accountUserId);
  const existing = snapshot.bindings.find(item => item.accountUserId === draft?.accountUserId);
  const employee = snapshot.employees.find(item => item.id === draft?.employeeId);
  const dirty = editorOpen && !!draft && (draft.employeeId !== (existing?.employeeId ?? '') || draft.active !== (existing?.active ?? true));
  const mayEnable = !!account?.active && !account.canViewAll;
  const canSave = !!draft && dirty && !saving && (draft.active ? mayEnable && !!employee : !!existing && draft.employeeId === existing.employeeId);
  const options = snapshot.employees.filter(item => item.id === draft?.employeeId || tableLabel(item).toLowerCase().includes(tableQuery.trim().toLowerCase())).map(item => ({ value: item.id, label: tableLabel(item) }));
  if (draft && existing && !employee && draft.employeeId === existing.employeeId) options.unshift({ value: existing.employeeId, label: `${existing.employeeName} · 来源已失效` });

  function edit(row: AccessRow) {
    setDraft({ accountUserId: row.id, employeeId: row.binding?.employeeId ?? '', active: row.binding?.active ?? true });
    setEditorOpen(true); setTableQuery(''); setSaveError(''); setCloseAll(false);
  }
  function closeEditor(all = false) {
    if (savingRef.current) return;
    if (dirty) { setCloseAll(all); setConfirmDiscard(true); return; }
    setEditorOpen(false); if (all) onClose();
  }
  async function save() {
    if (!draft || !canSave || savingRef.current) return;
    savingRef.current = true; setSaving(true); setSaveError('');
    const operation = beginAppOperation('正在保存员工匹配…', { dedupeKey: 'assessment-binding-save' });
    try {
      const response = await saveAssessmentBinding({ ...draft, expectedBinding: existing ? { employeeId: existing.employeeId, active: existing.active } : null });
      setSnapshot(response.data); setEditorOpen(false); setConfirmSave(false);
      operation.update({ message: '考核员工匹配已保存。', tone: 'success' });
    } catch (cause) {
      const message = getApiErrorMessage(cause, '保存失败，请检查账号与考核员工后重试。');
      setSaveError(message); setConfirmSave(false);
      operation.update({ message, tone: 'error' });
    } finally { savingRef.current = false; setSaving(false); }
  }
  const columns: Column<AccessRow>[] = [
    { key: 'name', title: 'Cogentia 用户', minWidth: 180, render: row => <div className="assessment-access__identity"><strong>{row.name}</strong><span>用户编号：{row.id}</span></div> },
    { key: 'binding', title: '考核员工', minWidth: 180, render: row => row.canViewAll ? '全部员工 · 全部月份' : row.binding ? <div className="assessment-access__identity"><strong>{row.binding.employeeName}</strong><span>{row.binding.employeeNo || '员工编号未提供'} · 全部月份</span></div> : '尚未匹配' },
    { key: 'matching', title: '员工匹配', width: 140, frozen: 'right', hideable: false, sortable: false, render: row => row.canViewAll ? <span className="assessment-access__muted">无需匹配</span> : <Button variant="secondary" disabled={!row.active && !row.binding} disabledReason="账号或角色已停用，请先在用户或角色管理中启用" onClick={() => edit(row)} aria-label={`${row.binding ? '修改' : '匹配'} ${row.name} 的考核员工`}>{row.binding ? '修改匹配' : '匹配员工'}</Button> },
    { key: 'teamScope', title: '下属查看范围', minWidth: 160, render: row => row.canViewAll ? '全员 · 全部月份' : row.canViewAllReports ? '全部下属 · 含间接下属' : row.canViewDirectReports ? '直属下属 · 全部月份' : '未开放' },
    { key: 'scope', title: '访问状态', width: 140, render: row => <StatusBadge label={row.scope} status={row.scope === '全员可见' || row.scope === '已匹配' ? 'success' : row.scope === '未匹配' ? 'pending' : 'disabled'} /> },
  ];
  return <>
    <DetailDrawer open={open} onClose={() => closeEditor(true)} title="考核员工匹配" subtitle="将系统用户与已同步的考核员工对应，覆盖全部月份。" width="xl" footerActions={[{ key: 'close', label: '关闭', onClick: () => closeEditor(true), disabled: saving }]}>
      {loading ? <LoadingState label="正在读取员工匹配" skeleton={{ rows: 5, variant: 'detail' }} /> : error ? <ErrorState title="员工匹配加载失败" description={error} onRetry={() => setRetry(value => value + 1)} /> : <div className="assessment-access">
        <ContextNote title="可见范围">匹配后，用户按角色权限查看本人考核；下属范围沿用用户管理的汇报关系。全员查看账号无需匹配。</ContextNote>
        {snapshot.employees.length === 0 ? <ContextNote title="暂无可匹配的考核员工">请先在飞书集成中完成一次数据拉取，再回来匹配。员工不需要登录或绑定飞书。</ContextNote> : null}
        <div className="assessment-access__filters"><FormField label="搜索用户或考核员工"><Input type="search" aria-label="搜索用户或考核员工" placeholder="姓名、用户编号或员工编号" value={query} onChange={event => setQuery(event.target.value)} /></FormField><FormField label="访问状态"><Select ariaLabel="筛选访问状态" value={filter} onValueChange={setFilter} options={[{ value: 'all', label: `全部用户（${rows.length}）` }, ...['未匹配', '已匹配', '已匹配 · 待开放查看', '已停用', '来源已失效', '全员可见', '未开放考核页面', '账号已停用'].map(value => ({ value, label: `${value}（${rows.filter(row => row.scope === value).length}）` }))]} /></FormField></div>
        <DataTable<AccessRow> preferenceKey="assessment-access-assignments" rows={filteredRows} columns={columns} rowKey="id" density="compact" fit="fill" emptyState={{ title: rows.length ? '没有匹配的用户' : '暂无 Cogentia 用户', description: rows.length ? '请调整搜索内容或访问状态。' : '请先在用户管理中创建员工账号。' }} />
      </div>}
    </DetailDrawer>
    <DetailDrawer open={open && editorOpen} onClose={() => closeEditor()} title={existing ? '修改员工匹配' : '匹配考核员工'} subtitle="对应关系覆盖该人的全部月份" width="md" level={2} footerActions={[{ key: 'cancel', label: '取消', onClick: () => closeEditor(), disabled: saving }, { key: 'save', label: '保存匹配', variant: 'primary', disabled: !canSave, loading: saving, loadingLabel: '正在保存', onClick: () => { if (existing?.active && (!draft?.active || existing.employeeId !== draft.employeeId)) { setConfirmation({ title: draft?.active ? '确认更换考核员工' : '确认停用匹配', description: draft?.active ? `${account?.name} 将由「${existing?.employeeName}」改为查看「${employee?.name}」的考核文档，原员工的考核文档将不再通过此匹配可见。` : `停用后，${account?.name} 将无法查看此前匹配的考核文档；历史数据不会删除。` }); setConfirmSave(true); } else void save(); } }]}>
      {draft ? <div className="assessment-access">
        <div className="assessment-access__identity"><strong>{account?.name}</strong><span>用户编号：{account?.id}</span></div>
        {!mayEnable ? <ContextNote title="暂不可启用">该用户账号或角色暂未开放个人考核访问；已有匹配可以停用。请先在用户或角色管理中处理。</ContextNote> : null}
        {mayEnable && !account?.canViewAssessment ? <ContextNote title="待开放查看">可以保存人员对应关系；该用户仍需在角色管理中获得考核查看权限后才能查看。</ContextNote> : null}
        <FormField label="查找考核员工"><Input type="search" aria-label="查找考核员工" placeholder="姓名、员工编号、部门或职位" value={tableQuery} disabled={saving || !mayEnable} onChange={event => setTableQuery(event.target.value)} /></FormField>
        <FormField label="考核员工" required><Select ariaLabel="考核员工" placeholder="请选择该用户对应的考核员工" options={options} value={draft.employeeId} disabled={saving || !mayEnable} onValueChange={employeeId => setDraft({ ...draft, employeeId })} /></FormField>
        {!options.length ? <ContextNote title="没有匹配的考核员工">请调整搜索内容；如果尚未拉取该员工的数据，请先到飞书集成同步。</ContextNote> : null}
        <FormField label="匹配状态"><Select ariaLabel="匹配状态" value={draft.active ? 'active' : 'inactive'} disabled={saving} onValueChange={value => setDraft({ ...draft, active: value === 'active' })} options={[{ value: 'active', label: '启用', disabled: !mayEnable }, { value: 'inactive', label: '停用', disabled: !existing }]} /></FormField>
        <ContextNote title="人员对应关系">{draft.active ? employee ? `${account?.name} 对应 ${tableLabel(employee)}，包括已同步的历史月份及后续月份。` : '请选择考核员工；系统不会按姓名自动匹配。' : `${account?.name} 将不能通过此匹配查看考核文档，其上级也不再通过此绑定获得访问。其他授权及历史归档保留。`}</ContextNote>
        {saveError ? <ContextNote title="未能保存">{saveError}。所选内容已保留，可修正后再次保存。<Button variant="ghost" onClick={() => { setEditorOpen(false); setRetry(value => value + 1); }}>重新读取匹配</Button></ContextNote> : null}
      </div> : null}
    </DetailDrawer>
    <ConfirmDialog open={confirmSave} title={confirmation.title} description={confirmation.description} confirmText="确认保存" loading={saving} cancelDisabled={saving} onConfirm={() => void save()} onCancel={() => { if (!savingRef.current) setConfirmSave(false); }} />
    <ConfirmDialog open={confirmDiscard} title="放弃未保存的匹配？" description="当前修改尚未保存，原有访问范围不会改变。" confirmText="放弃修改" onConfirm={() => { setConfirmDiscard(false); setEditorOpen(false); if (closeAll) onClose(); }} onCancel={() => setConfirmDiscard(false)} />
  </>;
}
