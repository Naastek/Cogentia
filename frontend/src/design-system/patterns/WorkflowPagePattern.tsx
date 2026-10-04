import { PatternPanel, PatternRoot } from './shared';
import type { WorkflowPagePatternProps } from './types';
import { WorkflowSteps } from './WorkflowSteps';

export function WorkflowPagePattern({ content, header, sidebar, steps, summary }: WorkflowPagePatternProps) {
  return (
    <PatternRoot header={header} type="workflow">
      {summary ? <PatternPanel>{summary}</PatternPanel> : null}
      <div className={`ds-page-pattern__workflow${sidebar ? ' ds-page-pattern__workflow--with-aside' : ''}`}>
        <PatternPanel>
          <WorkflowSteps steps={steps} />
        </PatternPanel>
        <PatternPanel>{content}</PatternPanel>
        {sidebar ? <PatternPanel>{sidebar}</PatternPanel> : null}
      </div>
    </PatternRoot>
  );
}
