import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { PermissionDto } from '../../api/types';
import { RolePermissionsEditor, type RolePermissionsEditorProps, type RolePermissionsEditorValue } from './RolePermissionsEditor';

const permissions: PermissionDto[] = [
  { id: 'base.view', label: '基础查看', description: '查看业务基础数据。', pages: [] },
  { id: 'orders.view', label: '订单查看', description: '查看订单列表。', pages: [], dependencies: ['base.view'] },
  { id: 'profit.field.view', label: '利润字段', description: '查看利润金额。', pages: [] },
  { id: 'sales.view', label: '销售概览', description: '查看销售汇总。', pages: [] }
];

const templates = [{ id: 'operator', label: '运营岗位', description: '运营日常查看权限。', permissions: ['orders.view'] }];

function renderEditor(overrides: Partial<RolePermissionsEditorProps> = {}) {
  const onChange = vi.fn();
  const value: RolePermissionsEditorValue = { permissions: [], visiblePages: null };
  render(<RolePermissionsEditor canGrant={() => true} loading={false} onChange={onChange} permissions={permissions} readonly={false} roleId="operator" templates={templates} value={value} {...overrides} />);
  return onChange;
}

describe('RolePermissionsEditor', () => {
  it('adds the complete dependency closure when granting an atomic permission', () => {
    const onChange = renderEditor();

    fireEvent.click(screen.getByRole('checkbox', { name: /订单查看/ }));

    expect(onChange).toHaveBeenCalledWith({ permissions: ['orders.view', 'base.view'], visiblePages: null });
  });

  it('removes selected dependents when a base permission is revoked', () => {
    const onChange = renderEditor({ value: { permissions: ['base.view', 'orders.view'], visiblePages: null } });

    fireEvent.click(screen.getByRole('checkbox', { name: /基础查看/ }));

    expect(onChange).toHaveBeenCalledWith({ permissions: [], visiblePages: null });
  });

  it('keeps sensitive-field grants independent from business permissions', () => {
    const onChange = renderEditor();

    fireEvent.click(screen.getByRole('tab', { name: /敏感字段/ }));
    expect(screen.getByRole('checkbox', { name: /利润字段/ })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: /订单查看/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: /利润字段/ }));

    expect(onChange).toHaveBeenCalledWith({ permissions: ['profit.field.view'], visiblePages: null });
  });

  it('holds a selected template as a draft until it is applied', () => {
    const onChange = renderEditor({ value: { permissions: ['profit.field.view'], visiblePages: ['legacy.page'] } });

    fireEvent.change(screen.getByRole('combobox', { name: '岗位权限模板' }), { target: { value: 'operator' } });
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByText(/将新增 2 项、移除 1 项授权；页面范围保持不变/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '应用模板' }));

    expect(onChange).toHaveBeenCalledWith({ permissions: ['orders.view', 'base.view'], visiblePages: ['legacy.page'] });
  });

  it('keeps null as automatic page access and uses an empty array for an explicit empty range', () => {
    const onChange = renderEditor();

    fireEvent.click(screen.getByRole('tab', { name: /页面范围/ }));
    expect(screen.getByRole('radio', { name: '按权限自动开放' })).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(screen.getByRole('radio', { name: '设置显式页面范围' }));

    expect(onChange).toHaveBeenCalledWith({ permissions: [], visiblePages: [] });
  });

  it('keeps compatible legacy page keys actionable without presenting them as invalid pages', () => {
    const onChange = renderEditor({ value: { permissions: [], visiblePages: ['inventory.outbound-import'] } });

    fireEvent.click(screen.getByRole('tab', { name: /页面范围/ }));
    expect(screen.getByText(/旧页面配置，继续生效/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: /旧页面配置/ }));

    expect(onChange).toHaveBeenCalledWith({ permissions: [], visiblePages: [] });
  });
});
