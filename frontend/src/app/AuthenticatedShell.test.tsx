import { render, screen } from '@testing-library/react';
import { AuthenticatedShell } from './AuthenticatedShell';

describe('AuthenticatedShell', () => {
  it('keeps authenticated page content and global dialogs in one runtime shell', () => {
    render(
      <AuthenticatedShell
        dialogs={<div role="dialog">全局账号弹窗</div>}
        user={{ id: 'U-1', name: '王钧宇', roleId: 'system_admin', roleLabel: '系统管理员', permissions: [] }}
      >
        <main>业务页面</main>
      </AuthenticatedShell>
    );

    expect(screen.getByText('业务页面')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toHaveTextContent('全局账号弹窗');
  });
});
