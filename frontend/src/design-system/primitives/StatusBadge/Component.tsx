import { AlertTriangle, LockKeyhole, OctagonAlert } from 'lucide-react';
import { displayStatus, resolveStatus } from '../../tokens/status-map';
import type { StatusBadgeProps } from './types';

function CriticalIcon({ status }: { status: string }) {
  if (status === 'locked') {
    return <LockKeyhole aria-hidden className="ds-status-badge__icon" />;
  }
  if (status === 'danger') {
    return <OctagonAlert aria-hidden className="ds-status-badge__icon" />;
  }
  if (status === 'warning') {
    return <AlertTriangle aria-hidden className="ds-status-badge__icon" />;
  }
  return null;
}

export function StatusBadge({ status, label, size = 'md', withIcon = true, hint, onClick }: StatusBadgeProps) {
  const semantic = resolveStatus(status);
  const text = displayStatus(label ?? status);
  const className = `ds-status-badge${size === 'sm' ? ' ds-status-badge--sm' : ''}`;
  const content = (
    <>
      <span aria-hidden className="ds-status-badge__dot" />
      {withIcon ? <CriticalIcon status={semantic} /> : null}
      <span>{text}</span>
    </>
  );

  if (onClick) {
    return (
      <button
        className={className}
        data-status={semantic}
        data-testid="status-badge"
        onClick={onClick}
        title={hint}
        type="button"
      >
        {content}
      </button>
    );
  }

  return (
    <span className={className} data-status={semantic} data-testid="status-badge" title={hint}>
      {content}
    </span>
  );
}
