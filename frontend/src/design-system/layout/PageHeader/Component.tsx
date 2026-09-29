import { Button, StatusBadge } from '../../primitives';
import { InfoTooltip } from '../../components/InfoTooltip';
import { getOperationButtonKind, OperationButton } from '../../components/OperationButton';
import { Tabs } from '../../components/Tabs';
import { useAppNavigationAdapter } from '../AppShell/AppNavigation';
import type { HeaderAction, PageHeaderProps } from './types';
import './PageHeader.css';

function ActionButton({ action }: { action: HeaderAction }) {
  const kind = getOperationButtonKind(action.label);
  if (kind) {
    return (
      <OperationButton
        ariaLabel={action.label}
        label={action.label}
        disabled={action.disabled}
        disabledReason={action.disabledReason}
        kind={kind}
        loading={action.loading}
        loadingLabel={action.loadingLabel}
        onClick={action.onClick}
        variant={action.variant}
      />
    );
  }
  return (
    <Button
      disabled={action.disabled}
      disabledReason={action.disabledReason}
      leadingIcon={action.icon}
      loading={action.loading}
      loadingLabel={action.loadingLabel}
      onClick={action.onClick}
      variant={action.variant}
    >
      {action.label}
    </Button>
  );
}

export function PageHeader({
  breadcrumbs,
  title,
  code,
  subtitle,
  description,
  status,
  locked = false,
  primaryAction,
  secondaryActions = [],
  tabs,
  meta,
  actionMeta
}: PageHeaderProps) {
  const navigationAdapter = useAppNavigationAdapter();
  const resolvedBreadcrumbs = breadcrumbs ?? navigationAdapter.breadcrumbs?.() ?? [];

  return (
    <section className="ds-page-header">
      {resolvedBreadcrumbs.length > 0 ? (
        <nav aria-label="面包屑">
          <ol className="ds-page-header__crumbs">
            {resolvedBreadcrumbs.map((crumb, index) => {
              const current = index === resolvedBreadcrumbs.length - 1;
              return (
                <li key={`${crumb.label}-${index}`}>
                  {index > 0 ? <span aria-hidden="true" className="ds-page-header__crumb-separator">/</span> : null}
                  {crumb.href && !current ? <a href={navigationAdapter.resolveHref(crumb.href)} onClick={(event) => {
                    if (navigationAdapter.navigate && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) { event.preventDefault(); navigationAdapter.navigate(crumb.href!); }
                  }}>{crumb.label}</a> : <span aria-current={current ? 'page' : undefined}>{crumb.label}</span>}
                </li>
              );
            })}
          </ol>
        </nav>
      ) : null}
      <div className="ds-page-header__main">
        <div>
          <div className="ds-page-header__title">
            <h1>{title}</h1>
            {description ? <InfoTooltip content={description} label="页面说明" /> : null}
            {code ? <span className="ds-chip">{code}</span> : null}
            {subtitle ? <span className="ds-value ds-value--muted">{subtitle}</span> : null}
            {status ? <StatusBadge status={status} /> : null}
            {locked ? <StatusBadge status="已锁账" label="已锁定" withIcon /> : null}
          </div>
          {meta}
        </div>
        {primaryAction || secondaryActions.length > 0 || actionMeta ? <div className="ds-page-header__actions">
          {secondaryActions.map((action) => (
            <ActionButton action={action} key={action.key} />
          ))}
          {actionMeta}
          {primaryAction ? <ActionButton action={{ ...primaryAction, variant: primaryAction.variant ?? 'primary' }} /> : null}
        </div> : null}
      </div>
      {tabs ? <Tabs {...tabs} /> : null}
    </section>
  );
}
