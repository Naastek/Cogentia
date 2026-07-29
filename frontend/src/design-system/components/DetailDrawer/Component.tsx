import { useEffect } from 'react';
import { X } from 'lucide-react';
import { StatusBadge } from '../../primitives';
import { FocusTrap, overlayManager, Portal, usePresence } from '../../overlays';
import { useOverlayStack } from '../../overlays/useOverlayStack';
import { ErrorState } from '../ErrorState';
import { LoadingSkeleton } from '../LoadingSkeleton';
import { NoPermissionState } from '../NoPermissionState';
import { getOperationButtonKind, OperationButton } from '../OperationButton';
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
  const { mounted, state } = usePresence(open);
  const stackStyle = useOverlayStack(mounted);

  useEffect(() => {
    if (!mounted) {
      return;
    }
    return overlayManager.acquireScrollLock();
  }, [mounted]);

  if (!mounted || state === null) {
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
    <Portal>
      <div className="ds-modal-backdrop ds-scrollarea" data-overlay-backdrop="true" data-state={state} role="presentation" style={stackStyle}>
        <FocusTrap
          active={state !== 'closing'}
          aria-label={title}
          aria-hidden={state === 'closing' ? true : undefined}
          aria-modal={state === 'closing' ? undefined : true}
          className={`ds-modal ds-modal--${width}${layout === 'workspace' ? ' ds-modal--workspace' : ''}`}
          data-overlay-surface="detail-drawer"
          data-state={state}
          onEscapeKeyDown={onClose}
          role="dialog"
          style={stackStyle}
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
        </FocusTrap>
      </div>
    </Portal>
  );
}
