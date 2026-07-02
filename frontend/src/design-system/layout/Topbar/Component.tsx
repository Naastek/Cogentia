import { StatusBadge } from '../../primitives';
import type { TopbarProps } from './types';

export function Topbar({
  monthClose,
  environment,
  user,
  onJumpMonthClose
}: TopbarProps) {
  const monthCloseLabel = monthClose?.label ?? monthClose?.status;
  const monthCloseButtonLabel = monthClose && monthCloseLabel ? `月结状态：${monthClose.month} ${monthCloseLabel}` : '打开月结工作台';

  return (
    <header className="ds-topbar">
      <div className="ds-topbar__left">
        <button aria-label={monthCloseButtonLabel} className="ds-button" onClick={onJumpMonthClose} type="button">
          <span>月结状态</span>
          <span>{monthClose ? monthClose.month : '打开月结'}</span>
          {monthClose && monthCloseLabel ? <StatusBadge label={monthCloseLabel} status={monthClose.status} size="sm" /> : null}
        </button>
      </div>
      <div className="ds-topbar__right">
        {environment ? <span className="ds-chip">{environment}</span> : null}
        {user ? (
          <span className="ds-value ds-value--muted">
            {user.name} / {user.role}
          </span>
        ) : null}
      </div>
    </header>
  );
}
