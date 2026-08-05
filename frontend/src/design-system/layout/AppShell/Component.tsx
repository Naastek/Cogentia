import { type CSSProperties, useState } from 'react';
import { getRuntimeUser, resolveRuntimePermissions } from '@lib/permission';
import { Sidebar } from '../Sidebar';
import { useAppNavigationAdapter } from './AppNavigation';
import type { AppShellProps } from './types';

const sidebarMinWidth = 208;
const sidebarDefaultWidth = 220;
const sidebarMaxWidth = 272;
const sidebarCollapsedWidth = 64;

function clampSidebarWidth(width: number) {
  return Math.min(sidebarMaxWidth, Math.max(sidebarMinWidth, width));
}

export function AppShell({ children, activeCenter, activePage, navModel, user, permissions, onLogout, onNavigate, onSwitchAccount, collapsed = false }: AppShellProps) {
  const navigationAdapter = useAppNavigationAdapter();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(collapsed);
  const [sidebarWidth, setSidebarWidth] = useState(sidebarDefaultWidth);
  const runtimeUser = getRuntimeUser();
  const effectiveUser = user ?? { id: runtimeUser?.id, name: runtimeUser?.name ?? '', role: runtimeUser?.label ?? '', roleId: runtimeUser?.roleId, visiblePages: runtimeUser?.visiblePages };
  const effectivePermissions = permissions ?? resolveRuntimePermissions(runtimeUser);
  const effectiveLogout = onLogout ?? (() => window.dispatchEvent(new Event('rbos:logout')));
  const effectiveNavigate =
    onNavigate ?? ((href: string) => window.dispatchEvent(new CustomEvent('rbos:navigate', { detail: { href } })));
  const effectiveSwitchAccount =
    onSwitchAccount ?? (runtimeUser?.canSwitchAccount ? () => window.dispatchEvent(new Event('rbos:switch-account')) : undefined);
  const effectiveSidebarWidth = sidebarCollapsed ? sidebarCollapsedWidth : sidebarWidth;
  const shellStyle = { '--sidebar-width': `${effectiveSidebarWidth}px` } as CSSProperties;

  return (
    <div className={`ds-app-shell${sidebarCollapsed ? ' ds-app-shell--collapsed' : ''}`} style={shellStyle}>
      <a className="ds-skip-link" href="#main-content">跳至主要内容</a>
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
        resolveHref={navigationAdapter.resolveHref}
        onSwitchAccount={effectiveSwitchAccount}
        onToggleCollapsed={() => setSidebarCollapsed((value) => !value)}
        permissions={effectivePermissions}
        user={effectiveUser}
        width={effectiveSidebarWidth}
      />
      <main className="ds-app-content ds-scrollarea" id="main-content" tabIndex={-1}>{children}</main>
    </div>
  );
}
