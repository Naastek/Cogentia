import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { StatusBadge } from '../../primitives';
import { ErrorState } from '../ErrorState';
import { LoadingSkeleton } from '../LoadingSkeleton';
import { NoPermissionState } from '../NoPermissionState';
import { getOperationButtonKind, OperationButton } from '../OperationButton';
import { useMotionPresence } from '../useMotionPresence';
import type { DetailDrawerProps } from './types';

export function DetailDrawer({
  open,
  title,
  subtitle,
  status,
  width = 'md',
  layout = 'standard',
  loading,
  error,
  noPermission,
  footerActions = [],
  onClose,
  children
}: DetailDrawerProps) {
  const { motionState, present } = useMotionPresence(open);
  const surfaceRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (motionState !== 'closing') {
      return;
    }
    const activeElement = document.activeElement;
    if (activeElement instanceof HTMLElement && surfaceRef.current?.contains(activeElement)) {
      activeElement.blur();
    }
  }, [motionState]);

  if (!present) {
    return null;
  }

  function renderFooterAction(action: NonNullable<DetailDrawerProps['footerActions']>[number]) {
    const kind = getOperationButtonKind(action.label);
    if (kind) {
      return <OperationButton ariaLabel={action.label} disabled={action.disabled} kind={kind} key={action.key} onClick={action.onClick} variant={action.variant} />;
    }
    const variantClass = action.variant && action.variant !== 'secondary' ? ` ds-button--${action.variant}` : '';
    return (
      <button className={`ds-button${variantClass}`} disabled={action.disabled} key={action.key} onClick={action.onClick} type="button">
        {action.label}
      </button>
    );
  }

  return (
    <div className="ds-modal-backdrop ds-scrollarea" data-state={motionState} role="presentation">
      <section
        aria-hidden={motionState === 'closing' ? true : undefined}
        aria-label={title}
        aria-modal={motionState === 'closing' ? undefined : true}
        className={`ds-modal ds-modal--${width}${layout === 'workspace' ? ' ds-modal--workspace' : ''}`}
        data-state={motionState}
        ref={surfaceRef}
        role="dialog"
      >
        <header className="ds-modal__header">
          <div>
            <strong>{title}</strong>
            {subtitle ? <div className="ds-value ds-value--muted">{subtitle}</div> : null}
          </div>
          <div className="ds-field">
            {status ? <StatusBadge status={status} size="sm" /> : null}
            <button aria-label="关闭" className="ds-button ds-button--ghost" onClick={onClose} type="button">
              <X aria-hidden />
            </button>
          </div>
        </header>
        <main className={`ds-modal__content ds-scrollarea${layout === 'workspace' ? ' ds-modal__content--workspace' : ''}`}>
          {loading ? <LoadingSkeleton rows={6} variant="detail" /> : error ? <ErrorState description={error.message} /> : noPermission ? <NoPermissionState /> : children}
        </main>
        {footerActions.length > 0 ? (
          <footer className="ds-modal__footer">
            {footerActions.map((action) => renderFooterAction(action))}
          </footer>
        ) : null}
      </section>
    </div>
  );
}
