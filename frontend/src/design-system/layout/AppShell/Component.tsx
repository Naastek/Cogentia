import { type CSSProperties, useState } from 'react';
import { getRuntimeUser } from '@lib/permission';
import { Sidebar } from '../Sidebar';
import { Topbar } from '../Topbar';
import type { AppShellProps } from './types';

const sidebarMinWidth = 184;
const sidebarDefaultWidth = 220;
const sidebarMaxWidth = 304;
const sidebarCollapsedWidth = 64;

function clampSidebarWidth(width: number) {
  return Math.min(sidebarMaxWidth, Math.max(sidebarMinWidth, width));
}

export function AppShell({ children, activeCenter, activePage, navModel, monthClose, user, permissions, onLogout, onNavigate, onSwitchAccount, collapsed = false }: AppShellProps) {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(collapsed);
  const [sidebarWidth, setSidebarWidth] = useState(sidebarDefaultWidth);
  const runtimeUser = getRuntimeUser();
  const effectiveUser = user ?? { name: runtimeUser?.name ?? '', role: runtimeUser?.label ?? '' };
  const effectivePermissions = permissions ?? runtimeUser?.permissions ?? [];
  const effectiveLogout = onLogout ?? (() => window.dispatchEvent(new Event('rbos:logout')));
  const effectiveNavigate =
    onNavigate ?? ((href: string) => window.dispatchEvent(new CustomEvent('rbos:navigate', { detail: { href } })));
  const effectiveSwitchAccount =
    onSwitchAccount ?? (runtimeUser?.canSwitchAccount ? () => window.dispatchEvent(new Event('rbos:switch-account')) : undefined);
  const effectiveSidebarWidth = sidebarCollapsed ? sidebarCollapsedWidth : sidebarWidth;
  const shellStyle = { '--sidebar-width': `${effectiveSidebarWidth}px` } as CSSProperties;

  return (
    <div className={`ds-app-shell ds-app-shell--with-topbar${sidebarCollapsed ? ' ds-app-shell--collapsed' : ''}`} style={shellStyle}>
      <Topbar monthClose={monthClose} onLogout={effectiveLogout} onJumpMonthClose={() => effectiveNavigate('/month-close')} user={effectiveUser} />
      <Sidebar
        activeCenter={activeCenter}
        activePage={activePage}
        centers={navModel}
        collapsed={sidebarCollapsed}
        maxWidth={sidebarMaxWidth}
        minWidth={sidebarMinWidth}
        onLogout={effectiveLogout}
        onNavigate={effectiveNavigate}
        onResize={(width) => setSidebarWidth(clampSidebarWidth(width))}
        onSwitchAccount={effectiveSwitchAccount}
        onToggleCollapsed={() => setSidebarCollapsed((value) => !value)}
        permissions={effectivePermissions}
        user={effectiveUser}
        width={effectiveSidebarWidth}
      />
      <main className="ds-app-content">{children}</main>
    </div>
  );
}
