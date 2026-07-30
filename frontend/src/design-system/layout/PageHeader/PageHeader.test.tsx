import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PageHeader } from './Component';

describe('PageHeader permissions', () => {
  it('keeps a denied primary action visible and explains why it is disabled', () => {
    render(
      <PageHeader
        primaryAction={{
          key: 'create',
          label: '新增产品',
          disabled: true,
          disabledReason: '当前账号只有查看权限，请联系系统管理员开通操作权限。',
          onClick: vi.fn()
        }}
        title="产品中心"
      />
    );

    expect(screen.getByRole('button', { name: '新增产品' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '新增产品' })).toHaveAttribute(
      'title',
      '当前账号只有查看权限，请联系系统管理员开通操作权限。'
    );
    expect(screen.getByRole('button', { name: '新增产品' })).toHaveAttribute(
      'aria-description',
      '当前账号只有查看权限，请联系系统管理员开通操作权限。'
    );
  });
});
