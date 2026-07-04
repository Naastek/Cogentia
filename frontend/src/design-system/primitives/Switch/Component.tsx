import type { SwitchProps } from './types';

function classNames(...values: Array<string | false | null | undefined>) {
  return values.filter(Boolean).join(' ');
}

export function Switch({ checked, onCheckedChange, label, description, disabled = false, loading = false, className, id }: SwitchProps) {
  const isDisabled = disabled || loading;

  return (
    <span className="ds-field">
      <button
        aria-busy={loading || undefined}
        aria-checked={checked}
        className={classNames('ds-button', checked && 'ds-button--primary', className)}
        disabled={isDisabled}
        id={id}
        onClick={() => {
          if (!isDisabled) {
            onCheckedChange?.(!checked);
          }
        }}
        role="switch"
        type="button"
      >
        <span>{label}</span>
      </button>
      {description ? <span className="ds-value ds-value--muted">{description}</span> : null}
    </span>
  );
}
