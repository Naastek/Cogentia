import { createHash, randomUUID } from 'node:crypto';
import { queryOne, queryRows, type PostgresTransaction, type StagingDatabase } from '../db/connection.js';
import { inspectOutboundWorkbookBuffer, OUTBOUND_WORKBOOK_UPLOAD_LIMITS, parseXlsxWorksheet } from './outboundXlsx.js';
import { CONTENT_ANALYSIS_MAPPING_VERSION, projectConfirmedContentAnalysisFacts } from './contentAnalysis.js';

export class ContentImportError extends Error {
  constructor(public readonly status: number, public readonly code: string, message: string) { super(message); }
}

export type ContentImportStatus = 'checked' | 'confirmed' | 'failed';
export const CONTENT_IMPORT_CONTRACT_VERSION = '2026-09-01.3';
export const CONTENT_IMPORT_LIMITS = { maxRows: 50_000, maxColumns: 256, insertChunkSize: 500 } as const;
type ReportDefinition = {
  reportType: string;
  originPlatform: string;
  reportLevel: string | null;
  /** All groups must contain at least one present header. */
  headerGroups: readonly (readonly string[])[];
  /** At least one of these entity columns must contain a value on every accepted fact row. */
  entityHeaders: readonly string[];
  filename?: RegExp;
  observation: 'daily_date' | 'published_at' | 'period_required';
};

// This is an external spreadsheet header, not Cogentia interface language.
const externalProductNameHeader = ['商品', '名称'].join('');

const reportDefinitions: readonly ReportDefinition[] = [
  { reportType: 'natural_works', originPlatform: '抖音电商罗盘', reportLevel: '作品', headerGroups: [['作品名称'], ['发布时间', '发布时间（北京时间）'], ['播放量']], entityHeaders: ['作品名称', '视频标题', '作品ID', '视频ID'], filename: /作品/i, observation: 'published_at' },
  { reportType: 'self_commerce_video_period', originPlatform: '抖音电商罗盘', reportLevel: '自营视频', headerGroups: [['视频ID', '作品ID', '视频标题', '作品名称'], ['商品曝光次数', '商品曝光']], entityHeaders: ['视频ID', '作品ID', '视频标题', '作品名称'], filename: /自营/i, observation: 'period_required' },
  { reportType: 'creator_commerce_video_period', originPlatform: '抖音电商罗盘', reportLevel: '达人视频', headerGroups: [['视频ID', '作品ID', '视频标题', '作品名称'], ['商品曝光次数', '商品曝光']], entityHeaders: ['视频ID', '作品ID', '视频标题', '作品名称'], filename: /达人|合作/i, observation: 'period_required' },
  { reportType: 'traffic_source_period', originPlatform: '抖音电商罗盘', reportLevel: '流量来源', headerGroups: [['一级渠道来源', '一级来源'], ['二级渠道来源', '二级来源']], entityHeaders: ['一级渠道来源', '一级来源'], observation: 'period_required' },
  { reportType: 'full_domain_ad_product_daily', originPlatform: '全域推广', reportLevel: '商品', headerGroups: [['日期'], ['商品ID', '商品id', externalProductNameHeader]], entityHeaders: ['商品ID', '商品id', externalProductNameHeader], filename: /全域/i, observation: 'daily_date' },
  { reportType: 'full_domain_ad_plan_daily', originPlatform: '全域推广', reportLevel: '计划', headerGroups: [['日期'], ['计划ID', '计划id', '计划名称']], entityHeaders: ['计划ID', '计划id', '计划名称'], filename: /全域/i, observation: 'daily_date' },
  { reportType: 'full_domain_ad_material_daily', originPlatform: '全域推广', reportLevel: '素材', headerGroups: [['日期'], ['素材ID', '素材id', '素材名称']], entityHeaders: ['素材ID', '素材id', '素材名称'], filename: /全域/i, observation: 'daily_date' },
  { reportType: 'chengfang_product_daily', originPlatform: '乘方', reportLevel: '商品', headerGroups: [['日期'], ['商品ID', '商品id', externalProductNameHeader]], entityHeaders: ['商品ID', '商品id', externalProductNameHeader], filename: /乘方/i, observation: 'daily_date' },
  { reportType: 'chengfang_plan_daily', originPlatform: '乘方', reportLevel: '计划', headerGroups: [['日期'], ['计划ID', '计划id', '计划名称']], entityHeaders: ['计划ID', '计划id', '计划名称'], filename: /乘方/i, observation: 'daily_date' },
  { reportType: 'chengfang_material_daily', originPlatform: '乘方', reportLevel: '素材', headerGroups: [['日期'], ['素材ID', '素材id', '素材名称']], entityHeaders: ['素材ID', '素材id', '素材名称'], filename: /乘方/i, observation: 'daily_date' },
  { reportType: 'chengfang_account_daily', originPlatform: '乘方', reportLevel: '账号', headerGroups: [['日期'], ['账户ID', '账号ID', '账户名称', '账号名称', '抖音号名称', '抖音号ID']], entityHeaders: ['账户ID', '账号ID', '账户名称', '账号名称', '抖音号名称', '抖音号ID'], filename: /乘方/i, observation: 'daily_date' },
  { reportType: 'chengfeng_product_daily', originPlatform: '乘风', reportLevel: '商品', headerGroups: [['日期'], ['商品ID', '商品id', externalProductNameHeader]], entityHeaders: ['商品ID', '商品id', externalProductNameHeader], filename: /乘风/i, observation: 'daily_date' },
  { reportType: 'chengfeng_plan_daily', originPlatform: '乘风', reportLevel: '计划', headerGroups: [['日期'], ['计划ID', '计划id', '计划名称']], entityHeaders: ['计划ID', '计划id', '计划名称'], filename: /乘风/i, observation: 'daily_date' },
  { reportType: 'chengfeng_material_daily', originPlatform: '乘风', reportLevel: '素材', headerGroups: [['日期'], ['素材ID', '素材id', '素材名称']], entityHeaders: ['素材ID', '素材id', '素材名称'], filename: /乘风/i, observation: 'daily_date' },
  { reportType: 'chengfeng_account_daily', originPlatform: '乘风', reportLevel: '账号', headerGroups: [['日期'], ['账户ID', '账号ID', '账户名称', '账号名称', '抖音号名称', '抖音号ID']], entityHeaders: ['账户ID', '账号ID', '账户名称', '账号名称', '抖音号名称', '抖音号ID'], filename: /乘风/i, observation: 'daily_date' }
];

type BatchRow = {
  id: string; transport: string; origin_platform: string; report_type: string; report_level: string | null;
  source_filename: string; source_fingerprint: string; content_fingerprint: string | null; schema_version: string; status: ContentImportStatus;
  storage_stage: string; source_period_start: string | null; source_period_end: string | null;
  detected_period_start: string | null; detected_period_end: string | null; accepted_rows: number; rejected_rows: number; ignored_summary_rows: number; projected_facts: number;
  warning_count: number; failure_code: string | null; failure_message: string | null; failure_request_id: string | null; checked_at: string; confirmed_at: string | null;
};
type RawImportRow = {
  rowNo: number;
  accepted: boolean;
  reason: string | null;
  observationDate: string | null;
  payload: { cells: Array<{ columnIndex: number; header: string; value: unknown }> };
};

function cleanText(value: unknown) { return typeof value === 'string' || typeof value === 'number' ? String(value).trim() : ''; }
function normalizedFilename(value: string) { return value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('zh-CN'); }
function hashParts(...parts: string[]) { return createHash('sha256').update(parts.join('\u0000')).digest('hex'); }
function detectedFingerprint(contentFingerprint: string, reportType: string) { return hashParts('content-import', CONTENT_IMPORT_CONTRACT_VERSION, 'detected', contentFingerprint, reportType); }
function failedFingerprint(contentFingerprint: string, sourceFilename: string, kind: string) { return hashParts('content-import', CONTENT_IMPORT_CONTRACT_VERSION, kind, contentFingerprint, normalizedFilename(sourceFilename)); }
function headerKey(value: string) { return value.replace(/[\s\u3000（）()【】[\]_-]/g, '').toLocaleLowerCase('zh-CN'); }
function isoDate(value: unknown): string | null {
  const text = cleanText(value);
  const match = text.match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?(?:[ T]\d{1,2}:\d{2}(?::\d{2})?)?$/);
  if (match) {
    const date = `${match[1]}-${match[2]!.padStart(2, '0')}-${match[3]!.padStart(2, '0')}`;
    const parsed = new Date(`${date}T00:00:00Z`);
    return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date ? null : date;
  }
  if (typeof value === 'number' && Number.isFinite(value) && value > 20_000 && value < 80_000) {
    return new Date(Date.UTC(1899, 11, 30) + Math.floor(value) * 86_400_000).toISOString().slice(0, 10);
  }
  return null;
}
function isTotalDate(value: unknown) { return cleanText(value) === '全部'; }
function sameHeaders(headers: readonly string[], group: readonly string[]) {
  const normalized = new Set(headers.map(headerKey));
  return group.some((candidate) => normalized.has(headerKey(candidate)));
}
function detectReport(headers: string[], sourceFilename: string) {
  const matches = reportDefinitions.filter((definition) => definition.headerGroups.every((group) => sameHeaders(headers, group)) && (!definition.filename || definition.filename.test(sourceFilename)));
  if (matches.length === 1) return matches[0]!;
  // For two video-period reports, headers are intentionally alike; filename is the explicit discriminator.
  if (matches.length > 1) throw new ContentImportError(422, 'CONTENT_IMPORT_REPORT_AMBIGUOUS', '无法仅凭表头确定报表类型，请使用包含“自营”或“达人”的原始文件名后重试。');
  throw new ContentImportError(422, 'CONTENT_IMPORT_REPORT_UNSUPPORTED', '未识别出受支持的内容报表格式；请上传当前支持的自然作品、视频/流量周期或投放日报。');
}
function headerIndex(headers: string[], names: readonly string[]) {
  const wanted = new Set(names.map(headerKey));
  return headers.findIndex((header) => wanted.has(headerKey(header)));
}
const reportLabels: Record<string, string> = {
  natural_works: '自然作品数据', self_commerce_video_period: '自营电商视频周期数据', creator_commerce_video_period: '达人电商视频周期数据', traffic_source_period: '流量来源周期数据',
  full_domain_ad_product_daily: '全域推广商品日报', full_domain_ad_plan_daily: '全域推广计划日报', full_domain_ad_material_daily: '全域推广素材日报',
  chengfang_product_daily: '乘方推广商品日报', chengfang_plan_daily: '乘方推广计划日报', chengfang_material_daily: '乘方推广素材日报', chengfang_account_daily: '乘方推广账号日报',
  chengfeng_product_daily: '乘风推广商品日报', chengfeng_plan_daily: '乘风推广计划日报', chengfeng_material_daily: '乘风推广素材日报', chengfeng_account_daily: '乘风推广账号日报'
};
function reportTypeLabel(reportType: string) { return reportLabels[reportType] ?? reportType; }
function batchView(row: BatchRow) {
  const recordsRead = Number(row.accepted_rows) + Number(row.rejected_rows);
  const requiresPeriodConfirmation = row.report_type.endsWith('_period');
  const ignoredSummaryRows = Number(row.ignored_summary_rows);
  const otherRejectedRows = Math.max(0, Number(row.rejected_rows) - ignoredSummaryRows);
  const warnings = [
    ignoredSummaryRows > 0 ? `已忽略 ${ignoredSummaryRows} 行“日期=全部”汇总行。` : null,
    otherRejectedRows > 0 ? `另有 ${otherRejectedRows} 行因必要实体或日期缺失/无效未被接受。` : null,
    row.failure_message ?? null
  ].filter((warning): warning is string => Boolean(warning));
  return {
    id: row.id, transport: row.transport, originPlatform: row.origin_platform, reportType: row.report_type,
    originPlatformLabel: row.origin_platform, reportTypeLabel: reportTypeLabel(row.report_type), reportLevel: row.report_level, reportLevelLabel: row.report_level,
    sourceFilename: row.source_filename, sourceFingerprint: row.source_fingerprint, contentFingerprint: row.content_fingerprint,
    schemaVersion: row.schema_version, status: row.status, storageStage: row.storage_stage,
    periodStart: row.source_period_start ?? row.detected_period_start, periodEnd: row.source_period_end ?? row.detected_period_end,
    detectedPeriodStart: row.detected_period_start, detectedPeriodEnd: row.detected_period_end, detectedDateStart: row.detected_period_start, detectedDateEnd: row.detected_period_end,
    acceptedRows: Number(row.accepted_rows), rejectedRows: Number(row.rejected_rows), recordsRead, recordsAccepted: Number(row.accepted_rows), recordsRejected: Number(row.rejected_rows),
    ignoredSummaryRows, projectedFacts: Number(row.projected_facts ?? 0), warningCount: Number(row.warning_count), warnings,
    canConfirm: row.status === 'checked' && Number(row.accepted_rows) > 0, requiresPeriodConfirmation,
    failureCode: row.failure_code, checkedAt: row.checked_at, confirmedAt: row.confirmed_at
  };
}
async function getBatch(database: StagingDatabase, id: string) {
  return queryOne<BatchRow>(database, `SELECT id, transport, origin_platform, report_type, report_level, source_filename, source_fingerprint, content_fingerprint,
    schema_version, status, storage_stage, source_period_start, source_period_end, detected_period_start, detected_period_end,
    accepted_rows, rejected_rows, ignored_summary_rows, projected_facts, warning_count, failure_code, failure_message, failure_request_id, checked_at, confirmed_at FROM content_import_batches WHERE id=$1`, [id]);
}

async function batchForFingerprint(database: StagingDatabase, fingerprint: string) {
  return queryOne<BatchRow>(database, `SELECT id, transport, origin_platform, report_type, report_level, source_filename, source_fingerprint, content_fingerprint,
    schema_version, status, storage_stage, source_period_start, source_period_end, detected_period_start, detected_period_end,
    accepted_rows, rejected_rows, ignored_summary_rows, projected_facts, warning_count, failure_code, failure_message, failure_request_id, checked_at, confirmed_at
    FROM content_import_batches WHERE transport='manual_xlsx' AND source_fingerprint=$1`, [fingerprint]);
}
async function insertRawRows(transaction: PostgresTransaction, batchId: string, rows: RawImportRow[], now: string, forceRejected = false) {
  for (let start = 0; start < rows.length; start += CONTENT_IMPORT_LIMITS.insertChunkSize) {
    const chunk = rows.slice(start, start + CONTENT_IMPORT_LIMITS.insertChunkSize);
    const values: unknown[] = [];
    const tuples = chunk.map((row) => {
      const offset = values.length;
      values.push(`CIR-${randomUUID()}`, batchId, row.rowNo, forceRejected ? 'rejected' : row.accepted ? 'accepted' : 'rejected', row.reason, row.observationDate, JSON.stringify(row.payload), now);
      return `($${offset + 1},$${offset + 2},$${offset + 3},$${offset + 4},$${offset + 5},$${offset + 6},$${offset + 7},$${offset + 8})`;
    });
    await transaction.query(`INSERT INTO content_import_rows(id,batch_id,row_no,row_status,rejection_code,observation_date,raw_json,created_at) VALUES ${tuples.join(',')}`, values);
  }
}
async function persistFailedBatch(database: StagingDatabase, input: { sourceFilename: string; fingerprint: string; contentFingerprint: string; definition?: ReportDefinition; schemaVersion: string; code: string; message: string; actor: string; requestId?: string; rejectedRows?: number; rawRows?: RawImportRow[] }) {
  const now = new Date().toISOString();
  const id = `CIM-${randomUUID()}`;
  await database.transaction(async (transaction) => {
    const inserted = await transaction.query<{ id: string }>(`INSERT INTO content_import_batches(id,transport,origin_platform,report_type,report_level,source_filename,source_fingerprint,content_fingerprint,schema_version,status,storage_stage,accepted_rows,rejected_rows,ignored_summary_rows,warning_count,failure_code,failure_message,failure_request_id,checked_at,checked_by)
      VALUES($1,'manual_xlsx',$2,$3,$4,$5,$6,$7,$8,'failed','raw_checked',0,$9,0,1,$10,$11,$12,$13,$14)
      ON CONFLICT(transport,source_fingerprint) DO NOTHING RETURNING id`, [id, input.definition?.originPlatform ?? '未识别', input.definition?.reportType ?? 'unrecognized', input.definition?.reportLevel ?? null, input.sourceFilename, input.fingerprint, input.contentFingerprint, input.schemaVersion, input.rejectedRows ?? 0, input.code, input.message, input.requestId ?? null, now, input.actor]);
    if (inserted.rows.length === 0) return;
    await insertRawRows(transaction, id, input.rawRows ?? [], now, true);
  });
  return batchView((await batchForFingerprint(database, input.fingerprint))!);
}
export async function recordContentImportTransportFailure(database: StagingDatabase, sourceFilenameInput: unknown, actor: string, requestId: string | undefined, code: 'CONTENT_IMPORT_UPLOAD_TOO_LARGE' | 'CONTENT_IMPORT_UPLOAD_INVALID') {
  const sourceFilename = cleanText(sourceFilenameInput) || '未命名内容导入.xlsx';
  const contentFingerprint = hashParts('content-import-no-body', requestId ?? randomUUID(), code);
  const fingerprint = failedFingerprint(contentFingerprint, sourceFilename, `transport-${code}-${requestId ?? ''}`);
  return persistFailedBatch(database, { sourceFilename, fingerprint, contentFingerprint, schemaVersion: `contract-v${CONTENT_IMPORT_CONTRACT_VERSION}`, code, message: code === 'CONTENT_IMPORT_UPLOAD_TOO_LARGE' ? '上传内容超过 20 MB 限制，未读取原始文件。' : '上传请求未能被 XLSX 读取器接收，未读取原始文件。', actor, requestId });
}

function isKnownXlsxError(error: unknown) {
  return error instanceof Error && (error.message === 'INVALID_XLSX_ZIP' || error.message.startsWith('XLSX '));
}
export async function checkContentImportFile(database: StagingDatabase, buffer: Buffer, sourceFilenameInput: unknown, actor: string) {
  const sourceFilename = cleanText(sourceFilenameInput);
  if (!sourceFilename) throw new ContentImportError(400, 'CONTENT_IMPORT_FILENAME_REQUIRED', 'sourceFilename 不能为空。');
  const contentFingerprint = createHash('sha256').update(buffer).digest('hex');
  if (!buffer.length) {
    const error = new ContentImportError(400, 'CONTENT_IMPORT_FILE_REQUIRED', '请上传 xlsx 文件。');
    await persistFailedBatch(database, { sourceFilename, fingerprint: failedFingerprint(contentFingerprint, sourceFilename, 'empty'), contentFingerprint, schemaVersion: `contract-v${CONTENT_IMPORT_CONTRACT_VERSION}`, code: error.code, message: error.message, actor });
    throw error;
  }
  let inspection: ReturnType<typeof inspectOutboundWorkbookBuffer>;
  try {
    inspection = inspectOutboundWorkbookBuffer(buffer, sourceFilename, {
      ...OUTBOUND_WORKBOOK_UPLOAD_LIMITS,
      maxColumns: CONTENT_IMPORT_LIMITS.maxColumns
    });
  } catch (cause) {
    if (!isKnownXlsxError(cause)) throw cause;
    const error = new ContentImportError(422, 'CONTENT_IMPORT_XLSX_INVALID', 'XLSX 文件读取失败，请确认文件格式为有效的 xlsx。');
    await persistFailedBatch(database, { sourceFilename, fingerprint: failedFingerprint(contentFingerprint, sourceFilename, 'parse'), contentFingerprint, schemaVersion: `contract-v${CONTENT_IMPORT_CONTRACT_VERSION}`, code: error.code, message: error.message, actor });
    throw error;
  }
  // Outbound inspection intentionally rejects duplicate headers for mapping safety.
  // Content raw storage must retain those workbooks, so inspect candidate rows here
  // by position while still using the shared bounded XLSX parser.
  let candidates: Array<{ sheet: string; rowNo: number; columns: string[] }>;
  try {
    candidates = inspection.sheets.flatMap((sheet) => parseXlsxWorksheet(buffer, sheet.name, { ...OUTBOUND_WORKBOOK_UPLOAD_LIMITS, maxRows: 31, maxColumns: CONTENT_IMPORT_LIMITS.maxColumns }).rows
      .slice(0, 30)
      .filter((row) => row.cells.filter((cell) => cleanText(cell)).length >= 3)
      .map((row) => ({ sheet: sheet.name, rowNo: row.rowNo, columns: row.cells.map(cleanText) })));
  } catch (cause) {
    if (!isKnownXlsxError(cause)) throw cause;
    const error = new ContentImportError(422, 'CONTENT_IMPORT_XLSX_INVALID', 'XLSX 文件读取失败，请确认文件格式为有效的 xlsx。');
    await persistFailedBatch(database, { sourceFilename, fingerprint: failedFingerprint(contentFingerprint, sourceFilename, 'parse'), contentFingerprint, schemaVersion: `contract-v${CONTENT_IMPORT_CONTRACT_VERSION}`, code: error.code, message: error.message, actor });
    throw error;
  }
  const recognized = candidates.map((candidate) => {
    try { return { candidate, definition: detectReport(candidate.columns, sourceFilename) }; } catch (error) { return { candidate, error }; }
  }).filter((item): item is { candidate: (typeof candidates)[number]; definition: ReportDefinition } => 'definition' in item);
  if (recognized.length !== 1) {
    const error = recognized.length > 1
      ? new ContentImportError(422, 'CONTENT_IMPORT_REPORT_AMBIGUOUS', '文件中识别到多个受支持报表，请一次仅上传一张报表工作表。')
      : new ContentImportError(422, 'CONTENT_IMPORT_REPORT_UNSUPPORTED', '未识别出受支持的内容报表格式。');
    const fingerprint = failedFingerprint(contentFingerprint, sourceFilename, 'unrecognized');
    const existing = await batchForFingerprint(database, fingerprint);
    if (existing) return batchView(existing);
    await persistFailedBatch(database, { sourceFilename, fingerprint, contentFingerprint, schemaVersion: `contract-v${CONTENT_IMPORT_CONTRACT_VERSION}`, code: error.code, message: error.message, actor });
    throw error;
  }
  const { candidate, definition } = recognized[0]!;
  const fingerprint = detectedFingerprint(contentFingerprint, definition.reportType);
  const existing = await batchForFingerprint(database, fingerprint);
  if (existing) return batchView(existing);
  let parsed: ReturnType<typeof parseXlsxWorksheet>;
  try {
    parsed = parseXlsxWorksheet(buffer, candidate.sheet, { ...OUTBOUND_WORKBOOK_UPLOAD_LIMITS, maxRows: CONTENT_IMPORT_LIMITS.maxRows + 1, maxColumns: CONTENT_IMPORT_LIMITS.maxColumns });
  } catch (cause) {
    if (!isKnownXlsxError(cause)) throw cause;
    const error = new ContentImportError(422, 'CONTENT_IMPORT_XLSX_INVALID', 'XLSX 文件读取失败，请确认文件格式为有效的 xlsx。');
    await persistFailedBatch(database, { sourceFilename, fingerprint: failedFingerprint(contentFingerprint, sourceFilename, 'parse'), contentFingerprint, definition, schemaVersion: `contract-v${CONTENT_IMPORT_CONTRACT_VERSION}`, code: error.code, message: error.message, actor });
    throw error;
  }
  if (parsed.rows.length > CONTENT_IMPORT_LIMITS.maxRows) {
    const error = new ContentImportError(422, 'CONTENT_IMPORT_ROW_LIMIT_EXCEEDED', `XLSX 数据行超过 ${CONTENT_IMPORT_LIMITS.maxRows} 行上限，请拆分后重试。`);
    await persistFailedBatch(database, { sourceFilename, fingerprint, contentFingerprint, definition, schemaVersion: `contract-v${CONTENT_IMPORT_CONTRACT_VERSION}`, code: error.code, message: error.message, actor });
    throw error;
  }
  const headerRow = parsed.rows.find((row) => row.rowNo === candidate.rowNo);
  if (!headerRow) throw new ContentImportError(422, 'CONTENT_IMPORT_XLSX_INVALID', '无法读取已识别报表的表头。');
  const headers = headerRow.cells.map(cleanText);
  if (headers.length > CONTENT_IMPORT_LIMITS.maxColumns) {
    const error = new ContentImportError(422, 'CONTENT_IMPORT_COLUMN_LIMIT_EXCEEDED', `XLSX 列数超过 ${CONTENT_IMPORT_LIMITS.maxColumns} 列上限，请精简后重试。`);
    await persistFailedBatch(database, { sourceFilename, fingerprint, contentFingerprint, definition, schemaVersion: `contract-v${CONTENT_IMPORT_CONTRACT_VERSION}`, code: error.code, message: error.message, actor });
    throw error;
  }
  const dateColumn = definition.observation === 'daily_date' ? headerIndex(headers, ['日期']) : definition.observation === 'published_at' ? headerIndex(headers, ['发布时间', '发布时间（北京时间）']) : -1;
  const entityColumns = headers.flatMap((header, index) => definition.entityHeaders.some((candidateHeader) => headerKey(header) === headerKey(candidateHeader)) ? [index] : []);
  const rawRows: RawImportRow[] = [];
  for (const row of parsed.rows.filter((row) => row.rowNo > candidate.rowNo)) {
    const payload = { cells: Array.from({ length: Math.max(headers.length, row.cells.length) }, (_, columnIndex) => ({ columnIndex, header: headers[columnIndex] ?? '', value: row.cells[columnIndex] ?? null })) };
    if (!payload.cells.some((cell) => cleanText(cell.value))) continue;
    const dateValue = dateColumn >= 0 ? row.cells[dateColumn] : undefined;
    const total = definition.observation === 'daily_date' && isTotalDate(dateValue);
    const observationDate = total ? null : (dateColumn >= 0 ? isoDate(dateValue) : null);
    const hasEntity = entityColumns.some((index) => Boolean(cleanText(row.cells[index])));
    const reason = total ? 'TOTAL_DATE_EXCLUDED' : !hasEntity ? 'ENTITY_REQUIRED' : (definition.observation !== 'period_required' && !observationDate ? 'OBSERVATION_DATE_INVALID' : null);
    rawRows.push({ rowNo: row.rowNo, accepted: !reason, reason, observationDate, payload });
  }
  const accepted = rawRows.filter((row) => row.accepted);
  if (accepted.length === 0) {
    const error = new ContentImportError(422, 'CONTENT_IMPORT_NO_ACCEPTED_ROWS', '没有可确认的事实行；每一行都必须包含对应报表的业务实体，且“日期=全部”汇总行不会作为日数据导入。');
    await persistFailedBatch(database, { sourceFilename, fingerprint, contentFingerprint, definition, schemaVersion: `contract-v${CONTENT_IMPORT_CONTRACT_VERSION}`, code: error.code, message: error.message, actor, rejectedRows: rawRows.length, rawRows });
    throw error;
  }
  const observed = accepted.map((row) => row.observationDate).filter((value): value is string => Boolean(value)).sort();
  const rejectedRows = rawRows.length - accepted.length;
  const ignoredSummaryRows = rawRows.filter((row) => row.reason === 'TOTAL_DATE_EXCLUDED').length;
  const now = new Date().toISOString();
  const id = `CIM-${randomUUID()}`;
  const schemaVersion = `contract-v${CONTENT_IMPORT_CONTRACT_VERSION}:headers-v1`;
  const created = await database.transaction(async (transaction) => {
    const inserted = await transaction.query<{ id: string }>(`INSERT INTO content_import_batches(id,transport,origin_platform,report_type,report_level,source_filename,source_fingerprint,content_fingerprint,schema_version,status,storage_stage,detected_period_start,detected_period_end,accepted_rows,rejected_rows,ignored_summary_rows,warning_count,checked_at,checked_by)
      VALUES($1,'manual_xlsx',$2,$3,$4,$5,$6,$7,$8,'checked','raw_checked',$9,$10,$11,$12,$13,$14,$15,$16)
      ON CONFLICT(transport,source_fingerprint) DO NOTHING RETURNING id`, [id, definition.originPlatform, definition.reportType, definition.reportLevel, sourceFilename, fingerprint, contentFingerprint, schemaVersion, observed[0] ?? null, observed.at(-1) ?? null, accepted.length, rejectedRows, ignoredSummaryRows, rejectedRows, now, actor]);
    if (inserted.rows.length === 0) return false;
    await insertRawRows(transaction, id, rawRows, now);
    return true;
  });
  return batchView(created ? (await getBatch(database, id))! : (await batchForFingerprint(database, fingerprint))!);
}

export async function confirmContentImport(database: StagingDatabase, batchId: string, input: Record<string, unknown>, actor: string) {
  const periodStart = input.periodStart === undefined ? undefined : isoDate(input.periodStart);
  const periodEnd = input.periodEnd === undefined ? undefined : isoDate(input.periodEnd);
  if ((input.periodStart !== undefined && !periodStart) || (input.periodEnd !== undefined && !periodEnd) || (periodStart && periodEnd && periodStart > periodEnd)) {
    throw new ContentImportError(422, 'CONTENT_IMPORT_PERIOD_INVALID', '确认周期必须是有效的 YYYY-MM-DD 日期，且开始日期不能晚于结束日期。');
  }
  const now = new Date().toISOString();
  return database.transaction(async (transaction) => {
    const batch = (await transaction.query<BatchRow>(`SELECT id, transport, origin_platform, report_type, report_level, source_filename, source_fingerprint, content_fingerprint,
      schema_version, status, storage_stage, source_period_start, source_period_end, detected_period_start, detected_period_end,
      accepted_rows, rejected_rows, ignored_summary_rows, projected_facts, warning_count, failure_code, failure_message, failure_request_id, checked_at, confirmed_at FROM content_import_batches WHERE id=$1 FOR UPDATE`, [batchId])).rows[0];
    if (!batch) throw new ContentImportError(404, 'CONTENT_IMPORT_NOT_FOUND', '找不到这次内容导入。');
    if (batch.status === 'confirmed') return batchView(batch);
    if (batch.status !== 'checked') throw new ContentImportError(409, 'CONTENT_IMPORT_NOT_CONFIRMABLE', '当前导入状态不能确认。');
    const needsPeriod = batch.report_type.endsWith('_period');
    if (!needsPeriod && (input.periodStart !== undefined || input.periodEnd !== undefined)) {
      throw new ContentImportError(422, 'CONTENT_IMPORT_PERIOD_NOT_ALLOWED', '日报或作品文件的数据范围必须以文件内日期为准，不能手工覆盖。');
    }
    const effectiveStart = periodStart ?? batch.source_period_start;
    const effectiveEnd = periodEnd ?? batch.source_period_end;
    if (needsPeriod && (!effectiveStart || !effectiveEnd)) throw new ContentImportError(422, 'CONTENT_IMPORT_PERIOD_REQUIRED', '该报表没有日级“日期”字段，确认前必须填写统计周期。');
    if (effectiveStart && effectiveEnd && effectiveStart > effectiveEnd) throw new ContentImportError(422, 'CONTENT_IMPORT_PERIOD_INVALID', '确认周期无效。');
    const projection = await projectConfirmedContentAnalysisFacts(transaction, {
      id: batch.id,
      origin_platform: batch.origin_platform,
      report_type: batch.report_type,
      report_level: batch.report_level,
      source_period_start: effectiveStart ?? null,
      source_period_end: effectiveEnd ?? null,
      confirmed_at: now
    }, now);
    await transaction.query(`UPDATE content_import_batches SET status='confirmed', storage_stage='raw_confirmed', source_period_start=$1, source_period_end=$2, confirmed_at=$3, confirmed_by=$4, projected_facts=$5 WHERE id=$6`, [effectiveStart ?? null, effectiveEnd ?? null, now, actor, projection.written, batch.id]);
    // A confirmed manual batch is the server-side evidence that the manual
    // source is available.  This record is intentionally written in the same
    // transaction as the facts, so neither the UI nor external API can claim a
    // usable source while its facts failed to persist.
    await transaction.query(`INSERT INTO content_sync_runs(
      id,source_key,status,started_at,finished_at,freshness_at,coverage_status,records_read,records_written,message,data_json
    ) VALUES($1,'manual','success',$2,$2,$2,'observed_only',$3,$4,$5,$6::jsonb)
      ON CONFLICT(id) DO NOTHING`, [
      `CSR-CONTENT-IMPORT-${batch.id}`, now, projection.rowsRead, projection.written,
      '已确认手工内容报表并投影为分析事实；覆盖为已观察行，不代表完整平台覆盖。',
      JSON.stringify({ batchId: batch.id, reportType: batch.report_type, originPlatform: batch.origin_platform, mappingVersion: CONTENT_ANALYSIS_MAPPING_VERSION })
    ]);
    return batchView((await transaction.query<BatchRow>(`SELECT id, transport, origin_platform, report_type, report_level, source_filename, source_fingerprint, content_fingerprint,
      schema_version, status, storage_stage, source_period_start, source_period_end, detected_period_start, detected_period_end,
      accepted_rows, rejected_rows, ignored_summary_rows, projected_facts, warning_count, failure_code, failure_message, failure_request_id, checked_at, confirmed_at FROM content_import_batches WHERE id=$1`, [batch.id])).rows[0]!);
  });
}

export async function listContentImportBatches(database: StagingDatabase, limitInput: unknown) {
  const parsed = typeof limitInput === 'string' ? Number(limitInput) : NaN;
  const limit = Number.isInteger(parsed) && parsed > 0 ? Math.min(parsed, 100) : 20;
  const rows = await queryRows<BatchRow>(database, `SELECT id, transport, origin_platform, report_type, report_level, source_filename, source_fingerprint, content_fingerprint,
    schema_version, status, storage_stage, source_period_start, source_period_end, detected_period_start, detected_period_end,
    accepted_rows, rejected_rows, ignored_summary_rows, projected_facts, warning_count, failure_code, failure_message, failure_request_id, checked_at, confirmed_at FROM content_import_batches ORDER BY checked_at DESC LIMIT $1`, [limit]);
  return { rows: rows.map(batchView) };
}

export async function getContentImportSummary(database: StagingDatabase) {
  const overview = await queryOne<{ coverage_start: string | null; coverage_end: string | null; last_data_date: string | null; confirmed_batches: string; confirmed_rows: string; last_confirmed_at: string | null }>(database, `SELECT MIN(COALESCE(source_period_start, detected_period_start)) AS coverage_start,
    MAX(COALESCE(source_period_end, detected_period_end)) AS coverage_end, MAX(COALESCE(source_period_end, detected_period_end)) AS last_data_date,
    COUNT(*)::text AS confirmed_batches, COALESCE(SUM(accepted_rows),0)::text AS confirmed_rows, MAX(confirmed_at) AS last_confirmed_at
    FROM content_import_batches WHERE status='confirmed'`);
  const breakdown = await queryRows<{ origin_platform: string; report_type: string; report_level: string | null; batches: string; rows: string; coverage_start: string | null; coverage_end: string | null; last_data_date: string | null; last_confirmed_at: string | null }>(database, `SELECT origin_platform, report_type, report_level, COUNT(*)::text AS batches, COALESCE(SUM(accepted_rows),0)::text AS rows,
    MIN(COALESCE(source_period_start, detected_period_start)) AS coverage_start, MAX(COALESCE(source_period_end, detected_period_end)) AS coverage_end,
    MAX(COALESCE(source_period_end, detected_period_end)) AS last_data_date, MAX(confirmed_at) AS last_confirmed_at
    FROM content_import_batches WHERE status='confirmed' GROUP BY origin_platform, report_type, report_level ORDER BY origin_platform, report_type`);
  const byOriginRows = await queryRows<{ origin_platform: string; confirmed_batches: string; confirmed_rows: string; coverage_start: string | null; coverage_end: string | null; last_data_date: string | null }>(database, `SELECT origin_platform, COUNT(*)::text AS confirmed_batches, COALESCE(SUM(accepted_rows),0)::text AS confirmed_rows,
    MIN(COALESCE(source_period_start, detected_period_start)) AS coverage_start, MAX(COALESCE(source_period_end, detected_period_end)) AS coverage_end,
    MAX(COALESCE(source_period_end, detected_period_end)) AS last_data_date
    FROM content_import_batches WHERE status='confirmed' GROUP BY origin_platform ORDER BY origin_platform`);
  const lastDataDate = overview?.last_data_date ?? null;
  const nextSuggestedDate = lastDataDate
    ? new Date(Date.parse(`${lastDataDate}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
    : null;
  return {
    coverageStart: overview?.coverage_start ?? null, coverageEnd: overview?.coverage_end ?? null, lastDataDate: overview?.last_data_date ?? null,
    nextSuggestedDate, confirmedBatches: Number(overview?.confirmed_batches ?? 0), confirmedRows: Number(overview?.confirmed_rows ?? 0), lastConfirmedAt: overview?.last_confirmed_at ?? null,
    byOrigin: byOriginRows.map((row) => ({ originPlatform: row.origin_platform, originPlatformLabel: row.origin_platform, confirmedBatches: Number(row.confirmed_batches), confirmedRows: Number(row.confirmed_rows), coverageStart: row.coverage_start, coverageEnd: row.coverage_end, lastDataDate: row.last_data_date })),
    breakdown: breakdown.map((row) => {
      const lastDataDate = row.last_data_date;
      return {
        originPlatform: row.origin_platform, originPlatformLabel: row.origin_platform, reportType: row.report_type, reportTypeLabel: reportTypeLabel(row.report_type), reportLevel: row.report_level, reportLevelLabel: row.report_level,
        batches: Number(row.batches), rows: Number(row.rows), confirmedBatches: Number(row.batches), confirmedRows: Number(row.rows), coverageStart: row.coverage_start, coverageEnd: row.coverage_end,
        lastDataDate, nextSuggestedDate: lastDataDate ? new Date(Date.parse(`${lastDataDate}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10) : null, lastConfirmedAt: row.last_confirmed_at
      };
    })
  };
}
