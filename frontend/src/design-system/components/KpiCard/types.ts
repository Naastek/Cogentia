import type { ReactNode } from 'react';

export interface KpiCardProps {
  title: string;
  value: number | string | null;
  unit?: string;
  format?: 'money' | 'percent' | 'quantity' | 'number';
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
