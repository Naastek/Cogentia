import type { DateRangePrecision, DateRangeValue } from './types';

export interface PrecisionRangeOption {
  key: string;
  label: string;
  range: DateRangeValue;
  shortLabel?: string;
}

function formatDate(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function addDays(date: Date, amount: number) {
  const result = new Date(date);
  result.setDate(result.getDate() + amount);
  return result;
}

function isoWeekStart(year: number, week: number) {
  const januaryFourth = new Date(year, 0, 4);
  const mondayOffset = (januaryFourth.getDay() + 6) % 7;
  return addDays(januaryFourth, -mondayOffset + (week - 1) * 7);
}

function isoWeeksInYear(year: number) {
  const lastWeekStart = isoWeekStart(year, 53);
  const thursday = addDays(lastWeekStart, 3);
  return thursday.getFullYear() === year ? 53 : 52;
}

function dateRange(from: Date, to: Date): DateRangeValue {
  return { from: formatDate(from), to: formatDate(to) };
}

export function precisionRangeOptions(year: number, precision: DateRangePrecision): PrecisionRangeOption[] {
  if (precision === 'week') {
    return Array.from({ length: isoWeeksInYear(year) }, (_, index) => {
      const week = index + 1;
      const from = isoWeekStart(year, week);
      return { key: `${year}-W${week}`, label: `Week ${week}`, range: dateRange(from, addDays(from, 6)) };
    });
  }

  if (precision === 'biweek') {
    const weeks = isoWeeksInYear(year);
    return Array.from({ length: Math.ceil(weeks / 2) }, (_, index) => {
      const firstWeek = index * 2 + 1;
      const lastWeek = Math.min(firstWeek + 1, weeks);
      const from = isoWeekStart(year, firstWeek);
      return {
        key: `${year}-W${firstWeek}-W${lastWeek}`,
        label: `Week ${firstWeek} - Week ${lastWeek}`,
        range: dateRange(from, addDays(isoWeekStart(year, lastWeek), 6))
      };
    });
  }

  if (precision === 'month') {
    return Array.from({ length: 12 }, (_, index) => {
      const from = new Date(year, index, 1);
      const to = new Date(year, index + 1, 0);
      return { key: `${year}-${index + 1}`, label: `${year}年${index + 1}月`, range: dateRange(from, to), shortLabel: `${index + 1}月` };
    });
  }

  if (precision === 'quarter') {
    return Array.from({ length: 4 }, (_, index) => {
      const from = new Date(year, index * 3, 1);
      const to = new Date(year, index * 3 + 3, 0);
      return { key: `${year}-Q${index + 1}`, label: `${year}年 Q${index + 1}`, range: dateRange(from, to), shortLabel: `Q${index + 1}` };
    });
  }

  if (precision === 'halfyear') {
    return [
      {
        key: `${year}-H1`,
        label: `${year}年上半年`,
        range: dateRange(new Date(year, 0, 1), new Date(year, 6, 0)),
        shortLabel: '上半年'
      },
      {
        key: `${year}-H2`,
        label: `${year}年下半年`,
        range: dateRange(new Date(year, 6, 1), new Date(year, 12, 0)),
        shortLabel: '下半年'
      }
    ];
  }

  return Array.from({ length: 9 }, (_, index) => {
    const optionYear = year - 4 + index;
    return {
      key: String(optionYear),
      label: `${optionYear}年`,
      range: dateRange(new Date(optionYear, 0, 1), new Date(optionYear, 11, 31)),
      shortLabel: `${optionYear}年`
    };
  });
}

export function precisionRangeLabel(value: DateRangeValue, precision: DateRangePrecision) {
  if (!value.from || !value.to) {
    return null;
  }
  const fromYear = Number(value.from.slice(0, 4));
  const toYear = Number(value.to.slice(0, 4));
  if (!Number.isInteger(fromYear) || !Number.isInteger(toYear)) {
    return null;
  }
  for (let year = Math.min(fromYear, toYear) - 1; year <= Math.max(fromYear, toYear) + 1; year += 1) {
    const match = precisionRangeOptions(year, precision).find(
      (option) => option.range.from === value.from && option.range.to === value.to
    );
    if (match) {
      return match.label;
    }
  }
  return null;
}
