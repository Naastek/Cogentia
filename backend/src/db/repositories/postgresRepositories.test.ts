import { testDatabaseUrl } from "../../../tests/helpers/postgresTestDatabase.js";
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openStagingDatabase, type StagingDatabase } from '../connection.js';
import { runMigrations } from '../migrate.js';
import { seedStagingDatabase } from '../seed.js';
import { createPostgresRepositories } from './postgresRepositories.js';
import { seedDefaultTestUsers } from '../../../tests/helpers/seedTestUsers.js';
import { verifyPassword } from '../../auth/password.js';
const openDatabases: StagingDatabase[] = [];
async function openSeededRepositories() {
    const database = openStagingDatabase(await testDatabaseUrl(await testDatabaseUrl(':memory:')));
    openDatabases.push(database);
    await runMigrations(database);
    await seedStagingDatabase(database);
    await seedDefaultTestUsers(database);
    return { database, repositories: createPostgresRepositories(database) };
}
async function secondRepository(database: StagingDatabase) {
    const second = openStagingDatabase(database.databaseUrl);
    openDatabases.push(second);
    return createPostgresRepositories(second);
}
afterEach(async () => {
    while (openDatabases.length > 0) {
        await openDatabases.pop()?.close();
    }
});
describe('PostgreSQL inventory repositories', () => {
    it('never hard deletes when another connection archives a shop between preflight and the transaction lock', async () => {
        const { database, repositories } = await openSeededRepositories();
        const created = await repositories.platformShops.createShop({ shopCode: 'SHOP-ARCHIVE-RACE', shop: '并发归档验收店铺', category: '渠道', platform: '手工渠道', channel: 'manual', status: '启用' }, 'tester');
        expect(created.status).toBe('created');
        await repositories.platformShops.createShopAlias({ shopId: 'SHOP-ARCHIVE-RACE', rawShopName: '并发归档别名' }, 'tester');
        const concurrent = await secondRepository(database);
        let concurrentArchives = 0;
        const interleaved: StagingDatabase = {
            ...database,
            async transaction(work) {
                // The first request has completed its active-shop preflight but has not locked it yet.
                concurrentArchives += 1;
                expect(await concurrent.platformShops.deleteShop('SHOP-ARCHIVE-RACE', 'concurrent')).toMatchObject({ status: 'archived' });
                return database.transaction(work);
            }
        };
        const result = await createPostgresRepositories(interleaved).platformShops.deleteShop('SHOP-ARCHIVE-RACE', 'first');
        expect(concurrentArchives).toBe(1);
        expect(result).toMatchObject({ status: 'archived', shop: { id: 'SHOP-ARCHIVE-RACE', status: '已归档', deleteMode: 'archived' }, deletedAliases: 0 });
        expect(await database.database.prepare('SELECT status FROM platform_shops WHERE id = ?').get('SHOP-ARCHIVE-RACE')).toEqual({ status: '已归档' });
        expect(await database.database.prepare('SELECT status FROM platform_shop_aliases WHERE shop_id = ?').get('SHOP-ARCHIVE-RACE')).toEqual({ status: '已归档' });
        const audits = await database.database.prepare("SELECT action FROM audit_logs WHERE target = ? AND action IN ('归档店铺档案', '删除店铺档案')").all('并发归档验收店铺');
        expect(audits).toEqual([{ action: '归档店铺档案' }]);
    });
    it('loads active and archived shop profiles in one query without computing or persisting deletion eligibility', async () => {
        const { database, repositories } = await openSeededRepositories();
        for (const size of [1, 100]) {
            await database.query(`INSERT INTO platform_shops (id, channel, platform, shop, status, data_json)
                SELECT 'SHOP-PERF-' || n, 'manual', '本地验收', '性能样例' || n,
                    CASE WHEN n % 2 = 0 THEN '已归档' ELSE '启用' END,
                    jsonb_build_object('id', 'SHOP-PERF-' || n, 'shopCode', 'SHOP-PERF-' || n,
                        'channel', 'manual', 'platform', '本地验收', 'shop', '性能样例' || n,
                        'status', CASE WHEN n % 2 = 0 THEN '已归档' ELSE '启用' END,
                        'canHardDelete', true, 'hasReferences', false, 'deleteMode', 'archived')
                FROM generate_series(1, $1::int) n ON CONFLICT DO NOTHING`, [size]);
            const queries = vi.spyOn(database.pool, 'query');
            try {
                const rows = await repositories.platformShops.listShops();
                expect(queries).toHaveBeenCalledTimes(1);
                const samples = rows.filter((row) => row.id.startsWith('SHOP-PERF-'));
                expect(samples).toHaveLength(size);
                for (const row of samples) {
                    expect(row.createdAt).toEqual(expect.any(String));
                    expect(row).not.toHaveProperty('canHardDelete');
                    expect(row).not.toHaveProperty('hasReferences');
                    expect(row).not.toHaveProperty('deleteMode');
                }
            } finally {
                queries.mockRestore();
            }
        }
        const stored = await database.query("SELECT data_json ->> 'canHardDelete' AS value FROM platform_shops WHERE id = 'SHOP-PERF-1'");
        expect(stored.rows[0].value).toBe('true');
    });
    it('normalizes legacy empty composition summaries without rewriting stored goods data', async () => {
        const { database, repositories } = await openSeededRepositories();
        const legacyRow = {
            id: 'SU-LEGACY-EMPTY-COMPONENTS',
            salesUnitId: 'SU-LEGACY-EMPTY-COMPONENTS',
            salesUnitCode: 'SU-LEGACY-EMPTY-COMPONENTS',
            componentsSummary: '未配置组件',
            codeReviewStatus: 'pending',
            status: '停用'
        };
        await database.database.prepare(`INSERT INTO sales_units_optional
          (id, product_id, sales_unit_code, status, data_json)
          VALUES (?, NULL, ?, ?, ?)`)
            .run(legacyRow.id, legacyRow.salesUnitCode, legacyRow.status, JSON.stringify(legacyRow));

        const rows = await repositories.products.listSalesUnits();

        expect(rows.find((row) => row.salesUnitCode === legacyRow.salesUnitCode)).toMatchObject({
            components: [],
            componentsSummary: '未配置组成产品'
        });
        const stored = await database.database.prepare('SELECT data_json FROM sales_units_optional WHERE id = ?').get(legacyRow.id) as { data_json: unknown };
        expect(JSON.parse(String(stored.data_json))).toMatchObject({ componentsSummary: '未配置组件' });
    });

    it('batch-assembles product list reference flags without changing their semantics', async () => {
        const { repositories } = await openSeededRepositories();
        const referenced = await repositories.products.createProduct({ productCode: 'LIST-REF-001', productName: '有引用产品', status: '启用' }, 'tester');
        const unreferenced = await repositories.products.createProduct({ productCode: 'LIST-REF-002', productName: '无引用产品', status: '启用' }, 'tester');
        await repositories.products.addCostVersion(referenced.productId, { effectiveFrom: '2026-01-01', factoryCost: 10 }, 'tester');
        const rows = await repositories.products.listProducts();
        expect(rows.find((row) => row.productId === referenced.productId)).toMatchObject({ hasReferences: true, canHardDelete: false });
        expect(rows.find((row) => row.productId === unreferenced.productId)).toMatchObject({ hasReferences: false, canHardDelete: false });
    });
    it('projects every product with its latest financial versions in a constant number of queries', async () => {
        const { database, repositories } = await openSeededRepositories();
        const first = await repositories.products.createProduct({ productCode: 'LIST-PROJECTION-001', productName: '投影产品一', status: '启用' }, 'tester');
        const second = await repositories.products.createProduct({ productCode: 'LIST-PROJECTION-002', productName: '投影产品二', status: '启用' }, 'tester');
        await repositories.products.addCostVersion(first.productId, { effectiveFrom: '2026-01-01', factoryCost: 10 }, 'tester');
        await repositories.products.addCostVersion(first.productId, { effectiveFrom: '2026-02-01', factoryCost: 12 }, 'tester');
        await repositories.products.addPriceVersion(first.productId, { effectiveFrom: '2026-01-01', standardPrice: 20 }, 'tester');
        await repositories.products.addPriceVersion(first.productId, { effectiveFrom: '2026-03-01', standardPrice: 24 }, 'tester');
        await repositories.products.addCostVersion(second.productId, { effectiveFrom: '2026-04-01', factoryCost: 30 }, 'tester');

        let queryCount = 0;
        const countedDatabase: StagingDatabase = {
            ...database,
            database: {
                get isTransaction() {
                    return database.database.isTransaction;
                },
                prepare(sql) {
                    queryCount += 1;
                    return database.database.prepare(sql);
                },
                async exec(sql) {
                    queryCount += 1;
                    await database.database.exec(sql);
                }
            }
        };

        const rows = await createPostgresRepositories(countedDatabase).products.listProductListProjections();

        expect(queryCount).toBe(2);
        expect(rows.find((row) => row.product.productId === first.productId)).toMatchObject({
            latestCostVersion: { effectiveFrom: '2026-02-01', snapshot: { factoryCost: 12 } },
            latestPriceVersion: { effectiveFrom: '2026-03-01', snapshot: { standardPrice: 24 } }
        });
        expect(rows.find((row) => row.product.productId === second.productId)).toMatchObject({
            latestCostVersion: { effectiveFrom: '2026-04-01', snapshot: { factoryCost: 30 } }
        });
    });
    it('loads login-record page summaries with a constant number of queries', async () => {
        const { database } = await openSeededRepositories();
        const insert = database.database.prepare(`INSERT INTO audit_logs
          (id, at, operator, action, target, data_json, session_jti)
          VALUES (?, ?, ?, ?, ?, ?, ?)`);
        for (const [index, sessionJti] of ['SESSION-A', 'SESSION-B', 'SESSION-C'].entries()) {
            await insert.run(`LOGIN-${index}`, `2026-07-13T00:00:0${index}.000Z`, 'tester', 'auth.login', `account-${index}`, '{}', sessionJti);
            await insert.run(`ACTION-${index}`, `2026-07-13T00:01:0${index}.000Z`, 'tester', '创建产品', `product-${index}`, '{}', sessionJti);
        }
        let queryCount = 0;
        const countedDatabase: StagingDatabase = {
            ...database,
            database: {
                get isTransaction() {
                    return database.database.isTransaction;
                },
                prepare(sql) {
                    queryCount += 1;
                    return database.database.prepare(sql);
                },
                async exec(sql) {
                    queryCount += 1;
                    await database.database.exec(sql);
                }
            }
        };
        const result = await createPostgresRepositories(countedDatabase).audit.listLoginRecords({ limit: 2, offset: 0 });
        expect(result.total).toBe(3);
        expect(result.rows).toHaveLength(2);
        expect(result.rows.every((row) => row.pageSummaries.some((summary) => summary.pageKey === 'product.products' && summary.count === 1))).toBe(true);
        expect(queryCount).toBe(3);
    });

    it('updates editable warehouse profile fields without changing the warehouse code', async () => {
        const { repositories } = await openSeededRepositories();
        const updated = await repositories.inventory.updateWarehouse('WH-AH-CZ', { name: '安徽滁州润佳', status: '停用', region: '安徽滁州', type: '三方履约仓' }, 'tester');
        expect(updated).toMatchObject({
            id: 'WH-AH-CZ',
            code: 'WH-AH-CZ',
            name: '安徽滁州润佳',
            status: '停用',
            region: '安徽滁州',
            type: '三方履约仓'
        });
        const cleared = await repositories.inventory.updateWarehouse('WH-AH-CZ', { name: '安徽滁州润佳', status: '启用', region: '', type: '' }, 'tester');
        expect(cleared).toMatchObject({
            id: 'WH-AH-CZ',
            region: '',
            type: ''
        });
        const renamed = await repositories.inventory.updateWarehouse('WH-AH-CZ', { name: '安徽滁州润佳二号' }, 'tester');
        expect(renamed).toMatchObject({
            id: 'WH-AH-CZ',
            name: '安徽滁州润佳二号',
            region: '',
            type: ''
        });
    });
    it('serializes warehouse rename-vs-rename and rename-vs-create by the shared name lock', async () => {
        const { database, repositories } = await openSeededRepositories();
        const concurrent = await secondRepository(database);
        await repositories.inventory.createWarehouse({ code: 'RACE-WH-A', name: '原始仓库 A', status: '启用' }, 'creator');
        await repositories.inventory.createWarehouse({ code: 'RACE-WH-B', name: '原始仓库 B', status: '启用' }, 'creator');
        await repositories.inventory.createWarehouse({ code: 'RACE-WH-C', name: '原始仓库 C', status: '启用' }, 'creator');
        await database.query('DROP INDEX IF EXISTS idx_warehouses_name_unique');
        const renameResults = await Promise.allSettled([
            repositories.inventory.updateWarehouse('WH-RACE-WH-A', { name: '并发目标仓库' }, 'renamer-a'),
            concurrent.inventory.updateWarehouse('WH-RACE-WH-B', { name: '并发目标仓库' }, 'renamer-b')
        ]);
        expect(renameResults.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
        expect(renameResults.find((result) => result.status === 'rejected')).toMatchObject({
            reason: expect.objectContaining({ message: 'WAREHOUSE_NAME_DUPLICATE' })
        });
        expect((await database.query<{ count: number }>("SELECT COUNT(*)::int AS count FROM warehouses WHERE name = '并发目标仓库'")).rows[0].count).toBe(1);
        const renameVsCreateResults = await Promise.allSettled([
            repositories.inventory.updateWarehouse('WH-RACE-WH-C', { name: '改名创建共享仓库' }, 'renamer-c'),
            concurrent.inventory.createWarehouse({ code: 'RACE-WH-D', name: '改名创建共享仓库', status: '启用' }, 'creator-d')
        ]);
        expect(renameVsCreateResults.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
        expect(renameVsCreateResults.find((result) => result.status === 'rejected')).toMatchObject({
            reason: expect.objectContaining({ message: 'WAREHOUSE_NAME_DUPLICATE' })
        });
        expect((await database.query<{ count: number }>("SELECT COUNT(*)::int AS count FROM warehouses WHERE name = '改名创建共享仓库'")).rows[0].count).toBe(1);
    });
    it('matches a warehouse-code import to one clear existing warehouse name variant', async () => {
        const { repositories } = await openSeededRepositories();
        await repositories.inventory.updateWarehouse('WH-HN-CZ', { name: '湖南郴州', status: '启用' }, 'tester');
        const preview = await repositories.salesUnitWarehouseCodes.previewImport({
            rows: [{ rowNo: 2, productName: '鹰嘴豆奶*1箱', shippingCode: 'FZ-YZDN-1BOX', warehouseName: '湖南郴州景发' }]
        });
        expect(preview.counts).toMatchObject({ total: 1, create: 1, error: 0 });
        expect(preview.rows[0]).toMatchObject({
            action: 'create',
            warehouseId: 'WH-HN-CZ',
            warehouseName: '湖南郴州',
            errors: []
        });
        expect(preview.rows[0].warnings).toContain('仓库名称已按系统仓库“湖南郴州”匹配');
    });
});

describe('PostgreSQL transaction regressions', () => {
    it('never revives an archived product when an ordinary edit races the archive', async () => {
        const { database, repositories } = await openSeededRepositories();
        const concurrent = await secondRepository(database);
        const product = await repositories.products.createProduct({ productCode: 'PRODUCT-ARCHIVE-RACE', productName: '归档并发产品', status: '启用' }, 'creator');
        await Promise.all([
            repositories.products.updateProduct(product.productId, { productName: '并发编辑名称' }, 'editor'),
            concurrent.products.deleteProduct(product.productId, 'archiver')
        ]);
        const stored = await database.query<{ status: string; data_json: Record<string, unknown> }>('SELECT status, data_json FROM products WHERE product_id = $1', [product.productId]);
        expect(stored.rows[0].status).toBe('已归档');
        expect(JSON.parse(String(stored.rows[0].data_json))).toEqual(expect.objectContaining({ status: '已归档' }));
    });

    it('serializes inverse product-relation replacements into one valid canonical relation set', async () => {
        const { database, repositories } = await openSeededRepositories();
        const concurrent = await secondRepository(database);
        const productA = await repositories.products.createProduct({ productCode: 'RELATION-RACE-A', productName: '并发关联产品 A', status: '启用' }, 'creator');
        const productB = await repositories.products.createProduct({ productCode: 'RELATION-RACE-B', productName: '并发关联产品 B', status: '启用' }, 'creator');
        const results = await Promise.allSettled([
            repositories.products.replaceProductRelations(productA.productId, [productB.productId], 'editor-a'),
            concurrent.products.replaceProductRelations(productB.productId, [productA.productId], 'editor-b')
        ]);
        expect(results.every((result) => result.status === 'fulfilled' && result.value.status === 'ok')).toBe(true);
        const [leftProductId, rightProductId] = [productA.productId, productB.productId].sort();
        const rows = await database.query<{ relation_key: string; product_id: string; related_product_id: string }>(
            'SELECT relation_key, product_id, related_product_id FROM product_relations ORDER BY relation_key'
        );
        expect(rows.rows).toEqual([{
            relation_key: `${leftProductId}__${rightProductId}`,
            product_id: leftProductId,
            related_product_id: rightProductId
        }]);
        expect(await repositories.products.listProductRelations(productA.productId)).toEqual([
            expect.objectContaining({ relatedProductId: productB.productId })
        ]);
        expect(await concurrent.products.listProductRelations(productB.productId)).toEqual([
            expect.objectContaining({ relatedProductId: productA.productId })
        ]);
    });

    it('preserves a concurrent password change and monotonic tokenVersion across an admin PATCH', async () => {
        const { database, repositories } = await openSeededRepositories();
        const concurrent = await secondRepository(database);
        const [passwordResult] = await Promise.all([
            repositories.users.changePassword('U-PM-01', 'Demo123!', 'ConcurrentNew456!', '用户本人'),
            concurrent.users.updateUser('U-PM-01', { name: '并发修改后姓名' }, '管理员')
        ]);
        expect(passwordResult.status).toBe('ok');
        const stored = (await database.query<{ password_hash: string; data_json: Record<string, unknown> }>('SELECT password_hash, data_json FROM users WHERE id = $1', ['U-PM-01'])).rows[0];
        expect(verifyPassword('ConcurrentNew456!', stored.password_hash)).toBe(true);
        expect(verifyPassword('Demo123!', stored.password_hash)).toBe(false);
        expect(JSON.parse(String(stored.data_json))).toEqual(expect.objectContaining({ name: '并发修改后姓名', tokenVersion: 1, passwordResetRequired: false }));
    });

    it('serializes role-prefix ID allocation and case-insensitive login creation', async () => {
        const { database, repositories } = await openSeededRepositories();
        const concurrent = await secondRepository(database);
        const results = await Promise.allSettled([
            repositories.users.createUser({ loginAccount: 'Concurrent.Login', name: '并发用户 A', roleId: 'sales_assistant' }, 'admin-a'),
            concurrent.users.createUser({ loginAccount: 'concurrent.login', name: '并发用户 B', roleId: 'sales_assistant' }, 'admin-b')
        ]);
        expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
        const rejected = results.find((result) => result.status === 'rejected') as PromiseRejectedResult;
        expect(rejected.reason).toEqual(expect.objectContaining({ message: 'DUPLICATE_LOGIN_ACCOUNT' }));
        const rows = await database.query<{ id: string }>("SELECT id FROM users WHERE lower(email) = 'concurrent.login'");
        expect(rows.rows).toHaveLength(1);
        expect(rows.rows[0].id).toMatch(/^U-SA-\d+$/);
    });

    it('merges concurrent role authorization PATCH fields from the locked latest row', async () => {
        const { database, repositories } = await openSeededRepositories();
        const concurrent = await secondRepository(database);
        await repositories.users.createRole({ id: 'concurrent_role_patch', label: '并发角色', code: 'CRP', permissions: ['dashboard.view'] }, 'creator');
        await Promise.all([
            repositories.users.updateRole('concurrent_role_patch', { permissions: ['dashboard.view', 'sales.view'] }, 'permission-editor'),
            concurrent.users.updateRole('concurrent_role_patch', { visiblePages: ['dashboard.overview'] }, 'page-editor')
        ]);
        const role = JSON.parse(String((await database.query<{ data_json: Record<string, unknown> }>('SELECT data_json FROM roles WHERE id = $1', ['concurrent_role_patch'])).rows[0].data_json));
        expect(role).toEqual(expect.objectContaining({ permissions: ['dashboard.view', 'sales.view'], visiblePages: ['dashboard.overview'] }));
    });

    it('merges concurrent catalog field edits and cascades only the locked latest option', async () => {
        const { database, repositories } = await openSeededRepositories();
        const concurrent = await secondRepository(database);
        const option = await repositories.productCatalog.createOption('brands', { name: '并发品牌旧名', code: 'CONCURRENT-BRAND', owner: 'U-PM-01', status: '启用' }, 'creator');
        const product = await repositories.products.createProduct({ productCode: 'CATALOG-CASCADE-RACE', productName: '目录级联并发产品', brandName: '并发品牌旧名', status: '启用' }, 'creator');
        await Promise.all([
            repositories.productCatalog.updateOption('brands', option.id, { name: '并发品牌新名' }, 'name-editor'),
            concurrent.productCatalog.updateOption('brands', option.id, { status: '停用' }, 'status-editor')
        ]);
        const storedOption = JSON.parse(String((await database.query<{ data_json: Record<string, unknown> }>('SELECT data_json FROM product_catalog_options WHERE id = $1', [option.id])).rows[0].data_json));
        const storedProduct = JSON.parse(String((await database.query<{ data_json: Record<string, unknown> }>('SELECT data_json FROM products WHERE product_id = $1', [product.productId])).rows[0].data_json));
        expect(storedOption).toEqual(expect.objectContaining({ name: '并发品牌新名', status: '停用' }));
        expect(storedProduct).toEqual(expect.objectContaining({ brandName: '并发品牌新名' }));
    });

    it('serializes first catalog creation by kind and code with or without the legacy-tolerant unique index', async () => {
        const { database, repositories } = await openSeededRepositories();
        const concurrent = await secondRepository(database);
        const createPair = async (code: string) => {
            const results = await Promise.all([
                repositories.productCatalog.createOption('brands', { name: `${code} 品牌 A`, code, status: '启用' }, 'creator-a'),
                concurrent.productCatalog.createOption('brands', { name: `${code} 品牌 B`, code: code.toLowerCase(), status: '启用' }, 'creator-b')
            ]);
            expect(results[0].id).toBe(results[1].id);
            const rows = await database.query<{ id: string }>('SELECT id FROM product_catalog_options WHERE kind = $1 AND upper(code) = upper($2)', ['brands', code]);
            expect(rows.rows).toHaveLength(1);
            return results[0].id;
        };
        const existingId = await createPair('CATALOG-CREATE-CLEAN');
        await expect(repositories.productCatalog.createOption('brands', {
            id: existingId,
            name: '冲突目录 ID',
            code: 'CATALOG-DIFFERENT-CODE',
            status: '启用'
        }, 'creator-conflict')).rejects.toThrow('DUPLICATE_PRODUCT_CATALOG_OPTION');
        await database.query('DROP INDEX idx_product_catalog_options_code_unique');
        await createPair('CATALOG-CREATE-LEGACY');
    });

    it('rereads exact shop names after locking and returns existing for the concurrent loser', async () => {
        const { database, repositories } = await openSeededRepositories();
        const results = await Promise.all([
            repositories.platformShops.createShop({ shopCode: 'SHOP-RACE-A', shop: '并发同名店铺', owner: 'U-ECM-01', shopType: 'self_operated', category: '自营', platform: '手工渠道', channel: 'manual' }, 'creator-a'),
            repositories.platformShops.createShop({ shopCode: 'SHOP-RACE-B', shop: '并发同名店铺', owner: 'U-ECM-01', shopType: 'self_operated', category: '自营', platform: '手工渠道', channel: 'manual' }, 'creator-b')
        ]);
        expect(results.map((result) => result.status).sort()).toEqual(['created', 'existing']);
        expect((await database.query<{ count: number }>("SELECT COUNT(*)::int AS count FROM platform_shops WHERE shop = '并发同名店铺'")).rows[0].count).toBe(1);
    });

    it('shares the normalized shop-name lock between rename and create on a legacy-tolerant index', async () => {
        const { database, repositories } = await openSeededRepositories();
        const concurrent = await secondRepository(database);
        const base = await repositories.platformShops.createShop({
            shopCode: 'SHOP-RENAME-BASE', shop: '店铺改名原名', owner: 'U-ECM-01', shopType: 'self_operated', category: '自营', platform: '手工渠道', channel: 'manual'
        }, 'creator-base');
        expect(base.status).toBe('created');
        await database.query('DROP INDEX IF EXISTS idx_platform_shops_active_name_unique');
        const results = await Promise.allSettled([
            repositories.platformShops.updateShop('SHOP-RENAME-BASE', { shop: '改名创建并发店铺' }, 'renamer'),
            concurrent.platformShops.createShop({
                shopCode: 'SHOP-RENAME-CREATE', shop: '改名创建并发店铺', owner: 'U-ECM-01', shopType: 'self_operated', category: '自营', platform: '手工渠道', channel: 'manual'
            }, 'creator-concurrent')
        ]);
        expect((await database.query<{ count: number }>("SELECT COUNT(*)::int AS count FROM platform_shops WHERE shop = '改名创建并发店铺' AND status NOT IN ('archived', '已归档')")).rows[0].count).toBe(1);
        const rejected = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
        if (rejected) {
            expect(rejected.reason).toMatchObject({ message: 'PLATFORM_SHOP_DUPLICATE_NAME' });
        }
        else {
            const createResult = results[1] as PromiseFulfilledResult<Awaited<ReturnType<typeof concurrent.platformShops.createShop>>>;
            expect(createResult.value.status).toBe('existing');
        }
    });

    it('serializes case-insensitive sales-unit code creation and persists only one row', async () => {
        const { database, repositories } = await openSeededRepositories();
        const results = await Promise.allSettled([
            repositories.products.createSalesUnit({ salesUnitCode: 'SU-CONCURRENT-CODE', name: '并发销售单元 A' }, 'creator-a'),
            repositories.products.createSalesUnit({ salesUnitCode: 'su-concurrent-code', name: '并发销售单元 B' }, 'creator-b')
        ]);
        expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
        const rejected = results.find((result) => result.status === 'rejected') as PromiseRejectedResult;
        expect(rejected.reason).toEqual(expect.objectContaining({ message: 'DUPLICATE_SALES_UNIT_CODE' }));
        const count = await database.query<{ count: number }>(`SELECT COUNT(*)::int AS count FROM (
            SELECT sales_unit_code FROM sales_units UNION ALL SELECT sales_unit_code FROM sales_units_optional
          ) units WHERE upper(sales_unit_code) = 'SU-CONCURRENT-CODE'`);
        expect(count.rows[0].count).toBe(1);
    });

    it('allocates consecutive unique cost and price version numbers under concurrent writes', async () => {
        const { repositories } = await openSeededRepositories();
        const product = await repositories.products.createProduct({
            productCode: 'CONCURRENT-VERSION-001', productName: '并发版本产品', status: '启用'
        }, 'tester');
        const costVersions = await Promise.all([
            repositories.products.addCostVersion(product.productId, { effectiveFrom: '2026-09-01', factoryCost: 10 }, 'cost-a'),
            repositories.products.addCostVersion(product.productId, { effectiveFrom: '2026-09-02', factoryCost: 11 }, 'cost-b')
        ]);
        expect(costVersions.map((version) => version?.versionNo).sort()).toEqual(['v1', 'v2']);
        const priceVersions = await Promise.all([
            repositories.products.addPriceVersion(product.productId, { effectiveFrom: '2026-09-01', standardPrice: 20 }, 'price-a'),
            repositories.products.addPriceVersion(product.productId, { effectiveFrom: '2026-09-02', standardPrice: 21 }, 'price-b')
        ]);
        expect(priceVersions.map((version) => version?.versionNo).sort()).toEqual(['v1', 'v2']);
    });

    it('checks the settlement lock inside the quote transaction after waiting for the month lock', async () => {
        const { database, repositories } = await openSeededRepositories();
        const blocker = await database.pool.connect();
        await blocker.query('BEGIN');
        await blocker.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['settlement-month:2026-09']);
        let reachedLock!: () => void;
        const lockReached = new Promise<void>((resolve) => { reachedLock = resolve; });
        const originalQuery = database.query;
        database.query = (sql, values) => {
            if (sql.includes('pg_advisory_xact_lock') && values?.[0] === 'settlement-month:2026-09') reachedLock();
            return originalQuery(sql, values);
        };
        const create = repositories.channelQuotes.createQuote({
            salesUnitCode: 'SU-LOCK-RACE',
            channel: 'direct',
            quotePrice: 120,
            floorPrice: 100,
            effectiveFrom: '2026-09-10',
            settlementMonth: '2026-09'
        }, 'tester');
        await lockReached;
        await blocker.query(`INSERT INTO month_close_batches (id, settlement_month, locked, status, diff_json, data_json)
            VALUES ('MC-LOCK-RACE', '2026-09', 1, 'locked', '{}', '{}')`);
        await blocker.query('COMMIT');
        blocker.release();
        await expect(create).rejects.toThrow('SETTLEMENT_MONTH_LOCKED');
        expect((await database.query<{ count: number }>('SELECT COUNT(*)::int AS count FROM channel_quotes')).rows[0].count).toBe(0);
    });

    it('rereads the warehouse-rule version only after acquiring its advisory lock', async () => {
        const { database, repositories } = await openSeededRepositories();
        const first = await repositories.warehouseSalesRules.createRule({
            warehouseId: 'WH-AH-CZ',
            templateType: 'runjia_chuzhou',
            amountField: '订单支付金额',
            amountGranularity: 'package',
            effectiveFrom: '2026-09-01',
            status: 'active'
        }, 'tester');
        const lockKey = 'warehouse-sales-rule:WH-AH-CZ:runjia_chuzhou';
        const blocker = await database.pool.connect();
        await blocker.query('BEGIN');
        await blocker.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [lockKey]);
        let reachedLock!: () => void;
        const lockReached = new Promise<void>((resolve) => { reachedLock = resolve; });
        const originalQuery = database.query;
        database.query = (sql, values) => {
            if (sql.includes('pg_advisory_xact_lock') && values?.[0] === lockKey) reachedLock();
            return originalQuery(sql, values);
        };
        const staleUpdate = repositories.warehouseSalesRules.updateRule(first.id, { effectiveFrom: '2026-10-01' }, 'stale-editor');
        await lockReached;
        const concurrent = { ...first, id: 'WSR-CONCURRENT', version: 2, effectiveFrom: '2026-09-15', createdBy: 'concurrent-editor' };
        await blocker.query(`INSERT INTO warehouse_sales_rules
            (id, warehouse_id, template_type, amount_field, amount_granularity, effective_from, version_no, status, data_json)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)`,
            [concurrent.id, concurrent.warehouseId, concurrent.templateType, concurrent.amountField, concurrent.amountGranularity, concurrent.effectiveFrom, concurrent.version, concurrent.status, JSON.stringify(concurrent)]);
        await blocker.query('COMMIT');
        blocker.release();
        await expect(staleUpdate).rejects.toThrow('WAREHOUSE_SALES_RULE_STALE_VERSION');
        expect((await database.query<{ count: number }>('SELECT COUNT(*)::int AS count FROM warehouse_sales_rules')).rows[0].count).toBe(2);
    });
});
