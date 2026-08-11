import { render, screen } from '@testing-library/react';
import { AppShell } from './Component';

describe('AppShell', () => {
  it('keeps one persistent application shell when a route page still provides legacy shell chrome', () => {
    render(
      <AppShell activeCenter="product" activePage="products" navModel={[]}>
        <AppShell activeCenter="product" activePage="products" navModel={[]}>
          <section>产品内容</section>
        </AppShell>
      </AppShell>
    );

    expect(screen.getAllByRole('main')).toHaveLength(1);
    expect(document.querySelectorAll('.ds-app-shell')).toHaveLength(1);
    expect(screen.getByText('产品内容')).toBeInTheDocument();
  });
});
