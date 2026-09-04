import type { HTMLAttributes, ReactNode } from 'react';
import { Portal } from './Portal';

export type GlobalFloatingActionProps = HTMLAttributes<HTMLDivElement> & {
  children: ReactNode;
};

function joinClassNames(...values: Array<string | undefined>) {
  return values.filter(Boolean).join(' ');
}

/**
 * Mounts a viewport-anchored action outside page clipping and stacking contexts.
 * Modal and dialog layers intentionally remain above this shared launcher layer.
 */
export function GlobalFloatingAction({ children, className, style, ...props }: GlobalFloatingActionProps) {
  return (
    <Portal>
      <div
        {...props}
        className={joinClassNames('ds-global-floating-action', className)}
        style={{ ...style, zIndex: 'var(--z-dropdown)' }}
      >
        {children}
      </div>
    </Portal>
  );
}
