import type { ReactNode } from 'react';

export interface NoPermissionStateProps {
  requiredPermission?: string;
  description?: string;
  onBack?: () => void;
  actions?: ReactNode;
}
