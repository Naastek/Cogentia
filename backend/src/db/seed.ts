import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { canonicalPermissions, roles, type RoleRecord } from '../data/seed.js';
import { loadConfig } from '../config.js';
import { openStagingDatabase, type PostgresExecutor, type StagingDatabase } from './connection.js';
import { runMigrations } from './migrate.js';

async function seedRolesAndPermissions(db: PostgresExecutor, seedRoles: RoleRecord[]) {
  for (const role of seedRoles) {
    await db.query(
      `INSERT INTO roles (id, label, name, permissions_json, data_json, updated_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, CURRENT_TIMESTAMP)
       ON CONFLICT DO NOTHING`,
      [role.id, role.label, role.name, JSON.stringify(role.permissions), JSON.stringify(role)]
    );
  }
  for (const permission of canonicalPermissions) {
    await db.query('INSERT INTO permissions (id, description) VALUES ($1, $2) ON CONFLICT DO NOTHING', [permission, null]);
  }
}

const seedWarehouses = [
  { id: 'WH-AH-CZ', name: '安徽滁州润佳', status: '启用', region: '安徽滁州', type: '履约仓' },
  { id: 'WH-HN-CZ', name: '湖南郴州景发', status: '启用', region: '湖南郴州', type: '履约仓' }
] as const;

const foundationImportTemplates = [
  {
    id: 'IT-INVENTORY-STANDARD-V1', templateKey: 'IT-INVENTORY-STANDARD', version: 1,
    name: '标准库存模板', kind: 'inventory', status: 'active', sourceFilename: '标准库存空模板.csv',
    sheetName: 'CSV', headerRow: 1, columns: ['货品编号', '货品名称', '库存数量'],
    fields: { goodsCode: '货品编号', goodsName: '货品名称', quantity: '库存数量' },
    createdAt: '2026-08-13T00:00:00.000Z', createdBy: '系统初始化'
  },
  {
    id: 'IT-OUTBOUND-RUNJIA-V1', templateKey: 'IT-OUTBOUND-RUNJIA', version: 1,
    name: '润佳出库模板', kind: 'outbound', status: 'active', sourceFilename: '润佳出库空模板.xlsx',
    sheetName: '原档', headerRow: 1,
    columns: ['出库单编号', '子单原始单号', '店铺', '货品编号', '货品名称', '货品数量', '原始单号', '物流单号', '付款时间', '发货时间', '货品成交总价', '收货地区'],
    fields: { sourceDocumentNo: '出库单编号', sourceSubOrderNo: '子单原始单号', shopName: '店铺', skuCode: '货品编号', productName: '货品名称', quantity: '货品数量', orderNo: '原始单号', expressNo: '物流单号', paidAt: '付款时间', shippedAt: '发货时间', salesAmount: '货品成交总价', shippingAddress: '收货地区', shippingProvince: '', shippingCity: '', shippingDistrict: '' },
    amountGranularity: 'package', legacyTemplateType: 'runjia_chuzhou',
    createdAt: '2026-08-13T00:00:00.000Z', createdBy: '系统初始化'
  },
  {
    id: 'IT-OUTBOUND-JINGFA-V1', templateKey: 'IT-OUTBOUND-JINGFA', version: 1,
    name: '景发出库模板', kind: 'outbound', status: 'active', sourceFilename: '景发出库空模板.xlsx',
    sheetName: '原档', headerRow: 1,
    columns: ['推单单号', '平台子单号', '店铺', '货品编号', '规格名称', '货品数量', '平台订单号', '快递单号', '付款时间', '发货时间', '买家实付', '收件人省份', '收件人城市', '收件人区县'],
    fields: { sourceDocumentNo: '推单单号', sourceSubOrderNo: '平台子单号', shopName: '店铺', skuCode: '货品编号', productName: '规格名称', quantity: '货品数量', orderNo: '平台订单号', expressNo: '快递单号', paidAt: '付款时间', shippedAt: '发货时间', salesAmount: '买家实付', shippingAddress: '', shippingProvince: '收件人省份', shippingCity: '收件人城市', shippingDistrict: '收件人区县' },
    amountGranularity: 'package', legacyTemplateType: 'jingfa_chenzhou',
    createdAt: '2026-08-13T00:00:00.000Z', createdBy: '系统初始化'
  },
  {
    id: 'IT-OUTBOUND-RUNJIA-V2', templateKey: 'IT-OUTBOUND-RUNJIA', version: 2,
    name: '润佳出库模板', kind: 'outbound', status: 'active', sourceFilename: '润佳出库空模板.xlsx',
    sheetName: '原档', headerRow: 1,
    columns: ['订单编号', '出库单编号', '原始子订单号', '店铺', '货品编号', '货品名称', '货品数量', '原始单号', '物流单号', '付款时间', '发货时间', '货品成交总价', '收货地区'],
    fields: { systemOrderNo: '订单编号', sourceDocumentNo: '出库单编号', sourceSubOrderNo: '原始子订单号', shopName: '店铺', skuCode: '货品编号', productName: '货品名称', quantity: '货品数量', orderNo: '原始单号', expressNo: '物流单号', paidAt: '付款时间', shippedAt: '发货时间', salesAmount: '货品成交总价', shippingAddress: '收货地区', shippingProvince: '', shippingCity: '', shippingDistrict: '' },
    amountGranularity: 'package', legacyTemplateType: 'runjia_chuzhou',
    createdAt: '2026-08-14T00:00:00.000Z', createdBy: '系统初始化'
  },
  {
    id: 'IT-OUTBOUND-JINGFA-V2', templateKey: 'IT-OUTBOUND-JINGFA', version: 2,
    name: '景发出库模板', kind: 'outbound', status: 'active', sourceFilename: '景发出库空模板.xlsx',
    sheetName: '原档', headerRow: 1,
    columns: ['系统单号', '推单单号', '平台子单号', '店铺', '货品编号', '规格名称', '货品数量', '平台订单号', '快递单号', '付款时间', '发货时间', '买家实付', '收件人省份', '收件人城市', '收件人区县'],
    fields: { systemOrderNo: '系统单号', sourceDocumentNo: '推单单号', sourceSubOrderNo: '平台子单号', shopName: '店铺', skuCode: '货品编号', productName: '规格名称', quantity: '货品数量', orderNo: '平台订单号', expressNo: '快递单号', paidAt: '付款时间', shippedAt: '发货时间', salesAmount: '买家实付', shippingAddress: '', shippingProvince: '收件人省份', shippingCity: '收件人城市', shippingDistrict: '收件人区县' },
    amountGranularity: 'package', legacyTemplateType: 'jingfa_chenzhou',
    createdAt: '2026-08-14T00:00:00.000Z', createdBy: '系统初始化'
  },
  {
    id: 'IT-OUTBOUND-RUNJIA-V3', templateKey: 'IT-OUTBOUND-RUNJIA', version: 3,
    name: '润佳出库模板', kind: 'outbound', status: 'active', sourceFilename: '润佳出库空模板.xlsx',
    sheetName: 'Sheet1', headerRow: 1,
    columns: ['订单编号', '出库单编号', '原始子订单号', '店铺', '货品编号', '货品名称', '货品数量', '原始单号', '物流单号', '付款时间', '发货时间', '货品成交总价', '订单支付金额', '收货地区'],
    fields: { systemOrderNo: '订单编号', sourceDocumentNo: '出库单编号', sourceSubOrderNo: '原始子订单号', shopName: '店铺', skuCode: '货品编号', productName: '货品名称', quantity: '货品数量', orderNo: '原始单号', expressNo: '物流单号', paidAt: '付款时间', shippedAt: '发货时间', salesAmount: '订单支付金额', shippingAddress: '收货地区', shippingProvince: '', shippingCity: '', shippingDistrict: '' },
    amountGranularity: 'package', legacyTemplateType: 'runjia_chuzhou',
    createdAt: '2026-08-16T00:00:00.000Z', createdBy: '系统初始化'
  }
] as const;

async function seedImportTemplates(db: PostgresExecutor) {
  for (const template of foundationImportTemplates) {
    await db.query(
      `INSERT INTO import_template_versions
       (id, template_key, version_no, name, import_kind, status, source_filename, sheet_name, header_row, data_json, created_by, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12)
       ON CONFLICT DO NOTHING`,
      [template.id, template.templateKey, template.version, template.name, template.kind, template.status, template.sourceFilename, template.sheetName, template.headerRow, JSON.stringify(template), template.createdBy, template.createdAt]
    );
  }
  const warehouses = (await db.query<{ id: string; name: string; data_json: unknown }>(
    "SELECT id, name, data_json FROM warehouses WHERE status NOT IN ('archived', '已归档')"
  )).rows;
  for (const warehouse of warehouses) {
    const data = (() => {
      try {
        return (typeof warehouse.data_json === 'string' ? JSON.parse(warehouse.data_json) : warehouse.data_json) as Record<string, unknown>;
      } catch {
        return {};
      }
    })();
    for (const kind of ['inventory', 'outbound'] as const) {
      const legacy = data?.[kind === 'inventory' ? 'inventoryImportSettings' : 'outboundImportSettings'];
      if (!legacy || typeof legacy !== 'object' || Array.isArray(legacy)) continue;
      const legacyRecord = legacy as Record<string, unknown>;
      const legacyFields = legacyRecord.fields && typeof legacyRecord.fields === 'object' && !Array.isArray(legacyRecord.fields)
        ? legacyRecord.fields as Record<string, unknown>
        : {};
      const base = kind === 'inventory'
        ? foundationImportTemplates[0]
        : legacyRecord.templateType === 'jingfa_chenzhou' ? foundationImportTemplates[4] : foundationImportTemplates[5];
      const fields = {
        ...(base.fields as Record<string, string>),
        ...Object.fromEntries(Object.entries(legacyFields).map(([field, header]) => [field, String(header ?? '').trim()]))
      };
      const suffix = createHash('sha256').update(`${warehouse.id}:${kind}`).digest('hex').slice(0, 16).toUpperCase();
      const templateKey = `IT-LEGACY-${kind.toUpperCase()}-${suffix}`;
      const templateId = `${templateKey}-V1`;
      const template = {
        ...base,
        id: templateId,
        templateKey,
        version: 1,
        name: `${warehouse.name}既有${kind === 'inventory' ? '库存' : '出库'}设置`,
        kind,
        sourceFilename: '既有仓库设置（自动迁移）',
        sheetName: String(legacyRecord.sheetName ?? base.sheetName),
        columns: Array.from(new Set(Object.values(fields).filter(Boolean))),
        fields,
        createdAt: '2026-08-13T00:00:00.000Z',
        createdBy: '系统迁移'
      };
      await db.query(
        `INSERT INTO import_template_versions
         (id, template_key, version_no, name, import_kind, status, source_filename, sheet_name, header_row, data_json, created_by, created_at)
         VALUES ($1, $2, 1, $3, $4, 'active', $5, $6, 1, $7::jsonb, $8, $9)
         ON CONFLICT DO NOTHING`,
        [template.id, template.templateKey, template.name, kind, template.sourceFilename, template.sheetName, JSON.stringify(template), template.createdBy, template.createdAt]
      );
      await db.query(
        `INSERT INTO warehouse_import_template_bindings
         (warehouse_id, import_kind, template_id, binding_version, updated_by, updated_at)
         VALUES ($1, $2, $3, 1, '系统迁移', CURRENT_TIMESTAMP)
         ON CONFLICT DO NOTHING`,
        [warehouse.id, kind, templateId]
      );
    }
  }
  for (const [warehouseId, kind, templateId] of [
    ['WH-AH-CZ', 'inventory', 'IT-INVENTORY-STANDARD-V1'],
    ['WH-AH-CZ', 'outbound', 'IT-OUTBOUND-RUNJIA-V3'],
    ['WH-HN-CZ', 'inventory', 'IT-INVENTORY-STANDARD-V1'],
    ['WH-HN-CZ', 'outbound', 'IT-OUTBOUND-JINGFA-V2']
  ] as const) {
    await db.query(
      `INSERT INTO warehouse_import_template_bindings
       (warehouse_id, import_kind, template_id, binding_version, updated_by, updated_at)
       SELECT $1, $2, $3, 1, '系统初始化', CURRENT_TIMESTAMP
       WHERE EXISTS (SELECT 1 FROM warehouses WHERE id = $1)
       ON CONFLICT DO NOTHING`,
      [warehouseId, kind, templateId]
    );
  }
  for (const [warehouseId, previousTemplateId, templateId, bindingVersion, updatedBy] of [
    ['WH-AH-CZ', 'IT-OUTBOUND-RUNJIA-V1', 'IT-OUTBOUND-RUNJIA-V3', 1, '系统初始化'],
    ['WH-AH-CZ', 'IT-OUTBOUND-RUNJIA-V2', 'IT-OUTBOUND-RUNJIA-V3', 1, '系统初始化'],
    ['WH-AH-CZ', 'IT-OUTBOUND-RUNJIA-V2', 'IT-OUTBOUND-RUNJIA-V3', 2, '系统升级'],
    ['WH-HN-CZ', 'IT-OUTBOUND-JINGFA-V1', 'IT-OUTBOUND-JINGFA-V2', 1, '系统初始化']
  ] as const) {
    await db.query(
      `UPDATE warehouse_import_template_bindings
       SET template_id = $3,
           binding_version = binding_version + 1,
           updated_by = '系统升级',
           updated_at = CURRENT_TIMESTAMP
       WHERE warehouse_id = $1
         AND import_kind = 'outbound'
         AND template_id = $2
         AND binding_version = $4
         AND updated_by = $5
         AND ($1 <> 'WH-AH-CZ' OR NOT EXISTS (
           SELECT 1 FROM warehouse_sales_rules
            WHERE warehouse_id = $1 AND template_type = 'runjia_chuzhou'
         ))`,
      [warehouseId, previousTemplateId, templateId, bindingVersion, updatedBy]
    );
  }
}

async function seedWarehouseMasterData(db: PostgresExecutor) {
  for (const warehouse of seedWarehouses) {
    await db.query(
      `INSERT INTO warehouses (id, name, status, data_json, updated_at)
       VALUES ($1, $2, $3, $4::jsonb, CURRENT_TIMESTAMP)
       ON CONFLICT DO NOTHING`,
      [warehouse.id, warehouse.name, warehouse.status, JSON.stringify(warehouse)]
    );
  }
}

export async function seedStagingDatabase(db: StagingDatabase) {
  await db.transaction(async (transaction) => {
    // Serialize startup seeders so the empty-table decision and inserts remain one atomic decision.
    await transaction.query("SELECT pg_advisory_xact_lock(hashtext('cogentia-foundation-seed'))");
    // Canonical foundation rows are additive on every startup. ON CONFLICT keeps
    // imported/customized rows untouched while allowing newly introduced entries
    // to reach databases whose initialization marker is already present.
    await seedRolesAndPermissions(transaction, roles);
    await seedWarehouseMasterData(transaction);
    await seedImportTemplates(transaction);
    await transaction.query(
      `INSERT INTO app_metadata (key, value, updated_at) VALUES ('staging_seed_initialized', 'true', CURRENT_TIMESTAMP)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = CURRENT_TIMESTAMP`
    );
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const database = openStagingDatabase(loadConfig().databaseUrl);
  try {
    await runMigrations(database);
    await seedStagingDatabase(database);
    console.info('PostgreSQL seed completed.');
  } finally {
    await database.close();
  }
}
