import {
  cloneElement,
  isValidElement,
  useCallback,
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
import type { FloatingAnchorPoint, FloatingPlacement } from './useFloatingLayer';

type TriggerProps = {
  'aria-controls'?: string;
  'aria-expanded'?: boolean;
  'aria-haspopup'?: 'menu';
  onClick?: (event: MouseEvent<HTMLElement>) => void;
  onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void;
  ref?: Ref<HTMLElement>;
};

export type DropdownMenuProps = {
  anchorRef?: RefObject<HTMLElement | null>;
  /** Pointer coordinates for contextual menus. Keyboard activation still falls back to anchorRef. */
  anchorPoint?: FloatingAnchorPoint;
  ariaLabel?: string;
  children: ReactNode;
  className?: string;
  closeOnViewportChange?: boolean;
  contentClassName?: string;
  /** Receives the portaled menu node so a parent floating layer can treat it as inside. */
  contentRef?: Ref<HTMLDivElement>;
  /** Portaled descendants that remain part of this menu for outside-pointer dismissal. */
  insideRefs?: ReadonlyArray<RefObject<HTMLElement | null>>;
  offset?: number;
  onOpenChange?: (open: boolean) => void;
  open: boolean;
  placement?: FloatingPlacement;
  /** Omit only when an external anchorRef already owns the trigger interaction. */
  trigger?: ReactNode;
};

function getMenuItems(menu: HTMLElement | null) {
  return menu ? Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"]):not([disabled])')) : [];
}

function focusTrigger(anchor: HTMLElement | null) {
  if (!anchor) {
    return;
  }
  const candidate = anchor.matches('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')
    ? anchor
    : anchor.querySelector<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
  candidate?.focus({ preventScroll: true });
}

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

function assignRef<T>(ref: Ref<T> | undefined, value: T | null) {
  if (typeof ref === 'function') {
    ref(value);
  } else if (ref) {
    (ref as { current: T | null }).current = value;
  }
}

export function DropdownMenu({
  anchorRef: externalAnchorRef,
  anchorPoint,
  ariaLabel,
  children,
  className,
  closeOnViewportChange,
  contentClassName,
  contentRef: forwardedContentRef,
  insideRefs,
  offset,
  onOpenChange,
  open,
  placement = 'bottom-start',
  trigger
}: DropdownMenuProps) {
  const menuId = useId();
  const internalAnchorRef = useRef<HTMLElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const setMenuRef = useCallback((node: HTMLDivElement | null) => {
    menuRef.current = node;
    assignRef(forwardedContentRef, node);
  }, [forwardedContentRef]);
  const focusLastRef = useRef(false);
  const wasOpenRef = useRef(open);
  const anchorRef = externalAnchorRef ?? internalAnchorRef;
  const ownsExternalTrigger = (trigger === undefined || trigger === null) && Boolean(externalAnchorRef);

  useEffect(() => {
    if (!ownsExternalTrigger) {
      return undefined;
    }
    const anchor = anchorRef.current;
    if (!anchor) {
      return undefined;
    }
    const previousControls = anchor.getAttribute('aria-controls');
    const previousExpanded = anchor.getAttribute('aria-expanded');
    const previousHasPopup = anchor.getAttribute('aria-haspopup');
    anchor.setAttribute('aria-controls', menuId);
    anchor.setAttribute('aria-expanded', String(open));
    anchor.setAttribute('aria-haspopup', 'menu');
    return () => {
      const restore = (name: string, value: string | null) => {
        if (value === null) {
          anchor.removeAttribute(name);
        } else {
          anchor.setAttribute(name, value);
        }
      };
      restore('aria-controls', previousControls);
      restore('aria-expanded', previousExpanded);
      restore('aria-haspopup', previousHasPopup);
    };
  }, [anchorRef, menuId, open, ownsExternalTrigger]);

  useEffect(() => {
    if (open) {
      wasOpenRef.current = true;
      const frame = window.requestAnimationFrame(() => {
        const items = getMenuItems(menuRef.current);
        (focusLastRef.current ? items.at(-1) : items[0])?.focus({ preventScroll: true });
        focusLastRef.current = false;
      });
      return () => window.cancelAnimationFrame(frame);
    }
    if (wasOpenRef.current) {
      window.requestAnimationFrame(() => focusTrigger(anchorRef.current));
    }
    wasOpenRef.current = open;
    return undefined;
  }, [anchorRef, open]);

  const toggleFromTrigger = (event: MouseEvent<HTMLElement>) => {
    if (event.defaultPrevented) {
      return;
    }
    onOpenChange?.(!open);
  };
  const keyDownFromTrigger = (event: KeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented) {
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      focusLastRef.current = event.key === 'ArrowUp';
      onOpenChange?.(true);
    }
  };

  const enhancedTrigger = trigger === undefined || trigger === null
    ? null
    : isValidElement<TriggerProps>(trigger)
      ? cloneElement(trigger as ReactElement<TriggerProps>, {
        'aria-controls': open ? menuId : undefined,
        'aria-expanded': open,
        'aria-haspopup': 'menu',
        onClick: (event) => {
          trigger.props.onClick?.(event);
          toggleFromTrigger(event);
        },
        onKeyDown: (event) => {
          trigger.props.onKeyDown?.(event);
          keyDownFromTrigger(event);
        },
        ref: mergeRefs(internalAnchorRef, trigger.props.ref)
        } as TriggerProps & { ref: typeof internalAnchorRef })
      : (
        <button
          aria-controls={open ? menuId : undefined}
          aria-expanded={open}
          aria-haspopup="menu"
          onClick={toggleFromTrigger}
          onKeyDown={keyDownFromTrigger}
          ref={internalAnchorRef as RefObject<HTMLButtonElement>}
          type="button"
        >
          {trigger}
        </button>
        );

  const handleMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const items = getMenuItems(menuRef.current);
    const currentIndex = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      const anchor = anchorRef.current;
      onOpenChange?.(false);
      window.requestAnimationFrame(() => focusTrigger(anchor));
      return;
    }
    if (event.key === 'Tab') {
      onOpenChange?.(false);
      return;
    }
    const targetIndex = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : null;
    if (targetIndex !== null) {
      event.preventDefault();
      items[targetIndex]?.focus();
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const direction = event.key === 'ArrowDown' ? 1 : -1;
      const next = currentIndex < 0 ? (direction === 1 ? 0 : items.length - 1) : (currentIndex + direction + items.length) % items.length;
      items[next]?.focus();
    }
  };

  return (
    <>
      {enhancedTrigger}
      <FloatingLayer
        anchorRef={anchorRef}
        anchorPoint={anchorPoint}
        aria-label={ariaLabel}
        aria-orientation="vertical"
        className={className}
        closeOnViewportChange={closeOnViewportChange}
        contentClassName={contentClassName}
        contentRef={setMenuRef}
        id={menuId}
        offset={offset}
        onKeyDown={handleMenuKeyDown}
        onOpenChange={onOpenChange}
        open={open}
        placement={placement}
        role="menu"
        insideRefs={insideRefs}
      >
        {children}
      </FloatingLayer>
    </>
  );
}
