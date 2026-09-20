import { useCallback, useLayoutEffect, useState, type CSSProperties, type RefObject } from 'react';

export type FloatingPlacement =
  | 'top'
  | 'top-start'
  | 'top-end'
  | 'bottom'
  | 'bottom-start'
  | 'bottom-end'
  | 'left'
  | 'left-start'
  | 'left-end'
  | 'right'
  | 'right-start'
  | 'right-end';

export type UseFloatingLayerOptions = {
  anchorRef: RefObject<HTMLElement | null>;
  anchorPoint?: FloatingAnchorPoint;
  contentElement?: HTMLElement | null;
  contentRef: RefObject<HTMLElement | null>;
  enabled: boolean;
  offset?: number;
  placement?: FloatingPlacement;
};

export type FloatingAnchorPoint = {
  x: number;
  y: number;
};

type FloatingPosition = {
  placement: FloatingPlacement;
  style: CSSProperties;
};

const viewportPadding = 8;

function viewportSize() {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { height: 0, width: 0 };
  }

  return {
    height: window.innerHeight || document.documentElement.clientHeight,
    width: window.innerWidth || document.documentElement.clientWidth
  };
}

function oppositePlacement(placement: FloatingPlacement): FloatingPlacement {
  if (placement.startsWith('top')) {
    return placement.replace('top', 'bottom') as FloatingPlacement;
  }
  if (placement.startsWith('bottom')) {
    return placement.replace('bottom', 'top') as FloatingPlacement;
  }
  if (placement.startsWith('left')) {
    return placement.replace('left', 'right') as FloatingPlacement;
  }
  return placement.replace('right', 'left') as FloatingPlacement;
}

function isVertical(placement: FloatingPlacement) {
  return placement.startsWith('top') || placement.startsWith('bottom');
}

function alignedOffset(start: number, size: number, floatingSize: number, placement: FloatingPlacement) {
  if (placement.endsWith('-start')) {
    return start;
  }
  if (placement.endsWith('-end')) {
    return start + size - floatingSize;
  }
  return start + (size - floatingSize) / 2;
}

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(Math.max(value, minimum), Math.max(minimum, maximum));
}

function measuredFloatingRect(element: HTMLElement) {
  const rect = element.getBoundingClientRect();
  // getBoundingClientRect includes CSS transforms. Floating layers animate with a
  // transform, so use the layout box for collision math while retaining the rect
  // fallback that also works in environments without layout metrics.
  return {
    ...rect,
    height: element.offsetHeight || rect.height,
    width: element.offsetWidth || rect.width
  } as DOMRect;
}

function calculatePosition(
  anchor: DOMRect,
  floating: DOMRect,
  requestedPlacement: FloatingPlacement,
  offset: number
): FloatingPosition {
  const viewport = viewportSize();
  const width = Math.max(0, floating.width);
  const height = Math.max(0, floating.height);
  const primarySpace = isVertical(requestedPlacement)
    ? requestedPlacement.startsWith('top')
      ? anchor.top - viewportPadding
      : viewport.height - anchor.bottom - viewportPadding
    : requestedPlacement.startsWith('left')
      ? anchor.left - viewportPadding
      : viewport.width - anchor.right - viewportPadding;
  const neededSpace = isVertical(requestedPlacement) ? height + offset : width + offset;
  const opposite = oppositePlacement(requestedPlacement);
  const oppositeSpace = isVertical(opposite)
    ? opposite.startsWith('top')
      ? anchor.top - viewportPadding
      : viewport.height - anchor.bottom - viewportPadding
    : opposite.startsWith('left')
      ? anchor.left - viewportPadding
      : viewport.width - anchor.right - viewportPadding;
  const placement = primarySpace < neededSpace && oppositeSpace > primarySpace ? opposite : requestedPlacement;

  let top: number;
  let left: number;
  if (placement.startsWith('top')) {
    top = anchor.top - height - offset;
    left = alignedOffset(anchor.left, anchor.width, width, placement);
  } else if (placement.startsWith('bottom')) {
    top = anchor.bottom + offset;
    left = alignedOffset(anchor.left, anchor.width, width, placement);
  } else if (placement.startsWith('left')) {
    left = anchor.left - width - offset;
    top = alignedOffset(anchor.top, anchor.height, height, placement);
  } else {
    left = anchor.right + offset;
    top = alignedOffset(anchor.top, anchor.height, height, placement);
  }

  return {
    placement,
    style: {
      left: clamp(left, viewportPadding, viewport.width - width - viewportPadding),
      maxHeight: `calc(100vh - ${viewportPadding * 2}px)`,
      maxWidth: `calc(100vw - ${viewportPadding * 2}px)`,
      position: 'fixed',
      top: clamp(top, viewportPadding, viewport.height - height - viewportPadding),
      zIndex: 'var(--z-dropdown)'
    }
  };
}

export function useFloatingLayer({
  anchorRef,
  anchorPoint,
  contentElement,
  contentRef,
  enabled,
  offset = 8,
  placement = 'bottom-start'
}: UseFloatingLayerOptions) {
  const [position, setPosition] = useState<FloatingPosition>(() => ({
    placement,
    style: { left: viewportPadding, position: 'fixed', top: viewportPadding, zIndex: 'var(--z-dropdown)' }
  }));
  const [isPositioned, setIsPositioned] = useState(false);

  const updatePosition = useCallback(() => {
    const content = contentElement ?? contentRef.current;
    if ((!anchorRef.current && !anchorPoint) || !content || typeof window === 'undefined') {
      return;
    }

    const anchorRect = anchorPoint
      ? new DOMRect(anchorPoint.x, anchorPoint.y, 0, 0)
      : anchorRef.current!.getBoundingClientRect();
    const nextPosition = calculatePosition(anchorRect, measuredFloatingRect(content), placement, offset);
    // Portals leave the anchor's stacking context. A menu opened inside a
    // modal (or another floating layer) must stay above that owning surface.
    let parent = anchorRef.current;
    let ancestorLayer = 0;
    while (parent) {
      const layer = Number.parseInt(window.getComputedStyle(parent).zIndex, 10);
      if (Number.isFinite(layer)) ancestorLayer = Math.max(ancestorLayer, layer);
      parent = parent.parentElement;
    }
    if (ancestorLayer > 0) {
      const dropdownLayer = Number.parseInt(window.getComputedStyle(document.documentElement).getPropertyValue('--z-dropdown'), 10) || 1000;
      nextPosition.style.zIndex = Math.max(dropdownLayer, ancestorLayer + 1);
    }
    setPosition(nextPosition);
    setIsPositioned(true);
  }, [anchorPoint, anchorRef, contentElement, contentRef, offset, placement]);

  useLayoutEffect(() => {
    if (!enabled || typeof window === 'undefined') {
      return undefined;
    }

    setIsPositioned(false);
    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    const observer = contentElement && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updatePosition) : null;
    if (observer && contentElement) {
      observer.observe(contentElement);
      if (!anchorPoint && anchorRef.current) {
        observer.observe(anchorRef.current);
      }
    }
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
      observer?.disconnect();
    };
  }, [anchorPoint, anchorRef, contentElement, enabled, updatePosition]);

  return { dataPlacement: position.placement, floatingStyle: position.style, isPositioned, updatePosition };
}
