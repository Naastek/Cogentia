import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ProfitWaterfall } from './Component';

describe('ProfitWaterfall', () => {
  it('explains chart loading before rendering the skeleton', () => {
    render(<ProfitWaterfall loading steps={[]} />);

    expect(screen.getByRole('region', { name: '正在加载利润瀑布' })).toBeInTheDocument();
    expect(screen.getByText('正在汇总收入、成本与费用归因。')).toBeInTheDocument();
  });
});
