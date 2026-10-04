import type { WorkflowStep } from './types';
import './Pattern.css';

export function WorkflowSteps({ steps, orientation = 'vertical' }: { steps: WorkflowStep[]; orientation?: 'horizontal' | 'vertical' }) {
  return <ol aria-label="流程步骤" className={`ds-page-pattern__steps${orientation === 'horizontal' ? ' ds-page-pattern__steps--horizontal' : ''}`}>
    {steps.map((step) => <li aria-current={step.current ? 'step' : undefined} className={step.current ? 'ds-page-pattern__step ds-page-pattern__step--current' : 'ds-page-pattern__step'} key={step.key}>
      <div className="ds-page-pattern__step-title">{step.title}</div>
      {step.description ? <div className="ds-page-pattern__step-description">{step.description}</div> : null}
    </li>)}
  </ol>;
}
