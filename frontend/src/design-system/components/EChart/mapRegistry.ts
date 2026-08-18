import * as echarts from 'echarts/core';

export function registerChartMap(name: string, geoJson: Parameters<typeof echarts.registerMap>[1]) {
  echarts.registerMap(name, geoJson);
}
