import { Button, Disclosure, resolveAccessDecision } from '@ds';
import { routeDefinitions } from '../../app/routes';
import type { PermissionDto } from '../../api/types';

export function RoleAccessSummary({ roleId, status, permissions, effectivePermissions, visiblePages, catalog, onOpenRole, defaultOpen = true }: {
  defaultOpen?: boolean;
  roleId: string;
  status: string;
  permissions: string[];
  effectivePermissions?: string[];
  visiblePages: string[] | null;
  catalog: PermissionDto[];
  onOpenRole?: () => void;
}) {
  const allowed = status === '启用' ? effectivePermissions ?? permissions : [];
  const pages = status === '启用' ? routeDefinitions.filter((route) => route.releaseStatus === 'released' &&
    resolveAccessDecision(route, { permissions: allowed, user: { roleId, visiblePages }, page: route }).allowed) : [];
  const fields = catalog.filter((permission) =>
    (permission.id.endsWith('.field.view') || permission.id === 'sales.view') && permissions.includes(permission.id));
  const effectiveFields = fields.filter((permission) => allowed.includes(permission.id));
  const inactiveFields = fields.filter((permission) => !allowed.includes(permission.id));
  return <Disclosure title="角色授权范围" defaultOpen={defaultOpen}>
    <div className="core-page__stack">
      <p>{status === '启用' ? '用户继承此角色的授权；角色变更会影响所有绑定用户。' : '此角色已停用，绑定用户不能访问业务功能。'}</p>
      <p><strong>已发布页面：</strong>{pages.map((page) => page.title).join('、') || '暂无可访问页面'}</p>
      <p><strong>已生效敏感字段：</strong>{catalog.length ? effectiveFields.map((field) => field.label).join('、') || '未授权' : '权限说明暂未加载'}</p>
      {inactiveFields.length > 0 && <p><strong>已配置但未生效：</strong>{inactiveFields.map((field) => field.label).join('、')}。请检查角色状态和页面范围。</p>}
      <p className="ds-value ds-value--muted">{visiblePages === null ? '页面按权限开放。' : '此角色另外设置了页面范围，范围外的功能不会开放。'}敏感字段还需通过对应页面和接口校验。</p>
      {onOpenRole && <Button variant="ghost" onClick={onOpenRole}>查看角色权限</Button>}
    </div>
  </Disclosure>;
}
