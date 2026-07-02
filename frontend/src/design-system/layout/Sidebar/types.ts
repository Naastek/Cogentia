export interface NavCenter {
  id: string;
  label: string;
  description?: string;
  developmentStage?: '1.0' | '2.0' | '3.0' | '4.0';
  developmentOrder?: number;
  permission?: string;
  allowedRoleLabels?: string[];
  alerts?: { warning?: number; danger?: number };
  pages?: Array<{ id: string; label: string; href?: string; permission?: string }>;
}

export interface SidebarProps {
  centers?: NavCenter[];
  activeCenter?: string;
  activePage?: string;
  collapsed?: boolean;
  permissions?: string[];
  user?: { name: string; role: string };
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
