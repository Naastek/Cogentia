import {
  cloneElement,
  isValidElement,
  useId,
  useRef,
  type FocusEvent,
  type MouseEvent,
  type Ref,
  type ReactElement,
  type ReactNode,
  type RefObject
} from 'react';
import { FloatingLayer } from './FloatingLayer';
import type { FloatingPlacement } from './useFloatingLayer';

type TriggerProps = {
  'aria-describedby'?: string;
  onBlur?: (event: FocusEvent<HTMLElement>) => void;
  onFocus?: (event: FocusEvent<HTMLElement>) => void;
  onMouseEnter?: (event: MouseEvent<HTMLElement>) => void;
  onMouseLeave?: (event: MouseEvent<HTMLElement>) => void;
  ref?: Ref<HTMLElement>;
};

export type TooltipProps = {
  id?: string;
  anchorRef?: RefObject<HTMLElement | null>;
  children: ReactNode;
  className?: string;
  contentClassName?: string;
  offset?: number;
  onOpenChange?: (open: boolean) => void;
  open: boolean;
  placement?: FloatingPlacement;
  trigger: ReactNode;
  tone?: 'default' | 'chart';
};

function mergeRefs<T>(...refs: Array<Ref<T> | undefined>) {
  return (node: T | null) => {
    for (const ref of refs) {
      if (typeof ref === 'function') {
        ref(node);
      } else if (ref) {
        (ref as { current: T | null }).current = node;
      }
    }
  };
}

export function Tooltip({
  id,
  anchorRef: externalAnchorRef,
  children,
  className,
  contentClassName,
  offset,
  onOpenChange,
  open,
  placement = 'top',
  trigger,
  tone = 'default'
}: TooltipProps) {
  const generatedId = useId();
  const tooltipId = id ?? generatedId;
  const internalAnchorRef = useRef<HTMLElement>(null);
  const anchorRef = externalAnchorRef ?? internalAnchorRef;
  const enhancedTrigger = isValidElement<TriggerProps>(trigger)
    ? cloneElement(trigger as ReactElement<TriggerProps>, {
        'aria-describedby': open ? tooltipId : undefined,
        onBlur: (event) => {
          trigger.props.onBlur?.(event);
          onOpenChange?.(false);
        },
        onFocus: (event) => {
          trigger.props.onFocus?.(event);
          onOpenChange?.(true);
        },
        onMouseEnter: (event) => {
          trigger.props.onMouseEnter?.(event);
          onOpenChange?.(true);
        },
        onMouseLeave: (event) => {
          trigger.props.onMouseLeave?.(event);
          onOpenChange?.(false);
        },
        ref: mergeRefs(internalAnchorRef, trigger.props.ref)
      } as TriggerProps & { ref: typeof internalAnchorRef })
    : (
        <span
          aria-describedby={open ? tooltipId : undefined}
          onBlur={() => onOpenChange?.(false)}
          onFocus={() => onOpenChange?.(true)}
          onMouseEnter={() => onOpenChange?.(true)}
          onMouseLeave={() => onOpenChange?.(false)}
          ref={internalAnchorRef}
          tabIndex={0}
        >
          {trigger}
        </span>
      );

  return (
    <>
      {enhancedTrigger}
      <FloatingLayer
        anchorRef={anchorRef}
        className={[className, tone === 'chart' ? 'ds-tooltip--chart' : undefined].filter(Boolean).join(' ')}
        contentClassName={contentClassName}
        id={tooltipId}
        offset={offset}
        onOpenChange={onOpenChange}
        open={open}
        placement={placement}
        role="tooltip"
      >
        {children}
      </FloatingLayer>
    </>
  );
}
