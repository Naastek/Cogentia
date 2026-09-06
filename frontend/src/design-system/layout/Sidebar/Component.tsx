import { ArrowLeftRight, Boxes, ChevronRight, Laptop, LockKeyhole, LogOut, Moon, SidebarClose, SidebarOpen, Star, Sun, X } from 'lucide-react';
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
import { displayRoleLabel } from '@lib/displayRoleLabel';
import { loadNavigationPreferences, rememberNavigationPage, saveNavigationPreferences } from '@lib/navigationPreferences';
import { Button } from '../../primitives/Button';
import {
  applyUiPreferences,
  loadUiPreferences,
  nextThemePreference,
  saveUiPreferences,
  uiPreferencesChangeEvent,
  type UiPreferences,
  type UiThemePreference
} from '@lib/uiPreferences';
import cogentiaLogo from '../../../assets/cogentia-logo.png';
import { DropdownMenu } from '../../overlays/DropdownMenu';
import { Presence } from '../../overlays/Presence';
import { resolveAccessDecision } from './accessPolicy';
import { reservedCenters } from './reservedCenters';
import {
  GoodsIcon,
  IntegrationIcon,
  InventoryFulfillmentIcon,
  MonthCloseIcon,
  PerformanceIcon,
  ProductIcon,
  ProfitIcon,
  ContentManagementIcon,
  SalesOperationsIcon,
  SourcesIcon,
  SystemManagementIcon,
  WorkbenchIcon
} from './SidebarIcons';
import type { NavCenter, NavPage, SidebarProps } from './types';

const centerIcons = {
  workbench: WorkbenchIcon,
  product: ProductIcon,
  goods: GoodsIcon,
  sources: SourcesIcon,
  sales: SalesOperationsIcon,
  'sales-operations': SalesOperationsIcon,
  inventory: InventoryFulfillmentIcon,
  performance: PerformanceIcon,
  profit: ProfitIcon,
  content: ContentManagementIcon,
  integration: IntegrationIcon,
  'month-close': MonthCloseIcon,
  system: SystemManagementIcon
} as const;

const deferredCenterIds = new Set<string>();
const fallbackNavIconProps = { size: 24, strokeWidth: 1.8 } as const;
const resizeStep = 12;
const scrollIndicatorDuration = 300;
const themeLabels: Record<UiThemePreference, string> = {
  light: '浅色',
  dark: '深色',
  system: '跟随系统'
};

function ThemeIcon({ theme }: { theme: UiThemePreference }) {
  if (theme === 'light') {
    return <Sun aria-hidden strokeWidth={1.75} />;
  }
  if (theme === 'dark') {
    return <Moon aria-hidden strokeWidth={1.75} />;
  }
  return <Laptop aria-hidden strokeWidth={1.75} />;
}

function clampWidth(width: number, minWidth: number, maxWidth: number) {
  return Math.min(maxWidth, Math.max(minWidth, width));
}

export function Sidebar({
  centers = reservedCenters,
  activeCenter = 'workbench',
  activePage,
  collapsed = false,
  variant = 'desktop',
  permissions,
  user = { name: '未登录用户', role: '未认证' },
  width,
  minWidth = 208,
  maxWidth = 272,
  onLogout,
  onResize,
  resolveHref = (path) => path,
  onToggleCollapsed,
  onSelectCenter,
  onNavigate,
  onSwitchAccount
}: SidebarProps) {
  function releasedPages(center: NavCenter) {
    return center.pages?.filter((page) => page.releaseStatus === 'released' && page.id !== 'my-account') ?? [];
  }

  function pageAccess(center: NavCenter, page: NavPage) {
    return resolveAccessDecision(
      {
        ...page,
        allowedRoleIds: page.allowedRoleIds ?? center.allowedRoleIds
      },
      {
        permissions,
        user,
        page: { centerId: center.id, pageId: page.id }
      }
    );
  }

  const visible = centers.filter((center) => {
    const pages = releasedPages(center);
    if (pages.length > 0) {
      return pages.some((page) => pageAccess(center, page).allowed);
    }
    if (center.pages && center.pages.length > 0) {
      return false;
    }
    return resolveAccessDecision(center, { permissions, user }).allowed;
  });
  const orderedVisible = visible;
  const primaryCenters = orderedVisible.filter((center) => !deferredCenterIds.has(center.id));
  const deferredCenters = orderedVisible.filter((center) => deferredCenterIds.has(center.id));
  const sidebarStyle = width ? ({ '--sidebar-width': `${width}px` } as CSSProperties) : undefined;
  const [navScrolling, setNavScrolling] = useState(false);
  const preferenceUserId = user.id ?? 'anonymous';
  const activeNavigationId = `${activeCenter}:${activePage ?? ''}`;
  const accessiblePages = visible.flatMap((center) => releasedPages(center).filter((page) => pageAccess(center, page).allowed).map((page) => ({ ...page, navigationId: `${center.id}:${page.id}` })));
  const activeNavigationAllowed = Boolean(user.id && accessiblePages.some((page) => page.navigationId === activeNavigationId));
  const [navigationState, setNavigationState] = useState(() => ({ userId: preferenceUserId, value: loadNavigationPreferences(preferenceUserId) }));
  const navigationPreferences = navigationState.userId === preferenceUserId ? navigationState.value : { recent: [], pinned: [] };
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  useEffect(() => {
    setNavigationState({ userId: preferenceUserId, value: activeNavigationAllowed ? rememberNavigationPage(preferenceUserId, activeNavigationId) : loadNavigationPreferences(preferenceUserId) });
  }, [preferenceUserId, activeNavigationId, activeNavigationAllowed]);
  const shortcutIds = navigationPreferences.pinned;
  const shortcutPages = shortcutIds.flatMap((id) => {
    const page = accessiblePages.find((candidate) => candidate.navigationId === id);
    return page ? [page] : [];
  });
  const contextAnchorRef = useRef<HTMLElement | null>(null);
  const [contextTarget, setContextTarget] = useState<{ navigationId: string; userId: string; point?: { x: number; y: number } } | null>(null);
  const contextPage = contextTarget?.userId === preferenceUserId ? accessiblePages.find((page) => page.navigationId === contextTarget.navigationId) : undefined;
  const contextPinned = Boolean(contextPage && navigationPreferences.pinned.includes(contextPage.navigationId));

  function pageContextProps(navigationId: string) {
    const allowed = Boolean(user.id && accessiblePages.some((page) => page.navigationId === navigationId));
    return {
      'aria-keyshortcuts': allowed ? 'Shift+F10' : undefined,
      onContextMenu: (event: MouseEvent<HTMLElement>) => {
        if (!allowed) return;
        event.preventDefault();
        contextAnchorRef.current = event.currentTarget;
        setContextTarget({ navigationId, userId: preferenceUserId, point: { x: event.clientX, y: event.clientY } });
      },
      onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
        if (!allowed || !(event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) return;
        event.preventDefault();
        contextAnchorRef.current = event.currentTarget;
        setContextTarget({ navigationId, userId: preferenceUserId });
      }
    };
  }

  function toggleContextFavorite() {
    if (!contextPage || !user.id) return;
    const current = loadNavigationPreferences(preferenceUserId);
    const pinned = current.pinned.includes(contextPage.navigationId)
      ? current.pinned.filter((id) => id !== contextPage.navigationId)
      : [contextPage.navigationId, ...current.pinned];
    setNavigationState({ userId: preferenceUserId, value: saveNavigationPreferences(preferenceUserId, { ...current, pinned }) });
    setContextTarget(null);
  }
  const [themePreference, setThemePreference] = useState<UiThemePreference>(() => loadUiPreferences(preferenceUserId).theme);
  const [activeTooltip, setActiveTooltip] = useState<{ id: string; style: CSSProperties; text: string } | null>(null);
  const sidebarRef = useRef<HTMLElement | null>(null);
  const resizeFrameRef = useRef<number | null>(null);
  const activeResizeCleanupRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    const preferences = loadUiPreferences(preferenceUserId);
    setThemePreference(preferences.theme);
    applyUiPreferences(preferences);
  }, [preferenceUserId]);
  useEffect(() => {
    function syncPreferences(event: Event) {
      const detail = (event as CustomEvent<{ userId: string; preferences: UiPreferences }>).detail;
      if (detail?.userId === preferenceUserId) {
        setThemePreference(detail.preferences.theme);
      }
    }
    window.addEventListener(uiPreferencesChangeEvent, syncPreferences);
    return () => window.removeEventListener(uiPreferencesChangeEvent, syncPreferences);
  }, [preferenceUserId]);
  const shouldExpandForActivePage = useCallback(
    (center: NavCenter) => {
      const pages = releasedPages(center);
      return center.id === activeCenter && Boolean(activePage) && pages.length > 1 && pages.some((page) => page.id === activePage);
    },
    [activeCenter, activePage]
  );
  const [expandedCenterIds, setExpandedCenterIds] = useState<Set<string>>(
    () => new Set(orderedVisible.filter(shouldExpandForActivePage).map((center) => center.id))
  );
  const [collapsedPageGroupIds, setCollapsedPageGroupIds] = useState<Set<string>>(() => new Set());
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
    setContextTarget(null);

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
    if (!onResize || !width) {
      return;
    }

    if (collapsed) {
      if (event.key === 'ArrowRight' || event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        onResize(minWidth);
        onToggleCollapsed?.();
      }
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
    if (!onResize || !width) {
      return;
    }

    event.preventDefault();
    const commitResize = onResize;
    const originalWidth = width;
    const resizer = event.currentTarget;
    const sidebar = sidebarRef.current;
    const shell = sidebar?.closest<HTMLElement>('.ds-app-shell') ?? null;
    const startX = event.clientX;
    const startWidth = originalWidth;
    let latestWidth = startWidth;
    let pendingWidth = startWidth;
    let stopped = false;
    const previousCursor = document.body.style.cursor;
    const previousUserSelect = document.body.style.userSelect;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    sidebar?.setAttribute('data-resizing', 'true');
    shell?.setAttribute('data-sidebar-resizing', 'true');
    resizer.setPointerCapture?.(event.pointerId);

    if (collapsed) {
      let stopped = false;

      function stopCollapsedResize(expand: boolean) {
        if (stopped) {
          return;
        }
        stopped = true;
        document.body.style.cursor = previousCursor;
        document.body.style.userSelect = previousUserSelect;
        sidebar?.removeAttribute('data-resizing');
        shell?.removeAttribute('data-sidebar-resizing');
        resizer.releasePointerCapture?.(event.pointerId);
        resizer.removeEventListener('pointermove', handleCollapsedPointerMove);
        resizer.removeEventListener('pointerup', handleCollapsedPointerUp);
        resizer.removeEventListener('pointercancel', handleCollapsedPointerCancel);
        if (activeResizeCleanupRef.current === cleanupCollapsedResize) {
          activeResizeCleanupRef.current = null;
        }
        if (expand) {
          commitResize(minWidth);
          onToggleCollapsed?.();
        }
      }

      function hasCrossedExpandThreshold(pointerEvent: PointerEvent) {
        return pointerEvent.clientX - startX >= resizeStep;
      }

      function handleCollapsedPointerMove(moveEvent: PointerEvent) {
        if (hasCrossedExpandThreshold(moveEvent)) {
          stopCollapsedResize(true);
        }
      }

      function handleCollapsedPointerUp(upEvent: PointerEvent) {
        stopCollapsedResize(hasCrossedExpandThreshold(upEvent));
      }

      function handleCollapsedPointerCancel() {
        stopCollapsedResize(false);
      }

      function cleanupCollapsedResize() {
        stopCollapsedResize(false);
      }

      activeResizeCleanupRef.current?.();
      activeResizeCleanupRef.current = cleanupCollapsedResize;
      resizer.addEventListener('pointermove', handleCollapsedPointerMove);
      resizer.addEventListener('pointerup', handleCollapsedPointerUp);
      resizer.addEventListener('pointercancel', handleCollapsedPointerCancel);
      return;
    }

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

  function handleRouteClick(event: MouseEvent<HTMLAnchorElement>, href?: string, allowed = true) {
    if (!allowed) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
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

  function expandCenterPages(centerId: string) {
    setExpandedCenterIds((current) => {
      if (current.has(centerId)) {
        return current;
      }
      const next = new Set(current);
      next.add(centerId);
      return next;
    });
    if (suppressedAutoExpandRef.current?.startsWith(`${centerId}:`)) {
      suppressedAutoExpandRef.current = null;
    }
  }

  function togglePageGroup(groupId: string) {
    setCollapsedPageGroupIds((current) => {
      const next = new Set(current);
      if (next.has(groupId)) {
        next.delete(groupId);
      } else {
        next.add(groupId);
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
    const pages = releasedPages(center);
    const pageStates = pages.map((page) => ({ page, access: pageAccess(center, page) })).filter(({ access }) => access.allowed);
    const firstAllowed = pageStates.find(({ page }) => page.href);
    const firstPage = firstAllowed;
    const firstHref = firstPage?.page.href;
    const standaloneCenterAccess = resolveAccessDecision(center, { permissions, user });
    const centerAllowed = pages.length > 0 ? Boolean(firstAllowed) : standaloneCenterAccess.allowed;
    const centerReason = centerAllowed ? undefined : firstPage?.access.message ?? standaloneCenterAccess.message;
    const hasChildPages = pageStates.length > 1;
    const canTogglePages = !collapsed && hasChildPages;
    const canExpandCollapsedCenter = collapsed && hasChildPages;
    const pagesExpanded = canTogglePages && expandedCenterIds.has(center.id);
    const showPages = canTogglePages && pagesExpanded;
    const activePageVisible = pageStates.some(({ page }) => page.id === activePage);
    const pageGroups = pageStates.reduce<Array<{ groupLabel?: string; pages: typeof pageStates }>>((groups, pageState) => {
      const lastGroup = groups.at(-1);
      if (pageState.page.groupLabel && lastGroup?.groupLabel === pageState.page.groupLabel) {
        lastGroup.pages.push(pageState);
      } else {
        groups.push({ groupLabel: pageState.page.groupLabel, pages: [pageState] });
      }
      return groups;
    }, []);
    const activePageGroup = pageGroups.find((group) => group.pages.some(({ page }) => page.id === activePage));
    const activePageGroupExpanded = !activePageGroup?.groupLabel || !collapsedPageGroupIds.has(`${center.id}:${activePageGroup.groupLabel}`);
    const centerCurrent = center.id === activeCenter && (!activePage || !showPages || !activePageVisible || !activePageGroupExpanded);
    const CenterIcon = centerIcons[center.id as keyof typeof centerIcons] ?? Boxes;
    const tooltipId = `nav-tooltip-${center.id}`;
    const pagesId = `ds-nav-pages-${center.id}`;
    const tooltipText = centerReason ?? (collapsed ? center.label : '');
    const commonItemProps = {
      'aria-current': centerCurrent ? ('page' as const) : undefined,
      'aria-description': centerReason,
      'aria-disabled': !centerAllowed || undefined,
      'aria-describedby': tooltipText ? tooltipId : undefined,
      'aria-label': center.label,
      className: 'ds-nav__item',
      onBlur: () => hideCenterTooltip(tooltipId),
      onFocus: (event: FocusEvent<HTMLElement>) => showCenterTooltip(event.currentTarget, tooltipId, tooltipText),
      onMouseEnter: (event: MouseEvent<HTMLElement>) => showCenterTooltip(event.currentTarget, tooltipId, tooltipText),
      onMouseLeave: () => hideCenterTooltip(tooltipId),
      title: centerReason ?? (collapsed ? center.label : undefined)
    };

    return (
      <div className="ds-nav__group" data-center={center.id} key={center.id}>
        <div className="ds-nav__module">
          {canTogglePages ? (
            <button
              {...commonItemProps}
              aria-controls={pagesId}
              aria-expanded={pagesExpanded}
              disabled={!centerAllowed}
              onClick={() => toggleCenterPages(center.id)}
              type="button"
            >
              <CenterIcon aria-hidden className="ds-nav__icon" {...fallbackNavIconProps} />
              <span className="ds-nav__copy">
                <span className="ds-nav__label">{center.label}</span>
              </span>
              {!centerAllowed ? <LockKeyhole aria-hidden className="ds-nav__lock" /> : null}
              {center.alerts?.danger ? <span className="ds-chip">{center.alerts.danger}</span> : null}
            </button>
          ) : canExpandCollapsedCenter ? (
            <button
              {...commonItemProps}
              aria-controls={pagesId}
              aria-expanded={false}
              aria-disabled={!onToggleCollapsed || !centerAllowed || undefined}
              disabled={!onToggleCollapsed || !centerAllowed}
              onClick={() => {
                if (!onToggleCollapsed || !centerAllowed) {
                  return;
                }
                expandCenterPages(center.id);
                onToggleCollapsed();
              }}
              type="button"
            >
              <CenterIcon aria-hidden className="ds-nav__icon" {...fallbackNavIconProps} />
            </button>
          ) : firstHref ? (
            <a
              {...commonItemProps}
              {...pageContextProps(`${center.id}:${firstPage?.page.id ?? ''}`)}
              href={firstHref}
              onClick={(event) => handleRouteClick(event, firstHref, centerAllowed)}
            >
              <CenterIcon aria-hidden className="ds-nav__icon" {...fallbackNavIconProps} />
              {!collapsed ? (
                <span className="ds-nav__copy">
                  <span className="ds-nav__label">{center.label}</span>
                </span>
              ) : null}
              {!collapsed && !centerAllowed ? <LockKeyhole aria-hidden className="ds-nav__lock" /> : null}
              {!collapsed && center.alerts?.danger ? <span className="ds-chip">{center.alerts.danger}</span> : null}
            </a>
          ) : (
            <button {...commonItemProps} disabled={!centerAllowed} onClick={() => onSelectCenter?.(center.id)} type="button">
              <CenterIcon aria-hidden className="ds-nav__icon" {...fallbackNavIconProps} />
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
              <ChevronRight aria-hidden />
            </button>
          ) : null}
        </div>
        <Presence present={showPages} preset="floating">
          {(state) => (
            <div
              aria-hidden={state === 'closing' ? true : undefined}
              className="ds-nav__pages-motion"
              data-state={state}
              inert={state === 'closing' ? true : undefined}
            >
              <div className="ds-nav__pages" id={pagesId}>
                {pageGroups.map((group, groupIndex) => {
                  if (!group.groupLabel) {
                    return group.pages.map(({ access, page }) => (
                      <a
                        {...pageContextProps(`${center.id}:${page.id}`)}
                        aria-current={center.id === activeCenter && page.id === activePage ? 'page' : undefined}
                        aria-description={access.message}
                        aria-disabled={!access.allowed || undefined}
                        className="ds-nav__page"
                        href={page.href}
                        key={page.id}
                        onClick={(event) => handleRouteClick(event, page.href, access.allowed)}
                        title={access.message}
                      >
                        <span>{page.label}</span>
                        {!access.allowed ? <LockKeyhole aria-hidden className="ds-nav__page-lock" /> : null}
                      </a>
                    ));
                  }

                  const pageGroupId = `${center.id}:${group.groupLabel}`;
                  const pageGroupExpanded = !collapsedPageGroupIds.has(pageGroupId);
                  const pageGroupContentId = `${pagesId}-group-${groupIndex}`;
                  return (
                    <div className="ds-nav__page-group" data-group-label={group.groupLabel} key={pageGroupId}>
                      <button
                        aria-controls={pageGroupContentId}
                        aria-expanded={pageGroupExpanded}
                        className="ds-nav__page-group-label"
                        onClick={() => togglePageGroup(pageGroupId)}
                        type="button"
                      >
                        <ChevronRight aria-hidden />
                        {group.groupLabel}
                      </button>
                      {pageGroupExpanded ? (
                        <div className="ds-nav__page-group-pages" id={pageGroupContentId}>
                          {group.pages.map(({ access, page }) => (
                            <a
                              {...pageContextProps(`${center.id}:${page.id}`)}
                              data-grouped
                              aria-current={center.id === activeCenter && page.id === activePage ? 'page' : undefined}
                              aria-description={access.message}
                              aria-disabled={!access.allowed || undefined}
                              className="ds-nav__page"
                              href={page.href}
                              key={page.id}
                              onClick={(event) => handleRouteClick(event, page.href, access.allowed)}
                              title={access.message}
                            >
                              <span>{page.label}</span>
                              {!access.allowed ? <LockKeyhole aria-hidden className="ds-nav__page-lock" /> : null}
                            </a>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </Presence>
      </div>
    );
  }

  function renderPrimaryNavigation() {
    return primaryCenters.map(renderCenter);
  }

  function cycleTheme() {
    const nextTheme = nextThemePreference(themePreference);
    const preferences = { ...loadUiPreferences(preferenceUserId), theme: nextTheme };
    setThemePreference(nextTheme);
    saveUiPreferences(preferenceUserId, preferences);
  }

  return (
    <>
      <aside className="ds-sidebar" data-collapsed={collapsed} data-variant={variant} ref={sidebarRef} style={sidebarStyle}>
        <div className="ds-sidebar__brand">
          <div className="ds-sidebar__brand-identity">
            <img alt={collapsed ? 'Cogentia' : ''} className="ds-sidebar__logo" src={cogentiaLogo} />
            {!collapsed ? <strong>Cogentia</strong> : null}
          </div>
          <button aria-label={variant === 'mobile' ? '关闭主导航' : collapsed ? '展开侧边栏' : '折叠侧边栏'} className="ds-sidebar__collapse" onClick={onToggleCollapsed} type="button">
            {variant === 'mobile' ? <X aria-hidden strokeWidth={1.75} /> : collapsed ? <SidebarOpen aria-hidden strokeWidth={1.5} /> : <SidebarClose aria-hidden strokeWidth={1.5} />}
          </button>
        </div>
        <nav aria-label="主导航" className={navScrolling ? 'ds-nav ds-scrollarea ds-nav--scrolling' : 'ds-nav ds-scrollarea'} onScroll={handleNavScroll}>
          {!collapsed && user.id ? <div className="ds-nav__shortcuts">
            <div className="ds-nav__shortcut-actions">
              <Button className="ds-nav__shortcut-toggle" leadingIcon={<Star aria-hidden size={16} />} trailingIcon={<ChevronRight aria-hidden size={14} className="ds-nav__shortcut-chevron" />} aria-expanded={shortcutsOpen} aria-controls={`navigation-shortcuts-${variant}`} onClick={() => setShortcutsOpen((open) => !open)} variant="ghost">常用</Button>
            </div>
            {shortcutsOpen ? <div className="ds-nav__pages" id={`navigation-shortcuts-${variant}`}>
              {shortcutPages.length ? shortcutPages.map((page) => <a {...pageContextProps(page.navigationId)} aria-current={page.navigationId === activeNavigationId ? 'page' : undefined} className="ds-nav__page" key={page.navigationId} href={page.href} onClick={(event) => handleRouteClick(event, page.href)}>
                <span>{page.label}</span>
              </a>) : <span className="ds-nav__shortcut-empty">右键点击下方列表里的页面即可收藏入常用</span>}
            </div> : null}
          </div> : null}
          <div className="ds-nav__primary">{renderPrimaryNavigation()}</div>
          {deferredCenters.length > 0 ? <div className="ds-nav__deferred">{deferredCenters.map(renderCenter)}</div> : null}
        </nav>
        <div className="ds-sidebar__account">
          {!collapsed ? (
            <a
              aria-label="个人账户"
              className="ds-sidebar__user"
              href={resolveHref('/account/me')}
              onClick={(event) => handleRouteClick(event, '/account/me')}
              title={`个人账户 · ${user.name}`}
            >
              <strong>{user.name}</strong>
              <span>{displayRoleLabel(user.role)}</span>
            </a>
          ) : null}
          <div className="ds-sidebar__account-actions">
            <button
              aria-label={`切换主题，当前${themeLabels[themePreference]}`}
              className="ds-sidebar__account-button"
              onClick={cycleTheme}
              title={`主题：${themeLabels[themePreference]}`}
              type="button"
            >
              <ThemeIcon theme={themePreference} />
            </button>
            {onSwitchAccount ? (
              <button aria-label="快速切换账户" className="ds-sidebar__account-button" onClick={onSwitchAccount} title="切换账户" type="button">
                <ArrowLeftRight aria-hidden strokeWidth={1.75} />
              </button>
            ) : null}
            {onLogout ? (
              <button aria-label="退出登录" className="ds-sidebar__account-button ds-sidebar__account-button--logout" onClick={onLogout} title="退出登录" type="button">
                <LogOut aria-hidden strokeWidth={1.75} />
              </button>
            ) : null}
          </div>
        </div>
        {variant === 'desktop' && onResize && width && (!collapsed || onToggleCollapsed) ? (
          <div
            aria-label={collapsed ? '拖动展开侧边栏' : '调整侧边栏宽度'}
            aria-orientation="vertical"
            aria-valuemax={maxWidth}
            aria-valuemin={collapsed ? width : minWidth}
            aria-valuenow={width}
            className="ds-sidebar__resizer"
            onKeyDown={handleResizeKeyDown}
            onPointerDown={handleResizePointerDown}
            role="separator"
            tabIndex={0}
            title={collapsed ? '向右拖动展开侧边栏' : '拖拽调整侧边栏宽度'}
          />
        ) : null}
      </aside>
      <DropdownMenu
        anchorRef={contextAnchorRef}
        anchorPoint={contextTarget?.point}
        ariaLabel={contextPage ? `${contextPage.label}页面操作` : '页面操作'}
        closeOnViewportChange
        contentClassName="ds-nav__favorite-menu"
        onOpenChange={(open) => { if (!open) setContextTarget(null); }}
        open={Boolean(contextPage)}
      >
        <Button disabled={!contextPage} leadingIcon={<Star aria-hidden size={16} fill={contextPinned ? 'currentColor' : 'none'} />} onClick={toggleContextFavorite} role="menuitem" variant="ghost">{contextPinned ? '取消收藏' : '收藏'}</Button>
      </DropdownMenu>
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
