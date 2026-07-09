import {
  BarChart3,
  Boxes,
  ChevronDown,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  CircleDollarSign,
  KeyRound,
  LogOut,
  Package,
  Repeat2,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Target,
  Tags,
  Truck
} from 'lucide-react';
import {
  type CSSProperties,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState
} from 'react';
import { createPortal } from 'react-dom';
import { hasPermission } from '@lib/permission';
import { zhCN } from '../../../i18n/zhCN';
import { canUseVisiblePage } from './navVisibility';
import { reservedCenters } from './reservedCenters';
import type { NavCenter, NavPermissionGate, SidebarProps } from './types';

function canSee(item: NavPermissionGate, explicitPermissions?: string[]) {
  const acceptedPermissions = [item.permission, ...(item.anyPermissions ?? [])].filter((permission): permission is string => Boolean(permission));
  if (acceptedPermissions.length === 0) {
    return true;
  }
  if (explicitPermissions) {
    return acceptedPermissions.some((permission) => explicitPermissions.includes(permission));
  }
  return acceptedPermissions.some((permission) => hasPermission(permission));
}

function canSeeForRole(item: NavPermissionGate, user?: { role: string }) {
  return !item.allowedRoleLabels || item.allowedRoleLabels.includes(user?.role ?? '');
}

const centerIcons = {
  workbench: BarChart3,
  product: Package,
  goods: Boxes,
  sources: Target,
  sales: ShoppingBag,
  'sales-operations': ShoppingBag,
  inventory: Truck,
  performance: Tags,
  profit: CircleDollarSign,
  integration: KeyRound,
  'month-close': Settings,
  system: ShieldCheck
} as const;

const deferredCenterIds = new Set<string>();
const lightIconProps = { size: 18, strokeWidth: 1.55 } as const;
const developmentStages = ['1.0', 'development', '2.0', '3.0', '4.0'] as const;
const developmentStageLabels: Record<(typeof developmentStages)[number], string> = {
  '1.0': '1.0 版本',
  development: '开发中',
  '2.0': '2.0 版本',
  '3.0': '3.0 版本',
  '4.0': '4.0 版本'
};
const resizeStep = 12;
const scrollIndicatorDuration = 700;

function clampWidth(width: number, minWidth: number, maxWidth: number) {
  return Math.min(maxWidth, Math.max(minWidth, width));
}

function isSystemAdminRole(user?: { role: string }) {
  return user?.role === zhCN.roles.system_admin;
}

export function Sidebar({
  centers = reservedCenters,
  activeCenter = 'workbench',
  activePage,
  collapsed = false,
  permissions,
  user = { name: '未登录用户', role: '未认证' },
  width,
  minWidth = 248,
  maxWidth = 304,
  onLogout,
  onResize,
  onToggleCollapsed,
  onSelectCenter,
  onNavigate,
  onSwitchAccount
}: SidebarProps) {
  const visible = centers.filter((center) => {
    if (!canSeeForRole(center, user)) {
      return false;
    }
    if (!canSee(center, permissions)) {
      return false;
    }
    const pages = center.pages?.filter((page) => canSeeForRole(page, user) && canSee(page, permissions) && canUseVisiblePage({ centerId: center.id, pageId: page.id }, user.visiblePages, permissions)) ?? [];
    return pages.length > 0 || !center.pages || center.pages.length === 0;
  });
  const usesDevelopmentStages = isSystemAdminRole(user);
  const orderedVisible = usesDevelopmentStages
    ? [...visible].sort((first, second) => (first.developmentOrder ?? 999) - (second.developmentOrder ?? 999))
    : visible;
  const primaryCenters = orderedVisible.filter((center) => !deferredCenterIds.has(center.id));
  const deferredCenters = orderedVisible.filter((center) => deferredCenterIds.has(center.id));
  const sidebarStyle = width ? ({ '--sidebar-width': `${width}px` } as CSSProperties) : undefined;
  const [navScrolling, setNavScrolling] = useState(false);
  const [activeTooltip, setActiveTooltip] = useState<{ id: string; style: CSSProperties; text: string } | null>(null);
  const sidebarRef = useRef<HTMLElement | null>(null);
  const resizeFrameRef = useRef<number | null>(null);
  const activeResizeCleanupRef = useRef<(() => void) | null>(null);
  const shouldExpandForActivePage = useCallback(
    (center: NavCenter) => {
      const pages = center.pages?.filter((page) => canSeeForRole(page, user) && canSee(page, permissions) && canUseVisiblePage({ centerId: center.id, pageId: page.id }, user.visiblePages, permissions)) ?? [];
      return center.id === activeCenter && Boolean(activePage) && pages.length > 1 && pages.some((page) => page.id === activePage);
    },
    [activeCenter, activePage, permissions, user]
  );
  const [expandedCenterIds, setExpandedCenterIds] = useState<Set<string>>(
    () => new Set(orderedVisible.filter(shouldExpandForActivePage).map((center) => center.id))
  );
  const navScrollTimerRef = useRef<number | null>(null);
  const suppressedAutoExpandRef = useRef<string | null>(null);
  const autoExpandKey = useCallback((center: NavCenter) => `${center.id}:${activePage ?? ''}`, [activePage]);

  useEffect(() => {
    return () => {
      activeResizeCleanupRef.current?.();
      if (navScrollTimerRef.current) {
        window.clearTimeout(navScrollTimerRef.current);
      }
      if (resizeFrameRef.current) {
        window.cancelAnimationFrame(resizeFrameRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const activeNestedCenter = orderedVisible.find(shouldExpandForActivePage);
    if (!activeNestedCenter) {
      return;
    }
    if (suppressedAutoExpandRef.current === autoExpandKey(activeNestedCenter)) {
      return;
    }

    setExpandedCenterIds((current) => {
      if (current.has(activeNestedCenter.id)) {
        return current;
      }
      const next = new Set(current);
      next.add(activeNestedCenter.id);
      return next;
    });
  }, [autoExpandKey, orderedVisible, shouldExpandForActivePage]);

  const handleNavScroll = useCallback(() => {
    setNavScrolling(true);
    setActiveTooltip(null);

    if (navScrollTimerRef.current) {
      window.clearTimeout(navScrollTimerRef.current);
    }

    navScrollTimerRef.current = window.setTimeout(() => {
      setNavScrolling(false);
      navScrollTimerRef.current = null;
    }, scrollIndicatorDuration);
  }, []);

  function resizeTo(nextWidth: number, collapseBelowMin = false) {
    if (nextWidth < minWidth) {
      if (!collapseBelowMin) {
        onResize?.(minWidth);
        return true;
      }
      if (onToggleCollapsed) {
        onToggleCollapsed();
        return false;
      }
      onResize?.(minWidth);
      return true;
    }
    onResize?.(clampWidth(nextWidth, minWidth, maxWidth));
    return true;
  }

  function handleResizeKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (collapsed || !onResize || !width) {
      return;
    }

    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      resizeTo(width - resizeStep);
      return;
    }

    if (event.key === 'ArrowRight') {
      event.preventDefault();
      resizeTo(width + resizeStep);
      return;
    }

    if (event.key === 'Home') {
      event.preventDefault();
      resizeTo(minWidth);
      return;
    }

    if (event.key === 'End') {
      event.preventDefault();
      resizeTo(maxWidth);
    }
  }

  function handleResizePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || event.isPrimary === false) {
      return;
    }
    if (collapsed || !onResize || !width) {
      return;
    }

    event.preventDefault();
    const commitResize = onResize;
    const resizer = event.currentTarget;
    const sidebar = sidebarRef.current;
    const shell = sidebar?.closest<HTMLElement>('.ds-app-shell') ?? null;
    const startX = event.clientX;
    const startWidth = width;
    let latestWidth = width;
    let pendingWidth = width;
    let stopped = false;
    const previousCursor = document.body.style.cursor;
    const previousUserSelect = document.body.style.userSelect;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    sidebar?.setAttribute('data-resizing', 'true');
    shell?.setAttribute('data-sidebar-resizing', 'true');
    resizer.setPointerCapture?.(event.pointerId);

    function writePreviewWidth(nextWidth: number) {
      const value = `${nextWidth}px`;
      sidebar?.style.setProperty('--sidebar-width', value);
      shell?.style.setProperty('--sidebar-width', value);
    }

    function schedulePreviewWidth(nextWidth: number) {
      pendingWidth = nextWidth;
      if (resizeFrameRef.current) {
        return;
      }
      resizeFrameRef.current = window.requestAnimationFrame(() => {
        resizeFrameRef.current = null;
        writePreviewWidth(pendingWidth);
      });
    }

    function handlePointerMove(moveEvent: PointerEvent) {
      const nextWidth = startWidth + moveEvent.clientX - startX;
      if (nextWidth < minWidth && onToggleCollapsed) {
        stopResize(false);
        onToggleCollapsed();
        return;
      }
      latestWidth = clampWidth(nextWidth, minWidth, maxWidth);
      schedulePreviewWidth(latestWidth);
    }

    function stopResize(commitWidth = true) {
      if (stopped) {
        return;
      }
      stopped = true;
      if (resizeFrameRef.current) {
        window.cancelAnimationFrame(resizeFrameRef.current);
        resizeFrameRef.current = null;
      }
      writePreviewWidth(commitWidth ? latestWidth : startWidth);
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousUserSelect;
      sidebar?.removeAttribute('data-resizing');
      shell?.removeAttribute('data-sidebar-resizing');
      resizer.releasePointerCapture?.(event.pointerId);
      resizer.removeEventListener('pointermove', handlePointerMove);
      resizer.removeEventListener('pointerup', handlePointerUp);
      resizer.removeEventListener('pointercancel', handlePointerCancel);
      if (activeResizeCleanupRef.current === cleanupResize) {
        activeResizeCleanupRef.current = null;
      }
      if (commitWidth) {
        commitResize(latestWidth);
      }
    }

    function handlePointerUp() {
      stopResize(true);
    }

    function handlePointerCancel() {
      stopResize(false);
    }

    function cleanupResize() {
      stopResize(false);
    }

    activeResizeCleanupRef.current?.();
    activeResizeCleanupRef.current = cleanupResize;
    resizer.addEventListener('pointermove', handlePointerMove);
    resizer.addEventListener('pointerup', handlePointerUp);
    resizer.addEventListener('pointercancel', handlePointerCancel);
  }

  function handleRouteClick(event: MouseEvent<HTMLAnchorElement>, href?: string) {
    if (!href || !onNavigate || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }

    event.preventDefault();
    onNavigate(href);
  }

  function toggleCenterPages(centerId: string) {
    setExpandedCenterIds((current) => {
      const next = new Set(current);
      if (next.has(centerId)) {
        next.delete(centerId);
        const center = orderedVisible.find((item) => item.id === centerId);
        if (center && shouldExpandForActivePage(center)) {
          suppressedAutoExpandRef.current = autoExpandKey(center);
        }
      } else {
        next.add(centerId);
        if (suppressedAutoExpandRef.current?.startsWith(`${centerId}:`)) {
          suppressedAutoExpandRef.current = null;
        }
      }
      return next;
    });
  }

  function showCenterTooltip(target: HTMLElement, tooltipId: string, tooltipText?: string) {
    if (!tooltipText) {
      return;
    }
    const rect = target.getBoundingClientRect();
    setActiveTooltip({
      id: tooltipId,
      text: tooltipText,
      style: {
        left: rect.right + 8,
        top: rect.top + rect.height / 2
      }
    });
  }

  function hideCenterTooltip(tooltipId: string) {
    setActiveTooltip((current) => (current?.id === tooltipId ? null : current));
  }

  function renderCenter(center: NavCenter) {
    const pages = center.pages?.filter((page) => canSeeForRole(page, user) && canSee(page, permissions) && canUseVisiblePage({ centerId: center.id, pageId: page.id }, user.visiblePages, permissions)) ?? [];
    const firstHref = pages[0]?.href;
    const canTogglePages = !collapsed && pages.length > 1;
    const pagesExpanded = canTogglePages && expandedCenterIds.has(center.id);
    const showPages = canTogglePages && pagesExpanded;
    const activePageVisible = pages.some((page) => page.id === activePage);
    const centerCurrent = center.id === activeCenter && (!activePage || !showPages || !activePageVisible);
    const CenterIcon = centerIcons[center.id as keyof typeof centerIcons] ?? Boxes;
    const tooltipId = `nav-tooltip-${center.id}`;
    const pagesId = `ds-nav-pages-${center.id}`;
    const tooltipText = center.description;
    const commonItemProps = {
      'aria-current': centerCurrent ? ('page' as const) : undefined,
      'aria-describedby': tooltipText ? tooltipId : undefined,
      'aria-label': center.label,
      className: 'ds-nav__item',
      onBlur: () => hideCenterTooltip(tooltipId),
      onFocus: (event: FocusEvent<HTMLElement>) => showCenterTooltip(event.currentTarget, tooltipId, tooltipText),
      onMouseEnter: (event: MouseEvent<HTMLElement>) => showCenterTooltip(event.currentTarget, tooltipId, tooltipText),
      onMouseLeave: () => hideCenterTooltip(tooltipId),
      title: collapsed ? center.label : undefined
    };

    return (
      <div className="ds-nav__group" data-center={center.id} key={center.id}>
        <div className="ds-nav__module">
          {firstHref ? (
            <a {...commonItemProps} href={firstHref} onClick={(event) => handleRouteClick(event, firstHref)}>
              <CenterIcon aria-hidden className="ds-nav__icon" {...lightIconProps} />
              {!collapsed ? (
                <span className="ds-nav__copy">
                  <span className="ds-nav__label">{center.label}</span>
                </span>
              ) : null}
              {!collapsed && center.alerts?.danger ? <span className="ds-chip">{center.alerts.danger}</span> : null}
            </a>
          ) : (
            <button {...commonItemProps} onClick={() => onSelectCenter?.(center.id)} type="button">
              <CenterIcon aria-hidden className="ds-nav__icon" {...lightIconProps} />
              {!collapsed ? (
                <span className="ds-nav__copy">
                  <span className="ds-nav__label">{center.label}</span>
                </span>
              ) : null}
              {!collapsed && center.alerts?.danger ? <span className="ds-chip">{center.alerts.danger}</span> : null}
            </button>
          )}
          {canTogglePages ? (
            <button
              aria-controls={pagesId}
              aria-expanded={pagesExpanded}
              aria-label={`${pagesExpanded ? '折叠' : '展开'}${center.label}页面`}
              className="ds-nav__expand"
              onClick={() => toggleCenterPages(center.id)}
              title={`${pagesExpanded ? '折叠' : '展开'}${center.label}页面`}
              type="button"
            >
              {pagesExpanded ? <ChevronDown aria-hidden /> : <ChevronRight aria-hidden />}
            </button>
          ) : null}
        </div>
        {showPages ? (
          <div className="ds-nav__pages" id={pagesId}>
            {pages.map((page) => (
              <a aria-current={page.id === activePage ? 'page' : undefined} className="ds-nav__page" href={page.href} key={page.id} onClick={(event) => handleRouteClick(event, page.href)}>
                {page.label}
              </a>
            ))}
          </div>
        ) : null}
      </div>
    );
  }

  function renderPrimaryNavigation() {
    if (!usesDevelopmentStages) {
      return primaryCenters.map(renderCenter);
    }

    return developmentStages
      .map((stage) => ({
        stage,
        centers: primaryCenters.filter((center) => center.developmentStage === stage)
      }))
      .filter((section) => section.centers.length > 0)
      .map((section) => (
        <section aria-label={developmentStageLabels[section.stage]} className="ds-nav__stage" key={section.stage}>
          {!collapsed ? <span className="ds-nav__stage-title">{developmentStageLabels[section.stage]}</span> : null}
          {section.centers.map(renderCenter)}
        </section>
      ));
  }

  return (
    <>
      <aside className="ds-sidebar" data-collapsed={collapsed} ref={sidebarRef} style={sidebarStyle}>
        <div className="ds-sidebar__brand">
          {!collapsed ? <strong>{zhCN.companyName}</strong> : null}
          <button aria-label={collapsed ? '展开侧边栏' : '折叠侧边栏'} className="ds-sidebar__collapse" onClick={onToggleCollapsed} type="button">
            {collapsed ? <ChevronsRight aria-hidden /> : <ChevronsLeft aria-hidden />}
          </button>
        </div>
        <nav aria-label="主导航" className={navScrolling ? 'ds-nav ds-scrollarea ds-nav--scrolling' : 'ds-nav ds-scrollarea'} onScroll={handleNavScroll}>
          <div className="ds-nav__primary">{renderPrimaryNavigation()}</div>
          {deferredCenters.length > 0 ? <div className="ds-nav__deferred">{deferredCenters.map(renderCenter)}</div> : null}
        </nav>
        <div className="ds-sidebar__account">
          {!collapsed ? (
            <div className="ds-sidebar__user" title={user.name}>
              <strong>{user.name}</strong>
              <span className="ds-value ds-value--muted">{user.role}</span>
            </div>
          ) : null}
          <div className="ds-sidebar__account-actions">
            {onSwitchAccount ? (
              <button aria-label="快速切换账户" className="ds-sidebar__account-button" onClick={onSwitchAccount} title="切换账户" type="button">
                <Repeat2 aria-hidden />
              </button>
            ) : null}
            {onLogout ? (
              <button aria-label="退出登录" className="ds-sidebar__account-button" onClick={onLogout} title="退出登录" type="button">
                <LogOut aria-hidden />
              </button>
            ) : null}
          </div>
        </div>
        {!collapsed && onResize && width ? (
          <div
            aria-label="调整侧边栏宽度"
            aria-orientation="vertical"
            aria-valuemax={maxWidth}
            aria-valuemin={minWidth}
            aria-valuenow={width}
            className="ds-sidebar__resizer"
            onKeyDown={handleResizeKeyDown}
            onPointerDown={handleResizePointerDown}
            role="separator"
            tabIndex={0}
            title="拖拽调整侧边栏宽度"
          />
        ) : null}
      </aside>
      {activeTooltip && typeof document !== 'undefined'
        ? createPortal(
            <span className="ds-nav__tooltip ds-nav__tooltip--visible" id={activeTooltip.id} role="tooltip" style={activeTooltip.style}>
              {activeTooltip.text}
            </span>,
            document.body
          )
        : null}
    </>
  );
}
