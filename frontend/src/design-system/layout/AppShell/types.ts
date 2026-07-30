import type { ReactNode } from 'react';
import type { NavCenter } from '../Sidebar';

type ShellUser = {
  id?: string;
  name: string;
  role: string;
  roleId?: string;
  visiblePages?: string[] | null;
};

export interface AppShellProps {
  children: ReactNode;
  activeCenter?: string;
  activePage?: string;
  navModel?: NavCenter[];
  monthClose?: { month: string; status: string };
  user?: ShellUser;
  permissions?: string[];
  collapsed?: boolean;
  onCollapse?: () => void;
  onLogout?: () => void;
  onNavigate?: (href: string) => void;
  onSwitchAccount?: () => void;
}
