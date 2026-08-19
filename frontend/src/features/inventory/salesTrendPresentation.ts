export const SHOP_SERIES_COLOR_COUNT = 16;

function rgb(color: string) {
  const match = color.match(/^#([0-9a-f]{6})$/i);
  if (!match) return null;
  return [0, 2, 4].map((offset) => Number.parseInt(match[1].slice(offset, offset + 2), 16));
}

export function softenChartSeriesColor(color: string, surface: string, surfaceRatio = 0.24) {
  const foreground = rgb(color);
  const background = rgb(surface);
  if (!foreground || !background) return color;
  const ratio = Math.max(0, Math.min(1, surfaceRatio));
  const mixed = foreground.map((channel, index) => Math.round(channel * (1 - ratio) + background[index] * ratio));
  return `#${mixed.map((channel) => channel.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

export function shouldShowShopPointLabels(shopCount: number, pointCount: number) {
  return shopCount <= 2 && pointCount <= 18;
}

export function initialMonthZoomStart(granularity: string, pointCount: number) {
  if (pointCount <= 0) return 0;
  const visiblePoints = granularity === 'day' ? 31
    : granularity === 'week' ? 5
      : granularity === 'biweek' ? 2
        : 1;
  return Math.max(0, (pointCount - visiblePoints) / pointCount * 100);
}

function preferredShopSeriesColorIndex(shopId: string) {
  let hash = 2166136261;
  for (let index = 0; index < shopId.length; index += 1) {
    hash ^= shopId.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % SHOP_SERIES_COLOR_COUNT;
}

export function assignShopSeriesColorIndices(stableShopIds: string[], resultOnlyShopIds: string[] = []) {
  const assignments = new Map<string, number>();
  const used = new Set<number>();
  const assignGroup = (shopIds: string[]) => {
    for (const shopId of Array.from(new Set(shopIds)).sort()) {
      if (assignments.has(shopId)) continue;
      const preferred = preferredShopSeriesColorIndex(shopId);
      let colorIndex = preferred;
      for (let offset = 0; offset < SHOP_SERIES_COLOR_COUNT && used.has(colorIndex); offset += 1) {
        colorIndex = (colorIndex + 1) % SHOP_SERIES_COLOR_COUNT;
      }
      assignments.set(shopId, colorIndex);
      used.add(colorIndex);
    }
  };
  assignGroup(stableShopIds);
  assignGroup(resultOnlyShopIds);
  return assignments;
}
