import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { StagingDatabase } from '../src/db/connection.js';
import { seedStagingDatabase } from '../src/db/seed.js';
import {
  ImportTemplateError,
  inspectImportTemplateFile,
  parseInventoryImportData,
  validateImportColumns,
  validateImportFieldMapping,
  type ImportTemplateRecord
} from '../src/workflows/importTemplates.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';
import request from './helpers/request.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';

type TestApp = Awaited<ReturnType<typeof createApp>>;
const apps: TestApp[] = [];

afterEach(async () => {
  await Promise.all(apps.splice(0).map(async (app) => app.locals.stagingDatabase?.close()));
});

async function appForTest() {
  const databaseUrl = await testDatabaseUrl(join(tmpdir(), `cogentia-import-template-${randomUUID()}.sqlite`));
  const app = await createApp({ databaseUrl });
  await seedDefaultTestUsers(app.locals.stagingDatabase);
  apps.push(app);
  return app;
}

async function adminToken(app: TestApp) {
  const login = await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200);
  return login.body.data.token as string;
}

function malformedDimensionInventoryWorkbook() {
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(`<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`),
    '_rels/.rels': strToU8(`<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    'xl/workbook.xml': strToU8(`<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="sheet" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8(`<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`),
    'xl/worksheets/sheet1.xml': strToU8(`<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:A2"/><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>货品编号</t></is></c><c r="B1" t="inlineStr"><is><t>货品名称</t></is></c><c r="C1" t="inlineStr"><is><t>库存数量</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>SKU-DIMENSION-1</t></is></c><c r="B2" t="inlineStr"><is><t>错误范围仍可导入</t></is></c><c r="C2"><v>7</v></c></row></sheetData></worksheet>`)
  };
  return Buffer.from(zipSync(files));
}

function multiSheetInventoryWorkbookWithUnusedDuplicateHeader() {
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(`<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`),
    '_rels/.rels': strToU8(`<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    'xl/workbook.xml': strToU8(`<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="说明" sheetId="1" r:id="rId1"/><sheet name="库存" sheetId="2" r:id="rId2"/></sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8(`<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/></Relationships>`),
    'xl/worksheets/sheet1.xml': strToU8(`<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>说明一</t></is></c><c r="B1" t="inlineStr"><is><t>说明二</t></is></c><c r="C1" t="inlineStr"><is><t>说明三</t></is></c></row></sheetData></worksheet>`),
    'xl/worksheets/sheet2.xml': strToU8(`<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1:A32"/><sheetData><row r="31"><c r="A31" t="inlineStr"><is><t>自定义货号</t></is></c><c r="B31" t="inlineStr"><is><t>自定义品名</t></is></c><c r="C31" t="inlineStr"><is><t>可用数</t></is></c><c r="D31" t="inlineStr"><is><t>商品零售价</t></is></c><c r="E31" t="inlineStr"><is><t>商品零售价</t></is></c></row><row r="32"><c r="A32" t="inlineStr"><is><t>SKU-TEMPLATE-ONLY</t></is></c><c r="B32" t="inlineStr"><is><t>只按模板读取</t></is></c><c r="C32"><v>11</v></c><c r="D32"><v>9.9</v></c><c r="E32"><v>8.8</v></c></row></sheetData></worksheet>`)
  };
  return Buffer.from(zipSync(files));
}

function outboundTemplate(): ImportTemplateRecord {
  return {
    id: 'IT-OUTBOUND-V1',
    templateKey: 'IT-OUTBOUND',
    version: 1,
    name: '润佳出库模板',
    kind: 'outbound',
    status: 'active',
    sourceFilename: '空模板.xlsx',
    sheetName: '出库明细',
    headerRow: 1,
    columns: ['系统单号', '出库单号', '子订单号', '店铺', '货品编号', '数量', '订单号', '快递单号', '出库日期', '金额', '地域'],
    fields: {
      systemOrderNo: '系统单号',
      sourceDocumentNo: '出库单号',
      sourceSubOrderNo: '子订单号',
      shopName: '店铺',
      skuCode: '货品编号',
      quantity: '数量',
      orderNo: '订单号',
      expressNo: '快递单号',
      shippedAt: '出库日期',
      salesAmount: '金额',
      shippingAddress: '地域'
    },
    amountGranularity: 'package',
    createdAt: '2026-08-13T00:00:00.000Z',
    createdBy: '测试管理员'
  };
}

describe('import template validation', () => {
  it('allows extra columns while naming every missing configured column', () => {
    const result = validateImportColumns(outboundTemplate(), [
      '系统单号', '出库单号', '店铺', '货品编号', '数量', '订单号', '出库日期', '金额', '地域', '仓库备注'
    ]);

    expect(result.valid).toBe(false);
    expect(result.missing).toEqual([
      { field: 'sourceSubOrderNo', label: '明细子单号', expectedColumn: '子订单号' }
    ]);
    expect(result.extraColumns).toEqual(['仓库备注']);
  });

  it('normalizes whitespace and full-width header forms during matching', () => {
    const template = outboundTemplate();
    template.fields.shopName = '店铺 A';
    template.columns = [...template.columns.filter((column) => column !== '店铺'), '店铺 A'];

    const result = validateImportColumns(template, template.columns.map((column) => column === '店铺 A' ? '店铺　A' : column));

    expect(result.valid).toBe(true);
    expect(result.missing).toEqual([]);
  });

  it('does not block an import when only optional product name and payment date columns are absent', () => {
    const template = outboundTemplate();
    template.fields.productName = '货品名称';
    template.fields.paidAt = '付款日期';
    template.fields.shippingAddress = '不存在的地域列';

    const result = validateImportColumns(template, template.columns);

    expect(result.valid).toBe(true);
    expect(result.missing).toEqual([]);
  });

  it('reads inventory CSV headers and reports whether the file is truly empty', () => {
    const empty = inspectImportTemplateFile(Buffer.from('货品编号,货品名称,库存数量\n'), '库存空模板.csv', 'inventory');
    const withData = inspectImportTemplateFile(Buffer.from('货品编号,货品名称,库存数量\nSKU-1,豆奶,3\n'), '库存模板.csv', 'inventory');

    expect(empty.containsData).toBe(false);
    expect(empty.sheets[0]?.headerCandidates[0]?.recommendedFields).toEqual({
      goodsCode: '货品编号',
      goodsName: '货品名称',
      quantity: '库存数量'
    });
    expect(withData.containsData).toBe(true);
  });

  it('decodes legacy GB18030 CSV headers before matching inventory fields', () => {
    const gb18030Csv = Buffer.from('bbf5c6b7b1e0bac52cbbf5c6b7c3fbb3c62cbfe2b4e60a412cc9ccc6b72c310a', 'hex');

    const inspection = inspectImportTemplateFile(gb18030Csv, '润佳库存.csv', 'inventory');
    const header = inspection.sheets[0]?.headerCandidates[0];

    expect(header?.columns).toEqual(['货品编号', '货品名称', '库存']);
    expect(header?.recommendedFields).toEqual({
      goodsCode: '货品编号',
      goodsName: '货品名称',
      quantity: '库存'
    });
  });

  it('parses formula-wrapped inventory CSV values from the template-selected columns', () => {
    const template: ImportTemplateRecord = {
      id: 'IT-INVENTORY-CSV-V1', templateKey: 'IT-INVENTORY-CSV', version: 1, name: '润佳库存模板',
      kind: 'inventory', status: 'active', sourceFilename: '润佳库存表头.csv', sheetName: 'CSV', headerRow: 1,
      columns: ['货品编号', '货品名称', '仓储库存'],
      fields: { goodsCode: '货品编号', goodsName: '货品名称', quantity: '仓储库存' },
      createdAt: '2026-08-14T00:00:00.000Z', createdBy: '测试管理员'
    };

    const parsed = parseInventoryImportData(
      Buffer.from('\uFEFF货品编号,货品名称,仓储库存\r\n"=""LRTCZWDBYL""","=""零乳糖纯甄我滴包邮啦""","=""2,823"""\r\n'),
      '润佳库存.csv',
      template
    );

    expect(parsed.rows).toEqual([{
      importedGoodsCode: 'LRTCZWDBYL', importedGoodsName: '零乳糖纯甄我滴包邮啦',
      goodsCode: 'LRTCZWDBYL', goodsName: '零乳糖纯甄我滴包邮啦', quantity: 2823
    }]);
  });

  it('rejects CSV as an outbound template with a stable public error', () => {
    expect(() => inspectImportTemplateFile(Buffer.from('订单号,金额,地域\n'), '出库.csv', 'outbound'))
      .toThrowError(expect.objectContaining<Partial<ImportTemplateError>>({
        code: 'IMPORT_TEMPLATE_FILE_TYPE_INVALID',
        statusCode: 422
      }));
  });

  it('requires the new three-field identity while keeping express optional', () => {
    const fields = { ...outboundTemplate().fields };
    delete fields.sourceSubOrderNo;
    delete fields.expressNo;

    expect(() => validateImportFieldMapping('outbound', fields)).toThrowError(
      expect.objectContaining<Partial<ImportTemplateError>>({
        code: 'IMPORT_TEMPLATE_REQUIRED_FIELDS_MISSING',
        publicMessage: expect.stringMatching(/明细子单号/)
      })
    );
  });

  it('requires system order and does not allow CK to substitute for it', () => {
    const legacyFields = { ...outboundTemplate().fields };
    delete legacyFields.systemOrderNo;
    expect(() => validateImportFieldMapping('outbound', legacyFields)).toThrowError(
      expect.objectContaining<Partial<ImportTemplateError>>({ code: 'IMPORT_TEMPLATE_REQUIRED_FIELDS_MISSING' })
    );

    const systemFields = { ...outboundTemplate().fields };
    delete systemFields.sourceDocumentNo;
    expect(() => validateImportFieldMapping('outbound', systemFields)).not.toThrow();
  });

  it('keeps sales amount recognition optional without weakening the current line identity', () => {
    const fields = { ...outboundTemplate().fields };
    delete fields.salesAmount;
    expect(() => validateImportFieldMapping('outbound', fields)).not.toThrow();
  });

  it('keeps region mapping optional but rejects conflicting combined and structured modes', () => {
    const structuredFields = { ...outboundTemplate().fields };
    delete structuredFields.shippingAddress;
    structuredFields.shippingProvince = '省';
    structuredFields.shippingCity = '市';

    expect(() => validateImportFieldMapping('outbound', structuredFields)).not.toThrow();

    structuredFields.shippingDistrict = '区';
    expect(() => validateImportFieldMapping('outbound', structuredFields)).not.toThrow();

    const structuredTemplate = outboundTemplate();
    delete structuredTemplate.fields.shippingAddress;
    structuredTemplate.fields.shippingProvince = '省';
    structuredTemplate.fields.shippingCity = '市';
    structuredTemplate.fields.shippingDistrict = '区';
    structuredTemplate.columns = [...structuredTemplate.columns.filter((column) => column !== '地域'), '省', '市', '区'];
    expect(validateImportColumns(structuredTemplate, structuredTemplate.columns.filter((column) => column !== '区'))).toMatchObject({
      valid: true,
      missing: []
    });

    structuredFields.shippingAddress = '完整地址';
    expect(() => validateImportFieldMapping('outbound', structuredFields)).toThrowError(
      expect.objectContaining<Partial<ImportTemplateError>>({
        code: 'IMPORT_TEMPLATE_REGION_MODE_CONFLICT',
        publicMessage: expect.stringMatching(/只能选择一种/)
      })
    );
  });

  it('allows duplicate unused columns in an actual file but rejects a duplicated mapped column', () => {
    const template = outboundTemplate();

    expect(validateImportColumns(template, [...template.columns, '商品零售价', '商品零售价'])).toMatchObject({
      valid: true,
      missing: []
    });

    expect(() => validateImportColumns(template, [...template.columns, '金额'])).toThrowError(
      expect.objectContaining<Partial<ImportTemplateError>>({
        code: 'IMPORT_TEMPLATE_SELECTED_HEADER_DUPLICATE',
        publicMessage: expect.stringMatching(/实际文件.*金额.*未参与匹配的重复列可以保留/)
      })
    );
  });
});

describe('import template API', () => {
  it('uses the exact inventory template sheet and row without heuristic candidate gating', async () => {
    const app = await appForTest();
    const token = await adminToken(app);
    const authorization = { Authorization: `Bearer ${token}` };
    const current = await request(app)
      .get('/api/inventory/warehouses/WH-AH-CZ/import-template-bindings/inventory')
      .set(authorization)
      .expect(200);
    const configured = await request(app)
      .put('/api/inventory/warehouses/WH-AH-CZ/import-templates/inventory/current')
      .set(authorization)
      .send({
        expectedBindingVersion: current.body.data.bindingVersion,
        name: '仅按模板解析',
        sourceFilename: 'template-only.xlsx',
        sheetName: '库存',
        headerRow: 31,
        columns: ['自定义货号', '自定义品名', '可用数', '商品零售价', '商品零售价'],
        fields: { goodsCode: '自定义货号', goodsName: '自定义品名', quantity: '可用数' }
      })
      .expect(200);
    const template = configured.body.data.template;

    const inspection = await request(app)
      .post(`/api/import-templates/inspect-file?kind=inventory&sourceFilename=template-only.xlsx&templateId=${encodeURIComponent(template.id)}`)
      .set(authorization)
      .set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .send(multiSheetInventoryWorkbookWithUnusedDuplicateHeader())
      .expect(200);

    expect(inspection.body.data.inventoryData).toEqual({
      sheetName: '库存',
      headerRow: 31,
      columns: ['自定义货号', '自定义品名', '可用数', '商品零售价', '商品零售价'],
      fields: template.fields,
      rows: [{
        importedGoodsCode: 'SKU-TEMPLATE-ONLY', importedGoodsName: '只按模板读取',
        goodsCode: 'SKU-TEMPLATE-ONLY', goodsName: '只按模板读取', quantity: 11
      }]
    });
  });

  it('parses inventory rows by the selected template even when XLSX dimension metadata hides real columns', async () => {
    const app = await appForTest();
    const token = await adminToken(app);
    const authorization = { Authorization: `Bearer ${token}` };
    const current = await request(app)
      .get('/api/inventory/warehouses/WH-AH-CZ/import-template-bindings/inventory')
      .set(authorization)
      .expect(200);
    const configured = await request(app)
      .put('/api/inventory/warehouses/WH-AH-CZ/import-templates/inventory/current')
      .set(authorization)
      .send({
        expectedBindingVersion: current.body.data.bindingVersion,
        name: '错误范围库存模板',
        sourceFilename: 'dimension-template.xlsx',
        sheetName: 'sheet',
        headerRow: 1,
        columns: ['货品编号', '货品名称', '库存数量'],
        fields: { goodsCode: '货品编号', goodsName: '货品名称', quantity: '库存数量' }
      })
      .expect(200);
    const template = configured.body.data.template;

    const inspection = await request(app)
      .post(`/api/import-templates/inspect-file?kind=inventory&sourceFilename=dimension.xlsx&templateId=${encodeURIComponent(template.id)}`)
      .set(authorization)
      .set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .send(malformedDimensionInventoryWorkbook())
      .expect(200);

    expect(inspection.body.data.inventoryData).toEqual({
      sheetName: 'sheet',
      headerRow: 1,
      columns: ['货品编号', '货品名称', '库存数量'],
      fields: template.fields,
      rows: [{
        importedGoodsCode: 'SKU-DIMENSION-1',
        importedGoodsName: '错误范围仍可导入',
        goodsCode: 'SKU-DIMENSION-1',
        goodsName: '错误范围仍可导入',
        quantity: 7
      }]
    });
  });

  it('allows duplicate headers that are not mapped and rejects only an ambiguous selected source column', async () => {
    const app = await appForTest();
    const token = await adminToken(app);
    const authorization = { Authorization: `Bearer ${token}` };
    const current = await request(app)
      .get('/api/inventory/warehouses/WH-AH-CZ/import-template-bindings/outbound')
      .set(authorization)
      .expect(200);
    const definition = outboundTemplate();
    const duplicateColumns = [...definition.columns, '商品零售价', '商品零售价'];

    const accepted = await request(app)
      .put('/api/inventory/warehouses/WH-AH-CZ/import-templates/outbound/current')
      .set(authorization)
      .send({
        expectedBindingVersion: current.body.data.bindingVersion,
        name: '含未使用重复列的模板',
        sourceFilename: definition.sourceFilename,
        sheetName: definition.sheetName,
        headerRow: definition.headerRow,
        columns: duplicateColumns,
        fields: definition.fields,
        amountGranularity: definition.amountGranularity
      })
      .expect(200);
    expect(accepted.body.data.template.columns.filter((column: string) => column === '商品零售价')).toHaveLength(2);

    await request(app)
      .put('/api/inventory/warehouses/WH-AH-CZ/import-templates/outbound/current')
      .set(authorization)
      .send({
        expectedBindingVersion: accepted.body.data.bindingVersion,
        name: '错误选择重复列的模板',
        sourceFilename: definition.sourceFilename,
        sheetName: definition.sheetName,
        headerRow: definition.headerRow,
        columns: duplicateColumns,
        fields: { ...definition.fields, salesAmount: '商品零售价' },
        amountGranularity: definition.amountGranularity
      })
      .expect(422)
      .expect((response) => {
        expect(response.body.error).toMatchObject({
          code: 'IMPORT_TEMPLATE_SELECTED_HEADER_DUPLICATE',
          message: expect.stringMatching(/未参与匹配的重复列可以保留/)
        });
      });
  });

  it('updates one warehouse current template atomically while retaining its prior version', async () => {
    const app = await appForTest();
    const token = await adminToken(app);
    const authorization = { Authorization: `Bearer ${token}` };
    const initial = await request(app)
      .get('/api/inventory/warehouses/WH-AH-CZ/import-template-bindings/outbound')
      .set(authorization)
      .expect(200);
    const otherWarehouse = await request(app)
      .get('/api/inventory/warehouses/WH-HN-CZ/import-template-bindings/outbound')
      .set(authorization)
      .expect(200);
    const otherFunction = await request(app)
      .get('/api/inventory/warehouses/WH-AH-CZ/import-template-bindings/inventory')
      .set(authorization)
      .expect(200);
    await request(app)
      .post('/api/outbound-import/preview')
      .set(authorization)
      .send({
        source_filename: '滁州润佳-normalized.json',
        warehouseId: 'WH-AH-CZ',
        rows: [],
        mappingSnapshot: {
          templateId: otherWarehouse.body.data.templateId,
          templateVersion: otherWarehouse.body.data.template.version,
          templateBindingVersion: otherWarehouse.body.data.bindingVersion,
          templateOverride: false
        }
      })
      .expect(409)
      .expect((response) => expect(response.body.error.code).toBe('IMPORT_TEMPLATE_BINDING_CHANGED'));
    await request(app)
      .post('/api/outbound-import/preview')
      .set(authorization)
      .send({
        source_filename: '滁州润佳-normalized.json',
        warehouseId: 'WH-AH-CZ',
        templateType: initial.body.data.template.legacyTemplateType === 'jingfa_chenzhou'
          ? 'runjia_chuzhou'
          : 'jingfa_chenzhou',
        rows: []
      })
      .expect(409)
      .expect((response) => expect(response.body.error.code).toBe('IMPORT_TEMPLATE_BINDING_CHANGED'));
    const definition = outboundTemplate();
    const updated = await request(app)
      .put('/api/inventory/warehouses/WH-AH-CZ/import-templates/outbound/current')
      .set(authorization)
      .send({
        expectedBindingVersion: initial.body.data.bindingVersion,
        name: '润佳当前出库模板',
        sourceFilename: definition.sourceFilename,
        sheetName: definition.sheetName,
        headerRow: definition.headerRow,
        columns: definition.columns,
        fields: definition.fields,
        amountGranularity: definition.amountGranularity
      })
      .expect(200);
    expect(updated.body.data).toMatchObject({
      warehouseId: 'WH-AH-CZ',
      bindingVersion: initial.body.data.bindingVersion + 1,
      template: {
        templateKey: initial.body.data.template.templateKey,
        version: initial.body.data.template.version + 1,
        name: '润佳当前出库模板',
        legacyTemplateType: initial.body.data.template.legacyTemplateType
      }
    });
    expect((await request(app)
      .get('/api/inventory/warehouses/WH-HN-CZ/import-template-bindings/outbound')
      .set(authorization)
      .expect(200)).body.data).toMatchObject({
        templateId: otherWarehouse.body.data.templateId,
        bindingVersion: otherWarehouse.body.data.bindingVersion
      });
    expect((await request(app)
      .get('/api/inventory/warehouses/WH-AH-CZ/import-template-bindings/inventory')
      .set(authorization)
      .expect(200)).body.data).toMatchObject({
        templateId: otherFunction.body.data.templateId,
        bindingVersion: otherFunction.body.data.bindingVersion
      });
    const stale = await request(app)
      .put('/api/inventory/warehouses/WH-AH-CZ/import-templates/outbound/current')
      .set(authorization)
      .send({
        expectedBindingVersion: initial.body.data.bindingVersion,
        name: '过期更新',
        sourceFilename: definition.sourceFilename,
        sheetName: definition.sheetName,
        headerRow: definition.headerRow,
        columns: definition.columns,
        fields: definition.fields,
        amountGranularity: definition.amountGranularity
      })
      .expect(409);
    expect(stale.body.error.code).toBe('IMPORT_TEMPLATE_BINDING_CHANGED');
    const database = app.locals.stagingDatabase as StagingDatabase;
    expect(await database.database.prepare('SELECT COUNT(*) AS count FROM import_template_versions WHERE template_key = ?').get(initial.body.data.template.templateKey)).toEqual({ count: 4 });
  });

  it('seeds warehouse defaults, validates actual columns, and rejects stale binding writes', async () => {
    const app = await appForTest();
    const token = await adminToken(app);
    const authorization = { Authorization: `Bearer ${token}` };

    const templates = await request(app)
      .get('/api/import-templates?kind=inventory')
      .set(authorization)
      .expect(200);
    expect(templates.body.data).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'IT-INVENTORY-STANDARD-V1', kind: 'inventory', version: 1 })
    ]));

    const initialBinding = await request(app)
      .get('/api/inventory/warehouses/WH-AH-CZ/import-template-bindings/inventory')
      .set(authorization)
      .expect(200);
    expect(initialBinding.body.data).toMatchObject({
      templateId: 'IT-INVENTORY-STANDARD-V1',
      bindingVersion: 1
    });

    await request(app)
      .post('/api/import-templates/inspect-file?kind=inventory&sourceFilename=missing.csv&templateId=IT-INVENTORY-STANDARD-V1')
      .set(authorization)
      .set('Content-Type', 'text/csv')
      .send(Buffer.from('货品编号,货品名称,仓库备注\n'))
      .expect(422)
      .expect((response) => expect(response.body.error).toMatchObject({
        code: 'IMPORT_TEMPLATE_COLUMNS_MISMATCH',
        message: expect.stringContaining('模板列“库存数量”')
      }));

    const created = await request(app)
      .post('/api/import-templates')
      .set(authorization)
      .send({
        kind: 'inventory',
        name: '仓库自定义库存模板',
        sourceFilename: '自定义.csv',
        sheetName: 'CSV',
        headerRow: 1,
        columns: ['库存编号', '库存名称', '正品库存', '备注'],
        fields: { goodsCode: '库存编号', goodsName: '库存名称', quantity: '正品库存' }
      })
      .expect(201);

    await request(app)
      .put('/api/inventory/warehouses/WH-AH-CZ/import-template-bindings/inventory')
      .set(authorization)
      .send({ templateId: created.body.data.id, expectedVersion: 1 })
      .expect(409)
      .expect((response) => expect(response.body.error.code).toBe('IMPORT_TEMPLATE_CURRENT_UPDATE_REQUIRED'));

    const changed = await request(app)
      .put('/api/inventory/warehouses/WH-AH-CZ/import-templates/inventory/current')
      .set(authorization)
      .send({
        expectedBindingVersion: 1,
        name: '仓库自定义库存模板',
        sourceFilename: '自定义.csv',
        sheetName: 'CSV',
        headerRow: 1,
        columns: ['库存编号', '库存名称', '正品库存', '备注'],
        fields: { goodsCode: '库存编号', goodsName: '库存名称', quantity: '正品库存' }
      })
      .expect(200);
    expect(changed.body.data).toMatchObject({ bindingVersion: 2, template: { version: 2 } });
    const currentTemplate = changed.body.data.template;

    await request(app)
      .post('/api/inventory/goods-snapshots/preview')
      .set(authorization)
      .send({
        cutoffDate: '2026-08-13',
        warehouseId: 'WH-AH-CZ',
        rows: [],
        importTemplate: {
          templateId: currentTemplate.id,
          templateBindingVersion: 2,
          sourceColumns: ['库存编号', '库存名称', '正品库存', '备注'],
          fields: currentTemplate.fields,
          override: false
        }
      })
      .expect(200);

    await request(app)
      .post('/api/inventory/goods-snapshots/preview')
      .set(authorization)
      .send({
        cutoffDate: '2026-08-13',
        warehouseId: 'WH-AH-CZ',
        rows: [],
        importTemplate: {
          templateId: currentTemplate.id,
          templateBindingVersion: 2,
          sourceColumns: ['库存编号', '库存名称', '正品库存', '备注'],
          fields: currentTemplate.fields,
          override: true
        }
      })
      .expect(422)
      .expect((response) => expect(response.body.error.code).toBe('IMPORT_TEMPLATE_OVERRIDE_DISABLED'));

    await request(app)
      .post('/api/inventory/goods-snapshots/preview')
      .set(authorization)
      .send({
        cutoffDate: '2026-08-13',
        warehouseId: 'WH-AH-CZ',
        rows: [],
        importTemplate: {
          templateId: currentTemplate.id,
          templateBindingVersion: 1,
          sourceColumns: ['库存编号', '库存名称', '正品库存'],
          fields: currentTemplate.fields,
          override: false
        }
      })
      .expect(409)
      .expect((response) => expect(response.body.error.code).toBe('IMPORT_TEMPLATE_BINDING_CHANGED'));

    await request(app)
      .put('/api/inventory/warehouses/WH-AH-CZ/import-template-bindings/inventory')
      .set(authorization)
      .send({ templateId: 'IT-INVENTORY-STANDARD-V1', expectedVersion: 1 })
      .expect(409)
      .expect((response) => expect(response.body.error.code).toBe('IMPORT_TEMPLATE_BINDING_CHANGED'));
  });

  it('migrates legacy per-warehouse mappings into immutable templates without losing custom columns', async () => {
    const app = await appForTest();
    const database = app.locals.stagingDatabase as StagingDatabase;
    const legacySettings = {
      id: 'WH-LEGACY-CUSTOM',
      name: '旧仓自定义',
      status: '启用',
      inventoryImportSettings: { fields: { goodsCode: '旧货号', goodsName: '旧品名', quantity: '可用库存' } },
      outboundImportSettings: {
        templateType: 'runjia_chuzhou',
        sheetName: '旧出库页',
        fields: { shopName: '旧店铺列', skuCode: '旧货号列', quantity: '旧数量列', orderNo: '旧订单列', shippedAt: '旧日期列', shippingAddress: '旧地域列' }
      }
    };
    await database.query(
      `INSERT INTO warehouses (id, name, status, data_json, updated_at)
       VALUES ($1, $2, $3, $4::jsonb, CURRENT_TIMESTAMP)`,
      [legacySettings.id, legacySettings.name, legacySettings.status, JSON.stringify(legacySettings)]
    );

    await seedStagingDatabase(database);

    const bindings = (await database.query<{ import_kind: string; data_json: Record<string, unknown> }>(
      `SELECT binding.import_kind, template.data_json
       FROM warehouse_import_template_bindings binding
       JOIN import_template_versions template ON template.id = binding.template_id
       WHERE binding.warehouse_id = $1
       ORDER BY binding.import_kind`,
      [legacySettings.id]
    )).rows;
    expect(bindings).toHaveLength(2);
    const templateData = (value: unknown) => (typeof value === 'string' ? JSON.parse(value) : value) as { fields: Record<string, string>; sheetName?: string };
    const inventory = templateData(bindings.find((row) => row.import_kind === 'inventory')?.data_json);
    const outbound = templateData(bindings.find((row) => row.import_kind === 'outbound')?.data_json);
    expect(inventory.fields).toMatchObject({ goodsCode: '旧货号', goodsName: '旧品名', quantity: '可用库存' });
    expect(outbound).toMatchObject({ sheetName: '旧出库页' });
    expect(outbound.fields).toMatchObject({
      shopName: '旧店铺列',
      sourceDocumentNo: '出库单编号',
      systemOrderNo: '订单编号',
      sourceSubOrderNo: '原始子订单号',
      expressNo: '物流单号',
      salesAmount: '订单支付金额'
    });
  });

  it('upgrades untouched foundation outbound bindings while preserving operator-selected versions', async () => {
    const app = await appForTest();
    const database = app.locals.stagingDatabase as StagingDatabase;
    await database.query(
      `UPDATE warehouse_import_template_bindings
       SET template_id = 'IT-OUTBOUND-RUNJIA-V1', binding_version = 1, updated_by = '系统初始化'
       WHERE warehouse_id = 'WH-AH-CZ' AND import_kind = 'outbound'`
    );
    await database.query(
      `UPDATE warehouse_import_template_bindings
       SET template_id = 'IT-OUTBOUND-JINGFA-V1', binding_version = 3, updated_by = '测试管理员'
       WHERE warehouse_id = 'WH-HN-CZ' AND import_kind = 'outbound'`
    );
    await seedStagingDatabase(database);

    const bindings = (await database.query<{ warehouse_id: string; template_id: string; binding_version: number; updated_by: string }>(
      `SELECT warehouse_id, template_id, binding_version, updated_by
       FROM warehouse_import_template_bindings
       WHERE warehouse_id IN ('WH-AH-CZ', 'WH-HN-CZ') AND import_kind = 'outbound'
       ORDER BY warehouse_id`
    )).rows;
    expect(bindings).toEqual([
      { warehouse_id: 'WH-AH-CZ', template_id: 'IT-OUTBOUND-RUNJIA-V3', binding_version: 2, updated_by: '系统升级' },
      { warehouse_id: 'WH-HN-CZ', template_id: 'IT-OUTBOUND-JINGFA-V1', binding_version: 3, updated_by: '测试管理员' }
    ]);
    await database.query(
      `UPDATE warehouse_import_template_bindings
       SET template_id = 'IT-OUTBOUND-RUNJIA-V2', binding_version = 2, updated_by = '系统升级'
       WHERE warehouse_id = 'WH-AH-CZ' AND import_kind = 'outbound'`
    );
    await seedStagingDatabase(database);
    expect(await database.database.prepare(
      `SELECT template_id, binding_version, updated_by
       FROM warehouse_import_template_bindings
       WHERE warehouse_id = 'WH-AH-CZ' AND import_kind = 'outbound'`
    ).get()).toEqual({ template_id: 'IT-OUTBOUND-RUNJIA-V3', binding_version: 3, updated_by: '系统升级' });

    await database.query(
      `UPDATE warehouse_import_template_bindings
       SET template_id = 'IT-OUTBOUND-RUNJIA-V2', binding_version = 4, updated_by = '测试管理员'
       WHERE warehouse_id = 'WH-AH-CZ' AND import_kind = 'outbound'`
    );
    await seedStagingDatabase(database);
    expect(await database.database.prepare(
      `SELECT template_id, binding_version, updated_by
       FROM warehouse_import_template_bindings
       WHERE warehouse_id = 'WH-AH-CZ' AND import_kind = 'outbound'`
    ).get()).toEqual({ template_id: 'IT-OUTBOUND-RUNJIA-V2', binding_version: 4, updated_by: '测试管理员' });
  });

  it('does not auto-upgrade a Runjia binding while existing sales rules still require the explicit backed-up maintenance flow', async () => {
    const app = await appForTest();
    const database = app.locals.stagingDatabase as StagingDatabase;
    await database.query(
      `UPDATE warehouse_import_template_bindings
       SET template_id = 'IT-OUTBOUND-RUNJIA-V2', binding_version = 2, updated_by = '系统升级'
       WHERE warehouse_id = 'WH-AH-CZ' AND import_kind = 'outbound'`
    );
    const oldRule = {
      id: 'WSR-RUNJIA-OLD-AMOUNT', warehouseId: 'WH-AH-CZ', warehouseName: '安徽滁州润佳',
      templateType: 'runjia_chuzhou', amountField: '货品成交总价', amountGranularity: 'package',
      effectiveFrom: '2026-01-01', version: 1, status: 'active',
      createdAt: '2026-01-01T00:00:00.000Z', createdBy: '测试管理员'
    };
    await database.query(
      `INSERT INTO warehouse_sales_rules
       (id, warehouse_id, template_type, amount_field, amount_granularity, effective_from, version_no, status, data_json, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $10)`,
      [oldRule.id, oldRule.warehouseId, oldRule.templateType, oldRule.amountField, oldRule.amountGranularity,
        oldRule.effectiveFrom, oldRule.version, oldRule.status, JSON.stringify(oldRule), oldRule.createdAt]
    );

    await seedStagingDatabase(database);

    expect(await database.database.prepare(
      `SELECT template_id, binding_version, updated_by
       FROM warehouse_import_template_bindings
       WHERE warehouse_id = 'WH-AH-CZ' AND import_kind = 'outbound'`
    ).get()).toEqual({ template_id: 'IT-OUTBOUND-RUNJIA-V2', binding_version: 2, updated_by: '系统升级' });
    expect((await database.query<{ amount_field: string; version_no: number }>(
      `SELECT amount_field, version_no FROM warehouse_sales_rules
       WHERE warehouse_id = 'WH-AH-CZ' AND template_type = 'runjia_chuzhou'`
    )).rows).toEqual([{ amount_field: '货品成交总价', version_no: 1 }]);
  });

  it('seeds the Runjia package amount from the configured order payment column', async () => {
    const app = await appForTest();
    const token = await adminToken(app);
    const binding = await request(app)
      .get('/api/inventory/warehouses/WH-AH-CZ/import-template-bindings/outbound')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(binding.body.data).toMatchObject({
      templateId: 'IT-OUTBOUND-RUNJIA-V3',
      bindingVersion: 1,
      template: {
        version: 3,
        amountGranularity: 'package',
        fields: { salesAmount: '订单支付金额' }
      }
    });
    expect(binding.body.data.template.columns).toContain('订单支付金额');
  });
});
