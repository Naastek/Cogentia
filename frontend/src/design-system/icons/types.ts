import type { ComponentPropsWithoutRef, ForwardRefExoticComponent, RefAttributes } from 'react';

export type IconWeight = 'thin' | 'light' | 'regular' | 'bold' | 'fill' | 'duotone';

/**
 * The narrow public contract shared by Cogentia icon wrappers.
 * strokeWidth remains part of native SVG props during the Lucide migration;
 * filled Phosphor glyphs do not use it to draw an outline.
 */
export interface IconProps extends ComponentPropsWithoutRef<'svg'> {
  alt?: string;
  color?: string;
  'data-ds-icon'?: string;
  'data-icon'?: string;
  mirrored?: boolean;
  size?: number | string;
  title?: string;
  weight?: IconWeight;
}

export type IconComponent = ForwardRefExoticComponent<IconProps & RefAttributes<SVGSVGElement>>;
