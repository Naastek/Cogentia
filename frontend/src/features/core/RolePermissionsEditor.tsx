import { useMemo, useState } from 'react';
import { Button, Checkbox, FeedbackNotice, Input, Select, Tabs } from '@ds';
import { routeDefinitions } from '../../app/routes';
import type { PermissionDto } from '../../api/types';
import './RolePermissionsEditor.css';

export interface RolePermissionsEditorValue {
  permissions: string[];
  visiblePages: string[] | null;
}

export type RolePermissionDraft = RolePermissionsEditorValue;

export interface RolePermissionTemplate {
  id: string;
  label: string;
  description: string;
  permissions: string[];
}

export interface RolePermissionsEditorProps {
  permissions: PermissionDto[];
  templates: RolePermissionTemplate[];
  roleId: string;
  value: RolePermissionsEditorValue;
  onChange: (value: RolePermissionsEditorValue) => void;
  readonly: boolean;
  loading: boolean;
  canGrant: (permission: string) => boolean;
}

type EditorTab = 'business' | 'sensitive' | 'pages';

const SENSITIVE_PERMISSION_IDS = new Set(['sales.view']);
const SENSITIVE_PERMISSION_SUFFIX = '.field.view';
const IMMUTABLE_ROLE_IDS = new Set(['system_admin']);
const LEGACY_PAGE_KEY_NORMALIZATIONS: Record<string, string> = {
  'integration.api-keys': 'integration.external-api',
  'inventory.sales-shops': 'sales.sales-shops',
  'inventory.outbound-import': 'sales.sales-volume',
  'inventory.outbound-dashboard': 'sales.sales-volume',
  'sales.sales-dashboard': 'sales.sales-volume'
};

function unique(values: string[]) {
  return [...new Set(values)];
}

function isSensitivePermission(permission: string) {
  return permission.endsWith(SENSITIVE_PERMISSION_SUFFIX) || SENSITIVE_PERMISSION_IDS.has(permission);
}

function pageKey(route: (typeof routeDefinitions)[number]) {
  return route.visibilityPageKey ?? `${route.centerId}.${route.pageId}`;
}

function closureFor(permissionId: string, permissionsById: Map<string, PermissionDto>) {
  const closure = new Set<string>();
  const unresolved = new Set<string>();

  function visit(id: string) {
    if (closure.has(id)) return;
    closure.add(id);
    const permission = permissionsById.get(id);
    if (!permission) {
      unresolved.add(id);
      return;
    }
    permission.dependencies?.forEach(visit);
  }

  visit(permissionId);
  return { closure, unresolved };
}

function dependentsFor(permissionId: string, selected: Set<string>, permissionsById: Map<string, PermissionDto>) {
  const dependents = new Map<string, string[]>();
  permissionsById.forEach((permission) => {
    permission.dependencies?.forEach((dependency) => {
      dependents.set(dependency, [...(dependents.get(dependency) ?? []), permission.id]);
    });
  });

  const removed = new Set<string>();
  function visit(id: string) {
    if (removed.has(id)) return;
    removed.add(id);
    (dependents.get(id) ?? []).forEach((dependent) => {
      if (selected.has(dependent)) visit(dependent);
    });
  }
  visit(permissionId);
  return removed;
}

function routeRoleHint(allowedRoleIds: string[] | undefined) {
  return allowedRoleIds?.length ? `仅限角色：${allowedRoleIds.join('、')}` : undefined;
}

export function RolePermissionsEditor({
  permissions,
  templates,
  roleId,
  value,
  onChange,
  readonly,
  loading,
  canGrant
}: RolePermissionsEditorProps) {
  const [activeTab, setActiveTab] = useState<EditorTab>('business');
  const [search, setSearch] = useState('');
  const [templateId, setTemplateId] = useState('');
  const immutable = readonly || IMMUTABLE_ROLE_IDS.has(roleId);
  const selectedPermissions = useMemo(() => new Set(value.permissions), [value.permissions]);
  const permissionsById = useMemo(() => new Map(permissions.map((permission) => [permission.id, permission])), [permissions]);
  const selectedUnknownPermissions = useMemo(
    () => value.permissions.filter((permission) => !permissionsById.has(permission)),
    [permissionsById, value.permissions]
  );
  const selectedTemplate = templates.find((template) => template.id === templateId);
  const templateClosure = useMemo(
    () => selectedTemplate
      ? unique(selectedTemplate.permissions.flatMap((permission) => [...closureFor(permission, permissionsById).closure]))
      : [],
    [permissionsById, selectedTemplate]
  );
  const templateUnresolved = useMemo(
    () => selectedTemplate
      ? unique(selectedTemplate.permissions.flatMap((permission) => [...closureFor(permission, permissionsById).unresolved]))
      : [],
    [permissionsById, selectedTemplate]
  );
  const templateGrantable = templateClosure.every(canGrant) && templateUnresolved.length === 0;
  const templateNextPermissions = useMemo(
    () => unique([...selectedUnknownPermissions, ...templateClosure]),
    [selectedUnknownPermissions, templateClosure]
  );
  const templateAddedCount = templateNextPermissions.filter((permission) => !selectedPermissions.has(permission)).length;
  const templateRemovedCount = value.permissions.filter((permission) => !templateNextPermissions.includes(permission)).length;
  const uniqueRoutes = useMemo(() => {
    const seen = new Set<string>();
    return routeDefinitions.filter((route) => {
      const key = pageKey(route);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, []);
  const businessPermissionCount = value.permissions.filter((permission) => !isSensitivePermission(permission)).length;
  const sensitivePermissionCount = value.permissions.filter(isSensitivePermission).length;
  const explicitPageCount = value.visiblePages?.length ?? 0;
  const explicitPages = value.visiblePages ?? [];
  const roleRestrictedPages = uniqueRoutes.filter((route) => route.allowedRoleIds && !route.allowedRoleIds.includes(roleId) &&
    [route.permission, ...(route.anyPermissions ?? [])].some((permission) => permission && selectedPermissions.has(permission)));
  const routeForLegacyPage = (key: string) => uniqueRoutes.find((route) => pageKey(route) === LEGACY_PAGE_KEY_NORMALIZATIONS[key]);
  const normalizedSearch = search.trim().toLocaleLowerCase();
  const tabPermissions = activeTab === 'business'
    ? [...permissions.filter((permission) => !isSensitivePermission(permission.id)), ...selectedUnknownPermissions.filter((permission) => !isSensitivePermission(permission)).map((id) => ({ id, label: `历史权限：${id}`, description: '权限定义已不存在；可取消以移除旧授权。', pages: [] }))]
    : [...permissions.filter((permission) => isSensitivePermission(permission.id)), ...selectedUnknownPermissions.filter(isSensitivePermission).map((id) => ({ id, label: `历史权限：${id}`, description: '权限定义已不存在；可取消以移除旧授权。', pages: [] }))];
  const visiblePermissions = tabPermissions.filter((permission) => !normalizedSearch || `${permission.label} ${permission.description} ${permission.id}`.toLocaleLowerCase().includes(normalizedSearch));

  function permissionDisabledReason(permission: PermissionDto) {
    if (immutable) return '该角色仅可查看，不能修改权限。';
    if (loading) return '正在处理权限变更，请稍候。';
    if (selectedPermissions.has(permission.id)) return undefined;
    const { closure, unresolved } = closureFor(permission.id, permissionsById);
    if (unresolved.size) return '权限依赖缺少定义，不能新增授权。';
    if (![...closure].every(canGrant)) return '包含超出当前账号授权上限的依赖权限。';
    return undefined;
  }

  function togglePermission(permissionId: string) {
    if (immutable || loading) return;
    const selected = new Set(value.permissions);
    if (selected.has(permissionId)) {
      const removed = dependentsFor(permissionId, selected, permissionsById);
      onChange({ ...value, permissions: value.permissions.filter((permission) => !removed.has(permission)) });
      return;
    }
    const { closure, unresolved } = closureFor(permissionId, permissionsById);
    if (unresolved.size || ![...closure].every(canGrant)) return;
    onChange({ ...value, permissions: unique([...value.permissions, ...closure]) });
  }

  function applyTemplate() {
    if (immutable || loading || !selectedTemplate || !templateGrantable) return;
    onChange({ permissions: templateNextPermissions, visiblePages: value.visiblePages });
  }

  function setPageMode(mode: 'automatic' | 'explicit') {
    if (immutable || loading) return;
    onChange({ ...value, visiblePages: mode === 'automatic' ? null : (value.visiblePages ?? []) });
  }

  function togglePage(key: string) {
    if (immutable || loading || value.visiblePages === null) return;
    const selected = new Set(value.visiblePages);
    if (selected.has(key)) selected.delete(key);
    else selected.add(key);
    onChange({ ...value, visiblePages: [...selected] });
  }

  return (
    <section aria-busy={loading || undefined} aria-label="角色权限编辑器" className="role-permissions-editor">
      <Tabs
        active={activeTab}
        items={[
          { key: 'business', label: '业务权限', count: businessPermissionCount },
          { key: 'sensitive', label: '敏感字段', count: sensitivePermissionCount },
          { key: 'pages', label: '页面范围', count: explicitPageCount }
        ]}
        onChange={(tab) => setActiveTab(tab as EditorTab)}
      />

      {immutable ? <FeedbackNotice title="仅可查看" tone="info">当前账号仅可查看此角色的权限。</FeedbackNotice> : null}
      {roleRestrictedPages.length > 0 && <FeedbackNotice title="部分页面另有岗位限制" tone="warning">
        {`${roleRestrictedPages.map((route) => route.title).join('、')}不对当前角色开放，授予查看权限或应用岗位模板也不能越过此限制。`}
      </FeedbackNotice>}

      {activeTab === 'pages' ? (
        <div className="role-permissions-editor__pages">
          <div aria-label="页面开放方式" className="role-permissions-editor__mode" role="radiogroup">
            <Button aria-checked={value.visiblePages === null} disabled={immutable || loading} onClick={() => setPageMode('automatic')} role="radio" variant={value.visiblePages === null ? 'primary' : 'secondary'}>按权限自动开放</Button>
            <Button aria-checked={value.visiblePages !== null} disabled={immutable || loading} onClick={() => setPageMode('explicit')} role="radio" variant={value.visiblePages !== null ? 'primary' : 'secondary'}>设置显式页面范围</Button>
          </div>
          {value.visiblePages === null ? <FeedbackNotice title="根据权限开放" tone="info">系统会根据每个页面的权限要求开放可访问页面；尚未设置额外页面范围。</FeedbackNotice> : <>
            <p className="role-permissions-editor__hint">已选择 {explicitPages.length} 个页面。未识别的历史页面范围会保留，直到你主动取消。</p>
            <div className="role-permissions-editor__list">
              {uniqueRoutes.map((route) => {
                const key = pageKey(route);
                return <Checkbox checked={explicitPages.includes(key)} description={routeRoleHint(route.allowedRoleIds)} disabled={immutable || loading} id={`role-page-${key}`} key={key} label={route.title} onChange={() => togglePage(key)} />;
              })}
              {explicitPages.filter((key) => !uniqueRoutes.some((route) => pageKey(route) === key)).map((key) => {
                const legacyRoute = routeForLegacyPage(key);
                return <Checkbox checked description={legacyRoute ? `旧页面配置，继续生效；当前对应「${legacyRoute.title}」。` : '历史页面定义已不存在；可取消以移除旧范围。'} disabled={immutable || loading} id={`role-page-${key}`} key={key} label={legacyRoute ? `旧页面配置：${legacyRoute.title}` : `历史页面：${key}`} onChange={() => togglePage(key)} />;
              })}
            </div>
          </>}
        </div>
      ) : (
        <div className="role-permissions-editor__permissions">
          <div className="role-permissions-editor__toolbar">
            <Input aria-label="搜索权限" onChange={(event) => setSearch(event.target.value)} placeholder="搜索权限名称或说明" value={search} />
            <div className="role-permissions-editor__template">
              <Select ariaLabel="岗位权限模板" disabled={immutable || loading || templates.length === 0} onValueChange={setTemplateId} options={[{ value: '', label: '选择岗位模板' }, ...templates.map((template) => ({ value: template.id, label: template.label }))]} value={templateId} />
              <Button disabled={immutable || loading || !selectedTemplate || !templateGrantable} disabledReason={!templateGrantable && selectedTemplate ? '模板包含当前账号不能授权的权限或缺失依赖。' : undefined} onClick={applyTemplate}>应用模板</Button>
            </div>
          </div>
          {selectedTemplate ? <FeedbackNotice title={selectedTemplate.label} tone={templateGrantable ? 'info' : 'warning'}>
            {`${selectedTemplate.description.replace(/[。.!！]+$/, '')}。将新增 ${templateAddedCount} 项、移除 ${templateRemovedCount} 项授权；页面范围保持不变。${templateUnresolved.length ? ' 模板包含缺少定义的权限。' : ''}`}
          </FeedbackNotice> : null}
          <div className="role-permissions-editor__list">
            {visiblePermissions.map((permission) => {
              const disabledReason = permissionDisabledReason(permission);
              const selected = selectedPermissions.has(permission.id);
              return <div className="role-permissions-editor__permission" key={permission.id} title={disabledReason}>
                <Checkbox checked={selected} description={permission.description} disabled={Boolean(disabledReason)} id={`role-permission-${permission.id}`} label={permission.label} onChange={() => togglePermission(permission.id)} />
              </div>;
            })}
            {visiblePermissions.length === 0 ? <p className="role-permissions-editor__hint">未找到匹配的权限。</p> : null}
          </div>
        </div>
      )}
    </section>
  );
}
