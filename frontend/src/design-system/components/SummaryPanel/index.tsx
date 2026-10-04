import { useId, useState, type ReactNode } from 'react';
import { Tooltip } from '../../overlays/Tooltip';
import './SummaryPanel.css';

export interface SummaryPanelProps {
  title: string;
  density?: 'default' | 'compact';
  tooltip?: ReactNode;
  primaryLabel: string;
  primaryValue: ReactNode;
  primaryKind?: 'metric' | 'identity';
  primaryDescription?: ReactNode;
  metrics?: ReactNode;
  context?: ReactNode;
  children: ReactNode;
  metadata?: ReactNode;
  className?: string;
}

/** One dominant fact or identity, supporting details, then provenance. */
export function SummaryPanel({ title, density = 'default', tooltip, primaryLabel, primaryValue, primaryKind = 'metric', primaryDescription, metrics, context, children, metadata, className }: SummaryPanelProps) {
  const titleId = useId();
  return <section aria-labelledby={titleId} className={`ds-summary-panel${density === 'compact' ? ' ds-summary-panel--compact' : ''}${className ? ` ${className}` : ''}`}>
    <div className="ds-summary-panel__primary">
      <h2 id={titleId}><SummaryLabel label={title} tooltip={tooltip} /></h2>
      <div className="ds-summary-panel__hero">
        <span className="ds-summary-panel__label">{primaryLabel}</span>
        <div className={`ds-summary-panel__value ds-summary-panel__value--${primaryKind}`}>{primaryValue}</div>
        {primaryDescription ? <div className="ds-summary-panel__description">{primaryDescription}</div> : null}
      </div>
      {metrics ? <div className="ds-summary-panel__metrics">{metrics}</div> : null}
      {context ? <div className="ds-summary-panel__context">{context}</div> : null}
    </div>
    <div className="ds-summary-panel__supporting">
      <div className="ds-summary-panel__details">{children}</div>
      {metadata ? <div className="ds-summary-panel__metadata">{metadata}</div> : null}
    </div>
  </section>;
}

export function SummaryMetric({ label, children, description }: { label: string; children: ReactNode; description?: ReactNode }) {
  return <div className="ds-summary-metric"><span className="ds-summary-panel__label">{label}</span><div className="ds-summary-metric__value">{children}</div>{description ? <div className="ds-summary-panel__description">{description}</div> : null}</div>;
}

function SummaryLabel({ label, tooltip }: { label: string; tooltip?: ReactNode }) {
  const [open, setOpen] = useState(false);
  return tooltip ? <Tooltip contentClassName="ds-summary-panel__tooltip" open={open} onOpenChange={setOpen} trigger={<button className="ds-summary-panel__help" type="button" onClick={() => setOpen(true)} onKeyDown={(event) => { if (event.key === 'Escape') setOpen(false); }}>{label}</button>}>{tooltip}</Tooltip> : <>{label}</>;
}

export function SummaryRow({ label, children, description, tooltip, icon, trailing }: { label: string; children: ReactNode; description?: ReactNode; tooltip?: ReactNode; icon?: ReactNode; trailing?: ReactNode }) {
  return <div className="ds-summary-row">
    {icon ? <span aria-hidden="true" className="ds-summary-row__icon">{icon}</span> : null}
    <div className="ds-summary-row__content"><span className="ds-summary-panel__label"><SummaryLabel label={label} tooltip={tooltip} /></span><div className="ds-summary-row__value">{children}</div>{description ? <div className="ds-summary-panel__description">{description}</div> : null}</div>
    {trailing !== undefined && trailing !== null ? <div className="ds-summary-row__trailing">{trailing}</div> : null}
  </div>;
}

export function SummaryFact({ label, children, description, tooltip }: { label: string; children: ReactNode; description?: ReactNode; tooltip?: ReactNode }) {
  return <div className="ds-summary-fact"><span className="ds-summary-panel__label"><SummaryLabel label={label} tooltip={tooltip} /></span><div>{children}</div>{description ? <div className="ds-summary-panel__description">{description}</div> : null}</div>;
}
