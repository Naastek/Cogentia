import type { registerMap } from 'echarts/core';

type MapData = Parameters<typeof registerMap>[1];
const pendingMaps = new Map<string, MapData>();
let register: typeof registerMap | undefined;

// Keep registration synchronous for callers even before the chart engine loads.
export function registerChartMap(name: string, geoJson: MapData) {
  if (register) register(name, geoJson);
  else pendingMaps.set(name, geoJson);
}

export function connectChartMapRegistry(registrar: typeof registerMap) {
  register = registrar;
  pendingMaps.forEach((geoJson, name) => registrar(name, geoJson));
  pendingMaps.clear();
}
