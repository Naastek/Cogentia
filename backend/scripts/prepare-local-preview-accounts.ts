import { randomBytes } from 'node:crypto';
import { chmod, readFile, stat, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { defaultRoleTemplates } from '../src/auth/defaultRoleTemplates.js';

const databaseName = 'cogentia-reconciliation-local';
export const localPreviewRequestTimeoutMs = 10_000;
const sourceFixturePath = '/tmp/cogentia-reconciliation-fixture.json';
const manifestPath = '/tmp/cogentia-local-preview.json';
const fixturePrefix = '本地验收·角色预览·';

type JsonRecord = Record<string, unknown>;

type Credential = {
  loginAccount: string;
  password: string;
};

type ReconciliationFixture = {
  accounts: Record<string, Credential & { name?: string; roleId?: string }>;
};

type PreviewAccount = {
  id: string;
  label: string;
  loginAccount: string;
  password: string;
};

type PreviewManifest = {
  backendUrl: string;
  databaseName: typeof databaseName;
  accounts: PreviewAccount[];
};

type UserRow = {
  id?: unknown;
  loginAccount?: unknown;
  name?: unknown;
  roleId?: unknown;
  status?: unknown;
};

type RoleRow = {
  id?: unknown;
  label?: unknown;
  status?: unknown;
};

export function previewApiBaseUrl(environment: NodeJS.ProcessEnv = process.env) {
  const raw = environment.API_BASE_URL?.trim();
  if (!raw) throw new Error('Refusing to run. API_BASE_URL must be an explicit loopback HTTP origin with a port.');
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('Refusing to run. API_BASE_URL must be a valid loopback HTTP origin with a port.');
  }
  if (parsed.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(parsed.hostname) || !parsed.port
    || parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash) {
    throw new Error('Refusing to run. API_BASE_URL must be an explicit HTTP origin on literal 127.0.0.1 or [::1], with a port and no path, credentials, query, or fragment.');
  }
  return parsed.origin;
}

export function assertLocalPreviewFixtureTarget(environment: NodeJS.ProcessEnv = process.env) {
  if (environment.CONFIRM_LOCAL_PREVIEW_FIXTURE !== 'YES') {
    throw new Error('Refusing to run. Set CONFIRM_LOCAL_PREVIEW_FIXTURE=YES for this explicit local-only account preview fixture.');
  }
  if (environment.NODE_ENV?.trim().toLowerCase() !== 'development') {
    throw new Error('Refusing to run. NODE_ENV must be exactly development.');
  }
  if (environment.COMPOSE_PROJECT_NAME !== 'cogentia-local') {
    throw new Error('Refusing to run. COMPOSE_PROJECT_NAME must be exactly cogentia-local.');
  }
  if (environment.PGDATABASE !== databaseName) {
    throw new Error('Refusing to run. PGDATABASE must be exactly cogentia-reconciliation-local.');
  }
  if (!['127.0.0.1', '::1'].includes(environment.PGHOST?.trim() ?? '')) {
    throw new Error('Refusing to run. PGHOST must be exactly 127.0.0.1 or ::1.');
  }
  if (environment.DATABASE_URL) {
    throw new Error('Refusing to run. DATABASE_URL is not accepted; provide explicit local PG variables.');
  }
  previewApiBaseUrl(environment);
}

function unwrap(value: unknown): JsonRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('API returned an invalid JSON object.');
  const record = value as JsonRecord;
  const data = record.data;
  return data && typeof data === 'object' && !Array.isArray(data) ? data as JsonRecord : record;
}

function unwrapRows(value: unknown): JsonRecord[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('API returned an invalid JSON payload.');
  const data = (value as JsonRecord).data;
  if (!Array.isArray(data)) throw new Error('API response did not include an array data payload.');
  return data.filter((item): item is JsonRecord => Boolean(item) && typeof item === 'object' && !Array.isArray(item));
}

export function localPreviewRequestSafety() {
  return { redirect: 'error' as const, signal: AbortSignal.timeout(localPreviewRequestTimeoutMs) };
}

let activeBackendUrl: string | undefined;

function requireActiveBackendUrl() {
  if (!activeBackendUrl) throw new Error('Refusing to send a request before the local preview backend URL is verified.');
  return activeBackendUrl;
}

async function request(path: string, options: { method?: string; token?: string; body?: unknown } = {}) {
  const response = await fetch(`${requireActiveBackendUrl()}${path}`, {
    method: options.method ?? 'GET',
    ...localPreviewRequestSafety(),
    headers: {
      ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
      ...(options.body === undefined ? {} : { 'content-type': 'application/json' })
    },
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) })
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const record = payload && typeof payload === 'object' ? payload as JsonRecord : {};
    const error = record.error && typeof record.error === 'object' && !Array.isArray(record.error)
      ? record.error as JsonRecord
      : record;
    throw new Error(`API ${options.method ?? 'GET'} ${path} failed (${response.status}): ${String(error.message ?? error.code ?? record.message ?? 'unknown error')}`);
  }
  return payload;
}

async function assertHealthyDevelopmentBackend() {
  const health = unwrap(await request('/health'));
  if (health.status !== 'ready' || health.environment !== 'development') {
    throw new Error('Refusing to run. The selected backend is not a ready development backend.');
  }
  assertLocalPreviewDatabaseIdentity(await request('/health/local-preview'));
}

export function assertLocalPreviewDatabaseIdentity(value: unknown) {
  const localPreviewHealth = unwrap(value);
  if (localPreviewHealth.eligible !== true || localPreviewHealth.databaseName !== databaseName) {
    throw new Error('Refusing to run. The selected backend did not prove its active local preview database identity.');
  }
}

function isCredential(value: unknown): value is Credential {
  return Boolean(value) && typeof value === 'object'
    && typeof (value as Credential).loginAccount === 'string' && Boolean((value as Credential).loginAccount)
    && typeof (value as Credential).password === 'string' && Boolean((value as Credential).password);
}

function hasExactKeys(value: object, keys: readonly string[]) {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
}

function currentUserId() {
  if (!process.getuid) throw new Error('Refusing to access the preview manifest without a current user id.');
  return process.getuid();
}

async function loadReconciliationFixture(): Promise<ReconciliationFixture> {
  const fixtureStat = await stat(sourceFixturePath);
  if ((fixtureStat.mode & 0o777) !== 0o600) {
    throw new Error(`Refusing to read ${sourceFixturePath}: credential fixture must have mode 0600.`);
  }
  const value = JSON.parse(await readFile(sourceFixturePath, 'utf8')) as ReconciliationFixture;
  if (!value.accounts || typeof value.accounts !== 'object') {
    throw new Error(`Refusing to read ${sourceFixturePath}: it does not contain fixture accounts.`);
  }
  return value;
}

function isPreviewAccount(value: unknown): value is PreviewAccount {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as PreviewAccount;
  return hasExactKeys(record, ['id', 'label', 'loginAccount', 'password'])
    && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(record.id)
    && ['id', 'label', 'loginAccount', 'password'].every((key) => typeof record[key as keyof PreviewAccount] === 'string' && Boolean(record[key as keyof PreviewAccount]));
}

async function loadManifest(apiBaseUrl: string): Promise<PreviewManifest | undefined> {
  try {
    const manifestStat = await stat(manifestPath);
    if ((manifestStat.mode & 0o777) !== 0o600) throw new Error(`Refusing to overwrite ${manifestPath}: it must have mode 0600.`);
    if (manifestStat.uid !== currentUserId()) throw new Error(`Refusing to overwrite ${manifestPath}: it must be owned by the current user.`);
    const value = JSON.parse(await readFile(manifestPath, 'utf8')) as PreviewManifest;
    if (!hasExactKeys(value, ['backendUrl', 'databaseName', 'accounts']) || value.backendUrl !== apiBaseUrl || value.databaseName !== databaseName || !Array.isArray(value.accounts) || value.accounts.some((account) => !isPreviewAccount(account))) {
      throw new Error(`Refusing to overwrite an incompatible preview manifest: ${manifestPath}`);
    }
    if (new Set(value.accounts.map((account) => account.id)).size !== value.accounts.length) {
      throw new Error(`Refusing to overwrite ${manifestPath}: account ids must be unique.`);
    }
    return value;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

async function writeManifest(manifest: PreviewManifest) {
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
  await chmod(manifestPath, 0o600);
  const manifestStat = await stat(manifestPath);
  if ((manifestStat.mode & 0o777) !== 0o600 || manifestStat.uid !== currentUserId()) {
    throw new Error(`Preview manifest ${manifestPath} must be current-user owned with mode 0600.`);
  }
}

function manifestAccount(existing: Map<string, PreviewAccount>, input: Omit<PreviewAccount, 'password'>): PreviewAccount {
  const previous = existing.get(input.id);
  if (previous) {
    if (previous.label !== input.label || previous.loginAccount !== input.loginAccount) {
      throw new Error(`Preview manifest account ${input.id} has a different label or login account; refusing to replace it.`);
    }
    return previous;
  }
  return { ...input, password: `local-preview-${randomBytes(24).toString('base64url')}` };
}

async function login(credentials: Credential) {
  const data = unwrap(await request('/api/auth/login', { method: 'POST', body: credentials }));
  if (typeof data.token !== 'string' || !data.token) throw new Error(`Login did not return a token for ${credentials.loginAccount}.`);
  return data.token;
}

async function authenticatePreviewAccount(credentials: Credential, options: { allowPasswordInitialization: boolean; accountId: string }) {
  let token = await login(credentials);
  const current = unwrap(await request('/api/auth/me', { token }));
  if (current.passwordResetRequired === true) {
    if (!options.allowPasswordInitialization) {
      throw new Error(`Fixture account ${options.accountId} still requires a password reset; refusing to modify an account this script did not create.`);
    }
    const changed = unwrap(await request('/api/auth/password', {
      method: 'POST', token, body: { currentPassword: credentials.password, newPassword: credentials.password }
    }));
    if (typeof changed.token !== 'string' || !changed.token) {
      throw new Error(`Password initialization failed for preview account ${options.accountId}.`);
    }
    token = changed.token;
  }
  return token;
}

async function usersByLogin(token: string) {
  return new Map(unwrapRows(await request('/api/users', { token })).map((row) => [String(row.loginAccount ?? ''), row as UserRow]));
}

function assertExistingFixtureAccount(users: Map<string, UserRow>, account: Credential & { roleId?: string }, roleId: string, fixtureKey: string) {
  const user = users.get(account.loginAccount);
  if (!user || user.roleId !== roleId || user.status !== '启用') {
    throw new Error(`Fixture account ${fixtureKey} is missing, disabled, or has a different role; refusing to modify existing users.`);
  }
}

async function enabledBuiltinRoles(token: string) {
  const builtinIds = new Set(defaultRoleTemplates.map((template) => template.id));
  return unwrapRows(await request('/api/roles', { token }))
    .map((row) => row as RoleRow)
    .filter((role) => typeof role.id === 'string' && typeof role.label === 'string' && builtinIds.has(role.id) && role.status === '启用')
    .map((role) => ({ id: role.id as string, label: role.label as string }));
}

async function ensurePreviewUser(token: string, account: PreviewAccount, roleId: string) {
  const existing = (await usersByLogin(token)).get(account.loginAccount);
  if (existing) {
    if (existing.name !== `${fixturePrefix}${account.label}` || existing.roleId !== roleId || existing.status !== '启用') {
      throw new Error(`Preview account ${account.id} already exists with a different name, role, or status; refusing to modify it.`);
    }
    await authenticatePreviewAccount(account, { allowPasswordInitialization: true, accountId: account.id });
    return;
  }
  await request('/api/users', {
    method: 'POST', token,
    body: {
      loginAccount: account.loginAccount,
      name: `${fixturePrefix}${account.label}`,
      roleId,
      initialPassword: account.password,
      status: '启用'
    }
  });
  await authenticatePreviewAccount(account, { allowPasswordInitialization: true, accountId: account.id });
}

function fixturePreviewAccount(
  manifestAccounts: Map<string, PreviewAccount>,
  fixture: ReconciliationFixture,
  fixtureKey: string,
  id: string,
  label: string
) {
  const credentials = fixture.accounts[fixtureKey];
  if (!isCredential(credentials)) throw new Error(`The reconciliation fixture does not contain a usable ${fixtureKey} account.`);
  const previous = manifestAccounts.get(id);
  if (previous && (previous.label !== label || previous.loginAccount !== credentials.loginAccount || previous.password !== credentials.password)) {
    throw new Error(`Preview manifest ${id} does not match the persisted reconciliation fixture credential.`);
  }
  const account = previous ?? { id, label, loginAccount: credentials.loginAccount, password: credentials.password };
  manifestAccounts.set(id, account);
  return account;
}

async function main() {
  assertLocalPreviewFixtureTarget();
  activeBackendUrl = previewApiBaseUrl();
  await assertHealthyDevelopmentBackend();

  const fixture = await loadReconciliationFixture();
  const existingManifest = await loadManifest(activeBackendUrl);
  const manifest: PreviewManifest = existingManifest ?? {
    backendUrl: activeBackendUrl,
    databaseName,
    accounts: []
  };
  const manifestAccounts = new Map(manifest.accounts.map((account) => [account.id, account]));
  const admin = fixturePreviewAccount(manifestAccounts, fixture, 'admin', 'admin', '系统管理员');
  const ecommerceManager = fixturePreviewAccount(manifestAccounts, fixture, 'owner', 'ecommerce_manager', '电商经理');
  const salesAssistant = fixturePreviewAccount(manifestAccounts, fixture, 'salesAssistant', 'sales-assistant', '销售助理');
  const readOnly = fixturePreviewAccount(manifestAccounts, fixture, 'readOnly', 'read-only', '只读（无金额）');

  const adminToken = await authenticatePreviewAccount(admin, { allowPasswordInitialization: false, accountId: 'admin' });
  const existingUsers = await usersByLogin(adminToken);
  assertExistingFixtureAccount(existingUsers, fixture.accounts.admin, 'system_admin', 'admin');
  assertExistingFixtureAccount(existingUsers, fixture.accounts.owner, 'ecommerce_manager', 'owner');
  assertExistingFixtureAccount(existingUsers, fixture.accounts.salesAssistant, 'sales_assistant', 'salesAssistant');
  assertExistingFixtureAccount(existingUsers, fixture.accounts.readOnly, String(fixture.accounts.readOnly?.roleId ?? ''), 'readOnly');
  await authenticatePreviewAccount(ecommerceManager, { allowPasswordInitialization: false, accountId: 'ecommerce_manager' });
  await authenticatePreviewAccount(salesAssistant, { allowPasswordInitialization: false, accountId: 'sales-assistant' });
  await authenticatePreviewAccount(readOnly, { allowPasswordInitialization: false, accountId: 'read-only' });

  const reusedAccounts = [admin, ecommerceManager, salesAssistant, readOnly];
  const reusedBuiltinRoleIds = new Set(['system_admin', 'ecommerce_manager', 'sales_assistant']);
  const roles = await enabledBuiltinRoles(adminToken);
  const previewAccounts = roles
    .filter((role) => !reusedBuiltinRoleIds.has(role.id))
    .map((role) => ({ role, account: manifestAccount(manifestAccounts, {
      id: role.id,
      label: role.label,
      loginAccount: `local-preview-${role.id}`
    }) }));

  manifest.accounts = [
    ...reusedAccounts,
    ...previewAccounts.map(({ account }) => account)
  ];
  await writeManifest(manifest);

  for (const { role, account } of previewAccounts) {
    await ensurePreviewUser(adminToken, account, role.id);
  }
  await writeManifest(manifest);
  console.info(`Local preview accounts ready: reused ${reusedAccounts.length}; created or verified ${previewAccounts.length} enabled built-in role accounts. Credentials were written only to the 0600 preview manifest.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
