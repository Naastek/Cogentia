import type { ReactNode } from 'react';
import { Portal } from './Portal';
import { Presence } from './Presence';

export type DropdownMenuProps = {
  open: boolean;
  trigger: ReactNode;
  children: ReactNode;
};

export function DropdownMenu({ open, trigger, children }: DropdownMenuProps) {
  return (
    <>
      <span>{trigger}</span>
      <Presence present={open}>
        {(state) => (
          <Portal>
            <div data-state={state} role="menu">
              {children}
            </div>
          </Portal>
        )}
      </Presence>
    </>
  );
}
