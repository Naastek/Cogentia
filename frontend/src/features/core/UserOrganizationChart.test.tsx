import { createEvent, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { AccountUserDto } from '../../api/services/users';
import { UserOrganizationChart } from './UserOrganizationChart';

const users: AccountUserDto[] = [
  { id: 'ceo', name: '张总', loginAccount: 'zhang', role: '总经理', status: '启用', managerUserId: null },
  { id: 'manager', name: '李经理', loginAccount: 'li', role: '经理', status: '启用', managerUserId: 'ceo' },
  { id: 'specialist', name: '王专员', loginAccount: 'wang', role: '专员', status: '停用', managerUserId: 'manager' },
  { id: 'unassigned', name: '陈专员', loginAccount: 'chen', role: '专员', status: '启用', managerUserId: null }
];

const multiBranchUsers: AccountUserDto[] = [
  ...users,
  { id: 'second-root', name: '刘总监', role: '总监', status: '启用', managerUserId: null },
  { id: 'second-manager', name: '赵经理', role: '经理', status: '启用', managerUserId: 'second-root' },
  { id: 'second-specialist', name: '孙专员', role: '专员', status: '启用', managerUserId: 'second-manager' }
];

function installElementFromPoint(value: Element | null) {
  const elementFromPoint = vi.fn(() => value);
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: elementFromPoint });
  return elementFromPoint;
}

function firePointer(target: Element, type: string, values: Record<string, number | string>) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  for (const [key, value] of Object.entries(values)) Object.defineProperty(event, key, { configurable: true, value });
  fireEvent(target, event);
}

describe('UserOrganizationChart', () => {
  it('renders every user in the reporting hierarchy and selects a card', () => {
    const onSelectUser = vi.fn();
    render(<UserOrganizationChart onSelectUser={onSelectUser} users={users} />);
    expect(screen.getByText('未设置上级')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '查看用户 张总' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '查看用户 王专员' })).toBeInTheDocument();
    expect(screen.queryByText(/直属 \d+ 人/)).not.toBeInTheDocument();
    expect(screen.queryByText('暂无下属')).not.toBeInTheDocument();
    expect(screen.queryByText('停用')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '查看用户 李经理' }));
    expect(onSelectUser).toHaveBeenCalledWith('manager');
  });

  it('preserves the search input focus and expands every matching report path', () => {
    render(<UserOrganizationChart onSelectUser={vi.fn()} users={multiBranchUsers} />);
    fireEvent.click(screen.getByRole('button', { name: /收起 李经理 的下属/ }));
    fireEvent.click(screen.getByRole('button', { name: /收起 赵经理 的下属/ }));
    expect(screen.queryByRole('button', { name: '查看用户 王专员' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '查看用户 孙专员' })).not.toBeInTheDocument();
    const search = screen.getByRole('searchbox', { name: '搜索组织架构用户' });
    search.focus();
    fireEvent.change(search, { target: { value: '专员' } });
    expect(search).toHaveFocus();
    expect(screen.getByRole('button', { name: '查看用户 王专员' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '查看用户 孙专员' })).toBeInTheDocument();
    expect(screen.getByText(/已定位 3 位匹配用户/)).toBeInTheDocument();
    const enter = createEvent.keyDown(search, { key: 'Enter', cancelable: true });
    fireEvent(search, enter);
    expect(enter.defaultPrevented).toBe(true);
    expect(screen.getByRole('button', { name: '查看用户 陈专员' })).toHaveFocus();
  });

  it('does not turn a card click into a canvas drag', () => {
    const onSelectUser = vi.fn();
    render(<UserOrganizationChart onSelectUser={onSelectUser} users={users} />);
    const card = screen.getByRole('button', { name: '查看用户 李经理' });
    fireEvent.pointerDown(card, { button: 0, clientX: 24, clientY: 24 });
    fireEvent.click(card);
    expect(onSelectUser).toHaveBeenCalledWith('manager');
  });

  it('keeps a single touch on a card available to its click action', () => {
    const onSelectUser = vi.fn();
    render(<UserOrganizationChart onSelectUser={onSelectUser} users={users} />);
    const viewport = screen.getByRole('region', { name: /用户组织架构图/ });
    const setPointerCapture = vi.fn();
    Object.defineProperty(viewport, 'setPointerCapture', { configurable: true, value: setPointerCapture });
    const card = screen.getByRole('button', { name: '查看用户 李经理' });
    firePointer(card, 'pointerdown', { clientX: 24, clientY: 24, pointerId: 1, pointerType: 'touch' });
    expect(setPointerCapture).not.toHaveBeenCalled();
    fireEvent.click(card);
    expect(onSelectUser).toHaveBeenCalledWith('manager');
  });

  it('exposes a focusable manager action only for users the parent permits', () => {
    const onManageUser = vi.fn();
    render(<UserOrganizationChart canManageUser={(id) => id === 'manager'} onManageUser={onManageUser} onSelectUser={vi.fn()} users={users} />);
    const action = screen.getByRole('button', { name: '调整 李经理 的直属上级' });
    action.focus();
    expect(action).toHaveFocus();
    fireEvent.click(action);
    expect(onManageUser).toHaveBeenCalledWith('manager');
    expect(screen.queryByRole('button', { name: '调整 张总 的直属上级' })).not.toBeInTheDocument();
  });

  it('requests a valid drag-to-manager change and rejects the original manager or a descendant', () => {
    const onMoveUser = vi.fn();
    render(<UserOrganizationChart canManageUser={() => true} onMoveUser={onMoveUser} onSelectUser={vi.fn()} users={users} />);
    const specialist = screen.getByRole('button', { name: '查看用户 王专员' });
    const managerNode = screen.getByRole('button', { name: '查看用户 李经理' }).closest('article')!;
    const ceoNode = screen.getByRole('button', { name: '查看用户 张总' }).closest('article')!;
    const elementFromPoint = installElementFromPoint(managerNode);
    firePointer(specialist, 'pointerdown', { button: 0, clientX: 10, clientY: 10, pointerId: 1, pointerType: 'mouse' });
    firePointer(specialist, 'pointermove', { clientX: 24, clientY: 24, pointerId: 1, pointerType: 'mouse' });
    firePointer(specialist, 'pointerup', { clientX: 24, clientY: 24, pointerId: 1, pointerType: 'mouse' });
    expect(onMoveUser).not.toHaveBeenCalled();

    elementFromPoint.mockImplementation(() => ceoNode);
    firePointer(specialist, 'pointerdown', { button: 0, clientX: 10, clientY: 10, pointerId: 2, pointerType: 'mouse' });
    firePointer(specialist, 'pointermove', { clientX: 24, clientY: 24, pointerId: 2, pointerType: 'mouse' });
    firePointer(specialist, 'pointerup', { clientX: 24, clientY: 24, pointerId: 2, pointerType: 'mouse' });
    expect(onMoveUser).toHaveBeenCalledWith('specialist', 'ceo');

    const manager = screen.getByRole('button', { name: '查看用户 李经理' });
    const specialistNode = specialist.closest('article')!;
    elementFromPoint.mockImplementation(() => specialistNode);
    firePointer(manager, 'pointerdown', { button: 0, clientX: 10, clientY: 10, pointerId: 3, pointerType: 'mouse' });
    firePointer(manager, 'pointermove', { clientX: 24, clientY: 24, pointerId: 3, pointerType: 'mouse' });
    firePointer(manager, 'pointerup', { clientX: 24, clientY: 24, pointerId: 3, pointerType: 'mouse' });
    expect(onMoveUser).toHaveBeenCalledTimes(1);
  });

  it('does not request a relationship change when a card drag is cancelled', () => {
    const onMoveUser = vi.fn();
    render(<UserOrganizationChart canManageUser={() => true} onMoveUser={onMoveUser} onSelectUser={vi.fn()} users={users} />);
    const specialist = screen.getByRole('button', { name: '查看用户 王专员' });
    const ceoNode = screen.getByRole('button', { name: '查看用户 张总' }).closest('article')!;
    installElementFromPoint(ceoNode);
    firePointer(specialist, 'pointerdown', { button: 0, clientX: 10, clientY: 10, pointerId: 1, pointerType: 'mouse' });
    firePointer(specialist, 'pointermove', { clientX: 24, clientY: 24, pointerId: 1, pointerType: 'mouse' });
    firePointer(specialist, 'pointercancel', { clientX: 24, clientY: 24, pointerId: 1, pointerType: 'mouse' });
    expect(onMoveUser).not.toHaveBeenCalled();
  });

  it('keeps chart navigation focused in the viewport and prevents page wheel zoom', () => {
    render(<UserOrganizationChart onSelectUser={vi.fn()} users={users} />);
    const viewport = screen.getByRole('region', { name: /用户组织架构图/ });
    const canvas = viewport.querySelector('.user-organization-chart__canvas') as HTMLDivElement;
    vi.spyOn(viewport, 'getBoundingClientRect').mockReturnValue({ bottom: 200, height: 200, left: 0, right: 300, toJSON: () => ({}), top: 0, width: 300, x: 0, y: 0 });
    viewport.focus();
    expect(viewport).toHaveFocus();
    const key = createEvent.keyDown(viewport, { key: 'ArrowRight', cancelable: true });
    fireEvent(viewport, key);
    expect(key.defaultPrevented).toBe(true);
    expect(canvas.style.transform).toContain('translate(-32px, 0px)');

    const wheel = createEvent.wheel(viewport, { clientX: 150, clientY: 100, ctrlKey: true, deltaY: -120, cancelable: true });
    fireEvent(viewport, wheel);
    expect(wheel.defaultPrevented).toBe(true);
    expect(canvas.style.transform).toContain('scale(1.271)');
  });

  it('pans the canvas when dragging blank viewport space', () => {
    render(<UserOrganizationChart onSelectUser={vi.fn()} users={users} />);
    const viewport = screen.getByRole('region', { name: /用户组织架构图/ });
    const canvas = viewport.querySelector('.user-organization-chart__canvas') as HTMLDivElement;
    firePointer(viewport, 'pointerdown', { button: 0, clientX: 40, clientY: 40, pointerId: 7, pointerType: 'mouse' });
    firePointer(viewport, 'pointermove', { clientX: 76, clientY: 58, pointerId: 7, pointerType: 'mouse' });
    firePointer(viewport, 'pointerup', { clientX: 76, clientY: 58, pointerId: 7, pointerType: 'mouse' });
    expect(canvas.style.transform).toContain('translate(36px, 18px)');
  });

  it('zooms the chart from a two-finger touch gesture', () => {
    render(<UserOrganizationChart onSelectUser={vi.fn()} users={users} />);
    const viewport = screen.getByRole('region', { name: /用户组织架构图/ });
    const canvas = viewport.querySelector('.user-organization-chart__canvas') as HTMLDivElement;
    vi.spyOn(viewport, 'getBoundingClientRect').mockReturnValue({ bottom: 220, height: 200, left: 100, right: 400, toJSON: () => ({}), top: 20, width: 300, x: 100, y: 20 });
    firePointer(viewport, 'pointerdown', { clientX: 120, clientY: 40, pointerId: 1, pointerType: 'touch' });
    firePointer(viewport, 'pointerdown', { clientX: 170, clientY: 40, pointerId: 2, pointerType: 'touch' });
    firePointer(viewport, 'pointermove', { clientX: 220, clientY: 40, pointerId: 2, pointerType: 'touch' });
    expect(canvas.style.transform).toContain('scale(1.5)');
  });

  it('keeps malformed circular relationships visible without recursive rendering', () => {
    render(<UserOrganizationChart onSelectUser={vi.fn()} users={[
      { id: 'a', name: '甲', role: '主管', status: '启用', managerUserId: 'b' },
      { id: 'b', name: '乙', role: '主管', status: '启用', managerUserId: 'a' }
    ]} />);
    expect(screen.getByText('关系异常')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '查看用户 甲' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '查看用户 乙' })).toBeInTheDocument();
  });
});
