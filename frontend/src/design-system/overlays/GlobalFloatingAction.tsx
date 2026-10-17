import { useCallback, useLayoutEffect, useRef, useState, type HTMLAttributes, type ReactNode } from 'react';
import { Portal } from './Portal';

export type GlobalFloatingActionProps = HTMLAttributes<HTMLDivElement> & {
  /** Selector for fixed or sticky regions that must remain operable above the launcher. */
  avoidanceSelector?: string;
  /** Minimum visible space, in CSS pixels, between the launcher and a protected region. */
  avoidanceGap?: number;
  children: ReactNode;
};

function joinClassNames(...values: Array<string | undefined>) {
  return values.filter(Boolean).join(' ');
}

function rectsOverlapHorizontally(left: DOMRect, right: DOMRect) {
  return left.left < right.right && right.left < left.right;
}

function launcherAnchor(root: HTMLDivElement) {
  return root.querySelector<HTMLElement>('[data-global-floating-action-anchor], button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])') ?? root;
}

function focusedAvoidanceTarget(root: HTMLDivElement) {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || active === document.body || active === document.documentElement || root.contains(active)) return null;
  // Route landmarks and embedded previews can receive focus without being controls.
  // Moving above their full bounds would push the launcher out of the viewport.
  const controlSelector = 'button, input, select, textarea, a[href], [contenteditable="true"], [role="button"], [role="textbox"], [role="combobox"], [role="checkbox"], [role="radio"], [role="switch"], [role="slider"], [role="spinbutton"], [role="tab"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="gridcell"]';
  if (!active.matches(controlSelector)) return null;
  const rect = active.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 ? active : null;
}

/**
 * Mounts a viewport-anchored action outside page clipping and stacking contexts.
 * Modal and dialog layers intentionally remain above this shared launcher layer.
 */
export function GlobalFloatingAction({
  avoidanceGap = 8,
  avoidanceSelector = '[data-floating-action-avoidance]',
  children,
  className,
  style,
  ...props
}: GlobalFloatingActionProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const offsetRef = useRef(0);
  const anchorTranslateRef = useRef<{ node: HTMLElement; value: string } | null>(null);
  const [avoidanceOffset, setAvoidanceOffset] = useState(0);
  const [portalRoot, setPortalRoot] = useState<HTMLDivElement | null>(null);
  const setRoot = useCallback((node: HTMLDivElement | null) => {
    rootRef.current = node;
    setPortalRoot(node);
  }, []);

  useLayoutEffect(() => {
    if (typeof document === 'undefined') return undefined;

    const updateAvoidanceOffset = () => {
      const root = rootRef.current;
      if (!root) return;
      const anchor = launcherAnchor(root);
      if (anchorTranslateRef.current?.node !== anchor) {
        if (anchorTranslateRef.current) anchorTranslateRef.current.node.style.translate = anchorTranslateRef.current.value;
        anchorTranslateRef.current = { node: anchor, value: anchor.style.translate };
      }
      const anchorRect = anchor.getBoundingClientRect();
      if (anchorRect.width <= 0 || anchorRect.height <= 0) return;
      const unshiftedAnchorRect = new DOMRect(
        anchorRect.x,
        anchorRect.y + offsetRef.current,
        anchorRect.width,
        anchorRect.height
      );
      const focused = focusedAvoidanceTarget(root);
      const protectedRegions = [
        ...Array.from(document.querySelectorAll<HTMLElement>(avoidanceSelector)),
        ...(focused ? [focused] : [])
      ];
      const nextOffset = protectedRegions
        .map((region) => region.getBoundingClientRect())
        .filter((region) => region.width > 0 && region.height > 0 && rectsOverlapHorizontally(unshiftedAnchorRect, region))
        .reduce((largestOffset, region) => {
          if (unshiftedAnchorRect.bottom <= region.top || unshiftedAnchorRect.top >= region.bottom) return largestOffset;
          return Math.max(largestOffset, unshiftedAnchorRect.bottom - region.top + avoidanceGap);
        }, 0);

      offsetRef.current = nextOffset;
      anchor.style.translate = nextOffset > 0 ? `0 -${nextOffset}px` : anchorTranslateRef.current.value;
      setAvoidanceOffset((current) => current === nextOffset ? current : nextOffset);
    };

    updateAvoidanceOffset();
    window.addEventListener('resize', updateAvoidanceOffset);
    window.addEventListener('scroll', updateAvoidanceOffset, true);
    window.visualViewport?.addEventListener('resize', updateAvoidanceOffset);
    window.visualViewport?.addEventListener('scroll', updateAvoidanceOffset);

    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updateAvoidanceOffset);
    let observedAnchor: HTMLElement | null = null;
    let observedFocus: HTMLElement | null = null;
    let focusUpdateFrame: number | null = null;
    const observeAnchor = () => {
      const root = rootRef.current;
      if (!root) return;
      const anchor = launcherAnchor(root);
      if (observedAnchor === anchor) return;
      if (observedAnchor) observer?.unobserve(observedAnchor);
      observer?.observe(anchor);
      observedAnchor = anchor;
    };
    const observeTargets = () => {
      document.querySelectorAll<HTMLElement>(avoidanceSelector).forEach((region) => observer?.observe(region));
    };
    const observeFocus = () => {
      const root = rootRef.current;
      const focused = root ? focusedAvoidanceTarget(root) : null;
      if (observedFocus === focused) return;
      if (observedFocus) observer?.unobserve(observedFocus);
      if (focused) observer?.observe(focused);
      observedFocus = focused;
    };
    const updateForFocus = () => {
      observeFocus();
      updateAvoidanceOffset();
    };
    const scheduleFocusUpdate = () => {
      if (focusUpdateFrame !== null) window.cancelAnimationFrame(focusUpdateFrame);
      focusUpdateFrame = window.requestAnimationFrame(() => {
        focusUpdateFrame = null;
        updateForFocus();
      });
    };
    observeTargets();
    observeAnchor();
    updateForFocus();
    document.addEventListener('focusin', updateForFocus);
    document.addEventListener('focusout', scheduleFocusUpdate);
    const mutationObserver = typeof MutationObserver === 'undefined' ? null : new MutationObserver(() => {
      observeTargets();
      observeAnchor();
      observeFocus();
      updateAvoidanceOffset();
    });
    mutationObserver?.observe(document.body, {
      attributeFilter: ['data-floating-action-avoidance'],
      attributes: true,
      childList: true,
      subtree: true
    });

    return () => {
      window.removeEventListener('resize', updateAvoidanceOffset);
      window.removeEventListener('scroll', updateAvoidanceOffset, true);
      window.visualViewport?.removeEventListener('resize', updateAvoidanceOffset);
      window.visualViewport?.removeEventListener('scroll', updateAvoidanceOffset);
      document.removeEventListener('focusin', updateForFocus);
      document.removeEventListener('focusout', scheduleFocusUpdate);
      if (focusUpdateFrame !== null) window.cancelAnimationFrame(focusUpdateFrame);
      observer?.disconnect();
      mutationObserver?.disconnect();
      if (anchorTranslateRef.current) {
        anchorTranslateRef.current.node.style.translate = anchorTranslateRef.current.value;
        anchorTranslateRef.current = null;
      }
    };
  }, [avoidanceGap, avoidanceSelector, portalRoot]);

  return (
    <Portal>
      <div
        {...props}
        data-floating-action-avoidance-offset={avoidanceOffset || undefined}
        className={joinClassNames('ds-global-floating-action', className)}
        ref={setRoot}
        style={{ ...style, zIndex: 'var(--z-dropdown)' }}
      >
        {children}
      </div>
    </Portal>
  );
}
