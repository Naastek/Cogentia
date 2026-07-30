import { useEffect, useId, type ReactNode } from 'react';
import { FocusTrap } from './FocusTrap';
import { overlayManager } from './OverlayManager';
import { Portal } from './Portal';
import { MOTION_OVERLAY_MS } from './motion';
import { useOverlayStack } from './useOverlayStack';
import { usePresence } from './usePresence';

export type ModalProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children: ReactNode;
  size?: 'md' | 'workspace';
  enterDuration?: number;
  exitDuration?: number;
  closeOnBackdrop?: boolean;
  closeOnEscape?: boolean;
};

export function Modal({
  open,
  onOpenChange,
  title,
  description,
  children,
  size = 'md',
  enterDuration = MOTION_OVERLAY_MS,
  exitDuration = MOTION_OVERLAY_MS,
  closeOnBackdrop = true,
  closeOnEscape = true
}: ModalProps) {
  const descriptionId = useId();
  const { mounted, state } = usePresence(open, { enterDuration, exitDuration });
  const stackStyle = useOverlayStack(mounted);

  useEffect(() => {
    if (!mounted) {
      return undefined;
    }
    return overlayManager.acquireScrollLock();
  }, [mounted]);

  if (!mounted || state === null) {
    return null;
  }

  return (
    <Portal>
      <div
        aria-hidden="true"
        className="ds-overlay-backdrop"
        data-overlay-backdrop="true"
        data-state={state}
        data-testid="overlay-backdrop"
        onClick={() => closeOnBackdrop && onOpenChange(false)}
        style={stackStyle}
      />
      <FocusTrap
        aria-describedby={description ? descriptionId : undefined}
        aria-label={title}
        aria-modal="true"
        className={`ds-overlay-surface ds-overlay-surface--modal ds-scrollarea${size === 'workspace' ? ` ds-overlay-surface--modal-workspace${description ? ' ds-overlay-surface--modal-with-description' : ''}` : ''}`}
        data-overlay-surface="modal"
        data-state={state}
        onEscapeKeyDown={() => closeOnEscape && onOpenChange(false)}
        role="dialog"
        style={stackStyle}
      >
        {description ? <p id={descriptionId}>{description}</p> : null}
        {size === 'workspace'
          ? <div className="ds-overlay-surface__workspace-content">{children}</div>
          : children}
      </FocusTrap>
    </Portal>
  );
}
