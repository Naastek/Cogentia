import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { Sidebar } from './Component';
import { reservedCenters } from './reservedCenters';
import type { NavCenter, SidebarProps } from './types';

const adminPermissions = [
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
  'monthClose.view'
];

describe('Sidebar', () => {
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
        user={{ name: '王钧宇', role: '系统管理员' }}
      />
    );

    expect(container.querySelectorAll('.ds-nav__stage-title')).toHaveLength(0);
    expect(Array.from(container.querySelectorAll('.ds-nav__label')).map((element) => element.textContent?.trim())).toEqual([
      '工作台',
      '产品中心',
      '商品中心',
      '销售运营中心',
      '库存与履约中心',
      '系统管理'
    ]);
    expect(screen.queryByText(/(?:1\.0|development|2\.0|3\.0|4\.0) 版本/)).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '数据开放与集成' })).not.toBeInTheDocument();
  });

  it('keeps the Cogentia logo and icon navigation available when collapsed', () => {
    const { container } = render(
      <Sidebar
        centers={reservedCenters}
        collapsed
        permissions={adminPermissions}
        user={{ name: '王钧宇', role: '系统管理员' }}
      />
    );

    expect(screen.getByRole('img', { name: 'Cogentia' })).toHaveClass('ds-sidebar__logo');
    expect(container.querySelector('.ds-sidebar__brand strong')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '展开侧边栏' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '产品中心' })).toHaveAttribute('title', '产品中心');
    expect(screen.getByRole('link', { name: '商品中心' })).toHaveAttribute('title', '商品中心');
  });

  it('uses the Cogentia logo beside the collapse control when expanded', () => {
    render(
      <Sidebar
        centers={reservedCenters}
        permissions={adminPermissions}
        user={{ name: '王钧宇', role: '系统管理员' }}
      />
    );

    expect(document.querySelector('.ds-sidebar__logo')).toBeInTheDocument();
    expect(screen.getByText('Cogentia')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '折叠侧边栏' })).toBeInTheDocument();
  });

  it('uses consistent custom navigation icons and library utility icons', () => {
    const { container } = render(
      <Sidebar
        centers={reservedCenters}
        onLogout={vi.fn()}
        onSwitchAccount={vi.fn()}
        permissions={adminPermissions}
        user={{ name: '王钧宇', role: '系统管理员' }}
      />
    );

    expect(container.querySelectorAll('.ds-nav__icon')).toHaveLength(6);
    expect(container.querySelectorAll('.ds-nav__icon.lucide')).toHaveLength(0);
    expect(container.querySelectorAll('.ds-sidebar__account-actions svg')).toHaveLength(3);
    expect(container.querySelectorAll('.ds-sidebar__account-actions svg.lucide')).toHaveLength(3);
    expect(screen.getByRole('button', { name: '退出登录' })).toHaveClass('ds-sidebar__account-button--logout');
  });

  it('keeps product and goods as separate single-entry centers', () => {
    const { container } = render(
      <Sidebar
        centers={reservedCenters}
        permissions={adminPermissions}
        user={{ name: '王钧宇', role: '系统管理员' }}
      />
    );

    expect(screen.getByRole('link', { name: '产品中心' })).toHaveAttribute('href', '/products');
    expect(screen.getByRole('link', { name: '商品中心' })).toHaveAttribute('href', '/sales-units');
    expect(screen.queryByRole('link', { name: /清单/ })).not.toBeInTheDocument();
    expect(container.querySelector('[data-center="product"] .ds-nav__pages')).not.toBeInTheDocument();
    expect(container.querySelector('[data-center="goods"] .ds-nav__pages')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '仓库SKU编码' })).not.toBeInTheDocument();
  });

  it('does not expose preview or reserved workbench pages in the primary navigation', () => {
    render(
      <Sidebar
        centers={reservedCenters}
        permissions={adminPermissions}
        user={{ name: '王钧宇', role: '系统管理员' }}
      />
    );

    expect(screen.getByRole('link', { name: '工作台' })).toHaveAttribute('href', '/workbench');
    expect(screen.queryByRole('button', { name: '展开工作台页面' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '预警中心' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '成本与利润' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '业绩与提成' })).not.toBeInTheDocument();
  });

  it('lets users manually collapse the active nested page group', () => {
    render(
      <Sidebar
        activeCenter="inventory"
        activePage="outbound-dashboard"
        centers={reservedCenters}
        permissions={adminPermissions}
        user={{ name: '王钧宇', role: '系统管理员' }}
      />
    );

    expect(screen.getByRole('link', { name: '出库销量看板' })).toHaveAttribute('aria-current', 'page');

    fireEvent.click(screen.getByRole('button', { name: '折叠库存与履约中心页面' }));

    expect(screen.queryByRole('link', { name: '出库销量看板' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '展开库存与履约中心页面' })).toHaveAttribute('aria-expanded', 'false');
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
          user={{ name: '王钧宇', role: '系统管理员' }}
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

    expect(screen.queryByRole('link', { name: '数据开放与集成' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '外部系统映射' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'API 密钥' })).not.toBeInTheDocument();
  });

  it('keeps store management and sales-data import ownership in sales operations', () => {
    const { rerender } = render(
      <Sidebar
        centers={reservedCenters}
        permissions={['inventory.view', 'inventory.manage']}
        user={{ name: '王钧宇', role: '系统管理员' }}
      />
    );

    expect(screen.getByRole('link', { name: '库存与履约中心' })).toHaveAttribute('href', '/inventory');
    expect(screen.getByRole('link', { name: '销售运营中心' })).toHaveAttribute('href', '/sales/shops');
    fireEvent.click(screen.getByRole('button', { name: '展开库存与履约中心页面' }));
    expect(screen.queryByRole('link', { name: '出库导入' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: '出库销量看板' })).toHaveAttribute('href', '/inventory/outbound/dashboard');
    expect(screen.queryByRole('link', { name: '店铺管理' })).not.toBeInTheDocument();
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

    expect(screen.getByRole('link', { name: '销售运营中心' })).toHaveAttribute('href', '/sales/dashboard');
    expect(screen.queryByRole('link', { name: '销售看板' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '店铺管理' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '数据导入' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '展开销售运营中心页面' }));
    expect(screen.getByRole('link', { name: '销售数据导入中心' })).toHaveAttribute('href', '/sales/data-import');
    expect(screen.getByRole('link', { name: '店铺管理' })).toHaveAttribute('href', '/sales/shops');
    expect(screen.queryByRole('link', { name: '业绩归属配置' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '业务来源配置' })).not.toBeInTheDocument();
  });

  it('does not apply page visibility filtering when visiblePages is null', () => {
    render(
      <Sidebar
        centers={reservedCenters}
        permissions={adminPermissions}
        user={{ name: '王钧宇', role: '系统管理员', visiblePages: null }}
      />
    );

    expect(screen.getByRole('link', { name: '工作台' })).toHaveAttribute('href', '/workbench');
    expect(screen.queryByRole('link', { name: '预警中心' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: '产品中心' })).toHaveAttribute('href', '/products');
  });

  it('filters pages by visiblePages and hides centers with no visible pages', () => {
    render(
      <Sidebar
        centers={reservedCenters}
        permissions={adminPermissions}
        user={{ name: '王钧宇', role: '系统管理员', visiblePages: ['workbench.workbench'] }}
      />
    );

    expect(screen.getByRole('link', { name: '工作台' })).toHaveAttribute('href', '/workbench');
    expect(screen.queryByRole('button', { name: '展开工作台页面' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '预警中心' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '产品中心' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '系统管理' })).not.toBeInTheDocument();
  });

  it('keeps the role management page visible for role managers', () => {
    render(
      <Sidebar
        centers={reservedCenters}
        permissions={['system.view', 'role.manage']}
        user={{ name: '王钧宇', role: '系统管理员', visiblePages: [] }}
      />
    );

    expect(screen.getByRole('link', { name: '系统管理' })).toHaveAttribute('href', '/system/roles');
    expect(screen.queryByRole('link', { name: '用户列表' })).not.toBeInTheDocument();
  });

  it('keeps personal account out of the system administration sidebar', () => {
    render(
      <Sidebar
        centers={reservedCenters}
        permissions={['system.view']}
        user={{ name: '王钧宇', role: '系统管理员' }}
      />
    );

    expect(screen.getByRole('link', { name: '系统管理' })).toHaveAttribute('href', '/system/users');
    fireEvent.click(screen.getByRole('button', { name: '展开系统管理页面' }));
    const nav = screen.getByRole('navigation', { name: '主导航' });
    expect(within(nav).queryByRole('link', { name: '个人账户' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: '个人账户' })).toHaveAttribute('href', '/account/me');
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

  it('portals nav tooltips outside the scroll container', () => {
    const { container } = render(
      <Sidebar
        centers={reservedCenters}
        permissions={adminPermissions}
        user={{ name: '王钧宇', role: '系统管理员' }}
      />
    );

    const productLink = screen.getByRole('link', { name: '产品中心' });
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

    fireEvent.mouseEnter(productLink);
    const tooltip = screen.getByRole('tooltip');
    expect(tooltip).toHaveClass('ds-nav__tooltip--visible');
    expect(document.body).toContainElement(tooltip);
    expect(container.querySelector('.ds-nav')).not.toContainElement(tooltip);

    fireEvent.mouseLeave(productLink);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('intercepts sidebar route links so authenticated navigation does not reload the app', () => {
    const onNavigate = vi.fn();
    const props = {
      centers: reservedCenters,
      permissions: adminPermissions,
      user: { name: '王钧宇', role: '系统管理员' },
      onNavigate
    } satisfies SidebarProps & { onNavigate: (href: string) => void };

    render(<Sidebar {...props} />);

    const systemLink = screen.getByRole('link', { name: '系统管理' });
    const systemEvent = new MouseEvent('click', { bubbles: true, cancelable: true });
    const systemAllowed = systemLink.dispatchEvent(systemEvent);

    expect(systemAllowed).toBe(false);
    expect(systemEvent.defaultPrevented).toBe(true);
    expect(onNavigate).toHaveBeenCalledWith('/system/users');

    fireEvent.click(screen.getByRole('button', { name: '展开系统管理页面' }));
    const userListLink = screen.getByRole('link', { name: '用户列表' });
    const userListEvent = new MouseEvent('click', { bubbles: true, cancelable: true });
    const userListAllowed = userListLink.dispatchEvent(userListEvent);

    expect(screen.queryByRole('link', { name: '权限矩阵' })).not.toBeInTheDocument();
    expect(userListAllowed).toBe(false);
    expect(userListEvent.defaultPrevented).toBe(true);
    expect(onNavigate).toHaveBeenCalledWith('/system/users');
  });

  it('shows product and goods centers according to their independent permissions', () => {
    const { rerender } = render(
      <Sidebar
        centers={reservedCenters}
        permissions={['product.view']}
        user={{ name: '蔡燕', role: '产品经理' }}
      />
    );

    expect(screen.getByRole('link', { name: '产品中心' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '商品中心' })).not.toBeInTheDocument();

    rerender(
      <Sidebar
        centers={reservedCenters}
        permissions={['salesUnit.view']}
        user={{ name: '供应链', role: '供应链经理' }}
      />
    );

    expect(screen.queryByRole('link', { name: '产品中心' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: '商品中心' })).toBeInTheDocument();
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
        user={{ name: '王钧宇', role: '系统管理员' }}
        width={248}
      />
    );

    fireEvent.keyDown(screen.getByRole('separator', { name: '调整侧边栏宽度' }), { key: 'ArrowLeft' });

    expect(onResize).toHaveBeenCalledWith(248);
    expect(onToggleCollapsed).not.toHaveBeenCalled();
  });

  it('expands a collapsed sidebar when the resize edge is dragged to the right', () => {
    const onResize = vi.fn();
    const onToggleCollapsed = vi.fn();

    render(
      <Sidebar
        centers={reservedCenters}
        collapsed
        maxWidth={304}
        minWidth={248}
        onResize={onResize}
        onToggleCollapsed={onToggleCollapsed}
        permissions={adminPermissions}
        user={{ name: '王钧宇', role: '系统管理员' }}
        width={64}
      />
    );

    const resizer = screen.getByRole('separator', { name: '调整侧边栏宽度' });
    const dispatchPointer = (type: string, clientX: number) => {
      const event = new Event(type, { bubbles: true, cancelable: true }) as PointerEvent;
      Object.defineProperty(event, 'button', { value: 0 });
      Object.defineProperty(event, 'clientX', { value: clientX });
      Object.defineProperty(event, 'isPrimary', { value: true });
      Object.defineProperty(event, 'pointerId', { value: 12 });
      resizer.dispatchEvent(event);
    };

    dispatchPointer('pointerdown', 72);
    dispatchPointer('pointermove', 88);
    dispatchPointer('pointerup', 88);

    expect(onToggleCollapsed).toHaveBeenCalledTimes(1);
    expect(onResize).toHaveBeenCalledWith(264);
  });

  it('restores the collapsed state when an expanding resize is cancelled', () => {
    const onResize = vi.fn();
    const onToggleCollapsed = vi.fn();

    render(
      <Sidebar
        centers={reservedCenters}
        collapsed
        onResize={onResize}
        onToggleCollapsed={onToggleCollapsed}
        permissions={adminPermissions}
        user={{ name: '王钧宇', role: '系统管理员' }}
        width={64}
      />
    );

    const resizer = screen.getByRole('separator', { name: '调整侧边栏宽度' });
    const dispatchPointer = (type: string, clientX: number) => {
      const event = new Event(type, { bubbles: true, cancelable: true }) as PointerEvent;
      Object.defineProperty(event, 'button', { value: 0 });
      Object.defineProperty(event, 'clientX', { value: clientX });
      Object.defineProperty(event, 'isPrimary', { value: true });
      Object.defineProperty(event, 'pointerId', { value: 13 });
      resizer.dispatchEvent(event);
    };

    dispatchPointer('pointerdown', 72);
    dispatchPointer('pointermove', 88);
    dispatchPointer('pointercancel', 88);

    expect(onToggleCollapsed).toHaveBeenCalledTimes(2);
    expect(onResize).not.toHaveBeenCalled();
  });

  it('returns to collapsed when an expanding drag crosses back below the minimum', () => {
    const onResize = vi.fn();
    const onToggleCollapsed = vi.fn();

    render(
      <Sidebar
        centers={reservedCenters}
        collapsed
        minWidth={248}
        onResize={onResize}
        onToggleCollapsed={onToggleCollapsed}
        permissions={adminPermissions}
        user={{ name: '王钧宇', role: '系统管理员' }}
        width={64}
      />
    );

    const resizer = screen.getByRole('separator', { name: '调整侧边栏宽度' });
    const dispatchPointer = (type: string, clientX: number) => {
      const event = new Event(type, { bubbles: true, cancelable: true }) as PointerEvent;
      Object.defineProperty(event, 'button', { value: 0 });
      Object.defineProperty(event, 'clientX', { value: clientX });
      Object.defineProperty(event, 'isPrimary', { value: true });
      Object.defineProperty(event, 'pointerId', { value: 14 });
      resizer.dispatchEvent(event);
    };

    dispatchPointer('pointerdown', 72);
    dispatchPointer('pointermove', 88);
    dispatchPointer('pointermove', 64);

    expect(onToggleCollapsed).toHaveBeenCalledTimes(2);
    expect(onResize).not.toHaveBeenCalled();
  });

  it('expands a collapsed sidebar from the keyboard with a valid width range', () => {
    const onResize = vi.fn();
    const onToggleCollapsed = vi.fn();

    render(
      <Sidebar
        centers={reservedCenters}
        collapsed
        maxWidth={304}
        minWidth={248}
        onResize={onResize}
        onToggleCollapsed={onToggleCollapsed}
        permissions={adminPermissions}
        user={{ name: '王钧宇', role: '系统管理员' }}
        width={64}
      />
    );

    const resizer = screen.getByRole('separator', { name: '调整侧边栏宽度' });
    expect(resizer).toHaveAttribute('aria-valuemin', '64');
    fireEvent.keyDown(resizer, { key: 'ArrowRight' });

    expect(onToggleCollapsed).toHaveBeenCalledTimes(1);
    expect(onResize).toHaveBeenCalledWith(260);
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
          user={{ name: '王钧宇', role: '系统管理员' }}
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
          user={{ name: '王钧宇', role: '系统管理员' }}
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
          user={{ name: '王钧宇', role: '系统管理员' }}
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
          user={{ name: '王钧宇', role: '系统管理员' }}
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
        user={{ name: '王钧宇', role: '系统管理员' }}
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
      vi.advanceTimersByTime(700);
    });
    expect(nav).not.toHaveClass('ds-nav--scrolling');
    vi.useRealTimers();
  });
});
