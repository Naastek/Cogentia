import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { hashPassword } from '../auth/password.js';
import { loadConfig } from '../config.js';
import { openStagingDatabase, type StagingDatabase } from './connection.js';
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

function requiredString(value: string | undefined, label: string) {
  const trimmed = value?.trim();
  if (!trimmed) {
    throw new Error(`${label} is required`);
  }
  return trimmed;
}

function countUsers(db: StagingDatabase) {
  return (db.database.prepare('SELECT COUNT(*) AS count FROM users').get() as { count: number }).count;
}

export function bootstrapInitialAdmin(db: StagingDatabase, input: BootstrapAdminInput): BootstrapAdminResult {
  const id = input.id?.trim() || 'U-BOOTSTRAP-ADMIN';
  const loginAccount = requiredString(input.loginAccount, 'loginAccount');
  const name = requiredString(input.name, 'name');
  const initialPassword = requiredString(input.initialPassword, 'initialPassword');
  const roleId = requiredString(input.roleId, 'roleId');

  db.database.exec('BEGIN');
  try {
    if (countUsers(db) > 0) {
      throw new Error('Database already contains users; refusing to bootstrap another initial admin');
    }

    const role = db.database.prepare('SELECT id, label, data_json FROM roles WHERE id = ?').get(roleId) as
      | { id: string; label: string; data_json: string }
      | undefined;
    if (!role) {
      throw new Error(`Role ${roleId} does not exist`);
    }

    const roleData = JSON.parse(role.data_json) as { code?: unknown };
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

    db.database
      .prepare(
        `INSERT INTO users (id, email, name, role_id, password_hash, status, data_json, updated_at)
         VALUES (?, ?, ?, ?, ?, '启用', ?, CURRENT_TIMESTAMP)`
      )
      .run(id, loginAccount, name, role.id, hashPassword(initialPassword), json(userData));

    db.database.exec('COMMIT');
    return { id, loginAccount, name, roleId: role.id, passwordResetRequired: true };
  } catch (error) {
    db.database.exec('ROLLBACK');
    throw error;
  }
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
  const database = openStagingDatabase(loadConfig().dbPath);
  try {
    runMigrations(database);
    seedStagingDatabase(database);
    const user = bootstrapInitialAdmin(database, cliInput());
    console.info(`Initial admin ${user.loginAccount} created with role ${user.roleId}. Password reset is required on first login.`);
  } finally {
    database.close();
  }
}
