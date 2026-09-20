import {
  cloneElement,
  isValidElement,
  useEffect,
  useId,
  useRef,
  type KeyboardEvent,
  type MouseEvent,
  type Ref,
  type ReactElement,
  type ReactNode,
  type RefObject
} from 'react';
import { FloatingLayer } from './FloatingLayer';
import type { FloatingPlacement } from './useFloatingLayer';

type TriggerProps = {
  'aria-controls'?: string;
  'aria-expanded'?: boolean;
  'aria-haspopup'?: 'dialog';
  onClick?: (event: MouseEvent<HTMLElement>) => void;
  onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void;
  ref?: Ref<HTMLElement>;
};

export type PopoverProps = {
  anchorRef?: RefObject<HTMLElement | null>;
  ariaLabel?: string;
  children: ReactNode;
  className?: string;
  contentClassName?: string;
  /** Portaled descendants that remain part of this popover for outside-pointer dismissal. */
  insideRefs?: ReadonlyArray<RefObject<HTMLElement | null>>;
  /** The first focus target when the non-modal dialog opens. Defaults to the first focusable child. */
  initialFocusRef?: RefObject<HTMLElement | null>;
  offset?: number;
  onOpenChange?: (open: boolean) => void;
  open: boolean;
  placement?: FloatingPlacement;
  /** The focus target after close. Defaults to the trigger or external anchor. */
  returnFocusRef?: RefObject<HTMLElement | null>;
  trigger: ReactNode;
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

function firstFocusableElement(container: HTMLElement | null) {
  if (!container) {
    return null;
  }
  return Array.from(container.querySelectorAll<HTMLElement>(
    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
  )).find((element) => !element.hasAttribute('disabled')) ?? null;
}

function focusWithoutScrolling(element: HTMLElement | null) {
  element?.focus({ preventScroll: true });
}

export function Popover({
  anchorRef: externalAnchorRef,
  ariaLabel = '浮层内容',
  children,
  className,
  contentClassName,
  insideRefs,
  initialFocusRef,
  offset,
  onOpenChange,
  open,
  placement = 'bottom-start',
  returnFocusRef,
  trigger
}: PopoverProps) {
  const contentId = useId();
  const internalAnchorRef = useRef<HTMLElement>(null);
  const anchorRef = externalAnchorRef ?? internalAnchorRef;
  const contentRef = useRef<HTMLDivElement>(null);
  const wasOpenRef = useRef(false);
  const openedFromKeyboardRef = useRef(false);
  const shouldRestoreFocusRef = useRef(false);

  useEffect(() => {
    const wasOpen = wasOpenRef.current;
    if (open && !wasOpen) {
      const openedFromKeyboard = openedFromKeyboardRef.current;
      wasOpenRef.current = true;
      shouldRestoreFocusRef.current = openedFromKeyboard;
      if (!openedFromKeyboard) {
        return undefined;
      }
      // FloatingLayer mounts through a Portal, so wait for its ref assignment before
      // moving focus into the non-modal dialog. Hover/programmatic previews must
      // not steal focus from the user's current task.
      const timer = window.setTimeout(() => {
        focusWithoutScrolling(initialFocusRef?.current ?? firstFocusableElement(contentRef.current) ?? contentRef.current);
      }, 0);
      return () => window.clearTimeout(timer);
    }
    if (!open && wasOpen) {
      if (shouldRestoreFocusRef.current) {
        focusWithoutScrolling(returnFocusRef?.current ?? anchorRef.current);
      }
      shouldRestoreFocusRef.current = false;
      openedFromKeyboardRef.current = false;
    }
    wasOpenRef.current = open;
    return undefined;
  }, [anchorRef, initialFocusRef, open, returnFocusRef]);

  const toggle = (event: MouseEvent<HTMLElement>) => {
    if (!event.defaultPrevented) {
      openedFromKeyboardRef.current = false;
      onOpenChange?.(!open);
    }
  };
  const onTriggerKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented) {
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      openedFromKeyboardRef.current = true;
      onOpenChange?.(!open);
    }
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      onOpenChange?.(false);
    }
  };
  const enhancedTrigger = isValidElement<TriggerProps>(trigger)
    ? cloneElement(trigger as ReactElement<TriggerProps>, {
        'aria-controls': open ? contentId : undefined,
        'aria-expanded': open,
        'aria-haspopup': 'dialog',
        onClick: (event) => {
          trigger.props.onClick?.(event);
          toggle(event);
        },
        onKeyDown: (event) => {
          trigger.props.onKeyDown?.(event);
          onTriggerKeyDown(event);
        },
        ref: mergeRefs(internalAnchorRef, trigger.props.ref)
      } as TriggerProps & { ref: typeof internalAnchorRef })
    : (
        <button
          aria-controls={open ? contentId : undefined}
          aria-expanded={open}
          aria-haspopup="dialog"
          onClick={toggle}
          onKeyDown={onTriggerKeyDown}
          ref={internalAnchorRef as RefObject<HTMLButtonElement>}
          type="button"
        >
          {trigger}
        </button>
      );

  return (
    <>
      {enhancedTrigger}
      <FloatingLayer
        anchorRef={anchorRef}
        aria-label={ariaLabel}
        className={className}
        contentClassName={contentClassName}
        contentRef={contentRef}
        id={contentId}
        offset={offset}
        insideRefs={insideRefs}
        onOpenChange={onOpenChange}
        onKeyDown={(event) => {
          // Consume Escape before a parent modal's React focus trap handles
          // the portaled event. Close only the innermost editing surface.
          if (event.key === 'Escape' && !event.defaultPrevented) {
            event.preventDefault();
            event.stopPropagation();
            shouldRestoreFocusRef.current = true;
            onOpenChange?.(false);
          }
        }}
        open={open}
        placement={placement}
        role="dialog"
        tabIndex={-1}
      >
        {children}
      </FloatingLayer>
    </>
  );
}
