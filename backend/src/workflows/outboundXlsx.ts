import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, posix } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { XMLParser } from 'fast-xml-parser';
import type { SalesRegionMatch } from './salesRegions.js';

export type OutboundTemplateType = 'runjia_chuzhou' | 'jingfa_chenzhou';

export interface StandardOutboundImportRow {
  rowNo: number;
  /** Warehouse system's stable order identity (not the CK outbound document number). */
  systemOrderNo?: string;
  /** Warehouse-native outbound document identity (e.g. CK number). */
  sourceDocumentNo?: string;
  /** Warehouse-native child-line identity used with SKU inside one outbound document. */
  sourceSubOrderNo?: string;
  shopName: string;
  skuCode: string;
  productName?: string;
  quantity: unknown;
  orderNo: string;
  expressNo?: string;
  paidAt?: unknown;
  shippedAt?: unknown;
  /** Canonical amount cell selected by the supported warehouse template. */
  salesAmount?: unknown;
  shippingAddress?: unknown;
  shippingProvince?: unknown;
  shippingCity?: unknown;
  shippingDistrict?: unknown;
  /** Safe normalized snapshot; raw recipient addresses are never persisted in import history. */
  regionMatch?: SalesRegionMatch;
}

export interface ParsedOutboundWorkbook {
  sourceFilename: string;
  templateType: OutboundTemplateType;
  rows: StandardOutboundImportRow[];
}

export type OutboundImportFieldKey =
  | 'systemOrderNo'
  | 'sourceDocumentNo'
  | 'sourceSubOrderNo'
  | 'shopName'
  | 'skuCode'
  | 'productName'
  | 'quantity'
  | 'orderNo'
  | 'expressNo'
  | 'paidAt'
  | 'shippedAt'
  | 'salesAmount'
  | 'shippingAddress'
  | 'shippingProvince'
  | 'shippingCity'
  | 'shippingDistrict';

export type OutboundImportFieldMapping = Record<OutboundImportFieldKey, string>;

export type WarehouseOutboundImportSettings = {
  templateType: OutboundTemplateType;
  sheetName: string;
  fields: OutboundImportFieldMapping;
};

export type OutboundWorkbookSelection = {
  sheetName?: string;
  headerRow?: number;
  fields?: Partial<OutboundImportFieldMapping>;
};

export type OutboundWorkbookInspection = {
  sourceFilename: string;
  fingerprint: string;
  sheets: Array<{
    name: string;
    headerCandidates: Array<{
      rowNo: number;
      columns: string[];
      sampleRows: Array<Record<string, string | number | boolean | null>>;
      recommendedFields: Partial<OutboundImportFieldMapping>;
      detectedAmountColumns: string[];
      matchLevel: 'recommended' | 'manual';
      recommendedAmountGranularity?: 'line' | 'package';
    }>;
  }>;
};

export type OutboundWorkbookParseOptions = {
  maxInflatedBytes?: number;
  maxEntries?: number;
};

export const OUTBOUND_WORKBOOK_UPLOAD_LIMITS = {
  maxInflatedBytes: 64 * 1024 * 1024,
  maxEntries: 128
} satisfies Required<OutboundWorkbookParseOptions>;

type WorksheetCell = string | number | boolean | undefined;

type TemplateConfig = {
  type: OutboundTemplateType;
  requiredHeaders: string[];
  mapping: {
    systemOrderNo: string;
    sourceDocumentNo: string;
    sourceSubOrderNo: string;
    shopName: string;
    skuCode: string;
    productName: string;
    quantity: string;
    orderNo: string;
    expressNo: string;
    paidAt: string;
    shippedAt: string;
    salesAmount: string;
    shippingAddress: string;
    shippingProvince: string;
    shippingCity: string;
    shippingDistrict: string;
  };
};

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  textNodeName: '#text',
  parseTagValue: false,
  parseAttributeValue: false
});

const templateConfigs: TemplateConfig[] = [
  {
    type: 'runjia_chuzhou',
    requiredHeaders: ['原始单号', '仓库', '店铺', '货品编号', '货品名称', '货品数量', '物流单号', '付款时间', '发货时间'],
    mapping: {
      systemOrderNo: '订单编号',
      sourceDocumentNo: '出库单编号',
      sourceSubOrderNo: '原始子订单号',
      shopName: '店铺',
      skuCode: '货品编号',
      productName: '货品名称',
      quantity: '货品数量',
      orderNo: '原始单号',
      expressNo: '物流单号',
      paidAt: '付款时间',
      shippedAt: '发货时间',
      salesAmount: '货品成交总价',
      shippingAddress: '收货地区',
      shippingProvince: '',
      shippingCity: '',
      shippingDistrict: ''
    }
  },
  {
    type: 'jingfa_chenzhou',
    requiredHeaders: ['序号', '店铺', '平台订单号', '付款时间', '发货时间', '快递单号', '货品编号', '规格名称', '货品数量'],
    mapping: {
      systemOrderNo: '系统单号',
      sourceDocumentNo: '推单单号',
      sourceSubOrderNo: '平台子单号',
      shopName: '店铺',
      skuCode: '货品编号',
      productName: '规格名称',
      quantity: '货品数量',
      orderNo: '平台订单号',
      expressNo: '快递单号',
      paidAt: '付款时间',
      shippedAt: '发货时间',
      salesAmount: '买家实付',
      shippingAddress: '',
      shippingProvince: '收件人省份',
      shippingCity: '收件人城市',
      shippingDistrict: '收件人区县'
    }
  }
];

const zipEndOfCentralDirectorySignature = 0x06054b50;
const zipCentralDirectorySignature = 0x02014b50;
const zip64Uint16 = 0xffff;
const zip64Uint32 = 0xffffffff;

function asArray<T>(value: T | T[] | undefined): T[] {
  if (value === undefined) {
    return [];
  }
  return Array.isArray(value) ? value : [value];
}

function invalidZip(): never {
  throw new Error('INVALID_XLSX_ZIP');
}

function assertRange(bytes: Uint8Array, offset: number, length: number) {
  if (!Number.isInteger(offset) || !Number.isInteger(length) || offset < 0 || length < 0 || offset + length > bytes.length) {
    invalidZip();
  }
}

function uint16(bytes: Uint8Array, offset: number) {
  assertRange(bytes, offset, 2);
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8);
}

function uint32(bytes: Uint8Array, offset: number) {
  assertRange(bytes, offset, 4);
  return (((bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8) | ((bytes[offset + 2] ?? 0) << 16) | ((bytes[offset + 3] ?? 0) << 24)) >>> 0);
}

function endOfCentralDirectoryOffset(bytes: Uint8Array) {
  if (bytes.length < 22) {
    invalidZip();
  }
  const firstCandidate = bytes.length - 22;
  const lastCandidate = Math.max(0, firstCandidate - 0xffff);
  for (let offset = firstCandidate; offset >= lastCandidate; offset -= 1) {
    if (uint32(bytes, offset) === zipEndOfCentralDirectorySignature) {
      return offset;
    }
  }
  invalidZip();
}

function assertZipInflatedSize(bytes: Uint8Array, options: OutboundWorkbookParseOptions) {
  if (!options.maxInflatedBytes && !options.maxEntries) {
    return;
  }
  const eocdOffset = endOfCentralDirectoryOffset(bytes);
  const diskNumber = uint16(bytes, eocdOffset + 4);
  const centralDirectoryDisk = uint16(bytes, eocdOffset + 6);
  const diskEntryCount = uint16(bytes, eocdOffset + 8);
  const entryCount = uint16(bytes, eocdOffset + 10);
  const centralDirectorySize = uint32(bytes, eocdOffset + 12);
  const centralDirectoryOffset = uint32(bytes, eocdOffset + 16);
  if (
    diskNumber !== 0 ||
    centralDirectoryDisk !== 0 ||
    diskEntryCount === zip64Uint16 ||
    entryCount === zip64Uint16 ||
    centralDirectorySize === zip64Uint32 ||
    centralDirectoryOffset === zip64Uint32
  ) {
    throw new Error('XLSX ZIP64 或多分卷文件暂不支持上传。');
  }
  if (diskEntryCount !== entryCount) {
    throw new Error('XLSX ZIP 条目计数异常，请重新导出后上传。');
  }
  if (options.maxEntries && entryCount > options.maxEntries) {
    throw new Error(`XLSX 文件条目超过 ${options.maxEntries} 个，请精简后再上传。`);
  }
  assertRange(bytes, centralDirectoryOffset, centralDirectorySize);
  const centralDirectoryEnd = centralDirectoryOffset + centralDirectorySize;
  let offset = centralDirectoryOffset;
  let inflatedBytes = 0;
  for (let index = 0; index < entryCount; index += 1) {
    assertRange(bytes, offset, 46);
    if (uint32(bytes, offset) !== zipCentralDirectorySignature) {
      invalidZip();
    }
    const uncompressedSize = uint32(bytes, offset + 24);
    if (uncompressedSize === zip64Uint32) {
      throw new Error('XLSX ZIP64 或多分卷文件暂不支持上传。');
    }
    inflatedBytes += uncompressedSize;
    if (options.maxInflatedBytes && inflatedBytes > options.maxInflatedBytes) {
      const limitMb = Math.floor(options.maxInflatedBytes / 1024 / 1024);
      throw new Error(`XLSX 解压后体积超过 ${limitMb} MB，请拆分或精简后再上传。`);
    }
    const fileNameLength = uint16(bytes, offset + 28);
    const extraLength = uint16(bytes, offset + 30);
    const commentLength = uint16(bytes, offset + 32);
    offset += 46 + fileNameLength + extraLength + commentLength;
    if (offset > centralDirectoryEnd) {
      invalidZip();
    }
  }
  if (offset !== centralDirectoryEnd) {
    invalidZip();
  }
}

function text(value: unknown, fallback = '') {
  if (value === undefined || value === null) {
    return fallback;
  }
  const normalized = String(value).trim();
  return normalized || fallback;
}

function numberValue(value: unknown) {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : undefined;
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value.trim());
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function excelSerialDate(serial: number, date1904: boolean) {
  const daysBetweenUnixEpochAndExcelEpoch = date1904 ? 24107 : 25569;
  const utc = Math.round((serial - daysBetweenUnixEpochAndExcelEpoch) * 86400 * 1000);
  return new Date(utc).toISOString().slice(0, 10);
}

export function normalizeXlsxDateCell(value: WorksheetCell, date1904: boolean) {
  const valueText = text(value);
  if (!valueText) {
    return value;
  }
  const numeric = numberValue(valueText);
  return numeric === undefined ? value : excelSerialDate(numeric, date1904);
}

function quantityCellValue(value: WorksheetCell) {
  const numeric = numberValue(value);
  return numeric === undefined ? value : numeric;
}

function columnIndexFromCellRef(ref: string) {
  const letters = ref.replace(/[0-9]/g, '').toUpperCase();
  let index = 0;
  for (const char of letters) {
    index = index * 26 + (char.charCodeAt(0) - 64);
  }
  return Math.max(index - 1, 0);
}

function readXml(files: Record<string, Uint8Array>, path: string) {
  const file = files[path];
  if (!file) {
    throw new Error(`XLSX 文件缺少必要内容:${path}`);
  }
  return parser.parse(strFromU8(file)) as Record<string, unknown>;
}

function sharedStringText(node: unknown): string {
  if (typeof node === 'string' || typeof node === 'number' || typeof node === 'boolean') {
    return String(node);
  }
  if (!node || typeof node !== 'object') {
    return '';
  }
  const record = node as Record<string, unknown>;
  if (record.t !== undefined) {
    return sharedStringText(record.t);
  }
  if (record['#text'] !== undefined) {
    return sharedStringText(record['#text']);
  }
  const richText = asArray(record.r as unknown[] | unknown);
  if (richText.length > 0) {
    return richText.map((part) => sharedStringText(part)).join('');
  }
  return '';
}

function sharedStrings(files: Record<string, Uint8Array>) {
  if (!files['xl/sharedStrings.xml']) {
    return [];
  }
  const xml = readXml(files, 'xl/sharedStrings.xml');
  const sst = xml.sst as Record<string, unknown> | undefined;
  return asArray(sst?.si as unknown[] | unknown).map((item) => sharedStringText(item));
}

function targetPath(basePath: string, target: string) {
  const cleanedTarget = target.replace(/^\/+/, '');
  if (cleanedTarget.startsWith('xl/')) {
    return cleanedTarget;
  }
  return posix.normalize(posix.join(dirname(basePath), cleanedTarget));
}

function worksheetPathForSheet(files: Record<string, Uint8Array>, sheetName: string) {
  const workbook = readXml(files, 'xl/workbook.xml');
  const rels = readXml(files, 'xl/_rels/workbook.xml.rels');
  const sheetsNode = workbook.workbook as Record<string, unknown>;
  const sheets = asArray((sheetsNode.sheets as Record<string, unknown> | undefined)?.sheet as unknown[] | unknown);
  const sheet = sheets
    .map((item) => item as Record<string, unknown>)
    .find((item) => text(item['@_name']) === sheetName);
  if (!sheet) {
    throw new Error(`XLSX 文件中未找到工作表"${sheetName}"`);
  }
  const relationshipId = text(sheet['@_r:id']);
  const relationships = asArray((rels.Relationships as Record<string, unknown> | undefined)?.Relationship as unknown[] | unknown);
  const relationship = relationships
    .map((item) => item as Record<string, unknown>)
    .find((item) => text(item['@_Id']) === relationshipId);
  const target = text(relationship?.['@_Target']);
  if (!target) {
    throw new Error(`XLSX 文件中工作表"${sheetName}"的关联信息不存在`);
  }
  return targetPath('xl/workbook.xml', target);
}

function worksheetNames(files: Record<string, Uint8Array>) {
  const workbook = readXml(files, 'xl/workbook.xml');
  const sheetsNode = workbook.workbook as Record<string, unknown>;
  return asArray((sheetsNode.sheets as Record<string, unknown> | undefined)?.sheet as unknown[] | unknown)
    .map((item) => text((item as Record<string, unknown>)['@_name']))
    .filter(Boolean);
}

function workbookUsesDate1904(files: Record<string, Uint8Array>) {
  const workbook = readXml(files, 'xl/workbook.xml');
  const workbookNode = workbook.workbook as Record<string, unknown>;
  const workbookProperties = asArray(workbookNode.workbookPr as unknown[] | unknown)[0] as Record<string, unknown> | undefined;
  const date1904 = text(workbookProperties?.['@_date1904']).toLowerCase();
  return date1904 === '1' || date1904 === 'true';
}

function cellValue(cell: Record<string, unknown>, shared: string[]): WorksheetCell {
  const type = text(cell['@_t']);
  if (type === 'inlineStr') {
    return sharedStringText(cell.is);
  }
  const raw = cell.v;
  if (type === 's') {
    return shared[Number(raw)] ?? '';
  }
  if (type === 'b') {
    return raw === 1 || raw === '1';
  }
  if (raw === undefined || raw === null) {
    return undefined;
  }
  const asText = text(raw);
  if (!asText) {
    return '';
  }
  return asText;
}

function worksheetRows(files: Record<string, Uint8Array>, sheetName: string) {
  const sheetPath = worksheetPathForSheet(files, sheetName);
  const worksheet = readXml(files, sheetPath);
  const shared = sharedStrings(files);
  const rows = asArray(
    ((worksheet.worksheet as Record<string, unknown>).sheetData as Record<string, unknown> | undefined)?.row as unknown[] | unknown
  );
  return rows.map((rowNode) => {
    const row = rowNode as Record<string, unknown>;
    const cells: WorksheetCell[] = [];
    for (const rawCell of asArray(row.c as unknown[] | unknown)) {
      const cell = rawCell as Record<string, unknown>;
      const ref = text(cell['@_r']);
      const columnIndex = ref ? columnIndexFromCellRef(ref) : cells.length;
      cells[columnIndex] = cellValue(cell, shared);
    }
    return {
      rowNo: Number(row['@_r']) || 0,
      cells
    };
  });
}

export function parseXlsxWorksheet(
  buffer: Buffer | Uint8Array,
  sheetName: string,
  options: OutboundWorkbookParseOptions = {}
) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  assertZipInflatedSize(bytes, options);
  const files = unzipSync(bytes);
  return { rows: worksheetRows(files, sheetName), date1904: workbookUsesDate1904(files) };
}

export function parseXlsxWorksheetRows(buffer: Buffer | Uint8Array, sheetName: string, options: OutboundWorkbookParseOptions = {}) {
  return parseXlsxWorksheet(buffer, sheetName, options).rows;
}

function templateForHeaders(headers: string[]) {
  const headerSet = new Set(headers);
  return templateConfigs.find((template) => template.requiredHeaders.every((header) => headerSet.has(header)));
}

const aliases: Record<OutboundImportFieldKey, string[]> = {
  systemOrderNo: ['系统单号', '订单编号'],
  sourceDocumentNo: ['出库单编号', '推单单号', '出库单号', '仓库出库单号'],
  sourceSubOrderNo: ['原始子订单号', '平台子单号', '子单原始单号', '明细单号'],
  shopName: ['店铺', '店铺名称', '店铺名'],
  skuCode: ['货品编号', '商品编码', 'sku', 'sku编码', '货号'],
  productName: ['货品名称', '规格名称', '商品标题'],
  quantity: ['货品数量', '商品数量', '数量', '出库数量'],
  orderNo: ['原始单号', '平台订单号', '订单号', '订单编号'],
  expressNo: ['物流单号', '快递单号', '运单号', '出库单号'],
  paidAt: ['付款时间', '支付时间', '付款日期'],
  shippedAt: ['发货时间', '出库时间', '发货日期', '出库日期'],
  salesAmount: ['货品成交总价', '买家实付', '成交金额', '销售金额', '实付金额'],
  shippingAddress: ['收货地区', '收货地域', '收货地址', '收件人详细地址', '详细地址', '买家收货地址', '地址', '收件地址'],
  shippingProvince: ['收件人省份', '收货省份', '收货省', '省份', '省'],
  shippingCity: ['收件人城市', '收货城市', '收货市', '城市', '市'],
  shippingDistrict: ['收件人区县', '收货区县', '收货区', '区县', '县区', '区']
};

function recommendedFields(headers: string[], importSettings?: WarehouseOutboundImportSettings) {
  const configured: Partial<OutboundImportFieldMapping> = importSettings?.fields ?? {};
  const fields: Partial<OutboundImportFieldMapping> = {};
  for (const key of Object.keys(aliases) as OutboundImportFieldKey[]) {
    const configuredHeader = configured[key];
    const preferredRegionHeader = key === 'shippingAddress'
      ? aliases[key]
          .slice(0, 2)
          .map((alias) => headers.find((candidate) => candidate.trim().toLocaleLowerCase() === alias.toLocaleLowerCase()))
          .find(Boolean)
      : undefined;
    const suggestedHeader = aliases[key]
      .map((alias) => headers.find((candidate) => candidate.trim().toLocaleLowerCase() === alias.toLocaleLowerCase()))
      .find(Boolean);
    const header = preferredRegionHeader ?? (configuredHeader && headers.includes(configuredHeader)
      ? configuredHeader
      : suggestedHeader);
    if (header) fields[key] = header;
  }
  if (fields.shippingProvince || fields.shippingCity || fields.shippingDistrict) {
    delete fields.shippingAddress;
  }
  return fields;
}

function isAmountHeader(header: string) {
  return /金额|实付|成交|支付金额|应收/i.test(header);
}

function recommendedAmountGranularity(columns: string[], recommendations: Partial<OutboundImportFieldMapping>): 'line' | 'package' | undefined {
  const amountColumn = recommendations.salesAmount ?? columns.find(isAmountHeader);
  if (!amountColumn) return undefined;
  return /买家实付|实付金额|支付金额/i.test(amountColumn) ? 'package' : 'line';
}

function looksLikeManualHeader(cells: WorksheetCell[]) {
  const values = cells.map((cell) => text(cell)).filter(Boolean);
  if (values.length < 2 || new Set(values).size !== values.length) return false;
  const dataLike = values.filter((value) => /^-?\d+(?:\.\d+)?$/.test(value) || /^\d{4}[-/.年]\d{1,2}/.test(value));
  return dataLike.length <= Math.max(1, Math.floor(values.length * 0.2)) && values.every((value) => value.length <= 48);
}

export function inspectOutboundWorkbookBuffer(
  buffer: Buffer | Uint8Array,
  sourceFilename: string,
  options: OutboundWorkbookParseOptions = {},
  importSettings?: WarehouseOutboundImportSettings
): OutboundWorkbookInspection {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  assertZipInflatedSize(bytes, options);
  const files = unzipSync(bytes);
  return {
    sourceFilename,
    fingerprint: createHash('sha256').update(bytes).digest('hex'),
    sheets: worksheetNames(files).map((name) => {
      const rows = worksheetRows(files, name);
      const headerCandidates = rows.slice(0, 30)
        .filter((row) => row.cells.filter((cell) => text(cell)).length >= 3)
        .map((headerRow) => {
          const columns = headerRow.cells.map((cell) => text(cell));
          const nonEmptyColumns = columns.filter(Boolean);
          const sampleRows = rows.slice(rows.indexOf(headerRow) + 1, rows.indexOf(headerRow) + 4).map((row) => {
            const sample: Record<string, string | number | boolean | null> = {};
            columns.forEach((column, index) => {
              if (column) sample[column] = row.cells[index] ?? null;
            });
            return sample;
          });
          const recommendations = recommendedFields(nonEmptyColumns, importSettings);
          const configuredAmountColumn = importSettings?.fields.salesAmount;
          const keys = Object.keys(recommendations) as OutboundImportFieldKey[];
          const hasBusinessIdentity = keys.some((key) => key === 'shopName' || key === 'skuCode' || key === 'orderNo' || key === 'quantity' || key === 'shippedAt');
          const recommended = keys.length >= 2 && hasBusinessIdentity;
          return {
            rowNo: headerRow.rowNo,
            columns: nonEmptyColumns,
            sampleRows,
            recommendedFields: recommendations,
            detectedAmountColumns: nonEmptyColumns.filter((column) => isAmountHeader(column) || column === recommendations.salesAmount || column === configuredAmountColumn),
            matchLevel: recommended ? 'recommended' as const : 'manual' as const,
            recommendedAmountGranularity: recommendedAmountGranularity(nonEmptyColumns, recommendations)
          };
        })
        .filter((candidate) => candidate.matchLevel === 'recommended' || looksLikeManualHeader(candidate.columns))
        .sort((left, right) => Number(right.matchLevel === 'recommended') - Number(left.matchLevel === 'recommended') || left.rowNo - right.rowNo)
        .slice(0, 12);
      return { name, headerCandidates };
    })
  };
}

function cellByHeader(row: WorksheetCell[], headerIndexes: Map<string, number>, header: string) {
  const index = headerIndexes.get(header);
  return index === undefined ? undefined : row[index];
}

export function parseOutboundWorkbookBuffer(
  buffer: Buffer | Uint8Array,
  sourceFilename: string,
  options: OutboundWorkbookParseOptions = {},
  importSettings?: WarehouseOutboundImportSettings,
  selection: OutboundWorkbookSelection = {}
): ParsedOutboundWorkbook {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  assertZipInflatedSize(bytes, options);
  const files = unzipSync(bytes);
  const date1904 = workbookUsesDate1904(files);
  const sheetName = selection.sheetName || importSettings?.sheetName || '原档';
  const rows = worksheetRows(files, sheetName);
  const headerRowIndex = selection.headerRow
    ? rows.findIndex((row) => row.rowNo === selection.headerRow)
    : rows.findIndex((row) => row.cells.some((cell) => text(cell)));
  if (headerRowIndex < 0) {
    throw new Error(`XLSX 文件中的"${sheetName}"工作表为空`);
  }
  const headerRow = rows[headerRowIndex];
  const headers = headerRow.cells.map((cell) => text(cell));
  const detectedTemplate = templateForHeaders(headers);
  const detectedConfig = templateConfigs.find((candidate) => candidate.type === detectedTemplate?.type);
  const officialIdentityMapping = detectedConfig
    && headers.includes(detectedConfig.mapping.systemOrderNo)
    && headers.includes(detectedConfig.mapping.sourceSubOrderNo)
    ? {
        systemOrderNo: detectedConfig.mapping.systemOrderNo,
        sourceSubOrderNo: detectedConfig.mapping.sourceSubOrderNo
      }
    : undefined;
  const explicitFields = selection.fields;
  if (explicitFields) {
    const required = ['shopName', 'skuCode', 'quantity', 'orderNo', 'shippedAt'] as const;
    const missing = required.filter((key) => !text(explicitFields[key]));
    if (missing.length > 0) {
      throw new Error(`XLSX 必填字段尚未映射：${missing.join('、')}`);
    }
    if (officialIdentityMapping
      && (text(explicitFields.systemOrderNo) !== officialIdentityMapping.systemOrderNo
        || text(explicitFields.sourceSubOrderNo) !== officialIdentityMapping.sourceSubOrderNo)) {
      throw new Error(`完整出库模板的三字段明细身份必须使用“${officialIdentityMapping.systemOrderNo}”和“${officialIdentityMapping.sourceSubOrderNo}”。`);
    }
    const selected = Object.entries(explicitFields)
      .map(([key, value]) => ({ key, value: text(value) }))
      .filter((item) => item.value);
    const duplicate = selected.find((item, index) => selected.findIndex((other) => other.value === item.value) !== index);
    if (duplicate) {
      throw new Error(`XLSX 列“${duplicate.value}”不能重复映射到多个字段。`);
    }
  }
  const template = explicitFields
    ? {
        type: (importSettings?.templateType ?? detectedTemplate?.type ?? 'runjia_chuzhou') as OutboundTemplateType,
        mapping: explicitFields as OutboundImportFieldMapping,
        requiredHeaders: [explicitFields.shopName, explicitFields.skuCode, explicitFields.quantity, explicitFields.orderNo, explicitFields.shippedAt]
      }
    : importSettings
    ? {
        type: importSettings.templateType,
        mapping: {
          ...(templateConfigs.find((candidate) => candidate.type === importSettings.templateType)?.mapping ?? {}),
          ...importSettings.fields,
          ...(officialIdentityMapping ?? {})
        } as OutboundImportFieldMapping,
        requiredHeaders: [
          importSettings.fields.shopName,
          importSettings.fields.skuCode,
          importSettings.fields.quantity,
          importSettings.fields.orderNo,
          importSettings.fields.shippedAt,
          importSettings.fields.shippingAddress,
          importSettings.fields.shippingProvince,
          importSettings.fields.shippingCity,
          importSettings.fields.shippingDistrict
        ]
      }
    : detectedTemplate;
  if (!template) {
    throw new Error(`XLSX 文件中的"${sheetName}"工作表不符合支持的出库模板`);
  }
  if (explicitFields) {
    const unknown = Array.from(new Set(Object.values(explicitFields).map((value) => text(value)).filter((header) => header && !headers.includes(header))));
    if (unknown.length > 0) {
      throw new Error(`XLSX 字段映射不存在于表头：${unknown.join('、')}`);
    }
  }
  const missingHeaders = template.requiredHeaders.filter((header) => header && !headers.includes(header));
  if (missingHeaders.length > 0) {
    throw new Error(`XLSX 缺少已配置字段：${missingHeaders.join('、')}`);
  }
  const headerIndexes = new Map<string, number>();
  headers.forEach((header, index) => {
    if (header) {
      headerIndexes.set(header, index);
    }
  });

  const identityCell = (row: WorksheetCell[], key: 'systemOrderNo' | 'sourceDocumentNo' | 'sourceSubOrderNo') => {
    const configured = cellByHeader(row, headerIndexes, template.mapping[key]);
    if (configured !== undefined || explicitFields) return configured;
    for (const alias of aliases[key]) {
      const value = cellByHeader(row, headerIndexes, alias);
      if (value !== undefined) return value;
    }
    return undefined;
  };

  const dataRows = rows.slice(headerRowIndex + 1).map((row) => {
    return {
      rowNo: row.rowNo,
      systemOrderNo: text(identityCell(row.cells, 'systemOrderNo')),
      sourceDocumentNo: text(identityCell(row.cells, 'sourceDocumentNo')),
      sourceSubOrderNo: text(identityCell(row.cells, 'sourceSubOrderNo')),
      shopName: text(cellByHeader(row.cells, headerIndexes, template.mapping.shopName)),
      skuCode: text(cellByHeader(row.cells, headerIndexes, template.mapping.skuCode)),
      productName: text(cellByHeader(row.cells, headerIndexes, template.mapping.productName)),
      quantity: quantityCellValue(cellByHeader(row.cells, headerIndexes, template.mapping.quantity)),
      orderNo: text(cellByHeader(row.cells, headerIndexes, template.mapping.orderNo)),
      expressNo: text(cellByHeader(row.cells, headerIndexes, template.mapping.expressNo)),
      paidAt: normalizeXlsxDateCell(cellByHeader(row.cells, headerIndexes, template.mapping.paidAt), date1904),
      shippedAt: normalizeXlsxDateCell(cellByHeader(row.cells, headerIndexes, template.mapping.shippedAt), date1904),
      salesAmount: cellByHeader(row.cells, headerIndexes, template.mapping.salesAmount),
      shippingAddress: cellByHeader(row.cells, headerIndexes, template.mapping.shippingAddress),
      shippingProvince: cellByHeader(row.cells, headerIndexes, template.mapping.shippingProvince),
      shippingCity: cellByHeader(row.cells, headerIndexes, template.mapping.shippingCity),
      shippingDistrict: cellByHeader(row.cells, headerIndexes, template.mapping.shippingDistrict)
    } satisfies StandardOutboundImportRow;
  });

  return {
    sourceFilename,
    templateType: template.type,
    rows: dataRows
  };
}

export function parseOutboundWorkbookFile(filePath: string, sourceFilename = filePath.split(/[\\/]/).pop() ?? filePath) {
  return parseOutboundWorkbookBuffer(readFileSync(filePath), sourceFilename);
}
