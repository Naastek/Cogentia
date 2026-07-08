import type { TabsProps } from './types';

export function Tabs({ items, active, onChange }: TabsProps) {
  return (
    <div className="ds-tabs ds-scrollarea" role="tablist">
      {items.map((item) => (
        <button
          aria-selected={item.key === active}
          className="ds-tab"
          disabled={item.disabled}
          key={item.key}
          onClick={() => onChange(item.key)}
          role="tab"
          title={item.disabledHint}
          type="button"
        >
          {item.label}
          {item.count !== undefined ? <span className="ds-chip">{item.count}</span> : null}
        </button>
      ))}
    </div>
  );
}
