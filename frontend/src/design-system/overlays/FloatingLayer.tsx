import { useCallback, useEffect, useRef, type HTMLAttributes, type ReactNode, type RefObject } from 'react';
import { Portal } from './Portal';
import { Presence } from './Presence';
import { useFloatingLayer, type FloatingAnchorPoint, type FloatingPlacement } from './useFloatingLayer';

export type FloatingLayerProps = Omit<HTMLAttributes<HTMLDivElement>, 'children'> & {
  anchorRef: RefObject<HTMLElement | null>;
  anchorPoint?: FloatingAnchorPoint;
  children: ReactNode;
  contentClassName?: string;
  contentRef?: RefObject<HTMLDivElement | null>;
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

function assignRef<T>(ref: RefObject<T | null> | undefined, value: T | null) {
  if (ref) {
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
  offset,
  onOpenChange,
  open,
  placement,
  ...props
}: FloatingLayerProps) {
  const localContentRef = useRef<HTMLDivElement>(null);
  const { dataPlacement, floatingStyle, updatePosition } = useFloatingLayer({
    anchorRef,
    anchorPoint,
    contentRef: localContentRef,
    enabled: open,
    offset,
    placement
  });
  const setContentRef = useCallback((node: HTMLDivElement | null) => {
    localContentRef.current = node;
    assignRef(forwardedContentRef, node);
    if (node) {
      window.requestAnimationFrame(updatePosition);
    }
  }, [forwardedContentRef, updatePosition]);

  useEffect(() => {
    if (!open || typeof document === 'undefined') {
      return undefined;
    }

    const containsTarget = (target: EventTarget | null) =>
      target instanceof Node && Boolean(anchorRef.current?.contains(target) || localContentRef.current?.contains(target));
    const dismissOutside = (event: Event) => {
      if (closeOnOutsidePointer && !containsTarget(event.target)) {
        onOpenChange?.(false);
      }
    };
    const dismissEscape = (event: KeyboardEvent) => {
      if (closeOnEscape && event.key === 'Escape') {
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
  }, [anchorRef, closeOnEscape, closeOnOutsidePointer, onOpenChange, open]);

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
            className={joinClassNames('ds-floating-layer', className)}
            data-placement={dataPlacement}
            data-state={state}
            style={{ ...floatingStyle, ...props.style }}
          >
            {contentClassName ? <div className={contentClassName}>{children}</div> : children}
          </div>
        </Portal>
      )}
    </Presence>
  );
}
