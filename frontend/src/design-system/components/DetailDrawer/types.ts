import type { ReactNode } from 'react';

export interface DetailDrawerProps {
  open: boolean;
  title: string;
  subtitle?: string;
  status?: string;
  width?: 'md' | 'lg' | 'xl';
  layout?: 'standard' | 'workspace';
  level?: 1 | 2;
  loading?: boolean;
  error?: { message: string } | null;
  noPermission?: boolean;
  footerActions?: Array<{
    key: string;
    label: string;
    onClick: () => void;
    variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
    disabled?: boolean;
    loading?: boolean;
    loadingLabel?: string;
  }>;
  onClose: () => void;
  children: ReactNode;
}
