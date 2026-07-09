import { LockKeyhole } from 'lucide-react';
import type { NoPermissionStateProps } from './types';

export function NoPermissionState({
  requiredPermission,
  description = '您没有查看该内容的权限',
  onBack,
  actions
}: NoPermissionStateProps) {
  return (
    <div className="ds-state">
      <LockKeyhole aria-hidden className="ds-state__icon" />
      <div className="ds-state__title">无权限查看</div>
      <div>{description}</div>
      {requiredPermission ? <code>{requiredPermission}</code> : null}
      <div className="ds-value ds-value--muted">
        {requiredPermission ? `缺少权限码：${requiredPermission}。` : null}
        请联系系统管理员开通对应权限。
      </div>
      {onBack ? (
        <button className="ds-button" onClick={onBack} type="button">
          返回
        </button>
      ) : null}
      {actions}
    </div>
  );
}
