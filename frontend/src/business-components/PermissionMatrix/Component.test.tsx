import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PermissionMatrix } from './Component';

describe('PermissionMatrix', () => {
  it('renders grouped business capabilities as access-level dropdowns', () => {
    const onChange = vi.fn();
    render(
      <PermissionMatrix
        capabilities={[
          {
            id: 'productCost',
            group: '产品中心',
            label: '产品测算成本',
            description: '查看或维护产品测算成本。',
            levels: ['none', 'read', 'manage']
          },
          {
            id: 'salesAnalytics',
            group: '销售运营',
            label: '销售额与销量',
            description: '查看经营数据。',
            levels: ['none', 'read']
          }
        ]}
        onChange={onChange}
        profile={{ productCost: 'manage', salesAnalytics: 'read' }}
      />
    );

    expect(screen.getByRole('heading', { name: '产品中心' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '销售运营' })).toBeInTheDocument();
    const costSelect = screen.getByRole('combobox', { name: '产品测算成本权限' });
    expect(costSelect).toHaveTextContent('可操作');
    fireEvent.click(costSelect);
    fireEvent.click(screen.getByRole('option', { name: '只读' }));
    expect(onChange).toHaveBeenCalledWith('productCost', 'read');
    expect(screen.getByRole('combobox', { name: '销售额与销量权限' })).toHaveTextContent('只读');
  });

  it('disables dropdowns in read-only mode', () => {
    render(
      <PermissionMatrix
        capabilities={[
          {
            id: 'outbound',
            group: '库存与出库',
            label: '出库数据',
            description: '查看或导入出库数据。',
            levels: ['none', 'read', 'manage']
          }
        ]}
        profile={{ outbound: 'read' }}
        readonly
      />
    );
    expect(screen.getByRole('combobox', { name: '出库数据权限' })).toBeDisabled();
  });
});
