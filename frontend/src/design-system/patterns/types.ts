import type { ReactNode } from 'react';
import type { FilterBarProps } from '../components/FilterBar';
import type { DataTableProps } from '../components/DataTable';
import type { PageHeaderProps } from '../layout/PageHeader';

export type PagePatternType = 'analytics' | 'list' | 'object-detail' | 'settings' | 'workflow';

export interface PageSection {
  key: string;
  title: string;
  content: ReactNode;
  description?: string;
}

export interface WorkflowStep {
  key: string;
  title: string;
  description?: string;
  current?: boolean;
}

export interface SettingsNavigationItem {
  key: string;
  label: string;
  current?: boolean;
  onSelect?: () => void;
}

export interface PagePatternBaseProps {
  header: PageHeaderProps;
  summary?: ReactNode;
  aside?: ReactNode;
}

export interface ListPagePatternProps<T extends Record<string, unknown> = Record<string, unknown>> extends PagePatternBaseProps {
  filters?: FilterBarProps;
  footer?: ReactNode;
  table: DataTableProps<T>;
}

export interface ObjectDetailPagePatternProps extends PagePatternBaseProps {
  sections: PageSection[];
}

export interface AnalyticsPagePatternProps extends PagePatternBaseProps {
  filters?: FilterBarProps;
  kpis?: ReactNode;
  charts?: ReactNode;
  insights?: ReactNode;
}

export interface WorkflowPagePatternProps extends PagePatternBaseProps {
  steps: WorkflowStep[];
  content: ReactNode;
  sidebar?: ReactNode;
}

export interface SettingsPagePatternProps extends PagePatternBaseProps {
  navigation: SettingsNavigationItem[];
  sections: PageSection[];
}
