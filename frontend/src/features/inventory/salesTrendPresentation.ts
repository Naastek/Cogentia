export const SHOP_SERIES_COLOR_COUNT = 16;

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
