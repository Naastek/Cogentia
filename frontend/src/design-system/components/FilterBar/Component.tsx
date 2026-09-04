import { useEffect, useMemo, useRef, useState } from 'react';
import { DatePicker, MultiSelect, Select, type DateRangeValue } from '../../primitives';
import { displayStatus } from '../../tokens/status-map';
import type { FilterBarProps } from './types';
import './FilterBar.css';

function isDateRangeValue(value: unknown): value is DateRangeValue {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) && ('from' in value || 'to' in value));
}

function dateRangeValue(value: unknown): DateRangeValue {
  if (isDateRangeValue(value)) {
    return {
      from: typeof value.from === 'string' ? value.from : '',
      to: typeof value.to === 'string' ? value.to : ''
    };
  }
  return { from: '', to: '' };
}

function isStatusFilter(key: string, filters: FilterBarProps['filters']) {
  const filter = filters.find((item) => item.key === key);
  return key.toLowerCase().includes('status') || Boolean(filter?.label.includes('状态'));
}

function printable(value: unknown, statusFilter = false, options?: FilterBarProps['filters'][number]['options']): string {
  if (Array.isArray(value)) {
    return value.map((item) => printable(item, statusFilter, options)).join(', ');
  }
  if (isDateRangeValue(value)) {
    const range = dateRangeValue(value);
    if (range.from && range.to) {
      return `${range.from} 至 ${range.to}`;
    }
    if (range.from) {
      return `${range.from} 至 ...`;
    }
    if (range.to) {
      return `... 至 ${range.to}`;
    }
  }
  if (value === true) {
    return '是';
  }
  if (value === false) {
    return '否';
  }
  const option = options?.find((item) => String(item.value) === String(value));
  const text = option?.label ?? String(value);
  return statusFilter ? displayStatus(text) : text;
}

function labelFor(key: string, filters: FilterBarProps['filters']) {
  if (key === 'keyword') {
    return '关键词';
  }
  return filters.find((filter) => filter.key === key)?.label ?? key;
}

function hasFilterValue(item: unknown) {
  if (Array.isArray(item)) {
    return item.length > 0;
  }
  if (isDateRangeValue(item)) {
    return Boolean(item.from || item.to);
  }
  return item !== undefined && item !== null && item !== '';
}

function selectedStringValues(value: unknown) {
  return Array.isArray(value) ? value.map(String) : [];
}

function selectFilterOptions(options: FilterBarProps['filters'][number]['options'], statusFilter = false) {
  return (options ?? []).map((option) => ({ ...option, label: statusFilter ? displayStatus(option.label) : option.label, value: String(option.value) }));
}

function filterValueWithUpdate(value: Record<string, unknown>, key: string, next: unknown) {
  const nextValue = { ...value };
  if (!hasFilterValue(next)) {
    delete nextValue[key];
  } else {
    nextValue[key] = next;
  }
  return nextValue;
}

function valuesForKeys(value: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(keys.map((key) => [key, value[key] ?? '']));
}

function hasSameValues(left: Record<string, unknown>, right: Record<string, unknown>, keys: readonly string[]) {
  return keys.every((key) => Object.is(left[key], right[key]));
}

export function FilterBar({
  actions,
  className,
  deferredAction,
  deferredKeys = [],
  filters,
  value,
  onChange,
  mode = 'instant',
  onReset,
  onSummaryKeyRemove,
  quickSearch = false,
  savedViews = [],
  summaryKeys = []
}: FilterBarProps) {
  const [draft, setDraft] = useState(value);
  const deferredKeySignature = deferredKeys.join('|');
  const deferredKeySet = useMemo(() => new Set(deferredKeys), [deferredKeys]);
  const [deferredDraft, setDeferredDraft] = useState<Record<string, unknown>>(() => valuesForKeys(value, deferredKeys));
  const appliedDeferredRef = useRef({ keys: deferredKeySignature, value: valuesForKeys(value, deferredKeys) });
  const active = mode === 'apply' ? draft : { ...value, ...deferredDraft };
  const chips = useMemo(
    () => summaryKeys
      .filter((key) => hasFilterValue(value[key]))
      .map((key) => [key, value[key]] as const),
    [summaryKeys, value]
  );

  useEffect(() => {
    if (mode === 'apply') {
      setDraft(value);
      return;
    }
    if (deferredKeySet.size === 0) return;
    const nextApplied = valuesForKeys(value, deferredKeys);
    const previous = appliedDeferredRef.current;
    if (previous.keys !== deferredKeySignature || !hasSameValues(previous.value, nextApplied, deferredKeys)) {
      appliedDeferredRef.current = { keys: deferredKeySignature, value: nextApplied };
      setDeferredDraft(nextApplied);
    }
  }, [deferredKeySet, deferredKeySignature, deferredKeys, mode, value]);

  function update(key: string, next: unknown) {
    const nextValue = filterValueWithUpdate(active, key, next);
    if (mode === 'apply') {
      setDraft(nextValue);
    } else if (deferredKeySet.has(key)) {
      setDeferredDraft((current) => ({ ...current, [key]: next }));
    } else {
      onChange(filterValueWithUpdate(value, key, next));
    }
  }

  function reset() {
    setDraft({});
    setDeferredDraft(valuesForKeys({}, deferredKeys));
    if (onReset) onReset();
    else onChange({});
  }

  function submitDeferred() {
    if (!deferredAction) return;
    onChange(filterValueWithUpdate(value, deferredAction.key, deferredDraft[deferredAction.key]));
  }

  return (
    <div className={`ds-filter-bar${className ? ` ${className}` : ''}`}>
      {actions ? <div className="ds-filter-bar__header">{actions}</div> : null}
      <div className="ds-filter-bar__controls">
        {quickSearch ? (
          <input className="ds-input" onChange={(event) => update('keyword', event.target.value)} placeholder="搜索" value={String(active.keyword ?? '')} />
        ) : null}
        {filters.map((filter) => (
          <label className="ds-field" key={filter.key}>
            <span>{filter.label}</span>
            {filter.type === 'select' ? (
              <Select
                ariaLabel={filter.label}
                onValueChange={(nextValue) => update(filter.key, nextValue)}
                options={selectFilterOptions(filter.options, isStatusFilter(filter.key, filters))}
                placeholder={filter.placeholder ?? '全部'}
                value={String(active[filter.key] ?? '')}
              />
            ) : filter.type === 'multiSelect' ? (
              <MultiSelect ariaLabel={filter.label} onValueChange={(nextValue) => update(filter.key, nextValue)} options={selectFilterOptions(filter.options, isStatusFilter(filter.key, filters))} placeholder="全部" value={selectedStringValues(active[filter.key])} />
            ) : filter.type === 'boolean' ? (
              <Select
                ariaLabel={filter.label}
                onValueChange={(nextValue) => update(filter.key, nextValue === '' ? '' : nextValue === 'true')}
                options={[
                  { label: '是', value: 'true' },
                  { label: '否', value: 'false' }
                ]}
                placeholder="全部"
                value={String(active[filter.key] ?? '')}
              />
            ) : filter.type === 'dateRange' ? (
              <DatePicker
                ariaLabel={filter.label}
                mode="range"
                onValueChange={(nextValue) => update(filter.key, nextValue)}
                placeholder={filter.placeholder ?? '选择日期范围'}
                value={dateRangeValue(active[filter.key])}
              />
            ) : filter.type === 'month' ? (
              <DatePicker
                ariaLabel={filter.label}
                mode="month"
                onValueChange={(nextValue) => update(filter.key, nextValue)}
                placeholder={filter.placeholder ?? '选择月份'}
                value={String(active[filter.key] ?? '')}
              />
            ) : (
              <input
                className="ds-input"
                onChange={(event) => update(filter.key, event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && deferredAction?.key === filter.key) {
                    event.preventDefault();
                    submitDeferred();
                  }
                }}
                placeholder={filter.placeholder}
                value={String(active[filter.key] ?? '')}
              />
            )}
          </label>
        ))}
        {mode === 'apply' ? (
          <button className="ds-button ds-button--primary" onClick={() => onChange(draft)} type="button">
            应用
          </button>
        ) : null}
        {deferredAction ? (
          <button className="ds-button ds-button--primary" onClick={submitDeferred} type="button">
            {deferredAction.label}
          </button>
        ) : null}
        <button className="ds-button" onClick={reset} type="button">
          重置
        </button>
        {savedViews.length > 0 ? <span className="ds-value ds-value--muted">{savedViews.length} 个保存视图</span> : null}
      </div>
      {chips.length > 0 ? (
        <div className="ds-filter-bar__chips">
          {chips.map(([key, item]) => (
            <span className="ds-chip" key={key}>
              {labelFor(key, filters)}: {printable(item, isStatusFilter(key, filters), filters.find((filter) => filter.key === key)?.options)}
              {onSummaryKeyRemove ? <button aria-label={`清除${labelFor(key, filters)}筛选`} className="ds-filter-bar__chip-remove" onClick={() => onSummaryKeyRemove(key)} type="button">×</button> : null}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
