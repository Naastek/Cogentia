import type { ChipProps } from './types';

function classNames(...values: Array<string | false | null | undefined>) {
  return values.filter(Boolean).join(' ');
}

export function Chip({ children, onRemove, removeLabel, className, onClick, type = 'button', ...buttonProps }: ChipProps) {
  const removalText = removeLabel ?? `移除${String(children)}`;

  if (onClick || onRemove) {
    return (
      <span className={classNames('ds-chip', className)}>
        {onClick ? (
          <button className="ds-button ds-button--ghost" onClick={onClick} type={type} {...buttonProps}>
            {children}
          </button>
        ) : (
          <span>{children}</span>
        )}
        {onRemove ? (
          <button aria-label={removalText} className="ds-button ds-button--ghost" onClick={onRemove} type="button">
            ×
          </button>
        ) : null}
      </span>
    );
  }

  return <span className={classNames('ds-chip', className)}>{children}</span>;
}
