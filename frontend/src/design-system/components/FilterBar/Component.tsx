import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, DatePicker, Input, MultiSelect, Select, type DateRangeValue } from '../../primitives';
import { displayStatus } from '../../tokens/status-map';
import type { FilterBarProps, FilterDef } from './types';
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

function FilterControl({
  filter,
  filters,
  value,
  onUpdate,
  onSubmitDeferred,
  deferredAction
}: {
  filter: FilterDef;
  filters: FilterDef[];
  value: Record<string, unknown>;
  onUpdate: (key: string, next: unknown) => void;
  onSubmitDeferred: () => void;
  deferredAction?: FilterBarProps['deferredAction'];
}) {
  return (
    <label className={`ds-filter-bar__field ds-field ds-filter-bar__field--${filter.width ?? 'grow'}`}>
      <span>{filter.label}</span>
      {filter.type === 'select' ? (
        <Select ariaLabel={filter.label} onValueChange={(nextValue) => onUpdate(filter.key, nextValue)} options={selectFilterOptions(filter.options, isStatusFilter(filter.key, filters))} placeholder={filter.placeholder ?? '全部'} value={String(value[filter.key] ?? '')} />
      ) : filter.type === 'multiSelect' ? (
        <MultiSelect ariaLabel={filter.label} onValueChange={(nextValue) => onUpdate(filter.key, nextValue)} options={selectFilterOptions(filter.options, isStatusFilter(filter.key, filters))} placeholder="全部" value={selectedStringValues(value[filter.key])} />
      ) : filter.type === 'boolean' ? (
        <Select
          ariaLabel={filter.label}
          onValueChange={(nextValue) => onUpdate(filter.key, nextValue === '' ? '' : nextValue === 'true')}
          options={[{ label: '是', value: 'true' }, { label: '否', value: 'false' }]}
          placeholder="全部"
          value={String(value[filter.key] ?? '')}
        />
      ) : filter.type === 'dateRange' ? (
        <DatePicker ariaLabel={filter.label} mode="range" onValueChange={(nextValue) => onUpdate(filter.key, nextValue)} placeholder={filter.placeholder ?? '选择日期范围'} value={dateRangeValue(value[filter.key])} />
      ) : filter.type === 'month' ? (
        <DatePicker ariaLabel={filter.label} mode="month" onValueChange={(nextValue) => onUpdate(filter.key, nextValue)} placeholder={filter.placeholder ?? '选择月份'} value={String(value[filter.key] ?? '')} />
      ) : (
        <Input
          onChange={(event) => onUpdate(filter.key, event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && deferredAction?.key === filter.key) {
              event.preventDefault();
              onSubmitDeferred();
            }
          }}
          placeholder={filter.placeholder}
          value={String(value[filter.key] ?? '')}
        />
      )}
    </label>
  );
}

export function FilterBar({
  actions,
  advancedFilters = [],
  advancedLabel = '高级筛选',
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
  const activeAdvancedCount = advancedFilters.filter((filter) => hasFilterValue(value[filter.key])).length;
  const allFilters = useMemo(() => [...filters, ...advancedFilters], [advancedFilters, filters]);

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
          <Input className="ds-filter-bar__quick-search" onChange={(event) => update('keyword', event.target.value)} placeholder="搜索" value={String(active.keyword ?? '')} />
        ) : null}
        {filters.map((filter) => <FilterControl deferredAction={deferredAction} filter={filter} filters={allFilters} key={filter.key} onSubmitDeferred={submitDeferred} onUpdate={update} value={active} />)}
        <div className="ds-filter-bar__actions">
          {mode === 'apply' ? <Button onClick={() => onChange(draft)} variant="primary">应用</Button> : null}
          {deferredAction ? <Button onClick={submitDeferred} variant="primary">{deferredAction.label}</Button> : null}
          <Button onClick={reset}>重置</Button>
        </div>
        {savedViews.length > 0 ? <span className="ds-value ds-value--muted">{savedViews.length} 个保存视图</span> : null}
      </div>
      {advancedFilters.length > 0 ? (
        <details className="ds-filter-bar__advanced">
          <summary>{advancedLabel}{activeAdvancedCount > 0 ? `（已生效 ${activeAdvancedCount} 项）` : ''}</summary>
          <div className="ds-filter-bar__advanced-controls">
            {advancedFilters.map((filter) => <FilterControl deferredAction={deferredAction} filter={filter} filters={allFilters} key={filter.key} onSubmitDeferred={submitDeferred} onUpdate={update} value={active} />)}
          </div>
        </details>
      ) : null}
      {chips.length > 0 ? (
        <div className="ds-filter-bar__chips">
          {chips.map(([key, item]) => (
            <span className="ds-chip" key={key}>
              {labelFor(key, allFilters)}: {printable(item, isStatusFilter(key, allFilters), allFilters.find((filter) => filter.key === key)?.options)}
              {onSummaryKeyRemove ? <Button aria-label={`清除${labelFor(key, allFilters)}筛选`} className="ds-filter-bar__chip-remove" onClick={() => onSummaryKeyRemove(key)} variant="ghost">×</Button> : null}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
