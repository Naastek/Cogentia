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

describe('UserOrganizationChart', () => {
  it('renders every user in the reporting hierarchy and selects a card', () => {
    const onSelectUser = vi.fn();
    render(<UserOrganizationChart onSelectUser={onSelectUser} users={users} />);
    expect(screen.getByText('未设置上级')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '查看用户 张总' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '查看用户 王专员' })).toBeInTheDocument();
    expect(screen.getByText('直属 1 人 · 全部 2 人')).toBeInTheDocument();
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
