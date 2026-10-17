import { useEffect, useRef } from 'react';
import type { CheckboxProps } from './types';

export function Checkbox({
  label,
  description,
  loading = false,
  indeterminate = false,
  className,
  disabled,
  id,
  ...inputProps
}: CheckboxProps) {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (inputRef.current) {
      inputRef.current.indeterminate = indeterminate;
    }
  }, [indeterminate]);

  const control = (
    <input
      {...inputProps}
      aria-busy={loading || undefined}
      className={className}
      disabled={disabled || loading}
      id={id}
      ref={inputRef}
      type="checkbox"
    />
  );

  if (!label && !description) {
    return control;
  }

  return (
    <label className="ds-field ds-checkbox-field" htmlFor={id}>
      {control}
      <span>{label}</span>
      {description ? <span className="ds-value ds-value--muted">{description}</span> : null}
    </label>
  );
}
