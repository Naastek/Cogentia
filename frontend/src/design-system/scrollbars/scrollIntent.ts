const scrollable = /^(auto|scroll|overlay)$/;
const gestureOwner = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="separator"], [role="slider"], [draggable="true"], [data-ds-gesture-owner]';

function ownsTouch(viewport: HTMLElement, target: EventTarget | null) {
  if (!(target instanceof Element) || target.closest(gestureOwner)) return false;
  if (target.closest('[data-ds-scrollport], .ds-scrollarea') !== viewport) return false;
  for (let node: Element | null = target; node && node !== viewport; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (style.touchAction === 'none') return false;
    if ((scrollable.test(style.overflowX) && node.scrollWidth > node.clientWidth) ||
      (scrollable.test(style.overflowY) && node.scrollHeight > node.clientHeight)) return false;
  }
  const selection = viewport.ownerDocument.getSelection();
  return !selection || selection.isCollapsed || !viewport.contains(selection.anchorNode);
}

/** Consume the delta once, forwarding the remainder through the real scroll chain. */
export function scrollChain(viewport: HTMLElement, horizontal: boolean, delta: number) {
  const doc = viewport.ownerDocument;
  let remaining = delta;
  let handled = false;
  for (let target: HTMLElement | null = viewport; target && Math.abs(remaining) > 0.5; target = target.parentElement) {
    const style = getComputedStyle(target);
    const root = target === doc.documentElement;
    const overflow = horizontal ? style.overflowX : style.overflowY;
    const bodyOverflow = root ? getComputedStyle(doc.body)[horizontal ? 'overflowX' : 'overflowY'] : '';
    const eligible = root ? !/^(hidden|clip)$/.test(overflow) && !/^(hidden|clip)$/.test(bodyOverflow) : scrollable.test(overflow);
    if (!eligible) continue;
    const current = horizontal ? target.scrollLeft : target.scrollTop;
    const maximum = Math.max(0, horizontal ? target.scrollWidth - target.clientWidth : target.scrollHeight - target.clientHeight);
    const next = Math.max(0, Math.min(maximum, current + remaining));
    if (horizontal) target.scrollLeft = next;
    else target.scrollTop = next;
    const consumed = (horizontal ? target.scrollLeft : target.scrollTop) - current;
    remaining -= consumed;
    handled ||= Math.abs(consumed) > 0;
    if (/^(contain|none)$/.test(horizontal ? style.overscrollBehaviorX : style.overscrollBehaviorY)) return true;
  }
  return handled;
}

/** One wheel gesture has one axis, even when a trackpad emits diagonal deltas. */
export function wheelIntent(viewport: HTMLElement, show: () => void) {
  let horizontal = false;
  let lastTime = -Infinity;
  let shifted = false;
  return (event: WheelEvent) => {
    // Browsers use Ctrl+wheel for pinch zoom. Leave that entire gesture native.
    if (event.defaultPrevented || event.ctrlKey || event.metaKey) return;
    const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientHeight : 1;
    const dx = (event.deltaX || (event.shiftKey ? event.deltaY : 0)) * scale;
    const dy = (event.shiftKey ? 0 : event.deltaY) * scale;
    if (!dx && !dy) return;
    if (event.timeStamp - lastTime > 180 || shifted !== event.shiftKey) horizontal = Math.abs(dx) > Math.abs(dy);
    shifted = event.shiftKey;
    lastTime = event.timeStamp;
    scrollChain(viewport, horizontal, horizontal ? dx : dy);
    // Do not fall back to a native diagonal scroll when the chosen axis is at its edge.
    event.preventDefault();
    show();
  };
}

/** Vertical scrolling and pinch zoom stay native; only horizontal table drags are owned here. */
export function attachTableTouch(viewport: HTMLElement, signal: AbortSignal) {
  attachTouch(viewport, viewport, signal);
}

/** A first touch can hit a rail after mouse hover, before input modality changes. */
export function attachRailTouch(track: HTMLElement, viewport: HTMLElement, signal: AbortSignal) {
  attachTouch(track, viewport, signal);
}

function attachTouch(surface: HTMLElement, viewport: HTMLElement, signal: AbortSignal) {
  const rail = surface !== viewport;
  let drag: { id: number; x: number; y: number; lastX: number; lastY: number; left: number; axis?: 'x' | 'y'; startedAt: number } | undefined;
  let suppressClick = false;
  const options = { signal };
  surface.addEventListener('touchstart', event => {
    suppressClick = false;
    if (event.touches.length !== 1) { drag = undefined; return; }
    if (!rail && !ownsTouch(viewport, event.target)) { drag = undefined; return; }
    if (!rail && viewport.scrollWidth <= viewport.clientWidth) return;
    const touch = event.touches[0]!;
    drag = { id: touch.identifier, x: touch.clientX, y: touch.clientY, lastX: touch.clientX, lastY: touch.clientY, left: viewport.scrollLeft, startedAt: event.timeStamp };
  }, { ...options, passive: true });
  surface.addEventListener('touchmove', event => {
    if (event.touches.length !== 1) { drag = undefined; return; }
    const touch = event.touches[0]!;
    if (!drag || drag.id !== touch.identifier) return;
    const dx = touch.clientX - drag.x;
    const dy = touch.clientY - drag.y;
    if (!drag.axis) {
      // A long press belongs to native text selection, not a delayed table drag.
      if (!rail && event.timeStamp - drag.startedAt > 350) { drag = undefined; return; }
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return;
      if (!rail && Math.abs(dy) >= Math.abs(dx)) { drag = undefined; return; }
      drag.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
    }
    if (!event.cancelable) { drag = undefined; return; }
    // Cancel only the established single-finger gesture owned by this surface.
    // No pointer capture or ancestor touch-action restriction affects child controls.
    event.preventDefault();
    suppressClick = true;
    if (rail) scrollChain(viewport, drag.axis === 'x', drag.axis === 'x' ? drag.lastX - touch.clientX : drag.lastY - touch.clientY);
    else viewport.scrollLeft = drag.left - dx;
    drag.lastX = touch.clientX; drag.lastY = touch.clientY;
  }, { ...options, passive: false });
  const finish = () => { drag = undefined; };
  surface.addEventListener('touchend', finish, options);
  surface.addEventListener('touchcancel', finish, options);
  surface.addEventListener('click', event => {
    if (!suppressClick || event.detail === 0) return;
    suppressClick = false;
    event.preventDefault();
    event.stopPropagation();
  }, { ...options, capture: true });
}
