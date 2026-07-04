import type { ReactNode } from 'react';
import { Portal } from './Portal';
import { Presence } from './Presence';

export type ToastProps = {
  open: boolean;
  children: ReactNode;
};

export function Toast({ open, children }: ToastProps) {
  return (
    <Presence present={open}>
      {(state) => (
        <Portal>
          <div aria-live="polite" data-state={state} role="status">
            {children}
          </div>
        </Portal>
      )}
    </Presence>
  );
}
