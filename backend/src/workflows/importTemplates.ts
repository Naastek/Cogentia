import { createHash, randomUUID } from 'node:crypto';
import { OUTBOUND_AMOUNT_GRANULARITY, type OutboundAmountGranularity } from '../data/salesAmountPolicy.js';
import type { StagingDatabase } from '../db/connection.js';
import {
  inspectOutboundWorkbookBuffer,
  OUTBOUND_WORKBOOK_UPLOAD_LIMITS,
  parseXlsxWorksheetRows,
  type OutboundImportFieldKey,
  type OutboundImportFieldMapping
} from './outboundXlsx.js';

export type ImportTemplateKind = 'inventory' | 'outbound';
export type ImportAmountGranularity = OutboundAmountGranularity;

export type InventoryImportFieldKey = 'goodsCode' | 'goodsName' | 'quantity';
export type ImportTemplateFieldKey = InventoryImportFieldKey | OutboundImportFieldKey;

export interface ImportTemplateRecord extends Record<string, unknown> {
  id: string;
  templateKey: string;
  version: number;
  name: string;
  kind: ImportTemplateKind;
  status: 'active' | 'archived';
  sourceFilename: string;
  sheetName: string;
  headerRow: number;
  columns: string[];
  fields: Record<string, string>;
  amountGranularity?: ImportAmountGranularity;
  legacyTemplateType?: 'runjia_chuzhou' | 'jingfa_chenzhou';
  createdAt: string;
  createdBy: string;
}

export interface WarehouseImportTemplateBinding extends Record<string, unknown> {
  warehouseId: string;
  kind: ImportTemplateKind;
  templateId: string;
  bindingVersion: number;
  updatedAt: string;
  updatedBy: string;
  template: ImportTemplateRecord;
}

export interface ImportTemplateUsageSnapshot extends Record<string, unknown> {
  templateId: string;
  templateVersion: number;
  templateBindingVersion?: number;
  override: boolean;
  sourceColumns: string[];
  fields: Record<string, string>;
}

export interface ParsedInventoryImportData extends Record<string, unknown> {
  sheetName: string;
  headerRow: number;
  columns: string[];
  fields: Record<string, string>;
  rows: Array<{
    importedGoodsCode: string;
    importedGoodsName: string;
    goodsCode: string;
    goodsName: string;
    quantity: number;
  }>;
}

export class ImportTemplateError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    public readonly publicMessage: string
  ) {
    super(publicMessage);
  }
}

const inventoryFieldLabels: Record<InventoryImportFieldKey, string> = {
  goodsCode: '货品编号',
  goodsName: '货品名称',
  quantity: '库存数量'
};

const outboundFieldLabels: Record<OutboundImportFieldKey, string> = {
  systemOrderNo: '系统单号',
  sourceDocumentNo: '出库单号（CK）',
  sourceSubOrderNo: '明细子单号',
  shopName: '店铺',
  skuCode: '货品编号',
  productName: '货品名称',
  quantity: '出库数量',
  orderNo: '订单号',
  expressNo: '快递单号',
  paidAt: '付款日期',
  shippedAt: '出库日期',
  salesAmount: '销售金额',
  shippingAddress: '合并地域',
  shippingProvince: '收货省份',
  shippingCity: '收货城市',
  shippingDistrict: '收货区县'
};

const requiredInventoryFields: InventoryImportFieldKey[] = ['goodsCode', 'goodsName', 'quantity'];
const requiredOutboundFields: OutboundImportFieldKey[] = [
  'sourceSubOrderNo',
  'shopName',
  'skuCode',
  'quantity',
  'orderNo',
  'expressNo',
  'shippedAt',
  'salesAmount'
];

const inventoryAliases: Record<InventoryImportFieldKey, string[]> = {
  goodsCode: ['货品编号', ['货品', '编码'].join(''), '库存编号', '库存编码', '商品编号', '商品编码'],
  goodsName: ['货品名称', '库存名称', ['商品', '名称'].join(''), '品名'],
  quantity: ['仓储库存', '正品库存', '库存数量', '库存']
};

function text(value: unknown, fallback = '') {
  if (value === undefined || value === null) return fallback;
  const normalized = String(value).trim();
  return normalized || fallback;
}

function plainRecord(value: unknown) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function jsonValue<T>(value: unknown): T {
  return (typeof value === 'string' ? JSON.parse(value) : value) as T;
}

function normalizedHeader(value: string) {
  return value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase();
}

function spreadsheetText(value: unknown) {
  const raw = text(value);
  const formulaText = raw.match(/^="([\s\S]*)"$/);
  if (formulaText) return formulaText[1].replace(/""/g, '"').trim();
  const numericFormula = raw.match(/^=\s*([+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*$/);
  return numericFormula ? numericFormula[1] : raw;
}

function inventoryQuantity(value: unknown) {
  if (typeof value === 'number') return value;
  const valueText = spreadsheetText(value);
  const normalized = /^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/.test(valueText)
    ? valueText.replaceAll(',', '')
    : valueText;
  return Number(normalized);
}

function normalizedHeaderCounts(columns: string[]) {
  const counts = new Map<string, number>();
  for (const column of columns) {
    const normalized = normalizedHeader(column);
    counts.set(normalized, (counts.get(normalized) ?? 0) + 1);
  }
  return counts;
}

function withoutAmbiguousRecommendations(columns: string[], recommendations: Record<string, string>) {
  const counts = normalizedHeaderCounts(columns);
  return Object.fromEntries(Object.entries(recommendations).filter(([, header]) => counts.get(normalizedHeader(header)) === 1));
}

function importKind(value: unknown): ImportTemplateKind {
  const kind = text(value);
  if (kind !== 'inventory' && kind !== 'outbound') {
    throw new ImportTemplateError(400, 'IMPORT_TEMPLATE_KIND_INVALID', '模板类型必须是库存模板或出库模板。');
  }
  return kind;
}

function amountGranularity(value: unknown, kind: ImportTemplateKind): ImportAmountGranularity | undefined {
  if (kind === 'inventory') return undefined;
  const granularity = text(value);
  if (granularity && granularity !== OUTBOUND_AMOUNT_GRANULARITY) {
    throw new ImportTemplateError(422, 'IMPORT_TEMPLATE_AMOUNT_GRANULARITY_FIXED', '销售金额固定按同一订单和包裹只计算一次。');
  }
  return OUTBOUND_AMOUNT_GRANULARITY;
}

function templateFields(value: unknown) {
  const fields = plainRecord(value);
  if (!fields) {
    throw new ImportTemplateError(422, 'IMPORT_TEMPLATE_FIELDS_REQUIRED', '请完成模板字段匹配。');
  }
  return Object.fromEntries(Object.entries(fields).map(([key, header]) => [key, text(header)]));
}

export function validateImportFieldMapping(kind: ImportTemplateKind, fields: Record<string, string>) {
  const labels = kind === 'inventory' ? inventoryFieldLabels : outboundFieldLabels;
  const required = kind === 'inventory' ? requiredInventoryFields : requiredOutboundFields;
  const missingMappings = required.filter((key) => !text(fields[key]));
  if (missingMappings.length > 0) {
    throw new ImportTemplateError(422, 'IMPORT_TEMPLATE_REQUIRED_FIELDS_MISSING', `请完成关键字段匹配：${missingMappings.map((key) => labels[key as keyof typeof labels]).join('、')}。`);
  }
  if (kind === 'outbound') {
    if (!text(fields.systemOrderNo) && !text(fields.sourceDocumentNo)) {
      throw new ImportTemplateError(422, 'IMPORT_TEMPLATE_REQUIRED_FIELDS_MISSING', '请完成关键字段匹配：系统单号或出库单号（CK）至少选择一项。');
    }
    const hasCombinedRegion = Boolean(text(fields.shippingAddress));
    const hasAnyStructuredRegion = Boolean(text(fields.shippingProvince) || text(fields.shippingCity) || text(fields.shippingDistrict));
    const hasStructuredRegion = Boolean(text(fields.shippingProvince) && text(fields.shippingCity) && text(fields.shippingDistrict));
    if (hasCombinedRegion && hasAnyStructuredRegion) {
      throw new ImportTemplateError(422, 'IMPORT_TEMPLATE_REGION_MODE_CONFLICT', '完整地址与省、市、区分列只能选择一种。');
    }
    if (!hasCombinedRegion && !hasStructuredRegion) {
      throw new ImportTemplateError(422, 'IMPORT_TEMPLATE_REGION_FIELDS_MISSING', '请选择包含省、市、区的完整地址列，或分别匹配省、市、区三列。');
    }
  }
}

function validateTemplateDefinition(kind: ImportTemplateKind, columns: string[], fields: Record<string, string>) {
  validateImportFieldMapping(kind, fields);
  const selected = Object.entries(fields).filter(([, header]) => text(header));
  const duplicateMapping = selected.find((item, index) => selected.findIndex((candidate) => normalizedHeader(candidate[1]) === normalizedHeader(item[1])) !== index);
  if (duplicateMapping) {
    throw new ImportTemplateError(422, 'IMPORT_TEMPLATE_FIELD_MAPPING_DUPLICATE', `来源列“${duplicateMapping[1]}”不能同时对应多个系统字段。`);
  }
  const headerCounts = normalizedHeaderCounts(columns);
  const ambiguousSelectedHeaders = selected
    .map(([, header]) => header)
    .filter((header) => (headerCounts.get(normalizedHeader(header)) ?? 0) > 1);
  if (ambiguousSelectedHeaders.length > 0) {
    throw new ImportTemplateError(422, 'IMPORT_TEMPLATE_SELECTED_HEADER_DUPLICATE', `已匹配的来源列存在重名：${Array.from(new Set(ambiguousSelectedHeaders)).join('、')}。未参与匹配的重复列可以保留；如需使用该列，请先让列名唯一。`);
  }
  const normalizedColumns = new Set(columns.map(normalizedHeader));
  const unknownHeaders = selected.map(([, header]) => header).filter((header) => !normalizedColumns.has(normalizedHeader(header)));
  if (unknownHeaders.length > 0) {
    throw new ImportTemplateError(422, 'IMPORT_TEMPLATE_FIELD_NOT_IN_HEADER', `以下匹配列不在空模板表头中：${Array.from(new Set(unknownHeaders)).join('、')}。`);
  }
}

function parseCsvRows(buffer: Buffer | Uint8Array) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let source: string;
  try {
    source = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    source = new TextDecoder('gb18030').decode(bytes);
  }
  source = source.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (char === '"') {
      if (quoted && source[index + 1] === '"') {
        cell += '"';
        index += 1;
      }
      else quoted = !quoted;
    }
    else if (char === ',' && !quoted) {
      row.push(cell.trim());
      cell = '';
    }
    else if ((char === '\n' || char === '\r') && !quoted) {
      if (char === '\r' && source[index + 1] === '\n') index += 1;
      row.push(cell.trim());
      if (row.some(Boolean)) rows.push(row);
      row = [];
      cell = '';
    }
    else cell += char;
  }
  row.push(cell.trim());
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

function inventoryRecommendations(columns: string[]) {
  return Object.fromEntries((Object.keys(inventoryAliases) as InventoryImportFieldKey[]).flatMap((key) => {
    const header = columns.find((column) => inventoryAliases[key].some((alias) => normalizedHeader(alias) === normalizedHeader(column)));
    return header ? [[key, header]] : [];
  }));
}

export function inspectImportTemplateFile(buffer: Buffer | Uint8Array, sourceFilename: string, requestedKind: unknown) {
  const kind = importKind(requestedKind);
  if (!sourceFilename || buffer.byteLength === 0) {
    throw new ImportTemplateError(400, 'IMPORT_TEMPLATE_FILE_REQUIRED', '请上传只包含字段表头的空模板。');
  }
  const fingerprint = createHash('sha256').update(buffer).digest('hex');
  if (/\.csv$/i.test(sourceFilename)) {
    if (kind !== 'inventory') {
      throw new ImportTemplateError(422, 'IMPORT_TEMPLATE_FILE_TYPE_INVALID', '出库模板目前只支持 XLSX。');
    }
    const rows = parseCsvRows(buffer);
    const columns = rows[0]?.filter(Boolean) ?? [];
    if (columns.length < 3) {
      throw new ImportTemplateError(422, 'IMPORT_TEMPLATE_HEADER_INVALID', '空模板至少需要三个有效列名。');
    }
    return {
      sourceFilename,
      fingerprint,
      containsData: rows.slice(1).some((candidate) => candidate.some(Boolean)),
      sheets: [{
        name: 'CSV',
        headerCandidates: [{
          rowNo: 1,
          columns,
          recommendedFields: withoutAmbiguousRecommendations(columns, inventoryRecommendations(columns))
        }]
      }]
    };
  }
  if (!/\.xlsx$/i.test(sourceFilename)) {
    throw new ImportTemplateError(422, 'IMPORT_TEMPLATE_FILE_TYPE_INVALID', kind === 'inventory' ? '库存模板仅支持 CSV 或 XLSX。' : '出库模板仅支持 XLSX。');
  }
  try {
    const inspection = inspectOutboundWorkbookBuffer(buffer, sourceFilename, OUTBOUND_WORKBOOK_UPLOAD_LIMITS);
    return {
      sourceFilename,
      fingerprint: inspection.fingerprint,
      containsData: inspection.sheets.some((sheet) => sheet.headerCandidates.some((candidate) => candidate.sampleRows.some((row) => Object.values(row).some((value) => value !== null && text(value))))),
      sheets: inspection.sheets.map((sheet) => ({
        name: sheet.name,
        headerCandidates: sheet.headerCandidates.map((candidate) => ({
          rowNo: candidate.rowNo,
          columns: candidate.columns,
          recommendedFields: withoutAmbiguousRecommendations(
            candidate.columns,
            kind === 'inventory' ? inventoryRecommendations(candidate.columns) : candidate.recommendedFields
          )
        }))
      }))
    };
  }
  catch (error) {
    if (error instanceof ImportTemplateError) throw error;
    throw new ImportTemplateError(422, 'IMPORT_TEMPLATE_XLSX_INVALID', '无法读取空模板，请确认文件是有效的 XLSX。');
  }
}

function templateFromRow(row: { data_json: unknown }) {
  const template = jsonValue<ImportTemplateRecord>(row.data_json);
  if (template.kind !== 'outbound') return template;
  const legacyTemplateType = template.legacyTemplateType
    ?? inferLegacyOutboundTemplateType(template.columns, template.fields);
  return { ...template, amountGranularity: OUTBOUND_AMOUNT_GRANULARITY, legacyTemplateType };
}

function inferLegacyOutboundTemplateType(
  columns: string[],
  fields: Record<string, string>
): NonNullable<ImportTemplateRecord['legacyTemplateType']> {
  const normalizedColumns = new Set(columns.map(normalizedHeader));
  const hasJingfaIdentity = ['序号', '平台订单号', '快递单号'].every((header) => normalizedColumns.has(normalizedHeader(header)));
  if (hasJingfaIdentity || normalizedHeader(fields.salesAmount) === normalizedHeader('买家实付')) return 'jingfa_chenzhou';
  return 'runjia_chuzhou';
}

export async function listImportTemplates(db: StagingDatabase, requestedKind?: unknown) {
  const kind = requestedKind === undefined || text(requestedKind) === '' ? undefined : importKind(requestedKind);
  const rows = await db.database.prepare(`SELECT data_json FROM import_template_versions
    WHERE status = 'active' ${kind ? 'AND import_kind = ?' : ''}
    ORDER BY import_kind, name, version_no DESC, created_at DESC`).all(...(kind ? [kind] : [])) as Array<{ data_json: unknown }>;
  return rows.map(templateFromRow);
}

export async function getImportTemplate(db: StagingDatabase, templateId: string) {
  const row = await db.database.prepare("SELECT data_json FROM import_template_versions WHERE id = ? AND status = 'active'").get(templateId) as { data_json: unknown } | undefined;
  return row ? templateFromRow(row) : undefined;
}

export async function createImportTemplate(db: StagingDatabase, input: Record<string, unknown>, operator: string) {
  const kind = importKind(input.kind);
  const name = text(input.name);
  if (name.length < 2 || name.length > 80) {
    throw new ImportTemplateError(422, 'IMPORT_TEMPLATE_NAME_INVALID', '模板名称需要填写 2 至 80 个字符。');
  }
  const sourceFilename = text(input.sourceFilename);
  const sheetName = text(input.sheetName, kind === 'inventory' && /\.csv$/i.test(sourceFilename) ? 'CSV' : '原档');
  const headerRow = Number(input.headerRow);
  const columns = Array.isArray(input.columns) ? input.columns.map((column) => text(column)).filter(Boolean) : [];
  const fields = templateFields(input.fields);
  const granularity = amountGranularity(input.amountGranularity, kind);
  const requestedLegacyTemplateType = text(input.legacyTemplateType);
  if (requestedLegacyTemplateType && requestedLegacyTemplateType !== 'runjia_chuzhou' && requestedLegacyTemplateType !== 'jingfa_chenzhou') {
    throw new ImportTemplateError(422, 'IMPORT_TEMPLATE_LEGACY_TYPE_INVALID', '出库模板格式类型无效。');
  }
  const legacyTemplateType: NonNullable<ImportTemplateRecord['legacyTemplateType']> | undefined =
    requestedLegacyTemplateType === 'runjia_chuzhou' || requestedLegacyTemplateType === 'jingfa_chenzhou'
      ? requestedLegacyTemplateType
      : undefined;
  if (!sourceFilename || !sheetName || !Number.isInteger(headerRow) || headerRow < 1 || columns.length < 3) {
    throw new ImportTemplateError(422, 'IMPORT_TEMPLATE_HEADER_INVALID', '请重新读取空模板，并选择有效的工作表和表头行。');
  }
  validateTemplateDefinition(kind, columns, fields);
  const templateKey = text(input.templateKey, `IT-${randomUUID().slice(0, 12).toUpperCase()}`);
  const versionRow = await db.database.prepare('SELECT MAX(version_no) AS version FROM import_template_versions WHERE template_key = ?').get(templateKey) as { version: number | null } | undefined;
  const version = Number(versionRow?.version ?? 0) + 1;
  const id = `${templateKey}-V${version}`;
  const createdAt = new Date().toISOString();
  const template: ImportTemplateRecord = {
    id,
    templateKey,
    version,
    name,
    kind,
    status: 'active',
    sourceFilename,
    sheetName,
    headerRow,
    columns,
    fields,
    ...(granularity ? {
      amountGranularity: granularity,
      legacyTemplateType: legacyTemplateType ?? inferLegacyOutboundTemplateType(columns, fields)
    } : {}),
    createdAt,
    createdBy: operator
  };
  await db.database.prepare(`INSERT INTO import_template_versions
    (id, template_key, version_no, name, import_kind, status, source_filename, sheet_name, header_row, data_json, created_by, created_at)
    VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?)`)
    .run(id, templateKey, version, name, kind, sourceFilename, sheetName, headerRow, JSON.stringify(template), operator, createdAt);
  return template;
}

export async function updateWarehouseImportTemplate(
  db: StagingDatabase,
  warehouseId: string,
  requestedKind: unknown,
  input: Record<string, unknown>,
  operator: string
) {
  const kind = importKind(requestedKind);
  const expectedBindingVersion = input.expectedBindingVersion === undefined ? 0 : Number(input.expectedBindingVersion);
  if (!Number.isInteger(expectedBindingVersion) || expectedBindingVersion < 0) {
    throw new ImportTemplateError(422, 'IMPORT_TEMPLATE_BINDING_VERSION_INVALID', '当前模板版本无效，请重新加载仓库后再保存。');
  }
  return db.transaction(async () => {
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`warehouse-import-template:${warehouseId}:${kind}`]);
    const warehouse = await db.database.prepare("SELECT id FROM warehouses WHERE id = ? AND status <> 'archived' AND status <> '已归档' FOR UPDATE").get(warehouseId);
    if (!warehouse) throw new ImportTemplateError(404, 'WAREHOUSE_NOT_FOUND', '仓库不存在或已经归档。');
    const current = await db.database.prepare(`SELECT binding.binding_version, template.data_json
      FROM warehouse_import_template_bindings binding
      INNER JOIN import_template_versions template ON template.id = binding.template_id
      WHERE binding.warehouse_id = ? AND binding.import_kind = ?
      FOR UPDATE OF binding`).get(warehouseId, kind) as { binding_version: number; data_json: unknown } | undefined;
    if (Number(current?.binding_version ?? 0) !== expectedBindingVersion) {
      throw new ImportTemplateError(409, 'IMPORT_TEMPLATE_BINDING_CHANGED', '该仓库的当前模板已经更新，请重新加载后再保存。');
    }
    const previousTemplate = current ? templateFromRow(current) : undefined;
    const template = await createImportTemplate(db, {
      ...input,
      kind,
      templateKey: previousTemplate?.templateKey,
      legacyTemplateType: previousTemplate?.legacyTemplateType
    }, operator);
    const nextBindingVersion = expectedBindingVersion + 1;
    await db.database.prepare(`INSERT INTO warehouse_import_template_bindings
      (warehouse_id, import_kind, template_id, binding_version, updated_by, updated_at)
      VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT (warehouse_id, import_kind) DO UPDATE SET
        template_id = excluded.template_id,
        binding_version = excluded.binding_version,
        updated_by = excluded.updated_by,
        updated_at = CURRENT_TIMESTAMP`)
      .run(warehouseId, kind, template.id, nextBindingVersion, operator);
    return await getWarehouseImportTemplateBinding(db, warehouseId, kind) as WarehouseImportTemplateBinding;
  });
}

export async function getWarehouseImportTemplateBinding(db: StagingDatabase, warehouseId: string, requestedKind: unknown) {
  const kind = importKind(requestedKind);
  const row = await db.database.prepare(`SELECT binding.warehouse_id, binding.import_kind, binding.template_id,
      binding.binding_version, binding.updated_at, binding.updated_by, template.data_json
    FROM warehouse_import_template_bindings binding
    INNER JOIN import_template_versions template ON template.id = binding.template_id
    WHERE binding.warehouse_id = ? AND binding.import_kind = ? AND template.status = 'active'`)
    .get(warehouseId, kind) as {
      warehouse_id: string;
      import_kind: ImportTemplateKind;
      template_id: string;
      binding_version: number;
      updated_at: string;
      updated_by: string;
      data_json: unknown;
    } | undefined;
  if (!row) return undefined;
  return {
    warehouseId: row.warehouse_id,
    kind: row.import_kind,
    templateId: row.template_id,
    bindingVersion: Number(row.binding_version),
    updatedAt: row.updated_at,
    updatedBy: row.updated_by,
    template: templateFromRow(row)
  } satisfies WarehouseImportTemplateBinding;
}

export async function bindWarehouseImportTemplate(
  db: StagingDatabase,
  warehouseId: string,
  requestedKind: unknown,
  input: Record<string, unknown>,
  operator: string
) {
  const kind = importKind(requestedKind);
  const templateId = text(input.templateId);
  const expectedVersion = input.expectedVersion === undefined ? undefined : Number(input.expectedVersion);
  if (!templateId) throw new ImportTemplateError(422, 'IMPORT_TEMPLATE_REQUIRED', '请选择要设为当前模板的模板版本。');
  return db.transaction(async () => {
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`warehouse-import-template:${warehouseId}:${kind}`]);
    const warehouse = await db.database.prepare("SELECT id FROM warehouses WHERE id = ? AND status <> 'archived' AND status <> '已归档' FOR UPDATE").get(warehouseId);
    if (!warehouse) throw new ImportTemplateError(404, 'WAREHOUSE_NOT_FOUND', '仓库不存在或已经归档。');
    const template = await getImportTemplate(db, templateId);
    if (!template || template.kind !== kind) {
      throw new ImportTemplateError(422, 'IMPORT_TEMPLATE_KIND_MISMATCH', '所选模板与当前导入类型不一致。');
    }
    const current = await db.database.prepare('SELECT template_id, binding_version FROM warehouse_import_template_bindings WHERE warehouse_id = ? AND import_kind = ? FOR UPDATE')
      .get(warehouseId, kind) as { template_id: string; binding_version: number } | undefined;
    if (expectedVersion !== undefined && Number(current?.binding_version ?? 0) !== expectedVersion) {
      throw new ImportTemplateError(409, 'IMPORT_TEMPLATE_BINDING_CHANGED', '该仓库的当前模板已经更新，请重新加载后再保存。');
    }
    if (!current || current.template_id !== templateId) {
      throw new ImportTemplateError(409, 'IMPORT_TEMPLATE_CURRENT_UPDATE_REQUIRED', '每个仓库的每项功能只能使用自己的当前模板，请通过更新当前模板上传新版本。');
    }
    const nextVersion = Number(current?.binding_version ?? 0) + 1;
    await db.database.prepare(`INSERT INTO warehouse_import_template_bindings
      (warehouse_id, import_kind, template_id, binding_version, updated_by, updated_at)
      VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT (warehouse_id, import_kind) DO UPDATE SET
        template_id = excluded.template_id,
        binding_version = excluded.binding_version,
        updated_by = excluded.updated_by,
        updated_at = CURRENT_TIMESTAMP`)
      .run(warehouseId, kind, templateId, nextVersion, operator);
    return await getWarehouseImportTemplateBinding(db, warehouseId, kind) as WarehouseImportTemplateBinding;
  });
}

export function validateImportColumns(template: ImportTemplateRecord, actualColumns: string[]) {
  const actualHeaderCounts = normalizedHeaderCounts(actualColumns);
  const ambiguousSelectedHeaders = Object.values(template.fields)
    .map((header) => text(header))
    .filter((header) => header && (actualHeaderCounts.get(normalizedHeader(header)) ?? 0) > 1);
  if (ambiguousSelectedHeaders.length > 0) {
    throw new ImportTemplateError(422, 'IMPORT_TEMPLATE_SELECTED_HEADER_DUPLICATE', `实际文件中已匹配的来源列存在重名：${Array.from(new Set(ambiguousSelectedHeaders)).join('、')}。未参与匹配的重复列可以保留；如需使用该列，请先让列名唯一。`);
  }
  const actual = new Set(actualColumns.map(normalizedHeader));
  const requiredFields = template.kind === 'inventory'
    ? requiredInventoryFields
    : [
        ...requiredOutboundFields,
        ...(['systemOrderNo', 'sourceDocumentNo'] as const).filter((field) => text(template.fields[field]))
      ];
  const missing = requiredFields
    .map((field) => [field, template.fields[field]] as const)
    .filter(([, header]) => header && !actual.has(normalizedHeader(header)))
    .map(([field, header]) => ({
      field,
      label: template.kind === 'inventory'
        ? inventoryFieldLabels[field as InventoryImportFieldKey] ?? field
        : outboundFieldLabels[field as OutboundImportFieldKey] ?? field,
      expectedColumn: header
    }));
  if (template.kind === 'outbound') {
    const combinedHeader = text(template.fields.shippingAddress);
    const provinceHeader = text(template.fields.shippingProvince);
    const cityHeader = text(template.fields.shippingCity);
    const districtHeader = text(template.fields.shippingDistrict);
    const hasCombinedRegion = Boolean(combinedHeader && actual.has(normalizedHeader(combinedHeader)));
    const hasStructuredRegion = Boolean(
      provinceHeader && cityHeader && districtHeader
      && actual.has(normalizedHeader(provinceHeader))
      && actual.has(normalizedHeader(cityHeader))
      && actual.has(normalizedHeader(districtHeader))
    );
    if (!hasCombinedRegion && !hasStructuredRegion) {
      const regionFields = combinedHeader
        ? [['shippingAddress', combinedHeader] as const]
        : [
            ['shippingProvince', provinceHeader] as const,
            ['shippingCity', cityHeader] as const,
            ['shippingDistrict', districtHeader] as const
          ].filter(([, header]) => header);
      for (const [field, header] of regionFields) {
        if (!actual.has(normalizedHeader(header))) {
          missing.push({ field, label: outboundFieldLabels[field], expectedColumn: header });
        }
      }
    }
  }
  return {
    valid: missing.length === 0,
    missing,
    extraColumns: actualColumns.filter((column) => !Object.values(template.fields).some((header) => normalizedHeader(header) === normalizedHeader(column)))
  };
}

export function parseInventoryImportData(
  buffer: Buffer | Uint8Array,
  sourceFilename: string,
  template: ImportTemplateRecord
): ParsedInventoryImportData {
  if (template.kind !== 'inventory') {
    throw new ImportTemplateError(422, 'IMPORT_TEMPLATE_KIND_MISMATCH', '所选模板不是库存模板。');
  }
  const rows = /\.csv$/i.test(sourceFilename)
    ? parseCsvRows(buffer).map((cells, index) => ({ rowNo: index + 1, cells }))
    : parseXlsxWorksheetRows(buffer, template.sheetName, OUTBOUND_WORKBOOK_UPLOAD_LIMITS);
  const headerRowIndex = rows.findIndex((row) => row.rowNo === template.headerRow);
  if (headerRowIndex < 0) {
    throw new ImportTemplateError(422, 'IMPORT_TEMPLATE_HEADER_ROW_MISSING', `实际文件中没有模板指定的第 ${template.headerRow} 行表头。`);
  }
  const headerCells = rows[headerRowIndex]?.cells ?? [];
  const positionalHeaders = headerCells.map(spreadsheetText);
  const columns = positionalHeaders.filter(Boolean);
  const validation = validateImportColumns(template, columns);
  if (!validation.valid) {
    throw new ImportTemplateError(
      422,
      'IMPORT_TEMPLATE_COLUMNS_MISMATCH',
      `缺少关键列：${validation.missing.map((item) => `“${item.label}”（模板列“${item.expectedColumn}”）`).join('、')}。`
    );
  }
  const indexForField = (field: InventoryImportFieldKey) => positionalHeaders.findIndex(
    (header) => normalizedHeader(header) === normalizedHeader(template.fields[field] ?? '')
  );
  const codeIndex = indexForField('goodsCode');
  const nameIndex = indexForField('goodsName');
  const quantityIndex = indexForField('quantity');
  const parsedRows = rows.slice(headerRowIndex + 1).flatMap((row) => {
    const goodsCode = spreadsheetText(row.cells[codeIndex]);
    const goodsName = spreadsheetText(row.cells[nameIndex]);
    const quantityText = spreadsheetText(row.cells[quantityIndex]);
    if (!goodsCode && !goodsName && !quantityText) return [];
    const quantity = inventoryQuantity(row.cells[quantityIndex]);
    if (!goodsCode || !goodsName) {
      throw new ImportTemplateError(422, 'WAREHOUSE_INVENTORY_FILE_ROW_INVALID', `第 ${row.rowNo} 行缺少货品编号或货品名称。`);
    }
    if (!Number.isInteger(quantity) || quantity < 0) {
      throw new ImportTemplateError(422, 'WAREHOUSE_INVENTORY_FILE_ROW_INVALID', `第 ${row.rowNo} 行库存必须是非负整数。`);
    }
    return [{
      importedGoodsCode: goodsCode,
      importedGoodsName: goodsName,
      goodsCode,
      goodsName,
      quantity
    }];
  });
  if (parsedRows.length === 0) {
    throw new ImportTemplateError(422, 'WAREHOUSE_INVENTORY_FILE_EMPTY', '模板中没有可导入的库存行。');
  }
  return {
    sheetName: template.sheetName,
    headerRow: template.headerRow,
    columns,
    fields: {
      goodsCode: template.fields.goodsCode,
      goodsName: template.fields.goodsName,
      quantity: template.fields.quantity
    },
    rows: parsedRows
  };
}

export async function validateWarehouseImportTemplateUsage(
  db: StagingDatabase,
  warehouseId: string,
  requestedKind: unknown,
  value: unknown
): Promise<ImportTemplateUsageSnapshot> {
  const kind = importKind(requestedKind);
  const usage = plainRecord(value);
  if (!usage) {
    throw new ImportTemplateError(422, 'IMPORT_TEMPLATE_USAGE_REQUIRED', '本次导入缺少模板信息，请重新选择文件后再试。');
  }
  const templateId = text(usage.templateId);
  const sourceColumns = Array.isArray(usage.sourceColumns) ? usage.sourceColumns.map((column) => text(column)).filter(Boolean) : [];
  const fields = templateFields(usage.fields);
  const override = usage.override === true;
  const bindingVersion = usage.templateBindingVersion === undefined ? undefined : Number(usage.templateBindingVersion);
  if (!templateId || sourceColumns.length === 0) {
    throw new ImportTemplateError(422, 'IMPORT_TEMPLATE_USAGE_REQUIRED', '本次导入缺少模板或来源列信息，请重新选择文件后再试。');
  }
  if (override) {
    throw new ImportTemplateError(422, 'IMPORT_TEMPLATE_OVERRIDE_DISABLED', '导入只能使用该仓库当前模板；如需调整，请先在仓库设置中更新模板。');
  }
  if (bindingVersion !== undefined && (!Number.isInteger(bindingVersion) || bindingVersion < 1)) {
    throw new ImportTemplateError(422, 'IMPORT_TEMPLATE_BINDING_VERSION_INVALID', '模板绑定版本无效，请重新选择仓库。');
  }
  const template = await getImportTemplate(db, templateId);
  if (!template || template.kind !== kind) {
    throw new ImportTemplateError(422, 'IMPORT_TEMPLATE_KIND_MISMATCH', '所选模板与当前导入类型不一致。');
  }
  const binding = await getWarehouseImportTemplateBinding(db, warehouseId, kind);
  if (!binding || binding.templateId !== template.id || binding.bindingVersion !== bindingVersion) {
    throw new ImportTemplateError(409, 'IMPORT_TEMPLATE_BINDING_CHANGED', '该仓库的当前模板已经更新，请重新加载后再导入。');
  }
  const changedField = Object.entries(template.fields).find(([field, header]) => text(fields[field]) !== text(header));
  if (changedField) {
    throw new ImportTemplateError(422, 'IMPORT_TEMPLATE_LOCKED_MAPPING_CHANGED', '当前模板的字段匹配不能被临时参数覆盖。');
  }
  validateImportFieldMapping(kind, fields);
  const validation = validateImportColumns(template, sourceColumns);
  if (!validation.valid) {
    throw new ImportTemplateError(422, 'IMPORT_TEMPLATE_COLUMNS_MISSING', `缺少关键列：${validation.missing.map((item) => `“${item.label}”（模板列“${item.expectedColumn}”）`).join('、')}。请补齐后重新上传。`);
  }
  return {
    templateId: template.id,
    templateVersion: template.version,
    ...(bindingVersion !== undefined ? { templateBindingVersion: bindingVersion } : {}),
    override: false,
    sourceColumns,
    fields
  };
}

export function outboundSettingsFromTemplate(template: ImportTemplateRecord) {
  if (template.kind !== 'outbound') {
    throw new ImportTemplateError(422, 'IMPORT_TEMPLATE_KIND_MISMATCH', '所选模板不是出库模板。');
  }
  return {
    templateType: template.legacyTemplateType ?? 'runjia_chuzhou',
    sheetName: template.sheetName,
    fields: template.fields as OutboundImportFieldMapping
  };
}
