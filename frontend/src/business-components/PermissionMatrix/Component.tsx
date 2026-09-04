import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import { Button, Input, SegmentedControl, Switch, Tabs } from '@ds';
import type { AccessCapability, AccessLevel, PermissionMatrixProps } from './types';

const reconciliationIds = new Set([
  'reconciliation', 'reconciliationSource', 'reconciliationAmounts',
  'reconciliationEdit', 'reconciliationSettings', 'reconciliationExport'
]);
const reconciliationViewIds = new Set(['reconciliation', 'reconciliationSource', 'reconciliationAmounts']);

function currentLevel(capability: AccessCapability, profile: PermissionMatrixProps['profile']) {
  const level = profile[capability.id];
  return capability.levels.includes(level ?? 'none') ? level ?? 'none' : 'none';
}

function levelSummary(level: AccessLevel | 'custom') {
  if (level === 'read') return '仅查看';
  if (level === 'manage') return '全部权限';
  if (level === 'custom') return '自定义权限';
  return '无权限';
}

function Accordion({ children, defaultExpanded = false, description, label, name, summary }: {
  children: ReactNode;
  defaultExpanded?: boolean;
  description: string;
  label: string;
  name: string;
  summary: string;
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const panelId = useId();
  return (
    <article className="bc-permission-matrix__accordion">
      <button aria-controls={panelId} aria-expanded={expanded} className="bc-permission-matrix__accordion-trigger" onClick={() => setExpanded((current) => !current)} type="button">
        <span className="bc-permission-matrix__accordion-summary"><strong>{label}</strong><span className="bc-permission-matrix__accordion-status">{summary}</span></span>
        <ChevronDown aria-hidden="true" className="bc-permission-matrix__accordion-icon" size={18} />
      </button>
      <div aria-label={`${name}权限详情`} className="bc-permission-matrix__accordion-panel" hidden={!expanded} id={panelId}>
        {description ? <p className="bc-permission-matrix__capability-description">{description}</p> : null}
        {children}
      </div>
    </article>
  );
}

function CapabilityDetail({ capability, loading, onChange, profile, readonly }: {
  capability: AccessCapability;
  loading: boolean;
  onChange?: PermissionMatrixProps['onChange'];
  profile: PermissionMatrixProps['profile'];
  readonly: boolean;
}) {
  const level = currentLevel(capability, profile);
  const viewLabel = /金额|成本|价格|利润|提成|投流|支付/.test(`${capability.label} ${capability.description}`) ? '查看内容' : '页面访问';
  if (!capability.levels.includes('manage')) {
    return <SegmentedControl ariaLabel={`${capability.label}查看权限`} disabled={readonly} loading={loading}
      onValueChange={(value) => onChange?.(capability.id, value as AccessLevel)}
      options={[{ label: '未开放', value: 'none' }, { label: '允许查看', value: 'read' }]} value={level} />;
  }
  return (
    <div className="bc-permission-matrix__capability-controls">
      <Switch checked={level !== 'none'} disabled={readonly} label={viewLabel} loading={loading}
        onCheckedChange={(checked) => onChange?.(capability.id, checked ? 'read' : 'none')} />
      <Switch checked={level === 'manage'} disabled={readonly} label="允许管理" loading={loading}
        onCheckedChange={(checked) => onChange?.(capability.id, checked ? 'manage' : 'read')} />
    </div>
  );
}

function ReconciliationDetail({ capabilities, loading, onChange, profile, readonly }: {
  capabilities: AccessCapability[];
  loading: boolean;
  onChange?: PermissionMatrixProps['onChange'];
  profile: PermissionMatrixProps['profile'];
  readonly: boolean;
}) {
  const pageLevel = useMemo(() => {
    if (capabilities.every((capability) => currentLevel(capability, profile) === 'none')) return 'none';
    if (capabilities.every((capability) => currentLevel(capability, profile) === 'read')) return 'read';
    const fullAccess = capabilities.every((capability) => currentLevel(capability, profile) === (capability.levels.includes('manage') ? 'manage' : 'read'));
    return fullAccess ? 'manage' : 'custom';
  }, [capabilities, profile]);
  const setPageLevel = (nextLevel: string) => {
    if (nextLevel !== 'none' && nextLevel !== 'read' && nextLevel !== 'manage') return;
    capabilities.forEach((capability) => {
      const supportsManage = capability.levels.includes('manage');
      const nextCapabilityLevel: AccessLevel = nextLevel === 'manage' ? (supportsManage ? 'manage' : 'read') : nextLevel;
      onChange?.(capability.id, nextCapabilityLevel);
    });
  };
  const viewRows = capabilities.filter((capability) => reconciliationViewIds.has(capability.id));
  const actionRows = capabilities.filter((capability) => !reconciliationViewIds.has(capability.id));
  const rowLabel = (capability: AccessCapability) => capability.label.replace('月度出库对账 · ', '');
  const enabledCount = capabilities.filter((capability) => currentLevel(capability, profile) === (reconciliationViewIds.has(capability.id) ? 'read' : 'manage')).length;
  const pageStatus = pageLevel === 'manage' ? '全部权限（6/6）' : `${levelSummary(pageLevel)}（${enabledCount}/6）`;

  return (
    <div className="bc-permission-matrix__reconciliation-detail">
      <div className="bc-permission-matrix__page-preset">
        <div><strong>整页预设</strong><span>可一键设置全部六项权限。</span></div>
        <div className="bc-permission-matrix__page-preset-control">
          <SegmentedControl ariaLabel="月度出库对账整页权限" disabled={readonly} loading={loading} onValueChange={setPageLevel}
            options={[{ label: '无权限', value: 'none' }, { label: '仅查看', value: 'read' }, { label: '全部权限', value: 'manage' }]} value={pageLevel} />
          <span className="bc-permission-matrix__page-status">当前：{pageStatus}</span>
        </div>
      </div>
      <div className="bc-permission-matrix__permission-columns">
        <section aria-label="查看内容" className="bc-permission-matrix__permission-section">
          <h4>查看内容</h4>
          {viewRows.map((capability) => <div className="bc-permission-matrix__permission-row" key={capability.id}>
            <Switch checked={currentLevel(capability, profile) === 'read'} disabled={readonly} label={rowLabel(capability)} loading={loading}
              onCheckedChange={(checked) => onChange?.(capability.id, checked ? 'read' : 'none')} />
          </div>)}
        </section>
        <section aria-label="执行操作" className="bc-permission-matrix__permission-section">
          <h4>执行操作</h4>
          {actionRows.map((capability) => <div className="bc-permission-matrix__permission-row" key={capability.id}>
            <Switch checked={currentLevel(capability, profile) === 'manage'} disabled={readonly} label={rowLabel(capability)} loading={loading}
              onCheckedChange={(checked) => onChange?.(capability.id, checked ? 'manage' : 'read')} />
          </div>)}
        </section>
      </div>
      <p className="bc-permission-matrix__reconciliation-note">原表字段中的金额、成本、价格和利润仍按对应字段权限保护。</p>
    </div>
  );
}

export function PermissionMatrix({ capabilities, profile, readonly = false, loading = false, onChange }: PermissionMatrixProps) {
  const [query, setQuery] = useState('');
  const groups = useMemo(() => Array.from(capabilities.reduce((result, capability) => {
    const current = result.get(capability.group) ?? [];
    current.push(capability);
    result.set(capability.group, current);
    return result;
  }, new Map<string, AccessCapability[]>())), [capabilities]);
  const [activeGroup, setActiveGroup] = useState(() => groups.find(([group]) => group === '销售运营')?.[0] ?? groups[0]?.[0] ?? '');
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const filteredGroups = useMemo(() => groups.flatMap(([group, rows]) => {
    const groupMatches = group.toLocaleLowerCase().includes(normalizedQuery);
    const initialMatches = !normalizedQuery || groupMatches ? rows : rows.filter((row) => `${row.label} ${row.description}`.toLocaleLowerCase().includes(normalizedQuery));
    const matchesReconciliation = initialMatches.some((row) => reconciliationIds.has(row.id));
    const matchedRows = matchesReconciliation ? rows.filter((row) => reconciliationIds.has(row.id) || initialMatches.includes(row)) : initialMatches;
    return matchedRows.length ? [[group, matchedRows] as const] : [];
  }), [groups, normalizedQuery]);
  const visibleGroup = filteredGroups.find(([group]) => group === activeGroup)?.[0] ?? filteredGroups[0]?.[0] ?? '';

  useEffect(() => {
    if (visibleGroup && visibleGroup !== activeGroup) setActiveGroup(visibleGroup);
  }, [activeGroup, visibleGroup]);

  const visibleRows = filteredGroups.find(([group]) => group === visibleGroup)?.[1] ?? [];
  const reconciliationRows = visibleRows.filter((capability) => reconciliationIds.has(capability.id));
  const firstReconciliationIndex = visibleRows.findIndex((capability) => reconciliationIds.has(capability.id));

  return (
    <div className="bc-permission-matrix">
      <div className="bc-permission-matrix__toolbar">
        <Input aria-label="搜索业务权限" leadingAdornment={<Search size={16} />} onChange={(event) => setQuery(event.target.value)}
          placeholder="搜索页面、能力或权限说明" type="search" value={query} />
      </div>
      {filteredGroups.length ? <>
        <Tabs active={visibleGroup} items={filteredGroups.map(([group, rows]) => ({ count: normalizedQuery ? rows.length : undefined, key: group, label: group }))} onChange={setActiveGroup} />
        <div className="bc-permission-matrix__rows">
          {visibleRows.map((capability, index) => {
            if (reconciliationIds.has(capability.id)) {
              if (index !== firstReconciliationIndex) return null;
              const pageLevel = reconciliationRows.every((row) => currentLevel(row, profile) === 'none') ? 'none'
                : reconciliationRows.every((row) => currentLevel(row, profile) === 'read') ? 'read'
                  : reconciliationRows.every((row) => currentLevel(row, profile) === (row.levels.includes('manage') ? 'manage' : 'read')) ? 'manage' : 'custom';
              const enabledCount = reconciliationRows.filter((row) => currentLevel(row, profile) === (reconciliationViewIds.has(row.id) ? 'read' : 'manage')).length;
              const summary = pageLevel === 'manage' ? '全部权限（6/6）' : `${levelSummary(pageLevel)}（${enabledCount}/6）`;
              return <Accordion defaultExpanded description="" key="reconciliation" label="月度出库对账" name="月度出库对账" summary={summary}>
                <ReconciliationDetail capabilities={reconciliationRows} loading={loading} onChange={onChange} profile={profile} readonly={readonly} />
              </Accordion>;
            }
            return <Accordion description={capability.description} key={capability.id} label={capability.label} name={capability.label} summary={levelSummary(currentLevel(capability, profile))}>
              <CapabilityDetail capability={capability} loading={loading} onChange={onChange} profile={profile} readonly={readonly} />
            </Accordion>;
          })}
        </div>
      </> : <div className="bc-permission-matrix__empty" role="status"><span>没有匹配的业务权限。</span><Button onClick={() => setQuery('')} type="button" variant="ghost">清空搜索</Button></div>}
    </div>
  );
}
