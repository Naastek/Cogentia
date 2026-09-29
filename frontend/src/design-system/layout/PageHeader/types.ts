import type { ReactNode } from 'react';
import type { TabsProps } from '../../components/Tabs';

export interface Crumb {
  label: string;
  href?: string;
}

export interface HeaderAction {
  key: string;
  label: string;
  icon?: ReactNode;
  onClick: () => void;
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
  disabled?: boolean;
  disabledReason?: string;
  loading?: boolean;
  loadingLabel?: string;
}

export interface PageHeaderProps {
  breadcrumbs?: Crumb[];
  title: string;
  code?: string;
  subtitle?: string;
  description?: string;
  status?: string;
  locked?: boolean;
  primaryAction?: HeaderAction;
  secondaryActions?: HeaderAction[];
  tabs?: TabsProps;
  meta?: ReactNode;
  actionMeta?: ReactNode;
}
