import type { SwitchProps } from './types';

function classNames(...values: Array<string | false | null | undefined>) {
  return values.filter(Boolean).join(' ');
}

export function Switch({ checked, onCheckedChange, label, description, disabled = false, loading = false, className, id }: SwitchProps) {
  const isDisabled = disabled || loading;

  return (
    <span className="ds-switch-field">
      <button
        aria-busy={loading || undefined}
        aria-checked={checked}
        aria-label={typeof label === 'string' ? label : undefined}
        className={classNames('ds-switch', className)}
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
        <span aria-hidden="true" className="ds-switch__track">
          <span className="ds-switch__thumb" />
        </span>
        {label ? <span className="ds-switch__label">{label}</span> : null}
      </button>
      {description ? <span className="ds-switch__description">{description}</span> : null}
    </span>
  );
}
