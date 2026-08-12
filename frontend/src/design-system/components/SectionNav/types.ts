import type { ReactNode } from 'react';

export interface SectionNavItem<Key extends string = string> {
  key: Key;
  label: ReactNode;
  ariaLabel?: string;
  meta?: ReactNode;
  hint?: ReactNode;
  disabled?: boolean;
}

export interface SectionNavProps<Key extends string = string> {
  active: Key;
  ariaLabel: string;
  className?: string;
  items: Array<SectionNavItem<Key>>;
  onChange: (key: Key) => void;
  variant?: 'compact' | 'detailed';
}
