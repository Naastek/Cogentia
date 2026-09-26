import { cloneElement, isValidElement, useId } from 'react';
import type { FormFieldProps } from './types';

function classNames(...values: Array<string | false | null | undefined>) {
  return values.filter(Boolean).join(' ');
}

function joinIds(...values: Array<string | undefined>) {
  return values.filter(Boolean).join(' ') || undefined;
}

export function FormField({ label, hint, error, htmlFor, required = false, layout = 'stacked', className, children }: FormFieldProps) {
  const generatedId = useId();
  const childProps = isValidElement<Record<string, unknown>>(children) ? children.props : undefined;
  const controlId = htmlFor ?? (childProps?.id as string | undefined) ?? generatedId;
  const hintId = hint ? `${controlId}-hint` : undefined;
  const errorId = error ? `${controlId}-error` : undefined;

  const control =
    isValidElement<Record<string, unknown>>(children)
      ? cloneElement(children, {
          id: childProps?.id ?? controlId,
          'aria-describedby': joinIds(
            childProps?.['aria-describedby'] as string | undefined,
            hintId,
            errorId
          ),
          'aria-errormessage': error
            ? joinIds(childProps?.['aria-errormessage'] as string | undefined, errorId)
            : childProps?.['aria-errormessage'],
          'aria-invalid': childProps?.['aria-invalid'] ?? (error ? true : undefined)
        })
      : children;

  return (
    <div className={classNames('ds-field', layout === 'stacked' && 'ds-field--stacked', className)}>
      {label ? (
        <label htmlFor={controlId}>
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
        <span className="ds-value ds-value--danger" id={errorId} role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}
