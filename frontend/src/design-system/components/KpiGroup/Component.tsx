import type { KpiGroupProps } from './types';
import './KpiGroup.css';

function classNames(...values: Array<string | false | null | undefined>) {
  return values.filter(Boolean).join(' ');
}

export function KpiGroup({ children, variant = 'flat', secondary, className }: KpiGroupProps) {
  return (
    <div className={classNames('ds-kpi-group', `ds-kpi-group--${variant}`, className)}>
      <div className="ds-kpi-group__primary">{children}</div>
      {secondary ? <div className="ds-kpi-group__secondary">{secondary}</div> : null}
    </div>
  );
}
