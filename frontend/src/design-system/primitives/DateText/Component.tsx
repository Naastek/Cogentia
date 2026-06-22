import type { DateTextProps } from './types';

const DEFAULT_TIME_ZONE = 'Asia/Shanghai';
const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function getDatePart(parts: Intl.DateTimeFormatPart[], type: Intl.DateTimeFormatPartTypes) {
  return parts.find((part) => part.type === type)?.value ?? '';
}

function formatDate(value: string, mode: 'date' | 'datetime' = 'date', timeZone = DEFAULT_TIME_ZONE) {
  if (DATE_ONLY_PATTERN.test(value)) {
    return mode === 'date' ? value : `${value} 00:00`;
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }

  const formatter = new Intl.DateTimeFormat('en-CA', {
    day: '2-digit',
    hour: mode === 'datetime' ? '2-digit' : undefined,
    hourCycle: 'h23',
    minute: mode === 'datetime' ? '2-digit' : undefined,
    month: '2-digit',
    timeZone,
    year: 'numeric'
  });
  const parts = formatter.formatToParts(date);
  const datePart = `${getDatePart(parts, 'year')}-${getDatePart(parts, 'month')}-${getDatePart(parts, 'day')}`;
  if (mode === 'date') {
    return datePart;
  }
  return `${datePart} ${getDatePart(parts, 'hour')}:${getDatePart(parts, 'minute')}`;
}

function formatRelative(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }

  const deltaSeconds = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (deltaSeconds < 60) {
    return '刚刚';
  }
  if (deltaSeconds < 3600) {
    return `${Math.floor(deltaSeconds / 60)} 分钟前`;
  }
  if (deltaSeconds < 86400) {
    return `${Math.floor(deltaSeconds / 3600)} 小时前`;
  }
  return `${Math.floor(deltaSeconds / 86400)} 天前`;
}

export function DateText({ value, format = 'date', range, timeZone = DEFAULT_TIME_ZONE }: DateTextProps) {
  if (range) {
    const [from, to] = range;
    return <span className="ds-value">{`${formatDate(from, 'date', timeZone)} ~ ${to ? formatDate(to, 'date', timeZone) : '至今'}`}</span>;
  }

  if (!value) {
    return <span className="ds-value ds-value--empty">—</span>;
  }

  if (format === 'relative') {
    return (
      <span className="ds-value" title={formatDate(value, 'datetime', timeZone)}>
        {formatRelative(value)}
      </span>
    );
  }

  return <span className="ds-value">{formatDate(value, format, timeZone)}</span>;
}
