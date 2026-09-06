import { testDatabaseUrl } from "./helpers/postgresTestDatabase.js";
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveAuditActionPage } from '../src/auth/pagePermissionMap.js';
import { createApp } from '../src/app.js';
import { createPostgresRepositories } from '../src/db/repositories/postgresRepositories.js';
import { businessDateInShanghai } from '../src/workflows/salesData/businessDate.js';
import { parseOutboundWorkbookBuffer } from '../src/workflows/outboundXlsx.js';
import request from './helpers/request.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';
function minimalJingfaWorkbookBuffer() {
    const headers = ['序号', '系统单号', '平台子单号', '店铺', '平台订单号', '付款时间', '发货时间', '买家实付', '快递单号', '货品编号', '规格名称', '货品数量'];
    const cells = headers
        .map((header, index) => `<c r="${String.fromCharCode(65 + index)}1" t="inlineStr"><is><t>${header}</t></is></c>`)
        .join('');
    return Buffer.from(zipSync({
        '[Content_Types].xml': strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`),
        '_rels/.rels': strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`),
        'xl/workbook.xml': strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="原档" sheetId="1" r:id="rId1"/></sheets>
</workbook>`),
        'xl/_rels/workbook.xml.rels': strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>`),
        'xl/worksheets/sheet1.xml': strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1">${cells}</row></sheetData></worksheet>`)
    }));
}
describe('sales settlement settings', () => {
    type TestApp = Awaited<ReturnType<typeof createApp>>;
    const apps: TestApp[] = [];
    const dirs: string[] = [];
    afterEach(async () => {
        vi.useRealTimers();
        for (const app of apps.splice(0)) {
            await app.locals.stagingDatabase?.close();
        }
        for (const dir of dirs.splice(0)) {
            rmSync(dir, { recursive: true, force: true });
        }
    });
    async function appForTest(options: {
        futureWriteApisEnabled?: boolean;
    } = {}) {
        const dir = mkdtempSync(join(tmpdir(), 'rbos-sales-settlement-settings-'));
        dirs.push(dir);
        const app = await createApp({ databaseUrl: await testDatabaseUrl(join(dir, 'staging.sqlite')), futureWriteApisEnabled: options.futureWriteApisEnabled ?? true });
        await seedDefaultTestUsers(app.locals.stagingDatabase);
        apps.push(app);
        return app;
    }
    async function tokenFor(app: TestApp, loginAccount: string, password: string, nextPassword?: string) {
        const initial = await request(app).post('/api/auth/login').send({ loginAccount, password }).expect(200);
        if (!nextPassword) {
            return initial.body.data.token as string;
        }
        await request(app)
            .post('/api/auth/password')
            .set('Authorization', `Bearer ${initial.body.data.token as string}`)
            .send({ currentPassword: password, newPassword: nextPassword })
            .expect(200);
        const active = await request(app).post('/api/auth/login').send({ loginAccount, password: nextPassword }).expect(200);
        return active.body.data.token as string;
    }
    async function salesAssistantToken(app: TestApp) {
        return await tokenFor(app, 'wangjiaojiao', 'Demo123!', 'SalesSettlement123!');
    }
    async function insertShop(app: TestApp, input: {
        id: string;
        category: '自营' | '渠道';
        shopType?: string;
    }) {
        const row = {
            id: input.id,
            shopCode: input.id,
            channel: 'manual',
            category: input.category,
            platform: '手工渠道',
            shop: `${input.id} 店铺`,
            owner: 'U-ECM-01 / 陈君权',
            skuMappings: 0,
            frontStoreUrl: '',
            importTemplate: '手工模板',
            salesReportScope: '手工报表',
            settlementEntity: '手工渠道',
            status: '启用',
            ...(input.shopType ? { shopType: input.shopType } : {})
        };
        await app.locals.stagingDatabase.database
            .prepare(`INSERT INTO platform_shops (id, channel, platform, shop, status, data_json)
         VALUES (?, ?, ?, ?, ?, ?)`)
            .run(row.id, row.channel, row.platform, row.shop, row.status, JSON.stringify(row));
    }
    async function insertWarehouses(app: TestApp) {
        const insert = app.locals.stagingDatabase.database.prepare(`INSERT INTO warehouses (id, name, status, data_json)
       VALUES (?, ?, '启用', ?) ON CONFLICT DO NOTHING`);
        await insert.run('WH-AH-CZ', '安徽滁州润佳仓', JSON.stringify({ id: 'WH-AH-CZ', name: '安徽滁州润佳仓', status: '启用' }));
        await insert.run('WH-HN-CZ', '湖南郴州景发仓', JSON.stringify({ id: 'WH-HN-CZ', name: '湖南郴州景发仓', status: '启用' }));
    }
    async function setRolePermissions(app: TestApp, roleId: string, permissions: string[]) {
        const row = await app.locals.stagingDatabase.database.prepare('SELECT data_json FROM roles WHERE id = ?').get(roleId) as {
            data_json: string;
        };
        const role = JSON.parse(row.data_json) as Record<string, unknown>;
        await app.locals.stagingDatabase.database
            .prepare('UPDATE roles SET permissions_json = ?, data_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
            .run(JSON.stringify(permissions), JSON.stringify({ ...role, permissions }), roleId);
    }
    async function dealerPriceManagerToken(app: TestApp) {
        await setRolePermissions(app, 'sales_assistant', ['salesData.view', 'salesUnit.view', 'dealerPrice.manage']);
        return await tokenFor(app, 'wangjiaojiao', 'Demo123!', 'SalesSettlement123!');
    }
    it('preserves legacy channel shops as unclassified while legacy self-operated shops remain self-operated', async () => {
        const app = await appForTest();
        await insertShop(app, { id: 'SHOP-LEGACY-CHANNEL', category: '渠道' });
        await insertShop(app, { id: 'SHOP-LEGACY-SELF', category: '自营' });
        const token = await salesAssistantToken(app);
        const response = await request(app).get('/api/platform-shops').set('Authorization', `Bearer ${token}`).expect(200);
        expect(response.body.data).toEqual(expect.arrayContaining([
            expect.objectContaining({ id: 'SHOP-LEGACY-CHANNEL', category: '渠道', shopType: 'unclassified' }),
            expect.objectContaining({ id: 'SHOP-LEGACY-SELF', category: '自营', shopType: 'self_operated' })
        ]));
        const stored = await app.locals.stagingDatabase.database
            .prepare('SELECT data_json FROM platform_shops WHERE id = ?')
            .get('SHOP-LEGACY-CHANNEL') as {
            data_json: string;
        };
        expect(JSON.parse(stored.data_json)).not.toHaveProperty('shopType');
    });
    it('allows only dealer price managers to explicitly confirm a shop settlement type', async () => {
        const app = await appForTest();
        await insertShop(app, { id: 'SHOP-SETTLEMENT', category: '渠道' });
        const salesAssistant = await dealerPriceManagerToken(app);
        const supplyChain = await tokenFor(app, 'liuxiaoyang', 'Demo123!', 'SupplySettlement123!');
        await request(app)
            .patch('/api/platform-shops/SHOP-SETTLEMENT/settlement-type')
            .set('Authorization', `Bearer ${supplyChain}`)
            .send({ shopType: 'dealer' })
            .expect(403);
        const updated = await request(app)
            .patch('/api/platform-shops/SHOP-SETTLEMENT/settlement-type')
            .set('Authorization', `Bearer ${salesAssistant}`)
            .send({ shopType: 'dealer' })
            .expect(200);
        expect(updated.body.data).toMatchObject({ id: 'SHOP-SETTLEMENT', shopType: 'dealer', shopTypeConfirmedBy: '王娇娇' });
        expect(updated.body.data.shopTypeConfirmedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
        const audit = await app.locals.stagingDatabase.database
            .prepare("SELECT action, data_json FROM audit_logs WHERE action = '确认店铺类型' ORDER BY at DESC LIMIT 1")
            .get() as {
            action: string;
            data_json: string;
        };
        expect(audit.action).toBe('确认店铺类型');
        expect(JSON.parse(audit.data_json)).toMatchObject({ shopId: 'SHOP-SETTLEMENT', before: 'unclassified', after: 'dealer' });
        const invalid = await request(app)
            .patch('/api/platform-shops/SHOP-SETTLEMENT/settlement-type')
            .set('Authorization', `Bearer ${salesAssistant}`)
            .send({ shopType: 'unclassified' })
            .expect(400);
        expect(invalid.body.error.code).toBe('INVALID_PLATFORM_SHOP_TYPE');
    });
    it('lets platform shop managers change settlement only with an explicit confirmed type', async () => {
        const app = await appForTest();
        await insertShop(app, { id: 'SHOP-GENERIC-BYPASS', category: '自营' });
        await setRolePermissions(app, 'ecommerce_manager', ['dashboard.view', 'salesData.view', 'platformShop.manage']);
        const platformManager = await tokenFor(app, 'chenjunquan', 'Demo123!', 'PlatformSettlement123!');
        const categoryAttempt = await request(app)
            .patch('/api/platform-shops/SHOP-GENERIC-BYPASS')
            .set('Authorization', `Bearer ${platformManager}`)
            .send({ category: '渠道' })
            .expect(400);
        expect(categoryAttempt.body.error.code).toBe('INVALID_PLATFORM_SHOP_TYPE');
        const typeAttempt = await request(app)
            .patch('/api/platform-shops/SHOP-GENERIC-BYPASS')
            .set('Authorization', `Bearer ${platformManager}`)
            .send({ shopType: 'dealer' })
            .expect(200);
        expect(typeAttempt.body.data).toMatchObject({ shopType: 'dealer', category: '渠道' });
        const createAttempt = await request(app)
            .post('/api/platform-shops')
            .set('Authorization', `Bearer ${platformManager}`)
            .send({ shopCode: 'SHOP-GENERIC-CREATE', shop: '越权新增经销商', category: '渠道', shopType: 'dealer' })
            .expect(201);
        expect(createAttempt.body.data).toMatchObject({ shopType: 'dealer', category: '渠道' });
        const profileOnlyCreate = await request(app)
            .post('/api/platform-shops')
            .set('Authorization', `Bearer ${platformManager}`)
            .send({ shopCode: 'SHOP-PROFILE-ONLY', shop: '仅档案权限新店铺', category: '自营' })
            .expect(400);
        expect(profileOnlyCreate.body.error.code).toBe('PLATFORM_SHOP_TYPE_REQUIRED');
        const listed = await request(app).get('/api/platform-shops').set('Authorization', `Bearer ${platformManager}`).expect(200);
        expect(listed.body.data).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'SHOP-GENERIC-BYPASS', category: '渠道', shopType: 'dealer' })]));
    });
    it('lets platform shop managers confirm an existing type and requires every new shop to declare one', async () => {
        const app = await appForTest({ futureWriteApisEnabled: false });
        await insertShop(app, { id: 'SHOP-PROFILE-TYPE', category: '自营' });
        await setRolePermissions(app, 'ecommerce_manager', ['dashboard.view', 'salesData.view', 'platformShop.manage']);
        const platformManager = await tokenFor(app, 'chenjunquan', 'Demo123!', 'PlatformType123!');
        const updated = await request(app)
            .patch('/api/platform-shops/SHOP-PROFILE-TYPE/settlement-type')
            .set('Authorization', `Bearer ${platformManager}`)
            .send({ shopType: 'dealer' })
            .expect(200);
        expect(updated.body.data).toMatchObject({ id: 'SHOP-PROFILE-TYPE', category: '渠道', shopType: 'dealer' });
        const missingType = await request(app)
            .post('/api/platform-shops')
            .set('Authorization', `Bearer ${platformManager}`)
            .send({ shopCode: 'SHOP-MISSING-TYPE', shop: '未选择类型的新店铺', category: '自营' })
            .expect(400);
        expect(missingType.body.error.code).toBe('PLATFORM_SHOP_TYPE_REQUIRED');
        const created = await request(app)
            .post('/api/platform-shops')
            .set('Authorization', `Bearer ${platformManager}`)
            .send({ shopCode: 'SHOP-PROFILE-DEALER', shop: '档案管理员创建经销商', category: '渠道', shopType: 'dealer' })
            .expect(201);
        expect(created.body.data).toMatchObject({ id: 'SHOP-PROFILE-DEALER', category: '渠道', shopType: 'dealer' });
    });
    it('lets system_admin create and update a confirmed shop type atomically and rolls back when audit fails', async () => {
        const app = await appForTest();
        const admin = await tokenFor(app, 'junyu', 'Admin123321');
        const created = await request(app)
            .post('/api/platform-shops')
            .set('Authorization', `Bearer ${admin}`)
            .send({
            shopCode: 'SHOP-ATOMIC-DEALER',
            shop: '原子经销商店铺',
            category: '渠道',
            shopType: 'dealer',
            platform: '手工渠道',
            channel: 'manual'
        })
            .expect(201);
        expect(created.body.data).toMatchObject({ id: 'SHOP-ATOMIC-DEALER', category: '渠道', shopType: 'dealer', shopTypeConfirmedBy: '王钧宇' });
        const createTypeAudit = await app.locals.stagingDatabase.database
            .prepare("SELECT action, data_json FROM audit_logs WHERE action = '确认店铺类型' AND target LIKE ? ORDER BY at DESC LIMIT 1")
            .get('%SHOP-ATOMIC-DEALER%') as {
            action: string;
            data_json: string;
        };
        expect(createTypeAudit.action).toBe('确认店铺类型');
        expect(JSON.parse(createTypeAudit.data_json)).toMatchObject({
            shopId: 'SHOP-ATOMIC-DEALER',
            before: null,
            after: 'dealer'
        });
        expect(createTypeAudit.data_json).not.toContain('frontStoreUrl');
        await app.locals.stagingDatabase.database.exec(`
      CREATE OR REPLACE FUNCTION fail_atomic_shop_type_audit_fn() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.action = '编辑店铺档案' THEN
          RAISE EXCEPTION 'forced shop audit failure';
        END IF;
        RETURN NEW;
      END;
      $$;
      CREATE TRIGGER fail_atomic_shop_type_audit
      BEFORE INSERT ON audit_logs
      FOR EACH ROW EXECUTE FUNCTION fail_atomic_shop_type_audit_fn();
    `);
        await request(app)
            .patch('/api/platform-shops/SHOP-ATOMIC-DEALER')
            .set('Authorization', `Bearer ${admin}`)
            .send({ category: '自营', shopType: 'self_operated' })
            .expect(500);
        const stored = await app.locals.stagingDatabase.database
            .prepare('SELECT data_json FROM platform_shops WHERE id = ?')
            .get('SHOP-ATOMIC-DEALER') as {
            data_json: string;
        };
        expect(JSON.parse(stored.data_json)).toMatchObject({ category: '渠道', shopType: 'dealer', shopTypeConfirmedBy: '王钧宇' });
    });
    it('rejects invalid shop types and keeps the existing type unchanged', async () => {
        const app = await appForTest();
        await insertShop(app, { id: 'SHOP-INVALID-TYPE', category: '自营' });
        const token = await dealerPriceManagerToken(app);
        const response = await request(app)
            .patch('/api/platform-shops/SHOP-INVALID-TYPE/settlement-type')
            .set('Authorization', `Bearer ${token}`)
            .send({ shopType: 'channel' })
            .expect(400);
        expect(response.body.error.code).toBe('INVALID_PLATFORM_SHOP_TYPE');
        const listed = await request(app).get('/api/platform-shops').set('Authorization', `Bearer ${token}`).expect(200);
        expect(listed.body.data).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'SHOP-INVALID-TYPE', shopType: 'self_operated' })]));
    });
    it('preserves an explicitly confirmed type when an unrelated shop profile field changes', async () => {
        const app = await appForTest();
        await insertShop(app, { id: 'SHOP-TYPE-SNAPSHOT', category: '渠道' });
        const salesAssistant = await dealerPriceManagerToken(app);
        const admin = await tokenFor(app, 'junyu', 'Admin123321');
        await request(app)
            .patch('/api/platform-shops/SHOP-TYPE-SNAPSHOT/settlement-type')
            .set('Authorization', `Bearer ${salesAssistant}`)
            .send({ shopType: 'dealer' })
            .expect(200);
        const updated = await request(app)
            .patch('/api/platform-shops/SHOP-TYPE-SNAPSHOT')
            .set('Authorization', `Bearer ${admin}`)
            .send({ shop: '经销商档案新名称' })
            .expect(200);
        expect(updated.body.data).toMatchObject({ shop: '经销商档案新名称', shopType: 'dealer', shopTypeConfirmedBy: '王娇娇' });
    });
    it('keeps shop type maintenance available when unrelated future sales writes are disabled', async () => {
        const app = await appForTest({ futureWriteApisEnabled: false });
        await insertShop(app, { id: 'SHOP-FUTURE-GATE', category: '自营' });
        const admin = await tokenFor(app, 'junyu', 'Admin123321');
        const created = await request(app)
            .post('/api/platform-shops')
            .set('Authorization', `Bearer ${admin}`)
            .send({ shopCode: 'SHOP-FUTURE-CREATE', shop: '未来类型新增', category: '渠道', shopType: 'dealer' })
            .expect(201);
        expect(created.body.data).toMatchObject({ shopType: 'dealer', category: '渠道' });
        const updatedType = await request(app)
            .patch('/api/platform-shops/SHOP-FUTURE-GATE')
            .set('Authorization', `Bearer ${admin}`)
            .send({ category: '渠道', shopType: 'dealer' })
            .expect(200);
        expect(updatedType.body.data).toMatchObject({ shopType: 'dealer', category: '渠道' });
        const profileUpdated = await request(app)
            .patch('/api/platform-shops/SHOP-FUTURE-GATE')
            .set('Authorization', `Bearer ${admin}`)
            .send({ shop: '仅更新店铺档案' })
            .expect(200);
        expect(profileUpdated.body.data).toMatchObject({ shop: '仅更新店铺档案', shopType: 'dealer' });
        const profileCreated = await request(app)
            .post('/api/platform-shops')
            .set('Authorization', `Bearer ${admin}`)
            .send({ shopCode: 'SHOP-FUTURE-PROFILE', shop: '仅新增店铺档案', category: '自营' })
            .expect(400);
        expect(profileCreated.body.error.code).toBe('PLATFORM_SHOP_TYPE_REQUIRED');
    });
    it('creates additive indexed warehouse sales rule storage', async () => {
        const app = await appForTest();
        const columns = await app.locals.stagingDatabase.database.prepare("SELECT column_name AS name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'warehouse_sales_rules'").all() as Array<{
            name: string;
        }>;
        const indexes = await app.locals.stagingDatabase.database.prepare("SELECT indexname AS name FROM pg_indexes WHERE schemaname = current_schema() AND tablename = 'warehouse_sales_rules'").all() as Array<{
            name: string;
        }>;
        expect(columns.map((column) => column.name)).toEqual(expect.arrayContaining(['id', 'warehouse_id', 'template_type', 'amount_field', 'amount_granularity', 'effective_from', 'version_no', 'status', 'data_json', 'created_at']));
        expect(indexes.length).toBeGreaterThan(0);
    });
    it('rejects a warehouse amount field outside the template allowlist', async () => {
        const app = await appForTest();
        await insertWarehouses(app);
        const token = await dealerPriceManagerToken(app);
        const response = await request(app)
            .post('/api/warehouse-sales-rules')
            .set('Authorization', `Bearer ${token}`)
            .send({ warehouseId: 'WH-HN-CZ', templateType: 'jingfa_chenzhou', amountField: '任意金额', amountGranularity: 'package' })
            .expect(400);
        expect(response.body.error.code).toBe('INVALID_WAREHOUSE_SALES_AMOUNT_FIELD');
        const legacyAlias = await request(app)
            .post('/api/warehouse-sales-rules')
            .set('Authorization', `Bearer ${token}`)
            .send({ warehouseId: 'WH-HN-CZ', templateType: 'chenzhou', amountField: '买家实付', amountGranularity: 'package' })
            .expect(400);
        expect(legacyAlias.body.error.code).toBe('INVALID_WAREHOUSE_SALES_TEMPLATE');
    });
    it('validates warehouse sales rules against the current configured file-to-system amount mapping', async () => {
        const app = await appForTest();
        await insertWarehouses(app);
        const admin = await tokenFor(app, 'junyu', 'Admin123321');
        const authorization = { Authorization: `Bearer ${admin}` };
        const current = await request(app)
            .get('/api/inventory/warehouses/WH-AH-CZ/import-template-bindings/outbound')
            .set(authorization)
            .expect(200);
        const template = current.body.data.template;
        const configuredAmountField = '自定义包裹实付';
        await request(app)
            .put('/api/inventory/warehouses/WH-AH-CZ/import-templates/outbound/current')
            .set(authorization)
            .send({
                expectedBindingVersion: current.body.data.bindingVersion,
                name: template.name,
                sourceFilename: template.sourceFilename,
                sheetName: template.sheetName,
                headerRow: template.headerRow,
                columns: [...template.columns, configuredAmountField],
                fields: { ...template.fields, salesAmount: configuredAmountField },
                amountGranularity: template.amountGranularity
            })
            .expect(200);

        await request(app)
            .post('/api/warehouse-sales-rules')
            .set(authorization)
            .send({ warehouseId: 'WH-AH-CZ', templateType: 'runjia_chuzhou', amountField: '订单支付金额' })
            .expect(400)
            .expect((response) => expect(response.body.error.code).toBe('INVALID_WAREHOUSE_SALES_AMOUNT_FIELD'));
        const created = await request(app)
            .post('/api/warehouse-sales-rules')
            .set(authorization)
            .send({ warehouseId: 'WH-AH-CZ', templateType: 'runjia_chuzhou', amountField: configuredAmountField })
            .expect(201);
        expect(created.body.data.amountField).toBe(configuredAmountField);
    });
    it('rejects invalid effective dates instead of normalizing them silently', async () => {
        const app = await appForTest();
        await insertWarehouses(app);
        const token = await dealerPriceManagerToken(app);
        const response = await request(app)
            .post('/api/warehouse-sales-rules')
            .set('Authorization', `Bearer ${token}`)
            .send({
            warehouseId: 'WH-AH-CZ',
            templateType: 'runjia_chuzhou',
            amountField: '订单支付金额',
            effectiveFrom: '2026-02-31'
        })
            .expect(400);
        expect(response.body.error.code).toBe('INVALID_WAREHOUSE_SALES_EFFECTIVE_FROM');
    });
    it('uses the Asia/Shanghai business date for default rule dates around the China morning boundary', async () => {
        expect(businessDateInShanghai(new Date('2026-07-10T16:30:00.000Z'))).toBe('2026-07-11');
        expect(businessDateInShanghai(new Date('2026-07-10T23:59:59.000Z'))).toBe('2026-07-11');
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-07-10T16:30:00.000Z'));
        const app = await appForTest();
        await insertWarehouses(app);
        const token = await dealerPriceManagerToken(app);
        const response = await request(app)
            .post('/api/warehouse-sales-rules')
            .set('Authorization', `Bearer ${token}`)
            .send({ warehouseId: 'WH-HN-CZ', templateType: 'jingfa_chenzhou', amountField: '买家实付', amountGranularity: 'package' })
            .expect(201);
        expect(response.body.data.effectiveFrom).toBe('2026-07-11');
    });
    it('lets system_admin write the canonical Jingfa rule', async () => {
        const app = await appForTest();
        await insertWarehouses(app);
        const admin = await tokenFor(app, 'junyu', 'Admin123321');
        const response = await request(app)
            .post('/api/warehouse-sales-rules')
            .set('Authorization', `Bearer ${admin}`)
            .send({
            warehouseId: 'WH-HN-CZ',
            templateType: 'jingfa_chenzhou',
            amountField: '买家实付',
            amountGranularity: 'package',
            effectiveFrom: '2026-07-01'
        })
            .expect(201);
        expect(response.body.data).toMatchObject({
            warehouseId: 'WH-HN-CZ',
            templateType: 'jingfa_chenzhou',
            amountField: '买家实付',
            amountGranularity: 'package'
        });
    });
    it('creates versioned allowlisted warehouse rules and keeps earlier versions immutable', async () => {
        const app = await appForTest();
        await insertWarehouses(app);
        const token = await dealerPriceManagerToken(app);
        const runjia = await request(app)
            .post('/api/warehouse-sales-rules')
            .set('Authorization', `Bearer ${token}`)
            .send({
            warehouseId: 'WH-AH-CZ',
            templateType: 'runjia_chuzhou',
            amountField: '订单支付金额',
            effectiveFrom: '2026-07-01',
            status: 'active'
        })
            .expect(201);
        const chenzhou = await request(app)
            .post('/api/warehouse-sales-rules')
            .set('Authorization', `Bearer ${token}`)
            .send({
            warehouseId: 'WH-HN-CZ',
            templateType: 'jingfa_chenzhou',
            amountField: '买家实付',
            amountGranularity: 'package',
            effectiveFrom: '2026-07-01',
            status: 'active'
        })
            .expect(201);
        expect(runjia.body.data).toMatchObject({ warehouseId: 'WH-AH-CZ', amountField: '订单支付金额', amountGranularity: 'package', version: 1 });
        expect(chenzhou.body.data).toMatchObject({ warehouseId: 'WH-HN-CZ', templateType: 'jingfa_chenzhou', amountField: '买家实付', amountGranularity: 'package', version: 1 });
        const identityChange = await request(app)
            .patch('/api/warehouse-sales-rules')
            .set('Authorization', `Bearer ${token}`)
            .send({ ruleId: chenzhou.body.data.id, warehouseId: 'WH-AH-CZ', templateType: 'runjia_chuzhou', amountField: '订单支付金额' })
            .expect(400);
        expect(identityChange.body.error.code).toBe('WAREHOUSE_SALES_RULE_IDENTITY_IMMUTABLE');
        const archived = await request(app)
            .patch('/api/warehouse-sales-rules')
            .set('Authorization', `Bearer ${token}`)
            .send({ ruleId: chenzhou.body.data.id, status: 'archived', effectiveFrom: '2026-08-01' })
            .expect(200);
        expect(archived.body.data).toMatchObject({ warehouseId: 'WH-HN-CZ', amountField: '买家实付', amountGranularity: 'package', status: 'archived', version: 2 });
        const storedVersions = await app.locals.stagingDatabase.database
            .prepare('SELECT version_no, status, amount_field FROM warehouse_sales_rules WHERE warehouse_id = ? AND template_type = ? ORDER BY version_no')
            .all('WH-HN-CZ', 'jingfa_chenzhou');
        expect(storedVersions).toEqual([
            { version_no: 1, status: 'active', amount_field: '买家实付' },
            { version_no: 2, status: 'archived', amount_field: '买家实付' }
        ]);
        const listed = await request(app).get('/api/warehouse-sales-rules').set('Authorization', `Bearer ${token}`).expect(200);
        expect(listed.body.data).toEqual(expect.arrayContaining([
            expect.objectContaining({ id: runjia.body.data.id, version: 1, status: 'active' }),
            expect.objectContaining({ id: archived.body.data.id, version: 2, status: 'archived' })
        ]));
        const actualOutboundTemplate = parseOutboundWorkbookBuffer(minimalJingfaWorkbookBuffer(), '郴州景发出库.xlsx').templateType;
        const repositories = createPostgresRepositories(app.locals.stagingDatabase);
        await expect(await repositories.warehouseSalesRules.resolveRule('WH-HN-CZ', actualOutboundTemplate, '2026-07-15')).toMatchObject({
            id: chenzhou.body.data.id,
            templateType: actualOutboundTemplate,
            amountField: '买家实付'
        });
    });
    it('rejects the removed per-line amount policy and defaults omitted policy input to package', async () => {
        const app = await appForTest();
        await insertWarehouses(app);
        const token = await dealerPriceManagerToken(app);
        const rejected = await request(app)
            .post('/api/warehouse-sales-rules')
            .set('Authorization', `Bearer ${token}`)
            .send({ warehouseId: 'WH-AH-CZ', templateType: 'runjia_chuzhou', amountField: '订单支付金额', amountGranularity: 'line' })
            .expect(400);
        expect(rejected.body.error.code).toBe('INVALID_WAREHOUSE_SALES_AMOUNT_GRANULARITY');
        const created = await request(app)
            .post('/api/warehouse-sales-rules')
            .set('Authorization', `Bearer ${token}`)
            .send({ warehouseId: 'WH-AH-CZ', templateType: 'runjia_chuzhou', amountField: '订单支付金额' })
            .expect(201);
        expect(created.body.data.amountGranularity).toBe('package');
        const stored = await app.locals.stagingDatabase.database.prepare(
            'SELECT amount_granularity, data_json FROM warehouse_sales_rules WHERE id = ?'
        ).get(created.body.data.id) as { amount_granularity: string; data_json: string };
        expect(stored.amount_granularity).toBe('package');
        expect(JSON.parse(stored.data_json).amountGranularity).toBe('package');
    });
    it('enforces the future-write capability and dealerPrice.manage on warehouse rule writes', async () => {
        const enabled = await appForTest();
        await insertWarehouses(enabled);
        const supplyChain = await tokenFor(enabled, 'liuxiaoyang', 'Demo123!', 'SupplyRules123!');
        await request(enabled)
            .post('/api/warehouse-sales-rules')
            .set('Authorization', `Bearer ${supplyChain}`)
            .send({ warehouseId: 'WH-AH-CZ', templateType: 'runjia_chuzhou', amountField: '订单支付金额', amountGranularity: 'line' })
            .expect(403);
        const disabled = await appForTest({ futureWriteApisEnabled: false });
        await insertWarehouses(disabled);
        const salesAssistant = await dealerPriceManagerToken(disabled);
        const response = await request(disabled)
            .post('/api/warehouse-sales-rules')
            .set('Authorization', `Bearer ${salesAssistant}`)
            .send({ warehouseId: 'WH-AH-CZ', templateType: 'runjia_chuzhou', amountField: '订单支付金额', amountGranularity: 'line' })
            .expect(404);
        expect(response.body.error.code).toBe('FUTURE_MODULE_NOT_ENABLED');
    });
    it('owns settlement setting audit activity under sales data import', () => {
        expect(resolveAuditActionPage('确认店铺类型')).toEqual({ pageKey: 'sales.sales-data-import', fallbackLabel: '销售数据导入' });
        expect(resolveAuditActionPage('新增仓库销售规则')).toEqual({ pageKey: 'sales.sales-data-import', fallbackLabel: '销售数据导入' });
        expect(resolveAuditActionPage('更新仓库销售规则')).toEqual({ pageKey: 'sales.sales-data-import', fallbackLabel: '销售数据导入' });
    });
});
