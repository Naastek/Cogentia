import { readFileSync } from 'node:fs';
import { dirname, posix } from 'node:path';
import { strFromU8, unzipSync } from 'fflate';
import { XMLParser } from 'fast-xml-parser';

export type OutboundTemplateType = 'runjia_chuzhou' | 'jingfa_chenzhou';

export interface StandardOutboundImportRow {
  rowNo: number;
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
}

export interface ParsedOutboundWorkbook {
  sourceFilename: string;
  templateType: OutboundTemplateType;
  rows: StandardOutboundImportRow[];
}

export type OutboundImportFieldKey =
  | 'shopName'
  | 'skuCode'
  | 'productName'
  | 'quantity'
  | 'orderNo'
  | 'expressNo'
  | 'paidAt'
  | 'shippedAt'
  | 'salesAmount';

export type OutboundImportFieldMapping = Record<OutboundImportFieldKey, string>;

export type WarehouseOutboundImportSettings = {
  templateType: OutboundTemplateType;
  sheetName: string;
  fields: OutboundImportFieldMapping;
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
    shopName: string;
    skuCode: string;
    productName: string;
    quantity: string;
    orderNo: string;
    expressNo: string;
    paidAt: string;
    shippedAt: string;
    salesAmount: string;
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
      shopName: '店铺',
      skuCode: '货品编号',
      productName: '货品名称',
      quantity: '货品数量',
      orderNo: '原始单号',
      expressNo: '物流单号',
      paidAt: '付款时间',
      shippedAt: '发货时间',
      salesAmount: '货品成交总价'
    }
  },
  {
    type: 'jingfa_chenzhou',
    requiredHeaders: ['序号', '店铺', '平台订单号', '付款时间', '发货时间', '快递单号', '货品编号', '规格名称', '货品数量'],
    mapping: {
      shopName: '店铺',
      skuCode: '货品编号',
      productName: '规格名称',
      quantity: '货品数量',
      orderNo: '平台订单号',
      expressNo: '快递单号',
      paidAt: '付款时间',
      shippedAt: '发货时间',
      salesAmount: '买家实付'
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

function cellByHeader(row: WorksheetCell[], headerIndexes: Map<string, number>, header: string) {
  const index = headerIndexes.get(header);
  return index === undefined ? undefined : row[index];
}

export function parseOutboundWorkbookBuffer(
  buffer: Buffer | Uint8Array,
  sourceFilename: string,
  options: OutboundWorkbookParseOptions = {},
  importSettings?: WarehouseOutboundImportSettings
): ParsedOutboundWorkbook {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  assertZipInflatedSize(bytes, options);
  const files = unzipSync(bytes);
  const date1904 = workbookUsesDate1904(files);
  const sheetName = importSettings?.sheetName || '原档';
  const rows = worksheetRows(files, sheetName);
  const headerRowIndex = rows.findIndex((row) => row.cells.some((cell) => text(cell)));
  if (headerRowIndex < 0) {
    throw new Error(`XLSX 文件中的"${sheetName}"工作表为空`);
  }
  const headerRow = rows[headerRowIndex];
  const headers = headerRow.cells.map((cell) => text(cell));
  const template = importSettings
    ? {
        type: importSettings.templateType,
        mapping: importSettings.fields,
        requiredHeaders: [
          importSettings.fields.shopName,
          importSettings.fields.skuCode,
          importSettings.fields.quantity,
          importSettings.fields.orderNo,
          importSettings.fields.shippedAt
        ]
      }
    : templateForHeaders(headers);
  if (!template) {
    throw new Error(`XLSX 文件中的"${sheetName}"工作表不符合支持的出库模板`);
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

  const dataRows = rows.slice(headerRowIndex + 1).map((row) => {
    return {
      rowNo: row.rowNo,
      shopName: text(cellByHeader(row.cells, headerIndexes, template.mapping.shopName)),
      skuCode: text(cellByHeader(row.cells, headerIndexes, template.mapping.skuCode)),
      productName: text(cellByHeader(row.cells, headerIndexes, template.mapping.productName)),
      quantity: quantityCellValue(cellByHeader(row.cells, headerIndexes, template.mapping.quantity)),
      orderNo: text(cellByHeader(row.cells, headerIndexes, template.mapping.orderNo)),
      expressNo: text(cellByHeader(row.cells, headerIndexes, template.mapping.expressNo)),
      paidAt: normalizeXlsxDateCell(cellByHeader(row.cells, headerIndexes, template.mapping.paidAt), date1904),
      shippedAt: normalizeXlsxDateCell(cellByHeader(row.cells, headerIndexes, template.mapping.shippedAt), date1904),
      salesAmount: cellByHeader(row.cells, headerIndexes, template.mapping.salesAmount)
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
