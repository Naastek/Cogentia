import { ChevronDown } from '../../icons';
import { useLayoutEffect, useMemo, useRef, useState, useId } from 'react';
import { createPortal } from 'react-dom';
import type { CSSProperties, FocusEvent, KeyboardEvent } from 'react';
import { usePresence } from '../../overlays/usePresence';
import type { ComboboxOption, ComboboxProps } from './types';

const listGap = 4;
const defaultListMaxHeight = 240;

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

export function Combobox({ ariaLabel, className, disabled, id, name, onChange, options, placeholder, value, ...fieldAria }: ComboboxProps) {
  const generatedId = useId();
  const listId = `${generatedId}-options`;
  const containerRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [showAll, setShowAll] = useState(true);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [listStyle, setListStyle] = useState<CSSProperties>({});
  const [listPlacement, setListPlacement] = useState<'top' | 'bottom'>('bottom');
  const { mounted: listMounted, state: listState } = usePresence(open, { preset: 'floating' });
  const inputClassName = ['ds-input', 'ds-combobox', className].filter(Boolean).join(' ');
  const normalizedOptions = useMemo(() => uniqueOptions(options), [options]);
  const query = value.trim().toLowerCase();
  const filteredOptions = query ? normalizedOptions.filter((option) => option.searchText.includes(query)) : normalizedOptions;
  const visibleOptions = showAll || filteredOptions.length === 0 ? normalizedOptions : filteredOptions;
  const activeOptionId = open && activeIndex >= 0 && visibleOptions[activeIndex] ? `${listId}-${activeIndex}` : undefined;
  const canUseDom = typeof document !== 'undefined';

  useLayoutEffect(() => {
    if (!listMounted || visibleOptions.length === 0 || !canUseDom) {
      return undefined;
    }

    function updateListPosition() {
      const container = containerRef.current;
      if (!container) {
        return;
      }
      const rect = container.getBoundingClientRect();
      const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
      const viewportWidth = window.innerWidth || document.documentElement.clientWidth;
      const availableBelow = Math.max(0, viewportHeight - rect.bottom - listGap);
      const availableAbove = Math.max(0, rect.top - listGap);
      const shouldFlip = availableBelow < defaultListMaxHeight && availableAbove > availableBelow;
      setListPlacement(shouldFlip ? 'top' : 'bottom');
      const selectedSpace = shouldFlip ? availableAbove : availableBelow;
      const viewportSpace = Math.max(0, viewportHeight - listGap * 2);
      const maxHeight = Math.min(defaultListMaxHeight, selectedSpace || viewportSpace, viewportSpace);
      const measuredHeight = listRef.current?.getBoundingClientRect().height ?? 0;
      const renderedHeight = measuredHeight > 0 ? Math.min(measuredHeight, maxHeight) : maxHeight;
      const desiredTop = shouldFlip ? rect.top - listGap - renderedHeight : rect.bottom + listGap;
      const top = Math.min(Math.max(listGap, desiredTop), Math.max(listGap, viewportHeight - listGap - renderedHeight));
      const left = Math.min(Math.max(listGap, rect.left), Math.max(listGap, viewportWidth - rect.width - listGap));

      setListStyle({
        left,
        maxHeight,
        top,
        width: rect.width
      });
    }

    updateListPosition();
    window.addEventListener('resize', updateListPosition);
    window.addEventListener('scroll', updateListPosition, true);
    window.visualViewport?.addEventListener('resize', updateListPosition);
    window.visualViewport?.addEventListener('scroll', updateListPosition);

    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updateListPosition);
    if (containerRef.current) {
      observer?.observe(containerRef.current);
    }
    if (listRef.current) {
      observer?.observe(listRef.current);
    }

    return () => {
      window.removeEventListener('resize', updateListPosition);
      window.removeEventListener('scroll', updateListPosition, true);
      window.visualViewport?.removeEventListener('resize', updateListPosition);
      window.visualViewport?.removeEventListener('scroll', updateListPosition);
      observer?.disconnect();
    };
  }, [canUseDom, listMounted, visibleOptions.length]);

  useLayoutEffect(() => {
    if (!open || !canUseDom) {
      return undefined;
    }

    function closeWhenClickLeaves(event: MouseEvent | TouchEvent) {
      const target = event.target as Node | null;
      if (target && (containerRef.current?.contains(target) || listRef.current?.contains(target))) {
        return;
      }
      setOpen(false);
      setActiveIndex(-1);
    }

    document.addEventListener('mousedown', closeWhenClickLeaves);
    document.addEventListener('touchstart', closeWhenClickLeaves);

    return () => {
      document.removeEventListener('mousedown', closeWhenClickLeaves);
      document.removeEventListener('touchstart', closeWhenClickLeaves);
    };
  }, [canUseDom, open]);

  useLayoutEffect(() => {
    if (!open || !activeOptionId || !canUseDom) {
      return;
    }

    const activeOption = document.getElementById(activeOptionId);
    if (typeof activeOption?.scrollIntoView === 'function') {
      activeOption.scrollIntoView({ block: 'nearest' });
    }
  }, [activeOptionId, canUseDom, open]);

  function closeWhenFocusLeaves(event: FocusEvent<HTMLDivElement>) {
    const nextFocus = event.relatedTarget as Node | null;
    if (!containerRef.current?.contains(nextFocus) && !listRef.current?.contains(nextFocus)) {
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

  const optionList =
    listMounted && listState && visibleOptions.length > 0 ? (
      <div
        aria-hidden={listState === 'closing' ? true : undefined}
        ref={listRef}
        className="ds-combobox__list"
        data-placement={listPlacement}
        data-state={listState}
        inert={listState === 'closing' ? true : undefined}
        style={listStyle}
      >
        <ul className="ds-combobox__scroll ds-scrollarea" id={listId} role="listbox">
          {visibleOptions.map((option, index) => (
            <li
              aria-selected={option.value === value}
              className="ds-combobox__option"
              data-active={index === activeIndex || undefined}
              data-selected={option.value === value || undefined}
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
      </div>
    ) : null;

  return (
    <div ref={containerRef} className="ds-combobox-wrap" onBlur={closeWhenFocusLeaves}>
      <input
        {...fieldAria}
        id={id}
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
        aria-expanded={open}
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
        <ChevronDown aria-hidden="true" className="ds-combobox__chevron" size={16} />
      </button>
      {optionList && canUseDom ? createPortal(optionList, document.body) : optionList}
    </div>
  );
}
