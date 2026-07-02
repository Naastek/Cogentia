import type { PanelProps } from './types';

function classNames(...values: Array<string | false | null | undefined>) {
  return values.filter(Boolean).join(' ');
}

export function Panel({ title, description, actions, children, className, as: Component = 'section' }: PanelProps) {
  return (
    <Component className={classNames('ds-panel', className)}>
      {title || description || actions ? (
        <div className="ds-field">
          <div>
            {title ? <div>{title}</div> : null}
            {description ? <div className="ds-value ds-value--muted">{description}</div> : null}
          </div>
          {actions ? <div>{actions}</div> : null}
        </div>
      ) : null}
      {children}
    </Component>
  );
}
