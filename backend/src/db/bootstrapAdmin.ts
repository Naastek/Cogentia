import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { hashPassword } from '../auth/password.js';
import { loadConfig } from '../config.js';
import { openStagingDatabase, queryOne, type StagingDatabase } from './connection.js';
import { runMigrations } from './migrate.js';
import { seedStagingDatabase } from './seed.js';

export interface BootstrapAdminInput {
  id?: string;
  loginAccount: string;
  name: string;
  initialPassword: string;
  roleId: string;
}

export interface BootstrapAdminResult {
  id: string;
  loginAccount: string;
  name: string;
  roleId: string;
  passwordResetRequired: true;
}

function json(value: unknown) {
  return JSON.stringify(value);
}

function jsonRecord(value: unknown): Record<string, unknown> {
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value) as unknown;
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
    } catch {
      return {};
    }
  }
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function requiredString(value: string | undefined, label: string) {
  const trimmed = value?.trim();
  if (!trimmed) {
    throw new Error(`${label} is required`);
  }
  return trimmed;
}

export async function bootstrapInitialAdmin(db: StagingDatabase, input: BootstrapAdminInput): Promise<BootstrapAdminResult> {
  const id = input.id?.trim() || 'U-BOOTSTRAP-ADMIN';
  const loginAccount = requiredString(input.loginAccount, 'loginAccount');
  const name = requiredString(input.name, 'name');
  const initialPassword = requiredString(input.initialPassword, 'initialPassword');
  const roleId = requiredString(input.roleId, 'roleId');

  return db.transaction(async (transaction) => {
    // Lock the bootstrap namespace so two empty-database bootstraps cannot both create an administrator.
    await transaction.query("SELECT pg_advisory_xact_lock(hashtext('cogentia-bootstrap-admin'))");
    const userCount = Number((await queryOne<{ count: string }>(transaction, 'SELECT COUNT(*)::bigint AS count FROM users'))?.count ?? 0);
    if (userCount > 0) {
      throw new Error('Database already contains users; refusing to bootstrap another initial admin');
    }

    const role = await queryOne<{ id: string; label: string; data_json: unknown }>(
      transaction,
      'SELECT id, label, data_json FROM roles WHERE id = $1 FOR UPDATE',
      [roleId]
    );
    if (!role) {
      throw new Error(`Role ${roleId} does not exist`);
    }

    const roleData = jsonRecord(role.data_json);
    const roleCode = typeof roleData.code === 'string' ? roleData.code : role.id;
    const userData = {
      id,
      loginAccount,
      email: loginAccount,
      name,
      roleId: role.id,
      role: role.label,
      roleLabel: role.label,
      roleCode,
      tokenVersion: 0,
      passwordResetRequired: true,
      status: '启用'
    };

    await transaction.query(
      `INSERT INTO users (id, email, name, role_id, password_hash, status, data_json, updated_at)
       VALUES ($1, $2, $3, $4, $5, '启用', $6::jsonb, CURRENT_TIMESTAMP)`,
      [id, loginAccount, name, role.id, hashPassword(initialPassword), json(userData)]
    );

    return { id, loginAccount, name, roleId: role.id, passwordResetRequired: true };
  });
}

function cliInput(): BootstrapAdminInput {
  const { values } = parseArgs({
    options: {
      id: { type: 'string' },
      'login-account': { type: 'string' },
      name: { type: 'string' },
      'initial-password': { type: 'string' },
      'role-id': { type: 'string' }
    }
  });

  return {
    id: values.id,
    loginAccount: requiredString(values['login-account'], '--login-account'),
    name: requiredString(values.name, '--name'),
    initialPassword: requiredString(values['initial-password'], '--initial-password'),
    roleId: requiredString(values['role-id'], '--role-id')
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const database = openStagingDatabase(loadConfig().databaseUrl);
  try {
    await runMigrations(database);
    await seedStagingDatabase(database);
    const user = await bootstrapInitialAdmin(database, cliInput());
    console.info(`Initial admin ${user.loginAccount} created with role ${user.roleId}. Password reset is required on first login.`);
  } finally {
    await database.close();
  }
}
