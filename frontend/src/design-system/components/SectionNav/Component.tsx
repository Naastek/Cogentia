import { useId } from 'react';
import type { SectionNavProps } from './types';

function classNames(...values: Array<string | false | null | undefined>) {
  return values.filter(Boolean).join(' ');
}

export function SectionNav<Key extends string>({
  active,
  ariaLabel,
  className,
  items,
  onChange,
  variant = 'compact'
}: SectionNavProps<Key>) {
  const generatedId = useId();

  return (
    <nav
      aria-label={ariaLabel}
      className={classNames('ds-section-nav', 'ds-scrollarea', className)}
      data-variant={variant}
    >
      {items.map((item, index) => {
        const selected = item.key === active;
        const hintId = item.hint ? `${generatedId}-hint-${index}` : undefined;
        return (
          <button
            aria-current={selected ? 'page' : undefined}
            aria-describedby={hintId}
            aria-label={item.ariaLabel ?? (typeof item.label === 'string' ? item.label : undefined)}
            aria-pressed={selected}
            className="ds-section-nav__item"
            data-selected={selected || undefined}
            disabled={item.disabled}
            key={item.key}
            onClick={() => onChange(item.key)}
            type="button"
          >
            <span className="ds-section-nav__label">{item.label}</span>
            {item.meta !== undefined ? <span className="ds-section-nav__meta">{item.meta}</span> : null}
            {item.hint !== undefined ? <span className="ds-section-nav__hint" id={hintId}>{item.hint}</span> : null}
          </button>
        );
      })}
    </nav>
  );
}
