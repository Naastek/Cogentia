import { testDatabaseUrl } from "./helpers/postgresTestDatabase.js";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openStagingDatabase } from '../src/db/connection.js';
import { runMigrations } from '../src/db/migrate.js';
import { createPostgresRepositories } from '../src/db/repositories/postgresRepositories.js';
import { seedStagingDatabase } from '../src/db/seed.js';
import { canonicalPermissions, roles } from '../src/data/seed.js';
import { backendLogger } from '../src/observability/logger.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';
// @ts-expect-error -- the standalone maintenance command is intentionally plain ESM.
import { runLegacyDataRepair } from '../scripts/repair-legacy-data.mjs';
const requiredTables = [
    'users',
    'roles',
    'permissions',
    'products',
    'product_relations',
    'product_cost_versions',
    'product_price_versions',
    'sales_units',
    'sales_units_optional',
    'sales_unit_components',
    'warehouses',
    'import_template_versions',
    'warehouse_import_template_bindings',
    'warehouse_shop_field_history',
    'inventory_snapshots',
    'warehouse_goods_inventory_snapshots',
    'channel_quotes',
    'product_catalog_options',
    'quote_history',
    'influencer_commissions',
    'profit_expense_ledger',
    'month_close_snapshots',
    'performance_attributions',
    'api_keys',
    'audit_logs',
    'table_preferences'
];
describe('SQLite staging persistence', () => {
    const dirs: string[] = [];
    const envSnapshot: Record<string, string | undefined> = {};
    afterEach(() => {
        for (const dir of dirs.splice(0)) {
            rmSync(dir, { recursive: true, force: true });
        }
        for (const [key, value] of Object.entries(envSnapshot)) {
            if (value === undefined) {
                delete process.env[key];
            }
            else {
                process.env[key] = value;
            }
            delete envSnapshot[key];
        }
    });
    function setEnv(key: string, value: string | undefined) {
        if (!(key in envSnapshot)) {
            envSnapshot[key] = process.env[key];
        }
        if (value === undefined) {
            delete process.env[key];
        }
        else {
            process.env[key] = value;
        }
    }
    it('migrates required staging tables and only seeds foundational roles and permissions', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'rbos-sqlite-'));
        dirs.push(dir);
        const dbPath = join(dir, 'staging.sqlite');
        const first = openStagingDatabase(await testDatabaseUrl(await testDatabaseUrl(dbPath)));
        await runMigrations(first);
        await seedStagingDatabase(first);
        const tableRows = await first.database
            .prepare("SELECT table_name AS name FROM information_schema.tables WHERE table_schema = current_schema() ORDER BY table_name")
            .all() as Array<{
            name: string;
        }>;
        expect(tableRows.map((row) => row.name)).toEqual(expect.arrayContaining(requiredTables));
        const firstRepos = createPostgresRepositories(first);
        await expect(await firstRepos.products.listProducts()).toEqual([]);
        await expect(await firstRepos.channelQuotes.listQuotes()).toEqual([]);
        await expect(await firstRepos.productCatalog.listOptions()).toMatchObject({
            brands: [],
            categories: [],
            specifications: [],
            lifecycleStages: []
        });
        await expect(await firstRepos.profit.getSummary()).toEqual({});
        await expect(await (await firstRepos.users.listRoles()).some((role) => role.id === 'finance')).toBe(true);
        await expect(await (await firstRepos.users.listRoles()).some((role) => role.id === 'retail_director' || role.label === '零售总监')).toBe(false);
        await expect(await (await firstRepos.users.listRoles()).some((role) => role.id === 'executive_viewer' || role.label === '高层查看者')).toBe(false);
        await expect(await (await firstRepos.users.listRoles()).some((role) => role.id === 'supervisor' && role.label === '主管')).toBe(true);
        await expect(await firstRepos.users.listUsers()).toEqual([]);
        expect((await first.database.prepare('SELECT COUNT(*) AS count FROM platform_shops').get() as {
            count: number;
        }).count).toBe(0);
        expect((await first.database.prepare('SELECT COUNT(*) AS count FROM product_catalog_options').get() as {
            count: number;
        }).count).toBe(0);
        await first.close();
        expect(existsSync(dbPath)).toBe(false);
        const reopened = openStagingDatabase(await testDatabaseUrl(await testDatabaseUrl(dbPath)));
        const reopenedRepos = createPostgresRepositories(reopened);
        await expect(await reopenedRepos.products.listProducts()).toEqual([]);
        await expect(await reopenedRepos.users.listUsers()).toEqual([]);
        await expect(await reopenedRepos.profit.getSummary()).toEqual({});
        await reopened.close();
    });
    it('maps a SQLite path to an isolated PostgreSQL test database without touching the existing file', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'rbos-preserved-sqlite-'));
        dirs.push(dir);
        const sqlitePath = join(dir, 'staging.sqlite');
        const originalBytes = Buffer.from('SQLite format 3\0task-owned preservation fixture');
        writeFileSync(sqlitePath, originalBytes);
        const isolated = openStagingDatabase(await testDatabaseUrl(sqlitePath));
        try {
            await expect(isolated.query('SELECT current_database()')).resolves.toBeDefined();
            expect(readFileSync(sqlitePath)).toEqual(originalBytes);
        }
        finally {
            await isolated.close();
        }
    });
    it('serializes concurrent migrations from two backend instances on the same empty database', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'rbos-concurrent-migrations-'));
        dirs.push(dir);
        const databaseUrl = await testDatabaseUrl(join(dir, 'staging.sqlite'));
        const first = openStagingDatabase(databaseUrl);
        const second = openStagingDatabase(databaseUrl);
        try {
            await expect(Promise.all([runMigrations(first), runMigrations(second)])).resolves.toEqual([undefined, undefined]);
            const tables = await first.database
                .prepare("SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema()")
                .all() as Array<{ table_name: string }>;
            expect(tables.map((row) => row.table_name)).toEqual(expect.arrayContaining(requiredTables));
        }
        finally {
            await Promise.all([first.close(), second.close()]);
        }
    });
    it.each(['static', 'additive'] as const)('rolls back the complete %s migration batch and releases its lock after a statement failure', async (phase) => {
        const database = openStagingDatabase(await testDatabaseUrl());
        try {
            const connect = database.pool.connect.bind(database.pool);
            const client = await connect();
            const query = client.query.bind(client);
            // Inject a PostgreSQL error after the real DDL has run, inside the same
            // transaction. A subsequent unmodified migration must be able to retry.
            const querySpy = vi.spyOn(client, 'query').mockImplementation(((text: string, ...args: unknown[]) => {
                const isTarget = phase === 'static'
                    ? text.includes('CREATE TABLE IF NOT EXISTS assessment_integrations')
                    : text.startsWith('ALTER TABLE table_view_personal_defaults ADD COLUMN');
                if (isTarget) {
                    return query(`${text}\n; SELECT cogentia_missing_migration_function()`);
                }
                return (query as (...args: unknown[]) => unknown)(text, ...args);
            }) as typeof client.query);
            const migrationDatabase = { ...database, pool: { connect: async () => client } as typeof database.pool };
            try {
                await expect(runMigrations(migrationDatabase)).rejects.toMatchObject({ code: '42883' });
            } finally {
                querySpy.mockRestore();
            }
            const tables = await database.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public'");
            expect(tables.rows).toEqual([]);
            // A different connection also verifies the session-level lock was
            // released, rather than relying on reentrancy on the old session.
            const retry = openStagingDatabase(database.databaseUrl);
            try {
                await runMigrations(retry);
                const tables = await retry.query("SELECT tablename FROM pg_tables WHERE schemaname = 'public'");
                expect(tables.rows.map(row => row.tablename)).toEqual(expect.arrayContaining(requiredTables));
            } finally {
                await retry.close();
            }
        } finally {
            await database.close();
        }
    });
    it('seeds all test permissions once per database without overwriting customized descriptions', async () => {
        const first = openStagingDatabase(await testDatabaseUrl());
        const second = openStagingDatabase(await testDatabaseUrl());
        try {
            await runMigrations(first);
            await runMigrations(second);
            await first.query('INSERT INTO permissions (id, description) VALUES ($1, $2)', ['product.view', 'local customized description']);
            await seedDefaultTestUsers(first);
            await seedDefaultTestUsers(first);
            await seedDefaultTestUsers(second);
            expect((await first.query('SELECT description FROM permissions WHERE id = $1', ['product.view'])).rows)
                .toEqual([{ description: 'local customized description' }]);
            const firstPermissions = (await first.query('SELECT id FROM permissions ORDER BY id')).rows;
            const secondPermissions = (await second.query('SELECT id FROM permissions ORDER BY id')).rows;
            expect(firstPermissions).toEqual(secondPermissions);
            expect(new Set(firstPermissions.map(row => row.id))).toEqual(new Set(roles.flatMap(role => role.permissions)));
            expect((await second.query('SELECT description FROM permissions WHERE id = $1', ['product.view'])).rows)
                .toEqual([{ description: null }]);
            expect((await first.query('SELECT COUNT(*)::int AS count FROM users')).rows).toEqual([{ count: 10 }]);
            expect((await second.query('SELECT COUNT(*)::int AS count FROM users')).rows).toEqual([{ count: 10 }]);
        } finally {
            await Promise.all([first.close(), second.close()]);
        }
    });
    it('moves recoverable warehouse shop field history out of migrations into explicit maintenance', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'rbos-shop-field-history-'));
        dirs.push(dir);
        const database = openStagingDatabase(await testDatabaseUrl(join(dir, 'staging.sqlite')));
        try {
            await runMigrations(database);
            await database.database.prepare('INSERT INTO warehouses (id, name, status, data_json) VALUES (?, ?, ?, ?)')
                .run('WH-HISTORY', '历史仓', '启用', JSON.stringify({ id: 'WH-HISTORY', name: '历史仓', status: '启用' }));
            await database.database.prepare(`INSERT INTO warehouse_outbound_import_batches
              (id, warehouse_id, source_filename, template_type, status, row_count, validation_json, data_json)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
                .run('OUT-HISTORY', 'WH-HISTORY', '历史出库.xlsx', 'runjia_chuzhou', 'confirmed', 2, '{}', JSON.stringify({
                    summary: { batchId: 'OUT-HISTORY' },
                    sourceRows: [
                        { rowNo: 1, shopName: '历史来源店', skuCode: 'SKU-1', orderNo: 'O-1' },
                        { rowNo: 2, shopName: '历史来源店', skuCode: 'SKU-2', orderNo: 'O-2' }
                    ]
                }));

            await runMigrations(database);
            await expect(database.database.prepare(`SELECT source_shop_value, occurrence_count
              FROM warehouse_shop_field_history WHERE warehouse_id = ?`).all('WH-HISTORY')).resolves.toEqual([]);
            const client = await database.pool.connect();
            try {
                await expect(runLegacyDataRepair(client, { apply: false })).resolves.toMatchObject({ mode: 'dry-run', status: 'pending' });
                await expect(database.database.prepare(`SELECT source_shop_value, occurrence_count
                  FROM warehouse_shop_field_history WHERE warehouse_id = ?`).all('WH-HISTORY')).resolves.toEqual([]);
                await expect(runLegacyDataRepair(client, { apply: true })).resolves.toMatchObject({ mode: 'apply', status: 'applied' });
                await expect(runLegacyDataRepair(client, { apply: true })).resolves.toMatchObject({ mode: 'apply', status: 'already-current' });
            }
            finally {
                client.release();
            }
            await expect(database.database.prepare(`SELECT source_shop_value, occurrence_count
              FROM warehouse_shop_field_history WHERE warehouse_id = ?`).all('WH-HISTORY')).resolves.toEqual([
                { source_shop_value: '历史来源店', occurrence_count: 2 }
            ]);
        }
        finally {
            await database.close();
        }
    });
    it('keeps content fact JSON documents native JSONB and legacy named JSON payload columns as TEXT', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'rbos-json-column-contract-'));
        dirs.push(dir);
        const database = openStagingDatabase(await testDatabaseUrl(join(dir, 'staging.sqlite')));
        try {
            await runMigrations(database);
            const columns = (await database.query<{
                table_name: string;
                column_name: string;
                data_type: string;
            }>(`SELECT table_name, column_name, data_type
                  FROM information_schema.columns
                 WHERE table_schema = current_schema()
                   AND column_name LIKE '%\\_json' ESCAPE '\\'
                 ORDER BY table_name, column_name`)).rows;
            expect(columns.length).toBeGreaterThan(0);
            const nativeJsonbColumns = new Set([
                'assessment_integrations.config_json',
                'sales_approval_drafts.preview_json',
                'supply_chain_integrations.config_json',
                'supply_chain_integrations.last_issues_json',
                'supply_chain_versions.source_json',
                'supply_chain_versions.result_json',
                'data_json',
                'content_analysis_facts.dimensions_json',
                'content_analysis_facts.metrics_json',
                'content_analysis_facts.attributes_json',
                'content_canonical_entities.fields_json',
                'warehouse_outbound_source_artifacts.context_json',
                'warehouse_outbound_source_artifacts.dictionary_json',
                'warehouse_outbound_source_rows.encoded_json',
                'table_views.filters_json',
                'table_views.layout_json'
            ]);
            for (const column of columns) {
                const qualifiedName = `${column.table_name}.${column.column_name}`;
                expect(column.data_type, qualifiedName).toBe(nativeJsonbColumns.has(column.column_name) || nativeJsonbColumns.has(qualifiedName) ? 'jsonb' : 'text');
            }
            expect(columns).toEqual(expect.arrayContaining([
                expect.objectContaining({ table_name: 'warehouse_outbound_source_artifacts', column_name: 'context_json', data_type: 'jsonb' }),
                expect.objectContaining({ table_name: 'warehouse_outbound_source_artifacts', column_name: 'dictionary_json', data_type: 'jsonb' }),
                expect.objectContaining({ table_name: 'warehouse_outbound_source_rows', column_name: 'encoded_json', data_type: 'jsonb' }),
                expect.objectContaining({ table_name: 'sales_approval_drafts', column_name: 'preview_json', data_type: 'jsonb' }),
                expect.objectContaining({ table_name: 'roles', column_name: 'permissions_json', data_type: 'text' }),
                expect.objectContaining({ table_name: 'sales_import_batches', column_name: 'validation_json', data_type: 'text' }),
                expect.objectContaining({ table_name: 'table_preferences', column_name: 'value_json', data_type: 'text' }),
                expect.objectContaining({ table_name: 'table_views', column_name: 'filters_json', data_type: 'jsonb' }),
                expect.objectContaining({ table_name: 'table_views', column_name: 'layout_json', data_type: 'jsonb' }),
                expect.objectContaining({ table_name: 'content_analysis_facts', column_name: 'dimensions_json', data_type: 'jsonb' }),
                expect.objectContaining({ table_name: 'content_analysis_facts', column_name: 'metrics_json', data_type: 'jsonb' }),
                expect.objectContaining({ table_name: 'content_analysis_facts', column_name: 'attributes_json', data_type: 'jsonb' }),
                expect.objectContaining({ table_name: 'content_canonical_entities', column_name: 'fields_json', data_type: 'jsonb' })
            ]));
        }
        finally {
            await database.close();
        }
    });
    it('handles an idle pool client error without terminating later database work', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'rbos-idle-pool-error-'));
        dirs.push(dir);
        const database = openStagingDatabase(await testDatabaseUrl(join(dir, 'staging.sqlite')));
        const client = await database.pool.connect();
        client.release();
        const log = vi.spyOn(backendLogger, 'error').mockImplementation(() => undefined);
        try {
            expect(() => database.pool.emit('error', Object.assign(new Error('synthetic idle disconnect'), { code: '57P01' }), client)).not.toThrow();
            await expect(database.query<{ value: number }>('SELECT 1::int AS value')).resolves.toMatchObject({ rows: [{ value: 1 }] });
            expect(log).toHaveBeenCalledWith({
                event: 'postgres_idle_client_discarded',
                error: { name: 'Error', code: '57P01' }
            });
        }
        finally {
            log.mockRestore();
            await database.close();
        }
    });
    it('resolves isolated table preferences with personal-over-system precedence and restore-by-delete', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'rbos-sqlite-table-preferences-'));
        dirs.push(dir);
        const db = openStagingDatabase(await testDatabaseUrl(await testDatabaseUrl(join(dir, 'staging.sqlite'))));
        await runMigrations(db);
        const repos = createPostgresRepositories(db);
        const systemValue = {
            columnOrder: ['productCode', 'productName', 'createdAt', 'action'],
            columnWidths: { productCode: 168, productName: 280 },
            hiddenColumnKeys: ['createdAt'],
            sorts: [{ field: 'createdAt', direction: 'asc' as const }]
        };
        const personalValue = {
            columnOrder: ['productName', 'productCode', 'createdAt', 'action'],
            columnWidths: { productName: 320 },
            hiddenColumnKeys: ['productCode'],
            sorts: [
                { field: 'productName', direction: 'asc' as const },
                { field: 'createdAt', direction: 'desc' as const }
            ]
        };
        await expect(await repos.tablePreferences.resolve('U-PM-01', 'products.main')).toEqual({
            tableKey: 'products.main',
            source: 'code',
            value: null
        });
        await repos.tablePreferences.saveSystem('products.main', systemValue);
        await expect(await repos.tablePreferences.resolve('U-PM-01', 'products.main')).toEqual({
            tableKey: 'products.main',
            source: 'system',
            value: systemValue
        });
        await repos.tablePreferences.savePersonal('U-PM-01', 'products.main', personalValue);
        await expect(await repos.tablePreferences.resolve('U-PM-01', 'products.main')).toEqual({
            tableKey: 'products.main',
            source: 'personal',
            value: personalValue
        });
        await expect(await repos.tablePreferences.resolve('U-SCM-01', 'products.main')).toEqual({
            tableKey: 'products.main',
            source: 'system',
            value: systemValue
        });
        const nextSystemValue = { ...systemValue, sorts: [{ field: 'createdAt', direction: 'desc' as const }] };
        await repos.tablePreferences.saveSystem('products.main', nextSystemValue);
        await expect((await repos.tablePreferences.resolve('U-PM-01', 'products.main')).value).toEqual(personalValue);
        await expect(await repos.tablePreferences.deletePersonal('U-PM-01', 'products.main')).toBe(true);
        await expect(await repos.tablePreferences.resolve('U-PM-01', 'products.main')).toEqual({
            tableKey: 'products.main',
            source: 'system',
            value: nextSystemValue
        });
        await db.close();
    });
    it('projects canonical UTC creation times from relational list columns', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'rbos-sqlite-created-at-projection-'));
        dirs.push(dir);
        const db = openStagingDatabase(await testDatabaseUrl(await testDatabaseUrl(join(dir, 'staging.sqlite'))));
        await runMigrations(db);
        await seedDefaultTestUsers(db);
        const staleCreatedAt = '1999-01-01T00:00:00.000Z';
        const relationalCreatedAt = '2026-07-10 17:08:09';
        const expectedCreatedAt = '2026-07-10T17:08:09.000Z';
        const product = {
            productId: 'P-CREATED-AT',
            productCode: 'CREATED-AT-001',
            productName: '添加时间产品',
            brandName: '测试品牌',
            category: '测试品类',
            specification: '标准规格',
            status: '启用',
            createdAt: staleCreatedAt
        };
        const formalUnit = {
            id: 'SU-CREATED-AT',
            salesUnitId: 'SU-CREATED-AT',
            productId: product.productId,
            salesUnitCode: 'SU-CREATED-AT',
            name: '正式销售单元',
            status: '启用',
            createdAt: staleCreatedAt
        };
        const optionalUnit = {
            id: 'SUO-CREATED-AT',
            salesUnitId: 'SUO-CREATED-AT',
            productId: product.productId,
            salesUnitCode: 'SUO-CREATED-AT',
            name: '待完善销售单元',
            status: '启用',
            createdAt: staleCreatedAt
        };
        const shop = {
            id: 'SHOP-CREATED-AT',
            shopCode: 'SHOP-CREATED-AT',
            channel: 'manual',
            category: '自营',
            platform: '手工渠道',
            shop: '添加时间店铺',
            owner: 'U-ECM-01 / 陈君权',
            skuMappings: 0,
            frontStoreUrl: '',
            importTemplate: '',
            salesReportScope: '',
            settlementEntity: '',
            status: '启用',
            createdAt: staleCreatedAt
        };
        await db.database
            .prepare('INSERT INTO products (product_id, product_code, product_name, status, data_json, created_at) VALUES (?, ?, ?, ?, ?, ?)')
            .run(product.productId, product.productCode, product.productName, product.status, JSON.stringify(product), relationalCreatedAt);
        await db.database
            .prepare('INSERT INTO sales_units (id, product_id, sales_unit_code, status, data_json, created_at) VALUES (?, ?, ?, ?, ?, ?)')
            .run(formalUnit.id, formalUnit.productId, formalUnit.salesUnitCode, formalUnit.status, JSON.stringify(formalUnit), relationalCreatedAt);
        await db.database
            .prepare('INSERT INTO sales_units_optional (id, product_id, sales_unit_code, status, data_json, created_at) VALUES (?, ?, ?, ?, ?, ?)')
            .run(optionalUnit.id, optionalUnit.productId, optionalUnit.salesUnitCode, optionalUnit.status, JSON.stringify(optionalUnit), relationalCreatedAt);
        await db.database
            .prepare('INSERT INTO platform_shops (id, channel, platform, shop, status, data_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .run(shop.id, shop.channel, shop.platform, shop.shop, shop.status, JSON.stringify(shop), relationalCreatedAt);
        const repos = createPostgresRepositories(db);
        await expect((await (await repos.products.listProducts()).find((row) => row.productId === product.productId))?.createdAt).toBe(expectedCreatedAt);
        const salesUnits = await repos.products.listSalesUnits();
        expect(salesUnits.find((row) => row.salesUnitCode === formalUnit.salesUnitCode)?.createdAt).toBe(expectedCreatedAt);
        expect(salesUnits.find((row) => row.salesUnitCode === optionalUnit.salesUnitCode)?.createdAt).toBe(expectedCreatedAt);
        await expect((await (await repos.platformShops.listShops()).find((row) => row.id === shop.id))?.createdAt).toBe(expectedCreatedAt);
        await db.close();
    });
    it('preserves relational sales-unit creation time when moving between optional and formal storage', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'rbos-sqlite-sales-unit-created-at-move-'));
        dirs.push(dir);
        const db = openStagingDatabase(await testDatabaseUrl(await testDatabaseUrl(join(dir, 'staging.sqlite'))));
        await runMigrations(db);
        await seedStagingDatabase(db);
        const repos = createPostgresRepositories(db);
        const product = await repos.products.createProduct({
            productCode: 'MOVE-CREATED-AT-001',
            productName: '迁移创建时间产品',
            brandName: '测试品牌',
            category: '测试品类',
            specification: '标准规格',
            status: '启用'
        }, '测试员');
        const optional = await repos.products.createSalesUnit({ salesUnitCode: 'SU-MOVE-CREATED-AT', name: '待完善商品' }, '测试员');
        const salesUnitId = String(optional.salesUnitId);
        const relationalCreatedAt = '2026-07-10 17:08:09';
        const expectedCreatedAt = '2026-07-10T17:08:09.000Z';
        await db.database.prepare('UPDATE sales_units_optional SET created_at = ? WHERE id = ?').run(relationalCreatedAt, salesUnitId);
        const formal = await repos.products.updateSalesUnit(salesUnitId, { productId: product.productId }, '测试员');
        const formalStorage = await db.database.prepare('SELECT created_at AS "createdAt" FROM sales_units WHERE id = ?').get(salesUnitId) as {
            createdAt: string;
        };
        expect(formalStorage.createdAt).toBe(relationalCreatedAt);
        expect(formal?.createdAt).toBe(expectedCreatedAt);
        const optionalAgain = await repos.products.updateSalesUnit(salesUnitId, { components: [] }, '测试员');
        const optionalStorage = await db.database.prepare('SELECT created_at AS "createdAt" FROM sales_units_optional WHERE id = ?').get(salesUnitId) as {
            createdAt: string;
        };
        expect(optionalStorage.createdAt).toBe(relationalCreatedAt);
        expect(optionalAgain?.createdAt).toBe(expectedCreatedAt);
        await db.close();
    });
    it('does not delete legacy auth rows or rewrite product codes during migrations', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'rbos-sqlite-existing-'));
        dirs.push(dir);
        const dbPath = join(dir, 'staging.sqlite');
        const db = openStagingDatabase(await testDatabaseUrl(await testDatabaseUrl(dbPath)));
        await runMigrations(db);
        await db.database
            .prepare(`INSERT INTO roles (id, label, name, permissions_json, data_json)
         VALUES (?, ?, ?, ?, ?)`)
            .run('retail_director', '零售总监', '零售总监', JSON.stringify(['system.view']), JSON.stringify({ id: 'retail_director', label: '零售总监', name: '零售总监', permissions: ['system.view'] }));
        await db.database
            .prepare(`INSERT INTO users (id, email, name, role_id, status, data_json)
         VALUES (?, ?, ?, ?, ?, ?)`)
            .run('U-DIRECTOR-01', 'director@example.com', '旧用户', 'retail_director', '启用', JSON.stringify({ id: 'U-DIRECTOR-01', loginAccount: 'director', name: '旧用户', roleId: 'retail_director', status: '启用' }));
        await db.database
            .prepare(`INSERT INTO products (product_id, product_code, product_name, status, data_json)
         VALUES (?, ?, ?, ?, ?)`)
            .run('P-CUSTOM-01', 'CUSTOM-KEEP-99', '自定义编码产品', '启用', JSON.stringify({ productId: 'P-CUSTOM-01', productCode: 'CUSTOM-KEEP-99', productName: '自定义编码产品', category: '自定义', specification: '自定义', status: '启用' }));
        await runMigrations(db);
        const role = await db.database.prepare('SELECT id FROM roles WHERE id = ?').get('retail_director') as {
            id: string;
        } | undefined;
        const user = await db.database.prepare('SELECT id FROM users WHERE id = ?').get('U-DIRECTOR-01') as {
            id: string;
        } | undefined;
        const product = await db.database.prepare('SELECT product_code FROM products WHERE product_id = ?').get('P-CUSTOM-01') as {
            product_code: string;
        } | undefined;
        expect(role?.id).toBe('retail_director');
        expect(user?.id).toBe('U-DIRECTOR-01');
        expect(product?.product_code).toBe('CUSTOM-KEEP-99');
        await db.close();
    });
    it('does not mutate existing system-admin permissions during normal seed startup', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'rbos-sqlite-admin-perms-'));
        dirs.push(dir);
        const dbPath = join(dir, 'staging.sqlite');
        const db = openStagingDatabase(await testDatabaseUrl(await testDatabaseUrl(dbPath)));
        await runMigrations(db);
        await db.database
            .prepare(`INSERT INTO roles (id, label, name, permissions_json, data_json)
         VALUES (?, ?, ?, ?, ?)`)
            .run('system_admin', '系统管理员', '王钧宇', JSON.stringify(['system.view']), JSON.stringify({ id: 'system_admin', label: '系统管理员', code: 'ADMIN', name: '王钧宇', permissions: ['system.view'] }));
        await db.database
            .prepare(`INSERT INTO app_metadata (key, value, updated_at)
         VALUES ('staging_seed_initialized', 'custom-marker', '2026-01-02T03:04:05.000Z')`)
            .run();
        await seedStagingDatabase(db);
        const role = await db.database.prepare('SELECT permissions_json FROM roles WHERE id = ?').get('system_admin') as {
            permissions_json: string;
        };
        const permissions = JSON.parse(role.permissions_json) as string[];
        expect(permissions).toEqual(['system.view']);
        expect(await db.database.prepare('SELECT value, updated_at FROM app_metadata WHERE key = ?').get('staging_seed_initialized')).toEqual({
            value: 'custom-marker',
            updated_at: '2026-01-02T03:04:05.000Z'
        });
        await db.close();
    });
    it('adds missing canonical foundation rows to an initialized imported database without touching business data', async () => {
        const db = openStagingDatabase(await testDatabaseUrl('seed-initialized-additive-foundation'));
        await runMigrations(db);
        await seedStagingDatabase(db);
        const missingPermission = canonicalPermissions[0];
        const product = { productId: 'P-IMPORTED', productCode: 'IMPORTED-001', productName: '已导入业务产品', status: '启用', custom: 'keep-me' };
        await db.database.prepare('DELETE FROM permissions WHERE id = ?').run(missingPermission);
        await db.database
            .prepare('INSERT INTO products (product_id, product_code, product_name, status, data_json) VALUES (?, ?, ?, ?, ?)')
            .run(product.productId, product.productCode, product.productName, product.status, JSON.stringify(product));
        await seedStagingDatabase(db);
        expect(await db.database.prepare('SELECT id FROM permissions WHERE id = ?').get(missingPermission)).toEqual({ id: missingPermission });
        const stored = await db.database.prepare('SELECT data_json FROM products WHERE product_id = ?').get(product.productId) as { data_json: string };
        expect(JSON.parse(stored.data_json)).toEqual(product);
        expect((await db.database.prepare('SELECT COUNT(*) AS count FROM products').get() as { count: number }).count).toBe(1);
        await db.close();
    });
    it('skips a canonical warehouse when its name belongs to a legacy id without aborting startup seed', async () => {
        const db = openStagingDatabase(await testDatabaseUrl('seed-legacy-warehouse-name-conflict'));
        await runMigrations(db);
        const legacyWarehouse = {
            id: 'WH-LEGACY-AH-CZ',
            name: '安徽滁州润佳',
            status: '启用',
            region: '历史区域',
            type: '历史仓'
        };
        await db.database
            .prepare('INSERT INTO warehouses (id, name, status, data_json) VALUES (?, ?, ?, ?)')
            .run(legacyWarehouse.id, legacyWarehouse.name, legacyWarehouse.status, JSON.stringify(legacyWarehouse));
        await expect(seedStagingDatabase(db)).resolves.toBeUndefined();
        expect(await db.database.prepare('SELECT id FROM warehouses WHERE id = ?').get('WH-AH-CZ')).toBeUndefined();
        expect(await db.database.prepare('SELECT id, name FROM warehouses WHERE id = ?').get(legacyWarehouse.id)).toEqual({ id: legacyWarehouse.id, name: legacyWarehouse.name });
        expect(await db.database.prepare('SELECT id FROM warehouses WHERE id = ?').get('WH-HN-CZ')).toEqual({ id: 'WH-HN-CZ' });
        expect(await db.database.prepare('SELECT value FROM app_metadata WHERE key = ?').get('staging_seed_initialized')).toEqual({ value: 'true' });
        await db.close();
    });
    it('never syncs seeded role permissions, even when legacy sync environment variables are present', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'rbos-sqlite-admin-perms-opt-in-'));
        dirs.push(dir);
        const dbPath = join(dir, 'staging.sqlite');
        const db = openStagingDatabase(await testDatabaseUrl(await testDatabaseUrl(dbPath)));
        await runMigrations(db);
        await db.database
            .prepare(`INSERT INTO roles (id, label, name, permissions_json, data_json)
         VALUES (?, ?, ?, ?, ?)`)
            .run('system_admin', '系统管理员', '王钧宇', JSON.stringify(['system.view']), JSON.stringify({ id: 'system_admin', label: '系统管理员', code: 'ADMIN', name: '王钧宇', permissions: ['system.view'] }));
        await db.database
            .prepare(`INSERT INTO roles (id, label, name, permissions_json, data_json)
         VALUES (?, ?, ?, ?, ?)`)
            .run('supply_chain', '供应链经理', '刘晓阳', JSON.stringify(['dashboard.view']), JSON.stringify({ id: 'supply_chain', label: '供应链经理', code: 'SCM', name: '刘晓阳', permissions: ['dashboard.view'] }));
        await db.database
            .prepare(`INSERT INTO app_metadata (key, value)
         VALUES ('staging_seed_initialized', 'true')`)
            .run();
        setEnv('ENABLE_SEED_PERMISSION_SYNC', 'true');
        await seedStagingDatabase(db);
        const adminRole = await db.database.prepare('SELECT permissions_json FROM roles WHERE id = ?').get('system_admin') as {
            permissions_json: string;
        };
        const adminPermissions = JSON.parse(adminRole.permissions_json) as string[];
        expect(adminPermissions).toEqual(['system.view']);
        const supplyChainBeforeScopedSync = await db.database.prepare('SELECT permissions_json FROM roles WHERE id = ?').get('supply_chain') as {
            permissions_json: string;
        };
        expect(JSON.parse(supplyChainBeforeScopedSync.permissions_json)).toEqual(['dashboard.view']);
        setEnv('SEED_PERMISSION_SYNC_ROLE_IDS', 'system_admin,supply_chain');
        await seedStagingDatabase(db);
        const supplyChainRole = await db.database.prepare('SELECT permissions_json FROM roles WHERE id = ?').get('supply_chain') as {
            permissions_json: string;
        };
        const supplyChainPermissions = JSON.parse(supplyChainRole.permissions_json) as string[];
        expect(supplyChainPermissions).toEqual(['dashboard.view']);
        await db.close();
    });
    it('ignores the obsolete legacy repair switch without rewriting stored data', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'rbos-sqlite-prod-repair-'));
        dirs.push(dir);
        const db = openStagingDatabase(await testDatabaseUrl(await testDatabaseUrl(join(dir, 'staging.sqlite'))));
        await runMigrations(db);
        await db.database.prepare(`INSERT INTO roles (id, label, name, permissions_json, data_json)
          VALUES ('retail_director', '历史角色', '历史角色', '[]', '{"id":"retail_director"}')`).run();
        await db.database.prepare(`INSERT INTO users (id, email, name, role_id, data_json)
          VALUES ('U-DIRECTOR-01', 'director@example.com', '历史用户', 'retail_director',
            '{"id":"U-DIRECTOR-01","roleId":"retail_director"}')`).run();
        setEnv('NODE_ENV', 'production');
        setEnv('ENABLE_LEGACY_DATA_REPAIR', 'true');
        try {
            await expect(runMigrations(db)).resolves.toBeUndefined();
            await expect(db.database.prepare('SELECT id, role_id FROM users WHERE id = ?').get('U-DIRECTOR-01'))
                .resolves.toEqual({ id: 'U-DIRECTOR-01', role_id: 'retail_director' });
            await expect(db.database.prepare('SELECT id FROM roles WHERE id = ?').get('retail_director'))
                .resolves.toEqual({ id: 'retail_director' });
        }
        finally {
            await db.close();
        }
    });
    it('formalises product-code and catalog-code uniqueness on clean databases', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'rbos-sqlite-unique-'));
        dirs.push(dir);
        const db = openStagingDatabase(await testDatabaseUrl(await testDatabaseUrl(join(dir, 'staging.sqlite'))));
        await runMigrations(db);
        await seedStagingDatabase(db);
        const index = async (name: string) => await db.database.prepare("SELECT indexname AS name FROM pg_indexes WHERE schemaname = current_schema() AND indexname = ?").get(name) as {
            name: string;
        } | undefined;
        expect(await index('idx_products_product_code_unique')).toBeTruthy();
        expect(await index('idx_product_catalog_options_code_unique')).toBeTruthy();
        expect(await index('idx_warehouses_name_unique')).toBeTruthy();
        expect(await index('idx_warehouse_outbound_lines_active_date')).toBeTruthy();
        await db.close();
    });
    it('orders product versions numerically when effective dates match', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'rbos-sqlite-version-sort-'));
        dirs.push(dir);
        const db = openStagingDatabase(await testDatabaseUrl(await testDatabaseUrl(join(dir, 'staging.sqlite'))));
        await runMigrations(db);
        await seedStagingDatabase(db);
        const repos = createPostgresRepositories(db);
        const product = await repos.products.createProduct({
            productCode: 'VERSION-SORT-001',
            productName: '版本排序测试产品',
            brandName: '版本排序品牌',
            category: '版本排序品类',
            specification: '标准规格',
            status: '启用'
        }, '测试员');
        const insertVersion = db.database.prepare(`INSERT INTO product_cost_versions (id, product_id, version_no, status, effective_from, data_json)
       VALUES (?, ?, ?, ?, ?, ?)`);
        for (let index = 1; index <= 11; index += 1) {
            await insertVersion.run(`CV-SORT-${index}`, product.productId, `v${index}`, '已生效', '2026-07-01', JSON.stringify({
                id: `CV-SORT-${index}`,
                versionNo: `v${index}`,
                status: '已生效',
                effectiveFrom: '2026-07-01',
                effectiveTo: null,
                changeReason: `版本 ${index}`,
                snapshot: { factoryCost: index, onlineCost: index, expressCost: 0 }
            }));
        }
        await repos.products.createSalesUnit({ productId: product.productId, salesUnitCode: 'SU-VERSION-SORT', name: '版本排序商品' }, '测试员');
        const detail = await repos.products.findProduct(product.productId);
        const quote = await repos.channelQuotes.createQuote({ channel: 'direct', channelLabel: '直营', shop: '测试客户', salesUnitCode: 'SU-VERSION-SORT', quotePrice: 100, floorPrice: 80 }, '测试员');
        expect(detail?.costVersions[0].versionNo).toBe('v11');
        expect(quote.estimatedProductCost).toBe(11);
        await db.close();
    });
    it('keeps startup and list projections safe with malformed legacy version identifiers', async () => {
        const db = openStagingDatabase(await testDatabaseUrl('legacy-malformed-product-versions'));
        await runMigrations(db);
        await db.query('DROP INDEX idx_product_cost_versions_latest_numeric');
        await db.query('DROP INDEX idx_product_price_versions_latest_numeric');
        await db.database.prepare('INSERT INTO products (product_id, product_code, product_name, status, data_json) VALUES (?, ?, ?, ?, ?)')
            .run('P-LEGACY-VERSION', 'LEGACY-VERSION', '历史版本产品', '启用', JSON.stringify({
                productId: 'P-LEGACY-VERSION',
                productCode: 'LEGACY-VERSION',
                productName: '历史版本产品',
                status: '启用'
            }));
        const oversizedVersionNo = 'v99999999999999999999999999999999999999999999999999';
        for (const [table, prefix] of [['product_cost_versions', 'CV'], ['product_price_versions', 'PV']] as const) {
            for (const [suffix, versionNo] of [['LEGACY', 'legacy-final'], ['CURRENT', 'v2'], ['OVERSIZED', oversizedVersionNo]] as const) {
                const id = `${prefix}-${suffix}`;
                await db.query(`INSERT INTO ${table} (id, product_id, version_no, status, effective_from, data_json)
                  VALUES ($1, 'P-LEGACY-VERSION', $2, '已生效', '2026-07-01', $3::jsonb)`, [id, versionNo, JSON.stringify({
                    id,
                    versionNo,
                    status: '已生效',
                    effectiveFrom: '2026-07-01',
                    effectiveTo: null,
                    changeReason: '历史兼容测试',
                    snapshot: {}
                })]);
            }
        }

        await expect(runMigrations(db)).resolves.toBeUndefined();
        const projection = (await createPostgresRepositories(db).products.listProductListProjections())
            .find((row) => row.product.productId === 'P-LEGACY-VERSION');
        expect(projection?.latestCostVersion?.versionNo).toBe(oversizedVersionNo);
        expect(projection?.latestPriceVersion?.versionNo).toBe(oversizedVersionNo);
        expect(await db.database.prepare("SELECT COUNT(*) AS count FROM product_cost_versions WHERE version_no = 'legacy-final'").get())
            .toEqual({ count: 1 });
        await db.close();
    });
    it('rejects malformed quote commission fields before repository persistence', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'rbos-sqlite-quote-commission-'));
        dirs.push(dir);
        const db = openStagingDatabase(await testDatabaseUrl(await testDatabaseUrl(join(dir, 'staging.sqlite'))));
        await runMigrations(db);
        await seedStagingDatabase(db);
        const repos = createPostgresRepositories(db);
        const product = await repos.products.createProduct({
            productCode: 'QUOTE-COMMISSION-001',
            productName: '报价佣金校验产品',
            brandName: '报价佣金品牌',
            category: '报价佣金品类',
            specification: '标准规格',
            status: '启用'
        }, '测试员');
        await repos.products.createSalesUnit({ productId: product.productId, salesUnitCode: 'SU-QUOTE-COMMISSION', name: '报价佣金销售单元' }, '测试员');
        await expect(repos.channelQuotes.createQuote({
            channel: 'direct',
            channelLabel: '直营',
            shop: '测试客户',
            salesUnitCode: 'SU-QUOTE-COMMISSION',
            quotePrice: 100,
            floorPrice: 80,
            commissionRate: 'not-a-number'
        }, '测试员')).rejects.toThrow(/INVALID_NUMERIC_VALUE/);
        const count = await db.database.prepare('SELECT COUNT(*) AS count FROM channel_quotes').get() as {
            count: number;
        };
        expect(count.count).toBe(0);
        await db.close();
    });
    it('keeps startup safe and lossless when legacy data already has duplicate product codes', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'rbos-sqlite-dup-'));
        dirs.push(dir);
        const db = openStagingDatabase(await testDatabaseUrl(await testDatabaseUrl(join(dir, 'staging.sqlite'))));
        // Simulate a database created before the unique index existed: the products
        // table holds duplicate codes and there is no unique index yet.
        await db.database.exec(`CREATE TABLE products (
        product_id TEXT PRIMARY KEY,
        product_code TEXT NOT NULL,
        product_name TEXT NOT NULL,
        status TEXT NOT NULL,
        data_json TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      )`);
        const insert = db.database.prepare('INSERT INTO products (product_id, product_code, product_name, status, data_json) VALUES (?, ?, ?, ?, ?)');
        await insert.run('P-DUP-1', 'DUP-001', '甲', '启用', JSON.stringify({ productId: 'P-DUP-1', productCode: 'DUP-001' }));
        await insert.run('P-DUP-2', 'DUP-001', '乙', '启用', JSON.stringify({ productId: 'P-DUP-2', productCode: 'DUP-001' }));
        // Must not throw (a thrown UNIQUE would abort the transaction and block startup).
        await expect(runMigrations(db)).resolves.toBeUndefined();
        const index = async (name: string) => await db.database.prepare("SELECT indexname AS name FROM pg_indexes WHERE schemaname = current_schema() AND indexname = ?").get(name) as {
            name: string;
        } | undefined;
        expect(await index('idx_products_product_code_unique')).toBeUndefined();
        expect(await index('idx_products_product_code')).toBeTruthy();
        // No duplicate row was destroyed — data integrity preserved for manual cleanup.
        const count = await db.database.prepare('SELECT COUNT(*) AS c FROM products').get() as {
            c: number;
        };
        expect(count.c).toBe(2);
        await db.close();
    });
    it('keeps startup additive when historical product version numbers are duplicated', async () => {
        const db = openStagingDatabase(await testDatabaseUrl('legacy-duplicate-product-versions'));
        await runMigrations(db);
        await db.query('DROP INDEX idx_product_cost_versions_product_version_unique');
        await db.query('DROP INDEX idx_product_price_versions_product_version_unique');
        await db.database.prepare('INSERT INTO products (product_id, product_code, product_name, status, data_json) VALUES (?, ?, ?, ?, ?)')
            .run('P-DUP-VERSION', 'DUP-VERSION', '重复版本产品', '启用', JSON.stringify({ productId: 'P-DUP-VERSION', productCode: 'DUP-VERSION', productName: '重复版本产品', status: '启用' }));
        for (const [id, table] of [['CV-DUP-A', 'product_cost_versions'], ['CV-DUP-B', 'product_cost_versions'], ['PV-DUP-A', 'product_price_versions'], ['PV-DUP-B', 'product_price_versions']] as const) {
            await db.query(`INSERT INTO ${table} (id, product_id, version_no, status, effective_from, data_json) VALUES ($1, 'P-DUP-VERSION', 'v1', '已生效', '2026-01-01', $2::jsonb)`, [id, JSON.stringify({ id, versionNo: 'v1' })]);
        }
        await expect(runMigrations(db)).resolves.toBeUndefined();
        const indexes = (await db.query<{ indexname: string }>("SELECT indexname FROM pg_indexes WHERE schemaname = current_schema() AND tablename IN ('product_cost_versions', 'product_price_versions')")).rows.map((row) => row.indexname);
        expect(indexes).toContain('idx_product_cost_versions_product_version');
        expect(indexes).toContain('idx_product_price_versions_product_version');
        expect(indexes).not.toContain('idx_product_cost_versions_product_version_unique');
        expect(indexes).not.toContain('idx_product_price_versions_product_version_unique');
        await db.close();
    });
    it('keeps startup additive when historical sales-unit codes collide across storage tables', async () => {
        const db = openStagingDatabase(await testDatabaseUrl('legacy-duplicate-sales-unit-codes'));
        await runMigrations(db);
        await db.query('DROP INDEX idx_sales_units_sales_unit_code_unique');
        await db.query('DROP INDEX idx_sales_units_optional_sales_unit_code_unique');
        await db.database.prepare('INSERT INTO products (product_id, product_code, product_name, status, data_json) VALUES (?, ?, ?, ?, ?)')
            .run('P-DUP-SU', 'DUP-SU', '重复销售单元产品', '启用', JSON.stringify({ productId: 'P-DUP-SU', productCode: 'DUP-SU' }));
        await db.database.prepare('INSERT INTO sales_units (id, product_id, sales_unit_code, status, data_json) VALUES (?, ?, ?, ?, ?)')
            .run('SU-DUP-A', 'P-DUP-SU', 'DUPLICATE-CODE', '启用', JSON.stringify({ salesUnitId: 'SU-DUP-A', salesUnitCode: 'DUPLICATE-CODE' }));
        await db.database.prepare('INSERT INTO sales_units_optional (id, product_id, sales_unit_code, status, data_json) VALUES (?, ?, ?, ?, ?)')
            .run('SU-DUP-B', '', 'duplicate-code', '启用', JSON.stringify({ salesUnitId: 'SU-DUP-B', salesUnitCode: 'duplicate-code' }));
        await expect(runMigrations(db)).resolves.toBeUndefined();
        const indexes = (await db.query<{ indexname: string }>("SELECT indexname FROM pg_indexes WHERE schemaname = current_schema() AND tablename IN ('sales_units', 'sales_units_optional')")).rows.map((row) => row.indexname);
        expect(indexes).toContain('idx_sales_units_sales_unit_code');
        expect(indexes).toContain('idx_sales_units_optional_sales_unit_code');
        expect(indexes).not.toContain('idx_sales_units_sales_unit_code_unique');
        expect(indexes).not.toContain('idx_sales_units_optional_sales_unit_code_unique');
        await db.close();
    });
    it('keeps startup additive when historical normalized user logins differ only by case', async () => {
        const db = openStagingDatabase(await testDatabaseUrl('legacy-duplicate-normalized-user-logins'));
        await runMigrations(db);
        await db.query('DROP INDEX idx_users_normalized_login_unique');
        await db.query('DROP INDEX idx_users_email_unique');
        await db.database.prepare('INSERT INTO roles (id, label, name, permissions_json, data_json) VALUES (?, ?, ?, ?, ?)')
            .run('legacy_login_role', '历史账号角色', '历史账号角色', '[]', JSON.stringify({ id: 'legacy_login_role', label: '历史账号角色', permissions: [] }));
        const insert = db.database.prepare('INSERT INTO users (id, email, name, role_id, status, data_json) VALUES (?, ?, ?, ?, ?, ?)');
        await insert.run('U-LEGACY-LOGIN-A', 'Case.Login', '历史账号 A', 'legacy_login_role', '启用', JSON.stringify({ id: 'U-LEGACY-LOGIN-A', loginAccount: 'Case.Login', roleId: 'legacy_login_role' }));
        await insert.run('U-LEGACY-LOGIN-B', 'case.login', '历史账号 B', 'legacy_login_role', '启用', JSON.stringify({ id: 'U-LEGACY-LOGIN-B', loginAccount: 'case.login', roleId: 'legacy_login_role' }));
        await expect(runMigrations(db)).resolves.toBeUndefined();
        const indexes = (await db.query<{ indexname: string }>("SELECT indexname FROM pg_indexes WHERE schemaname = current_schema() AND tablename = 'users'")).rows.map((row) => row.indexname);
        expect(indexes).toContain('idx_users_normalized_login');
        expect(indexes).toContain('idx_users_email');
        expect(indexes).not.toContain('idx_users_normalized_login_unique');
        expect(indexes).not.toContain('idx_users_email_unique');
        expect(Number((await db.query<{ count: string }>('SELECT COUNT(*)::bigint AS count FROM users')).rows[0].count)).toBe(2);
        await db.close();
    });
    it('syncs product catalog edits by stable option id instead of same-kind duplicate names', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'rbos-sqlite-option-id-sync-'));
        dirs.push(dir);
        const db = openStagingDatabase(await testDatabaseUrl(await testDatabaseUrl(join(dir, 'staging.sqlite'))));
        await runMigrations(db);
        await seedStagingDatabase(db);
        const repos = createPostgresRepositories(db);
        const firstBrand = await repos.productCatalog.createOption('brands', { name: '同名品牌', code: 'DUPA', owner: 'U-PM-01 / 蔡燕', status: '启用' }, '测试员');
        const secondBrand = await repos.productCatalog.createOption('brands', { name: '同名品牌', code: 'DUPB', owner: 'U-PM-01 / 蔡燕', status: '启用' }, '测试员');
        const firstProduct = await repos.products.createProduct({
            productCode: 'OPTION-ID-A-001',
            productName: '稳定关联产品 A',
            brandName: '同名品牌',
            category: '稳定品类',
            specification: '标准规格',
            catalogOptionIds: { brands: firstBrand.id }
        }, '测试员');
        const secondProduct = await repos.products.createProduct({
            productCode: 'OPTION-ID-B-001',
            productName: '稳定关联产品 B',
            brandName: '同名品牌',
            category: '稳定品类',
            specification: '标准规格',
            catalogOptionIds: { brands: secondBrand.id }
        }, '测试员');
        const savedSecondProduct = await repos.products.updateProduct(secondProduct.productId, { productName: '稳定关联产品 B 更新', brandName: '同名品牌' }, '测试员');
        expect(savedSecondProduct).toMatchObject({
            brandName: '同名品牌',
            catalogOptionIds: expect.objectContaining({ brands: secondBrand.id })
        });
        await repos.productCatalog.updateOption('brands', firstBrand.id, { name: '同名品牌已改名', code: 'DUPA', owner: 'U-PM-01 / 蔡燕', status: '启用' }, '测试员');
        await expect((await repos.products.findProduct(firstProduct.productId))?.product).toMatchObject({
            brandName: '同名品牌已改名',
            catalogOptionIds: expect.objectContaining({ brands: firstBrand.id })
        });
        await expect((await repos.products.findProduct(secondProduct.productId))?.product).toMatchObject({
            brandName: '同名品牌',
            catalogOptionIds: expect.objectContaining({ brands: secondBrand.id })
        });
        await db.close();
    });
    it('syncs legacy products by the catalog option snapshot from before a rename', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'rbos-sqlite-legacy-catalog-sync-'));
        dirs.push(dir);
        const db = openStagingDatabase(await testDatabaseUrl(await testDatabaseUrl(join(dir, 'staging.sqlite'))));
        await runMigrations(db);
        await seedStagingDatabase(db);
        const repos = createPostgresRepositories(db);
        const category = await repos.productCatalog.createOption('categories', { name: '旧名称品类', code: 'OLD-CAT', owner: 'U-PM-01 / 蔡燕', status: '启用' }, '测试员');
        await db.database
            .prepare('INSERT INTO products (product_id, product_code, product_name, status, data_json) VALUES (?, ?, ?, ?, ?)')
            .run('P-LEGACY-CATEGORY-SYNC', 'LEGACY-CATEGORY-SYNC-001', '旧目录引用产品', '启用', JSON.stringify({
            productId: 'P-LEGACY-CATEGORY-SYNC',
            productCode: 'LEGACY-CATEGORY-SYNC-001',
            productName: '旧目录引用产品',
            brandName: '旧品牌',
            category: '旧名称品类',
            specification: '标准规格',
            lifecycleStage: '准备上市',
            status: '启用'
        }));
        await repos.productCatalog.updateOption('categories', category.id, { name: '新名称品类', code: 'NEW-CAT', owner: 'U-PM-01 / 蔡燕', status: '启用' }, '测试员');
        await expect((await repos.products.findProduct('P-LEGACY-CATEGORY-SYNC'))?.product).toMatchObject({
            category: '新名称品类',
            catalogOptionIds: expect.objectContaining({ categories: category.id })
        });
        await db.close();
    });
    it('enforces platform shop owner candidates while preserving unchanged legacy owners', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'rbos-sqlite-platform-shop-owner-'));
        dirs.push(dir);
        const db = openStagingDatabase(await testDatabaseUrl(await testDatabaseUrl(join(dir, 'staging.sqlite'))));
        await runMigrations(db);
        await seedDefaultTestUsers(db);
        const repos = createPostgresRepositories(db);
        await expect(repos.platformShops.createShop({ shopCode: 'SHOP-INVALID-OWNER', shop: '无效负责人店铺', owner: 'U-SALES-01', platform: '手工渠道', channel: 'manual' }, '测试员')).rejects.toThrow(/INVALID_PLATFORM_SHOP_OWNER/);
        const created = await repos.platformShops.createShop({ shopCode: 'SHOP-VALID-OWNER', shop: '合法负责人店铺', owner: 'U-ECM-01', platform: '手工渠道', channel: 'manual' }, '测试员');
        expect(created).toMatchObject({ status: 'created', shop: { owner: 'U-ECM-01 / 陈君权' } });
        const legacyShop = {
            id: 'SHOP-LEGACY-OWNER',
            shopCode: 'SHOP-LEGACY-OWNER',
            channel: 'legacy',
            category: '自营',
            platform: '历史平台',
            shop: '历史负责人店铺',
            owner: 'U-SALES-01 / 陈秉宏',
            skuMappings: 0,
            frontStoreUrl: '',
            importTemplate: '历史模板',
            salesReportScope: '历史报表',
            settlementEntity: '历史主体',
            status: '启用'
        };
        await db.database
            .prepare('INSERT INTO platform_shops (id, channel, platform, shop, status, data_json) VALUES (?, ?, ?, ?, ?, ?)')
            .run(legacyShop.id, legacyShop.channel, legacyShop.platform, legacyShop.shop, legacyShop.status, JSON.stringify(legacyShop));
        const updated = await repos.platformShops.updateShop(legacyShop.id, { platform: '历史平台更新' }, '测试员');
        expect(updated).toMatchObject({ platform: '历史平台更新', owner: legacyShop.owner });
        await expect(repos.platformShops.updateShop(legacyShop.id, { owner: 'U-SALES-01' }, '测试员')).rejects.toThrow(/INVALID_PLATFORM_SHOP_OWNER/);
        await expect(await (await repos.platformShops.listShops()).find((shop) => shop.id === legacyShop.id)).toMatchObject({ owner: legacyShop.owner });
        await db.close();
    });
    it('backfills missing product catalog option ids idempotently and skips ambiguous duplicate names', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'rbos-sqlite-option-id-backfill-'));
        dirs.push(dir);
        const db = openStagingDatabase(await testDatabaseUrl(await testDatabaseUrl(join(dir, 'staging.sqlite'))));
        await runMigrations(db);
        await seedStagingDatabase(db);
        const repos = createPostgresRepositories(db) as Awaited<ReturnType<typeof createPostgresRepositories>> & {
            productCatalog: Awaited<ReturnType<typeof createPostgresRepositories>>['productCatalog'] & {
                backfillProductCatalogOptionIds: (operator: string) => {
                    updated: number;
                    skipped: number;
                    warnings: string[];
                };
            };
        };
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        try {
            const uniqueBrand = await repos.productCatalog.createOption('brands', { name: '唯一旧品牌', code: 'UNIQUELEGACY', owner: 'U-PM-01 / 蔡燕', status: '启用' }, '测试员');
            await repos.productCatalog.createOption('categories', { name: '重名旧品类', code: 'DUPCAT1', owner: 'U-PM-01 / 蔡燕', status: '启用' }, '测试员');
            await repos.productCatalog.createOption('categories', { name: '重名旧品类', code: 'DUPCAT2', owner: 'U-PM-01 / 蔡燕', status: '启用' }, '测试员');
            await db.database
                .prepare('INSERT INTO products (product_id, product_code, product_name, status, data_json) VALUES (?, ?, ?, ?, ?)')
                .run('P-LEGACY-OPTION-01', 'LEGACY-OPTION-001', '旧数据产品', '启用', JSON.stringify({
                productId: 'P-LEGACY-OPTION-01',
                productCode: 'LEGACY-OPTION-001',
                productName: '旧数据产品',
                brandName: '唯一旧品牌',
                category: '重名旧品类',
                specification: '标准规格',
                lifecycleStage: '准备上市',
                status: '启用'
            }));
            const first = await repos.productCatalog.backfillProductCatalogOptionIds('测试员');
            const second = await repos.productCatalog.backfillProductCatalogOptionIds('测试员');
            const product = (await repos.products.findProduct('P-LEGACY-OPTION-01'))?.product as unknown as Record<string, unknown>;
            expect(first).toMatchObject({ updated: 1, skipped: 1 });
            expect(first.warnings[0]).toContain('重名旧品类');
            expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('重名旧品类'));
            expect(second).toMatchObject({ updated: 0, skipped: 1 });
            expect(product.catalogOptionIds).toEqual({ brands: uniqueBrand.id });
            expect(product.category).toBe('重名旧品类');
        }
        finally {
            warnSpy.mockRestore();
            await db.close();
        }
    });
});
