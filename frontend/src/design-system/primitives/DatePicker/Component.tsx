import { CalendarDays, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, X } from 'lucide-react';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { CSSProperties, KeyboardEvent } from 'react';
import type { DatePickerProps, DateRangeValue } from './types';

const panelGap = 4;
const weekdayLabels = ['一', '二', '三', '四', '五', '六', '日'];
const monthLabels = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'];

function classNames(...values: Array<string | false | null | undefined>) {
  return values.filter(Boolean).join(' ');
}

function localToday() {
  return formatDate(new Date());
}

function thisMonth() {
  return localToday().slice(0, 7);
}

function isValidDateValue(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

function isValidMonthValue(value: string) {
  const match = /^(\d{4})-(\d{2})$/.exec(value);
  if (!match) {
    return false;
  }
  const month = Number(match[2]);
  return month >= 1 && month <= 12;
}

function parseDate(value: string) {
  if (!isValidDateValue(value)) {
    return new Date();
  }
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, month - 1, day);
}

function parseMonth(value: string) {
  if (!isValidMonthValue(value)) {
    return new Date();
  }
  const [year, month] = value.split('-').map(Number);
  return new Date(year, month - 1, 1);
}

function formatDate(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function formatMonth(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

function monthTitle(date: Date) {
  return `${date.getFullYear()}年${date.getMonth() + 1}月`;
}

function addMonths(date: Date, amount: number) {
  return new Date(date.getFullYear(), date.getMonth() + amount, 1);
}

function addDays(value: string, amount: number) {
  const date = parseDate(value);
  date.setDate(date.getDate() + amount);
  return formatDate(date);
}

function addMonthsToValue(value: string, amount: number) {
  const date = parseMonth(value);
  date.setMonth(date.getMonth() + amount);
  return formatMonth(date);
}

function firstDayOffset(date: Date) {
  return (new Date(date.getFullYear(), date.getMonth(), 1).getDay() + 6) % 7;
}

function calendarDates(panelMonth: Date) {
  const start = new Date(panelMonth.getFullYear(), panelMonth.getMonth(), 1 - firstDayOffset(panelMonth));
  return Array.from({ length: 42 }, (_, index) => {
    const date = new Date(start);
    date.setDate(start.getDate() + index);
    return date;
  });
}

function compareRange(a: string, b: string) {
  return a.localeCompare(b);
}

function normalizeRange(from: string, to: string): DateRangeValue {
  return compareRange(from, to) <= 0 ? { from, to } : { from: to, to: from };
}

function panelPositionStyle(trigger: HTMLElement | null): CSSProperties | null {
  if (!trigger || typeof document === 'undefined' || typeof window === 'undefined') {
    return null;
  }
  const rect = trigger.getBoundingClientRect();
  const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
  const viewportWidth = window.innerWidth || document.documentElement.clientWidth;
  const panelHeight = 392;
  const panelWidth = Math.max(304, Math.min(360, viewportWidth - panelGap * 2));
  const availableBelow = viewportHeight - rect.bottom - panelGap;
  const shouldFlip = availableBelow < panelHeight && rect.top > availableBelow;
  const desiredTop = shouldFlip ? rect.top - panelGap - panelHeight : rect.bottom + panelGap;
  const top = Math.min(Math.max(panelGap, desiredTop), Math.max(panelGap, viewportHeight - panelGap - panelHeight));
  const left = Math.min(Math.max(panelGap, rect.left), Math.max(panelGap, viewportWidth - panelWidth - panelGap));
  return { left, top, width: panelWidth };
}

function usePanelPosition(open: boolean, triggerRef: React.RefObject<HTMLElement | null>) {
  const [panelStyle, setPanelStyle] = useState<CSSProperties>({});
  const canUseDom = typeof document !== 'undefined';

  const updatePanelPosition = useCallback((target: HTMLElement | null = triggerRef.current) => {
    if (!canUseDom) {
      return;
    }
    const nextStyle = panelPositionStyle(target);
    if (nextStyle) {
      setPanelStyle(nextStyle);
    }
  }, [canUseDom, triggerRef]);

  useLayoutEffect(() => {
    if (!open || !canUseDom) {
      return undefined;
    }
    updatePanelPosition();
    const update = () => updatePanelPosition();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [canUseDom, open, updatePanelPosition]);

  return { canUseDom, panelStyle: (open ? panelPositionStyle(triggerRef.current) : null) ?? panelStyle, updatePanelPosition };
}

function rangeLabel(value: DateRangeValue, placeholder: string) {
  if (value.from && value.to) {
    return `${value.from} 至 ${value.to}`;
  }
  if (value.from) {
    return `${value.from} 至 ...`;
  }
  if (value.to) {
    return `... 至 ${value.to}`;
  }
  return placeholder;
}

function HiddenInput({ disabled, mode, name, value }: { disabled?: boolean; mode: 'date' | 'month' | 'range'; name?: string; value: string | DateRangeValue }) {
  if (!name || disabled) {
    return null;
  }
  if (mode === 'range' && typeof value !== 'string') {
    return (
      <>
        <input name={`${name}From`} type="hidden" value={value.from} />
        <input name={`${name}To`} type="hidden" value={value.to} />
      </>
    );
  }
  return <input name={name} type="hidden" value={String(value)} />;
}

export function DatePicker(props: DatePickerProps) {
  const {
    ariaLabel,
    className,
    clearable = true,
    disabled,
    disabledDate,
    id,
    invalid,
    name,
    placeholder,
    readOnly,
    style
  } = props;
  const mode = props.mode ?? 'date';
  const generatedId = useId();
  const dialogId = `${generatedId}-dialog`;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const initialDate = mode === 'month'
    ? parseMonth(props.value as string)
    : parseDate(mode === 'range' ? ((props.value as DateRangeValue).from || (props.value as DateRangeValue).to || localToday()) : (props.value as string || localToday()));
  const [panelMonth, setPanelMonth] = useState(new Date(initialDate.getFullYear(), initialDate.getMonth(), 1));
  const [focusValue, setFocusValue] = useState(mode === 'month' ? formatMonth(initialDate) : formatDate(initialDate));
  const [draftFrom, setDraftFrom] = useState<string | null>(null);
  const [hoverValue, setHoverValue] = useState<string | null>(null);
  const { canUseDom, panelStyle, updatePanelPosition } = usePanelPosition(open, triggerRef);
  const today = localToday();
  const currentMonth = thisMonth();
  const displayValue = mode === 'range'
    ? rangeLabel(props.value as DateRangeValue, placeholder ?? '请选择日期范围')
    : (props.value as string) || placeholder || (mode === 'month' ? '请选择月份' : '请选择日期');
  const hasValue = mode === 'range' ? Boolean((props.value as DateRangeValue).from || (props.value as DateRangeValue).to) : Boolean(props.value);
  const triggerAriaLabel = ariaLabel
    ? `${ariaLabel}，${hasValue ? `当前 ${displayValue}` : displayValue || '未选择'}`
    : undefined;

  const isValueDisabled = useCallback((value: string) => {
    if (props.min && compareRange(value, props.min) < 0) {
      return true;
    }
    if (props.max && compareRange(value, props.max) > 0) {
      return true;
    }
    return disabledDate?.(value) ?? false;
  }, [disabledDate, props.max, props.min]);

  const close = useCallback(() => {
    setOpen(false);
    setDraftFrom(null);
    setHoverValue(null);
  }, []);

  const focusTrigger = useCallback(() => {
    window.setTimeout(() => triggerRef.current?.focus(), 0);
  }, []);

  const openPanel = useCallback((target?: HTMLElement | null) => {
    if (disabled || readOnly) {
      return;
    }
    const nextBase = mode === 'month'
      ? parseMonth((props.value as string) || currentMonth)
      : parseDate(mode === 'range' ? ((props.value as DateRangeValue).from || (props.value as DateRangeValue).to || today) : ((props.value as string) || today));
    setPanelMonth(new Date(nextBase.getFullYear(), nextBase.getMonth(), 1));
    setFocusValue(mode === 'month' ? formatMonth(nextBase) : formatDate(nextBase));
    updatePanelPosition(target ?? triggerRef.current);
    setOpen(true);
  }, [currentMonth, disabled, mode, props.value, readOnly, today, updatePanelPosition]);

  useLayoutEffect(() => {
    if (!open || typeof document === 'undefined') {
      return undefined;
    }
    function containsTarget(target: EventTarget | null) {
      return target instanceof Node && (triggerRef.current?.contains(target) || panelRef.current?.contains(target));
    }
    function closeWhenClickLeaves(event: MouseEvent | TouchEvent) {
      if (!containsTarget(event.target)) {
        close();
      }
    }
    document.addEventListener('mousedown', closeWhenClickLeaves);
    document.addEventListener('touchstart', closeWhenClickLeaves);
    return () => {
      document.removeEventListener('mousedown', closeWhenClickLeaves);
      document.removeEventListener('touchstart', closeWhenClickLeaves);
    };
  }, [close, open]);

  useEffect(() => {
    if (!open || !panelRef.current) {
      return;
    }
    const cell = panelRef.current.querySelector<HTMLElement>(`[data-datepicker-value="${focusValue}"]`);
    cell?.focus();
  }, [focusValue, open, panelMonth]);

  useLayoutEffect(() => {
    const trigger = triggerRef.current;
    if (!trigger) {
      return undefined;
    }
    function handleNativeChange(event: Event) {
      const eventValue = typeof (event.target as { value?: unknown } | null)?.value === 'string' ? String((event.target as { value?: unknown }).value) : '';
      if (mode === 'month') {
        if (!eventValue || isValidMonthValue(eventValue)) {
          (props.onValueChange as ((value: string) => void) | undefined)?.(eventValue);
        }
        return;
      }
      if (mode === 'range') {
        const parts = eventValue.includes(',') ? eventValue.split(',') : eventValue.trim().split(/[/ ]+/);
        const from = parts[0]?.trim() ?? '';
        const to = parts[1]?.trim() ?? '';
        if ((!from || isValidDateValue(from)) && (!to || isValidDateValue(to))) {
          (props.onValueChange as ((value: DateRangeValue) => void) | undefined)?.(from && to ? normalizeRange(from, to) : { from, to });
        }
        return;
      }
      if (!eventValue || isValidDateValue(eventValue)) {
        (props.onValueChange as ((value: string) => void) | undefined)?.(eventValue);
      }
    }
    trigger.addEventListener('change', handleNativeChange);
    return () => trigger.removeEventListener('change', handleNativeChange);
  }, [mode, props]);

  function commitDate(value: string) {
    if (isValueDisabled(value)) {
      return;
    }
    if (mode === 'range') {
      if (!draftFrom) {
        setDraftFrom(value);
        setFocusValue(value);
        return;
      }
      (props.onValueChange as (value: DateRangeValue) => void)?.(normalizeRange(draftFrom, value));
      close();
      focusTrigger();
      return;
    }
    (props.onValueChange as ((value: string) => void) | undefined)?.(value);
    close();
    focusTrigger();
  }

  function commitMonth(value: string) {
    if (isValueDisabled(value)) {
      return;
    }
    (props.onValueChange as ((value: string) => void) | undefined)?.(value);
    close();
    focusTrigger();
  }

  function clearValue() {
    if (mode === 'range') {
      (props.onValueChange as (value: DateRangeValue) => void)?.({ from: '', to: '' });
    } else {
      (props.onValueChange as ((value: string) => void) | undefined)?.('');
    }
    close();
    focusTrigger();
  }

  function applyRangeDraft() {
    if (mode !== 'range' || !draftFrom) {
      return;
    }
    (props.onValueChange as (value: DateRangeValue) => void)?.({ from: draftFrom, to: '' });
    close();
    focusTrigger();
  }

  function chooseToday() {
    if (mode === 'month') {
      commitMonth(currentMonth);
      return;
    }
    commitDate(today);
  }

  function movePanel(amount: number) {
    setPanelMonth((current) => addMonths(current, amount));
  }

  function selectYear(year: number) {
    setPanelMonth((current) => new Date(year, current.getMonth(), 1));
  }

  function selectMonth(month: number) {
    setPanelMonth((current) => new Date(current.getFullYear(), month, 1));
  }

  function handleTriggerKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      openPanel(event.currentTarget);
    }
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      close();
    }
  }

  function updateFocus(nextValue: string) {
    setFocusValue(nextValue);
    const nextDate = mode === 'month' ? parseMonth(nextValue) : parseDate(nextValue);
    setPanelMonth(new Date(nextDate.getFullYear(), nextDate.getMonth(), 1));
  }

  function handlePanelKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      focusTrigger();
      return;
    }
    if (event.key === 'PageUp') {
      event.preventDefault();
      movePanel(-1);
      updateFocus(mode === 'month' ? addMonthsToValue(focusValue, -12) : addDays(focusValue, -30));
      return;
    }
    if (event.key === 'PageDown') {
      event.preventDefault();
      movePanel(1);
      updateFocus(mode === 'month' ? addMonthsToValue(focusValue, 12) : addDays(focusValue, 30));
      return;
    }
    const keyMoves: Record<string, number> = mode === 'month'
      ? { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3 }
      : { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    const move = keyMoves[event.key];
    if (move) {
      event.preventDefault();
      updateFocus(mode === 'month' ? addMonthsToValue(focusValue, move) : addDays(focusValue, move));
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (mode === 'month') {
        commitMonth(focusValue);
      } else {
        commitDate(focusValue);
      }
    }
  }

  const quickYears = useMemo(() => {
    const year = panelMonth.getFullYear();
    return [year - 1, year, year + 1];
  }, [panelMonth]);

  const selectedRange = mode === 'range' ? props.value as DateRangeValue : { from: '', to: '' };
  const hoverRange = draftFrom && hoverValue ? normalizeRange(draftFrom, hoverValue) : null;

  const panel = open ? (
    <div
      aria-label={ariaLabel ?? (mode === 'month' ? '选择月份' : '选择日期')}
      className="ds-datepicker__panel"
      id={dialogId}
      onKeyDown={handlePanelKeyDown}
      ref={panelRef}
      role="dialog"
      style={panelStyle}
    >
      <div className="ds-datepicker__header">
        <button aria-label="上一年" className="ds-datepicker__nav" onClick={() => movePanel(-12)} type="button"><ChevronsLeft aria-hidden size={16} /></button>
        <button aria-label="上一月" className="ds-datepicker__nav" onClick={() => movePanel(-1)} type="button"><ChevronLeft aria-hidden size={16} /></button>
        <div className="ds-datepicker__selectors">
          <span className="ds-datepicker__title">{mode === 'month' ? `${panelMonth.getFullYear()}年` : monthTitle(panelMonth)}</span>
        </div>
        <button aria-label="下一月" className="ds-datepicker__nav" onClick={() => movePanel(1)} type="button"><ChevronRight aria-hidden size={16} /></button>
        <button aria-label="下一年" className="ds-datepicker__nav" onClick={() => movePanel(12)} type="button"><ChevronsRight aria-hidden size={16} /></button>
      </div>
      <div className="ds-datepicker__quick" aria-label="年月快速选择">
        {quickYears.map((year) => (
          <button
            aria-pressed={panelMonth.getFullYear() === year}
            className="ds-datepicker__quick-button"
            key={year}
            onClick={() => selectYear(year)}
            type="button"
          >
            {year}年
          </button>
        ))}
        {mode !== 'month'
          ? monthLabels.map((label, index) => (
            <button
              aria-pressed={panelMonth.getMonth() === index}
              className="ds-datepicker__quick-button"
              key={label}
              onClick={() => selectMonth(index)}
              type="button"
            >
              {label}
            </button>
          ))
          : null}
      </div>
      {mode === 'month' ? (
        <div className="ds-datepicker__month-grid" role="grid" aria-label={`${panelMonth.getFullYear()}年月份`}>
          {monthLabels.map((label, index) => {
            const date = new Date(panelMonth.getFullYear(), index, 1);
            const value = formatMonth(date);
            const selected = props.value === value;
            const disabledCell = isValueDisabled(value);
            return (
              <button
                aria-disabled={disabledCell || undefined}
                aria-label={`${panelMonth.getFullYear()}年${index + 1}月`}
                aria-selected={selected}
                className={classNames('ds-datepicker__month', selected && 'ds-datepicker__cell--selected', value === currentMonth && 'ds-datepicker__cell--today')}
                data-datepicker-value={value}
                key={value}
                onClick={() => commitMonth(value)}
                role="gridcell"
                tabIndex={focusValue === value ? 0 : -1}
                type="button"
              >
                {label}
              </button>
            );
          })}
        </div>
      ) : (
        <>
          <div className="ds-datepicker__month-title">{monthTitle(panelMonth)}</div>
          <div className="ds-datepicker__weekdays">
            {weekdayLabels.map((label) => <span key={label}>{label}</span>)}
          </div>
          <div className="ds-datepicker__grid" role="grid" aria-label={monthTitle(panelMonth)}>
            {calendarDates(panelMonth).map((date) => {
              const value = formatDate(date);
              const inCurrentMonth = date.getMonth() === panelMonth.getMonth();
              const disabledCell = isValueDisabled(value);
              const selected = mode === 'range' ? value === selectedRange.from || value === selectedRange.to || value === draftFrom : props.value === value;
              const inStoredRange = mode === 'range' && selectedRange.from && selectedRange.to && compareRange(value, selectedRange.from) >= 0 && compareRange(value, selectedRange.to) <= 0;
              const inHoverRange = hoverRange && compareRange(value, hoverRange.from) >= 0 && compareRange(value, hoverRange.to) <= 0;
              return (
                <button
                  aria-disabled={disabledCell || undefined}
                  aria-label={`${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`}
                  aria-selected={selected}
                  className={classNames(
                    'ds-datepicker__cell',
                    !inCurrentMonth && 'ds-datepicker__cell--muted',
                    selected && 'ds-datepicker__cell--selected',
                    value === today && 'ds-datepicker__cell--today',
                    (inStoredRange || inHoverRange) && 'ds-datepicker__cell--in-range'
                  )}
                  data-datepicker-value={value}
                  key={value}
                  onClick={() => commitDate(value)}
                  onMouseEnter={() => setHoverValue(value)}
                  role="gridcell"
                  tabIndex={focusValue === value ? 0 : -1}
                  type="button"
                >
                  {date.getDate()}
                </button>
              );
            })}
          </div>
        </>
      )}
      <div className="ds-datepicker__footer">
        <button className="ds-button ds-button--secondary" onClick={chooseToday} type="button">{mode === 'month' ? '本月' : '今天'}</button>
        {mode === 'range' ? (
          <button className="ds-button ds-button--primary" disabled={!draftFrom} onClick={applyRangeDraft} type="button">
            应用
          </button>
        ) : null}
        {clearable ? (
          <button className="ds-button" onClick={clearValue} type="button">
            <X aria-hidden size={14} />
            清除
          </button>
        ) : null}
      </div>
    </div>
  ) : null;

  return (
    <>
      <button
        aria-controls={open ? dialogId : undefined}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-invalid={invalid || undefined}
        aria-label={triggerAriaLabel}
        aria-readonly={readOnly || undefined}
        className={classNames('ds-datepicker', !hasValue && 'ds-datepicker--placeholder', invalid && 'ds-datepicker--invalid', className)}
        disabled={disabled}
        id={id}
        onClick={(event) => (open ? close() : openPanel(event.currentTarget))}
        onKeyDown={handleTriggerKeyDown}
        ref={triggerRef}
        style={style}
        type="button"
        value={mode === 'range' ? `${(props.value as DateRangeValue).from} ${(props.value as DateRangeValue).to}`.trim() : String(props.value)}
      >
        <span className="ds-datepicker__value">{displayValue}</span>
        <CalendarDays aria-hidden className="ds-datepicker__icon" size={16} strokeWidth={1.8} />
      </button>
      <HiddenInput disabled={disabled} mode={mode} name={name} value={props.value} />
      {panel && canUseDom ? createPortal(panel, document.body) : panel}
    </>
  );
}
