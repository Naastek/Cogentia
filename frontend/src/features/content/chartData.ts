export function optionalContentMetric(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function optionalContentMetricSeries(values: Array<number | null | undefined>): Array<number | null> {
  return values.map(optionalContentMetric);
}

export function contentRoiChartPresentation(metricAccess: boolean) {
  return metricAccess
    ? { showChart: true, ariaLabel: '支付 ROI 与投流趋势' }
    : { showChart: false, ariaLabel: null };
}

export function contentGroupChartAriaLabel(metricAccess: boolean) {
  return metricAccess ? '分组播放量与支付 ROI 对比' : '分组播放量与视频数对比';
}

/** A ratio may be charted only when the server declares a valid aggregate formula. */
export function contentFactMetricPresentation(aggregation: string, sensitive: boolean, canViewSensitiveMetrics: boolean) {
  const aggregatable = !['not_additive', 'average', 'none'].includes(aggregation);
  const authorized = !sensitive || canViewSensitiveMetrics;
  return { showValue: aggregatable && authorized, showSeries: authorized, aggregatable };
}

export function contentFactUnitText(value: number | null | undefined, unit: string) {
  if (value == null || !Number.isFinite(value)) return '—';
  if (unit === 'cents') return `¥${(value / 100).toLocaleString('zh-CN')}`;
  if (unit === 'percent') return `${(value * 100).toFixed(2)}%`;
  if (unit === 'ratio') return `${value.toFixed(2)}×`;
  return value.toLocaleString('zh-CN');
}
