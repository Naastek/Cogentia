const viewportByRail = new WeakMap<Element, HTMLElement>();

/** Records the private rail-to-viewport relation created by the scrollbar owner. */
export function registerScrollbarRail(rail: Element, viewport: HTMLElement) {
  viewportByRail.set(rail, viewport);
}

export function unregisterScrollbarRail(rail: Element) {
  viewportByRail.delete(rail);
}

/** Resolves only a still-mounted scrollbar rail created by this Design System instance. */
export function scrollbarViewportFromTarget(target: EventTarget | null) {
  if (!(target instanceof Element)) {
    return null;
  }
  const rail = target.closest('[data-ds-scrollbar]');
  const viewport = rail ? viewportByRail.get(rail) : undefined;
  if (!rail?.isConnected || !viewport?.isConnected || rail.ownerDocument !== viewport.ownerDocument || rail.getAttribute('data-scrollport') !== viewport.id || !viewport.hasAttribute('data-ds-scrollport')) {
    return null;
  }
  return viewport;
}
