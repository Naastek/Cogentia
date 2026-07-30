import type { NavPermissionGate } from './types';
import { hasPermission } from '@lib/permission';
import { canUseVisiblePage, type VisiblePageRoute } from './navVisibility';
import { canUseRoleGate } from './roleGate';

export type AccessReason = 'role' | 'page' | 'permission';

export interface AccessDecision {
  allowed: boolean;
  reason?: AccessReason;
  message?: string;
}

export interface AccessContext {
  permissions?: string[];
  user?: {
    roleId?: string;
    visiblePages?: string[] | null;
  };
  page?: VisiblePageRoute;
}

const accessMessages: Record<AccessReason, string> = {
  role: '当前角色不能使用此功能，请联系系统管理员调整角色。',
  page: '当前角色未分配此页面，请联系系统管理员。',
  permission: '当前角色没有所需权限，请联系系统管理员。'
};

export function resolveAccessDecision(item: NavPermissionGate, context: AccessContext): AccessDecision {
  if (!canUseRoleGate(item, context.user)) {
    return { allowed: false, reason: 'role', message: accessMessages.role };
  }

  const permissions = context.permissions ?? [];
  if (context.page && !canUseVisiblePage(context.page, context.user?.visiblePages, permissions)) {
    return { allowed: false, reason: 'page', message: accessMessages.page };
  }

  const acceptedPermissions = [item.permission, ...(item.anyPermissions ?? [])].filter(
    (permission): permission is string => Boolean(permission)
  );
  const hasAcceptedPermission = context.permissions
    ? acceptedPermissions.some((permission) => permissions.includes(permission))
    : acceptedPermissions.some((permission) => hasPermission(permission));
  if (acceptedPermissions.length > 0 && !hasAcceptedPermission) {
    return { allowed: false, reason: 'permission', message: accessMessages.permission };
  }

  return { allowed: true };
}

export const writePermissionDisabledReason = '当前账号只有查看权限，请联系系统管理员开通操作权限。';
