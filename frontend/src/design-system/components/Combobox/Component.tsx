import { ChevronDown } from 'lucide-react';
import { useMemo, useRef, useState, useId } from 'react';
import type { FocusEvent, KeyboardEvent } from 'react';
import type { ComboboxOption, ComboboxProps } from './types';

function uniqueOptions(options: ComboboxOption[]) {
  const seen = new Set<string>();
  return options.reduce<Array<{ value: string; label: string; searchText: string }>>((acc, option) => {
    const value = option.value.trim();
    if (!value || seen.has(value)) {
      return acc;
    }
    const label = option.label?.trim();
    seen.add(value);
    acc.push({
      value,
      label: label && !label.startsWith(value) ? label : value,
      searchText: [value, label].filter(Boolean).join(' ').toLowerCase()
    });
    return acc;
  }, []);
}

export function Combobox({ ariaLabel, className, disabled, name, onChange, options, placeholder, value }: ComboboxProps) {
  const generatedId = useId();
  const listId = `${generatedId}-options`;
  const containerRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [showAll, setShowAll] = useState(true);
  const [activeIndex, setActiveIndex] = useState(-1);
  const inputClassName = ['ds-input', 'ds-combobox', className].filter(Boolean).join(' ');
  const normalizedOptions = useMemo(() => uniqueOptions(options), [options]);
  const query = value.trim().toLowerCase();
  const filteredOptions = query ? normalizedOptions.filter((option) => option.searchText.includes(query)) : normalizedOptions;
  const visibleOptions = showAll || filteredOptions.length === 0 ? normalizedOptions : filteredOptions;
  const activeOptionId = open && activeIndex >= 0 && visibleOptions[activeIndex] ? `${listId}-${activeIndex}` : undefined;

  function closeWhenFocusLeaves(event: FocusEvent<HTMLDivElement>) {
    if (!containerRef.current?.contains(event.relatedTarget as Node | null)) {
      setOpen(false);
      setActiveIndex(-1);
    }
  }

  function selectOption(nextValue: string) {
    onChange(nextValue);
    setOpen(false);
    setShowAll(true);
    setActiveIndex(-1);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') {
      if (visibleOptions.length === 0) {
        return;
      }
      event.preventDefault();
      setOpen(true);
      setActiveIndex((current) => (current + 1 >= visibleOptions.length ? 0 : current + 1));
      return;
    }
    if (event.key === 'ArrowUp') {
      if (visibleOptions.length === 0) {
        return;
      }
      event.preventDefault();
      setOpen(true);
      setActiveIndex((current) => (current <= 0 ? visibleOptions.length - 1 : current - 1));
      return;
    }
    if (event.key === 'Enter') {
      const option = activeIndex >= 0 ? visibleOptions[activeIndex] : undefined;
      if (open && option) {
        event.preventDefault();
        selectOption(option.value);
      }
      return;
    }
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      setOpen(false);
      setActiveIndex(-1);
    }
  }

  return (
    <div ref={containerRef} className="ds-combobox-wrap" onBlur={closeWhenFocusLeaves}>
      <input
        aria-activedescendant={activeOptionId}
        aria-autocomplete="list"
        aria-controls={open ? listId : undefined}
        aria-expanded={open}
        aria-label={ariaLabel}
        className={inputClassName}
        disabled={disabled}
        name={name}
        onChange={(event) => {
          setOpen(true);
          setShowAll(false);
          setActiveIndex(-1);
          onChange(event.target.value);
        }}
        onFocus={() => {
          setOpen(true);
          setShowAll(true);
          setActiveIndex(-1);
        }}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        role="combobox"
        value={value}
      />
      <button
        aria-label={`${ariaLabel ?? name ?? '组合框'}选项`}
        className="ds-combobox__toggle"
        disabled={disabled}
        onClick={() => {
          setOpen((current) => !current);
          setShowAll(true);
          setActiveIndex(-1);
        }}
        type="button"
      >
        <ChevronDown aria-hidden="true" size={16} strokeWidth={1.8} />
      </button>
      {open && visibleOptions.length > 0 ? (
        <ul className="ds-combobox__list" id={listId} role="listbox">
          {visibleOptions.map((option, index) => (
            <li
              aria-selected={index === activeIndex || option.value === value}
              className="ds-combobox__option"
              id={`${listId}-${index}`}
              key={option.value}
              onMouseDown={(event) => {
                event.preventDefault();
                selectOption(option.value);
              }}
              onMouseEnter={() => setActiveIndex(index)}
              role="option"
            >
              {option.label}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
