import { StatusBadge } from '@ds/primitives';
import type { PermissionMatrixProps } from './types';

export function PermissionMatrix({ roles, permissionLayers, readonly = false }: PermissionMatrixProps) {
  return (
    <section className="bc-placeholder">
      <div className="ds-field">
        <strong>权限矩阵</strong>
        {readonly ? <StatusBadge status="停用" label="只读" size="sm" /> : null}
      </div>
      <span className="ds-value ds-value--muted">
        {roles.length} 个角色 · {permissionLayers.length} 层权限
      </span>
    </section>
  );
}
