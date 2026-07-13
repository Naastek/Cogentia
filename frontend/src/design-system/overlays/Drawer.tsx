import { useEffect, type ReactNode } from 'react';
import { FocusTrap } from './FocusTrap';
import { overlayManager } from './OverlayManager';
import { Portal } from './Portal';
import { MOTION_OVERLAY_MS } from './motion';
import { useOverlayStack } from './useOverlayStack';
import { usePresence } from './usePresence';

export type DrawerProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  children: ReactNode;
  enterDuration?: number;
  exitDuration?: number;
  closeOnBackdrop?: boolean;
  closeOnEscape?: boolean;
};

export function Drawer({
  open,
  onOpenChange,
  title,
  children,
  enterDuration = MOTION_OVERLAY_MS,
  exitDuration = MOTION_OVERLAY_MS,
  closeOnBackdrop = true,
  closeOnEscape = true
}: DrawerProps) {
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
        aria-label={title}
        aria-modal="true"
        className="ds-overlay-surface ds-overlay-surface--drawer ds-scrollarea"
        data-overlay-surface="drawer"
        data-side="right"
        data-state={state}
        onEscapeKeyDown={() => closeOnEscape && onOpenChange(false)}
        role="dialog"
        style={stackStyle}
      >
        {children}
      </FocusTrap>
    </Portal>
  );
}
