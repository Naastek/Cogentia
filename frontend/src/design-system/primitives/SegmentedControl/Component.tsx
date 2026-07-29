import type { SegmentedControlProps } from './types';

function classNames(...values: Array<string | false | null | undefined>) {
  return values.filter(Boolean).join(' ');
}

export function SegmentedControl({ options, value, onValueChange, disabled = false, loading = false, className, ariaLabel }: SegmentedControlProps) {
  return (
    <div
      aria-busy={loading || undefined}
      aria-label={ariaLabel}
      className={classNames('ds-field', 'ds-segmented-control', className)}
      role="group"
    >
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
