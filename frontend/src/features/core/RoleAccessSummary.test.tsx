import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { RoleAccessSummary } from './RoleAccessSummary';

const props = { roleId: 'sales', status: '启用', permissions: [], visiblePages: null, catalog: [] };

describe('RoleAccessSummary progressive disclosure', () => {
  it('keeps authorization context expanded by default for role assignment', () => {
    render(<RoleAccessSummary {...props} />);
    expect(screen.getByRole('button', { name: '角色授权范围' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('用户继承此角色的授权；角色变更会影响所有绑定用户。')).toBeVisible();
  });

  it('allows read-only user details to expand the full authorization context on demand', () => {
    render(<RoleAccessSummary {...props} defaultOpen={false} />);
    const trigger = screen.getByRole('button', { name: '角色授权范围' });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('用户继承此角色的授权；角色变更会影响所有绑定用户。')).toBeVisible();
    expect(screen.getByText('已生效敏感字段：')).toBeVisible();
  });
});
