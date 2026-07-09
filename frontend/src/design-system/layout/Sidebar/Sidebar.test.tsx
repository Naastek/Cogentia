import { act, fireEvent, render, screen } from '@testing-library/react';
import { Sidebar } from './Component';
import { reservedCenters } from './reservedCenters';
import type { SidebarProps } from './types';

const adminPermissions = [
  'dashboard.view',
  'product.view',
  'salesUnit.view',
  'quote.view',
  'sales.view',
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
  it('groups the system admin navigation by development version in delivery order', () => {
    const { container } = render(
      <Sidebar
        centers={reservedCenters}
        permissions={adminPermissions}
        user={{ name: '王钧宇', role: '系统管理员' }}
      />
    );

    const orderedLabels = Array.from(container.querySelectorAll('.ds-nav__stage-title, .ds-nav__label')).map((element) =>
      element.textContent?.trim()
    );

    expect(orderedLabels).toEqual([
      '1.0 版本',
      '工作台',
      '产品中心',
      '商品中心',
      '销售运营中心',
      '运营与库存中心',
      '月结与校正',
      '系统管理',
      '3.0 版本',
      '数据开放与集成'
    ]);
  });

  it('hides the platform wordmark and keeps icon navigation available when collapsed', () => {
    const { container } = render(
      <Sidebar
        centers={reservedCenters}
        collapsed
        permissions={adminPermissions}
        user={{ name: '王钧宇', role: '系统管理员' }}
      />
    );

    expect(container.querySelector('.ds-sidebar__brand strong')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: '产品中心' })).toHaveAttribute('title', '产品中心');
    expect(screen.getByRole('link', { name: '商品中心' })).toHaveAttribute('title', '商品中心');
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

  it('collapses multi-page centers behind a right-side disclosure control', () => {
    render(
      <Sidebar
        centers={reservedCenters}
        permissions={adminPermissions}
        user={{ name: '王钧宇', role: '系统管理员' }}
      />
    );

    expect(screen.getByRole('link', { name: '工作台' })).toHaveAttribute('href', '/workbench');
    expect(screen.queryByRole('link', { name: '公司总览' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '预警中心' })).not.toBeInTheDocument();

    const expandWorkbench = screen.getByRole('button', { name: '展开工作台页面' });
    expect(expandWorkbench).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(expandWorkbench);
    expect(screen.getByRole('button', { name: '折叠工作台页面' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('link', { name: '公司总览' })).toHaveAttribute('href', '/workbench');
    expect(screen.getByRole('link', { name: '预警中心' })).toHaveAttribute('href', '/workbench/alerts');
    expect(screen.getByRole('link', { name: '成本与利润' })).toHaveAttribute('href', '/profit');
    expect(screen.getByRole('link', { name: '业绩与提成' })).toHaveAttribute('href', '/performance');

    fireEvent.click(screen.getByRole('button', { name: '折叠工作台页面' }));
    expect(screen.queryByRole('link', { name: '公司总览' })).not.toBeInTheDocument();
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

    fireEvent.click(screen.getByRole('button', { name: '折叠运营与库存中心页面' }));

    expect(screen.queryByRole('link', { name: '出库销量看板' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '展开运营与库存中心页面' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('keeps active multi-page centers expanded when their first page is active', () => {
    for (const center of reservedCenters.filter((item) => (item.pages?.length ?? 0) > 1)) {
      const { container, unmount } = render(
        <Sidebar
          activeCenter={center.id}
          activePage={center.pages?.[0]?.id}
          centers={reservedCenters}
          permissions={adminPermissions}
          user={{ name: '王钧宇', role: '系统管理员' }}
        />
      );
      const group = container.querySelector(`[data-center="${center.id}"]`);

      expect(screen.getByRole('button', { name: `折叠${center.label}页面` })).toHaveAttribute('aria-expanded', 'true');
      expect(group?.querySelector('.ds-nav__pages')).toBeInTheDocument();
      expect(group?.querySelector('.ds-nav__pages')).toHaveTextContent(center.pages?.[0]?.label ?? '');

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

  it('groups inventory operations pages and filters sales development pages separately', () => {
    const { rerender } = render(
      <Sidebar
        centers={reservedCenters}
        permissions={['inventory.view', 'inventory.manage']}
        user={{ name: '王钧宇', role: '系统管理员' }}
      />
    );

    expect(screen.getByRole('link', { name: '运营与库存中心' })).toHaveAttribute('href', '/inventory');
    fireEvent.click(screen.getByRole('button', { name: '展开运营与库存中心页面' }));
    expect(screen.getByRole('link', { name: '出库导入' })).toHaveAttribute('href', '/inventory/outbound/import');
    expect(screen.getByRole('link', { name: '出库销量看板' })).toHaveAttribute('href', '/inventory/outbound/dashboard');
    expect(screen.getByRole('link', { name: '店铺管理' })).toHaveAttribute('href', '/sales/shops');
    expect(screen.queryByRole('link', { name: '店铺 x SKU 销量' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'SKU 销量' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '产品出库数量' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '数据导入' })).not.toBeInTheDocument();

    rerender(
      <Sidebar
        centers={reservedCenters}
        permissions={['dashboard.view', 'sales.view', 'quote.view']}
        user={{ name: '销售助理', role: '销售助理' }}
      />
    );

    expect(screen.getByRole('link', { name: '销售运营中心' })).toHaveAttribute('href', '/sales/dashboard');
    expect(screen.queryByRole('link', { name: '销售看板' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '店铺管理' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '数据导入' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '展开销售运营中心页面' }));
    expect(screen.getByRole('link', { name: '业绩归属配置' })).toHaveAttribute('href', '/sources/attribution');
    expect(screen.getByRole('link', { name: '业务来源配置' })).toHaveAttribute('href', '/sources/business-source');
  });

  it('does not apply page visibility filtering when visiblePages is null', () => {
    render(
      <Sidebar
        centers={reservedCenters}
        permissions={adminPermissions}
        user={{ name: '王钧宇', role: '系统管理员', visiblePages: null }}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: '展开工作台页面' }));

    expect(screen.getByRole('link', { name: '公司总览' })).toHaveAttribute('href', '/workbench');
    expect(screen.getByRole('link', { name: '预警中心' })).toHaveAttribute('href', '/workbench/alerts');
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

    const myAccountLink = screen.getByRole('link', { name: '系统管理' });
    const myAccountEvent = new MouseEvent('click', { bubbles: true, cancelable: true });
    const myAccountAllowed = myAccountLink.dispatchEvent(myAccountEvent);

    expect(myAccountAllowed).toBe(false);
    expect(myAccountEvent.defaultPrevented).toBe(true);
    expect(onNavigate).toHaveBeenCalledWith('/account/me');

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

    function dispatchPointer(target: EventTarget, type: string, clientX: number) {
      const event = new Event(type, { bubbles: true, cancelable: true }) as PointerEvent;
      Object.defineProperty(event, 'clientX', { value: clientX });
      target.dispatchEvent(event);
    }

    dispatchPointer(screen.getByRole('separator', { name: '调整侧边栏宽度' }), 'pointerdown', 320);
    dispatchPointer(window, 'pointermove', 260);
    dispatchPointer(window, 'pointermove', 240);

    expect(onToggleCollapsed).toHaveBeenCalledTimes(1);
    expect(onResize).not.toHaveBeenCalled();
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
