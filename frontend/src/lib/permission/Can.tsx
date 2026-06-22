import type { ReactNode } from 'react';
import { hasAllPermissions, hasAnyPermission, hasPermission, type PermissionKey } from './usePermission';

export interface CanProps {
  permission?: PermissionKey;
  anyOf?: PermissionKey[];
  allOf?: PermissionKey[];
  fallback?: ReactNode;
  children: ReactNode;
}

function renderNode(node: ReactNode) {
  if (typeof node === 'string' || typeof node === 'number') {
    return <span>{node}</span>;
  }
  return <>{node}</>;
}

export function Can({ permission, anyOf, allOf, fallback = null, children }: CanProps) {
  const allowed = hasPermission(permission) && hasAnyPermission(anyOf) && hasAllPermissions(allOf);
  return <>{allowed ? renderNode(children) : renderNode(fallback)}</>;
}
