import { useEffect, useRef } from 'react';

export const beforeAppNavigationEvent = 'rbos:before-navigate';

export interface PendingNavigation {
  proceed: () => void;
  cancel: () => void;
  /** Old or externally created history entries cannot be restored safely. */
  canCancel: boolean;
}

/** Adds an in-app guard without changing the separate beforeunload warning. */
export function useNavigationGuard(enabled: boolean, onBlocked: (navigation: PendingNavigation) => void) {
  const onBlockedRef = useRef(onBlocked);
  useEffect(() => { onBlockedRef.current = onBlocked; }, [onBlocked]);
  useEffect(() => {
    if (!enabled) return;
    const blockNavigation = (event: Event) => {
      event.preventDefault();
      onBlockedRef.current((event as CustomEvent<PendingNavigation>).detail);
    };
    window.addEventListener(beforeAppNavigationEvent, blockNavigation);
    return () => window.removeEventListener(beforeAppNavigationEvent, blockNavigation);
  }, [enabled]);
}
