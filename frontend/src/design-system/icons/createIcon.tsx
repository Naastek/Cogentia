import { forwardRef } from 'react';
import type { IconComponent, IconProps, IconWeight } from './types';

type IconFactoryOptions = {
  defaultWeight?: IconWeight;
  unfilledWeight?: IconWeight;
};

function hasAccessibleName(props: IconProps) {
  return Boolean(props['aria-label'] || props['aria-labelledby'] || props.alt || props.title);
}

/**
 * Keeps Phosphor private while giving application icons a stable semantic
 * alias, filled default, SVG-compatible props and predictable accessibility.
 */
export function createIcon(alias: string, Glyph: IconComponent, {
  defaultWeight = 'fill',
  unfilledWeight = 'bold'
}: IconFactoryOptions = {}): IconComponent {
  const Icon = forwardRef<SVGSVGElement, IconProps>(function CogentiaIcon(props, ref) {
    const {
      alt,
      'aria-hidden': ariaHidden,
      'aria-label': ariaLabel,
      'aria-labelledby': ariaLabelledBy,
      'data-ds-icon': _dataDsIcon,
      'data-icon': _dataIcon,
      fill,
      role,
      weight,
      ...svgProps
    } = props;
    void _dataDsIcon;
    void _dataIcon;
    const named = hasAccessibleName(props);
    const resolvedWeight = weight ?? (fill === 'none' ? unfilledWeight : defaultWeight);
    const resolvedColor = props.color ?? (fill && fill !== 'none' ? fill : undefined);

    return (
      <Glyph
        {...svgProps}
        alt={alt ?? (typeof props.title === 'string' ? props.title : undefined)}
        aria-hidden={ariaHidden ?? (named ? undefined : true)}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        color={resolvedColor}
        data-ds-icon={alias}
        data-ds-icon-weight={resolvedWeight}
        data-icon={alias}
        ref={ref}
        role={role ?? (named ? 'img' : undefined)}
        weight={resolvedWeight}
      />
    );
  });

  Icon.displayName = alias + 'Icon';
  return Icon;
}
