import type { ReactNode } from 'react';

export interface KpiGroupProps {
  children: ReactNode;
  /** `compact` keeps the primary KPI scan line dense without collapsing warning or danger cards. */
  variant?: 'flat' | 'cards' | 'compact';
  /** Secondary counts or scope context that belongs beside, rather than inside, primary KPI cards. */
  secondary?: ReactNode;
  className?: string;
}
