import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearApiGetCache, configureApiClient } from '../../api/client';
import { routeDefinitions } from '../../app/routes';
import { setRuntimeUser } from '../../lib/permission';
import { UserListPage } from './CorePages';

const originalFetch = globalThis.fetch;
const users = [
  { id: 'U-1', name: '负责人', loginAccount: 'director.unique', role: '成员', roleId: 'member', status: '启用', managerUserId: null },
  { id: 'U-2', name: '下属', loginAccount: 'report.unique', role: '成员', roleId: 'member', status: '启用', managerUserId: 'U-1' }
];
let patches: unknown[];
function json(data: unknown) { return new Response(JSON.stringify({ data }), { status: 200 }); }
function renderPage() { render(<UserListPage route={routeDefinitions.find(route => route.id === 'system-users')!} />); }
beforeEach(() => {
  patches = [];
  clearApiGetCache();
  configureApiClient({ baseUrl: 'http://hierarchy.test/api' });
  setRuntimeUser({ id: 'admin', roleId: 'system_admin', name: '管理员', label: '系统管理员', source: 'real', permissions: ['system.view', 'user.manage', 'assessment.view', 'assessment.viewAll'] });
  globalThis.fetch = vi.fn(async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith('/users')) return json(users);
    if (path.endsWith('/roles')) return json([{ id: 'member', role: '成员', status: '启用', permissions: [], sensitiveProfit: false }]);
    if (init?.method === 'PATCH') { const body = JSON.parse(String(init.body)); patches.push(body); return json({ ...users[1], ...body }); }
    return json([]);
  }) as typeof fetch;
});
afterEach(() => { globalThis.fetch = originalFetch; setRuntimeUser(undefined); clearApiGetCache(); });
describe('UserListPage hierarchy integration', () => {
  it('passes login accounts to the graph for searching and keeps input focus while typing', async () => {
    renderPage();
    await screen.findByText('report.unique');
    fireEvent.click(screen.getByRole('button', { name: '组织架构' }));
    const search = screen.getByRole('searchbox', { name: '搜索组织架构用户' });
    search.focus(); fireEvent.change(search, { target: { value: 'report.unique' } });
    expect(await screen.findByText(/已定位 1 位/)).toBeInTheDocument();
    expect(search).toHaveFocus();
    expect(screen.getByRole('button', { name: '查看用户 下属' })).toHaveTextContent('report.unique');
  });
  it('confirms a manager change and sends the previous manager as the optimistic guard', async () => {
    renderPage();
    await screen.findByText('report.unique');
    fireEvent.click(screen.getByRole('button', { name: '组织架构' }));
    fireEvent.click(screen.getByRole('button', { name: '查看用户 下属' }));
    fireEvent.click(await screen.findByRole('button', { name: '编辑用户' }));
    fireEvent.click(await screen.findByRole('combobox', { name: '直属上级' }));
    expect(screen.queryByRole('option', { name: /下属 · U-2/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('option', { name: '未设置上级' }));
    fireEvent.click(screen.getByRole('button', { name: '保存用户' }));
    expect(await screen.findByText(/覆盖历史及后续考核月份/)).toBeInTheDocument();
    expect(patches).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: '确认调整' }));
    await waitFor(() => expect(patches).toEqual([expect.objectContaining({ managerUserId: null, expectedManagerUserId: 'U-1' })]));
  });
  it('manages a relationship directly from the chart without overwriting user metadata', async () => {
    renderPage();
    await screen.findByText('report.unique');
    fireEvent.click(screen.getByRole('button', { name: '组织架构' }));
    fireEvent.click(screen.getByRole('button', { name: '调整 下属 的直属上级' }));
    expect(screen.getByRole('button', { name: '确认调整' })).toBeDisabled();
    fireEvent.click(screen.getByRole('combobox', { name: '新的直属上级' }));
    expect(screen.queryByRole('option', { name: /下属 · U-2/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('option', { name: '未设置上级' }));
    expect(patches).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: '确认调整' }));
    await waitFor(() => expect(patches).toEqual([{ managerUserId: null, expectedManagerUserId: 'U-1' }]));
    await waitFor(() => expect(screen.queryByRole('combobox', { name: '新的直属上级' })).not.toBeInTheDocument());
  });
  it('hides relationship management from a read-only user', async () => {
    setRuntimeUser({ id: 'reader', roleId: 'member', name: '只读', label: '成员', source: 'real', permissions: ['system.view'] });
    renderPage();
    await screen.findByText('report.unique');
    fireEvent.click(screen.getByRole('button', { name: '组织架构' }));
    expect(screen.queryByRole('button', { name: /调整 .* 的直属上级/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '查看用户 下属' })).toBeInTheDocument();
  });

  it('does not grant hierarchy editing through user management alone', async () => {
    setRuntimeUser({ id: 'manager', roleId: 'member', name: '用户管理员', label: '成员', source: 'real', permissions: ['system.view', 'user.manage'] });
    renderPage();
    await screen.findByText('report.unique');
    fireEvent.click(screen.getByRole('button', { name: '组织架构' }));
    expect(screen.queryByRole('button', { name: /调整 .* 的直属上级/ })).not.toBeInTheDocument();
  });
  it('blocks stale retries after a conflicting change and requires reopening', async () => {
    const fetchSuccess = globalThis.fetch;
    globalThis.fetch = vi.fn(async (input, init) => {
      if (init?.method === 'PATCH') {
        patches.push(JSON.parse(String(init.body)));
        return new Response(JSON.stringify({ error: { code: 'CONFLICT', message: '汇报关系已被其他用户修改' } }), { status: 409 });
      }
      if (new URL(String(input)).pathname.endsWith('/users') && patches.length) return json([users[0], { ...users[1], managerUserId: null }]);
      return fetchSuccess(input, init);
    }) as typeof fetch;
    renderPage();
    await screen.findByText('report.unique');
    fireEvent.click(screen.getByRole('button', { name: '组织架构' }));
    fireEvent.click(screen.getByRole('button', { name: '调整 下属 的直属上级' }));
    fireEvent.click(screen.getByRole('combobox', { name: '新的直属上级' }));
    fireEvent.click(screen.getByRole('option', { name: '未设置上级' }));
    fireEvent.click(screen.getByRole('button', { name: '确认调整' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('请关闭面板后重新调整');
    await waitFor(() => expect(screen.getByRole('button', { name: '确认调整' })).toBeDisabled());
    fireEvent.click(screen.getByRole('button', { name: '确认调整' }));
    await waitFor(() => expect(patches).toEqual([
      { managerUserId: null, expectedManagerUserId: 'U-1' }
    ]));
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    fireEvent.click(screen.getByRole('button', { name: '调整 下属 的直属上级' }));
    fireEvent.click(screen.getByRole('combobox', { name: '新的直属上级' }));
    fireEvent.click(screen.getByRole('option', { name: /负责人 · U-1/ }));
    fireEvent.click(screen.getByRole('button', { name: '确认调整' }));
    await waitFor(() => expect(patches).toEqual([
      { managerUserId: null, expectedManagerUserId: 'U-1' },
      { managerUserId: 'U-1', expectedManagerUserId: null }
    ]));
  });

});
