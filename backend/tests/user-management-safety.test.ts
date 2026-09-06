import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { deriveAccessProfile } from '../src/auth/accessProfile.js';
import { hashPassword, verifyPassword } from '../src/auth/password.js';
import { openStagingDatabase, type PostgresExecutor, type StagingDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { createPostgresRepositories } from '../src/db/repositories/postgresRepositories.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';

const openDatabases: StagingDatabase[] = [];

function storedJson<T>(value: unknown): T {
  return (typeof value === 'string' ? JSON.parse(value) : value) as T;
}

async function openCase() {
  const database = openStagingDatabase(await testDatabaseUrl(`user-management-safety-${randomUUID()}`));
  openDatabases.push(database);
  await runMigrations(database);
  return { database, repositories: createPostgresRepositories(database) };
}

async function secondRepositories(database: StagingDatabase) {
  const concurrent = openStagingDatabase(database.databaseUrl);
  openDatabases.push(concurrent);
  return createPostgresRepositories(concurrent);
}

async function insertRole(database: StagingDatabase, input: {
  id: string;
  label: string;
  code: string;
  permissions?: string[];
  status?: '启用' | '停用';
}) {
  const permissions = input.permissions ?? ['dashboard.view'];
  const role = {
    ...input,
    name: input.label,
    role: input.label,
    permissions,
    status: input.status ?? '启用',
    accessProfile: deriveAccessProfile(permissions)
  };
  await database.database
    .prepare('INSERT INTO roles (id, label, name, permissions_json, data_json) VALUES (?, ?, ?, ?, ?)')
    .run(role.id, role.label, role.name, JSON.stringify(permissions), JSON.stringify(role));
}

async function insertUser(database: StagingDatabase, input: {
  id: string;
  loginAccount: string;
  name: string;
  roleId: string;
  roleLabel: string;
  roleCode: string;
  status?: '启用' | '停用';
  passwordHash?: string | null;
}) {
  const status = input.status ?? '启用';
  const user = {
    ...input,
    email: input.loginAccount,
    role: input.roleLabel,
    status,
    tokenVersion: 0,
    passwordResetRequired: false
  };
  await database.database
    .prepare(`INSERT INTO users (id, email, name, role_id, password_hash, status, data_json)
      VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(user.id, user.loginAccount, user.name, user.roleId, input.passwordHash ?? null, status, JSON.stringify(user));
}

async function insertManagementFixtures(database: StagingDatabase, adminIds: string[]) {
  await insertRole(database, {
    id: 'system_admin',
    label: '系统管理员',
    code: 'ADMIN',
    permissions: ['dashboard.view', 'system.view', 'user.manage', 'role.manage', 'audit.view']
  });
  await insertRole(database, { id: 'staff', label: '普通成员', code: 'STAFF' });
  for (const [index, id] of adminIds.entries()) {
    await insertUser(database, {
      id,
      loginAccount: `admin-${index + 1}`,
      name: `管理员 ${index + 1}`,
      roleId: 'system_admin',
      roleLabel: '系统管理员',
      roleCode: 'ADMIN'
    });
  }
}

async function insertLimitedManager(database: StagingDatabase, options: { roleManage?: boolean } = {}) {
  const permissions = ['dashboard.view', 'system.view', 'user.manage'];
  if (options.roleManage) permissions.push('role.manage');
  await insertRole(database, { id: 'limited_manager', label: '受限管理员', code: 'LIMITED', permissions });
  await insertUser(database, {
    id: 'U-LIMITED-MANAGER',
    loginAccount: 'limited-manager',
    name: '受限管理员',
    roleId: 'limited_manager',
    roleLabel: '受限管理员',
    roleCode: 'LIMITED'
  });
}

async function queueBehindManagementMutation<T>(
  database: StagingDatabase,
  mutation: (transaction: PostgresExecutor) => Promise<void>,
  operation: () => Promise<T>
) {
  const blocker = openStagingDatabase(database.databaseUrl);
  openDatabases.push(blocker);
  let markLockAcquired: (() => void) | undefined;
  let releaseLock: (() => void) | undefined;
  const lockAcquired = new Promise<void>((resolve) => { markLockAcquired = resolve; });
  const lockRelease = new Promise<void>((resolve) => { releaseLock = resolve; });
  let blockingError: unknown;
  const blocking = blocker.transaction(async (transaction) => {
    await transaction.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['system-admin-membership']);
    await mutation(transaction);
    markLockAcquired?.();
    await lockRelease;
  }).catch((error: unknown) => {
    blockingError = error;
    markLockAcquired?.();
  });
  await lockAcquired;
  if (blockingError) throw blockingError;
  let settled = false;
  const queued = operation().finally(() => { settled = true; });
  await new Promise((resolve) => setTimeout(resolve, 40));
  const settledBeforeRelease = settled;
  releaseLock?.();
  await blocking;
  if (blockingError) throw blockingError;
  expect(settledBeforeRelease).toBe(false);
  return queued;
}

afterEach(async () => {
  while (openDatabases.length > 0) await openDatabases.pop()?.close();
});

describe('user management safety', () => {
  it('rejects disabling, demoting, or deleting the last active system administrator', async () => {
    const { database, repositories } = await openCase();
    await insertManagementFixtures(database, ['U-ADMIN-ONLY']);

    await expect(repositories.users.updateUser('U-ADMIN-ONLY', { status: '停用' }, 'operator'))
      .rejects.toThrow('LAST_ACTIVE_ADMIN');
    await expect(repositories.users.updateUser('U-ADMIN-ONLY', { roleId: 'staff' }, 'operator'))
      .rejects.toThrow('LAST_ACTIVE_ADMIN');
    await expect(repositories.users.deleteUser('U-ADMIN-ONLY', 'operator'))
      .rejects.toThrow('LAST_ACTIVE_ADMIN');

    const stored = (await database.query<{ role_id: string; status: string }>(
      'SELECT role_id, status FROM users WHERE id = $1',
      ['U-ADMIN-ONLY']
    )).rows[0];
    expect(stored).toEqual({ role_id: 'system_admin', status: '启用' });
  });

  it('allows one of two active system administrators to be disabled', async () => {
    const { database, repositories } = await openCase();
    await insertManagementFixtures(database, ['U-ADMIN-1', 'U-ADMIN-2']);

    await expect(repositories.users.updateUser('U-ADMIN-1', { status: '停用' }, 'operator'))
      .resolves.toEqual(expect.objectContaining({ id: 'U-ADMIN-1', status: '停用' }));

    const active = await database.query<{ id: string }>(
      "SELECT id FROM users WHERE role_id = 'system_admin' AND status = '启用' ORDER BY id"
    );
    expect(active.rows).toEqual([{ id: 'U-ADMIN-2' }]);
  });

  it('serializes concurrent demotions so at least one active system administrator remains', async () => {
    const { database, repositories } = await openCase();
    await insertManagementFixtures(database, ['U-ADMIN-A', 'U-ADMIN-B']);
    const concurrent = await secondRepositories(database);

    const results = await Promise.allSettled([
      repositories.users.updateUser('U-ADMIN-A', { roleId: 'staff' }, 'operator-a'),
      concurrent.users.updateUser('U-ADMIN-B', { roleId: 'staff' }, 'operator-b')
    ]);

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((result) => result.status === 'rejected') as PromiseRejectedResult;
    expect(rejected.reason).toEqual(expect.objectContaining({ message: 'LAST_ACTIVE_ADMIN' }));
    const active = await database.query<{ id: string }>(
      "SELECT id FROM users WHERE role_id = 'system_admin' AND status = '启用'"
    );
    expect(active.rows).toHaveLength(1);
  });

  it('keeps the system administrator role enabled', async () => {
    const { database, repositories } = await openCase();
    await insertManagementFixtures(database, ['U-ADMIN-ONLY']);

    await expect(repositories.users.updateRole('system_admin', { status: '停用' }, 'operator'))
      .rejects.toThrow('LAST_ACTIVE_ADMIN');

    const stored = (await database.query<{ data_json: unknown }>(
      "SELECT data_json FROM roles WHERE id = 'system_admin'"
    )).rows[0];
    expect(storedJson<{ status: string }>(stored.data_json).status).toBe('启用');
  });

  it('derives the persisted access profile from the final permission set', async () => {
    const { database, repositories } = await openCase();
    const initialPermissions = ['dashboard.view', 'system.view', 'user.manage'];
    const created = await repositories.users.createRole({
      id: 'profile_consistency',
      label: '权限一致性角色',
      code: 'PROFILE',
      permissions: initialPermissions,
      accessProfile: { dashboard: 'none', systemUsers: 'none' }
    }, 'operator');
    expect(created.accessProfile).toEqual(deriveAccessProfile(initialPermissions));

    const finalPermissions = ['dashboard.view', 'system.view', 'role.manage'];
    const updated = await repositories.users.updateRole('profile_consistency', {
      permissions: finalPermissions,
      accessProfile: { dashboard: 'none', systemRoles: 'none' }
    }, 'operator');
    expect(updated?.accessProfile).toEqual(deriveAccessProfile(finalPermissions));

    const stored = (await database.query<{ permissions_json: unknown; data_json: unknown }>(
      "SELECT permissions_json, data_json FROM roles WHERE id = 'profile_consistency'"
    )).rows[0];
    const storedPermissions = storedJson<string[]>(stored.permissions_json);
    const storedRole = storedJson<{ permissions: string[]; accessProfile: Record<string, string> }>(stored.data_json);
    expect(storedPermissions).toEqual(finalPermissions);
    expect(storedRole.permissions).toEqual(storedPermissions);
    expect(storedRole.accessProfile).toEqual(deriveAccessProfile(storedPermissions));
  });

  it('rechecks a queued actor and refuses a password reset after user management permission is revoked', async () => {
    const { database, repositories } = await openCase();
    await insertManagementFixtures(database, ['U-SYSTEM-ADMIN']);
    await insertLimitedManager(database);
    const originalPasswordHash = hashPassword('OriginalPassword123!');
    await insertUser(database, {
      id: 'U-RESET-TARGET',
      loginAccount: 'reset-target',
      name: '待重置成员',
      roleId: 'staff',
      roleLabel: '普通成员',
      roleCode: 'STAFF',
      passwordHash: originalPasswordHash
    });

    await expect(queueBehindManagementMutation(database, async (transaction) => {
      await transaction.query("UPDATE users SET role_id = 'staff' WHERE id = 'U-LIMITED-MANAGER'");
    }, () => repositories.users.updateUser(
      'U-RESET-TARGET',
      { initialPassword: 'UnauthorizedReset456!' },
      '受限管理员',
      { actorId: 'U-LIMITED-MANAGER' }
    ))).rejects.toThrow('USER_MANAGEMENT_FORBIDDEN');

    const stored = (await database.query<{ password_hash: string }>(
      "SELECT password_hash FROM users WHERE id = 'U-RESET-TARGET'"
    )).rows[0];
    expect(verifyPassword('OriginalPassword123!', stored.password_hash)).toBe(true);
    expect(verifyPassword('UnauthorizedReset456!', stored.password_hash)).toBe(false);
  });

  it('rechecks a queued target and refuses deletion after the target becomes a system administrator', async () => {
    const { database, repositories } = await openCase();
    await insertManagementFixtures(database, ['U-SYSTEM-ADMIN']);
    await insertLimitedManager(database);
    await insertUser(database, {
      id: 'U-DELETE-TARGET',
      loginAccount: 'delete-target',
      name: '待删除成员',
      roleId: 'staff',
      roleLabel: '普通成员',
      roleCode: 'STAFF'
    });

    await expect(queueBehindManagementMutation(database, async (transaction) => {
      await transaction.query("UPDATE users SET role_id = 'system_admin' WHERE id = 'U-DELETE-TARGET'");
    }, () => repositories.users.deleteUser(
      'U-DELETE-TARGET',
      '受限管理员',
      { actorId: 'U-LIMITED-MANAGER' }
    ))).rejects.toThrow('USER_ROLE_ASSIGNMENT_FORBIDDEN');

    const stored = await database.query<{ role_id: string }>(
      "SELECT role_id FROM users WHERE id = 'U-DELETE-TARGET'"
    );
    expect(stored.rows).toEqual([{ role_id: 'system_admin' }]);
  });

  it('enforces self-account security checks again inside the write transaction', async () => {
    const { database, repositories } = await openCase();
    await insertManagementFixtures(database, ['U-SYSTEM-ADMIN']);
    await insertLimitedManager(database);

    await expect(repositories.users.updateUser(
      'U-LIMITED-MANAGER',
      { status: '停用' },
      '受限管理员',
      { actorId: 'U-LIMITED-MANAGER' }
    )).rejects.toThrow('SELF_USER_SECURITY_UPDATE_FORBIDDEN');
    await expect(repositories.users.updateUser(
      'U-LIMITED-MANAGER',
      { initialPassword: 'SelfResetForbidden123!' },
      '受限管理员',
      { actorId: 'U-LIMITED-MANAGER' }
    )).rejects.toThrow('SELF_USER_SECURITY_UPDATE_FORBIDDEN');
    await expect(repositories.users.deleteUser(
      'U-LIMITED-MANAGER',
      '受限管理员',
      { actorId: 'U-LIMITED-MANAGER' }
    )).rejects.toThrow('SELF_USER_DELETE_FORBIDDEN');
  });

  it('prevents a limited user manager from assigning reserved permissions while allowing a system administrator', async () => {
    const { database, repositories } = await openCase();
    await insertManagementFixtures(database, ['U-SYSTEM-ADMIN']);
    await insertLimitedManager(database);
    await insertRole(database, {
      id: 'sensitive_reader',
      label: '敏感字段角色',
      code: 'SENSITIVE',
      permissions: ['dashboard.view', 'cost.field.view']
    });

    await expect(repositories.users.createUser({
      loginAccount: 'limited-sensitive-assignment',
      name: '越权分配成员',
      roleId: 'sensitive_reader'
    }, '受限管理员', { actorId: 'U-LIMITED-MANAGER' }))
      .rejects.toThrow('USER_ROLE_ASSIGNMENT_FORBIDDEN');

    await expect(repositories.users.createUser({
      loginAccount: 'system-sensitive-assignment',
      name: '系统分配成员',
      roleId: 'sensitive_reader'
    }, '系统管理员', { actorId: 'U-SYSTEM-ADMIN' }))
      .resolves.toEqual(expect.objectContaining({ roleId: 'sensitive_reader' }));
  });

  it('rechecks role-management authority after the global management lock and enforces role boundaries', async () => {
    const { database, repositories } = await openCase();
    await insertManagementFixtures(database, ['U-SYSTEM-ADMIN']);
    await insertLimitedManager(database, { roleManage: true });

    await expect(repositories.users.createRole({
      id: 'reserved_permission_role',
      label: '越权角色',
      code: 'RESERVED',
      permissions: ['dashboard.view', 'cost.field.view']
    }, '受限管理员', { actorId: 'U-LIMITED-MANAGER' }))
      .rejects.toThrow('ROLE_PERMISSION_ESCALATION');
    await expect(repositories.users.updateRole(
      'limited_manager',
      { visiblePages: ['dashboard.overview'] },
      '受限管理员',
      { actorId: 'U-LIMITED-MANAGER' }
    )).rejects.toThrow('SELF_ROLE_VISIBILITY_UPDATE_FORBIDDEN');
    await expect(repositories.users.updateRole(
      'system_admin',
      { name: '不可修改' },
      '系统管理员',
      { actorId: 'U-SYSTEM-ADMIN' }
    )).rejects.toThrow('SYSTEM_ROLE_IMMUTABLE');

    await expect(queueBehindManagementMutation(database, async (transaction) => {
      await transaction.query("UPDATE users SET role_id = 'staff' WHERE id = 'U-LIMITED-MANAGER'");
    }, () => repositories.users.updateRole(
      'staff',
      { label: '不应生效的新名称' },
      '受限管理员',
      { actorId: 'U-LIMITED-MANAGER' }
    ))).rejects.toThrow('ROLE_PERMISSION_ESCALATION');
    const stored = (await database.query<{ label: string }>("SELECT label FROM roles WHERE id = 'staff'")).rows[0];
    expect(stored.label).toBe('普通成员');
  });

  it('does not restore a legacy permission removed while an older role update waits for the management lock', async () => {
    const { database, repositories } = await openCase();
    await insertManagementFixtures(database, ['U-SYSTEM-ADMIN']);
    await expect(repositories.users.createRole({
      id: 'new_unknown_permission',
      label: '未知权限角色',
      code: 'UNKNOWN',
      permissions: ['dashboard.view', 'legacy.removed.permission']
    }, '系统管理员', { actorId: 'U-SYSTEM-ADMIN' }))
      .rejects.toThrow('UNKNOWN_ROLE_PERMISSION');
    await insertRole(database, {
      id: 'legacy_permission_role',
      label: '历史权限角色',
      code: 'LEGACY',
      permissions: ['dashboard.view', 'legacy.removed.permission']
    });

    await expect(queueBehindManagementMutation(database, async (transaction) => {
      const permissions = JSON.stringify(['dashboard.view']);
      await transaction.query(`UPDATE roles
        SET permissions_json = $1,
            data_json = jsonb_set(data_json, '{permissions}', $2::jsonb)
        WHERE id = 'legacy_permission_role'`, [permissions, permissions]);
    }, () => repositories.users.updateRole(
      'legacy_permission_role',
      { permissions: ['dashboard.view', 'legacy.removed.permission'], label: '旧请求名称' },
      '系统管理员',
      { actorId: 'U-SYSTEM-ADMIN' }
    ))).rejects.toThrow('UNKNOWN_ROLE_PERMISSION');

    const stored = (await database.query<{ permissions_json: unknown; data_json: unknown }>(
      "SELECT permissions_json, data_json FROM roles WHERE id = 'legacy_permission_role'"
    )).rows[0];
    expect(storedJson<string[]>(stored.permissions_json)).toEqual(['dashboard.view']);
    expect(storedJson<{ permissions: string[]; label: string }>(stored.data_json)).toEqual(expect.objectContaining({
      permissions: ['dashboard.view'],
      label: '历史权限角色'
    }));
  });
});
