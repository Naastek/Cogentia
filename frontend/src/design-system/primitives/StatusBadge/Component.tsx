import { useContext } from 'react';
import { AlertCircle, Archive, CheckCircle2, Clock3, LockKeyhole, Pause, Power, Settings } from '../../icons';
import { displayStatus, resolveStatus } from '../../tokens/status-map';
import type { StatusSemantic } from '../../tokens';
import { StatusPresentationContext } from './presentation';
import type { StatusBadgeProps } from './types';

const statusIcons = {
  active: Power,
  success: CheckCircle2,
  pending: Clock3,
  warning: AlertCircle,
  danger: AlertCircle,
  locked: LockKeyhole,
  disabled: Pause,
  archived: Archive
} satisfies Record<StatusSemantic, typeof Power>;

const configurationLabels = new Set(['还未配置', '未配置', '待配置']);

export function StatusBadge({ status, label, size = 'md', presentation, withIcon = true, hint, onClick }: StatusBadgeProps) {
  const inheritedPresentation = useContext(StatusPresentationContext);
  const semantic = resolveStatus(status);
  const text = displayStatus(label ?? status);
  const resolvedPresentation = presentation ?? inheritedPresentation;
  const StatusIcon = configurationLabels.has(text) ? Settings : statusIcons[semantic];
  const className = `ds-status-badge${size === 'sm' ? ' ds-status-badge--sm' : ''}`;
  const content = (
    <>
      {withIcon ? <StatusIcon aria-hidden className="ds-status-badge__icon" /> : null}
      <span>{text}</span>
    </>
  );

  if (onClick) {
    return (
      <button
        className={className}
        data-status={semantic}
        data-presentation={resolvedPresentation}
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
    <span className={className} data-status={semantic} data-presentation={resolvedPresentation} data-testid="status-badge" title={hint}>
      {content}
    </span>
  );
}
