import { useEffect, useRef, type HTMLAttributes, type KeyboardEvent } from 'react';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])'
].join(', ');

function getFocusableElements(container: HTMLElement) {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (element) => !element.hasAttribute('aria-hidden')
  );
}

/**
 * React portals preserve event bubbling but move their DOM outside a modal's
 * surface. Follow open aria-controls relationships so a modal can still trap
 * Tab from a dialog or menu that it owns through a portal.
 */
function controlledPortalContaining(container: HTMLElement, target: HTMLElement, visited = new Set<string>()): HTMLElement | null {
  for (const controller of Array.from(container.querySelectorAll<HTMLElement>('[aria-controls]'))) {
    const id = controller.getAttribute('aria-controls');
    if (!id || visited.has(id)) continue;
    visited.add(id);
    const controlled = document.getElementById(id);
    if (!controlled) continue;
    if (!container.contains(controlled) && controlled.contains(target)) return controlled;
    const nested = controlledPortalContaining(controlled, target, visited);
    if (nested) return nested;
  }
  return null;
}

type FocusTrapProps = HTMLAttributes<HTMLDivElement> & {
  active?: boolean;
  onEscapeKeyDown?: () => void;
};

export function FocusTrap({ active = true, children, onEscapeKeyDown, onKeyDown, ...props }: FocusTrapProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!active || !ref.current) {
      return undefined;
    }

    const previousActiveElement = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusableElements = getFocusableElements(ref.current);
    const requestedFocus = ref.current.querySelector<HTMLElement>('[data-autofocus="true"]');
    const nextFocus = requestedFocus && focusableElements.includes(requestedFocus) ? requestedFocus : (focusableElements[0] ?? ref.current);
    nextFocus.focus();

    return () => {
      previousActiveElement?.focus();
    };
  }, [active]);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    onKeyDown?.(event);
    if (event.defaultPrevented || !active || !ref.current) {
      return;
    }

    if (event.key === 'Escape') {
      event.preventDefault();
      onEscapeKeyDown?.();
      return;
    }

    if (event.key !== 'Tab') {
      return;
    }

    const focusableElements = getFocusableElements(ref.current);
    if (focusableElements.length === 0) {
      event.preventDefault();
      ref.current.focus();
      return;
    }

    const first = focusableElements[0];
    const last = focusableElements[focusableElements.length - 1];
    const activeElement = document.activeElement;

    if (activeElement instanceof HTMLElement) {
      const portal = controlledPortalContaining(ref.current, activeElement);
      if (portal) {
        const portalFocusableElements = getFocusableElements(portal);
        const portalFirst = portalFocusableElements[0];
        const portalLast = portalFocusableElements[portalFocusableElements.length - 1];
        if (event.shiftKey && activeElement === portalFirst) {
          event.preventDefault();
          last.focus();
          return;
        }
        if (!event.shiftKey && activeElement === portalLast) {
          event.preventDefault();
          first.focus();
          return;
        }
      }
    }

    if (event.shiftKey && activeElement === first) {
      event.preventDefault();
      last.focus();
      return;
    }

    if (!event.shiftKey && activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <div {...props} onKeyDown={handleKeyDown} ref={ref} tabIndex={-1}>
      {children}
    </div>
  );
}
