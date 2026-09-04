import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { PermissionMatrix } from './Component';
import type { AccessCapability, AccessProfile } from './types';

const reconciliationCapabilities: AccessCapability[] = [
  { id: 'reconciliation', group: '销售运营', label: '月度出库对账 · 查看明细', description: '查看明细', levels: ['none', 'read'] },
  { id: 'reconciliationSource', group: '销售运营', label: '月度出库对账 · 原表字段', description: '查看原表字段与搜索', levels: ['none', 'read'] },
  { id: 'reconciliationAmounts', group: '销售运营', label: '月度出库对账 · 查看金额', description: '金额查看单独授权', levels: ['none', 'read'] },
  { id: 'reconciliationEdit', group: '销售运营', label: '月度出库对账 · 编辑对账', description: '编辑对账', levels: ['none', 'read', 'manage'] },
  { id: 'reconciliationSettings', group: '销售运营', label: '月度出库对账 · 管理对账项目', description: '管理对账项目', levels: ['none', 'read', 'manage'] },
  { id: 'reconciliationExport', group: '销售运营', label: '月度出库对账 · 导出对账单', description: '导出对账单', levels: ['none', 'read', 'manage'] }
];

function EditableMatrix({ capabilities = reconciliationCapabilities }: { capabilities?: AccessCapability[] }) {
  const [profile, setProfile] = useState<AccessProfile>({});
  return <PermissionMatrix capabilities={capabilities} profile={profile} onChange={(id, level) => setProfile((current) => ({ ...current, [id]: level }))} />;
}
function choosePageLevel(label: string) { fireEvent.click(screen.getByRole('button', { name: label })); }

describe('PermissionMatrix', () => {
  it('uses the full reconciliation preset without touching another capability', () => {
    const onChange = vi.fn();
    render(<PermissionMatrix capabilities={[...reconciliationCapabilities, { id: 'outbound', group: '销售运营', label: '销售数据', description: '导入出库文件', levels: ['none', 'read', 'manage'] }]} profile={{}} onChange={onChange} />);
    choosePageLevel('全部权限');
    expect(onChange.mock.calls).toEqual([
      ['reconciliation', 'read'], ['reconciliationSource', 'read'], ['reconciliationAmounts', 'read'],
      ['reconciliationEdit', 'manage'], ['reconciliationSettings', 'manage'], ['reconciliationExport', 'manage']
    ]);
  });

  it('keeps a mixed reconciliation profile visibly custom and clears all six with the none preset', () => {
    render(<EditableMatrix />);
    choosePageLevel('全部权限');
    fireEvent.click(screen.getByRole('switch', { name: '编辑对账' }));
    expect(screen.getByRole('button', { name: '月度出库对账 自定义权限（5/6）' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '全部权限' })).toHaveAttribute('aria-pressed', 'false');
    choosePageLevel('无权限');
    expect(screen.getByRole('button', { name: '无权限' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByRole('switch').every((item) => item.getAttribute('aria-checked') === 'false')).toBe(true);
  });

  it('sets reconciliation actions to manage and falls back to read when switched off', () => {
    render(<EditableMatrix />);
    const action = screen.getByRole('switch', { name: '编辑对账' });
    fireEvent.click(action);
    expect(action).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(action);
    expect(action).toHaveAttribute('aria-checked', 'false');
  });

  it('uses separate view and management controls only for capabilities that support management', () => {
    const capabilities: AccessCapability[] = [
      { id: 'salesAnalytics', group: '销售运营', label: '销售金额查看', description: '查看经营数据', levels: ['none', 'read'] },
      { id: 'outbound', group: '销售运营', label: '销售数据', description: '查看或导入出库数据', levels: ['none', 'read', 'manage'] }
    ];
    const onChange = vi.fn();
    render(<PermissionMatrix capabilities={capabilities} profile={{}} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: /销售金额查看/ }));
    expect(screen.getByRole('button', { name: '未开放' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '允许查看' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /销售数据/ }));
    fireEvent.click(screen.getByRole('switch', { name: '允许管理' }));
    expect(onChange).toHaveBeenCalledWith('outbound', 'manage');
  });

  it.each([{ readonly: true }, { loading: true }])('prevents changes when %j', (props) => {
    render(<PermissionMatrix capabilities={reconciliationCapabilities} profile={{}} {...props} />);
    expect(screen.getAllByRole('button').filter((button) => ['无权限', '仅查看', '全部权限'].includes(button.textContent ?? '')).every((button) => (button as HTMLButtonElement).disabled)).toBe(true);
    expect(screen.getAllByRole('switch').every((item) => (item as HTMLButtonElement).disabled)).toBe(true);
  });

  it('searches all modules by label and description, and shows matching module tabs', () => {
    const capabilities: AccessCapability[] = [
      { id: 'dashboard', group: '工作台', label: '工作台', description: '查看销售额', levels: ['none', 'read'] },
      { id: 'productCost', group: '产品中心', label: '产品测算成本', description: '维护成本版本', levels: ['none', 'read', 'manage'] },
      { id: 'outbound', group: '销售运营', label: '销售数据', description: '查看或导入出库文件', levels: ['none', 'read', 'manage'] }
    ];
    render(<EditableMatrix capabilities={capabilities} />);
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索业务权限' }), { target: { value: '成本版本' } });
    expect(screen.getByRole('tab', { name: /产品中心/ })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /销售运营/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /产品测算成本/ })).toBeInTheDocument();
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索业务权限' }), { target: { value: '查看' } });
    expect(screen.getByRole('tab', { name: /工作台/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /销售运营/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: /销售运营/ }));
    expect(screen.getByRole('button', { name: /销售数据/ })).toBeInTheDocument();
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索业务权限' }), { target: { value: '不存在的权限' } });
    expect(screen.getByRole('status')).toHaveTextContent('没有匹配的业务权限');
    fireEvent.click(screen.getByRole('button', { name: '清空搜索' }));
    expect(screen.getByRole('tab', { name: /销售运营/ })).toBeInTheDocument();
  });

  it('keeps the full reconciliation page available when search matches one capability', () => {
    const onChange = vi.fn();
    render(<PermissionMatrix capabilities={reconciliationCapabilities} profile={{}} onChange={onChange} />);
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索业务权限' }), { target: { value: '原表' } });
    expect(screen.getByRole('switch', { name: '查看明细' })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: '导出对账单' })).toBeInTheDocument();
    choosePageLevel('全部权限');
    expect(onChange).toHaveBeenCalledTimes(6);
    expect(onChange.mock.calls).toContainEqual(['reconciliationSource', 'read']);
    expect(onChange.mock.calls).toContainEqual(['reconciliationExport', 'manage']);
  });

  it('shows a collapsed level summary and relates its trigger to the detail panel', () => {
    const capabilities: AccessCapability[] = [{ id: 'outbound', group: '销售运营', label: '销售数据', description: '查看或导入出库数据', levels: ['none', 'read', 'manage'] }];
    render(<PermissionMatrix capabilities={capabilities} profile={{ outbound: 'manage' }} />);
    const trigger = screen.getByRole('button', { name: /销售数据.*全部权限/ });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveAttribute('aria-controls');
    expect(screen.getByLabelText('销售数据权限详情')).toHaveAttribute('hidden');
    fireEvent.click(trigger);
    expect(screen.getByLabelText('销售数据权限详情')).not.toHaveAttribute('hidden');
    expect(screen.getByText('查看或导入出库数据')).toBeInTheDocument();
  });
});
