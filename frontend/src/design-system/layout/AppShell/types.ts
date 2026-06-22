import type { ReactNode } from 'react';
import type { NavCenter } from '../Sidebar';
import type { TopbarProps } from '../Topbar';

export interface AppShellProps {
  children: ReactNode;
  activeCenter?: string;
  activePage?: string;
  navModel?: NavCenter[];
  monthClose?: TopbarProps['monthClose'];
  user?: TopbarProps['user'];
  permissions?: string[];
  collapsed?: boolean;
  onCollapse?: () => void;
  onLogout?: TopbarProps['onLogout'];
  onNavigate?: (href: string) => void;
  onSwitchAccount?: () => void;
}
