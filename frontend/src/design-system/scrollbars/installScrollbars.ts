import { SCROLLBAR_HIT_SIZE, SCROLLBAR_IDLE_MS, scrollbarGeometry, scrollbarKeyOffset } from './geometry';
import { registerScrollbarRail, unregisterScrollbarRail } from './scrollbarTarget';
import { attachRailTouch, attachTableTouch, scrollChain, wheelIntent } from './scrollIntent';

const candidates = '.ds-scrollarea,textarea';
const scrollable = /^(auto|scroll|overlay)$/;
let nextId = 0;

type Scrollport = ReturnType<typeof attachScrollbars>;

/** Rails live outside React-owned content, preserving listbox/textarea semantics and layout. */
function attachScrollbars(viewport: HTMLElement, schedule: () => void) {
  const doc = viewport.ownerDocument;
  const root = viewport === doc.documentElement;
  const previousId = viewport.id;
  let ownsTabIndex = false;
  if (!previousId) viewport.id = `ds-scrollport-${++nextId}`;
  viewport.dataset.dsScrollport = '';
  const bars = [true, false].map(horizontal => {
    const track = doc.createElement('div');
    track.className = 'ds-scrollbar';
    track.dataset.axis = horizontal ? 'x' : 'y';
    track.dataset.dsScrollbar = '';
    // Keyboard stays on the real viewport, inside any owning dialog's focus scope.
    track.setAttribute('aria-hidden', 'true');
    track.dataset.scrollport = viewport.id;
    registerScrollbarRail(track, viewport);
    const thumb = doc.createElement('span');
    thumb.className = 'ds-scrollbar__thumb';
    track.append(thumb);
    doc.body.append(track);
    return { horizontal, track, thumb, geometry: scrollbarGeometry(0, 0, 0, false) };
  });
  let idle: ReturnType<typeof setTimeout> | undefined;
  let dragging: { pointer: number; start: number; offset: number; bar: typeof bars[number] } | undefined;
  let hovering = false;
  let disposed = false;
  let dirty = true;
  let clip = { left: 0, top: 0, width: 0, height: 0 };

  function show() {
    clearTimeout(idle);
    for (const { track } of bars) track.dataset.active = 'true';
    idle = setTimeout(() => {
      if (!dragging && !hovering) for (const { track } of bars) track.dataset.active = 'false';
    }, SCROLLBAR_IDLE_MS);
  }
  function offset(horizontal: boolean) { return horizontal ? viewport.scrollLeft : viewport.scrollTop; }
  function scrollTo(horizontal: boolean, value: number) {
    if (horizontal) viewport.scrollLeft = value;
    else viewport.scrollTop = value;
    show();
    updateThumbs();
  }
  function updateThumbs() {
    for (const { thumb, horizontal, geometry } of bars) {
      const current = Math.max(0, Math.min(geometry.maximum, offset(horizontal)));
      thumb.style.transform = `translate${horizontal ? 'X' : 'Y'}(${geometry.maximum ? current / geometry.maximum * geometry.travel : 0}px)`;
    }
  }
  function measure() {
    if (disposed) return;
    const rect = viewport.getBoundingClientRect();
    let left = root ? 0 : rect.left + viewport.clientLeft;
    let top = root ? 0 : rect.top + viewport.clientTop;
    let right = left + viewport.clientWidth;
    let bottom = top + viewport.clientHeight;
    // Keep rails within all ancestor clipping scrollports, including nested tables and dialogs.
    let layer = Number.parseInt(getComputedStyle(doc.documentElement).getPropertyValue('--z-table-header'), 10) || 110;
    for (let parent: HTMLElement | null = viewport; parent && parent !== doc.body; parent = parent.parentElement) {
      const style = getComputedStyle(parent);
      layer = Math.max(layer, Number.parseInt(style.zIndex, 10) || 0);
      if (parent === viewport) continue;
      const bounds = parent.getBoundingClientRect();
      if (style.overflowX !== 'visible' && style.overflowX !== 'unset') {
        left = Math.max(left, bounds.left + parent.clientLeft);
        right = Math.min(right, bounds.left + parent.clientLeft + parent.clientWidth);
      }
      if (style.overflowY !== 'visible' && style.overflowY !== 'unset') {
        top = Math.max(top, bounds.top + parent.clientTop);
        bottom = Math.min(bottom, bounds.top + parent.clientTop + parent.clientHeight);
      }
    }
    left = Math.max(0, left); top = Math.max(0, top);
    right = Math.min(doc.documentElement.clientWidth, right);
    bottom = Math.min(doc.documentElement.clientHeight, bottom);
    clip = { left, top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
    const style = getComputedStyle(viewport);
    const displayed = style.visibility !== 'hidden' && viewport.getClientRects().length > 0 && clip.width > SCROLLBAR_HIT_SIZE && clip.height > 0;
    const bodyStyle = root ? getComputedStyle(doc.body) : null;
    const x = (root ? style.overflowX !== 'hidden' && bodyStyle?.overflowX !== 'hidden' : scrollable.test(style.overflowX)) && viewport.scrollWidth > viewport.clientWidth + 1;
    const y = (root ? style.overflowY !== 'hidden' && bodyStyle?.overflowY !== 'hidden' : scrollable.test(style.overflowY)) && viewport.scrollHeight > viewport.clientHeight + 1;
    for (const bar of bars) {
      const { horizontal, track, thumb } = bar;
      bar.geometry = scrollbarGeometry(horizontal ? viewport.clientWidth : viewport.clientHeight,
        horizontal ? viewport.scrollWidth : viewport.scrollHeight, offset(horizontal), horizontal ? y : x, horizontal ? clip.width : clip.height);
      track.hidden = !displayed || !(horizontal ? x : y) || bar.geometry.track <= 0;
      track.style.left = `${clip.left + (horizontal ? 0 : clip.width - SCROLLBAR_HIT_SIZE)}px`;
      track.style.top = `${clip.top + (horizontal ? Math.max(0, clip.height - SCROLLBAR_HIT_SIZE) : 0)}px`;
      track.style[horizontal ? 'width' : 'height'] = `${bar.geometry.track}px`;
      track.style.zIndex = String(layer + 1);
      thumb.style[horizontal ? 'width' : 'height'] = `${bar.geometry.thumb}px`;
    }
    // Existing listbox, tablist and dialog key handling stays authoritative.
    if (!root && (ownsTabIndex || !viewport.hasAttribute('tabindex')) && !viewport.matches('textarea,[role="listbox"],[role="tablist"],[role="dialog"],[role="alertdialog"]')) {
      if (x || y) { viewport.tabIndex = 0; ownsTabIndex = true; }
      else { viewport.removeAttribute('tabindex'); ownsTabIndex = false; }
    }
    updateThumbs();
    dirty = false;
  }
  const abort = new AbortController();
  const options = { signal: abort.signal };
  const tableWheel = wheelIntent(viewport, show);
  const table = viewport.matches('.ds-table-wrap');
  if (table) {
    attachTableTouch(viewport, abort.signal);
    viewport.addEventListener('wheel', event => {
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('[data-ds-scrollport]') !== viewport) return;
      tableWheel(event);
    }, { ...options, passive: false });
  }
  for (const bar of bars) {
    const { track, thumb, horizontal } = bar;
    attachRailTouch(track, viewport, abort.signal);
    track.addEventListener('pointerenter', () => { hovering = true; show(); }, options);
    track.addEventListener('pointerleave', () => { hovering = false; show(); }, options);
    // Body-level rails must not bubble into outside-click dismissal handlers.
    track.addEventListener('click', event => event.stopPropagation(), options);
    track.addEventListener('pointerdown', event => {
      if (event.button !== 0 || event.pointerType === 'touch') return;
      event.preventDefault();
      event.stopPropagation();
      show();
      const coordinate = horizontal ? event.clientX : event.clientY;
      const thumbRect = thumb.getBoundingClientRect();
      const start = horizontal ? thumbRect.left : thumbRect.top;
      const end = horizontal ? thumbRect.right : thumbRect.bottom;
      // The full 16px band around the thin visual thumb starts a drag.
      if (coordinate < start || coordinate > end) {
        const rect = track.getBoundingClientRect();
        const ratio = (coordinate - (horizontal ? rect.left : rect.top) - bar.geometry.thumb / 2) / Math.max(1, bar.geometry.travel);
        scrollTo(horizontal, Math.max(0, Math.min(1, ratio)) * bar.geometry.maximum);
      }
      dragging = { pointer: event.pointerId, start: coordinate, offset: offset(horizontal), bar };
      track.dataset.dragging = 'true';
      track.setPointerCapture(event.pointerId);
    }, options);
    track.addEventListener('pointermove', event => {
      if (dragging?.pointer !== event.pointerId || dragging.bar !== bar) return;
      event.preventDefault();
      const delta = (horizontal ? event.clientX : event.clientY) - dragging.start;
      scrollTo(horizontal, dragging.offset + delta / Math.max(1, bar.geometry.travel) * bar.geometry.maximum);
    }, options);
    // Wheel events over the enlarged target must continue scrolling its owner.
    track.addEventListener('wheel', event => {
      if (table) { tableWheel(event); return; }
      if (event.ctrlKey || event.metaKey) return;
      const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientHeight : 1;
      const dx = (event.deltaX || (event.shiftKey ? event.deltaY : 0)) * scale;
      const dy = (event.shiftKey ? 0 : event.deltaY) * scale;
      let handled = false;
      for (const [axis, delta] of [[true, dx], [false, dy]] as const) {
        if (!delta) continue;
        handled = scrollChain(viewport, axis, delta) || handled;
      }
      if (handled) { event.preventDefault(); show(); }
    }, { ...options, passive: false });
    function finish() {
      if (dragging?.bar !== bar) return;
      dragging = undefined;
      delete track.dataset.dragging;
      show();
    }
    track.addEventListener('pointerup', finish, options);
    track.addEventListener('pointercancel', finish, options);
    track.addEventListener('lostpointercapture', finish, options);
  }
  (root ? doc : viewport).addEventListener('scroll', () => { updateThumbs(); show(); }, { ...options, passive: true });
  viewport.addEventListener('pointermove', event => {
    if (event.pointerType === 'touch') return;
    const target = event.target instanceof Element ? event.target : null;
    const owner = target?.closest('[data-ds-scrollport]');
    if (owner && owner !== viewport) return;
    const atX = !bars[0].track.hidden && event.clientY >= clip.top + clip.height - SCROLLBAR_HIT_SIZE;
    const atY = !bars[1].track.hidden && event.clientX >= clip.left + clip.width - SCROLLBAR_HIT_SIZE;
    if (atX || atY) { show(); return; }
    if (target !== viewport && target?.closest('button,a,input,textarea,select,[role="button"]')) return;
  }, options);
  viewport.addEventListener('focusin', show, options);
  viewport.addEventListener('keydown', event => {
    if (event.target !== viewport || event.defaultPrevented || viewport.matches('textarea,.ds-table-wrap,[role="listbox"],[role="tablist"],[role="dialog"],[role="alertdialog"]')) return;
    const horizontal = event.key === 'ArrowLeft' || event.key === 'ArrowRight' || bars[1].geometry.maximum === 0;
    const value = scrollbarKeyOffset(event.key, offset(horizontal), horizontal ? viewport.clientWidth : viewport.clientHeight, bars[horizontal ? 0 : 1].geometry.maximum, horizontal);
    if (value === undefined) return;
    event.preventDefault();
    scrollTo(horizontal, value);
  }, options);
  viewport.addEventListener('input', invalidate, options);
  function invalidate() { dirty = true; schedule(); }
  const resize = new ResizeObserver(invalidate);
  function observeContent() {
    resize.disconnect();
    resize.observe(viewport);
    for (const child of viewport.children) resize.observe(child);
  }
  observeContent();
  measure();
  return {
    refresh() { dirty = true; observeContent(); },
    reposition() { dirty = true; },
    update() { if (dirty) measure(); },
    destroy() {
      disposed = true;
      abort.abort();
      resize.disconnect();
      clearTimeout(idle);
      for (const { track } of bars) {
        unregisterScrollbarRail(track);
        track.remove();
      }
      delete viewport.dataset.dsScrollport;
      if (!previousId && viewport.id.startsWith('ds-scrollport-')) viewport.removeAttribute('id');
      if (ownsTabIndex && viewport.tabIndex === 0) viewport.removeAttribute('tabindex');
    }
  };
}

/** Returns complete cleanup, including observers, listeners, pointer handlers and idle timers. */
export function installScrollbars(doc: Document) {
  if (typeof ResizeObserver === 'undefined') return () => {};
  const previousPointer = doc.documentElement.getAttribute('data-ds-scrollbar-pointer');
  function updatePointer(event: PointerEvent) {
    doc.documentElement.dataset.dsScrollbarPointer = event.pointerType;
  }
  // pointerover precedes pointerdown, so touch hits content and a later external
  // mouse can still activate the same rails on a touch-first device.
  doc.addEventListener('pointerover', updatePointer, true);
  const ports = new Map<HTMLElement, Scrollport>();
  let frame = 0;
  const pending = new Set<HTMLElement>([doc.body]);
  function schedule() { if (!frame) frame = requestAnimationFrame(flush); }
  function consider(element: HTMLElement) {
    if (element !== doc.documentElement && !element.matches(candidates)) return;
    if (!ports.has(element)) ports.set(element, attachScrollbars(element, schedule));
    else ports.get(element)!.refresh();
  }
  function flush() {
    frame = 0;
    for (const [element, port] of ports) {
      if (!element.isConnected || (element !== doc.documentElement && !element.matches(candidates))) { port.destroy(); ports.delete(element); }
    }
    for (const node of pending) {
      if (!node.isConnected) continue;
      consider(node);
      for (const element of node.querySelectorAll<HTMLElement>(candidates)) consider(element);
      for (let parent = node.parentElement; parent; parent = parent.parentElement) ports.get(parent)?.refresh();
    }
    pending.clear();
    for (const port of ports.values()) port.update();
  }
  const mutations = new MutationObserver(records => {
    let changed = false;
    for (const record of records) {
      const target = record.target instanceof HTMLElement ? record.target : record.target.parentElement;
      if (!target || target.closest('[data-ds-scrollbar]')) continue;
      if (record.type === 'childList' && [...record.addedNodes, ...record.removedNodes].every(node => node instanceof HTMLElement && node.hasAttribute('data-ds-scrollbar'))) continue;
      pending.add(target);
      const scope = target.closest('[data-ds-scrollport]') ?? target.parentElement ?? doc.documentElement;
      for (const [element, port] of ports) if (scope.contains(element)) port.reposition();
      changed = true;
    }
    if (changed) {
      schedule();
    }
  });
  function reposition() { for (const port of ports.values()) port.reposition(); schedule(); }
  function ancestorScrolled(event: Event) {
    if (event.target === doc) { reposition(); return; }
    if (!(event.target instanceof HTMLElement)) return;
    let moved = false;
    for (const [element, port] of ports) {
      // The scrolled viewport's own rect is unchanged; its passive listener moves its thumbs.
      if (element !== event.target && event.target.contains(element)) { port.reposition(); moved = true; }
    }
    if (moved) schedule();
  }
  function resized() { pending.add(doc.body); reposition(); }
  consider(doc.documentElement);
  flush();
  mutations.observe(doc.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class', 'style', 'hidden', 'open'] });
  window.addEventListener('resize', resized);
  doc.addEventListener('scroll', ancestorScrolled, { capture: true, passive: true });
  // Portaled surfaces can move during their entry transition without resizing.
  doc.addEventListener('transitionend', reposition, true);
  doc.addEventListener('animationend', reposition, true);
  return () => {
    doc.removeEventListener('pointerover', updatePointer, true);
    if (previousPointer === null) doc.documentElement.removeAttribute('data-ds-scrollbar-pointer');
    else doc.documentElement.setAttribute('data-ds-scrollbar-pointer', previousPointer);
    mutations.disconnect();
    window.removeEventListener('resize', resized);
    doc.removeEventListener('scroll', ancestorScrolled, true);
    doc.removeEventListener('transitionend', reposition, true);
    doc.removeEventListener('animationend', reposition, true);
    cancelAnimationFrame(frame);
    for (const port of ports.values()) port.destroy();
    ports.clear();
  };
}
