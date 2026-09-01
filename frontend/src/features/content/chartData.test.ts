import { describe, expect, it } from 'vitest';
import { contentFactMetricPresentation, contentFactUnitText, contentGroupChartAriaLabel, contentRoiChartPresentation, optionalContentMetric, optionalContentMetricSeries } from './chartData';

describe('内容管理图表缺失指标', () => {
  it('保留真实零值，并用 null 跳过缺失或非有限指标', () => {
    expect(optionalContentMetric(0)).toBe(0);
    expect(optionalContentMetric(3.0883)).toBe(3.0883);
    expect(optionalContentMetric(null)).toBeNull();
    expect(optionalContentMetric(undefined)).toBeNull();
    expect(optionalContentMetric(Number.NaN)).toBeNull();
    expect(optionalContentMetric(Number.POSITIVE_INFINITY)).toBeNull();
    expect(optionalContentMetricSeries([0, null, 1250, undefined])).toEqual([0, null, 1250, null]);
  });

  it('没有敏感指标权限时不渲染 ROI 图表', () => {
    expect(contentRoiChartPresentation(false)).toEqual({ showChart: false, ariaLabel: null });
    expect(contentRoiChartPresentation(true)).toEqual({ showChart: true, ariaLabel: '支付 ROI 与投流趋势' });
  });

  it('让分组图表的可访问名称与实际第二序列保持一致', () => {
    expect(contentGroupChartAriaLabel(true)).toBe('分组播放量与支付 ROI 对比');
    expect(contentGroupChartAriaLabel(false)).toBe('分组播放量与视频数对比');
  });

  it('不会把不可跨行平均的比例或无权限敏感事实画成汇总值', () => {
    expect(contentFactMetricPresentation('not_additive', false, true)).toEqual({ showValue: false, showSeries: true, aggregatable: false });
    expect(contentFactMetricPresentation('ratio_of_sums', true, false)).toEqual({ showValue: false, showSeries: false, aggregatable: true });
    expect(contentFactMetricPresentation('ratio_of_sums', true, true)).toEqual({ showValue: true, showSeries: true, aggregatable: true });
  });

  it('区分百分比、ROI 倍数和以分存储的货币展示', () => {
    expect(contentFactUnitText(0.8734, 'percent')).toBe('87.34%');
    expect(contentFactUnitText(2.4, 'ratio')).toBe('2.40×');
    expect(contentFactUnitText(12345, 'cents')).toBe('¥123.45');
  });
});
