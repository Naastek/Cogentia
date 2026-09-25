import { Check, ChevronDown } from '../../icons';
import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { CSSProperties, ChangeEvent, KeyboardEvent, ReactNode } from 'react';
import type { MultiSelectProps, SelectOption, SelectProps } from './types';

const listGap = 4;
const defaultListMaxHeight = 248;

function classNames(...values: Array<string | false | null | undefined>) {
  return values.filter(Boolean).join(' ');
}

function textFromNode(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(textFromNode).filter(Boolean).join('');
  }
  return '';
}

function optionText(option: SelectOption) {
  return textFromNode(option.label) || option.value;
}

function menuPositionStyle(trigger: HTMLElement | null, menu: HTMLElement | null = null, menuMinWidth = 0): CSSProperties | null {
  if (!trigger || typeof document === 'undefined' || typeof window === 'undefined') {
    return null;
  }

  const rect = trigger.getBoundingClientRect();
  const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
  const viewportWidth = window.innerWidth || document.documentElement.clientWidth;
  const availableBelow = Math.max(0, viewportHeight - rect.bottom - listGap);
  const availableAbove = Math.max(0, rect.top - listGap);
  const shouldFlip = availableBelow < defaultListMaxHeight && availableAbove > availableBelow;
  const selectedSpace = shouldFlip ? availableAbove : availableBelow;
  const viewportSpace = Math.max(0, viewportHeight - listGap * 2);
  const maxHeight = Math.min(defaultListMaxHeight, selectedSpace || viewportSpace, viewportSpace);
  const measuredHeight = menu?.getBoundingClientRect().height ?? 0;
  const renderedHeight = measuredHeight > 0 ? Math.min(measuredHeight, maxHeight) : maxHeight;
  const desiredTop = shouldFlip ? rect.top - listGap - renderedHeight : rect.bottom + listGap;
  const top = Math.min(Math.max(listGap, desiredTop), Math.max(listGap, viewportHeight - listGap - renderedHeight));
  const width = Math.min(Math.max(rect.width, menuMinWidth), Math.max(0, viewportWidth - listGap * 2));
  const left = Math.min(Math.max(listGap, rect.left), Math.max(listGap, viewportWidth - width - listGap));

  return {
    left,
    maxHeight,
    top,
    width
  };
}

function useMenuPosition(
  open: boolean,
  triggerRef: React.RefObject<HTMLElement | null>,
  listRef: React.RefObject<HTMLElement | null>,
  menuMinWidth = 0
) {
  const [listStyle, setListStyle] = useState<CSSProperties>({});
  const canUseDom = typeof document !== 'undefined';

  const updateListPosition = useCallback((target: HTMLElement | null = triggerRef.current) => {
    if (!canUseDom) {
      return;
    }
    const nextStyle = menuPositionStyle(target, listRef.current, menuMinWidth);
    if (!nextStyle) {
      return;
    }

    setListStyle(nextStyle);
  }, [canUseDom, listRef, menuMinWidth, triggerRef]);

  useLayoutEffect(() => {
    if (!open || !canUseDom) {
      return undefined;
    }

    updateListPosition();
    const updateFromCurrentTrigger = () => updateListPosition();
    window.addEventListener('resize', updateFromCurrentTrigger);
    window.addEventListener('scroll', updateFromCurrentTrigger, true);
    window.visualViewport?.addEventListener('resize', updateFromCurrentTrigger);
    window.visualViewport?.addEventListener('scroll', updateFromCurrentTrigger);

    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updateFromCurrentTrigger);
    if (triggerRef.current) {
      observer?.observe(triggerRef.current);
    }
    if (listRef.current) {
      observer?.observe(listRef.current);
    }

    return () => {
      window.removeEventListener('resize', updateFromCurrentTrigger);
      window.removeEventListener('scroll', updateFromCurrentTrigger, true);
      window.visualViewport?.removeEventListener('resize', updateFromCurrentTrigger);
      window.visualViewport?.removeEventListener('scroll', updateFromCurrentTrigger);
      observer?.disconnect();
    };
  }, [canUseDom, listRef, open, triggerRef, updateListPosition]);

  return { canUseDom, listStyle, updateListPosition };
}

function useOutsideClose(open: boolean, triggerRef: React.RefObject<HTMLElement | null>, listRef: React.RefObject<HTMLElement | null>, close: () => void) {
  useLayoutEffect(() => {
    if (!open || typeof document === 'undefined') {
      return undefined;
    }

    function containsTarget(target: EventTarget | null) {
      return target instanceof Node && (triggerRef.current?.contains(target) || listRef.current?.contains(target));
    }

    function closeWhenClickLeaves(event: MouseEvent | TouchEvent) {
      if (!containsTarget(event.target)) {
        close();
      }
    }

    function closeWhenFocusLeaves(event: FocusEvent) {
      if (!containsTarget(event.target)) {
        close();
      }
    }

    document.addEventListener('mousedown', closeWhenClickLeaves);
    document.addEventListener('touchstart', closeWhenClickLeaves);
    document.addEventListener('focusin', closeWhenFocusLeaves);

    return () => {
      document.removeEventListener('mousedown', closeWhenClickLeaves);
      document.removeEventListener('touchstart', closeWhenClickLeaves);
      document.removeEventListener('focusin', closeWhenFocusLeaves);
    };
  }, [close, listRef, open, triggerRef]);
}

function HiddenInput({ disabled, name, value }: { disabled?: boolean; name?: string; value: string | string[] }) {
  if (!name || disabled) {
    return null;
  }
  if (Array.isArray(value)) {
    return (
      <>
        {value.map((item) => (
          <input key={item} name={name} type="hidden" value={item} />
        ))}
      </>
    );
  }
  return <input name={name} type="hidden" value={value} />;
}

export function Select({
  ariaLabel,
  'aria-describedby': ariaDescribedBy,
  'aria-errormessage': ariaErrorMessage,
  'aria-invalid': ariaInvalid,
  className,
  defaultValue = '',
  defaultOpen = false,
  disabled,
  id,
  loading = false,
  loadingLabel = '加载中',
  menuClassName,
  menuFooter,
  menuMinWidth = 0,
  name,
  onBlur,
  onValueChange,
  options = [],
  placeholder,
  style,
  value
}: SelectProps) {
  const generatedId = useId();
  const listId = `${generatedId}-options`;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const footerRef = useRef<HTMLDivElement>(null);
  const compatibilityOptionsRef = useRef<Array<{ selected: boolean; value: string }>>([]);
  const [open, setOpen] = useState(defaultOpen && !loading);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [internalValue, setInternalValue] = useState(defaultValue);
  const currentValue = value ?? internalValue;
  const expanded = open;
  const enabledOptions = useMemo(() => options.filter((option) => !option.disabled), [options]);
  const selectedOption = options.find((option) => option.value === currentValue);
  const displayValue = loading ? loadingLabel : selectedOption?.label ?? placeholder ?? '';
  const hasValue = Boolean(selectedOption);
  const { canUseDom, listStyle, updateListPosition } = useMenuPosition(expanded, triggerRef, listRef, menuMinWidth);

  const closeMenu = useCallback(() => {
    setOpen(false);
    setActiveIndex(-1);
    onBlur?.();
  }, [onBlur]);

  useOutsideClose(expanded, triggerRef, listRef, closeMenu);

  const commitValue = useCallback((nextValue: string) => {
    if (value === undefined) {
      setInternalValue(nextValue);
    }
    onValueChange?.(nextValue);
    closeMenu();
  }, [closeMenu, onValueChange, value]);

  function handleCompatibilityChange(event: ChangeEvent<HTMLButtonElement>) {
    commitValue(event.target.value || event.currentTarget.value);
  }

  useLayoutEffect(() => {
    compatibilityOptionsRef.current = options.map((option) => ({
      selected: option.value === currentValue,
      value: option.value
    }));

    const trigger = triggerRef.current;
    if (!trigger) {
      return undefined;
    }

    Object.defineProperty(trigger, 'options', {
      configurable: true,
      get: () => compatibilityOptionsRef.current
    });

    function handleNativeChange(event: Event) {
      const eventValue = typeof (event.target as { value?: unknown } | null)?.value === 'string' ? String((event.target as { value?: unknown }).value) : '';
      const target = event.currentTarget as HTMLButtonElement;
      commitValue(eventValue || target.value || '');
    }

    trigger.addEventListener('change', handleNativeChange);
    return () => trigger.removeEventListener('change', handleNativeChange);
  }, [commitValue, currentValue, options]);

  function indexOfCurrentValue() {
    const selectedIndex = options.findIndex((option) => option.value === currentValue && !option.disabled);
    return selectedIndex >= 0 ? selectedIndex : options.findIndex((option) => !option.disabled);
  }

  function moveActive(direction: 1 | -1) {
    if (enabledOptions.length === 0) {
      return;
    }
    updateListPosition();
    setOpen(true);
    setActiveIndex((current) => {
      const baseIndex = current >= 0 ? current : indexOfCurrentValue();
      const currentOption = options[baseIndex];
      const enabledIndex = currentOption ? enabledOptions.findIndex((option) => option.value === currentOption.value) : -1;
      const nextEnabledIndex = enabledIndex < 0 ? 0 : (enabledIndex + direction + enabledOptions.length) % enabledOptions.length;
      return options.findIndex((option) => option.value === enabledOptions[nextEnabledIndex].value);
    });
  }

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      moveActive(1);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      moveActive(-1);
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      updateListPosition(event.currentTarget);
      if (open && activeIndex >= 0 && options[activeIndex] && !options[activeIndex].disabled) {
        commitValue(options[activeIndex].value);
      } else {
        setOpen(true);
        setActiveIndex(indexOfCurrentValue());
      }
      return;
    }
    if (event.key === 'Tab' && expanded) {
      if (!event.shiftKey && menuFooter) {
        const firstFooterControl = footerRef.current?.querySelector<HTMLElement>(
          'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])'
        );
        if (firstFooterControl) {
          event.preventDefault();
          firstFooterControl.focus();
          return;
        }
      }
      closeMenu();
      return;
    }
    if (event.key === 'Escape' && expanded) {
      event.preventDefault();
      closeMenu();
    }
  }

  function handleFooterKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const restoreTriggerFocus = () => window.setTimeout(() => triggerRef.current?.focus(), 0);
    if (event.key === 'Escape') {
      event.preventDefault();
      closeMenu();
      restoreTriggerFocus();
      return;
    }
    if (event.key === 'Tab' && event.shiftKey) {
      const firstFooterControl = footerRef.current?.querySelector<HTMLElement>(
        'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])'
      );
      if (event.target !== firstFooterControl) {
        return;
      }
      event.preventDefault();
      restoreTriggerFocus();
    }
  }

  const listbox =
    expanded && !loading ? (
      <div ref={listRef} className={classNames('ds-select__list', menuClassName)} data-ds-select-listbox="true" style={listStyle}>
        <div aria-label={ariaLabel} className="ds-select__scroll ds-scrollarea" id={listId} role="listbox">
          {placeholder ? (
            <button
              aria-selected={!hasValue}
              className="ds-select__option"
              onClick={() => commitValue('')}
              onMouseDown={(event) => event.preventDefault()}
              role="option"
              tabIndex={-1}
              type="button"
              value=""
            >
              <span>{placeholder}</span>
              {!hasValue ? <Check aria-hidden="true" size={16} /> : null}
            </button>
          ) : null}
          {options.map((option, index) => {
            const selected = option.value === currentValue;
            return (
              <button
                aria-disabled={option.disabled || undefined}
                aria-selected={selected}
                className="ds-select__option"
                data-active={index === activeIndex || undefined}
                disabled={option.disabled}
                id={`${listId}-${index}`}
                key={option.value}
                onClick={() => commitValue(option.value)}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setActiveIndex(index)}
                role="option"
                tabIndex={-1}
                type="button"
                value={option.value}
              >
                <span>{option.label}</span>
                {selected ? <Check aria-hidden="true" size={16} /> : null}
              </button>
            );
          })}
        </div>
        {menuFooter ? (
          <div
            className="ds-select__footer"
            onKeyDown={handleFooterKeyDown}
            ref={footerRef}
          >
            {menuFooter}
          </div>
        ) : null}
      </div>
    ) : null;

  return (
    <>
      <button
        aria-activedescendant={expanded && activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined}
        aria-busy={loading || undefined}
        aria-controls={expanded ? listId : undefined}
        aria-expanded={expanded}
        aria-haspopup="listbox"
        aria-label={ariaLabel}
        aria-describedby={ariaDescribedBy}
        aria-errormessage={ariaErrorMessage}
        aria-invalid={ariaInvalid}
        className={classNames('ds-select', !hasValue && !loading && 'ds-select--placeholder', className)}
        disabled={disabled || loading}
        id={id}
        onClick={(event) => {
          updateListPosition(event.currentTarget);
          setOpen((current) => !current);
          setActiveIndex(indexOfCurrentValue());
        }}
        onChange={handleCompatibilityChange}
        onKeyDown={handleKeyDown}
        ref={triggerRef}
        role="combobox"
        style={style}
        type="button"
        value={currentValue}
      >
        <span className="ds-select__value">{displayValue}</span>
        <ChevronDown aria-hidden="true" className="ds-select__chevron" size={16} />
      </button>
      <HiddenInput disabled={disabled || loading} name={name} value={currentValue} />
      {listbox && canUseDom ? createPortal(listbox, document.body) : listbox}
    </>
  );
}

export function MultiSelect({
  ariaLabel,
  'aria-describedby': ariaDescribedBy,
  'aria-errormessage': ariaErrorMessage,
  'aria-invalid': ariaInvalid,
  className,
  defaultOpen = false,
  disabled,
  id,
  name,
  onValueChange,
  options = [],
  placeholder = '请选择',
  style,
  value
}: MultiSelectProps) {
  const generatedId = useId();
  const listId = `${generatedId}-options`;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const compatibilityOptionsRef = useRef<Array<{ selected: boolean; value: string }>>([]);
  const [open, setOpen] = useState(defaultOpen);
  const [activeIndex, setActiveIndex] = useState(-1);
  const selectedValues = useMemo(() => new Set(value), [value]);
  const expanded = open;
  const selectedLabels = options.filter((option) => selectedValues.has(option.value)).map(optionText);
  const displayValue = selectedLabels.length > 0 ? selectedLabels.join('、') : placeholder;
  const { canUseDom, listStyle, updateListPosition } = useMenuPosition(expanded, triggerRef, listRef);

  function closeMenu() {
    setOpen(false);
    setActiveIndex(-1);
  }

  useOutsideClose(expanded, triggerRef, listRef, closeMenu);

  function toggleValue(nextValue: string) {
    const next = selectedValues.has(nextValue) ? value.filter((item) => item !== nextValue) : [...value, nextValue];
    onValueChange(next);
  }

  useLayoutEffect(() => {
    compatibilityOptionsRef.current = options.map((option) => ({
      selected: selectedValues.has(option.value),
      value: option.value
    }));

    const trigger = triggerRef.current;
    if (!trigger) {
      return undefined;
    }

    Object.defineProperty(trigger, 'options', {
      configurable: true,
      get: () => compatibilityOptionsRef.current
    });

    function handleNativeChange(event: Event) {
      const eventValue = typeof (event.target as { value?: unknown } | null)?.value === 'string' ? String((event.target as { value?: unknown }).value) : '';
      const target = event.currentTarget as HTMLButtonElement;
      const nextValue = eventValue || target.value;
      onValueChange(nextValue ? nextValue.split(',').filter(Boolean) : compatibilityOptionsRef.current.filter((option) => option.selected).map((option) => option.value));
    }

    trigger.addEventListener('change', handleNativeChange);
    return () => trigger.removeEventListener('change', handleNativeChange);
  }, [onValueChange, options, selectedValues]);

  function moveActive(direction: 1 | -1) {
    const enabledOptions = options.filter((option) => !option.disabled);
    if (enabledOptions.length === 0) {
      return;
    }
    updateListPosition();
    setOpen(true);
    setActiveIndex((current) => {
      const baseIndex = current >= 0 ? current : options.findIndex((option) => !option.disabled);
      const currentOption = options[baseIndex];
      const enabledIndex = currentOption ? enabledOptions.findIndex((option) => option.value === currentOption.value) : -1;
      const nextEnabledIndex = enabledIndex < 0 ? 0 : (enabledIndex + direction + enabledOptions.length) % enabledOptions.length;
      return options.findIndex((option) => option.value === enabledOptions[nextEnabledIndex].value);
    });
  }

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      moveActive(1);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      moveActive(-1);
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      updateListPosition(event.currentTarget);
      if (open && activeIndex >= 0 && options[activeIndex] && !options[activeIndex].disabled) {
        toggleValue(options[activeIndex].value);
      } else {
        setOpen(true);
        setActiveIndex(options.findIndex((option) => !option.disabled));
      }
      return;
    }
    if (event.key === 'Tab' && expanded) {
      closeMenu();
      return;
    }
    if (event.key === 'Escape' && expanded) {
      event.preventDefault();
      closeMenu();
    }
  }

  const listbox = expanded ? (
    <div ref={listRef} className="ds-select__list" data-ds-select-listbox="true" style={listStyle}>
      <div aria-label={ariaLabel} aria-multiselectable="true" className="ds-select__scroll ds-scrollarea" id={listId} role="listbox">
        {options.map((option, index) => {
          const selected = selectedValues.has(option.value);
          return (
            <button
              aria-disabled={option.disabled || undefined}
              aria-selected={selected}
              className="ds-select__option"
              disabled={option.disabled}
              id={`${listId}-${index}`}
              key={option.value}
              onClick={() => toggleValue(option.value)}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setActiveIndex(index)}
              role="option"
              tabIndex={-1}
              type="button"
              value={option.value}
            >
              <span>{option.label}</span>
              {selected ? <Check aria-hidden="true" size={16} /> : null}
            </button>
          );
        })}
      </div>
    </div>
  ) : null;

  return (
    <>
      <button
        aria-activedescendant={expanded && activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined}
        aria-controls={expanded ? listId : undefined}
        aria-expanded={expanded}
        aria-haspopup="listbox"
        aria-label={ariaLabel}
        aria-describedby={ariaDescribedBy}
        aria-errormessage={ariaErrorMessage}
        aria-invalid={ariaInvalid}
        className={classNames('ds-select', 'ds-select--multiple', selectedLabels.length === 0 && 'ds-select--placeholder', className)}
        disabled={disabled}
        id={id}
        onClick={(event) => {
          updateListPosition(event.currentTarget);
          setOpen((current) => !current);
          setActiveIndex(options.findIndex((option) => !option.disabled));
        }}
        onKeyDown={handleKeyDown}
        ref={triggerRef}
        role="combobox"
        style={style}
        type="button"
        value={value.join(',')}
      >
        <span className="ds-select__value">{displayValue}</span>
        <ChevronDown aria-hidden="true" className="ds-select__chevron" size={16} />
      </button>
      <HiddenInput disabled={disabled} name={name} value={value} />
      {listbox && canUseDom ? createPortal(listbox, document.body) : listbox}
    </>
  );
}
