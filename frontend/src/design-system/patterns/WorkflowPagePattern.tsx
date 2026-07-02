import { PatternPanel, PatternRoot } from './shared';
import type { WorkflowPagePatternProps } from './types';

export function WorkflowPagePattern({ content, header, sidebar, steps, summary }: WorkflowPagePatternProps) {
  return (
    <PatternRoot header={header} type="workflow">
      {summary ? <PatternPanel>{summary}</PatternPanel> : null}
      <div
        style={{
          display: 'grid',
          gap: '16px',
          gridTemplateColumns: sidebar ? 'minmax(220px, 280px) minmax(0, 1fr) minmax(240px, 320px)' : 'minmax(220px, 280px) minmax(0, 1fr)'
        }}
      >
        <PatternPanel>
          <ol aria-label="流程步骤" style={{ display: 'grid', gap: '12px', listStyle: 'none', margin: 0, padding: 0 }}>
            {steps.map((step) => (
              <li key={step.key} style={{ borderLeft: step.current ? '3px solid var(--color-brand-primary)' : '3px solid var(--color-border-muted)', paddingLeft: '12px' }}>
                <div style={{ fontWeight: 600 }}>{step.title}</div>
                {step.description ? <div style={{ color: 'var(--color-text-secondary)' }}>{step.description}</div> : null}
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
