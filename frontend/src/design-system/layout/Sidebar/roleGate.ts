import type { NavPermissionGate } from './types';

export function canUseRoleGate(item: NavPermissionGate, user?: { roleId?: string }) {
  return !item.allowedRoleIds || item.allowedRoleIds.includes(user?.roleId ?? '');
}
