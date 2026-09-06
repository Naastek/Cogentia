import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DataTable, StatusBadge } from '../..';

describe('StatusBadge contextual presentation', () => {
  it('gives each semantic state a decorative filled icon and keeps its business label', () => {
    const states = [
      ['active', '启用', 'Power'], ['success', '已完成', 'CheckCircle2'],
      ['pending', '待确认', 'Clock3'], ['warning', '还未配置', 'Settings'],
      ['danger', '异常', 'AlertCircle'], ['locked', '已锁定', 'LockKeyhole'],
      ['disabled', '已停用', 'Pause'], ['archived', '已归档', 'Archive']
    ];
    render(<>{states.map(([status, label]) => <StatusBadge key={status} status={status} label={label} />)}</>);
    screen.getAllByTestId('status-badge').forEach((badge, index) => {
      const [status, label, icon] = states[index];
      expect(badge).toHaveAttribute('data-status', status);
      expect(badge).toHaveAttribute('data-presentation', 'soft');
      expect(badge).toHaveTextContent(label);
      expect(badge.querySelector('svg')).toHaveAttribute('data-ds-icon', icon);
      expect(badge.querySelector('svg')).toHaveAttribute('data-ds-icon-weight', 'fill');
      expect(badge.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    });
  });

  it('uses inline status in built-in and custom table cells without leaking to the toolbar or detail content', () => {
    render(<>
      <StatusBadge status="success" label="详情状态" />
      <DataTable
        columns={[
          { key: 'status', title: '状态', type: 'status' },
          { key: 'custom', title: '自定义状态', render: () => <StatusBadge status="pending" label="自定义待确认" /> },
          { key: 'override', title: '显式样式', render: () => <StatusBadge status="locked" label="显式锁定" presentation="soft" /> }
        ]}
        rows={[{ id: '1', status: 'active', custom: '', override: '' }]}
        rowKey="id"
      />
    </>);
    const row = screen.getAllByRole('row')[1];
    const badges = within(row).getAllByTestId('status-badge');
    expect(badges.map((badge) => badge.dataset.presentation)).toEqual(['inline', 'inline', 'soft']);
    expect(screen.getByText('详情状态').closest('[data-presentation]')).toHaveAttribute('data-presentation', 'soft');
  });

  it('preserves click semantics, hints and icon opt-out', () => {
    const onClick = vi.fn();
    render(<StatusBadge status="pending" label="确认状态" hint="查看确认记录" onClick={onClick} presentation="inline" withIcon={false} />);
    const button = screen.getByRole('button', { name: '确认状态' });
    button.focus();
    expect(button).toHaveFocus();
    expect(button).toHaveAttribute('type', 'button');
    expect(button).toHaveAttribute('title', '查看确认记录');
    expect(button.querySelector('svg')).toBeNull();
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledOnce();
  });
});
