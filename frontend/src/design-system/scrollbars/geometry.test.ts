import { describe, expect, it } from 'vitest';
import { scrollbarGeometry, scrollbarKeyOffset } from './geometry';

describe('custom scrollbar geometry', () => {
  it('keeps a draggable minimum thumb and reserves the two-axis corner', () => {
    const geometry = scrollbarGeometry(400, 10000, 9600, true);
    expect(geometry).toEqual({ track: 384, maximum: 9600, thumb: 32, travel: 352, position: 352 });
  });
  it('handles empty, tiny, and shrinking content without negative travel', () => {
    expect(scrollbarGeometry(400, 100, 500, false).maximum).toBe(0);
    expect(scrollbarGeometry(10, 100, 0, true)).toEqual({ track: 0, maximum: 90, thumb: 0, travel: 0, position: 0 });
    expect(scrollbarGeometry(0, 0, 0, false).position).toBe(0);
  });
  it('clamps keyboard scrolling and leaves perpendicular keys to the viewport', () => {
    expect(scrollbarKeyOffset('End', 0, 400, 900, true)).toBe(900);
    expect(scrollbarKeyOffset('PageDown', 800, 400, 900, false)).toBe(900);
    expect(scrollbarKeyOffset('ArrowLeft', 10, 400, 900, true)).toBe(0);
    expect(scrollbarKeyOffset('ArrowDown', 10, 400, 900, true)).toBeUndefined();
  });
});
