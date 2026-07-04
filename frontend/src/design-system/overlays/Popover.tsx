import { useId, type ReactNode } from 'react';
import { Portal } from './Portal';
import { Presence } from './Presence';

export type PopoverProps = {
  open: boolean;
  trigger: ReactNode;
  children: ReactNode;
};

export function Popover({ open, trigger, children }: PopoverProps) {
  const contentId = useId();

  return (
    <>
      <span aria-describedby={open ? contentId : undefined}>{trigger}</span>
      <Presence present={open}>
        {(state) => (
          <Portal>
            <div data-state={state} id={contentId} role="dialog">
              {children}
            </div>
          </Portal>
        )}
      </Presence>
    </>
  );
}
