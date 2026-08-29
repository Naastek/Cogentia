export function optionalContentMetric(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function contentRoiChartPresentation(metricAccess: boolean) {
  return metricAccess
    ? { showChart: true, ariaLabel: '支付 ROI 与投流趋势' }
    : { showChart: false, ariaLabel: null };
}

export function contentGroupChartAriaLabel(metricAccess: boolean) {
  return metricAccess ? '分组播放量与支付 ROI 对比' : '分组播放量与视频数对比';
}
