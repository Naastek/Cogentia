import type { ReactNode } from 'react';

export interface EmptyStateProps {
  variant?: 'noData' | 'noResult';
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: { label: string; onClick: () => void };
}
