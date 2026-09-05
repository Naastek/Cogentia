export type DevelopmentStage = '1.0' | 'development' | '2.0' | '3.0' | '4.0';
export type ReleaseStatus = 'released' | 'preview' | 'reserved';

export interface NavPermissionGate {
  permission?: string;
  anyPermissions?: string[];
  allowedRoleIds?: string[];
}

export interface NavPage extends NavPermissionGate {
  id: string;
  label: string;
  groupLabel?: string;
  href?: string;
  releaseStatus: ReleaseStatus;
}

export interface NavCenter extends NavPermissionGate {
  id: string;
  label: string;
  description?: string;
  developmentStage?: DevelopmentStage;
  developmentOrder?: number;
  alerts?: { warning?: number; danger?: number };
  pages?: NavPage[];
}

export interface SidebarProps {
  centers?: NavCenter[];
  activeCenter?: string;
  activePage?: string;
  collapsed?: boolean;
  variant?: 'desktop' | 'mobile';
  permissions?: string[];
  user?: { id?: string; name: string; role: string; roleId?: string; visiblePages?: string[] | null };
  width?: number;
  minWidth?: number;
  maxWidth?: number;
  onLogout?: () => void;
  onResize?: (width: number) => void;
  resolveHref?: (path: string) => string;
  onToggleCollapsed?: () => void;
  onSelectCenter?: (id: string) => void;
  onNavigate?: (href: string) => void;
  onSwitchAccount?: () => void;
}
