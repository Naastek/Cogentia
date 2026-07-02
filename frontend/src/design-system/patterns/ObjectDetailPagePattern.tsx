import { PatternMainAside, PatternPanel, PatternRoot, PatternSectionList } from './shared';
import type { ObjectDetailPagePatternProps } from './types';

export function ObjectDetailPagePattern({ aside, header, sections, summary }: ObjectDetailPagePatternProps) {
  return (
    <PatternRoot header={header} type="object-detail">
      <PatternMainAside
        aside={aside ? <PatternPanel>{aside}</PatternPanel> : undefined}
        main={
          <>
            {summary ? <PatternPanel>{summary}</PatternPanel> : null}
            <PatternSectionList sections={sections} />
          </>
        }
      />
    </PatternRoot>
  );
}
