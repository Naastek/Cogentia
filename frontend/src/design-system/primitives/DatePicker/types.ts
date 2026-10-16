import type { AriaAttributes, CSSProperties } from 'react';

export type DatePickerMode = 'date' | 'month' | 'range' | 'time';

export type DateRangePrecision = 'week' | 'biweek' | 'month' | 'quarter' | 'halfyear' | 'year';

export interface DateRangeValue {
  from: string;
  to: string;
}

interface DatePickerBaseProps extends Pick<AriaAttributes, 'aria-describedby' | 'aria-errormessage' | 'aria-invalid'> {
  ariaLabel?: string;
  className?: string;
  clearable?: boolean;
  disabled?: boolean;
  disabledDate?: (value: string) => boolean;
  id?: string;
  invalid?: boolean;
  name?: string;
  placeholder?: string;
  readOnly?: boolean;
  style?: CSSProperties;
}

export interface DatePickerDateProps extends DatePickerBaseProps {
  max?: string;
  min?: string;
  mode?: 'date';
  onValueChange?: (value: string) => void;
  value: string;
}

export interface DatePickerMonthProps extends DatePickerBaseProps {
  max?: string;
  min?: string;
  mode: 'month';
  onValueChange?: (value: string) => void;
  value: string;
}

export interface DatePickerRangeProps extends DatePickerBaseProps {
  autoCompleteWeek?: boolean;
  defaultView?: 'period' | 'exact';
  max?: string;
  min?: string;
  mode: 'range';
  onValueChange?: (value: DateRangeValue) => void;
  /**
   * Chooses the initial period-list context without changing the controlled
   * range. `today` also marks today's complete period with `aria-current`.
   */
  periodNavigationAnchor?: 'today';
  precision?: DateRangePrecision;
  precisionOptions?: DateRangePrecision[];
  precisionSelection?: boolean;
  onExactRangeApply?: () => void;
  onPrecisionChange?: (value: DateRangePrecision) => void;
  value: DateRangeValue;
}

export interface DatePickerTimeProps extends Omit<DatePickerBaseProps, 'disabledDate' | 'clearable' | 'placeholder'> {
  mode: 'time';
  value: string;
  onValueChange?: (value: string) => void;
}
export type CalendarDatePickerProps = DatePickerDateProps | DatePickerMonthProps | DatePickerRangeProps;
export type DatePickerProps = CalendarDatePickerProps | DatePickerTimeProps;
