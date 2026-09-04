import type { ReactNode } from 'react';

export interface KpiCardProps {
  title: string;
  value: number | string | null;
  unit?: string;
  format?: 'money' | 'percent' | 'quantity' | 'number';
  /** Business precision for money, quantity and number formats; defaults remain unchanged. */
  maximumFractionDigits?: 0 | 1 | 2 | 3 | 4 | 5 | 6;
  signed?: boolean;
  trend?: {
    value: number;
    direction: 'up' | 'down' | 'flat';
    label?: string;
  };
  status?: 'normal' | 'warning' | 'danger';
  loading?: boolean;
  error?: { message: string } | null;
  noPermission?: boolean;
  sensitive?: boolean;
  noData?: boolean;
  onClick?: () => void;
  caliperHint?: string;
  children?: ReactNode;
}
