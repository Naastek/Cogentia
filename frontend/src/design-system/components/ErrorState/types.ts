import type { ReactNode } from 'react';

export interface ErrorStateProps {
  title?: string;
  description?: string;
  helpText?: ReactNode;
  errorCode?: string;
  onRetry?: () => void;
  actions?: ReactNode;
}
