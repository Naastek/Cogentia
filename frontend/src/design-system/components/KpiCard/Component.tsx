import { MoneyText, PercentText, QuantityText } from '../../primitives';
import { LoadingSkeleton } from '../LoadingSkeleton';
import type { KpiCardProps } from './types';

function renderValue(props: KpiCardProps) {
  if (props.noData || props.value === null) {
    return <span className="ds-value ds-value--empty">—</span>;
  }
  if (typeof props.value === 'string') {
    return <span>{props.value}</span>;
  }
  if (props.format === 'money') {
    return <MoneyText value={props.value} sensitive={props.sensitive} maximumFractionDigits={props.maximumFractionDigits} signed={props.signed} />;
  }
  if (props.format === 'percent') {
    return <PercentText value={props.value} sensitive={props.sensitive} />;
  }
  if (props.format === 'quantity') {
    return <QuantityText value={props.value} unit={props.unit} sensitive={props.sensitive} maximumFractionDigits={props.maximumFractionDigits} signed={props.signed} />;
  }
  return <QuantityText value={props.value} sensitive={props.sensitive} maximumFractionDigits={props.maximumFractionDigits} signed={props.signed} />;
}

export function KpiCard(props: KpiCardProps) {
  const status = props.error ? 'danger' : (props.status ?? 'normal');
  const className = `ds-kpi-card ds-kpi-card--${status}${props.onClick ? ' ds-kpi-card--clickable' : ''}`;
  const Wrapper = props.onClick ? 'button' : 'div';

  return (
    <Wrapper className={className} onClick={props.onClick} title={props.caliperHint}>
      <div className="ds-kpi-card__title">{props.title}</div>
      {props.loading ? (
        <LoadingSkeleton label={`正在加载${props.title}`} rows={1} variant="kpi" />
      ) : props.noPermission ? (
        <div className="ds-kpi-card__value">
          <span aria-label="无权限查看该指标" className="ds-value ds-value--muted" title="如需查看，请联系系统管理员调整角色权限。">••••</span>
        </div>
      ) : props.error ? (
        <div className="ds-kpi-card__error ds-value ds-value--danger" role="alert">
          {props.error.message}
        </div>
      ) : (
        <div className="ds-kpi-card__value">{renderValue(props)}</div>
      )}
      {props.trend ? (
        <div className="ds-kpi-card__meta">
          <PercentText value={props.trend.value} kind="trend" direction={props.trend.direction} />
          {props.trend.label ? <span>{props.trend.label}</span> : null}
        </div>
      ) : null}
      {props.children}
    </Wrapper>
  );
}
