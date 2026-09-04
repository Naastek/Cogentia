import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PermissionMatrix } from './Component';

describe('PermissionMatrix', () => {
  it('grants all reconciliation capabilities without touching other pages', () => {
    const onChange = vi.fn();
    render(<PermissionMatrix capabilities={[
      { id: 'reconciliation', group: '销售运营', label: '月度出库对账', description: '查看', levels: ['none', 'read'] },
      { id: 'reconciliationSource', group: '销售运营', label: '原表', description: '原表字段', levels: ['none', 'read'] },
      { id: 'reconciliationAmounts', group: '销售运营', label: '金额', description: '金额', levels: ['none', 'read'] },
      { id: 'reconciliationEdit', group: '销售运营', label: '编辑', description: '编辑', levels: ['none', 'read', 'manage'] },
      { id: 'outbound', group: '销售运营', label: '销售数据', description: '导入', levels: ['none', 'read', 'manage'] }
    ]} profile={{}} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: '本页全部权限' }));
    expect(onChange.mock.calls).toEqual([['reconciliation', 'read'], ['reconciliationSource', 'read'], ['reconciliationAmounts', 'read'], ['reconciliationEdit', 'manage']]);
  });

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
