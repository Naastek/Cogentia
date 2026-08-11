import { DataTable } from '../components/DataTable';
import { FilterBar } from '../components/FilterBar';
import { PatternMainAside, PatternPanel, PatternRoot } from './shared';
import type { ListPagePatternProps } from './types';

export function ListPagePattern<T extends Record<string, unknown> = Record<string, unknown>>({ aside, filters, footer, header, summary, table }: ListPagePatternProps<T>) {
  return (
    <PatternRoot header={header} type="list">
      <PatternMainAside
        aside={aside ? <PatternPanel>{aside}</PatternPanel> : undefined}
        main={
          <>
            {summary ? <PatternPanel>{summary}</PatternPanel> : null}
            <div style={{ display: 'grid', gap: '16px' }}>
              {filters ? <FilterBar {...filters} /> : null}
              <DataTable {...table} />
              {footer ?? null}
            </div>
          </>
        }
      />
    </PatternRoot>
  );
}
