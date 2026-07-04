import { useId, type ReactNode } from 'react';
import { Portal } from './Portal';
import { Presence } from './Presence';

export type TooltipProps = {
  open: boolean;
  trigger: ReactNode;
  children: ReactNode;
};

export function Tooltip({ open, trigger, children }: TooltipProps) {
  const tooltipId = useId();

  return (
    <>
      <span aria-describedby={open ? tooltipId : undefined}>{trigger}</span>
      <Presence present={open}>
        {(state) => (
          <Portal>
            <div data-state={state} id={tooltipId} role="tooltip">
              {children}
            </div>
          </Portal>
        )}
      </Presence>
    </>
  );
}
