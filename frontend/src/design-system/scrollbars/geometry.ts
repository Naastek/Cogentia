export const SCROLLBAR_HIT_SIZE = 16;
export const SCROLLBAR_IDLE_MS = 700;

export function scrollbarGeometry(viewport: number, content: number, offset: number, otherAxis: boolean, visibleViewport = viewport) {
  const track = Math.max(0, visibleViewport - (otherAxis ? SCROLLBAR_HIT_SIZE : 0));
  const maximum = Math.max(0, content - viewport);
  const thumb = Math.min(track, Math.max(32, content > 0 ? track * viewport / content : track));
  const travel = Math.max(0, track - thumb);
  return { track, maximum, thumb, travel, position: maximum ? Math.max(0, Math.min(maximum, offset)) / maximum * travel : 0 };
}

export function scrollbarKeyOffset(key: string, current: number, viewport: number, maximum: number, horizontal: boolean) {
  const step = viewport * 0.9;
  const next = key === 'Home' ? 0 : key === 'End' ? maximum
    : key === 'PageUp' ? current - step : key === 'PageDown' ? current + step
      : key === (horizontal ? 'ArrowLeft' : 'ArrowUp') ? current - 40
        : key === (horizontal ? 'ArrowRight' : 'ArrowDown') ? current + 40 : undefined;
  return next === undefined ? undefined : Math.max(0, Math.min(maximum, next));
}
