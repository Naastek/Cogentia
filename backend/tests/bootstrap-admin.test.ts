import { testDatabaseUrl } from "./helpers/postgresTestDatabase.js";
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
    async function emptySeededDatabase() {
        const dir = mkdtempSync(join(tmpdir(), 'rbos-bootstrap-admin-'));
        dirs.push(dir);
        const db = openStagingDatabase(await testDatabaseUrl(await testDatabaseUrl(join(dir, 'staging.sqlite'))));
        await runMigrations(db);
        await seedStagingDatabase(db);
        return db;
    }
    it('creates the first admin only from explicit input', async () => {
        const db = await emptySeededDatabase();
        const created = await bootstrapInitialAdmin(db, {
            loginAccount: 'owner',
            name: 'Owner',
            initialPassword: 'OwnerInitial123!',
            roleId: 'system_admin'
        });
        expect(created).toMatchObject({ id: 'U-BOOTSTRAP-ADMIN', loginAccount: 'owner', roleId: 'system_admin', passwordResetRequired: true });
        const row = await db.database.prepare('SELECT email, password_hash, data_json FROM users WHERE id = ?').get(created.id) as {
            email: string;
            password_hash: string;
            data_json: string;
        };
        expect(row.email).toBe('owner');
        expect(verifyPassword('OwnerInitial123!', row.password_hash)).toBe(true);
        expect(JSON.parse(row.data_json)).toMatchObject({ loginAccount: 'owner', name: 'Owner', roleId: 'system_admin', roleCode: 'ADMIN', passwordResetRequired: true });
        await db.close();
    });
    it('refuses to bootstrap when any account already exists', async () => {
        const db = await emptySeededDatabase();
        await bootstrapInitialAdmin(db, {
            loginAccount: 'owner',
            name: 'Owner',
            initialPassword: 'OwnerInitial123!',
            roleId: 'system_admin'
        });
        await expect(bootstrapInitialAdmin(db, {
            loginAccount: 'second',
            name: 'Second',
            initialPassword: 'SecondInitial123!',
            roleId: 'system_admin'
        })).rejects.toThrow(/already contains users/);
        await db.close();
    });
    it('requires an existing explicit role', async () => {
        const db = await emptySeededDatabase();
        await expect(bootstrapInitialAdmin(db, {
            loginAccount: 'owner',
            name: 'Owner',
            initialPassword: 'OwnerInitial123!',
            roleId: 'missing_role'
        })).rejects.toThrow(/Role missing_role does not exist/);
        await db.close();
    });
});
