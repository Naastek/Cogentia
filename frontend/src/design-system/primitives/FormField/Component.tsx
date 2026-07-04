import { cloneElement, isValidElement } from 'react';
import type { FormFieldProps } from './types';

function classNames(...values: Array<string | false | null | undefined>) {
  return values.filter(Boolean).join(' ');
}

function joinIds(...values: Array<string | undefined>) {
  return values.filter(Boolean).join(' ') || undefined;
}

export function FormField({ label, hint, error, htmlFor, required = false, className, children }: FormFieldProps) {
  const hintId = htmlFor && hint ? `${htmlFor}-hint` : undefined;
  const errorId = htmlFor && error ? `${htmlFor}-error` : undefined;
  const childProps = isValidElement<Record<string, unknown>>(children) ? children.props : undefined;

  const control =
    isValidElement<Record<string, unknown>>(children)
      ? cloneElement(children, {
          'aria-describedby': joinIds(
            childProps?.['aria-describedby'] as string | undefined,
            hintId,
            errorId
          ),
          'aria-invalid': childProps?.['aria-invalid'] ?? (error ? true : undefined)
        })
      : children;

  return (
    <div className={classNames('ds-field', className)}>
      {label ? (
        <label htmlFor={htmlFor}>
          {label}
          {required ? ' *' : null}
        </label>
      ) : null}
      {control}
      {hint ? (
        <span className="ds-value ds-value--muted" id={hintId}>
          {hint}
        </span>
      ) : null}
      {error ? (
        <span className="ds-value ds-value--warning" id={errorId}>
          {error}
        </span>
      ) : null}
    </div>
  );
}
