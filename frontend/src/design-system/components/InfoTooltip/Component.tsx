import { useCallback, useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { CircleHelp } from 'lucide-react';
import type { InfoTooltipProps } from './types';

const TOOLTIP_GAP = 8;
const TOOLTIP_MARGIN = 16;
const TOOLTIP_MAX_WIDTH = 320;
const TOOLTIP_MIN_WIDTH = 160;

function getTooltipStyle(trigger: HTMLButtonElement | null): CSSProperties {
  if (!trigger || typeof window === 'undefined') {
    return {};
  }

  const rect = trigger.getBoundingClientRect();
  const viewportWidth = window.innerWidth || document.documentElement.clientWidth;
  const width = Math.min(TOOLTIP_MAX_WIDTH, Math.max(TOOLTIP_MIN_WIDTH, viewportWidth - TOOLTIP_MARGIN * 2));
  const centeredLeft = rect.left + rect.width / 2 - width / 2;
  const maxLeft = Math.max(TOOLTIP_MARGIN, viewportWidth - width - TOOLTIP_MARGIN);

  return {
    left: Math.min(Math.max(centeredLeft, TOOLTIP_MARGIN), maxLeft),
    top: rect.bottom + TOOLTIP_GAP,
    width
  };
}

export function InfoTooltip({ label = '说明', content, className }: InfoTooltipProps) {
  const tooltipId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [tooltipStyle, setTooltipStyle] = useState<CSSProperties>({});
  const canUseDom = typeof document !== 'undefined';

  const updateTooltipPosition = useCallback(() => {
    setTooltipStyle(getTooltipStyle(triggerRef.current));
  }, []);

  useEffect(() => {
    if (!open) {
      return undefined;
    }

    updateTooltipPosition();
    window.addEventListener('resize', updateTooltipPosition);
    window.addEventListener('scroll', updateTooltipPosition, true);

    return () => {
      window.removeEventListener('resize', updateTooltipPosition);
      window.removeEventListener('scroll', updateTooltipPosition, true);
    };
  }, [open, updateTooltipPosition]);

  const showTooltip = () => {
    updateTooltipPosition();
    setOpen(true);
  };

  const hideTooltip = () => {
    setOpen(false);
  };

  const tooltip = (
    <span
      className={`ds-info-tooltip__content${open ? ' ds-info-tooltip__content--visible' : ''}`}
      id={tooltipId}
      role="tooltip"
      style={tooltipStyle}
    >
      {content}
    </span>
  );

  return (
    <span className={className ? `ds-info-tooltip ${className}` : 'ds-info-tooltip'}>
      <button
        aria-describedby={tooltipId}
        aria-label={label}
        className="ds-info-tooltip__trigger"
        onBlur={hideTooltip}
        onFocus={showTooltip}
        onMouseEnter={showTooltip}
        onMouseLeave={hideTooltip}
        ref={triggerRef}
        type="button"
      >
        <CircleHelp aria-hidden className="ds-info-tooltip__icon" />
      </button>
      {canUseDom ? createPortal(tooltip, document.body) : tooltip}
    </span>
  );
}
