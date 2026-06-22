import { LockKeyhole } from 'lucide-react';
import type { NoPermissionStateProps } from './types';

export function NoPermissionState({ requiredPermission, description = '您没有查看该内容的权限', onBack }: NoPermissionStateProps) {
  return (
    <div className="ds-state">
      <LockKeyhole aria-hidden className="ds-state__icon" />
      <div className="ds-state__title">无权限查看</div>
      <div>{description}</div>
      {requiredPermission ? <code>{requiredPermission}</code> : null}
      {onBack ? (
        <button className="ds-button" onClick={onBack} type="button">
          返回
        </button>
      ) : null}
    </div>
  );
}
