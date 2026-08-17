import { ActionGroup } from '../ActionGroup';
import { InfoTooltip } from '../InfoTooltip';
import type { SectionHeaderProps } from './types';

export function SectionHeader({ action, description, headingLevel = 2, meta, title }: SectionHeaderProps) {
  const Heading = headingLevel === 3 ? 'h3' : 'h2';
  const tooltipLabel = typeof title === 'string' ? `${title}说明` : '区域说明';

  return (
    <div className="ds-section-header">
      <div className="ds-section-header__copy">
        <div className="ds-heading-with-help">
          <Heading>{title}</Heading>
          {description ? <InfoTooltip content={description} label={tooltipLabel} /> : null}
        </div>
        {meta ? <div className="ds-section-header__meta">{meta}</div> : null}
      </div>
      {action ? <ActionGroup>{action}</ActionGroup> : null}
    </div>
  );
}
