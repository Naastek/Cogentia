import { useCallback, useEffect, useRef, useState, type HTMLAttributes, type ReactNode, type Ref, type RefObject } from 'react';
import { Portal } from './Portal';
import { Presence } from './Presence';
import { useFloatingLayer, type FloatingAnchorPoint, type FloatingPlacement } from './useFloatingLayer';

export type FloatingLayerProps = Omit<HTMLAttributes<HTMLDivElement>, 'children'> & {
  anchorRef: RefObject<HTMLElement | null>;
  anchorPoint?: FloatingAnchorPoint;
  children: ReactNode;
  contentClassName?: string;
  contentRef?: Ref<HTMLDivElement>;
  /** Portaled descendants that count as inside this layer for outside-pointer dismissal. */
  insideRefs?: ReadonlyArray<RefObject<HTMLElement | null>>;
  closeOnEscape?: boolean;
  closeOnOutsidePointer?: boolean;
  closeOnViewportChange?: boolean;
  offset?: number;
  onOpenChange?: (open: boolean) => void;
  open: boolean;
  placement?: FloatingPlacement;
};

function joinClassNames(...values: Array<string | undefined>) {
  return values.filter(Boolean).join(' ');
}

function assignRef<T>(ref: Ref<T> | undefined, value: T | null) {
  if (typeof ref === 'function') {
    ref(value);
  } else if (ref) {
    (ref as { current: T | null }).current = value;
  }
}

export function FloatingLayer({
  anchorRef,
  anchorPoint,
  children,
  className,
  closeOnEscape = true,
  closeOnOutsidePointer = true,
  closeOnViewportChange = false,
  contentClassName,
  contentRef: forwardedContentRef,
  insideRefs = [],
  offset,
  onOpenChange,
  open,
  placement,
  ...props
}: FloatingLayerProps) {
  const localContentRef = useRef<HTMLDivElement>(null);
  const [contentElement, setContentElement] = useState<HTMLDivElement | null>(null);
  const { dataPlacement, floatingStyle, isPositioned } = useFloatingLayer({
    anchorRef,
    anchorPoint,
    contentElement,
    contentRef: localContentRef,
    enabled: open,
    offset,
    placement
  });
  const setContentRef = useCallback((node: HTMLDivElement | null) => {
    localContentRef.current = node;
    setContentElement(node);
    assignRef(forwardedContentRef, node);
  }, [forwardedContentRef]);

  useEffect(() => {
    if (!open || typeof document === 'undefined') {
      return undefined;
    }

    const containsTarget = (target: EventTarget | null) =>
      target instanceof Node && Boolean(
        anchorRef.current?.contains(target)
        || localContentRef.current?.contains(target)
        || insideRefs.some((ref) => ref.current?.contains(target))
      );
    const dismissOutside = (event: Event) => {
      if (closeOnOutsidePointer && !containsTarget(event.target)) {
        onOpenChange?.(false);
      }
    };
    const dismissEscape = (event: KeyboardEvent) => {
      if (closeOnEscape && !event.defaultPrevented && event.key === 'Escape') {
        event.preventDefault();
        onOpenChange?.(false);
      }
    };
    const usePointerEvents = typeof window !== 'undefined' && 'PointerEvent' in window;
    document.addEventListener(usePointerEvents ? 'pointerdown' : 'mousedown', dismissOutside);
    document.addEventListener('keydown', dismissEscape);
    return () => {
      document.removeEventListener(usePointerEvents ? 'pointerdown' : 'mousedown', dismissOutside);
      document.removeEventListener('keydown', dismissEscape);
    };
  }, [anchorRef, closeOnEscape, closeOnOutsidePointer, insideRefs, onOpenChange, open]);

  useEffect(() => {
    if (!open || !closeOnViewportChange || typeof window === 'undefined') {
      return undefined;
    }
    const close = () => onOpenChange?.(false);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [closeOnViewportChange, onOpenChange, open]);

  return (
    <Presence present={open} preset="floating">
      {(state) => (
        <Portal>
          <div
            {...props}
            ref={setContentRef}
            className={joinClassNames('ds-floating-layer', 'ds-scrollarea', className)}
            data-placement={dataPlacement}
            data-state={state}
            style={{ ...floatingStyle, ...props.style, visibility: isPositioned ? undefined : 'hidden' }}
          >
            {contentClassName ? <div className={contentClassName}>{children}</div> : children}
          </div>
        </Portal>
      )}
    </Presence>
  );
}
