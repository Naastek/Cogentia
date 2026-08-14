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
