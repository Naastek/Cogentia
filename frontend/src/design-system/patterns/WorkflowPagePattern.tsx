import { PatternPanel, PatternRoot } from './shared';
import type { WorkflowPagePatternProps } from './types';

export function WorkflowPagePattern({ content, header, sidebar, steps, summary }: WorkflowPagePatternProps) {
  return (
    <PatternRoot header={header} type="workflow">
      {summary ? <PatternPanel>{summary}</PatternPanel> : null}
      <div className={`ds-page-pattern__workflow${sidebar ? ' ds-page-pattern__workflow--with-aside' : ''}`}>
        <PatternPanel>
          <ol aria-label="流程步骤" className="ds-page-pattern__steps">
            {steps.map((step) => (
              <li className={step.current ? 'ds-page-pattern__step ds-page-pattern__step--current' : 'ds-page-pattern__step'} key={step.key}>
                <div className="ds-page-pattern__step-title">{step.title}</div>
                {step.description ? <div className="ds-page-pattern__step-description">{step.description}</div> : null}
              </li>
            ))}
          </ol>
        </PatternPanel>
        <PatternPanel>{content}</PatternPanel>
        {sidebar ? <PatternPanel>{sidebar}</PatternPanel> : null}
      </div>
    </PatternRoot>
  );
}
