import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PageHeader } from './Component';

describe('PageHeader permissions', () => {
  it('omits empty action chrome when the page has no actions', () => {
    const { container } = render(<PageHeader title="内容资料" />);
    expect(screen.getByRole('heading', { name: '内容资料' })).toBeVisible();
    expect(container.querySelector('.ds-page-header__actions')).not.toBeInTheDocument();
  });

  it('wraps header action icons in the shared centered icon slot', () => {
    render(
      <PageHeader
        primaryAction={{ key: 'import', label: '导入出库数据', icon: <svg data-testid="import-icon" />, onClick: vi.fn() }}
        secondaryActions={[{ key: 'refresh', label: '刷新数据', icon: <svg data-testid="refresh-icon" />, onClick: vi.fn() }]}
        title="销量数据"
      />
    );

    expect(screen.getByTestId('refresh-icon').parentElement).toHaveClass('ds-button__icon');
    expect(screen.getByTestId('import-icon').parentElement).toHaveClass('ds-button__icon');
  });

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

  it('renders one semantic lock icon for a locked page header', () => {
    const { container } = render(<PageHeader locked title="销售月度统计" />);

    expect(screen.getByTestId('status-badge')).toHaveTextContent('已锁定');
    expect(container.querySelectorAll('.ds-status-badge__icon')).toHaveLength(1);
  });
});
