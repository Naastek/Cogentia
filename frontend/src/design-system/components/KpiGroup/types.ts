import type { ReactNode } from 'react';

export interface KpiGroupProps {
  children: ReactNode;
  variant?: 'flat' | 'cards';
  className?: string;
}
