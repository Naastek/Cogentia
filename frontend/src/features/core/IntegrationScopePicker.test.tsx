import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { IntegrationScopePicker, IntegrationScopeSummary } from './IntegrationScopePicker';

const scopes = [
  { id: 'content.read', label: '内容数据', description: '仅已确认导入的内容，不包含平台凭证。', sensitive: false, grantable: true },
  { id: 'content.metrics.read', label: '内容敏感指标', description: '完整指标清单：投放消耗、退款金额、订单数、ROI 和敏感来源属性。', sensitive: true, grantable: false, requiresScopes: ['content.read'] },
  { id: 'future.read', label: '新数据', description: '由服务端新增的可读取数据。', sensitive: false, grantable: true }
];

describe('IntegrationScopePicker', () => {
  it('groups scopes and keeps full disclosure accessible without changing selection', () => {
    const toggle = vi.fn();
    render(<IntegrationScopePicker scopes={scopes} selected={['content.read']} onToggle={toggle} idPrefix="scope" />);
    expect(screen.getByRole('region', { name: '内容报表' })).toBeVisible();
    expect(within(screen.getByRole('region', { name: '其他数据' })).getByRole('checkbox', { name: /^新数据 / })).toBeEnabled();
    expect(screen.queryByText(scopes[1].description)).not.toBeInTheDocument();
    expect(screen.getByText(/内容报表中的投放消耗/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '内容敏感指标的完整说明' }));
    expect(screen.getByText(scopes[1].description)).toBeVisible();
    expect(toggle).not.toHaveBeenCalled();
    expect(screen.getByRole('checkbox', { name: /^内容敏感指标 / })).toBeDisabled();
  });

  it('keeps an existing ungrantable scope removable with an explicit warning', () => {
    const toggle = vi.fn();
    render(<IntegrationScopePicker scopes={scopes} selected={['content.read', 'content.metrics.read']} onToggle={toggle} idPrefix="scope" />);
    const checkbox = screen.getByRole('checkbox', { name: /^内容敏感指标 / });
    expect(checkbox).toBeEnabled();
    expect(screen.getByText('已有授权，可移除；移除后当前账号无法重新授予。')).toBeVisible();
    fireEvent.click(checkbox);
    expect(toggle).toHaveBeenCalledWith('content.metrics.read', false);
  });

  it('summarizes selected data with sensitive labels instead of a long joined list', () => {
    render(<IntegrationScopeSummary scopes={[scopes[1]]} />);
    expect(screen.getByLabelText('已选数据范围')).toHaveTextContent('内容敏感指标（敏感数据）');
    expect(screen.queryByText(scopes[1].description)).not.toBeInTheDocument();
  });
});
