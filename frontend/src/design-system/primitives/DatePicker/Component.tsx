import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, X } from '../../icons';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { CSSProperties, KeyboardEvent } from 'react';
import { precisionRangeLabel, precisionRangeOptions, type PrecisionRangeOption } from './precisionRanges';
import type { CalendarDatePickerProps, DatePickerProps, DatePickerRangeProps, DateRangePrecision, DateRangeValue } from './types';
import { Select } from '../Select';

const panelGap = 4;
const weekdayLabels = ['一', '二', '三', '四', '五', '六', '日'];
const monthLabels = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'];
const defaultRangePrecisions: DateRangePrecision[] = ['week', 'biweek', 'month', 'quarter', 'year'];
const rangePrecisionLabels: Record<DateRangePrecision, string> = {
  week: '周度',
  biweek: '双周',
  month: '月度',
  quarter: '季度',
  halfyear: '半年度',
  year: '年度'
};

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

function precisionNavigationYear(date: Date, precision: DateRangePrecision) {
  if (precision !== 'week' && precision !== 'biweek') {
    return date.getFullYear();
  }
  const thursday = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  thursday.setDate(thursday.getDate() + 3 - ((thursday.getDay() + 6) % 7));
  return thursday.getFullYear();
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

function panelPositionStyle(trigger: HTMLElement | null, panelHeight = 392, wide = false): CSSProperties | null {
  if (!trigger || typeof document === 'undefined' || typeof window === 'undefined') {
    return null;
  }
  const rect = trigger.getBoundingClientRect();
  const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
  const viewportWidth = window.innerWidth || document.documentElement.clientWidth;
  const panelWidth = Math.max(304, Math.min(wide ? 420 : 360, viewportWidth - panelGap * 2));
  const availableBelow = viewportHeight - rect.bottom - panelGap;
  const shouldFlip = availableBelow < panelHeight && rect.top > availableBelow;
  const desiredTop = shouldFlip ? rect.top - panelGap - panelHeight : rect.bottom + panelGap;
  const top = Math.min(Math.max(panelGap, desiredTop), Math.max(panelGap, viewportHeight - panelGap - panelHeight));
  const left = Math.min(Math.max(panelGap, rect.left), Math.max(panelGap, viewportWidth - panelWidth - panelGap));
  return { left, top, width: panelWidth };
}

function usePanelPosition(
  open: boolean,
  triggerRef: React.RefObject<HTMLElement | null>,
  panelRef: React.RefObject<HTMLElement | null>,
  wide = false
) {
  const [panelStyle, setPanelStyle] = useState<CSSProperties>({});
  const canUseDom = typeof document !== 'undefined';

  const updatePanelPosition = useCallback((
    target: HTMLElement | null = triggerRef.current,
    panelHeight = panelRef.current?.offsetHeight
  ) => {
    if (!canUseDom) {
      return;
    }
    const nextStyle = panelPositionStyle(target, panelHeight, wide);
    if (nextStyle) {
      setPanelStyle(nextStyle);
    }
  }, [canUseDom, panelRef, triggerRef, wide]);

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

  return { canUseDom, panelStyle, updatePanelPosition };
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

function HiddenInput({ disabled, mode, name, value }: { disabled?: boolean; mode: 'date' | 'month' | 'range' | 'time'; name?: string; value: string | DateRangeValue }) {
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
  if (props.mode !== 'time') return <CalendarDatePicker {...props} />;
  const [hour, minute] = props.value.split(':');
  const fieldAria = {
    'aria-describedby': props['aria-describedby'],
    'aria-errormessage': props['aria-errormessage'],
    'aria-invalid': props['aria-invalid'] ?? props.invalid
  };
  return <span className={classNames('ds-field', props.className)} style={props.style} role="group" aria-label={props.ariaLabel ?? '时间'}>
    <HiddenInput disabled={props.disabled} mode="time" name={props.name} value={props.value} />
    <Select {...fieldAria} id={props.id} ariaLabel={`${props.ariaLabel ?? '时间'}小时`} disabled={props.disabled || props.readOnly} value={hour ?? ''}
      options={Array.from({ length: 24 }, (_, i) => ({ value: String(i).padStart(2, '0'), label: String(i).padStart(2, '0') }))}
      placeholder="时" onValueChange={(value) => props.onValueChange?.(`${value}:${minute || '00'}`)} />
    <span aria-hidden="true">:</span>
    <Select {...fieldAria} ariaLabel={`${props.ariaLabel ?? '时间'}分钟`} disabled={props.disabled || props.readOnly} value={minute ?? ''}
      options={Array.from({ length: 60 }, (_, i) => ({ value: String(i).padStart(2, '0'), label: String(i).padStart(2, '0') }))}
      placeholder="分" onValueChange={(value) => props.onValueChange?.(`${hour || '00'}:${value}`)} />
  </span>;
}

function CalendarDatePicker(props: CalendarDatePickerProps) {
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
  const rangeProps = mode === 'range' ? props as DatePickerRangeProps : null;
  const generatedId = useId();
  const dialogId = `${generatedId}-dialog`;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [panelView, setPanelView] = useState<'months' | 'years'>('months');
  const [datesExpanded, setDatesExpanded] = useState(false);
  const [rangeView, setRangeView] = useState<'precise' | 'calendar'>('calendar');
  const [precisionValue, setPrecisionValue] = useState<DateRangePrecision>(
    rangeProps?.precision ?? 'week'
  );
  const initialDate = mode === 'month'
    ? parseMonth(props.value as string)
    : parseDate(mode === 'range' ? ((props.value as DateRangeValue).from || (props.value as DateRangeValue).to || localToday()) : (props.value as string || localToday()));
  const [panelMonth, setPanelMonth] = useState(new Date(initialDate.getFullYear(), initialDate.getMonth(), 1));
  const [focusValue, setFocusValue] = useState(mode === 'month' ? formatMonth(initialDate) : formatDate(initialDate));
  const [draftFrom, setDraftFrom] = useState<string | null>(null);
  const [draftTo, setDraftTo] = useState<string | null>(null);
  const [draftPrecision, setDraftPrecision] = useState<DateRangePrecision | null>(null);
  const [hoverValue, setHoverValue] = useState<string | null>(null);
  const [focusedYear, setFocusedYear] = useState(initialDate.getFullYear());
  const [yearPageStart, setYearPageStart] = useState(initialDate.getFullYear() - 5);
  const precisionSelection = Boolean(rangeProps?.precisionSelection);
  const rangePrecisions = rangeProps?.precisionOptions ?? defaultRangePrecisions;
  const periodNavigationAnchor = rangeProps?.periodNavigationAnchor;
  const { canUseDom, panelStyle, updatePanelPosition } = usePanelPosition(open, triggerRef, panelRef, precisionSelection);
  const today = localToday();
  const currentMonth = thisMonth();
  const selectedPrecisionLabel = mode === 'range' && precisionSelection
    ? precisionRangeLabel(props.value as DateRangeValue, rangeProps?.precision ?? 'week')
    : null;
  const displayValue = mode === 'range'
    ? selectedPrecisionLabel ?? rangeLabel(props.value as DateRangeValue, placeholder ?? '请选择日期范围')
    : (props.value as string) || placeholder || (mode === 'month' ? '请选择月份' : '请选择日期');
  const hasValue = mode === 'range' ? Boolean((props.value as DateRangeValue).from || (props.value as DateRangeValue).to) : Boolean(props.value);
  const triggerAriaLabel = ariaLabel
    ? `${ariaLabel}，${hasValue ? `当前 ${displayValue}` : displayValue || '未选择'}`
    : undefined;

  useEffect(() => {
    setPrecisionValue(rangeProps?.precision ?? 'week');
  }, [rangeProps?.precision]);

  const navigatePeriodToAnchor = useCallback((precision: DateRangePrecision) => {
    if (periodNavigationAnchor !== 'today') {
      return;
    }
    const anchorDate = parseDate(today);
    setPanelMonth(new Date(precisionNavigationYear(anchorDate, precision), anchorDate.getMonth(), 1));
  }, [periodNavigationAnchor, today]);

  useEffect(() => {
    if (open && rangeView === 'precise') {
      navigatePeriodToAnchor(precisionValue);
    }
  }, [navigatePeriodToAnchor, open, precisionValue, rangeView]);

  const isValueDisabled = useCallback((value: string) => {
    if (props.min && compareRange(value, props.min) < 0) {
      return true;
    }
    if (props.max && compareRange(value, props.max) > 0) {
      return true;
    }
    return disabledDate?.(value) ?? false;
  }, [disabledDate, props.max, props.min]);

  const isRangeDisabled = useCallback((range: DateRangeValue) => {
    if (!range.from || !range.to) {
      return false;
    }
    for (let value = range.from; compareRange(value, range.to) <= 0; value = addDays(value, 1)) {
      if (isValueDisabled(value)) {
        return true;
      }
    }
    return false;
  }, [isValueDisabled]);

  const close = useCallback(() => {
    setOpen(false);
    setPanelView('months');
    setDatesExpanded(false);
    setRangeView('calendar');
    setDraftFrom(null);
    setDraftTo(null);
    setDraftPrecision(null);
    setHoverValue(null);
  }, []);

  const focusTrigger = useCallback(() => {
    window.setTimeout(() => triggerRef.current?.focus(), 0);
  }, []);

  const openPanel = useCallback((target?: HTMLElement | null) => {
    if (disabled || readOnly) {
      return;
    }
    const selectedRangeStart = mode === 'range' ? (props.value as DateRangeValue).from : '';
    const rangeBase = selectedRangeStart && (rangeProps?.precision === 'week' || rangeProps?.precision === 'biweek')
      ? addDays(selectedRangeStart, 3)
      : selectedRangeStart || (mode === 'range' ? (props.value as DateRangeValue).to : '');
    const nextBase = mode === 'month'
      ? parseMonth((props.value as string) || currentMonth)
      : parseDate(mode === 'range' ? (rangeBase || today) : ((props.value as string) || today));
    const periodAnchorToday = mode === 'range'
      && precisionSelection
      && rangeProps?.defaultView !== 'exact'
      && periodNavigationAnchor === 'today';
    const panelBase = periodAnchorToday ? parseDate(today) : nextBase;
    const panelYear = periodAnchorToday
      ? precisionNavigationYear(panelBase, rangeProps?.precision ?? 'week')
      : panelBase.getFullYear();
    setPanelMonth(new Date(panelYear, panelBase.getMonth(), 1));
    setFocusValue(formatMonth(panelBase));
    setFocusedYear(panelYear);
    setYearPageStart(panelYear - 5);
    setPanelView('months');
    setDatesExpanded(Boolean(mode === 'range' && rangeProps?.defaultView === 'exact'));
    setRangeView(precisionSelection ? (rangeProps?.defaultView === 'exact' ? 'calendar' : 'precise') : 'calendar');
    setPrecisionValue(rangeProps?.precision ?? 'week');
    setDraftFrom(null);
    setDraftTo(null);
    setDraftPrecision(null);
    updatePanelPosition(target ?? triggerRef.current);
    setOpen(true);
  }, [currentMonth, disabled, mode, periodNavigationAnchor, precisionSelection, props, rangeProps?.defaultView, rangeProps?.precision, readOnly, today, updatePanelPosition]);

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
    const target = panelView === 'years'
      ? panelRef.current.querySelector<HTMLElement>(`[data-datepicker-year="${focusedYear}"]`)
      : panelRef.current.querySelector<HTMLElement>(`[data-datepicker-value="${focusValue}"]`);
    target?.focus();
  }, [datesExpanded, focusedYear, focusValue, open, panelMonth, panelView, rangeView]);

  useLayoutEffect(() => {
    if (!open || !panelRef.current) {
      return;
    }
    updatePanelPosition(triggerRef.current, panelRef.current.offsetHeight);
  }, [datesExpanded, open, panelView, rangeView, updatePanelPosition]);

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
      if (precisionSelection && rangeProps?.autoCompleteWeek && (!draftFrom || draftTo) && parseDate(value).getDay() === 1) {
        const weekEnd = addDays(value, 6);
        const hasDisabledDate = Array.from({ length: 7 }, (_, index) => addDays(value, index)).some(isValueDisabled);
        if (!hasDisabledDate) {
          setDraftFrom(value);
          setDraftTo(weekEnd);
          setDraftPrecision('week');
          setFocusValue(value);
          return;
        }
      }
      if (!draftFrom || draftTo) {
        setDraftFrom(value);
        setDraftTo(null);
        setDraftPrecision(null);
        setFocusValue(value);
        return;
      }
      if (precisionSelection) {
        const nextRange = normalizeRange(draftFrom, value);
        if (isRangeDisabled(nextRange)) {
          return;
        }
        setDraftFrom(nextRange.from);
        setDraftTo(nextRange.to);
        setFocusValue(value);
        setHoverValue(null);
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
    if (mode !== 'range' || !draftFrom || (precisionSelection && !draftTo)) {
      return;
    }
    if (draftTo && isRangeDisabled(normalizeRange(draftFrom, draftTo))) {
      return;
    }
    (props.onValueChange as (value: DateRangeValue) => void)?.(
      draftTo ? normalizeRange(draftFrom, draftTo) : { from: draftFrom, to: '' }
    );
    if (draftPrecision) {
      rangeProps?.onPrecisionChange?.(draftPrecision);
    } else if (precisionSelection) {
      rangeProps?.onExactRangeApply?.();
    }
    close();
    focusTrigger();
  }

  function openExactRange() {
    setRangeView('calendar');
    setPanelView('months');
    setDatesExpanded(true);
    setDraftFrom(null);
    setDraftTo(null);
    setDraftPrecision(null);
    setHoverValue(null);
    setFocusValue(formatDate(new Date(panelMonth.getFullYear(), panelMonth.getMonth(), 1)));
  }

  function openPeriodSelection() {
    setRangeView('precise');
    navigatePeriodToAnchor(precisionValue);
  }

  function selectPrecision(value: DateRangePrecision) {
    setPrecisionValue(value);
    navigatePeriodToAnchor(value);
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

  function commitPrecisionRange(option: PrecisionRangeOption) {
    if (mode !== 'range') {
      return;
    }
    rangeProps?.onPrecisionChange?.(precisionValue);
    rangeProps?.onValueChange?.(option.range);
    close();
    focusTrigger();
  }

  function selectYear(year: number) {
    setPanelMonth((current) => {
      const next = new Date(year, current.getMonth(), 1);
      setFocusValue(formatMonth(next));
      return next;
    });
    setFocusedYear(year);
    setPanelView('months');
  }

  function selectMonth(month: number) {
    setPanelMonth((current) => {
      const next = new Date(current.getFullYear(), month, 1);
      setFocusValue(formatMonth(next));
      return next;
    });
  }

  function monthIsDisabled(date: Date) {
    const value = formatMonth(date);
    if (mode === 'month') {
      return isValueDisabled(value);
    }
    const firstDate = `${value}-01`;
    const lastDate = formatDate(new Date(date.getFullYear(), date.getMonth() + 1, 0));
    return Boolean((props.min && compareRange(lastDate, props.min) < 0) || (props.max && compareRange(firstDate, props.max) > 0));
  }

  function toggleDates() {
    const nextExpanded = !datesExpanded;
    setDatesExpanded(nextExpanded);
    if (nextExpanded) {
      const storedValue = mode === 'range'
        ? ((props.value as DateRangeValue).from || (props.value as DateRangeValue).to)
        : props.value as string;
      const storedDate = storedValue && isValidDateValue(storedValue) ? parseDate(storedValue) : null;
      const nextFocus = storedDate
        && storedDate.getFullYear() === panelMonth.getFullYear()
        && storedDate.getMonth() === panelMonth.getMonth()
        ? storedDate
        : new Date(panelMonth.getFullYear(), panelMonth.getMonth(), 1);
      setFocusValue(formatDate(nextFocus));
      return;
    }
    setFocusValue(formatMonth(panelMonth));
  }

  function toggleYearView() {
    if (panelView === 'years') {
      setPanelView('months');
      setFocusValue(formatMonth(panelMonth));
      return;
    }
    const year = panelMonth.getFullYear();
    setFocusedYear(year);
    setYearPageStart(year - 5);
    setPanelView('years');
  }

  function moveYearPage(amount: number) {
    setYearPageStart((current) => current + amount);
    setFocusedYear((current) => current + amount);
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

  function updateDateFocus(nextValue: string) {
    setFocusValue(nextValue);
    const nextDate = parseDate(nextValue);
    setPanelMonth(new Date(nextDate.getFullYear(), nextDate.getMonth(), 1));
  }

  function handlePanelKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      focusTrigger();
      return;
    }
    const target = event.target instanceof HTMLElement
      ? event.target.closest<HTMLElement>('[data-datepicker-kind]')
      : null;
    const pickerKind = target?.dataset.datepickerKind;
    const targetValue = target?.dataset.datepickerValue;
    if (!pickerKind || !targetValue) {
      return;
    }
    const keyMoves: Record<string, number> = pickerKind === 'month'
      ? { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -6, ArrowDown: 6, PageUp: -12, PageDown: 12 }
      : pickerKind === 'year'
        ? { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3, PageUp: -12, PageDown: 12 }
        : { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, PageUp: -30, PageDown: 30 };
    const move = keyMoves[event.key];
    if (move) {
      event.preventDefault();
      if (pickerKind === 'year') {
        const nextYear = Number(targetValue) + move;
        if (nextYear < yearPageStart) {
          setYearPageStart((current) => current - 12);
        } else if (nextYear > yearPageStart + 11) {
          setYearPageStart((current) => current + 12);
        }
        setFocusedYear(nextYear);
      } else if (pickerKind === 'month') {
        const nextValue = addMonthsToValue(targetValue, move);
        setFocusValue(nextValue);
        const nextDate = parseMonth(nextValue);
        setPanelMonth(new Date(nextDate.getFullYear(), nextDate.getMonth(), 1));
      } else {
        updateDateFocus(addDays(targetValue, move));
      }
    }
  }

  const visibleYears = useMemo(
    () => Array.from({ length: 12 }, (_, index) => yearPageStart + index),
    [yearPageStart]
  );

  const selectedRange = mode === 'range' ? props.value as DateRangeValue : { from: '', to: '' };
  const draftRange = draftFrom && draftTo ? normalizeRange(draftFrom, draftTo) : null;
  const hoverRange = draftFrom && !draftTo && hoverValue ? normalizeRange(draftFrom, hoverValue) : null;
  const exactRangeCalendar = precisionSelection && rangeView === 'calendar';
  const preciseOptions = useMemo(
    () => precisionRangeOptions(panelMonth.getFullYear(), precisionValue),
    [panelMonth, precisionValue]
  );

  useLayoutEffect(() => {
    if (!open || rangeView !== 'precise' || !panelRef.current) {
      return;
    }
    const exact = preciseOptions.find((option) => option.range.from === selectedRange.from && option.range.to === selectedRange.to);
    const anchor = periodNavigationAnchor === 'today' ? today : selectedRange.from || today;
    const closest = preciseOptions.find((option) => compareRange(anchor, option.range.from) >= 0 && compareRange(anchor, option.range.to) <= 0);
    const targetKey = periodNavigationAnchor === 'today'
      ? closest?.key ?? exact?.key
      : exact?.key ?? closest?.key;
    if (!targetKey) {
      return;
    }
    const target = panelRef.current.querySelector<HTMLElement>(`[data-datepicker-precision-key="${targetKey}"]`);
    target?.scrollIntoView?.({ block: 'center' });
  }, [open, periodNavigationAnchor, preciseOptions, rangeView, selectedRange.from, selectedRange.to, today]);

  function moveRangeTab(event: KeyboardEvent<HTMLDivElement>) {
    const views: Array<'precise' | 'calendar'> = ['precise', 'calendar'];
    const currentIndex = views.indexOf(rangeView);
    const nextIndex = event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? views.length - 1
        : event.key === 'ArrowLeft'
          ? (currentIndex - 1 + views.length) % views.length
          : event.key === 'ArrowRight'
            ? (currentIndex + 1) % views.length
            : -1;
    if (nextIndex < 0) return;
    event.preventDefault();
    const nextView = views[nextIndex];
    if (nextView === 'calendar') openExactRange();
    else openPeriodSelection();
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[nextIndex]?.focus();
  }

  function movePrecisionTab(event: KeyboardEvent<HTMLDivElement>) {
    const currentIndex = rangePrecisions.indexOf(precisionValue);
    const nextIndex = event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? rangePrecisions.length - 1
        : event.key === 'ArrowLeft'
          ? (currentIndex - 1 + rangePrecisions.length) % rangePrecisions.length
          : event.key === 'ArrowRight'
            ? (currentIndex + 1) % rangePrecisions.length
            : -1;
    if (nextIndex < 0) return;
    event.preventDefault();
    selectPrecision(rangePrecisions[nextIndex]);
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[nextIndex]?.focus();
  }

  const panel = open ? (
    <div
      aria-label={ariaLabel ?? (mode === 'month' ? '选择月份' : '选择日期')}
      className="ds-datepicker__panel ds-scrollarea"
      data-exact-range={exactRangeCalendar || undefined}
      id={dialogId}
      onKeyDown={handlePanelKeyDown}
      ref={panelRef}
      role="dialog"
      style={panelStyle}
    >
      {precisionSelection ? (
        <div aria-label="日期范围选择方式" className="ds-datepicker__range-tabs" onKeyDown={moveRangeTab} role="tablist">
          <button aria-controls={`${dialogId}-period-panel`} aria-selected={rangeView === 'precise'} id={`${dialogId}-period-tab`} onClick={openPeriodSelection} role="tab" tabIndex={rangeView === 'precise' ? 0 : -1} type="button">周期选择</button>
          <button aria-controls={`${dialogId}-exact-panel`} aria-selected={rangeView === 'calendar'} id={`${dialogId}-exact-tab`} onClick={openExactRange} role="tab" tabIndex={rangeView === 'calendar' ? 0 : -1} type="button">精确范围</button>
        </div>
      ) : null}
      {precisionSelection && rangeView === 'precise' ? (
        <div aria-labelledby={`${dialogId}-period-tab`} className="ds-datepicker__range-panel" id={`${dialogId}-period-panel`} role="tabpanel">
          <div className="ds-datepicker__header">
            <button aria-label="上一年" className="ds-datepicker__nav" onClick={() => movePanel(-12)} type="button">
              <ChevronLeft aria-hidden size={16} />
            </button>
            <strong className="ds-datepicker__precision-year">{panelMonth.getFullYear()}年</strong>
            <button aria-label="下一年" className="ds-datepicker__nav" onClick={() => movePanel(12)} type="button">
              <ChevronRight aria-hidden size={16} />
            </button>
          </div>
          <div aria-label="周期类型" className={classNames('ds-datepicker__precision-tabs', rangePrecisions.length <= 4 && 'ds-datepicker__precision-tabs--compact')} onKeyDown={movePrecisionTab} role="tablist">
            {rangePrecisions.map((value) => (
              <button
                aria-controls={`${dialogId}-precision-panel`}
                aria-selected={precisionValue === value}
                id={`${dialogId}-${value}-tab`}
                key={value}
                onClick={() => selectPrecision(value)}
                role="tab"
                tabIndex={precisionValue === value ? 0 : -1}
                type="button"
              >
                {rangePrecisionLabels[value]}
              </button>
            ))}
          </div>
          <div aria-label={`${panelMonth.getFullYear()}年${rangePrecisionLabels[precisionValue]}范围`} aria-labelledby={`${dialogId}-${precisionValue}-tab`} className="ds-datepicker__precision-list ds-scrollarea" data-precision={precisionValue} id={`${dialogId}-precision-panel`} role="tabpanel">
            {preciseOptions.map((option) => {
              const disabledOption = isRangeDisabled(option.range);
              const selected = selectedRange.from === option.range.from && selectedRange.to === option.range.to;
              const current = periodNavigationAnchor === 'today'
                && compareRange(today, option.range.from) >= 0
                && compareRange(today, option.range.to) <= 0;
              return (
                <button
                  aria-current={current ? 'date' : undefined}
                  aria-label={`${option.label}，${option.range.from} 至 ${option.range.to}`}
                  aria-pressed={selected}
                  className={classNames('ds-datepicker__precision-option', !['week', 'biweek'].includes(precisionValue) && 'ds-datepicker__precision-option--compact', selected && 'ds-datepicker__precision-option--selected', current && 'ds-datepicker__precision-option--current')}
                  data-datepicker-precision-key={option.key}
                  disabled={disabledOption}
                  key={option.key}
                  onClick={() => commitPrecisionRange(option)}
                  type="button"
                >
                  <strong>{option.shortLabel ?? option.label}</strong>
                  <span>{option.range.from} 至 {option.range.to}</span>
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <div aria-labelledby={precisionSelection ? `${dialogId}-exact-tab` : undefined} className={precisionSelection ? 'ds-datepicker__range-panel' : undefined} id={precisionSelection ? `${dialogId}-exact-panel` : undefined} role={precisionSelection ? 'tabpanel' : undefined}>
      <div className="ds-datepicker__header">
        <button
          aria-label={exactRangeCalendar ? '上一月' : panelView === 'years' ? '前十二年' : '上一年'}
          className="ds-datepicker__nav"
          onClick={() => exactRangeCalendar ? movePanel(-1) : panelView === 'years' ? moveYearPage(-12) : movePanel(-12)}
          type="button"
        >
          <ChevronLeft aria-hidden size={16} />
        </button>
        {exactRangeCalendar ? <strong className="ds-datepicker__precision-year">{monthTitle(panelMonth)}</strong> : <div className="ds-datepicker__selectors">
          <button
            aria-expanded={panelView === 'years'}
            aria-label={`选择年份，当前 ${panelMonth.getFullYear()}年`}
            className="ds-datepicker__title"
            onClick={toggleYearView}
            type="button"
          >
            {panelView === 'years'
              ? `${visibleYears[0]}–${visibleYears[visibleYears.length - 1]}年`
              : `${panelMonth.getFullYear()}年`}
            {panelView === 'years' ? <ChevronUp aria-hidden size={14} /> : <ChevronDown aria-hidden size={14} />}
          </button>
        </div>}
        <button
          aria-label={exactRangeCalendar ? '下一月' : panelView === 'years' ? '后十二年' : '下一年'}
          className="ds-datepicker__nav"
          onClick={() => exactRangeCalendar ? movePanel(1) : panelView === 'years' ? moveYearPage(12) : movePanel(12)}
          type="button"
        >
          <ChevronRight aria-hidden size={16} />
        </button>
      </div>
      {panelView === 'years' ? (
        <div className="ds-datepicker__year-grid" role="grid" aria-label={`${visibleYears[0]}年至${visibleYears[visibleYears.length - 1]}年`}>
          {visibleYears.map((year) => (
            <button
              aria-label={`${year}年`}
              aria-selected={panelMonth.getFullYear() === year}
              className={classNames('ds-datepicker__year', panelMonth.getFullYear() === year && 'ds-datepicker__cell--selected')}
              data-datepicker-kind="year"
              data-datepicker-value={year}
              data-datepicker-year={year}
              key={year}
              onClick={() => selectYear(year)}
              role="gridcell"
              tabIndex={focusedYear === year ? 0 : -1}
              type="button"
            >
              {year}年
            </button>
          ))}
        </div>
      ) : (
        <>
        <div className="ds-datepicker__month-grid" role="grid" aria-label={`${panelMonth.getFullYear()}年月份`}>
          {monthLabels.map((label, index) => {
            const date = new Date(panelMonth.getFullYear(), index, 1);
            const value = formatMonth(date);
            const selected = mode === 'month' ? props.value === value : panelMonth.getMonth() === index;
            const disabledCell = monthIsDisabled(date);
            return (
              <button
                aria-disabled={disabledCell || undefined}
                aria-label={`${panelMonth.getFullYear()}年${index + 1}月`}
                aria-selected={selected}
                className={classNames('ds-datepicker__month', selected && 'ds-datepicker__cell--selected', value === currentMonth && 'ds-datepicker__cell--today')}
                data-datepicker-kind="month"
                data-datepicker-value={value}
                key={value}
                onClick={() => {
                  if (disabledCell) {
                    return;
                  }
                  if (mode === 'month') {
                    commitMonth(value);
                    return;
                  }
                  selectMonth(index);
                }}
                role="gridcell"
                tabIndex={focusValue === value ? 0 : -1}
                type="button"
              >
                {label}
              </button>
            );
          })}
        </div>
          {mode !== 'month' ? (
            <div className="ds-datepicker__date-section">
              <button
                aria-expanded={datesExpanded}
                aria-label={datesExpanded ? '收起具体日期' : '选择具体日期'}
                className="ds-datepicker__date-toggle"
                onClick={toggleDates}
                type="button"
              >
                <span><CalendarDays aria-hidden size={15} />选择具体日期</span>
                <span className="ds-datepicker__date-toggle-value">{monthTitle(panelMonth)}</span>
                {datesExpanded ? <ChevronUp aria-hidden size={15} /> : <ChevronDown aria-hidden size={15} />}
              </button>
              {datesExpanded ? (
                <div className="ds-datepicker__date-content">
                  <div className="ds-datepicker__weekdays">
                    {weekdayLabels.map((label) => <span key={label}>{label}</span>)}
                  </div>
                  <div className="ds-datepicker__grid" role="grid" aria-label={monthTitle(panelMonth)}>
                    {calendarDates(panelMonth).map((date) => {
                      const value = formatDate(date);
                      const inCurrentMonth = date.getMonth() === panelMonth.getMonth();
                      const disabledCell = isValueDisabled(value);
                      const selected = mode === 'range'
                        ? draftFrom
                          ? value === draftFrom || value === draftTo
                          : value === selectedRange.from || value === selectedRange.to
                        : props.value === value;
                      const inStoredRange = mode === 'range' && !draftFrom && selectedRange.from && selectedRange.to && compareRange(value, selectedRange.from) >= 0 && compareRange(value, selectedRange.to) <= 0;
                      const inDraftRange = draftRange && compareRange(value, draftRange.from) >= 0 && compareRange(value, draftRange.to) <= 0;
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
                            (inStoredRange || inDraftRange || inHoverRange) && 'ds-datepicker__cell--in-range'
                          )}
                          data-datepicker-kind="date"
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
                </div>
              ) : null}
            </div>
          ) : null}
        </>
      )}
        </div>
      )}
      <div className="ds-datepicker__footer">
        {rangeView === 'calendar' ? <button className="ds-button ds-button--secondary" onClick={chooseToday} type="button">{mode === 'month' ? '本月' : '今天'}</button> : null}
        {mode === 'range' && rangeView === 'calendar' ? (
          <button className="ds-button ds-button--primary" disabled={!draftFrom || (precisionSelection && !draftTo)} onClick={applyRangeDraft} type="button">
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
        aria-describedby={props['aria-describedby']}
        aria-errormessage={props['aria-errormessage']}
        aria-invalid={props['aria-invalid'] ?? (invalid || undefined)}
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
        <CalendarDays aria-hidden className="ds-datepicker__icon" size={16} />
      </button>
      <HiddenInput disabled={disabled} mode={mode} name={name} value={props.value} />
      {panel && canUseDom ? createPortal(panel, document.body) : panel}
    </>
  );
}
