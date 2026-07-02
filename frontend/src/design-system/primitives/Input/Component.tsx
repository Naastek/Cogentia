import type { InputProps } from './types';

function classNames(...values: Array<string | false | null | undefined>) {
  return values.filter(Boolean).join(' ');
}

export function Input({ className, leadingAdornment, trailingAdornment, ...inputProps }: InputProps) {
  if (!leadingAdornment && !trailingAdornment) {
    return <input className={classNames('ds-input', className)} {...inputProps} />;
  }

  return (
    <span className="ds-field">
      {leadingAdornment ? <span aria-hidden="true">{leadingAdornment}</span> : null}
      <input className={classNames('ds-input', className)} {...inputProps} />
      {trailingAdornment ? <span aria-hidden="true">{trailingAdornment}</span> : null}
    </span>
  );
}
