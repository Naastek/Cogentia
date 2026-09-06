import { randomBytes } from 'node:crypto';
import { chmod, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { bootstrapInitialAdmin } from '../src/db/bootstrapAdmin.js';
import { loadConfig } from '../src/config.js';
import { openStagingDatabase, queryOne, type StagingDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { seedStagingDatabase } from '../src/db/seed.js';

const fixturePrefix = '本地验收·权限角色·';
const outputEnvironmentKey = 'LOCAL_ROLES_FIXTURE_OUTPUT';
const fixtureVersion = 1;

type Credentials = {
  loginAccount: string;
  password: string;
  name: string;
  roleId: string;
};

type StoredFixture = {
  version: typeof fixtureVersion;
  generatedAt: string;
  apiBaseUrl: string;
  accounts: Record<string, Credentials>;
  ids?: Record<string, string>;
};

type JsonRecord = Record<string, unknown>;

type RoleTemplate = {
  id: string;
  label: string;
  permissions: string[];
};

export function localRolesApiBaseUrl(environment: NodeJS.ProcessEnv = process.env) {
  const raw = environment.API_BASE_URL?.trim() || 'http://127.0.0.1:3001';
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('Refusing to run. API_BASE_URL must be a valid loopback HTTP origin.');
  }
  if (parsed.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname)) {
    throw new Error('Refusing to run. API_BASE_URL must use HTTP on 127.0.0.1, localhost, or ::1.');
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash || parsed.pathname !== '/') {
    throw new Error('Refusing to run. API_BASE_URL must be an origin only, without credentials, path, query, or fragment.');
  }
  return parsed.origin;
}

export function assertLocalRolesFixtureTarget(environment: NodeJS.ProcessEnv = process.env) {
  if (environment.CONFIRM_LOCAL_ROLES_FIXTURE !== 'YES') {
    throw new Error('Refusing to run. Set CONFIRM_LOCAL_ROLES_FIXTURE=YES for this explicit local-only acceptance fixture.');
  }
  if (environment.NODE_ENV?.trim().toLowerCase() === 'production') {
    throw new Error('Refusing to run. NODE_ENV=production is never a valid local fixture target.');
  }
  if (environment.COMPOSE_PROJECT_NAME !== 'cogentia-local') {
    throw new Error('Refusing to run. COMPOSE_PROJECT_NAME must be exactly cogentia-local.');
  }
  if (environment.PGDATABASE !== 'cogentia-roles-local') {
    throw new Error('Refusing to run. PGDATABASE must be exactly cogentia-roles-local.');
  }
  if (!['127.0.0.1', 'localhost', '::1'].includes(environment.PGHOST?.trim() ?? '')) {
    throw new Error('Refusing to run. PGHOST must be exactly 127.0.0.1, localhost, or ::1.');
  }
  if (environment.DATABASE_URL) {
    throw new Error('Refusing to run. DATABASE_URL is not accepted; provide explicit local PG variables.');
  }
  localRolesApiBaseUrl(environment);
  const combined = [environment.PGDATABASE, environment.PGHOST, environment.API_BASE_URL, environment.NODE_ENV].join(' ').toLowerCase();
  if (/(^|[^a-z])(prod|production|staging)([^a-z]|$)/.test(combined)) {
    throw new Error('Refusing to run. Production and staging targets are never valid fixture targets.');
  }
}

function requiredOutputPath(environment: NodeJS.ProcessEnv) {
  const value = environment[outputEnvironmentKey]?.trim();
  if (!value) throw new Error(`Refusing to run. ${outputEnvironmentKey} must name a user-selected credential output file.`);
  return resolve(value);
}

function randomPassword() {
  return `local-roles-${randomBytes(24).toString('base64url')}`;
}

async function loadStoredFixture(path: string): Promise<StoredFixture | undefined> {
  try {
    const value = JSON.parse(await readFile(path, 'utf8')) as StoredFixture;
    if (value?.version !== fixtureVersion || !value.accounts || typeof value.accounts !== 'object') {
      throw new Error(`Refusing to overwrite an incompatible fixture credential file: ${path}`);
    }
    return value;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

async function writeStoredFixture(path: string, value: StoredFixture) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  await chmod(path, 0o600);
  if (((await stat(path)).mode & 0o777) !== 0o600) {
    throw new Error(`Credential file ${path} must have mode 0600.`);
  }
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

async function request(baseUrl: string, path: string, options: { method?: string; token?: string; body?: unknown } = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? 'GET',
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

async function login(baseUrl: string, credentials: Credentials) {
  const data = unwrap(await request(baseUrl, '/api/auth/login', {
    method: 'POST', body: { loginAccount: credentials.loginAccount, password: credentials.password }
  }));
  if (typeof data.token !== 'string' || !data.token) throw new Error(`Login did not return a token for ${credentials.loginAccount}.`);
  return data.token;
}

async function ensurePasswordReady(baseUrl: string, credentials: Credentials) {
  let token = await login(baseUrl, credentials);
  const me = unwrap(await request(baseUrl, '/api/auth/me', { token }));
  if (me.passwordResetRequired === true) {
    const changed = unwrap(await request(baseUrl, '/api/auth/password', {
      method: 'POST', token, body: { currentPassword: credentials.password, newPassword: credentials.password }
    }));
    if (typeof changed.token !== 'string' || !changed.token) throw new Error(`Password initialization failed for ${credentials.loginAccount}.`);
    token = changed.token;
  }
  return token;
}

async function countUsers(database: StagingDatabase) {
  return Number((await queryOne<{ count: string }>(database, 'SELECT COUNT(*)::text AS count FROM users'))?.count ?? 0);
}

async function ensureBootstrapAdmin(database: StagingDatabase, stored: StoredFixture): Promise<Credentials> {
  const previous = stored.accounts.bootstrapAdmin;
  if (await countUsers(database) > 0) {
    if (!previous) {
      throw new Error(`The local database already has users. Reuse its original ${outputEnvironmentKey} file; this fixture never assumes credentials for an existing account.`);
    }
    return previous;
  }
  const credentials = previous ?? {
    loginAccount: 'local-roles-bootstrap-admin', password: randomPassword(), name: `${fixturePrefix}引导管理员`, roleId: 'system_admin'
  };
  stored.accounts.bootstrapAdmin = credentials;
  await bootstrapInitialAdmin(database, {
    id: 'U-LOCAL-ROLES-BOOTSTRAP-ADMIN', loginAccount: credentials.loginAccount, name: credentials.name,
    initialPassword: credentials.password, roleId: credentials.roleId
  });
  return credentials;
}

async function rolesById(baseUrl: string, token: string) {
  return new Map(unwrapRows(await request(baseUrl, '/api/roles', { token })).map((role) => [String(role.id ?? ''), role]));
}

async function usersByLogin(baseUrl: string, token: string) {
  return new Map(unwrapRows(await request(baseUrl, '/api/users', { token })).map((user) => [String(user.loginAccount ?? ''), user]));
}

function stringPermissions(row: JsonRecord) {
  const permissions = row.permissions;
  if (!Array.isArray(permissions) || permissions.some((permission) => typeof permission !== 'string')) {
    throw new Error(`Fixture role ${String(row.id ?? '')} has an invalid permissions payload.`);
  }
  return permissions;
}

function exactPermissions(left: string[], right: string[]) {
  return left.length === right.length && left.every((permission) => right.includes(permission)) && right.every((permission) => left.includes(permission));
}

async function ensureRole(baseUrl: string, adminToken: string, input: { id: string; label: string; code: string; permissions: string[] }) {
  const existing = (await rolesById(baseUrl, adminToken)).get(input.id);
  if (existing) {
    if (existing.label !== input.label || !exactPermissions(stringPermissions(existing), input.permissions)) {
      throw new Error(`Fixture role ${input.id} already exists with a different label or permission set; refusing to overwrite it.`);
    }
    if (existing.status !== '启用') throw new Error(`Fixture role ${input.id} is disabled; refusing to change it.`);
    return String(existing.id);
  }
  const created = unwrap(await request(baseUrl, '/api/roles', {
    method: 'POST', token: adminToken, body: { ...input, status: '启用' }
  }));
  if (created.id !== input.id) throw new Error(`Creating fixture role ${input.id} returned an unexpected id.`);
  return input.id;
}

async function ensureUser(
  baseUrl: string,
  adminToken: string,
  stored: StoredFixture,
  outputPath: string,
  key: string,
  input: Omit<Credentials, 'password'>
) {
  const existing = (await usersByLogin(baseUrl, adminToken)).get(input.loginAccount);
  const prior = stored.accounts[key];
  if (existing) {
    if (!prior) throw new Error(`Fixture account ${input.loginAccount} exists but its credential is absent from ${outputEnvironmentKey}.`);
    if (existing.roleId !== input.roleId || existing.name !== input.name) {
      throw new Error(`Fixture account ${input.loginAccount} exists with a different role or name; refusing to modify it.`);
    }
    const id = String(existing.id ?? '');
    if (!id) throw new Error(`Fixture account ${input.loginAccount} did not return an id.`);
    return { credentials: prior, id };
  }
  const credentials: Credentials = { ...input, password: randomPassword() };
  stored.accounts[key] = credentials;
  await writeStoredFixture(outputPath, stored);
  const created = unwrap(await request(baseUrl, '/api/users', {
    method: 'POST', token: adminToken, body: {
      loginAccount: credentials.loginAccount, name: credentials.name, roleId: credentials.roleId,
      initialPassword: credentials.password, status: '启用'
    }
  }));
  const id = String(created.id ?? '');
  if (!id) throw new Error(`Creating fixture user ${credentials.loginAccount} did not return an id.`);
  await ensurePasswordReady(baseUrl, credentials);
  return { credentials, id };
}

async function salesAssistantTemplate(baseUrl: string, adminToken: string): Promise<RoleTemplate> {
  const rows = unwrapRows(await request(baseUrl, '/api/role-templates', { token: adminToken }));
  const row = rows.find((template) => template.id === 'sales_assistant');
  if (!row || typeof row.label !== 'string') throw new Error('The API did not return the sales_assistant role template.');
  return { id: 'sales_assistant', label: row.label, permissions: stringPermissions(row) };
}

async function ensureDisabledRoleAndUser(baseUrl: string, adminToken: string, stored: StoredFixture, outputPath: string) {
  const input = {
    id: 'local_roles_disabled_role', label: `${fixturePrefix}停用角色`, code: 'LRDIS', permissions: ['dashboard.view']
  };
  const roles = await rolesById(baseUrl, adminToken);
  const existing = roles.get(input.id);
  if (!existing) {
    await ensureRole(baseUrl, adminToken, input);
    await ensureUser(baseUrl, adminToken, stored, outputPath, 'disabledRoleUser', {
      loginAccount: 'local-roles-disabled-user', name: `${fixturePrefix}停用角色绑定用户`, roleId: input.id
    });
  } else {
    if (existing.label !== input.label || !exactPermissions(stringPermissions(existing), input.permissions)) {
      throw new Error(`Fixture role ${input.id} already exists with a different label or permission set; refusing to overwrite it.`);
    }
    const users = await usersByLogin(baseUrl, adminToken);
    const user = users.get('local-roles-disabled-user');
    if (!user) {
      if (existing.status !== '启用') throw new Error(`Fixture disabled role ${input.id} has no fixture user; refusing to re-enable it.`);
      await ensureUser(baseUrl, adminToken, stored, outputPath, 'disabledRoleUser', {
        loginAccount: 'local-roles-disabled-user', name: `${fixturePrefix}停用角色绑定用户`, roleId: input.id
      });
    } else {
      const prior = stored.accounts.disabledRoleUser;
      if (!prior || user.roleId !== input.id || user.name !== `${fixturePrefix}停用角色绑定用户`) {
        throw new Error(`Fixture disabled-role user exists without matching stored credentials and identity; refusing to modify it.`);
      }
    }
  }
  const current = (await rolesById(baseUrl, adminToken)).get(input.id);
  if (!current) throw new Error(`Fixture role ${input.id} is missing after setup.`);
  if (current.status === '启用') {
    await request(baseUrl, `/api/roles/${encodeURIComponent(input.id)}`, { method: 'PATCH', token: adminToken, body: { status: '停用' } });
  } else if (current.status !== '停用') {
    throw new Error(`Fixture role ${input.id} has an invalid status; refusing to modify it.`);
  }
  const disabledUser = (await usersByLogin(baseUrl, adminToken)).get('local-roles-disabled-user');
  if (!disabledUser?.id) throw new Error('Fixture disabled-role user is missing after setup.');
  return { roleId: input.id, userId: String(disabledUser.id) };
}

async function seedFixture() {
  assertLocalRolesFixtureTarget();
  const outputPath = requiredOutputPath(process.env);
  const baseUrl = localRolesApiBaseUrl();
  const stored = (await loadStoredFixture(outputPath)) ?? {
    version: fixtureVersion, generatedAt: new Date().toISOString(), apiBaseUrl: baseUrl, accounts: {}
  };
  const database = openStagingDatabase(loadConfig().databaseUrl);
  try {
    await runMigrations(database);
    await seedStagingDatabase(database);
    const bootstrapAdmin = await ensureBootstrapAdmin(database, stored);
    stored.accounts.bootstrapAdmin = bootstrapAdmin;
    await writeStoredFixture(outputPath, stored);

    const bootstrapToken = await ensurePasswordReady(baseUrl, bootstrapAdmin);
    const permissionAdmin = await ensureUser(baseUrl, bootstrapToken, stored, outputPath, 'permissionAdmin', {
      loginAccount: 'local-roles-permission-admin', name: `${fixturePrefix}权限管理员`, roleId: 'system_admin'
    });
    const adminToken = await ensurePasswordReady(baseUrl, permissionAdmin.credentials);

    const salesReadOnlyRoleId = await ensureRole(baseUrl, adminToken, {
      id: 'local_roles_sales_read_only', label: `${fixturePrefix}销售只读`, code: 'LRSRO', permissions: ['dashboard.view', 'outbound.view']
    });
    const roleAdministratorRoleId = await ensureRole(baseUrl, adminToken, {
      id: 'local_roles_role_administrator', label: `${fixturePrefix}角色管理员`, code: 'LRADM', permissions: ['system.view', 'role.manage', 'user.manage', 'dashboard.view']
    });
    const template = await salesAssistantTemplate(baseUrl, adminToken);
    const salesAssistantTemplateRoleId = await ensureRole(baseUrl, adminToken, {
      id: 'local_roles_sales_assistant_template', label: `${fixturePrefix}${template.label}模板副本`, code: 'LRSAT', permissions: template.permissions
    });
    const disabled = await ensureDisabledRoleAndUser(baseUrl, adminToken, stored, outputPath);

    const salesReadOnly = await ensureUser(baseUrl, adminToken, stored, outputPath, 'salesReadOnly', {
      loginAccount: 'local-roles-sales-read-only', name: `${fixturePrefix}销售只读`, roleId: salesReadOnlyRoleId
    });
    const roleAdministrator = await ensureUser(baseUrl, adminToken, stored, outputPath, 'roleAdministrator', {
      loginAccount: 'local-roles-role-administrator', name: `${fixturePrefix}角色管理员`, roleId: roleAdministratorRoleId
    });
    const salesAssistantTemplateUser = await ensureUser(baseUrl, adminToken, stored, outputPath, 'salesAssistantTemplate', {
      loginAccount: 'local-roles-sales-assistant-template', name: `${fixturePrefix}销售助理模板副本`, roleId: salesAssistantTemplateRoleId
    });

    stored.generatedAt = new Date().toISOString();
    stored.apiBaseUrl = baseUrl;
    stored.ids = {
      bootstrapAdmin: 'U-LOCAL-ROLES-BOOTSTRAP-ADMIN', permissionAdmin: permissionAdmin.id,
      salesReadOnlyRole: salesReadOnlyRoleId, salesReadOnlyUser: salesReadOnly.id,
      roleAdministratorRole: roleAdministratorRoleId, roleAdministratorUser: roleAdministrator.id,
      disabledRole: disabled.roleId, disabledRoleUser: disabled.userId, salesAssistantTemplateRole: salesAssistantTemplateRoleId,
      salesAssistantTemplateUser: salesAssistantTemplateUser.id
    };
    await writeStoredFixture(outputPath, stored);
    console.info(`Local roles fixture ready at ${baseUrl}. Names, ids, and credentials are in the selected 0600 output file; no credentials were printed.`);
  } finally {
    await database.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await seedFixture();
}
