import type { CSSProperties } from 'react';
import type { SegmentedControlProps } from './types';

function classNames(...values: Array<string | false | null | undefined>) {
  return values.filter(Boolean).join(' ');
}

export function SegmentedControl({ options, value, onValueChange, disabled = false, loading = false, className, ariaLabel }: SegmentedControlProps) {
  const selectedIndex = options.findIndex((option) => option.value === value);
  const trackStyle = {
    '--ds-segmented-count': Math.max(1, options.length),
    '--ds-segmented-index': Math.max(0, selectedIndex)
  } as CSSProperties;

  return (
    <div
      aria-busy={loading || undefined}
      aria-label={ariaLabel}
      className={classNames('ds-field', 'ds-segmented-control', className)}
      data-option-count={options.length}
      data-selected-index={selectedIndex >= 0 ? selectedIndex : undefined}
      role="group"
      style={trackStyle}
    >
      {selectedIndex >= 0 ? <span aria-hidden="true" className="ds-segmented-control__indicator" /> : null}
      {options.map((option) => {
        const selected = option.value === value;
        const optionDisabled = disabled || loading || option.disabled;

        return (
          <button
            aria-pressed={selected}
            className="ds-segmented-control__item"
            disabled={optionDisabled}
            key={option.value}
            onClick={() => {
              if (!optionDisabled && option.value !== value) {
                onValueChange?.(option.value);
              }
            }}
            type="button"
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
