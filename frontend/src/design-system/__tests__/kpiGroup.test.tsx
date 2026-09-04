import { render, screen } from '@testing-library/react';
import { KpiCard } from '../components/KpiCard/Component';
import { KpiGroup } from '../components/KpiGroup/Component';

describe('KpiGroup', () => {
  it('defaults to a flat adaptive group while preserving KpiCard content', () => {
    const { container } = render(
      <KpiGroup>
        <KpiCard format="money" sensitive title="净销售额" value={120} />
        <KpiCard error={{ message: '指标加载失败' }} title="退款金额" value={0} />
        <div data-testid="non-kpi">不应接管的内容</div>
      </KpiGroup>
    );

    const group = container.querySelector('.ds-kpi-group');
    expect(group).toHaveClass('ds-kpi-group--flat');
    expect(screen.getByText('净销售额')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('指标加载失败');
    expect(screen.getByTestId('non-kpi')).toBeInTheDocument();
  });

  it('allows callers to retain standalone card treatment', () => {
    const { container } = render(<KpiGroup variant="cards"><KpiCard title="出库量" value={15} /></KpiGroup>);

    expect(container.querySelector('.ds-kpi-group')).toHaveClass('ds-kpi-group--cards');
  });

  it('preserves business precision through shared numeric primitives without exposing missing or protected values', () => {
    const { container } = render(<KpiGroup>
      <KpiCard format="money" maximumFractionDigits={6} title="金额" value={1234.123456} />
      <KpiCard format="money" maximumFractionDigits={6} signed title="调整" value={0.123456} />
      <KpiCard format="money" maximumFractionDigits={6} signed title="无调整" value={0} />
      <KpiCard format="quantity" maximumFractionDigits={6} title="数量" value={12.123456} />
      <KpiCard format="money" maximumFractionDigits={6} title="缺失" value={null} />
      <KpiCard format="number" maximumFractionDigits={6} sensitive title="受保护" value={987654.123456} />
    </KpiGroup>);
    expect(screen.getByText('¥1,234.123456')).toBeInTheDocument();
    expect(screen.getByText('+¥0.123456')).toBeInTheDocument();
    expect(screen.getByText('¥0')).toBeInTheDocument();
    expect(screen.queryByText('+¥0')).not.toBeInTheDocument();
    expect(screen.getByText('12.123456')).toBeInTheDocument();
    expect(screen.getByText('—')).toBeInTheDocument();
    expect(screen.getByText('••••')).toBeInTheDocument();
    expect(container).not.toHaveTextContent('987,654');
  });
});
