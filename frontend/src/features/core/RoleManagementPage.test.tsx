import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureApiClient } from '../../api/client';
import { routeDefinitions } from '../../app/routes';
import { setRuntimeUser } from '../../lib/permission';
import { RoleManagementPage } from './CorePages';
import { beforeAppNavigationEvent } from '../../lib/navigation/useNavigationGuard';
import type { AccessProfileDto, AccountRoleDto } from '../../api/services/users';

const originalFetch = globalThis.fetch;
const capabilities = [
  ['reconciliation', '月度出库对账 · 查看明细', false],
  ['reconciliationSource', '月度出库对账 · 查看原表字段与搜索', false],
  ['reconciliationAmounts', '月度出库对账 · 查看金额', false],
  ['reconciliationEdit', '月度出库对账 · 编辑对账', true],
  ['reconciliationSettings', '月度出库对账 · 管理对账项目', true],
  ['reconciliationExport', '月度出库对账 · 导出对账单', true]
].map(([id, label, manage]) => ({ id: String(id), label: String(label), group: '销售运营', description: '月度出库对账权限', levels: manage ? ['none', 'read', 'manage'] : ['none', 'read'] }));
const full: AccessProfileDto = Object.fromEntries(capabilities.map((capability) => [capability.id, capability.levels.includes('manage') ? 'manage' : 'read']));
const none: AccessProfileDto = Object.fromEntries(capabilities.map((capability) => [capability.id, 'none']));
const roles: AccountRoleDto[] = [
  { id: 'sales_assistant', role: '销售助理', code: 'SA', status: '启用', permissions: ['system.view'], sensitiveProfit: false },
  { id: 'finance', role: '财务', code: 'FIN', status: '启用', permissions: [], sensitiveProfit: false },
  { id: 'system_admin', role: '系统管理员', code: 'ADMIN', status: '启用', permissions: ['system.view', 'role.manage'], sensitiveProfit: true }
];
let profiles: Record<string, AccessProfileDto>;
let saved: Array<{ roleId: string; profile: AccessProfileDto }>;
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
async function ready() { await screen.findByRole('button', { name: '全部权限' }); }

describe('RoleManagementPage workspace', () => {
  beforeEach(() => {
    profiles = { sales_assistant: { ...none }, finance: { ...full }, system_admin: { ...full } };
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
      if (path.endsWith('/access-capabilities')) return json(capabilities);
      const roleId = path.match(/\/roles\/([^/]+)\/access-profile$/)?.[1];
      if (roleId) {
        if (init?.method === 'PATCH') {
          const { profile } = JSON.parse(String(init.body));
          saved.push({ roleId, profile });
          if (failSave) return new Response(JSON.stringify({ error: { code: 'ROLE_PERMISSION_ESCALATION', message: '超出授权上限' } }), { status: 403 });
          profiles[roleId] = profile;
        } else {
          if (failLoad) return new Response(JSON.stringify({ error: { code: 'LOAD_FAILED', message: '权限加载失败' } }), { status: 500 });
          if (roleId === 'sales_assistant' && delayedSalesResponse) return delayedSalesResponse;
        }
        return json({ role: roles.find((role) => role.id === roleId), profile: profiles[roleId] });
      }
      return json([]);
    }) as typeof fetch;
  });
  afterEach(() => { globalThis.fetch = originalFetch; setRuntimeUser(undefined); });

  it('edits permissions inline and persists the exact selected role and six grants', async () => {
    renderPage();
    await ready();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: '销售助理' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '保存权限' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '全部权限' }));
    expect(screen.getByText('有未保存的修改')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '保存权限' }));
    await waitFor(() => expect(saved).toEqual([{ roleId: 'sales_assistant', profile: full }]));
    await waitFor(() => expect(screen.getByText('所有修改已保存')).toBeInTheDocument());
    chooseRole('财务'); await ready(); chooseRole('销售助理'); await ready();
    expect(screen.getByRole('button', { name: '全部权限' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('keeps drafts until switching is explicitly confirmed and cancel restores saved permissions', async () => {
    renderPage(); await ready();
    fireEvent.click(screen.getByRole('button', { name: '全部权限' }));
    chooseRole('财务');
    expect(await screen.findByRole('dialog')).toHaveTextContent('放弃未保存的权限修改');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '取消' }));
    expect(screen.getByRole('heading', { name: '销售助理' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(screen.getByRole('button', { name: '保存权限' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '全部权限' }));
    chooseRole('财务');
    fireEvent.click(await screen.findByRole('button', { name: '放弃修改并切换' }));
    expect(await screen.findByRole('heading', { name: '财务' })).toBeInTheDocument();
    expect(saved).toEqual([]);
  });

  it('guards in-app departure and keeps the draft when navigation is cancelled', async () => {
    renderPage(); await ready();
    fireEvent.click(screen.getByRole('button', { name: '全部权限' }));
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
    fireEvent.click(screen.getByRole('button', { name: '全部权限' }));
    const proceed = vi.fn(); const cancel = vi.fn();
    act(() => { window.dispatchEvent(new CustomEvent(beforeAppNavigationEvent, {
      cancelable: true, detail: { proceed, cancel, canCancel: false }
    })); });
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('当前历史记录无法恢复');
    expect(within(dialog).getByRole('button', { name: '取消' })).toBeDisabled();
    fireEvent.click(within(dialog).getByRole('button', { name: '放弃修改并离开' }));
    expect(proceed).toHaveBeenCalledOnce();
    expect(cancel).not.toHaveBeenCalled();
  });

  it('ignores late permission responses after selecting a different role', async () => {
    let resolveSales!: (value: Response) => void;
    delayedSalesResponse = new Promise((resolve) => { resolveSales = resolve; });
    renderPage();
    await screen.findByRole('button', { name: '财务' });
    chooseRole('财务'); await ready();
    await act(async () => resolveSales(json({ role: roles[0], profile: none })));
    expect(screen.getByRole('heading', { name: '财务' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '全部权限' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('allows inspecting built-in and own roles but never enables edits', async () => {
    renderPage(); await ready(); chooseRole('系统管理员'); await ready();
    expect(screen.getByText('内置系统管理员权限固定，仅可查看。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '保存权限' })).toBeDisabled();
    for (const toggle of screen.getAllByRole('switch')) expect(toggle).toBeDisabled();
  });

  it('disables saving on load failure and recovers through retry', async () => {
    failLoad = true; renderPage();
    expect(await screen.findByText('权限加载失败，请重试。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '保存权限' })).toBeDisabled();
    failLoad = false;
    fireEvent.click(screen.getByRole('button', { name: /重试/ }));
    await ready();
    expect(screen.queryByText('权限加载失败，请重试。')).not.toBeInTheDocument();
  });

  it('preserves a rejected save as a draft for retry', async () => {
    renderPage(); await ready();
    fireEvent.click(screen.getByRole('button', { name: '全部权限' }));
    failSave = true;
    fireEvent.click(screen.getByRole('button', { name: '保存权限' }));
    await waitFor(() => expect(saved).toHaveLength(1));
    await waitFor(() => expect(screen.getByText('有未保存的修改')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: '全部权限' })).toHaveAttribute('aria-pressed', 'true');
    failSave = false;
    fireEvent.click(screen.getByRole('button', { name: '保存权限' }));
    await waitFor(() => expect(screen.getByText('所有修改已保存')).toBeInTheDocument());
  });
});
