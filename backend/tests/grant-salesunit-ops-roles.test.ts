import { testDatabaseUrl } from "./helpers/postgresTestDatabase.js";
import { execFileSync } from 'node:child_process';
import { accessSync, constants, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { openStagingDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
const scriptPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'grant-salesunit-ops-roles.mjs');
function json(value: unknown) {
    return JSON.stringify(value);
}
function roleRow(id: string, permissions: string[]) {
    return {
        id,
        label: id,
        name: id,
        permissions_json: json(permissions),
        data_json: json({ id, label: id, code: id.toUpperCase(), name: id, permissions })
    };
}
describe('grant-salesunit-ops-roles maintenance script', () => {
    const dirs: string[] = [];
    afterEach(() => {
        for (const dir of dirs.splice(0)) {
            rmSync(dir, { recursive: true, force: true });
        }
    });
    it('is directly executable for container maintenance', () => {
        expect(() => accessSync(scriptPath, constants.X_OK)).not.toThrow();
    });
    it('idempotently grants only target roles and proves non-target roles are unchanged', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'rbos-grant-salesunit-'));
        dirs.push(dir);
        const dbPath = join(dir, 'staging.sqlite');
        const databaseUrl = await testDatabaseUrl(dbPath);
        const db = openStagingDatabase(databaseUrl);
        await runMigrations(db);
        const insertRole = db.database.prepare(`INSERT INTO roles (id, label, name, permissions_json, data_json)
       VALUES (?, ?, ?, ?, ?)`);
        const insert = async (row: ReturnType<typeof roleRow>) => insertRole.run(row.id, row.label, row.name, row.permissions_json, row.data_json);
        await insert(roleRow('ecommerce_manager', ['dashboard.view', 'quote.view']));
        await insert({
            ...roleRow('supply_chain', ['dashboard.view', 'inventory.view', 'salesUnit.view', 'salesUnit.edit']),
            data_json: json({
                id: 'supply_chain',
                label: 'supply_chain',
                code: 'SUPPLY_CHAIN',
                name: 'supply_chain',
                permissions: ['dashboard.view', 'inventory.view']
            })
        });
        await insert(roleRow('finance', ['dashboard.view', 'profit.field.view']));
        const beforeFinance = await db.database.prepare('SELECT permissions_json, data_json FROM roles WHERE id = ?').get('finance');
        await db.close();
        const firstOutput = execFileSync(process.execPath, [scriptPath], { encoding: 'utf8', env: { ...process.env, DATABASE_URL: databaseUrl } });
        expect(firstOutput).toContain('ecommerce_manager');
        expect(firstOutput).toContain('supply_chain');
        expect(firstOutput).toContain('other roles unchanged: ok');
        const afterFirst = openStagingDatabase(databaseUrl);
        for (const roleId of ['ecommerce_manager', 'supply_chain']) {
            const row = await afterFirst.database.prepare('SELECT permissions_json, data_json FROM roles WHERE id = ?').get(roleId) as {
                permissions_json: string;
                data_json: string;
            };
            expect(JSON.parse(row.permissions_json)).toEqual(expect.arrayContaining(['salesUnit.view', 'salesUnit.edit']));
            expect(JSON.parse(row.data_json).permissions).toEqual(JSON.parse(row.permissions_json));
        }
        expect(await afterFirst.database.prepare('SELECT permissions_json, data_json FROM roles WHERE id = ?').get('finance')).toEqual(beforeFinance);
        expect(await afterFirst.database.prepare('SELECT id FROM permissions WHERE id = ?').get('salesUnit.view')).toEqual({ id: 'salesUnit.view' });
        expect(await afterFirst.database.prepare('SELECT id FROM permissions WHERE id = ?').get('salesUnit.edit')).toEqual({ id: 'salesUnit.edit' });
        const snapshotAfterFirst = await afterFirst.database.prepare('SELECT id, permissions_json, data_json FROM roles ORDER BY id').all();
        await afterFirst.close();
        const parsedUrl = new URL(databaseUrl);
        const discreteEnv: NodeJS.ProcessEnv = {
            ...process.env,
            PGHOST: parsedUrl.hostname,
            PGPORT: parsedUrl.port || '5432',
            PGUSER: decodeURIComponent(parsedUrl.username),
            PGPASSWORD: decodeURIComponent(parsedUrl.password),
            PGDATABASE: decodeURIComponent(parsedUrl.pathname.slice(1))
        };
        delete discreteEnv.DATABASE_URL;
        const secondOutput = execFileSync(process.execPath, [scriptPath], { encoding: 'utf8', env: discreteEnv });
        expect(secondOutput).toContain('already granted; no updates needed');
        const afterSecond = openStagingDatabase(databaseUrl);
        expect(await afterSecond.database.prepare('SELECT id, permissions_json, data_json FROM roles ORDER BY id').all()).toEqual(snapshotAfterFirst);
        await afterSecond.close();
    });
});
