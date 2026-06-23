import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { verifyPassword } from '../src/auth/password.js';
import { bootstrapInitialAdmin } from '../src/db/bootstrapAdmin.js';
import { openStagingDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { seedStagingDatabase } from '../src/db/seed.js';

describe('explicit first-admin bootstrap', () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  function emptySeededDatabase() {
    const dir = mkdtempSync(join(tmpdir(), 'rbos-bootstrap-admin-'));
    dirs.push(dir);
    const db = openStagingDatabase(join(dir, 'staging.sqlite'));
    runMigrations(db);
    seedStagingDatabase(db);
    return db;
  }

  it('creates the first admin only from explicit input', () => {
    const db = emptySeededDatabase();

    const created = bootstrapInitialAdmin(db, {
      loginAccount: 'owner',
      name: 'Owner',
      initialPassword: 'OwnerInitial123!',
      roleId: 'system_admin'
    });

    expect(created).toMatchObject({ id: 'U-BOOTSTRAP-ADMIN', loginAccount: 'owner', roleId: 'system_admin', passwordResetRequired: true });
    const row = db.database.prepare('SELECT email, password_hash, data_json FROM users WHERE id = ?').get(created.id) as {
      email: string;
      password_hash: string;
      data_json: string;
    };
    expect(row.email).toBe('owner');
    expect(verifyPassword('OwnerInitial123!', row.password_hash)).toBe(true);
    expect(JSON.parse(row.data_json)).toMatchObject({ loginAccount: 'owner', name: 'Owner', roleId: 'system_admin', passwordResetRequired: true });
    db.close();
  });

  it('refuses to bootstrap when any account already exists', () => {
    const db = emptySeededDatabase();
    bootstrapInitialAdmin(db, {
      loginAccount: 'owner',
      name: 'Owner',
      initialPassword: 'OwnerInitial123!',
      roleId: 'system_admin'
    });

    expect(() =>
      bootstrapInitialAdmin(db, {
        loginAccount: 'second',
        name: 'Second',
        initialPassword: 'SecondInitial123!',
        roleId: 'system_admin'
      })
    ).toThrow(/already contains users/);
    db.close();
  });

  it('requires an existing explicit role', () => {
    const db = emptySeededDatabase();

    expect(() =>
      bootstrapInitialAdmin(db, {
        loginAccount: 'owner',
        name: 'Owner',
        initialPassword: 'OwnerInitial123!',
        roleId: 'missing_role'
      })
    ).toThrow(/Role missing_role does not exist/);
    db.close();
  });
});
