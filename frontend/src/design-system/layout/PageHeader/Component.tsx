import { LockKeyhole } from 'lucide-react';
import { StatusBadge } from '../../primitives';
import { InfoTooltip } from '../../components/InfoTooltip';
import { getOperationButtonKind, OperationButton } from '../../components/OperationButton';
import { Tabs } from '../../components/Tabs';
import type { HeaderAction, PageHeaderProps } from './types';

function ActionButton({ action }: { action: HeaderAction }) {
  const kind = getOperationButtonKind(action.label);
  if (kind) {
    return <OperationButton ariaLabel={action.label} disabled={action.disabled} kind={kind} onClick={action.onClick} variant={action.variant} />;
  }
  const variantClass = action.variant && action.variant !== 'secondary' ? ` ds-button--${action.variant}` : '';
  return (
    <button className={`ds-button${variantClass}`} disabled={action.disabled} onClick={action.onClick} type="button">
      {action.icon}
      <span>{action.label}</span>
    </button>
  );
}

export function PageHeader({
  title,
  code,
  subtitle,
  description,
  status,
  locked = false,
  primaryAction,
  secondaryActions = [],
  tabs,
  meta
}: PageHeaderProps) {
  return (
    <section className="ds-page-header">
      <div className="ds-page-header__main">
        <div>
          <div className="ds-page-header__title">
            <h1>{title}</h1>
            {description ? <InfoTooltip content={description} label="页面说明" /> : null}
            {code ? <span className="ds-chip">{code}</span> : null}
            {subtitle ? <span className="ds-value ds-value--muted">{subtitle}</span> : null}
            {status ? <StatusBadge status={status} /> : null}
            {locked ? <StatusBadge status="已锁账" label="已锁定" withIcon /> : null}
            {locked ? <LockKeyhole aria-hidden className="ds-status-badge__icon" /> : null}
          </div>
          {meta}
        </div>
        <div className="ds-page-header__actions">
          {secondaryActions.map((action) => (
            <ActionButton action={action} key={action.key} />
          ))}
          {primaryAction ? <ActionButton action={{ ...primaryAction, variant: primaryAction.variant ?? 'primary' }} /> : null}
        </div>
      </div>
      {tabs ? <Tabs {...tabs} /> : null}
    </section>
  );
}
