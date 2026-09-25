import { LoaderCircle } from '../../icons';
import type { MouseEvent } from 'react';
import type { ButtonLinkProps, ButtonProps } from './types';

function classNames(...values: Array<string | false | null | undefined>) {
  return values.filter(Boolean).join(' ');
}

/** Navigation with the same spacing, icons and focus treatment as an action button. */
export function ButtonLink({ variant = 'secondary', leadingIcon, trailingIcon, children, className, target, rel, ...props }: ButtonLinkProps) {
  return (
    <a {...props} target={target} rel={target === '_blank' ? Array.from(new Set([...(rel?.split(/\s+/) ?? []), 'noopener', 'noreferrer'])).join(' ') : rel} className={classNames('ds-button', variant !== 'secondary' && `ds-button--${variant}`, className)}>
      {leadingIcon ? <span aria-hidden="true" className="ds-button__icon">{leadingIcon}</span> : null}
      <span>{children}</span>
      {trailingIcon ? <span aria-hidden="true" className="ds-button__icon">{trailingIcon}</span> : null}
    </a>
  );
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
  disabledReason,
  onClick,
  title,
  type = 'button',
  ...buttonProps
}: ButtonProps) {
  const variantClass = variant === 'secondary' ? undefined : `ds-button--${variant}`;

  function handleClick(event: MouseEvent<HTMLButtonElement>) {
    if (loading) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    onClick?.(event);
  }

  return (
    <button
      aria-label={loading && typeof children === 'string' ? children : undefined}
      aria-busy={loading || undefined}
      aria-description={disabled && disabledReason ? disabledReason : undefined}
      className={classNames('ds-button', variantClass, className)}
      disabled={disabled || loading}
      onClick={handleClick}
      title={disabled && disabledReason ? disabledReason : title}
      type={type}
      {...buttonProps}
    >
      {loading ? (
        <>
          <LoaderCircle aria-hidden className="ds-button__spinner" />
          <span>{loadingLabel}</span>
        </>
      ) : (
        <>
          {leadingIcon ? <span aria-hidden="true" className="ds-button__icon">{leadingIcon}</span> : null}
          <span>{children}</span>
          {trailingIcon ? <span aria-hidden="true" className="ds-button__icon">{trailingIcon}</span> : null}
        </>
      )}
    </button>
  );
}
