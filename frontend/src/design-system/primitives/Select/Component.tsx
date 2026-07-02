import type { SelectProps } from './types';

function classNames(...values: Array<string | false | null | undefined>) {
  return values.filter(Boolean).join(' ');
}

export function Select({
  options = [],
  placeholder,
  loading = false,
  loadingLabel = '加载中',
  className,
  children,
  disabled,
  ...selectProps
}: SelectProps) {
  return (
    <select
      aria-busy={loading || undefined}
      className={classNames('ds-select', className)}
      disabled={disabled || loading}
      {...selectProps}
    >
      {loading ? (
        <option value="" disabled>
          {loadingLabel}
        </option>
      ) : placeholder ? (
        <option value="">{placeholder}</option>
      ) : null}
      {options.map((option) => (
        <option disabled={option.disabled} key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
      {children}
    </select>
  );
}
