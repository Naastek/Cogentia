import { useMemo, useState } from 'react';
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
              <select className="ds-select" onChange={(event) => update(filter.key, event.target.value)} value={String(active[filter.key] ?? '')}>
                <option value="">{filter.placeholder ?? '全部'}</option>
                {filter.options?.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            ) : filter.type === 'multiSelect' ? (
              <select
                className="ds-select ds-select--multiple"
                multiple
                onChange={(event) => update(filter.key, Array.from(event.target.selectedOptions).map((option) => option.value))}
                value={selectedStringValues(active[filter.key])}
              >
                {filter.options?.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            ) : filter.type === 'boolean' ? (
              <select
                className="ds-select"
                onChange={(event) => update(filter.key, event.target.value === '' ? '' : event.target.value === 'true')}
                value={String(active[filter.key] ?? '')}
              >
                <option value="">全部</option>
                <option value="true">是</option>
                <option value="false">否</option>
              </select>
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
