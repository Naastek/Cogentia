import { randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';

// Explicit, additive local acceptance only. Existing assessment source/documents are untouched.
if (process.env.CONFIRM_LOCAL_USER_HIERARCHY_FIXTURE !== 'YES' || process.env.NODE_ENV !== 'development' || process.env.COMPOSE_PROJECT_NAME !== 'cogentia-local' || process.env.PGDATABASE !== 'cogentia-assessment-local' || process.env.PGHOST !== '127.0.0.1' || process.env.DATABASE_URL) throw new Error('Refusing non-local or unconfirmed hierarchy fixture.');
const origin = new URL(process.env.API_BASE_URL ?? '');
if (origin.protocol !== 'http:' || origin.hostname !== '127.0.0.1' || !origin.port || origin.username || origin.password || origin.pathname !== '/') throw new Error('Loopback API_BASE_URL required.');
const source = process.env.LOCAL_ASSESSMENT_FIXTURE_OUTPUT ?? '/tmp/cogentia-assessment-preview.json';
const output = process.env.LOCAL_USER_HIERARCHY_FIXTURE_OUTPUT ?? '/tmp/cogentia-user-hierarchy-preview.json';
if (!source.startsWith('/tmp/') || !output.startsWith('/tmp/') || source === output) throw new Error('Separate private /tmp credential files required.');
type Account = { id: string; label: string; loginAccount: string; password: string };
const existing = JSON.parse(await readFile(source, 'utf8')) as { backendUrl: string; databaseName: string; accounts: Account[] };
if (existing.backendUrl !== origin.origin || existing.databaseName !== 'cogentia-assessment-local') throw new Error('Local fixture identity mismatch.');
const admin = existing.accounts.find(account => account.id === 'admin');
if (!admin) throw new Error('Local assessment admin required.');
async function api<T>(path: string, token = '', method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(`${origin.origin}/api${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(15000) });
  const result = await response.json() as { data: T };
  if (!response.ok) throw new Error(`Fixture request failed: ${path} ${response.status}`);
  return result.data;
}
async function login(account: Account) { return api<{ token: string; user: { passwordResetRequired: boolean } }>('/auth/login', '', 'POST', { loginAccount: account.loginAccount, password: account.password }); }
const token = (await login(admin)).token;
let accounts: Account[] = [];
try {
  const saved = JSON.parse(await readFile(output, 'utf8')) as { backendUrl: string; databaseName: string; accounts: Account[] };
  if (saved.backendUrl !== origin.origin || saved.databaseName !== existing.databaseName) throw new Error('Saved hierarchy fixture identity mismatch.');
  accounts = saved.accounts.filter(account => account.id !== 'admin');
} catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
const users = await api<Array<{ id: string; loginAccount: string; managerUserId: string | null }>>('/users', token);
const expectedLogins = new Set(['root', 'lead', 'member', 'junior'].map(suffix => `local-hierarchy-${suffix}`));
if (new Set(accounts.map(account => account.loginAccount)).size !== accounts.length) throw new Error('Duplicate saved fixture accounts.');
for (const account of accounts) {
  if (!expectedLogins.has(account.loginAccount) || !account.label.startsWith('本地验收·层级') || users.find(user => user.loginAccount === account.loginAccount)?.id !== account.id) throw new Error('Saved account identity does not match the current local database.');
}
for (const user of users) {
  if (expectedLogins.has(user.loginAccount) && !accounts.some(account => account.id === user.id && account.loginAccount === user.loginAccount)) throw new Error('Existing fixture account has no saved credential; refusing writes.');
}
const roles = await api<Array<{ id: string }>>('/roles', token);
for (const [id, label, permission] of [
  ['hierarchy_local_all', '本地验收·查看全部下属', 'assessment.viewAllReports'],
  ['hierarchy_local_direct', '本地验收·查看直属下属', 'assessment.viewDirectReports'],
  ['hierarchy_local_self', '本地验收·仅查看本人', '']
]) {
  if (!roles.some(role => role.id === id)) await api('/roles', token, 'POST', { id, label, role: label, code: id.toUpperCase(), permissions: ['assessment.view', 'assessment.export', ...(permission ? [permission] : [])], visiblePages: ['assessment.documents'], status: '启用' });
}

for (const [suffix, label, roleId] of [
  ['root', '本地验收·层级负责人', 'hierarchy_local_all'],
  ['lead', '本地验收·层级主管', 'hierarchy_local_direct'],
  ['member', '本地验收·层级成员', 'hierarchy_local_self'],
  ['junior', '本地验收·层级专员', 'hierarchy_local_self']
]) {
  const loginAccount = `local-hierarchy-${suffix}`;
  let account = accounts.find(item => item.loginAccount === loginAccount);
  if (!account) {
    if (users.some(user => user.loginAccount === loginAccount)) throw new Error('Existing fixture account has no saved credential; refusing reset.');
    const password = randomBytes(24).toString('base64url');
    const user = await api<{ id: string }>('/users', token, 'POST', { loginAccount, name: label, roleId, initialPassword: password, status: '启用' });
    account = { id: user.id, label, loginAccount, password };
    accounts.push(account);
    await writeFile(output, JSON.stringify({ backendUrl: origin.origin, databaseName: existing.databaseName, accounts: [admin, ...accounts] }, null, 2), { mode: 0o600 });
  }
  const session = await login(account);
  if (session.user.passwordResetRequired) {
    // The same random password is already private; completing the mandatory initial reset preserves rerun credentials.
    const next = randomBytes(24).toString('base64url');
    await api('/auth/password', session.token, 'POST', { currentPassword: account.password, newPassword: next });
    account.password = next;
    await writeFile(output, JSON.stringify({ backendUrl: origin.origin, databaseName: existing.databaseName, accounts: [admin, ...accounts] }, null, 2), { mode: 0o600 });
  }
}
const bySuffix = (suffix: string) => accounts.find(account => account.loginAccount === `local-hierarchy-${suffix}`)!;
for (const [child, parent] of [['lead', 'root'], ['member', 'lead'], ['junior', 'member']]) {
  const rows = await api<Array<{ id: string; managerUserId: string | null }>>('/users', token);
  const user = rows.find(row => row.id === bySuffix(child).id)!;
  const manager = bySuffix(parent).id;
  if (user.managerUserId !== manager) await api(`/users/${encodeURIComponent(user.id)}`, token, 'PATCH', { managerUserId: manager, expectedManagerUserId: user.managerUserId });
}
const bindings = await api<{ employees: Array<{ id: string; name: string; employeeNo: string | null }>; bindings: Array<{ accountUserId: string; employeeId: string; active: boolean }> }>('/assessment/bindings', token);
for (const [suffix, name] of [['member', '本地验收·员工A'], ['junior', '本地验收·员工B']]) {
  const employee = bindings.employees.find(item => item.name === name);
  if (!employee) throw new Error(`Required synthetic source missing: ${name}`);
  const accountUserId = bySuffix(suffix).id;
  const old = bindings.bindings.find(item => item.accountUserId === accountUserId);
  if (!old || old.employeeId !== employee.id || !old.active) await api('/assessment/bindings', token, 'PUT', { accountUserId, employeeId: employee.id, active: true, expectedBinding: old ? { employeeId: old.employeeId, active: old.active } : null });
}
console.log(JSON.stringify({ output, users: accounts.map(({ id, label }) => ({ id, label })), sourceDocumentsChanged: false }));
