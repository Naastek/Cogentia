import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { MOTION_PRESETS } from '../../overlays/motion';
import { Sidebar } from './Component';
import { reservedCenters } from './reservedCenters';
import type { NavCenter, SidebarProps } from './types';

const adminPermissions = [
  'integration.view',
  'assessment.view',
  'dashboard.view',
  'product.view',
  'salesUnit.view',
  'quote.view',
  'sales.view',
  'salesData.view',
  'salesData.import',
  'sales.import',
  'sales.rule.manage',
  'inventory.view',
  'inventory.manage',
  'system.view',
  'audit.view',
  'performance.view',
  'profit.view',
  'api.view',
  'content.view',
  'monthClose.view'
];
const sidebarPreferenceStorage = new Map<string, string>();
const sidebarLocalStorage = {
  getItem: (key: string) => sidebarPreferenceStorage.get(key) ?? null,
  setItem: (key: string, value: string) => sidebarPreferenceStorage.set(key, value),
  removeItem: (key: string) => sidebarPreferenceStorage.delete(key),
  clear: () => sidebarPreferenceStorage.clear()
};

describe('Sidebar', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'localStorage', { configurable: true, value: sidebarLocalStorage });
    sidebarPreferenceStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    sidebarPreferenceStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.removeAttribute('data-density');
    document.documentElement.removeAttribute('data-reduce-motion');
  });

  it('keeps source configuration available to a legacy Supervisor-labeled supervisor role', () => {
    const centers = [
      {
        id: 'sources',
        label: '来源配置',
        pages: [
          {
            id: 'source-settings',
            label: '业务来源配置',
            href: '/sources/business-source',
            permission: 'performance.view',
            allowedRoleIds: ['supervisor'],
            releaseStatus: 'released'
          }
        ]
      }
    ] satisfies NavCenter[];

    render(
      <Sidebar
        centers={centers}
        permissions={['performance.view']}
        user={{ name: '梁潘', role: 'Supervisor', roleId: 'supervisor' }}
      />
    );

    expect(screen.getByRole('link', { name: '来源配置' })).toHaveAttribute('href', '/sources/business-source');
    expect(screen.getByText('主管')).toBeInTheDocument();
    expect(screen.queryByText('Supervisor')).not.toBeInTheDocument();
  });

  it('keeps system admin navigation business-oriented without development version groups', () => {
    const { container } = render(
      <Sidebar
        centers={reservedCenters}
        permissions={adminPermissions}
        user={{ name: '王钧宇', role: '系统管理员', roleId: 'system_admin' }}
      />
    );

    expect(container.querySelectorAll('.ds-nav__stage-title')).toHaveLength(0);
    expect(Array.from(container.querySelectorAll('.ds-nav__label')).map((element) => element.textContent?.trim())).toEqual([
      '考核中心',
      '经营工作台',
      '产品中心',
      '货品中心',
      '销售运营中心',
      '库存中心',
      '内容数据',
      '集成中心',
      '系统管理'
    ]);
    expect(screen.queryByRole('link', { name: '月结与校正' })).not.toBeInTheDocument();
    expect(screen.queryByText(/(?:1\.0|development|2\.0|3\.0|4\.0) 版本/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '集成中心' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('button', { name: '内容数据' })).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(screen.getByRole('button', { name: '展开集成中心页面' }));
    expect(screen.getAllByRole('link').filter((link) => ['AI 集成', 'MCP 集成'].includes(link.textContent?.trim() ?? '')).map((link) => link.textContent?.trim())).toEqual(['AI 集成', 'MCP 集成']);
  });

  it('hides operation logs from non-admin roles even when audit.view is assigned', () => {
    render(
      <Sidebar
        centers={reservedCenters}
        permissions={['audit.view']}
        user={{ name: '审计查看员', role: '审计查看员', roleId: 'audit_reader' }}
      />
    );

    expect(screen.queryByRole('link', { name: '操作日志' })).not.toBeInTheDocument();
  });

  it('keeps the Cogentia logo and icon navigation available when collapsed', () => {
    const { container } = render(
      <Sidebar
        centers={reservedCenters}
        collapsed
        permissions={adminPermissions}
        user={{ name: '王钧宇', role: '系统管理员', roleId: 'system_admin' }}
      />
    );

    expect(screen.getByRole('img', { name: 'Cogentia' })).toHaveClass('ds-sidebar__logo');
    expect(container.querySelector('.ds-sidebar__brand strong')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '展开侧边栏' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '产品中心' })).toHaveAttribute('title', '产品中心');
    expect(screen.getByRole('link', { name: '货品中心' })).toHaveAttribute('title', '货品中心');
    expect(screen.queryByRole('link', { name: '个人账户' })).not.toBeInTheDocument();
    expect(screen.queryByText('王')).not.toBeInTheDocument();
  });

  it('uses the Cogentia logo beside the collapse control when expanded', () => {
    render(
      <Sidebar
        centers={reservedCenters}
        permissions={adminPermissions}
        user={{ name: '王钧宇', role: '系统管理员', roleId: 'system_admin' }}
      />
    );

    expect(document.querySelector('.ds-sidebar__logo')).toBeInTheDocument();
    expect(screen.getByText('Cogentia')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '折叠侧边栏' })).toBeInTheDocument();
  });

  it('keeps the resize boundary available in both states and keeps both collapse controls clickable', () => {
    const onToggleCollapsed = vi.fn();
    const { rerender } = render(
      <Sidebar
        centers={reservedCenters}
        collapsed
        onResize={vi.fn()}
        onToggleCollapsed={onToggleCollapsed}
        permissions={adminPermissions}
        user={{ name: '王钧宇', role: '系统管理员', roleId: 'system_admin' }}
        width={72}
      />
    );
    const styles = readFileSync('src/design-system/styles.css', 'utf8');
    const collapseRule = styles.match(/\.ds-sidebar\[data-collapsed='true'\] \.ds-sidebar__collapse\s*\{(?<body>[^}]+)\}/)?.groups?.body ?? '';
    const collapsedAccountRule = styles.match(/\.ds-sidebar\[data-collapsed='true'\] \.ds-sidebar__account\s*\{(?<body>[^}]+)\}/)?.groups?.body ?? '';
    const resizerRule = styles.match(/\.ds-sidebar__resizer\s*\{(?<body>[^}]+)\}/)?.groups?.body ?? '';

    expect(collapseRule).toContain('position: static');
    expect(collapseRule).toContain('background: transparent');
    expect(collapsedAccountRule).toContain('display: grid');
    expect(collapsedAccountRule).toContain('justify-items: center');
    expect(resizerRule).toContain('z-index: calc(var(--z-raised) + 2)');
    expect(resizerRule).toContain('top: 0');
    expect(resizerRule).toContain('bottom: 0');
    expect(resizerRule).toContain('pointer-events: auto');
    expect(screen.getByRole('separator', { name: '拖动展开侧边栏' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '展开侧边栏' }));
    expect(onToggleCollapsed).toHaveBeenCalledTimes(1);

    rerender(
      <Sidebar
        centers={reservedCenters}
        onResize={vi.fn()}
        onToggleCollapsed={onToggleCollapsed}
        permissions={adminPermissions}
        user={{ name: '王钧宇', role: '系统管理员', roleId: 'system_admin' }}
        width={248}
      />
    );

    expect(screen.getByRole('separator', { name: '调整侧边栏宽度' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '折叠侧边栏' }));
    expect(onToggleCollapsed).toHaveBeenCalledTimes(2);
  });

  it('does not promise drag-to-expand without a collapse-state callback', () => {
    render(
      <Sidebar
        centers={reservedCenters}
        collapsed
        onResize={vi.fn()}
        permissions={adminPermissions}
        user={{ name: '王钧宇', role: '系统管理员', roleId: 'system_admin' }}
        width={64}
      />
    );

    expect(screen.queryByRole('separator', { name: '拖动展开侧边栏' })).not.toBeInTheDocument();
  });

  it('expands a collapsed sidebar by dragging its boundary to the right', () => {
    const onResize = vi.fn();
    const onToggleCollapsed = vi.fn();

    render(
      <Sidebar
        centers={reservedCenters}
        collapsed
        minWidth={208}
        onResize={onResize}
        onToggleCollapsed={onToggleCollapsed}
        permissions={adminPermissions}
        user={{ name: '王钧宇', role: '系统管理员', roleId: 'system_admin' }}
        width={64}
      />
    );

    const resizer = screen.getByRole('separator', { name: '拖动展开侧边栏' });
    expect(resizer).toHaveAttribute('aria-valuemin', '64');
    expect(resizer).toHaveAttribute('aria-valuemax', '272');
    expect(resizer).toHaveAttribute('aria-valuenow', '64');

    function dispatchPointer(target: EventTarget, type: string, clientX: number) {
      const event = new Event(type, { bubbles: true, cancelable: true }) as PointerEvent;
      Object.defineProperty(event, 'button', { value: 0 });
      Object.defineProperty(event, 'clientX', { value: clientX });
      Object.defineProperty(event, 'isPrimary', { value: true });
      Object.defineProperty(event, 'pointerId', { value: 11 });
      target.dispatchEvent(event);
    }

    dispatchPointer(resizer, 'pointerdown', 64);
    dispatchPointer(resizer, 'pointermove', 80);

    expect(onResize).toHaveBeenCalledOnce();
    expect(onResize).toHaveBeenCalledWith(208);
    expect(onToggleCollapsed).toHaveBeenCalledOnce();
    expect(document.body.style.cursor).toBe('');
    expect(document.body.style.userSelect).toBe('');
  });

  it('supports keyboard expansion from the collapsed resize boundary', () => {
    const onResize = vi.fn();
    const onToggleCollapsed = vi.fn();

    render(
      <Sidebar
        centers={reservedCenters}
        collapsed
        minWidth={208}
        onResize={onResize}
        onToggleCollapsed={onToggleCollapsed}
        permissions={adminPermissions}
        user={{ name: '王钧宇', role: '系统管理员', roleId: 'system_admin' }}
        width={64}
      />
    );

    fireEvent.keyDown(screen.getByRole('separator', { name: '拖动展开侧边栏' }), { key: 'ArrowRight' });

    expect(onResize).toHaveBeenCalledWith(208);
    expect(onToggleCollapsed).toHaveBeenCalledOnce();
  });

  it('uses stable Design System markers for navigation and utility icons', () => {
    const { container } = render(
      <Sidebar
        centers={reservedCenters}
        onLogout={vi.fn()}
        onSwitchAccount={vi.fn()}
        permissions={adminPermissions}
        user={{ name: '王钧宇', role: '系统管理员', roleId: 'system_admin' }}
      />
    );

    expect(container.querySelectorAll('.ds-nav__icon')).toHaveLength(9);
    expect(container.querySelectorAll('.ds-nav__icon[data-ds-icon^="Sidebar"]')).toHaveLength(8);
    expect(container.querySelectorAll('.ds-sidebar__account-actions svg')).toHaveLength(3);
    expect(container.querySelectorAll('.ds-sidebar__account-actions [data-ds-icon]')).toHaveLength(3);
    expect(container.querySelector('.ds-sidebar__account-actions [data-ds-icon="Laptop"]')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '切换主题，当前跟随系统' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '退出登录' })).toHaveClass('ds-sidebar__account-button--logout');
  });

  it('applies a visible theme switch from every authenticated page shell', () => {
    render(
      <Sidebar
        centers={reservedCenters}
        permissions={adminPermissions}
        user={{ id: 'U-THEME-01', name: '王钧宇', role: '系统管理员', roleId: 'system_admin' }}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: '切换主题，当前跟随系统' }));

    expect(document.documentElement).toHaveAttribute('data-theme', 'light');
    expect(window.localStorage.getItem('cogentia:user-preferences:U-THEME-01')).toContain('"theme":"light"');
    expect(screen.getByRole('button', { name: '切换主题，当前浅色' })).toBeInTheDocument();
  });

  it('keeps product and goods as separate single-entry centers', () => {
    const { container } = render(
      <Sidebar
        centers={reservedCenters}
        permissions={adminPermissions}
        user={{ name: '王钧宇', role: '系统管理员', roleId: 'system_admin' }}
      />
    );

    expect(screen.getByRole('link', { name: '产品中心' })).toHaveAttribute('href', '/products');
    expect(screen.getByRole('link', { name: '货品中心' })).toHaveAttribute('href', '/goods');
    expect(screen.queryByRole('link', { name: /清单/ })).not.toBeInTheDocument();
    expect(container.querySelector('[data-center="product"] .ds-nav__pages')).not.toBeInTheDocument();
    expect(container.querySelector('[data-center="goods"] .ds-nav__pages')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '仓库SKU编码' })).not.toBeInTheDocument();
  });

  it('exposes released workbench pages while keeping reserved pages hidden', () => {
    render(
      <Sidebar
        centers={reservedCenters}
        permissions={adminPermissions}
        user={{ name: '王钧宇', role: '系统管理员', roleId: 'system_admin' }}
      />
    );

    expect(screen.getByRole('button', { name: '经营工作台' })).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(screen.getByRole('button', { name: '经营工作台' }));
    expect(screen.queryByRole('link', { name: '预警中心' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: '成本与利润' })).toHaveAttribute('href', '/profit');
    expect(screen.getByRole('link', { name: '业绩与提成' })).toHaveAttribute('href', '/performance');
  });

  it('lets users manually collapse the active nested page group', () => {
    vi.useFakeTimers();
    render(
      <Sidebar
        activeCenter="sales"
        activePage="sales-volume"
        centers={reservedCenters}
        permissions={adminPermissions}
        user={{ name: '王钧宇', role: '系统管理员', roleId: 'system_admin' }}
      />
    );

    expect(screen.getByRole('link', { name: '销售数据' })).toHaveAttribute('aria-current', 'page');
    act(() => {
      vi.advanceTimersByTime(MOTION_PRESETS.floating.enter);
    });

    fireEvent.click(screen.getByRole('button', { name: '折叠销售运营中心页面' }));

    expect(screen.queryByRole('link', { name: '销售数据' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '展开销售运营中心页面' })).toHaveAttribute('aria-expanded', 'false');
    act(() => {
      vi.advanceTimersByTime(MOTION_PRESETS.floating.exit);
    });
    vi.useRealTimers();
  });

  it('uses the row highlight for active pages and tree guides only for grouped pages', () => {
    const styles = readFileSync('src/design-system/styles.css', 'utf8');
    const activeRule = styles.match(/\.ds-nav__item\[aria-current='page'\],\s*\.ds-nav__page\[aria-current='page'\]\s*\{(?<body>[^}]+)\}/)?.groups?.body ?? '';

    expect(activeRule).toContain('background: var(--color-nav-current-bg)');
    expect(styles).toMatch(/\.ds-nav__page-group-pages::before/);
    expect(styles).toMatch(/border-left: 1px solid color-mix/);
  });

  it('keeps nested navigation flat and the disclosure arrow visible in every interactive state', () => {
    const styles = readFileSync('src/design-system/styles.css', 'utf8');
    const groupRule = styles.match(/\.ds-nav__group\s*\{(?<body>[^}]+)\}/)?.groups?.body ?? '';
    const expandRule = styles.match(/\.ds-nav__expand\s*\{(?<body>[^}]+)\}/)?.groups?.body ?? '';
    const moduleHoverRule = styles.match(/\.ds-nav__module:hover \.ds-nav__expand\s*\{(?<body>[^}]+)\}/)?.groups?.body ?? '';
    const expandInteractiveRule = styles.match(/\.ds-nav__expand:hover,\s*\.ds-nav__expand:focus-visible\s*\{(?<body>[^}]+)\}/)?.groups?.body ?? '';
    const expandFocusRule = Array.from(styles.matchAll(/\.ds-nav__expand:focus-visible\s*\{(?<body>[^}]+)\}/g)).at(-1)?.groups?.body ?? '';

    expect(groupRule).toContain('border: 0');
    expect(groupRule).toContain('background: transparent');
    expect(groupRule).toContain('padding: 0');
    expect(groupRule).not.toContain('border-radius');
    expect(styles).not.toMatch(/\.ds-nav__group::before/);
    expect(expandRule).toContain('color: var(--color-text-tertiary)');
    expect(expandRule).toContain('cursor: pointer');
    expect(moduleHoverRule).toContain('color: var(--color-sidebar-secondary)');
    expect(expandInteractiveRule).toContain('color: var(--color-sidebar-fg)');
    expect(expandInteractiveRule).toContain('background: color-mix(in srgb, var(--color-sidebar-fg) 10%, transparent)');
    expect(expandFocusRule).toContain('box-shadow: var(--shadow-focus)');
  });

  it('keeps shortcuts and navigation groups packed at the top while the account stays outside the scroll area', () => {
    const styles = readFileSync('src/design-system/styles.css', 'utf8');
    const navRule = styles.match(/\.ds-nav\s*\{(?<body>[^}]+)\}/)?.groups?.body ?? '';
    const sidebarRule = styles.match(/\.ds-sidebar\s*\{(?<body>[^}]+)\}/)?.groups?.body ?? '';

    expect(navRule).toContain('grid-template-rows: none');
    expect(navRule).toContain('grid-auto-rows: max-content');
    expect(navRule).toContain('align-content: start');
    expect(navRule).toContain('overflow-y: auto');
    expect(sidebarRule).toContain('grid-template-rows: auto minmax(0, 1fr) auto');
  });

  it('keeps active multi-page centers expanded when their first page is active', () => {
    for (const center of reservedCenters.filter((item) => (item.pages?.filter((page) => page.releaseStatus === 'released').length ?? 0) > 1)) {
      const releasedPages = center.pages?.filter((page) => page.releaseStatus === 'released') ?? [];
      const { container, unmount } = render(
        <Sidebar
          activeCenter={center.id}
          activePage={releasedPages[0]?.id}
          centers={reservedCenters}
          permissions={adminPermissions}
          user={{ name: '王钧宇', role: '系统管理员', roleId: 'system_admin' }}
        />
      );
      const group = container.querySelector(`[data-center="${center.id}"]`);

      expect(screen.getByRole('button', { name: `折叠${center.label}页面` })).toHaveAttribute('aria-expanded', 'true');
      expect(group?.querySelector('.ds-nav__pages')).toBeInTheDocument();
      expect(group?.querySelector('.ds-nav__pages')).toHaveTextContent(releasedPages[0]?.label ?? '');

      unmount();
    }
  });

  it('does not show retired connector navigation to system viewers without api.view', () => {
    render(
      <Sidebar
        centers={reservedCenters}
        permissions={['system.view']}
        user={{ name: '系统只读员', role: '系统管理员' }}
      />
    );

    expect(screen.queryByRole('link', { name: '集成中心' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '外部系统映射' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'AI 集成' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'MCP 集成' })).not.toBeInTheDocument();
  });

  it('keeps inventory separate while placing outbound volume inside sales operations', () => {
    const { rerender } = render(
      <Sidebar
        centers={reservedCenters}
        permissions={['inventory.view', 'inventory.manage']}
        user={{ name: '王钧宇', role: '系统管理员', roleId: 'system_admin' }}
      />
    );

    expect(screen.getByRole('link', { name: '库存中心' })).toHaveAttribute('href', '/inventory');
    expect(screen.getByRole('button', { name: '销售运营中心' })).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(screen.getByRole('button', { name: '销售运营中心' }));
    expect(screen.queryByRole('link', { name: '出库导入' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: '销售数据' })).toHaveAttribute('href', '/sales/volume');
    expect(screen.getByRole('link', { name: '店铺管理' })).toHaveAttribute('href', '/sales/shops');
    expect(screen.queryByRole('link', { name: '店铺 x SKU 销量' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'SKU 销量' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '产品出库数量' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '数据导入' })).not.toBeInTheDocument();

    rerender(
      <Sidebar
        centers={reservedCenters}
        permissions={['dashboard.view', 'sales.view', 'salesData.view', 'salesData.import', 'quote.view']}
        user={{ name: '销售助理', role: '销售助理' }}
      />
    );

    expect(screen.getByRole('button', { name: '销售运营中心' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.queryByRole('link', { name: '销售看板' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: '店铺管理' })).toHaveAttribute('href', '/sales/shops');
    expect(screen.queryByRole('link', { name: '数据导入' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '销售数据导入中心' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: '销售数据' })).toHaveAttribute('href', '/sales/volume');
    expect(screen.queryByRole('link', { name: '业绩归属配置' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '业务来源配置' })).not.toBeInTheDocument();
  });

  it('does not apply page visibility filtering when visiblePages is null', () => {
    render(
      <Sidebar
        centers={reservedCenters}
        permissions={adminPermissions}
        user={{ name: '王钧宇', role: '系统管理员', roleId: 'system_admin', visiblePages: null }}
      />
    );

    expect(screen.getByRole('button', { name: '经营工作台' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('link', { name: '预警中心' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: '产品中心' })).toHaveAttribute('href', '/products');
    expect(screen.getByRole('link', { name: '货品中心' })).toHaveAttribute('href', '/goods');
  });

  it('shows only released modules the role can actually open', () => {
    render(
      <Sidebar
        centers={reservedCenters}
        permissions={['dashboard.view']}
        user={{ name: '王钧宇', role: '系统管理员', roleId: 'system_admin', visiblePages: ['workbench.workbench'] }}
      />
    );

    expect(screen.getByRole('link', { name: '经营工作台' })).toHaveAttribute('href', '/workbench');
    expect(screen.queryByRole('button', { name: '展开经营工作台页面' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '预警中心' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '货品中心' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '系统管理' })).not.toBeInTheDocument();
  });

  it('keeps favorites scoped to the current account and removes pages after permission changes', () => {
    const { rerender } = render(
      <Sidebar
        activeCenter="workbench"
        activePage="workbench"
        centers={reservedCenters}
        permissions={['dashboard.view']}
        user={{ id: 'U-DASHBOARD', name: '经营用户', role: '经营用户', roleId: 'operator' }}
      />
    );

    fireEvent.contextMenu(screen.getByRole('link', { name: '经营工作台' }), { clientX: 80, clientY: 140 });
    fireEvent.click(screen.getByRole('menuitem', { name: '收藏' }));
    fireEvent.click(screen.getByRole('button', { name: '常用' }));
    expect(screen.getByRole('link', { name: '公司总览' })).toHaveAttribute('href', '/workbench');
    expect(sidebarPreferenceStorage.get('cogentia.navigation.v1:U-DASHBOARD')).toContain('workbench:workbench');

    rerender(
      <Sidebar
        activeCenter="content"
        activePage="content-overview"
        centers={reservedCenters}
        permissions={['content.view']}
        user={{ id: 'U-CONTENT', name: '内容用户', role: '内容用户', roleId: 'operator' }}
      />
    );

    expect(screen.getByRole('link', { name: '内容分析' })).toHaveAttribute('href', '/content');
    expect(screen.queryByRole('link', { name: '公司总览' })).not.toBeInTheDocument();
    expect(sidebarPreferenceStorage.get('cogentia.navigation.v1:U-CONTENT')).not.toContain('workbench:workbench');

    rerender(
      <Sidebar
        activeCenter="content"
        activePage="content-overview"
        centers={reservedCenters}
        permissions={['content.view']}
        user={{ id: 'U-DASHBOARD', name: '经营用户', role: '经营用户', roleId: 'operator' }}
      />
    );

    expect(screen.getByRole('link', { name: '内容分析' })).toHaveAttribute('href', '/content');
    expect(screen.queryByRole('link', { name: '公司总览' })).not.toBeInTheDocument();
  });

  it('offers favorites on the targeted page by right click and keyboard without navigating', async () => {
    const onNavigate = vi.fn();
    render(<Sidebar activeCenter="sales" activePage="sales-data" centers={reservedCenters} permissions={adminPermissions} user={{ id: 'U-FAVORITES', name: '验收用户', role: '系统管理员', roleId: 'system_admin' }} onNavigate={onNavigate} />);
    fireEvent.click(screen.getByRole('button', { name: '常用' }));
    expect(screen.getByText('右键点击下方列表里的页面即可收藏入常用')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '加入常用页面' })).not.toBeInTheDocument();
    const page = screen.getByRole('link', { name: '货品中心' });
    fireEvent.contextMenu(page, { clientX: 100, clientY: 200 });
    const menu = await screen.findByRole('menu');
    expect(menu).toHaveAccessibleName(/页面操作/);
    expect(within(menu).getByRole('menuitem', { name: '收藏' })).toHaveClass('ds-button');
    expect(within(menu).getByRole('menuitem', { name: '收藏' }).querySelector('[data-ds-icon="Star"]')).toHaveAttribute('data-ds-icon-weight', 'bold');
    fireEvent.click(within(menu).getByRole('menuitem', { name: '收藏' }));
    expect(onNavigate).not.toHaveBeenCalled();
    expect(JSON.parse(sidebarPreferenceStorage.get('cogentia.navigation.v1:U-FAVORITES') ?? '{}').pinned).toEqual(['goods:sales-units']);
    fireEvent.keyDown(page, { key: 'F10', shiftKey: true });
    fireEvent.click(screen.getByRole('menuitem', { name: '取消收藏' }));
    expect(JSON.parse(sidebarPreferenceStorage.get('cogentia.navigation.v1:U-FAVORITES') ?? '{}').pinned).toEqual([]);
  });

  it('closes the contextual favorite action when account access changes', async () => {
    const props = { centers: reservedCenters, permissions: ['dashboard.view'], user: { id: 'U-FIRST', name: '甲', role: '经营用户', roleId: 'operator' } };
    const { rerender } = render(<Sidebar {...props} />);
    fireEvent.contextMenu(screen.getByRole('link', { name: '经营工作台' }));
    expect(screen.getByRole('menuitem', { name: '收藏' })).toBeInTheDocument();
    rerender(<Sidebar {...props} permissions={['content.view']} user={{ ...props.user, id: 'U-SECOND' }} />);
    expect(screen.getByRole('menuitem', { name: '收藏' })).toBeDisabled();
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 200)); });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('hides role management when the role has an empty page scope', () => {
    render(
      <Sidebar
        centers={reservedCenters}
        permissions={['system.view', 'role.manage']}
        user={{ name: '王钧宇', role: '系统管理员', roleId: 'system_admin', visiblePages: [] }}
      />
    );

    expect(screen.queryByRole('link', { name: '系统管理' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '展开系统管理页面' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '用户列表' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '角色管理' })).not.toBeInTheDocument();
  });

  it('keeps personal account out of the system administration sidebar', () => {
    render(
      <Sidebar
        centers={reservedCenters}
        permissions={['system.view']}
        resolveHref={(path) => `/cogentia${path}`}
        user={{ name: '王钧宇', role: '系统管理员', roleId: 'system_admin' }}
      />
    );

    expect(screen.getByRole('button', { name: '系统管理' })).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(screen.getByRole('button', { name: '系统管理' }));
    const nav = screen.getByRole('navigation', { name: '主导航' });
    expect(within(nav).queryByRole('link', { name: '个人账户' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: '个人账户' })).toHaveAttribute('href', '/cogentia/account/me');
  });

  it('keeps legacy store visibility keys compatible after moving the page to sales', () => {
    render(
      <Sidebar
        centers={reservedCenters}
        permissions={['sales.view']}
        user={{ name: '店铺查看员', role: '销售', visiblePages: ['inventory.sales-shops'] }}
      />
    );

    expect(screen.getByRole('link', { name: '销售运营中心' })).toHaveAttribute('href', '/sales/shops');
  });

  it('keeps legacy sales-data visibility compatible with the unified outbound dashboard', () => {
    render(
      <Sidebar
        centers={reservedCenters}
        permissions={['salesData.view', 'salesData.import']}
        user={{ name: '销售数据导入员', role: '销售助理', visiblePages: ['sales.sales-data-import'] }}
      />
    );

    expect(screen.getByRole('link', { name: '销售运营中心' })).toHaveAttribute('href', '/sales/volume');
  });

  it('keeps legacy inventory outbound page assignments compatible after moving volume to sales', () => {
    render(
      <Sidebar
        centers={reservedCenters}
        permissions={['outbound.view']}
        user={{ name: '历史出库查看员', role: '供应链', visiblePages: ['inventory.outbound-dashboard'] }}
      />
    );

    expect(screen.getByRole('link', { name: '销售运营中心' })).toHaveAttribute('href', '/sales/volume');
    expect(screen.queryByRole('link', { name: '库存中心' })).not.toBeInTheDocument();
  });

  it('does not repeat expanded navigation labels with descriptive tooltips', () => {
    render(<Sidebar centers={reservedCenters} permissions={adminPermissions} user={{ name: '王钧宇', role: '系统管理员', roleId: 'system_admin' }} />);
    const link = screen.getByRole('link', { name: '货品中心' });
    fireEvent.mouseEnter(link);
    fireEvent.focus(link);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    expect(link).not.toHaveAttribute('aria-describedby');
  });

  it('portals collapsed navigation labels outside the scroll container', () => {
    const { container } = render(
      <Sidebar
        collapsed
        centers={reservedCenters}
        permissions={adminPermissions}
        user={{ name: '王钧宇', role: '系统管理员', roleId: 'system_admin' }}
      />
    );

    const productLink = screen.getByRole('link', { name: '货品中心' });
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

    fireEvent.mouseEnter(productLink);
    const tooltip = screen.getByRole('tooltip');
    expect(tooltip).toHaveTextContent('货品中心');
    expect(tooltip).toHaveClass('ds-nav__tooltip--visible');
    expect(document.body).toContainElement(tooltip);
    expect(container.querySelector('.ds-nav')).not.toContainElement(tooltip);

    fireEvent.mouseLeave(productLink);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('uses a multi-page center as a disclosure while its child links retain in-app navigation', () => {
    const onNavigate = vi.fn();
    const props = {
      centers: reservedCenters,
      permissions: adminPermissions,
      user: { name: '王钧宇', role: '系统管理员' },
      onNavigate
    } satisfies SidebarProps & { onNavigate: (href: string) => void };

    render(<Sidebar {...props} />);

    const systemCenter = screen.getByRole('button', { name: '系统管理' });
    fireEvent.click(systemCenter);

    expect(onNavigate).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '折叠系统管理页面' })).toHaveAttribute('aria-expanded', 'true');

    const userListLink = screen.getByRole('link', { name: '用户列表' });
    const userListEvent = new MouseEvent('click', { bubbles: true, cancelable: true });
    const userListAllowed = userListLink.dispatchEvent(userListEvent);

    expect(screen.queryByRole('link', { name: '权限矩阵' })).not.toBeInTheDocument();
    expect(userListAllowed).toBe(false);
    expect(userListEvent.defaultPrevented).toBe(true);
    expect(onNavigate).toHaveBeenCalledWith('/system/users');
  });

  it('expands a multi-page center without jumping to its first child', () => {
    const onNavigate = vi.fn();

    render(
      <Sidebar
        activeCenter="product"
        activePage="products"
        centers={reservedCenters}
        onNavigate={onNavigate}
        permissions={adminPermissions}
        user={{ name: '王钧宇', role: '系统管理员', roleId: 'system_admin' }}
      />
    );

    const expandButton = screen.getByRole('button', { name: '展开销售运营中心页面' });
    expect(expandButton).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(screen.getByRole('button', { name: '销售运营中心' }));

    expect(expandButton).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('link', { name: '销售数据' })).toBeInTheDocument();
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it('toggles labeled page groups independently and expands the collapsed rail without navigating', () => {
    const onNavigate = vi.fn();
    const centers = [
      {
        id: 'sales',
        label: '销售运营中心',
        pages: [
          { id: 'analysis-overview', label: '销售分析', groupLabel: '分析', href: '/sales/analysis', permission: 'sales.view', releaseStatus: 'released' },
          { id: 'analysis-trends', label: '销售趋势', groupLabel: '分析', href: '/sales/trends', permission: 'sales.view', releaseStatus: 'released' },
          { id: 'refunds', label: '退款处理', groupLabel: '处理', href: '/sales/refunds', permission: 'sales.view', releaseStatus: 'released' },
          { id: 'shops', label: '店铺配置', groupLabel: '配置', href: '/sales/shops', permission: 'sales.view', releaseStatus: 'released' }
        ]
      }
    ] satisfies NavCenter[];
    const props = {
      centers,
      onNavigate,
      permissions: ['sales.view'],
      user: { name: '销售主管', role: '销售主管' }
    } satisfies SidebarProps & { onNavigate: (href: string) => void };
    const { rerender } = render(<Sidebar {...props} variant="mobile" />);

    const salesCenter = screen.getByRole('button', { name: '销售运营中心' });
    fireEvent.click(salesCenter);

    expect(salesCenter).toHaveAttribute('aria-expanded', 'true');
    expect(onNavigate).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '分析' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('link', { name: '销售分析' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '退款处理' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '分析' }));

    expect(screen.getByRole('button', { name: '分析' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('link', { name: '销售分析' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: '退款处理' })).toBeInTheDocument();
    expect(onNavigate).not.toHaveBeenCalled();

    const onToggleCollapsed = vi.fn();
    rerender(<Sidebar {...props} collapsed onToggleCollapsed={onToggleCollapsed} variant="desktop" />);

    const collapsedCenter = screen.getByRole('button', { name: '销售运营中心' });
    expect(collapsedCenter).toHaveAttribute('title', '销售运营中心');
    fireEvent.click(collapsedCenter);
    expect(onToggleCollapsed).toHaveBeenCalledOnce();
    expect(onNavigate).not.toHaveBeenCalled();

    rerender(<Sidebar {...props} onToggleCollapsed={onToggleCollapsed} variant="desktop" />);
    expect(screen.getByRole('button', { name: '销售运营中心' })).toHaveAttribute('aria-expanded', 'true');

    rerender(<Sidebar {...props} collapsed variant="desktop" />);
    expect(screen.getByRole('button', { name: '销售运营中心' })).toBeDisabled();
  });

  it('shows product and goods centers only to roles that can open them', () => {
    const { rerender } = render(
      <Sidebar
        centers={reservedCenters}
        permissions={['product.view']}
        user={{ name: '蔡燕', role: '产品经理', roleId: 'product_manager' }}
      />
    );

    expect(screen.getByRole('link', { name: '产品中心' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '产品中心' })).not.toHaveAttribute('aria-disabled');
    expect(screen.queryByRole('link', { name: '货品中心' })).not.toBeInTheDocument();

    rerender(
      <Sidebar
        centers={reservedCenters}
        permissions={['salesUnit.view']}
        user={{ name: '供应链', role: '供应链经理', roleId: 'supply_chain' }}
      />
    );

    expect(screen.queryByRole('link', { name: '产品中心' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: '货品中心' })).not.toHaveAttribute('aria-disabled');
  });

  it('exposes keyboard resizing for the expanded sidebar', () => {
    const onResize = vi.fn();
    const props = {
      centers: reservedCenters,
      permissions: adminPermissions,
      user: { name: '王钧宇', role: '系统管理员' },
      width: 220,
      minWidth: 184,
      maxWidth: 304,
      onResize
    } satisfies SidebarProps & {
      width: number;
      minWidth: number;
      maxWidth: number;
      onResize: (width: number) => void;
    };

    render(<Sidebar {...props} />);

    const resizer = screen.getByRole('separator', { name: '调整侧边栏宽度' });
    fireEvent.keyDown(resizer, { key: 'ArrowLeft' });
    expect(onResize).toHaveBeenLastCalledWith(208);

    fireEvent.keyDown(resizer, { key: 'Home' });
    expect(onResize).toHaveBeenLastCalledWith(184);
  });

  it('keeps keyboard resizing clamped at the minimum instead of collapsing', () => {
    const onResize = vi.fn();
    const onToggleCollapsed = vi.fn();

    render(
      <Sidebar
        centers={reservedCenters}
        maxWidth={304}
        minWidth={248}
        onResize={onResize}
        onToggleCollapsed={onToggleCollapsed}
        permissions={adminPermissions}
        user={{ name: '王钧宇', role: '系统管理员', roleId: 'system_admin' }}
        width={248}
      />
    );

    fireEvent.keyDown(screen.getByRole('separator', { name: '调整侧边栏宽度' }), { key: 'ArrowLeft' });

    expect(onResize).toHaveBeenCalledWith(248);
    expect(onToggleCollapsed).not.toHaveBeenCalled();
  });

  it('collapses once and stops resizing when a drag crosses below the minimum width', () => {
    const onResize = vi.fn();
    const onToggleCollapsed = vi.fn();
    const props = {
      centers: reservedCenters,
      permissions: adminPermissions,
      user: { name: '王钧宇', role: '系统管理员' },
      width: 248,
      minWidth: 248,
      maxWidth: 304,
      onResize,
      onToggleCollapsed
    } satisfies SidebarProps & {
      width: number;
      minWidth: number;
      maxWidth: number;
      onResize: (width: number) => void;
      onToggleCollapsed: () => void;
    };

    render(<Sidebar {...props} />);
    const resizer = screen.getByRole('separator', { name: '调整侧边栏宽度' });

    function dispatchPointer(target: EventTarget, type: string, clientX: number) {
      const event = new Event(type, { bubbles: true, cancelable: true }) as PointerEvent;
      Object.defineProperty(event, 'button', { value: 0 });
      Object.defineProperty(event, 'clientX', { value: clientX });
      Object.defineProperty(event, 'isPrimary', { value: true });
      Object.defineProperty(event, 'pointerId', { value: 1 });
      target.dispatchEvent(event);
    }

    dispatchPointer(resizer, 'pointerdown', 320);
    dispatchPointer(resizer, 'pointermove', 260);
    dispatchPointer(resizer, 'pointermove', 240);

    expect(onToggleCollapsed).toHaveBeenCalledTimes(1);
    expect(onResize).not.toHaveBeenCalled();
  });

  it('captures pointer resizing, previews with rAF, and commits width once on release', () => {
    const onResize = vi.fn();
    const requestAnimationFrameSpy = vi.spyOn(window, 'requestAnimationFrame');
    const cancelAnimationFrameSpy = vi.spyOn(window, 'cancelAnimationFrame');
    const pendingFrames: FrameRequestCallback[] = [];
    requestAnimationFrameSpy.mockImplementation((callback: FrameRequestCallback) => {
      pendingFrames[0] = callback;
      return 11;
    });
    cancelAnimationFrameSpy.mockImplementation(() => {
      pendingFrames.length = 0;
    });

    const { container } = render(
      <div className="ds-app-shell">
        <Sidebar
          centers={reservedCenters}
          maxWidth={304}
          minWidth={248}
          onResize={onResize}
          permissions={adminPermissions}
          user={{ name: '王钧宇', role: '系统管理员', roleId: 'system_admin' }}
          width={248}
        />
      </div>
    );
    const shell = container.querySelector('.ds-app-shell') as HTMLElement;
    const sidebar = container.querySelector('.ds-sidebar') as HTMLElement;
    const resizer = screen.getByRole('separator', { name: '调整侧边栏宽度' });
    const setPointerCapture = vi.fn();
    const releasePointerCapture = vi.fn();
    Object.defineProperty(resizer, 'setPointerCapture', { configurable: true, value: setPointerCapture });
    Object.defineProperty(resizer, 'releasePointerCapture', { configurable: true, value: releasePointerCapture });

    function dispatchPointer(target: EventTarget, type: string, clientX: number) {
      const event = new Event(type, { bubbles: true, cancelable: true }) as PointerEvent;
      Object.defineProperty(event, 'button', { value: 0 });
      Object.defineProperty(event, 'clientX', { value: clientX });
      Object.defineProperty(event, 'isPrimary', { value: true });
      Object.defineProperty(event, 'pointerId', { value: 7 });
      target.dispatchEvent(event);
    }

    dispatchPointer(resizer, 'pointerdown', 320);
    expect(setPointerCapture).toHaveBeenCalledWith(7);
    expect(document.body.style.userSelect).toBe('none');
    expect(sidebar).toHaveAttribute('data-resizing', 'true');
    expect(shell).toHaveAttribute('data-sidebar-resizing', 'true');

    dispatchPointer(resizer, 'pointermove', 350);
    expect(onResize).not.toHaveBeenCalled();
    const frame = pendingFrames[0];
    expect(frame).toBeDefined();
    if (!frame) {
      throw new Error('resize preview frame was not scheduled');
    }
    frame(0);
    expect(sidebar.style.getPropertyValue('--sidebar-width')).toBe('278px');
    expect(shell.style.getPropertyValue('--sidebar-width')).toBe('278px');

    dispatchPointer(resizer, 'pointermove', 360);
    expect(onResize).not.toHaveBeenCalled();
    dispatchPointer(resizer, 'pointerup', 360);

    expect(onResize).toHaveBeenCalledTimes(1);
    expect(onResize).toHaveBeenCalledWith(288);
    expect(releasePointerCapture).toHaveBeenCalledWith(7);
    expect(document.body.style.userSelect).toBe('');
    expect(sidebar).not.toHaveAttribute('data-resizing');
    expect(shell).not.toHaveAttribute('data-sidebar-resizing');
    expect(sidebar.style.getPropertyValue('--sidebar-width')).toBe('288px');
    expect(shell.style.getPropertyValue('--sidebar-width')).toBe('288px');

    requestAnimationFrameSpy.mockRestore();
    cancelAnimationFrameSpy.mockRestore();
  });

  it('cleans transient resize state when unmounted during a drag', () => {
    const onResize = vi.fn();
    const { container, unmount } = render(
      <div className="ds-app-shell">
        <Sidebar
          centers={reservedCenters}
          maxWidth={304}
          minWidth={248}
          onResize={onResize}
          permissions={adminPermissions}
          user={{ name: '王钧宇', role: '系统管理员', roleId: 'system_admin' }}
          width={248}
        />
      </div>
    );
    const shell = container.querySelector('.ds-app-shell') as HTMLElement;
    const sidebar = container.querySelector('.ds-sidebar') as HTMLElement;
    const resizer = screen.getByRole('separator', { name: '调整侧边栏宽度' });
    const setPointerCapture = vi.fn();
    const releasePointerCapture = vi.fn();
    Object.defineProperty(resizer, 'setPointerCapture', { configurable: true, value: setPointerCapture });
    Object.defineProperty(resizer, 'releasePointerCapture', { configurable: true, value: releasePointerCapture });

    const event = new Event('pointerdown', { bubbles: true, cancelable: true }) as PointerEvent;
    Object.defineProperty(event, 'button', { value: 0 });
    Object.defineProperty(event, 'clientX', { value: 320 });
    Object.defineProperty(event, 'isPrimary', { value: true });
    Object.defineProperty(event, 'pointerId', { value: 10 });
    resizer.dispatchEvent(event);

    expect(document.body.style.cursor).toBe('col-resize');
    expect(document.body.style.userSelect).toBe('none');
    expect(sidebar).toHaveAttribute('data-resizing', 'true');
    expect(shell).toHaveAttribute('data-sidebar-resizing', 'true');

    unmount();

    expect(releasePointerCapture).toHaveBeenCalledWith(10);
    expect(onResize).not.toHaveBeenCalled();
    expect(document.body.style.cursor).toBe('');
    expect(document.body.style.userSelect).toBe('');
    expect(shell).not.toHaveAttribute('data-sidebar-resizing');
  });

  it('ignores non-primary resize pointer starts without touching body interaction styles', () => {
    const onResize = vi.fn();
    const { container } = render(
      <div className="ds-app-shell">
        <Sidebar
          centers={reservedCenters}
          maxWidth={304}
          minWidth={248}
          onResize={onResize}
          permissions={adminPermissions}
          user={{ name: '王钧宇', role: '系统管理员', roleId: 'system_admin' }}
          width={248}
        />
      </div>
    );
    const sidebar = container.querySelector('.ds-sidebar') as HTMLElement;
    const resizer = screen.getByRole('separator', { name: '调整侧边栏宽度' });
    const setPointerCapture = vi.fn();
    Object.defineProperty(resizer, 'setPointerCapture', { configurable: true, value: setPointerCapture });

    function dispatchPointerDown(button: number, isPrimary: boolean) {
      const event = new Event('pointerdown', { bubbles: true, cancelable: true }) as PointerEvent;
      Object.defineProperty(event, 'button', { value: button });
      Object.defineProperty(event, 'clientX', { value: 320 });
      Object.defineProperty(event, 'isPrimary', { value: isPrimary });
      Object.defineProperty(event, 'pointerId', { value: 8 });
      resizer.dispatchEvent(event);
    }

    dispatchPointerDown(2, true);
    dispatchPointerDown(0, false);

    expect(setPointerCapture).not.toHaveBeenCalled();
    expect(document.body.style.cursor).toBe('');
    expect(document.body.style.userSelect).toBe('');
    expect(sidebar).not.toHaveAttribute('data-resizing');
    expect(onResize).not.toHaveBeenCalled();
  });

  it('rolls back preview width when resize is cancelled', () => {
    const onResize = vi.fn();
    const requestAnimationFrameSpy = vi.spyOn(window, 'requestAnimationFrame');
    const cancelAnimationFrameSpy = vi.spyOn(window, 'cancelAnimationFrame');
    const pendingFrames: FrameRequestCallback[] = [];
    requestAnimationFrameSpy.mockImplementation((callback: FrameRequestCallback) => {
      pendingFrames[0] = callback;
      return 12;
    });
    cancelAnimationFrameSpy.mockImplementation(() => {
      pendingFrames.length = 0;
    });

    const { container } = render(
      <div className="ds-app-shell">
        <Sidebar
          centers={reservedCenters}
          maxWidth={304}
          minWidth={248}
          onResize={onResize}
          permissions={adminPermissions}
          user={{ name: '王钧宇', role: '系统管理员', roleId: 'system_admin' }}
          width={248}
        />
      </div>
    );
    const shell = container.querySelector('.ds-app-shell') as HTMLElement;
    const sidebar = container.querySelector('.ds-sidebar') as HTMLElement;
    const resizer = screen.getByRole('separator', { name: '调整侧边栏宽度' });

    function dispatchPointer(target: EventTarget, type: string, clientX: number) {
      const event = new Event(type, { bubbles: true, cancelable: true }) as PointerEvent;
      Object.defineProperty(event, 'button', { value: 0 });
      Object.defineProperty(event, 'clientX', { value: clientX });
      Object.defineProperty(event, 'isPrimary', { value: true });
      Object.defineProperty(event, 'pointerId', { value: 9 });
      target.dispatchEvent(event);
    }

    dispatchPointer(resizer, 'pointerdown', 320);
    dispatchPointer(resizer, 'pointermove', 350);
    const frame = pendingFrames[0];
    expect(frame).toBeDefined();
    if (!frame) {
      throw new Error('resize preview frame was not scheduled');
    }
    frame(0);
    expect(sidebar.style.getPropertyValue('--sidebar-width')).toBe('278px');
    expect(shell.style.getPropertyValue('--sidebar-width')).toBe('278px');

    dispatchPointer(resizer, 'pointermove', 360);
    dispatchPointer(resizer, 'pointercancel', 360);

    expect(cancelAnimationFrameSpy).toHaveBeenCalledWith(12);
    expect(onResize).not.toHaveBeenCalled();
    expect(sidebar.style.getPropertyValue('--sidebar-width')).toBe('248px');
    expect(shell.style.getPropertyValue('--sidebar-width')).toBe('248px');
    expect(document.body.style.userSelect).toBe('');
    expect(sidebar).not.toHaveAttribute('data-resizing');

    requestAnimationFrameSpy.mockRestore();
    cancelAnimationFrameSpy.mockRestore();
  });

  it('keeps the brand fixed while the navigation owns transient scrollbar state', () => {
    vi.useFakeTimers();

    const { container } = render(
      <Sidebar
        centers={reservedCenters}
        permissions={adminPermissions}
        user={{ name: '王钧宇', role: '系统管理员', roleId: 'system_admin' }}
      />
    );

    const brand = container.querySelector('.ds-sidebar__brand');
    const nav = container.querySelector('.ds-nav');
    const account = container.querySelector('.ds-sidebar__account');
    expect(brand).toBeInTheDocument();
    expect(nav).toBeInTheDocument();
    expect(account).toBeInTheDocument();
    expect(brand?.nextElementSibling).toBe(nav);
    expect(nav?.nextElementSibling).toBe(account);
    expect(nav).not.toHaveClass('ds-nav--scrolling');

    fireEvent.scroll(nav as HTMLElement);
    expect(nav).toHaveClass('ds-nav--scrolling');

    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(nav).not.toHaveClass('ds-nav--scrolling');
    vi.useRealTimers();
  });
});
