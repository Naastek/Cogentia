import { useMemo, useState } from 'react';
import { MultiSelect, Select } from '../../primitives';
import type { FilterBarProps } from './types';

function printable(value: unknown) {
  if (Array.isArray(value)) {
    return value.join(', ');
  }
  if (value === true) {
    return '是';
  }
  if (value === false) {
    return '否';
  }
  return String(value);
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
  return item !== undefined && item !== null && item !== '';
}

function selectedStringValues(value: unknown) {
  return Array.isArray(value) ? value.map(String) : [];
}

function selectFilterOptions(options: FilterBarProps['filters'][number]['options']) {
  return (options ?? []).map((option) => ({ ...option, value: String(option.value) }));
}

export function FilterBar({ filters, value, onChange, mode = 'instant', quickSearch = false, savedViews = [] }: FilterBarProps) {
  const [draft, setDraft] = useState(value);
  const active = mode === 'apply' ? draft : value;
  const chips = useMemo(() => Object.entries(active).filter(([, item]) => hasFilterValue(item)), [active]);

  function update(key: string, next: unknown) {
    const nextValue = { ...active, [key]: next };
    if (mode === 'apply') {
      setDraft(nextValue);
    } else {
      onChange(nextValue);
    }
  }

  function reset() {
    setDraft({});
    onChange({});
  }

  return (
    <div className="ds-filter-bar">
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
                options={selectFilterOptions(filter.options)}
                placeholder={filter.placeholder ?? '全部'}
                value={String(active[filter.key] ?? '')}
              />
            ) : filter.type === 'multiSelect' ? (
              <MultiSelect ariaLabel={filter.label} onValueChange={(nextValue) => update(filter.key, nextValue)} options={selectFilterOptions(filter.options)} placeholder="全部" value={selectedStringValues(active[filter.key])} />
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
            ) : (
              <input className="ds-input" onChange={(event) => update(filter.key, event.target.value)} placeholder={filter.placeholder} value={String(active[filter.key] ?? '')} />
            )}
          </label>
        ))}
        {mode === 'apply' ? (
          <button className="ds-button ds-button--primary" onClick={() => onChange(draft)} type="button">
            应用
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
              {labelFor(key, filters)}: {printable(item)}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
