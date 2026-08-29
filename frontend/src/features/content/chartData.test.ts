import { describe, expect, it } from 'vitest';
import { contentGroupChartAriaLabel, contentRoiChartPresentation, optionalContentMetric } from './chartData';

describe('内容管理图表缺失指标', () => {
  it('保留真实零值，并用 null 跳过缺失或非有限指标', () => {
    expect(optionalContentMetric(0)).toBe(0);
    expect(optionalContentMetric(3.0883)).toBe(3.0883);
    expect(optionalContentMetric(null)).toBeNull();
    expect(optionalContentMetric(undefined)).toBeNull();
    expect(optionalContentMetric(Number.NaN)).toBeNull();
    expect(optionalContentMetric(Number.POSITIVE_INFINITY)).toBeNull();
  });

  it('没有敏感指标权限时不渲染 ROI 图表', () => {
    expect(contentRoiChartPresentation(false)).toEqual({ showChart: false, ariaLabel: null });
    expect(contentRoiChartPresentation(true)).toEqual({ showChart: true, ariaLabel: '支付 ROI 与投流趋势' });
  });

  it('让分组图表的可访问名称与实际第二序列保持一致', () => {
    expect(contentGroupChartAriaLabel(true)).toBe('分组播放量与支付 ROI 对比');
    expect(contentGroupChartAriaLabel(false)).toBe('分组播放量与视频数对比');
  });
});
