import { Menu } from 'lucide-react';
import { createContext, Fragment, type CSSProperties, useContext, useState } from 'react';
import { getRuntimeUser, resolveRuntimePermissions } from '@lib/permission';
import { Drawer } from '../../overlays/Drawer';
import { Sidebar } from '../Sidebar';
import { useAppNavigationAdapter } from './AppNavigation';
import type { AppShellProps } from './types';

const sidebarMinWidth = 208;
const sidebarDefaultWidth = 220;
const sidebarMaxWidth = 272;
const sidebarCollapsedWidth = 64;
const AppShellNestingContext = createContext(false);

function clampSidebarWidth(width: number) {
  return Math.min(sidebarMaxWidth, Math.max(sidebarMinWidth, width));
}

function AppShellRoot({ children, activeCenter, activePage, navModel, user, permissions, onLogout, onNavigate, onSwitchAccount, collapsed = false }: AppShellProps) {
  const navigationAdapter = useAppNavigationAdapter();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(collapsed);
  const [mobileNavigationOpen, setMobileNavigationOpen] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useState(sidebarDefaultWidth);
  const runtimeUser = getRuntimeUser();
  const effectiveUser = user ?? { id: runtimeUser?.id, name: runtimeUser?.name ?? '', role: runtimeUser?.label ?? '', roleId: runtimeUser?.roleId, visiblePages: runtimeUser?.visiblePages };
  const effectivePermissions = permissions ?? resolveRuntimePermissions(runtimeUser);
  const effectiveLogout = onLogout ?? (() => window.dispatchEvent(new Event('rbos:logout')));
  const effectiveNavigate =
    onNavigate ?? ((href: string) => window.dispatchEvent(new CustomEvent('rbos:navigate', { detail: { href } })));
  const effectiveSwitchAccount =
    onSwitchAccount ?? (runtimeUser?.canSwitchAccount ? () => window.dispatchEvent(new Event('rbos:switch-account')) : undefined);
  const activeCenterDefinition = navModel?.find((item) => item.id === activeCenter);
  const activePageDefinition = activeCenterDefinition?.pages?.find((item) => item.id === activePage);
  const mobileTitle = activePageDefinition?.label ?? activeCenterDefinition?.label ?? '工作台';
  const navigateFromMobile = (href: string) => {
    setMobileNavigationOpen(false);
    effectiveNavigate(href);
  };
  const effectiveSidebarWidth = sidebarCollapsed ? sidebarCollapsedWidth : sidebarWidth;
  const shellStyle = { '--sidebar-width': `${effectiveSidebarWidth}px` } as CSSProperties;

  return (
    <AppShellNestingContext.Provider value>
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
        <div className="ds-mobile-appbar">
          <button
            aria-controls="mobile-primary-navigation"
            aria-expanded={mobileNavigationOpen}
            aria-label="打开主导航"
            className="ds-mobile-appbar__menu"
            onClick={() => setMobileNavigationOpen(true)}
            type="button"
          >
            <Menu aria-hidden />
          </button>
          <div className="ds-mobile-appbar__title">
            <strong>Cogentia</strong>
            <span>{mobileTitle}</span>
          </div>
        </div>
        <main className="ds-app-content ds-scrollarea" id="main-content" tabIndex={-1}>{children}</main>
        <Drawer open={mobileNavigationOpen} onOpenChange={setMobileNavigationOpen} side="left" surfaceClassName="ds-app-mobile-navigation-drawer" title="主导航">
          <div className="ds-app-mobile-drawer" id="mobile-primary-navigation">
            <Sidebar
              activeCenter={activeCenter}
              activePage={activePage}
              centers={navModel}
              collapsed={false}
              onLogout={() => {
                setMobileNavigationOpen(false);
                effectiveLogout();
              }}
              onNavigate={navigateFromMobile}
              onSwitchAccount={effectiveSwitchAccount ? () => {
                setMobileNavigationOpen(false);
                effectiveSwitchAccount();
              } : undefined}
              onToggleCollapsed={() => setMobileNavigationOpen(false)}
              permissions={effectivePermissions}
              resolveHref={navigationAdapter.resolveHref}
              user={effectiveUser}
              variant="mobile"
            />
          </div>
        </Drawer>
      </div>
    </AppShellNestingContext.Provider>
  );
}

export function AppShell(props: AppShellProps) {
  const nested = useContext(AppShellNestingContext);
  return nested ? <Fragment>{props.children}</Fragment> : <AppShellRoot {...props} />;
}
