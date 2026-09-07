export const SHOP_SERIES_COLOR_COUNT = 16;

export function weekendDayLabel(date: string): '周六' | '周日' | '' {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return '';
  const parsed = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) return '';
  const day = parsed.getUTCDay();
  return day === 6 ? '周六' : day === 0 ? '周日' : '';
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

export function trendValueLabelLayout(chartWidth: number, pointCount: number, zoomStart: number, maxValueLabelLength: number) {
  if (chartWidth <= 0 || pointCount <= 0) return { categoryLabelRotation: 0, gridBottom: 68, gridTop: 30, showValueLabels: true, valueLabelRotation: 0 };
  const visiblePointCount = Math.max(1, Math.ceil(pointCount * (100 - zoomStart) / 100));
  const usableWidth = Math.max(0, chartWidth - 48);
  const slotWidth = usableWidth / visiblePointCount;
  const showValueLabels = slotWidth >= 16;
  const valueLabelRotation = showValueLabels && slotWidth < maxValueLabelLength * 6 + 8 ? -90 : 0;
  const categoryLabelRotation = slotWidth < 64 ? 45 : 0;
  return {
    categoryLabelRotation,
    gridBottom: categoryLabelRotation ? 92 : 68,
    gridTop: valueLabelRotation ? Math.max(64, 30 + maxValueLabelLength * 7) : 30,
    showValueLabels,
    valueLabelRotation
  };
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
