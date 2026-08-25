import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Tooltip } from '../../overlays/Tooltip';
import './TruncatedText.css';

const overflowCallbacks = new WeakMap<Element, () => void>();
let sharedOverflowObserver: ResizeObserver | undefined;

function observeOverflow(element: Element, callback: () => void) {
  if (typeof ResizeObserver === 'undefined') return undefined;
  sharedOverflowObserver ??= new ResizeObserver((entries) => {
    for (const entry of entries) overflowCallbacks.get(entry.target)?.();
  });
  overflowCallbacks.set(element, callback);
  sharedOverflowObserver.observe(element);
  return () => {
    sharedOverflowObserver?.unobserve(element);
    overflowCallbacks.delete(element);
  };
}

export type TruncatedTextProps = {
  children?: ReactNode;
  className?: string;
  text: string;
};

function joinClassNames(...values: Array<string | undefined>) {
  return values.filter(Boolean).join(' ');
}

export function TruncatedText({ children, className, text }: TruncatedTextProps) {
  const triggerRef = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const [overflowing, setOverflowing] = useState(false);

  const measureOverflow = useCallback(() => {
    const trigger = triggerRef.current;
    const nextOverflowing = Boolean(trigger && trigger.scrollWidth > trigger.clientWidth + 1);
    setOverflowing(nextOverflowing);
    if (!nextOverflowing) setOpen(false);
    return nextOverflowing;
  }, []);

  useLayoutEffect(() => {
    measureOverflow();
    const trigger = triggerRef.current;
    return trigger ? observeOverflow(trigger, measureOverflow) : undefined;
  }, [measureOverflow, text]);

  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen) {
      setOpen(false);
      return;
    }
    setOpen(measureOverflow());
  }

  return (
    <Tooltip
      contentClassName="ds-truncated-text__tooltip-content"
      onOpenChange={handleOpenChange}
      open={open}
      trigger={(
        <span
          className={joinClassNames('ds-truncated-text', className)}
          data-overflowing={overflowing || undefined}
          ref={triggerRef}
          tabIndex={overflowing ? 0 : undefined}
        >
          {children ?? text}
        </span>
      )}
    >
      {text}
    </Tooltip>
  );
}
