import { useId } from 'react';
import type { ComboboxOption, ComboboxProps } from './types';

function uniqueOptions(options: ComboboxOption[]) {
  const seen = new Set<string>();
  return options.filter((option) => {
    const value = option.value.trim();
    if (!value || seen.has(value)) {
      return false;
    }
    seen.add(value);
    return true;
  });
}

export function Combobox({ ariaLabel, className, disabled, name, onChange, options, placeholder, value }: ComboboxProps) {
  const generatedId = useId();
  const listId = `${generatedId}-options`;
  const inputClassName = ['ds-input', 'ds-combobox', className].filter(Boolean).join(' ');

  return (
    <>
      <input
        aria-label={ariaLabel}
        className={inputClassName}
        disabled={disabled}
        list={listId}
        name={name}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        value={value}
      />
      <datalist id={listId}>
        {uniqueOptions(options).map((option) => (
          <option key={option.value} label={option.label} value={option.value} />
        ))}
      </datalist>
    </>
  );
}
