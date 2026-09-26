import { fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AssessmentAccessDrawer } from './AssessmentAccessDrawer';
import { getAssessmentBindings, saveAssessmentBinding } from '../../api/services/assessment';
vi.mock('../../api/services/assessment', () => ({ getAssessmentBindings: vi.fn(), saveAssessmentBinding: vi.fn() }));
const a = 'a'.repeat(64), b = 'b'.repeat(64);
const accounts = [
  { id: 'user-a', name: '员工甲', active: true, canViewAssessment: true, canViewAll: false },
  { id: 'user-b', name: '员工乙', active: true, canViewAssessment: true, canViewAll: false },
  { id: 'hr', name: '人事', active: true, canViewAssessment: true, canViewAll: true }
];
const employees = [{ id: a, name: '考核甲', employeeNo: 'A001', department: '市场部', position: '运营' }, { id: b, name: '考核乙', employeeNo: 'B002', department: '销售部', position: '销售' }];
const bindings = [{ id: 'user-b', accountUserId: 'user-b', employeeId: b, employeeName: '考核乙', employeeNo: 'B002', active: true }];
const data = { accounts, employees, bindings };
function mount() { return render(<AssessmentAccessDrawer open onClose={vi.fn()} />); }
async function editUser(name: string) {
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(`(匹配|修改) ${name} 的考核员工`) }));
  await waitFor(() => expect(screen.getByRole('dialog', { name: /^(修改员工匹配|匹配考核员工)$/ })).toHaveAttribute('data-state', 'open'));
}
async function choose(name: string, option: RegExp) {
  fireEvent.click(screen.getByRole('combobox', { name }));
  fireEvent.click(await screen.findByRole('option', { name: option }));
  await waitFor(() => expect(screen.getByRole('combobox', { name })).toHaveTextContent(option));
  await waitFor(() => expect(screen.getByRole('button', { name: '保存匹配' })).toBeEnabled());
}
beforeEach(() => { vi.resetAllMocks(); vi.mocked(getAssessmentBindings).mockResolvedValue({ data }); });
describe('考核员工访问匹配', () => {
  it('assigns a person before the account has assessment access without implying access was granted', async () => {
    const pendingAccounts = [{ ...accounts[0], canViewAssessment: false }];
    vi.mocked(getAssessmentBindings).mockResolvedValue({ data: { accounts: pendingAccounts, employees, bindings: [] } });
    vi.mocked(saveAssessmentBinding).mockResolvedValue({ data: { accounts: pendingAccounts, employees, bindings: [{ id: 'user-a', accountUserId: 'user-a', employeeId: a, employeeName: '考核甲', employeeNo: 'A001', active: true }] } });
    mount();
    expect(await screen.findByRole('button', { name: '匹配 员工甲 的考核员工' })).toBeEnabled();
    await editUser('员工甲');
    expect(screen.getByText('待开放查看')).toBeInTheDocument();
    await choose('考核员工', /考核甲/);
    fireEvent.click(screen.getByRole('button', { name: '保存匹配' }));
    await waitFor(() => expect(saveAssessmentBinding).toHaveBeenCalledWith({ accountUserId: 'user-a', employeeId: a, active: true, expectedBinding: null }));
    expect(await screen.findByText('已匹配 · 待开放查看')).toBeInTheDocument();
  });

  it('keeps a disabled account unassignable and explains the restriction', async () => {
    vi.mocked(getAssessmentBindings).mockResolvedValue({ data: { accounts: [{ ...accounts[0], active: false }], employees, bindings: [] } });
    mount();
    const button = await screen.findByRole('button', { name: '匹配 员工甲 的考核员工' });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription('账号或角色已停用，请先在用户或角色管理中启用');
  });

  it('keeps stale-source status visible even while account view permission is missing', async () => {
    vi.mocked(getAssessmentBindings).mockResolvedValue({ data: { accounts: [{ ...accounts[1], canViewAssessment: false }], employees: [], bindings } });
    mount();
    expect(await screen.findByText('来源已失效')).toBeInTheDocument();
    expect(screen.queryByText('已匹配 · 待开放查看')).not.toBeInTheDocument();
  });
  it('lists unassigned users and full-access HR without requiring an employee assignment', async () => {
    mount();
    expect(await screen.findByText('未匹配')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '匹配 员工甲 的考核员工' })).toHaveTextContent('匹配员工');
    expect(screen.getByRole('button', { name: '修改 员工乙 的考核员工' })).toHaveTextContent('修改匹配');
    expect(screen.getByText('全员可见')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '匹配 人事 的考核员工' })).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('searchbox', { name: '搜索用户或考核员工' }), { target: { value: 'user-a' } });
    expect(screen.getByText('员工甲')).toBeInTheDocument();
    expect(screen.queryByText('员工乙')).not.toBeInTheDocument();
    await editUser('员工甲');
    expect(screen.getByRole('button', { name: '保存匹配' })).toBeDisabled();
    expect(screen.getByRole('combobox', { name: '考核员工' })).toHaveTextContent('选择员工');
    expect(screen.queryByRole('searchbox', { name: '查找考核员工' })).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: '匹配状态' })).not.toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: '考核员工' }).closest('.ds-field')).toHaveClass('ds-field--stacked');
    fireEvent.click(screen.getByRole('combobox', { name: '考核员工' }));
    expect(await screen.findByRole('option', { name: /考核甲.*A001/ })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /考核乙.*B002/ })).toBeInTheDocument();
  });
  it('loads an existing assignment and confirms replacing its access scope', async () => {
    vi.mocked(saveAssessmentBinding).mockResolvedValue({ data });
    mount(); await editUser('员工乙');
    expect(screen.getByRole('combobox', { name: '考核员工' })).toHaveTextContent('考核乙');
    expect(screen.getByRole('button', { name: '保存匹配' })).toBeDisabled();
    await choose('考核员工', /考核甲/);
    fireEvent.click(screen.getByRole('button', { name: '保存匹配' }));
    expect(saveAssessmentBinding).not.toHaveBeenCalled();
    expect(await screen.findByText(/由「考核乙」改为「考核甲」，适用于全部月份/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '确认保存' }));
    await waitFor(() => expect(saveAssessmentBinding).toHaveBeenCalledWith(expect.objectContaining({ accountUserId: 'user-b', employeeId: a, active: true })));
  });
  it('retains a failed save draft and permits retry', async () => {
    vi.mocked(saveAssessmentBinding).mockRejectedValueOnce(new Error('临时网络错误')).mockResolvedValueOnce({ data });
    mount(); await editUser('员工甲');
    await choose('考核员工', /考核甲/);
    fireEvent.click(screen.getByRole('button', { name: '保存匹配' }));
    expect(await screen.findByText('未能保存')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: '考核员工' })).toHaveTextContent('考核甲');
    fireEvent.click(screen.getByRole('button', { name: '保存匹配' }));
    await waitFor(() => expect(saveAssessmentBinding).toHaveBeenCalledTimes(2));
  });
  it('allows disabling a stale source assignment without choosing a replacement', async () => {
    vi.mocked(getAssessmentBindings).mockResolvedValue({ data: { ...data, employees: [] } });
    vi.mocked(saveAssessmentBinding).mockResolvedValue({ data });
    mount(); await editUser('员工乙');
    await choose('匹配状态', /停用/);
    fireEvent.click(screen.getByRole('button', { name: '保存匹配' }));
    const confirmation = await screen.findByRole('dialog', { name: '确认停用匹配' });
    fireEvent.click(within(confirmation).getByRole('button', { name: '确认保存' }));
    await waitFor(() => expect(saveAssessmentBinding).toHaveBeenCalledWith(expect.objectContaining({ accountUserId: 'user-b', employeeId: b, active: false })));
  });
});
