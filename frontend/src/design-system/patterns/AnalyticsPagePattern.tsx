import { FilterBar } from '../components/FilterBar';
import { PatternMainAside, PatternPanel, PatternRoot } from './shared';
import type { AnalyticsPagePatternProps } from './types';

export function AnalyticsPagePattern({ aside, charts, filters, header, insights, kpis, summary }: AnalyticsPagePatternProps) {
  return (
    <PatternRoot header={header} type="analytics">
      <PatternMainAside
        aside={aside ? <PatternPanel>{aside}</PatternPanel> : undefined}
        main={
          <div style={{ display: 'grid', gap: '16px' }}>
            {summary ? <PatternPanel>{summary}</PatternPanel> : null}
            {filters ? <FilterBar {...filters} /> : null}
            {kpis ? <div style={{ display: 'grid', gap: '16px', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>{kpis}</div> : null}
            {charts ? <PatternPanel title="分析图表">{charts}</PatternPanel> : null}
            {insights ? <PatternPanel title="经营洞察">{insights}</PatternPanel> : null}
          </div>
        }
      />
    </PatternRoot>
  );
}
