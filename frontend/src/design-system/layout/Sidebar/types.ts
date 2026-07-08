export type DevelopmentStage = '1.0' | 'development' | '2.0' | '3.0' | '4.0';

export interface NavPermissionGate {
  permission?: string;
  anyPermissions?: string[];
  allowedRoleLabels?: string[];
}

export interface NavCenter extends NavPermissionGate {
  id: string;
  label: string;
  description?: string;
  developmentStage?: DevelopmentStage;
  developmentOrder?: number;
  alerts?: { warning?: number; danger?: number };
  pages?: Array<NavPermissionGate & { id: string; label: string; href?: string }>;
}

export interface SidebarProps {
  centers?: NavCenter[];
  activeCenter?: string;
  activePage?: string;
  collapsed?: boolean;
  permissions?: string[];
  user?: { name: string; role: string; visiblePages?: string[] | null };
  width?: number;
  minWidth?: number;
  maxWidth?: number;
  onLogout?: () => void;
  onResize?: (width: number) => void;
  onToggleCollapsed?: () => void;
  onSelectCenter?: (id: string) => void;
  onNavigate?: (href: string) => void;
  onSwitchAccount?: () => void;
}
