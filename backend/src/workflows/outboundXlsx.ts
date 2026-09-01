import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, posix } from 'node:path';
import { strFromU8, Unzip, UnzipInflate } from 'fflate';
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
  /** Complete source-row snapshot keyed by the original workbook headers. */
  sourceValues?: Record<string, string | number | boolean | null>;
  /** Normalized region recognition derived from the source-row snapshot. */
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
    }>;
  }>;
};

export type OutboundWorkbookParseOptions = {
  maxInflatedBytes?: number;
  maxEntries?: number;
  /** Stops worksheet streaming after this many rows; callers can use max+1 as a fail-closed guard. */
  maxRows?: number;
  /** Rejects sparse far-right cell references before allocating a large row array. */
  maxColumns?: number;
};

export const OUTBOUND_WORKBOOK_UPLOAD_LIMITS = {
  maxInflatedBytes: 192 * 1024 * 1024,
  maxEntries: 128,
  maxRows: Number.MAX_SAFE_INTEGER,
  maxColumns: Number.MAX_SAFE_INTEGER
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
  parseAttributeValue: false,
  // OOXML producers may legally prefix SpreadsheetML elements (for example
  // x:workbook and x:worksheet).  Read by local name so uploads do not depend
  // on which arbitrary namespace prefix the producer selected.
  removeNSPrefix: true
});

const templateConfigs: TemplateConfig[] = [
  {
    type: 'runjia_chuzhou',
    requiredHeaders: ['订单编号', '原始子订单号', '货品编号', '货品数量', '发货时间'],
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
    requiredHeaders: ['系统单号', '平台子单号', '发货时间', '货品编号', '货品数量'],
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
  const sheetsNode = workbook.workbook as Record<string, unknown> | undefined;
  if (!sheetsNode) throw new Error('XLSX 工作簿结构无效。');
  const sheets = asArray((sheetsNode.sheets as Record<string, unknown> | undefined)?.sheet as unknown[] | unknown);
  const sheet = sheets
    .map((item) => item as Record<string, unknown>)
    .find((item) => text(item['@_name']) === sheetName);
  if (!sheet) {
    throw new Error(`XLSX 文件中未找到工作表"${sheetName}"`);
  }
  const relationshipId = text(sheet['@_r:id'] ?? sheet['@_id']);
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
  const sheetsNode = workbook.workbook as Record<string, unknown> | undefined;
  if (!sheetsNode) throw new Error('XLSX 工作簿结构无效。');
  return asArray((sheetsNode.sheets as Record<string, unknown> | undefined)?.sheet as unknown[] | unknown)
    .map((item) => text((item as Record<string, unknown>)['@_name']))
    .filter(Boolean);
}

function workbookUsesDate1904(files: Record<string, Uint8Array>) {
  const workbook = readXml(files, 'xl/workbook.xml');
  const workbookNode = workbook.workbook as Record<string, unknown> | undefined;
  if (!workbookNode) throw new Error('XLSX 工作簿结构无效。');
  const workbookProperties = asArray(workbookNode.workbookPr as unknown[] | unknown)[0] as Record<string, unknown> | undefined;
  const date1904 = text(workbookProperties?.['@_date1904']).toLowerCase();
  return date1904 === '1' || date1904 === 'true';
}

function decodeXmlText(value: string) {
  return value.replace(/&(?:#(\d+)|#x([\da-f]+)|amp|lt|gt|quot|apos);/gi, (entity, decimal: string | undefined, hexadecimal: string | undefined) => {
    if (decimal) return String.fromCodePoint(Number(decimal));
    if (hexadecimal) return String.fromCodePoint(Number.parseInt(hexadecimal, 16));
    if (entity === '&amp;') return '&';
    if (entity === '&lt;') return '<';
    if (entity === '&gt;') return '>';
    if (entity === '&quot;') return '"';
    if (entity === '&apos;') return "'";
    return entity;
  });
}

function xmlAttribute(attributes: string, name: string) {
  const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`(?:^|\\s)${escapedName}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(attributes);
  return match?.[1] ?? match?.[2] ?? '';
}

function encodeXmlText(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function sanitizeWorksheetXml(value: string, final: boolean) {
  const sections = [
    { open: '<!--', close: '-->', preserveText: false },
    { open: '<![CDATA[', close: ']]>', preserveText: true },
    { open: '<?', close: '?>', preserveText: false }
  ] as const;
  let cursor = 0;
  let output = '';
  while (cursor < value.length) {
    const next = sections
      .map((section) => ({ section, index: value.indexOf(section.open, cursor) }))
      .filter((candidate) => candidate.index >= 0)
      .sort((left, right) => left.index - right.index)[0];
    const doctypeIndex = value.indexOf('<!DOCTYPE', cursor);
    if (doctypeIndex >= 0 && (!next || doctypeIndex < next.index)) {
      throw new Error('XLSX 工作表不支持 DOCTYPE 声明。');
    }
    if (!next) {
      if (final) return { text: output + value.slice(cursor), remainder: '' };
      const tail = value.slice(cursor);
      const retainedLength = Math.max(0, ...sections.map(({ open }) => {
        for (let length = Math.min(open.length - 1, tail.length); length > 0; length -= 1) {
          if (tail.endsWith(open.slice(0, length))) return length;
        }
        return 0;
      }), ...['<!DOCTYPE'].map((open) => {
        for (let length = Math.min(open.length - 1, tail.length); length > 0; length -= 1) {
          if (tail.endsWith(open.slice(0, length))) return length;
        }
        return 0;
      }));
      return {
        text: output + tail.slice(0, tail.length - retainedLength),
        remainder: tail.slice(tail.length - retainedLength)
      };
    }
    output += value.slice(cursor, next.index);
    const contentStart = next.index + next.section.open.length;
    const closeIndex = value.indexOf(next.section.close, contentStart);
    if (closeIndex < 0) {
      return { text: output, remainder: value.slice(next.index) };
    }
    if (next.section.preserveText) output += encodeXmlText(value.slice(contentStart, closeIndex));
    cursor = closeIndex + next.section.close.length;
  }
  return { text: output, remainder: '' };
}

function worksheetRowFromXml(rowXml: string, shared: string[], includedColumns?: ReadonlySet<number>, maxColumns?: number) {
  const openingTagEnd = rowXml.indexOf('>');
  const openingTag = openingTagEnd >= 0 ? rowXml.slice(0, openingTagEnd + 1) : rowXml;
  const rowNo = Number(xmlAttribute(openingTag, 'r')) || 0;
  const cells: WorksheetCell[] = [];
  const cellPattern = /<(?:[A-Za-z_][\w.-]*:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:[A-Za-z_][\w.-]*:)?c\s*>)/g;
  let match: RegExpExecArray | null;
  while ((match = cellPattern.exec(rowXml)) !== null) {
    const attributes = match[1] ?? '';
    const content = match[2] ?? '';
    const ref = xmlAttribute(attributes, 'r');
    const type = xmlAttribute(attributes, 't');
    const columnIndex = ref ? columnIndexFromCellRef(ref) : cells.length;
    if (maxColumns !== undefined && columnIndex >= maxColumns) {
      throw new Error(`XLSX 列数超过 ${maxColumns} 列上限，请精简后重试。`);
    }
    if (includedColumns && !includedColumns.has(columnIndex)) continue;
    if (type === 'inlineStr') {
      const parts = Array.from(content.matchAll(/<(?:[A-Za-z_][\w.-]*:)?t\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z_][\w.-]*:)?t\s*>/g), (part) => decodeXmlText(part[1] ?? ''));
      cells[columnIndex] = parts.join('');
      continue;
    }
    const raw = /<(?:[A-Za-z_][\w.-]*:)?v\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z_][\w.-]*:)?v\s*>/.exec(content)?.[1];
    if (raw === undefined) continue;
    const decoded = decodeXmlText(raw);
    if (type === 's') {
      cells[columnIndex] = shared[Number(decoded)] ?? '';
    } else if (type === 'b') {
      cells[columnIndex] = decoded === '1';
    } else {
      cells[columnIndex] = decoded.trim();
    }
  }
  return { rowNo, cells };
}

function workbookMetadataFiles(bytes: Uint8Array, options: OutboundWorkbookParseOptions) {
  const files: Record<string, Uint8Array> = {};
  const unzipper = new Unzip();
  unzipper.register(UnzipInflate);
  let inflatedBytes = 0;
  let entryCount = 0;

  unzipper.onfile = (file) => {
    entryCount += 1;
    if (options.maxEntries && entryCount > options.maxEntries) {
      throw new Error(`XLSX 文件条目超过 ${options.maxEntries} 个，请精简后再上传。`);
    }
    const keep = !file.name.startsWith('xl/worksheets/');
    const chunks: Uint8Array[] = [];
    let fileBytes = 0;
    file.ondata = (error, chunk, final) => {
      if (error) throw error;
      inflatedBytes += chunk.length;
      if (options.maxInflatedBytes && inflatedBytes > options.maxInflatedBytes) {
        const limitMb = Math.floor(options.maxInflatedBytes / 1024 / 1024);
        throw new Error(`XLSX 解压后体积超过 ${limitMb} MB，请拆分或精简后再上传。`);
      }
      if (!keep) return;
      chunks.push(chunk);
      fileBytes += chunk.length;
      if (final) {
        const contents = new Uint8Array(fileBytes);
        let offset = 0;
        for (const part of chunks) {
          contents.set(part, offset);
          offset += part.length;
        }
        files[file.name] = contents;
      }
    };
    file.start();
  };

  const archiveChunkSize = 64 * 1024;
  for (let offset = 0; offset < bytes.length; offset += archiveChunkSize) {
    unzipper.push(bytes.subarray(offset, Math.min(offset + archiveChunkSize, bytes.length)), offset + archiveChunkSize >= bytes.length);
  }
  return files;
}

function streamWorksheetRows(
  bytes: Uint8Array,
  files: Record<string, Uint8Array>,
  sheetName: string,
  onRow: (row: { rowNo: number; cells: WorksheetCell[] }) => boolean | void,
  includedColumns?: ReadonlySet<number>,
  maxColumns?: number
) {
  const sheetPath = worksheetPathForSheet(files, sheetName);
  const shared = sharedStrings(files);
  const decoder = new TextDecoder();
  const unzipper = new Unzip();
  unzipper.register(UnzipInflate);
  let found = false;
  let acceptingRows = true;
  let carry = '';
  let lexicalCarry = '';
  let failure: unknown;

  const consume = (chunk: Uint8Array, final: boolean) => {
    if (!acceptingRows) return;
    const sanitized = sanitizeWorksheetXml(lexicalCarry + decoder.decode(chunk, { stream: !final }), final);
    lexicalCarry = sanitized.remainder;
    carry += sanitized.text;
    while (acceptingRows) {
      const startMatch = /<(?:[A-Za-z_][\w.-]*:)?row(?:\s|>)/.exec(carry);
      if (!startMatch || startMatch.index === undefined) {
        carry = carry.slice(-5);
        return;
      }
      const start = startMatch.index;
      const endMatch = /<\/(?:[A-Za-z_][\w.-]*:)?row\s*>/.exec(carry.slice(start));
      if (!endMatch || endMatch.index === undefined) {
        carry = carry.slice(start);
        return;
      }
      const end = start + endMatch.index + endMatch[0].length;
      const row = worksheetRowFromXml(carry.slice(start, end), shared, includedColumns, maxColumns);
      carry = carry.slice(end);
      acceptingRows = onRow(row) !== false;
    }
  };

  unzipper.onfile = (file) => {
    if (file.name !== sheetPath) return;
    found = true;
    file.ondata = (error, chunk, final) => {
      if (error) {
        failure = error;
        return;
      }
      if (failure) return;
      try {
        consume(chunk, final);
      } catch (error) {
        failure = error;
      }
    };
    file.start();
  };

  const archiveChunkSize = 64 * 1024;
  for (let offset = 0; offset < bytes.length; offset += archiveChunkSize) {
    unzipper.push(bytes.subarray(offset, Math.min(offset + archiveChunkSize, bytes.length)), offset + archiveChunkSize >= bytes.length);
    if (failure) throw failure;
  }
  if (!found) {
    throw new Error(`XLSX 文件中工作表"${sheetName}"的内容不存在`);
  }
}

function streamedWorksheetRows(bytes: Uint8Array, files: Record<string, Uint8Array>, sheetName: string, maxRows?: number, maxColumns?: number) {
  const rows: Array<{ rowNo: number; cells: WorksheetCell[] }> = [];
  streamWorksheetRows(bytes, files, sheetName, (row) => {
    rows.push(row);
    return maxRows === undefined || rows.length < maxRows;
  }, undefined, maxColumns);
  return rows;
}

export function parseXlsxWorksheet(
  buffer: Buffer | Uint8Array,
  sheetName: string,
  options: OutboundWorkbookParseOptions = {}
) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  assertZipInflatedSize(bytes, options);
  const files = workbookMetadataFiles(bytes, options);
  return { rows: streamedWorksheetRows(bytes, files, sheetName, options.maxRows, options.maxColumns), date1904: workbookUsesDate1904(files) };
}

export function parseXlsxWorksheetRows(buffer: Buffer | Uint8Array, sheetName: string, options: OutboundWorkbookParseOptions = {}) {
  return parseXlsxWorksheet(buffer, sheetName, options).rows;
}

function templateForHeaders(headers: string[]) {
  const headerSet = new Set(headers);
  return templateConfigs.find((template) => template.requiredHeaders.every((header) => headerSet.has(header)));
}

function identityTemplateForHeaders(headers: string[]) {
  return templateConfigs.find((template) => (
    headers.includes(template.mapping.systemOrderNo)
    && headers.includes(template.mapping.sourceSubOrderNo)
  ));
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
  return reconcileOutboundFieldMapping(headers, fields);
}

export function reconcileOutboundFieldMapping(
  headers: string[],
  fields: Partial<OutboundImportFieldMapping>
): Partial<OutboundImportFieldMapping> {
  const detectedConfig = identityTemplateForHeaders(headers);
  if (!detectedConfig) {
    return { ...fields };
  }
  const reconciled = {
    ...fields,
    systemOrderNo: detectedConfig.mapping.systemOrderNo,
    sourceSubOrderNo: detectedConfig.mapping.sourceSubOrderNo
  };
  const officialIdentityHeaders = new Set([reconciled.systemOrderNo, reconciled.sourceSubOrderNo]);
  for (const key of Object.keys(reconciled) as OutboundImportFieldKey[]) {
    if (key === 'systemOrderNo' || key === 'sourceSubOrderNo') continue;
    const selectedHeader = reconciled[key];
    if (!selectedHeader || !officialIdentityHeaders.has(selectedHeader)) continue;
    const replacement = detectedConfig.mapping[key];
    const usedElsewhere = Object.entries(reconciled).some(([candidateKey, candidateHeader]) => (
      candidateKey !== key && candidateHeader === replacement
    ));
    if (replacement && headers.includes(replacement) && !usedElsewhere) {
      reconciled[key] = replacement;
    }
  }
  return reconciled;
}

function isAmountHeader(header: string) {
  return /金额|实付|成交|支付金额|应收/i.test(header);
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
  const files = workbookMetadataFiles(bytes, options);
  return {
    sourceFilename,
    fingerprint: createHash('sha256').update(bytes).digest('hex'),
    sheets: worksheetNames(files).map((name) => {
      const rows = streamedWorksheetRows(bytes, files, name, 33, options.maxColumns);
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
            matchLevel: recommended ? 'recommended' as const : 'manual' as const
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
  const files = workbookMetadataFiles(bytes, options);
  const date1904 = workbookUsesDate1904(files);
  const sheetName = selection.sheetName || importSettings?.sheetName || '原档';
  let headerRow: { rowNo: number; cells: WorksheetCell[] } | undefined;
  streamWorksheetRows(bytes, files, sheetName, (row) => {
    const selected = selection.headerRow
      ? row.rowNo === selection.headerRow
      : row.cells.some((cell) => text(cell));
    if (!selected) return true;
    headerRow = row;
    return false;
  });
  if (!headerRow) {
    throw new Error(`XLSX 文件中的"${sheetName}"工作表为空`);
  }
  const selectedHeaderRow = headerRow;
  const headers = selectedHeaderRow.cells.map((cell) => text(cell));
  const detectedTemplate = templateForHeaders(headers);
  const explicitFields = selection.fields
    ? reconcileOutboundFieldMapping(headers, selection.fields)
    : undefined;
  if (explicitFields) {
    const required = ['systemOrderNo', 'sourceSubOrderNo', 'skuCode', 'quantity', 'shippedAt'] as const;
    const missing = required.filter((key) => !text(explicitFields[key]));
    if (missing.length > 0) {
      throw new Error(`XLSX 必填字段尚未映射：${missing.join('、')}`);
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
        requiredHeaders: [explicitFields.systemOrderNo, explicitFields.sourceSubOrderNo, explicitFields.skuCode, explicitFields.quantity, explicitFields.shippedAt]
      }
    : importSettings
    ? {
        type: importSettings.templateType,
        mapping: {
          ...(templateConfigs.find((candidate) => candidate.type === importSettings.templateType)?.mapping ?? {}),
          ...reconcileOutboundFieldMapping(headers, importSettings.fields)
        } as OutboundImportFieldMapping,
        requiredHeaders: [
          importSettings.fields.systemOrderNo,
          importSettings.fields.sourceSubOrderNo,
          importSettings.fields.skuCode,
          importSettings.fields.quantity,
          importSettings.fields.shippedAt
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

  const dataRows: StandardOutboundImportRow[] = [];
  const sourceHeaders = headers.map((header, index) => {
    const base = header || `未命名列 ${index + 1}`;
    const duplicateIndex = headers.slice(0, index + 1).filter((candidate) => candidate === header).length;
    return duplicateIndex > 1 ? `${base} (${duplicateIndex})` : base;
  });
  let afterHeader = false;
  streamWorksheetRows(bytes, files, sheetName, (row) => {
    if (!afterHeader) {
      afterHeader = row.rowNo === selectedHeaderRow.rowNo;
      return true;
    }
    dataRows.push({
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
      shippingDistrict: cellByHeader(row.cells, headerIndexes, template.mapping.shippingDistrict),
      sourceValues: Object.fromEntries(sourceHeaders.map((header, index) => [header, row.cells[index] ?? null]))
    });
    return true;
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
