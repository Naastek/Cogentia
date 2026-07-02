import type { ButtonProps } from './types';

function classNames(...values: Array<string | false | null | undefined>) {
  return values.filter(Boolean).join(' ');
}

export function Button({
  variant = 'secondary',
  loading = false,
  loadingLabel = '加载中',
  leadingIcon,
  trailingIcon,
  className,
  children,
  disabled,
  type = 'button',
  ...buttonProps
}: ButtonProps) {
  const variantClass = variant === 'secondary' ? undefined : `ds-button--${variant}`;

  return (
    <button
      aria-busy={loading || undefined}
      className={classNames('ds-button', variantClass, className)}
      disabled={disabled || loading}
      type={type}
      {...buttonProps}
    >
      {leadingIcon ? <span aria-hidden="true">{leadingIcon}</span> : null}
      <span>{children}</span>
      {loading ? <span aria-hidden="true">{loadingLabel}</span> : null}
      {trailingIcon ? <span aria-hidden="true">{trailingIcon}</span> : null}
    </button>
  );
}
