import { StatusBadge } from '../../primitives';
import type { TopbarProps } from './types';

export function Topbar({
  monthClose,
  onJumpMonthClose
}: TopbarProps) {
  return (
    <header className="ds-topbar">
      <div className="ds-topbar__left">
        {monthClose ? (
          <button className="ds-button" onClick={onJumpMonthClose} type="button">
            {monthClose.month}
            <StatusBadge status={monthClose.status} size="sm" />
          </button>
        ) : null}
      </div>
      <div className="ds-topbar__right" />
    </header>
  );
}
