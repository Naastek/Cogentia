import type { ButtonHTMLAttributes, MouseEventHandler, ReactNode } from 'react';

export interface ChipProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  children: ReactNode;
  onRemove?: MouseEventHandler<HTMLButtonElement>;
  removeLabel?: string;
}
