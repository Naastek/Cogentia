import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureApiClient } from '../../api/client';
import { routeDefinitions } from '../../app/routes';
import { setRuntimeUser } from '../../lib/permission';
import { RoleManagementPage } from './CorePages';
import { beforeAppNavigationEvent } from '../../lib/navigation/useNavigationGuard';
import type { AccountRoleDto } from '../../api/services/users';

const originalFetch = globalThis.fetch;
const permissions = [
  { id: 'base.view', label: '基础查看', description: '查看业务基础数据。', pages: [], dependencies: [] },
  { id: 'orders.view', label: '订单查看', description: '查看订单列表。', pages: [], dependencies: ['base.view'] },
  { id: 'profit.field.view', label: '利润字段', description: '查看利润金额。', pages: [], dependencies: [] },
  { id: 'sales.view', label: '销售概览', description: '查看销售汇总。', pages: [], dependencies: [] }
];
const templates = [{ id: 'sales_operator', label: '销售运营岗位', code: 'SALES', description: '销售运营日常查看权限。', permissions: ['orders.view', 'sales.view'] }];
const roles: AccountRoleDto[] = [
  { id: 'sales_assistant', role: '销售助理', code: 'SA', status: '启用', permissions: ['base.view'], sensitiveProfit: false },
  { id: 'finance', role: '财务', code: 'FIN', status: '启用', permissions: ['base.view', 'orders.view'], sensitiveProfit: false },
  { id: 'system_admin', role: '系统管理员', code: 'ADMIN', status: '启用', permissions: ['system.view', 'role.manage'], sensitiveProfit: true }
];
let access: Record<string, { permissions: string[]; visiblePages: string[] | null }>;
let saved: Array<{ roleId: string; permissions: string[]; visiblePages: string[] | null }>;
let failSave: boolean;
let failLoad: boolean;
let delayedSalesResponse: Promise<Response> | undefined;

function json(data: unknown) { return new Response(JSON.stringify({ data }), { status: 200 }); }
function renderPage() {
  const route = routeDefinitions.find((entry) => entry.id === 'system-roles');
  if (!route) throw new Error('Role route missing');
  return render(<RoleManagementPage route={route} />);
}
function chooseRole(name: string) {
  fireEvent.click(within(screen.getByRole('navigation', { name: '选择角色' })).getByRole('button', { name }));
}
async function ready() { await screen.findByRole('checkbox', { name: /基础查看/ }); }
function applyTemplate() {
  fireEvent.click(screen.getByRole('combobox', { name: '岗位权限模板' }));
  fireEvent.click(screen.getByRole('option', { name: '销售运营岗位' }));
  fireEvent.click(screen.getByRole('button', { name: '应用模板' }));
}

describe('RoleManagementPage workspace', () => {
  beforeEach(() => {
    access = {
      sales_assistant: { permissions: ['base.view'], visiblePages: null },
      finance: { permissions: ['base.view', 'orders.view'], visiblePages: null },
      system_admin: { permissions: ['system.view', 'role.manage'], visiblePages: null }
    };
    saved = [];
    failSave = false;
    failLoad = false;
    delayedSalesResponse = undefined;
    configureApiClient({ baseUrl: 'http://127.0.0.1:8787/api' });
    setRuntimeUser({ id: 'local-admin', roleId: 'system_admin', name: '验收管理员', label: '系统管理员', permissions: ['system.view', 'role.manage'], source: 'real' });
    globalThis.fetch = (async (input, init) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith('/users')) return json([]);
      if (path.endsWith('/roles')) return json(roles);
      if (path.endsWith('/permissions')) return json(permissions);
      if (path.endsWith('/role-templates')) return json(templates);
      const roleId = path.match(/\/roles\/([^/]+)\/access-profile$/)?.[1];
      if (roleId) {
        if (failLoad) return new Response(JSON.stringify({ error: { code: 'LOAD_FAILED', message: '权限加载失败' } }), { status: 500 });
        if (roleId === 'sales_assistant' && delayedSalesResponse) return delayedSalesResponse;
        const role = roles.find((item) => item.id === roleId);
        return json({ role: { ...role, ...access[roleId] }, profile: {} });
      }
      const patchRoleId = path.match(/\/roles\/([^/]+)$/)?.[1];
      if (patchRoleId && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as { permissions: string[]; visiblePages: string[] | null };
        saved.push({ roleId: patchRoleId, ...body });
        if (failSave) return new Response(JSON.stringify({ error: { code: 'ROLE_PERMISSION_ESCALATION', message: '超出授权上限' } }), { status: 403 });
        access[patchRoleId] = body;
        return json({ ...roles.find((item) => item.id === patchRoleId), ...body });
      }
      return json([]);
    }) as typeof fetch;
  });
  afterEach(() => { globalThis.fetch = originalFetch; setRuntimeUser(undefined); });

  it('applies a role template as a draft and persists atomic permissions for the selected role', async () => {
    renderPage();
    await ready();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '销售助理' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '保存权限' })).toBeDisabled();
    applyTemplate();
    expect(screen.getByText('有未保存的修改')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '保存权限' }));
    await waitFor(() => expect(saved).toEqual([{ roleId: 'sales_assistant', permissions: ['orders.view', 'base.view', 'sales.view'], visiblePages: null }]));
    await waitFor(() => expect(screen.getByText('所有修改已保存')).toBeInTheDocument());
    chooseRole('财务'); await ready(); chooseRole('销售助理'); await ready();
    expect(screen.getByRole('checkbox', { name: /订单查看/ })).toBeChecked();
  });

  it('keeps atomic-permission drafts until switching is confirmed and cancel restores the saved draft', async () => {
    renderPage(); await ready();
    fireEvent.click(screen.getByRole('checkbox', { name: /订单查看/ }));
    chooseRole('财务');
    expect(await screen.findByRole('dialog')).toHaveTextContent('放弃未保存的权限修改');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '取消' }));
    expect(screen.getByRole('heading', { name: '销售助理' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(screen.getByRole('button', { name: '保存权限' })).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: /订单查看/ }));
    chooseRole('财务');
    fireEvent.click(await screen.findByRole('button', { name: '放弃修改并切换' }));
    expect(await screen.findByRole('heading', { name: '财务' })).toBeInTheDocument();
    expect(saved).toEqual([]);
  });

  it('guards in-app departure and keeps an atomic draft when navigation is cancelled', async () => {
    renderPage(); await ready();
    fireEvent.click(screen.getByRole('checkbox', { name: /订单查看/ }));
    const proceed = vi.fn(); const cancel = vi.fn();
    const request = () => {
      const event = new CustomEvent(beforeAppNavigationEvent, { cancelable: true, detail: { proceed, cancel, canCancel: true } });
      act(() => { window.dispatchEvent(event); });
      expect(event.defaultPrevented).toBe(true);
    };
    request();
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '取消' }));
    expect(cancel).toHaveBeenCalledOnce();
    expect(proceed).not.toHaveBeenCalled();
    expect(screen.getByText('有未保存的修改')).toBeInTheDocument();
    request();
    fireEvent.click(await screen.findByRole('button', { name: '放弃修改并离开' }));
    expect(proceed).toHaveBeenCalledOnce();
    expect(saved).toEqual([]);
  });

  it('explains an unrestorable legacy history entry and prevents a false cancel', async () => {
    renderPage(); await ready();
    fireEvent.click(screen.getByRole('checkbox', { name: /订单查看/ }));
    const proceed = vi.fn(); const cancel = vi.fn();
    act(() => { window.dispatchEvent(new CustomEvent(beforeAppNavigationEvent, { cancelable: true, detail: { proceed, cancel, canCancel: false } })); });
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('当前历史记录无法恢复');
    expect(within(dialog).getByRole('button', { name: '取消' })).toBeDisabled();
    fireEvent.click(within(dialog).getByRole('button', { name: '放弃修改并离开' }));
    expect(proceed).toHaveBeenCalledOnce();
    expect(cancel).not.toHaveBeenCalled();
  });

  it('ignores a late access response after a different role is selected', async () => {
    let resolveSales!: (value: Response) => void;
    delayedSalesResponse = new Promise((resolve) => { resolveSales = resolve; });
    renderPage();
    await screen.findByRole('button', { name: '财务' });
    chooseRole('财务'); await ready();
    await act(async () => resolveSales(json({ role: { ...roles[0], ...access.sales_assistant }, profile: {} })));
    expect(screen.getByRole('heading', { name: '财务' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /订单查看/ })).toBeChecked();
  });

  it('allows inspecting the built-in system role but never enables its permission controls', async () => {
    renderPage(); await ready(); chooseRole('系统管理员'); await ready();
    expect(screen.getByText('内置系统管理员权限固定，仅可查看。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '保存权限' })).toBeDisabled();
    for (const control of screen.getAllByRole('checkbox')) expect(control).toBeDisabled();
  });

  it('disables saving on access load failure and recovers through retry', async () => {
    failLoad = true; renderPage();
    expect(await screen.findByText('权限加载失败，请重试。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '保存权限' })).toBeDisabled();
    failLoad = false;
    fireEvent.click(screen.getByRole('button', { name: /重试/ }));
    await ready();
    expect(screen.queryByText('权限加载失败，请重试。')).not.toBeInTheDocument();
  });

  it('preserves a rejected atomic-permission save as a draft for retry', async () => {
    renderPage(); await ready();
    fireEvent.click(screen.getByRole('checkbox', { name: /订单查看/ }));
    failSave = true;
    fireEvent.click(screen.getByRole('button', { name: '保存权限' }));
    await waitFor(() => expect(saved).toHaveLength(1));
    await waitFor(() => expect(screen.getByText('有未保存的修改')).toBeInTheDocument());
    expect(screen.getByRole('checkbox', { name: /订单查看/ })).toBeChecked();
    failSave = false;
    fireEvent.click(screen.getByRole('button', { name: '保存权限' }));
    await waitFor(() => expect(screen.getByText('所有修改已保存')).toBeInTheDocument());
  });
});
