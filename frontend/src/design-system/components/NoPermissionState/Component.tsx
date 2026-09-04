import { LockKeyhole } from 'lucide-react';
import { Button } from '../../primitives';
import type { NoPermissionStateProps } from './types';

export function NoPermissionState({
  description = '您没有查看该内容的权限',
  onBack,
  actions
}: NoPermissionStateProps) {
  return (
    <div className="ds-state">
      <LockKeyhole aria-hidden className="ds-state__icon" />
      <div className="ds-state__title">无权限查看</div>
      <div>{description}</div>
      <div className="ds-value ds-value--muted">如需使用，请联系系统管理员调整角色权限。</div>
      {onBack ? (
        <Button onClick={onBack} variant="secondary">
          返回
        </Button>
      ) : null}
      {actions}
    </div>
  );
}
