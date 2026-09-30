import { randomUUID } from 'node:crypto';
import { insertAuditLog } from '../audit/requestAuditContext.js';
import { acquireAdvisoryTransactionLocks, type StagingDatabase } from '../db/connection.js';
import { inspectOutboundWorkbookBuffer, OUTBOUND_WORKBOOK_UPLOAD_LIMITS, parseXlsxWorksheet } from './outboundXlsx.js';
import { assertSettlementMonthOpenForWrite, isSettlementMonthLocked, WorkflowError } from './trialWorkflows.js';

const AMOUNT_SCALE = 6;
const AMOUNT_FACTOR = 1_000_000n;
const QUANTITY_COLUMN_INDEX = 7;
const AMOUNT_COLUMN_INDEX = 9;
// Real销量导出模板（如君权/秉宏系列）在 J 列（金额）之后还带有仓库、快递、收款状态等尾列，
// 实测可延伸到 Z 列（index 25）。留出余量，同时仍对超宽/畸形表格设防。
const MAX_WORKSHEET_COLUMNS = 64;
const MAX_FEE_LABEL_LENGTH = 80;
const MAX_FEE_NOTE_LENGTH = 200;
const MAX_FEES_PER_PERSON = 40;

export type SalesMonthlyStatsFeeDirection = 'add' | 'subtract';

export interface SalesMonthlyStatsSheet {
  sheetName: string;
  lastRowNo: number;
  quantity: string;
  amount: string;
}

export interface SalesMonthlyStatsSkippedSheet {
  sheetName: string;
  reason: string;
}

export interface SalesMonthlyStatsFeeAttachment {
  id: string;
  name: string;
  url: string;
}

export interface SalesMonthlyStatsFee {
  id: string;
  label: string;
  amount: string;
  direction: SalesMonthlyStatsFeeDirection;
  note: string;
  sortOrder: number;
  attachments: SalesMonthlyStatsFeeAttachment[];
}

export interface SalesMonthlyStatsFeeInput {
  label: unknown;
  amount: unknown;
  direction: unknown;
  note?: unknown;
  attachments?: unknown;
}

export interface SalesMonthlyStatsPerson {
  id: string;
  settlementMonth: string;
  salespersonUserId: string | null;
  salespersonName: string;
  sourceFilename: string;
  grossAmount: string;
  totalQuantity: string;
  feeNetAmount: string;
  commissionAmount: string;
  hasRawFile: boolean;
  sheets: SalesMonthlyStatsSheet[];
  fees: SalesMonthlyStatsFee[];
  settlementBlock: string;
}

export interface SalesMonthlyStatsOverview {
  settlementMonth: string;
  locked: boolean;
  title: string;
  settlementCopy: string;
  summary: {
    personCount: number;
    totalQuantity: string;
    grossAmount: string;
    feeNetAmount: string;
    commissionAmount: string;
  };
  people: SalesMonthlyStatsPerson[];
}

export interface SalesMonthlyStatsPreview {
  id: string;
  settlementMonth: string;
  salespersonUserId: string;
  salespersonName: string;
  sourceFilename: string;
  fingerprint: string;
  sheets: SalesMonthlyStatsSheet[];
  skippedSheets: SalesMonthlyStatsSkippedSheet[];
  totalQuantity: string;
  grossAmount: string;
  existingPerson: { id: string; sourceFilename: string; grossAmount: string } | null;
}

export interface SalesMonthlyStatsOperator {
  id: string;
  name: string;
}

export interface SalesMonthlyStatsPendingPreview {
  id: string;
  settlementMonth: string;
  salespersonUserId: string;
  salespersonName: string;
  sourceFilename: string;
  createdAt: string;
}

export interface SalesMonthlyStatsSalesperson {
  id: string;
  name: string;
  roleId: string;
  roleLabel: string;
}

interface AmountRow {
  amount: string;
}

function fail(statusCode: number, code: string, publicMessage: string): never {
  throw new WorkflowError(statusCode, code, publicMessage);
}

function text(value: unknown, fallback = '') {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function json(value: unknown) {
  return JSON.stringify(value);
}

function parseJson<T>(value: unknown, fallback: T): T {
  if (value == null) {
    return fallback;
  }
  if (typeof value !== 'string') {
    return value as T;
  }
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function isValidSettlementMonth(month: string) {
  if (!/^\d{4}-\d{2}$/.test(month)) {
    return false;
  }
  const monthNumber = Number(month.slice(5, 7));
  return monthNumber >= 1 && monthNumber <= 12;
}

function requireSettlementMonth(value: unknown) {
  const settlementMonth = text(value);
  if (!isValidSettlementMonth(settlementMonth)) {
    fail(400, 'INVALID_SETTLEMENT_MONTH', '结算月份必须是有效的 YYYY-MM。');
  }
  return settlementMonth;
}

export function parseAmountToMicros(value: unknown): bigint | null {
  if (value === undefined || value === null || value === false || value === true) {
    return null;
  }
  let raw: string;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      return null;
    }
    raw = value.toFixed(AMOUNT_SCALE);
  } else {
    raw = String(value).trim().replace(/,/g, '');
  }
  if (!raw || raw === '金额') {
    return null;
  }
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(raw);
  if (!match) {
    return null;
  }
  const sign = match[1] === '-' ? -1n : 1n;
  const whole = BigInt(match[2]);
  const fractionDigits = match[3] ?? '';
  const kept = fractionDigits.slice(0, AMOUNT_SCALE).padEnd(AMOUNT_SCALE, '0');
  const extra = fractionDigits.slice(AMOUNT_SCALE);
  let micros = whole * AMOUNT_FACTOR + BigInt(kept);
  if (extra.length > 0 && extra[0]! >= '5') {
    micros += 1n;
  }
  return sign * micros;
}

export function formatMicros(micros: bigint, grouped = false): string {
  const negative = micros < 0n;
  const absolute = negative ? -micros : micros;
  const whole = absolute / AMOUNT_FACTOR;
  const fraction = absolute % AMOUNT_FACTOR;
  const wholeText = grouped
    ? whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')
    : whole.toString();
  const fractionText = fraction.toString().padStart(AMOUNT_SCALE, '0').replace(/0+$/, '');
  const unsigned = fractionText ? `${wholeText}.${fractionText}` : wholeText;
  return negative ? `-${unsigned}` : unsigned;
}

function requireAmount(value: unknown, label: string, { allowNegative = false } = {}) {
  const micros = parseAmountToMicros(value);
  if (micros == null) {
    fail(400, 'SALES_MONTHLY_STATS_INVALID_AMOUNT', `${label}必须是有效数字，最多 ${AMOUNT_SCALE} 位小数。`);
  }
  if (!allowNegative && micros < 0n) {
    fail(400, 'SALES_MONTHLY_STATS_INVALID_AMOUNT', `${label}不能为负数。`);
  }
  const absolute = micros < 0n ? -micros : micros;
  if (absolute > 10n ** 20n) {
    fail(400, 'SALES_MONTHLY_STATS_INVALID_AMOUNT', `${label}超出允许范围。`);
  }
  return micros;
}

function amountFromDb(value: unknown) {
  return formatMicros(requireAmount(value, '金额', { allowNegative: true }));
}

function lastNumericTotals(rows: Array<{ rowNo: number; cells: Array<string | number | boolean | undefined> }>) {
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index];
    if (!row) {
      continue;
    }
    const amountMicros = parseAmountToMicros(row.cells[AMOUNT_COLUMN_INDEX]);
    if (amountMicros == null) {
      continue;
    }
    const quantityMicros = parseAmountToMicros(row.cells[QUANTITY_COLUMN_INDEX]) ?? 0n;
    return {
      lastRowNo: row.rowNo,
      amount: formatMicros(amountMicros),
      quantity: formatMicros(quantityMicros)
    };
  }
  return null;
}

export function parseSalesMonthlyStatsWorkbook(buffer: Buffer | Uint8Array, sourceFilename: string) {
  if (!buffer.byteLength) {
    fail(400, 'SALES_MONTHLY_STATS_FILE_REQUIRED', '请上传销量附件 xlsx 文件。');
  }
  let inspection: ReturnType<typeof inspectOutboundWorkbookBuffer>;
  try {
    inspection = inspectOutboundWorkbookBuffer(buffer, sourceFilename || '销量附件.xlsx', OUTBOUND_WORKBOOK_UPLOAD_LIMITS);
  } catch (error) {
    if (error instanceof Error && (error.message === 'INVALID_XLSX_ZIP' || error.message.startsWith('XLSX '))) {
      fail(422, 'SALES_MONTHLY_STATS_XLSX_INVALID', error.message === 'INVALID_XLSX_ZIP' ? 'XLSX 文件读取失败，请确认文件格式为有效的 xlsx。' : error.message);
    }
    throw error;
  }
  const sheets: SalesMonthlyStatsSheet[] = [];
  const skippedSheets: SalesMonthlyStatsSkippedSheet[] = [];
  for (const sheet of inspection.sheets) {
    try {
      const parsed = parseXlsxWorksheet(buffer, sheet.name, { ...OUTBOUND_WORKBOOK_UPLOAD_LIMITS, maxColumns: MAX_WORKSHEET_COLUMNS });
      const last = lastNumericTotals(parsed.rows);
      if (!last) {
        skippedSheets.push({ sheetName: sheet.name, reason: 'J 列没有可识别的金额合计' });
        continue;
      }
      sheets.push({ sheetName: sheet.name, lastRowNo: last.lastRowNo, quantity: last.quantity, amount: last.amount });
    } catch {
      skippedSheets.push({ sheetName: sheet.name, reason: '工作表无法读取' });
    }
  }
  if (sheets.length === 0) {
    fail(422, 'SALES_MONTHLY_STATS_NO_SHEETS', '附件里没有可用的工作表金额合计。请确认每个销量 Sheet 的 J 列最后一行是合计金额。');
  }
  const grossMicros = sheets.reduce((sum, sheet) => sum + (parseAmountToMicros(sheet.amount) ?? 0n), 0n);
  const totalQuantityMicros = sheets.reduce((sum, sheet) => sum + (parseAmountToMicros(sheet.quantity) ?? 0n), 0n);
  return {
    fingerprint: inspection.fingerprint,
    sourceFilename: sourceFilename || '销量附件.xlsx',
    sheets,
    skippedSheets,
    grossAmount: formatMicros(grossMicros),
    totalQuantity: formatMicros(totalQuantityMicros)
  };
}

export function settlementTitle(settlementMonth: string) {
  const year = Number(settlementMonth.slice(0, 4));
  const monthNumber = Number(settlementMonth.slice(5, 7));
  return `${String(year).slice(-2)}年${monthNumber}月销售提成`;
}

// Settlement text is presentation only; stored amounts and commission bases retain six decimals.
function formatSettlementAmount(micros: bigint, grouped = false): string {
  const negative = micros < 0n;
  const absolute = negative ? -micros : micros;
  const cents = (absolute + 5_000n) / 10_000n;
  const whole = (cents / 100n).toString();
  const wholeText = grouped ? whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') : whole;
  return `${negative && cents !== 0n ? '-' : ''}${wholeText}.${(cents % 100n).toString().padStart(2, '0')}`;
}

export function formatPersonSettlementBlock(person: {
  salespersonName: string;
  grossAmount: string;
  commissionAmount: string;
  fees: Array<{ label: string; amount: string; direction: SalesMonthlyStatsFeeDirection }>;
}) {
  const lines = [`「${person.salespersonName}」`, `总销售额${formatSettlementAmount(requireAmount(person.grossAmount, '总销售额', { allowNegative: true }))}`];
  if (person.fees.length > 0) {
    for (const fee of person.fees) {
      lines.push(`${fee.direction === 'subtract' ? '减：' : '加：'}${fee.label}${formatSettlementAmount(requireAmount(fee.amount, '费用', { allowNegative: true }), true)}`);
    }
    lines.push(`总共计算提成部分${formatSettlementAmount(requireAmount(person.commissionAmount, '提成部分', { allowNegative: true }), true)}`);
    const displayedCents = (amount: string) => BigInt(formatSettlementAmount(requireAmount(amount, '金额', { allowNegative: true })).replace('.', ''));
    const displayedBase = person.fees.reduce((sum, fee) => sum + (fee.direction === 'subtract' ? -1n : 1n) * displayedCents(fee.amount), displayedCents(person.grossAmount));
    if (displayedBase !== displayedCents(person.commissionAmount)) {
      lines.push('金额显示四舍五入到分，提成底数按原始金额计算。');
    }
  }
  return lines.join('\n');
}

export function formatMonthSettlementCopy(settlementMonth: string, people: Array<{
  salespersonName: string;
  grossAmount: string;
  commissionAmount: string;
  fees: Array<{ label: string; amount: string; direction: SalesMonthlyStatsFeeDirection }>;
}>) {
  return [settlementTitle(settlementMonth), ...people.map((person) => formatPersonSettlementBlock(person))].join('\n\n');
}

function feeNetFromFees(fees: Array<{ amount: string; direction: SalesMonthlyStatsFeeDirection }>) {
  return fees.reduce((sum, fee) => {
    const amount = requireAmount(fee.amount, '费用');
    return fee.direction === 'add' ? sum + amount : sum - amount;
  }, 0n);
}

function normalizeFeeInputs(input: unknown): Array<{ label: string; amount: string; direction: SalesMonthlyStatsFeeDirection; note: string; attachments: SalesMonthlyStatsFeeAttachment[] }> {
  if (!Array.isArray(input)) {
    fail(400, 'SALES_MONTHLY_STATS_INVALID_FEE', '费用必须是列表。');
  }
  if (input.length > MAX_FEES_PER_PERSON) {
    fail(400, 'SALES_MONTHLY_STATS_INVALID_FEE', `每人最多维护 ${MAX_FEES_PER_PERSON} 条费用。`);
  }
  return input.map((item, index) => {
    const row = item && typeof item === 'object' && !Array.isArray(item) ? item as SalesMonthlyStatsFeeInput : fail(400, 'SALES_MONTHLY_STATS_INVALID_FEE', `第 ${index + 1} 条费用无效。`);
    const label = text(row.label);
    if (!label) {
      fail(400, 'SALES_MONTHLY_STATS_INVALID_FEE', `第 ${index + 1} 条费用需要名称。`);
    }
    if (label.length > MAX_FEE_LABEL_LENGTH) {
      fail(400, 'SALES_MONTHLY_STATS_INVALID_FEE', `第 ${index + 1} 条费用名称过长。`);
    }
    const direction = text(row.direction);
    if (direction !== 'add' && direction !== 'subtract') {
      fail(400, 'SALES_MONTHLY_STATS_INVALID_FEE', `第 ${index + 1} 条费用必须选择加或减。`);
    }
    const note = text(row.note);
    if (note.length > MAX_FEE_NOTE_LENGTH) {
      fail(400, 'SALES_MONTHLY_STATS_INVALID_FEE', `第 ${index + 1} 条费用备注过长。`);
    }
    const attachmentsRaw = Array.isArray(row.attachments) ? row.attachments : [];
    const attachments: SalesMonthlyStatsFeeAttachment[] = [];
    for (const att of attachmentsRaw.slice(0, 10)) {
      if (att && typeof att === 'object') {
        const attObj = att as Record<string, unknown>;
        const id = text(attObj.id) || `att-${randomUUID()}`;
        const name = text(attObj.name, '凭证图片');
        const url = typeof attObj.url === 'string' && attObj.url.trim() ? attObj.url.trim() : '';
        if (url) {
          attachments.push({ id, name, url });
        }
      }
    }
    return {
      label,
      amount: formatMicros(requireAmount(row.amount, `第 ${index + 1} 条费用金额`)),
      direction,
      note,
      attachments
    };
  });
}

async function loadSalesperson(db: StagingDatabase, userId: string) {
  const row = (await db.query<{ id: string; name: string; role_id: string; role_label: string }>(
    `SELECT user_account.id, user_account.name, user_account.role_id, role.label AS role_label
     FROM users user_account
     JOIN roles role ON role.id = user_account.role_id
     WHERE user_account.id = $1 AND user_account.status = '启用'
       AND COALESCE(role.data_json ->> 'status', '启用') = '启用'`,
    [userId]
  )).rows[0];
  if (!row) {
    fail(404, 'SALES_MONTHLY_STATS_USER_NOT_FOUND', '所选销售不存在或已停用。');
  }
  return { id: row.id, name: row.name, roleId: row.role_id, roleLabel: row.role_label };
}

export async function listSalesMonthlyStatsSalespeople(db: StagingDatabase): Promise<SalesMonthlyStatsSalesperson[]> {
  const result = await db.query<{ id: string; name: string; role_id: string; role_label: string }>(
    `SELECT user_account.id, user_account.name, user_account.role_id, role.label AS role_label
     FROM users user_account
     JOIN roles role ON role.id = user_account.role_id
     WHERE user_account.status = '启用'
       AND COALESCE(role.data_json ->> 'status', '启用') = '启用'
     ORDER BY user_account.name, user_account.id`
  );
  return result.rows.map((row) => ({ id: row.id, name: row.name, roleId: row.role_id, roleLabel: row.role_label }));
}

async function loadPersonGraph(db: StagingDatabase, settlementMonth: string) {
  const people = (await db.query<{
    id: string;
    settlement_month: string;
    salesperson_user_id: string | null;
    salesperson_name: string;
    source_filename: string;
    gross_amount: string;
    fee_net_amount: string;
    commission_amount: string;
    has_raw_file?: boolean;
  }>(
    `SELECT id, settlement_month, salesperson_user_id, salesperson_name, source_filename,
            gross_amount::text AS gross_amount, fee_net_amount::text AS fee_net_amount, commission_amount::text AS commission_amount,
            (raw_file IS NOT NULL) AS has_raw_file
     FROM sales_monthly_stat_people
     WHERE settlement_month = $1
     ORDER BY created_at, salesperson_name, id`,
    [settlementMonth]
  )).rows;
  if (people.length === 0) {
    return [];
  }
  const personIds = people.map((person) => person.id);
  const sheets = (await db.query<{ person_id: string; sheet_name: string; last_row_no: number; quantity: string | null; amount: string }>(
    `SELECT person_id, sheet_name, last_row_no, COALESCE(quantity::text, '0') AS quantity, amount::text AS amount
     FROM sales_monthly_stat_sheets
     WHERE person_id = ANY($1::text[])
     ORDER BY person_id, sort_order, sheet_name`,
    [personIds]
  )).rows;
  const fees = (await db.query<{
    id: string;
    person_id: string;
    label: string;
    amount: string;
    direction: SalesMonthlyStatsFeeDirection;
    note: string | null;
    sort_order: number;
    attachments_json?: string | null;
  }>(
    `SELECT id, person_id, label, amount::text AS amount, direction, note, sort_order,
            COALESCE(attachments_json, '[]') AS attachments_json
     FROM sales_monthly_stat_fees
     WHERE person_id = ANY($1::text[])
     ORDER BY person_id, sort_order, id`,
    [personIds]
  )).rows;
  const sheetsByPerson = new Map<string, SalesMonthlyStatsSheet[]>();
  for (const sheet of sheets) {
    const list = sheetsByPerson.get(sheet.person_id) ?? [];
    list.push({
      sheetName: sheet.sheet_name,
      lastRowNo: sheet.last_row_no,
      quantity: amountFromDb(sheet.quantity),
      amount: amountFromDb(sheet.amount)
    });
    sheetsByPerson.set(sheet.person_id, list);
  }
  const feesByPerson = new Map<string, SalesMonthlyStatsFee[]>();
  for (const fee of fees) {
    const list = feesByPerson.get(fee.person_id) ?? [];
    const rawAttachments = parseJson<SalesMonthlyStatsFeeAttachment[]>(fee.attachments_json, []);
    const attachments = Array.isArray(rawAttachments) ? rawAttachments : [];
    list.push({
      id: fee.id,
      label: fee.label,
      amount: amountFromDb(fee.amount),
      direction: fee.direction,
      note: fee.note ?? '',
      sortOrder: fee.sort_order,
      attachments
    });
    feesByPerson.set(fee.person_id, list);
  }
  return people.map((person) => {
    const personSheets = sheetsByPerson.get(person.id) ?? [];
    const totalQuantityMicros = personSheets.reduce((sum, s) => sum + (parseAmountToMicros(s.quantity) ?? 0n), 0n);
    const personFees = feesByPerson.get(person.id) ?? [];
    const mapped: SalesMonthlyStatsPerson = {
      id: person.id,
      settlementMonth: person.settlement_month,
      salespersonUserId: person.salesperson_user_id,
      salespersonName: person.salesperson_name,
      sourceFilename: person.source_filename,
      grossAmount: amountFromDb(person.gross_amount),
      totalQuantity: formatMicros(totalQuantityMicros),
      feeNetAmount: amountFromDb(person.fee_net_amount),
      commissionAmount: amountFromDb(person.commission_amount),
      hasRawFile: Boolean(person.has_raw_file),
      sheets: personSheets,
      fees: personFees,
      settlementBlock: ''
    };
    mapped.settlementBlock = formatPersonSettlementBlock(mapped);
    return mapped;
  });
}

function overviewFromPeople(settlementMonth: string, locked: boolean, people: SalesMonthlyStatsPerson[]): SalesMonthlyStatsOverview {
  const gross = people.reduce((sum, person) => sum + requireAmount(person.grossAmount, '总销售额', { allowNegative: true }), 0n);
  const totalQuantityMicros = people.reduce((sum, person) => sum + requireAmount(person.totalQuantity, '总销售数量', { allowNegative: true }), 0n);
  const feeNet = people.reduce((sum, person) => sum + requireAmount(person.feeNetAmount, '费用净额', { allowNegative: true }), 0n);
  const commission = people.reduce((sum, person) => sum + requireAmount(person.commissionAmount, '提成部分', { allowNegative: true }), 0n);
  return {
    settlementMonth,
    locked,
    title: settlementTitle(settlementMonth),
    settlementCopy: formatMonthSettlementCopy(settlementMonth, people),
    summary: {
      personCount: people.length,
      totalQuantity: formatMicros(totalQuantityMicros),
      grossAmount: formatMicros(gross),
      feeNetAmount: formatMicros(feeNet),
      commissionAmount: formatMicros(commission)
    },
    people
  };
}

export async function getSalesMonthlyStatsOverview(db: StagingDatabase, settlementMonthInput: unknown): Promise<SalesMonthlyStatsOverview> {
  const settlementMonth = requireSettlementMonth(settlementMonthInput);
  const people = await loadPersonGraph(db, settlementMonth);
  return overviewFromPeople(settlementMonth, await isSettlementMonthLocked(db, settlementMonth), people);
}

async function replacePersonSheets(db: StagingDatabase, personId: string, sheets: SalesMonthlyStatsSheet[]) {
  await db.query('DELETE FROM sales_monthly_stat_sheets WHERE person_id = $1', [personId]);
  for (const [index, sheet] of sheets.entries()) {
    const quantityMicros = parseAmountToMicros(sheet.quantity) ?? 0n;
    await db.query(
      `INSERT INTO sales_monthly_stat_sheets (id, person_id, sheet_name, sort_order, last_row_no, quantity, amount)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [`SMSS-${randomUUID()}`, personId, sheet.sheetName, index, sheet.lastRowNo, formatMicros(quantityMicros), sheet.amount]
    );
  }
}

async function replacePersonFees(
  db: StagingDatabase,
  personId: string,
  fees: Array<{ label: string; amount: string; direction: SalesMonthlyStatsFeeDirection; note: string; attachments?: SalesMonthlyStatsFeeAttachment[] }>
) {
  await db.query('DELETE FROM sales_monthly_stat_fees WHERE person_id = $1', [personId]);
  for (const [index, fee] of fees.entries()) {
    await db.query(
      `INSERT INTO sales_monthly_stat_fees (id, person_id, label, amount, direction, note, sort_order, attachments_json)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [`SMSF-${randomUUID()}`, personId, fee.label, fee.amount, fee.direction, fee.note || null, index, json(fee.attachments || [])]
    );
  }
}

async function persistPersonTotals(db: StagingDatabase, personId: string, grossAmount: string, fees: Array<{ amount: string; direction: SalesMonthlyStatsFeeDirection }>) {
  const feeNet = feeNetFromFees(fees);
  const commission = requireAmount(grossAmount, '总销售额') + feeNet;
  await db.query(
    `UPDATE sales_monthly_stat_people
     SET gross_amount = $2, fee_net_amount = $3, commission_amount = $4, updated_at = CURRENT_TIMESTAMP
     WHERE id = $1`,
    [personId, grossAmount, formatMicros(feeNet), formatMicros(commission)]
  );
}

export async function previewSalesMonthlyStatsImport(
  db: StagingDatabase,
  buffer: Buffer | Uint8Array,
  input: { settlementMonth: unknown; salespersonUserId: unknown; sourceFilename: unknown },
  operator: SalesMonthlyStatsOperator
): Promise<SalesMonthlyStatsPreview> {
  const settlementMonth = requireSettlementMonth(input.settlementMonth);
  const salesperson = await loadSalesperson(db, text(input.salespersonUserId));
  const parsed = parseSalesMonthlyStatsWorkbook(buffer, text(input.sourceFilename, '销量附件.xlsx'));
  return db.transaction(async () => {
    await acquireAdvisoryTransactionLocks(db, [`sales-monthly-stats:${settlementMonth}:${salesperson.id}`]);
    await assertSettlementMonthOpenForWrite(db, settlementMonth);
    const previewId = `SMSP-${randomUUID()}`;
    await db.query(
      `INSERT INTO sales_monthly_stat_previews (
         id, settlement_month, salesperson_user_id, salesperson_name, source_filename,
         fingerprint, sheets_json, skipped_sheets_json, gross_amount, status, raw_file, created_by
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'previewed', $10, $11)`,
      [
        previewId,
        settlementMonth,
        salesperson.id,
        salesperson.name,
        parsed.sourceFilename,
        parsed.fingerprint,
        json(parsed.sheets),
        json(parsed.skippedSheets),
        parsed.grossAmount,
        Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer),
        operator.name
      ]
    );
    await insertAuditLog(db, operator.name, '预览销售月度统计导入', previewId, {
      settlementMonth,
      salespersonUserId: salesperson.id,
      salespersonName: salesperson.name,
      sourceFilename: parsed.sourceFilename,
      fingerprint: parsed.fingerprint,
      sheetCount: parsed.sheets.length,
      grossAmount: parsed.grossAmount,
      actorUserId: operator.id
    });
    const existing = (await db.query<{ id: string; source_filename: string; gross_amount: string }>(
      `SELECT id, source_filename, gross_amount::text AS gross_amount
       FROM sales_monthly_stat_people
       WHERE settlement_month = $1 AND salesperson_user_id = $2`,
      [settlementMonth, salesperson.id]
    )).rows[0];
    return {
      id: previewId,
      settlementMonth,
      salespersonUserId: salesperson.id,
      salespersonName: salesperson.name,
      sourceFilename: parsed.sourceFilename,
      fingerprint: parsed.fingerprint,
      sheets: parsed.sheets,
      skippedSheets: parsed.skippedSheets,
      totalQuantity: parsed.totalQuantity,
      grossAmount: parsed.grossAmount,
      existingPerson: existing
        ? { id: existing.id, sourceFilename: existing.source_filename, grossAmount: amountFromDb(existing.gross_amount) }
        : null
    };
  });
}

export async function listPendingSalesMonthlyStatsPreviews(
  db: StagingDatabase,
  input: { settlementMonth: unknown; page?: unknown; pageSize?: unknown }
) {
  const settlementMonth = requireSettlementMonth(input.settlementMonth);
  const page = Number(input.page ?? 1);
  const pageSize = Number(input.pageSize ?? 20);
  if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 100
    || !Number.isSafeInteger((page - 1) * pageSize)) {
    fail(400, 'SALES_MONTHLY_STATS_PAGINATION_INVALID', '待确认附件分页参数无效。');
  }
  const [countResult, result] = await Promise.all([
    db.query<{ total: string }>(`SELECT COUNT(*)::text AS total FROM sales_monthly_stat_previews WHERE settlement_month = $1 AND status = 'previewed'`, [settlementMonth]),
    db.query<{
      id: string; settlement_month: string; salesperson_user_id: string; salesperson_name: string; source_filename: string; created_at: string;
    }>(
      `SELECT id, settlement_month, salesperson_user_id, salesperson_name, source_filename, created_at::text AS created_at
       FROM sales_monthly_stat_previews
       WHERE settlement_month = $1 AND status = 'previewed'
       ORDER BY created_at DESC, id DESC LIMIT $2 OFFSET $3`,
      [settlementMonth, pageSize, (page - 1) * pageSize]
    )
  ]);
  const total = Number(countResult.rows[0]?.total ?? 0);
  const totalPages = Math.ceil(total / pageSize);
  const rows: SalesMonthlyStatsPendingPreview[] = result.rows.map((row) => ({
    id: row.id,
    settlementMonth: row.settlement_month,
    salespersonUserId: row.salesperson_user_id,
    salespersonName: row.salesperson_name,
    sourceFilename: row.source_filename,
    createdAt: new Date(row.created_at).toISOString()
  }));
  return { rows, meta: { page, pageSize, total, totalPages, hasMore: page < totalPages, nextPage: page < totalPages ? page + 1 : null } };
}

export async function getPendingSalesMonthlyStatsPreview(db: StagingDatabase, previewIdInput: unknown): Promise<SalesMonthlyStatsPreview> {
  const previewId = text(previewIdInput);
  const preview = (await db.query<{
    id: string; settlement_month: string; salesperson_user_id: string; salesperson_name: string; source_filename: string;
    fingerprint: string; sheets_json: unknown; skipped_sheets_json: unknown; gross_amount: string; status: string;
  }>(
    `SELECT id, settlement_month, salesperson_user_id, salesperson_name, source_filename, fingerprint,
            sheets_json, skipped_sheets_json, gross_amount::text AS gross_amount, status
     FROM sales_monthly_stat_previews WHERE id = $1`,
    [previewId]
  )).rows[0];
  if (!preview) fail(404, 'SALES_MONTHLY_STATS_PREVIEW_NOT_FOUND', '待确认附件不存在。');
  if (preview.status !== 'previewed') fail(409, 'SALES_MONTHLY_STATS_PREVIEW_STALE', '该附件已确认或已被替换，请刷新待确认列表。');
  const sheets = parseJson<SalesMonthlyStatsSheet[]>(preview.sheets_json, []);
  const existing = (await db.query<{ id: string; source_filename: string; gross_amount: string }>(
    `SELECT id, source_filename, gross_amount::text AS gross_amount FROM sales_monthly_stat_people
     WHERE settlement_month = $1 AND salesperson_user_id = $2`,
    [preview.settlement_month, preview.salesperson_user_id]
  )).rows[0];
  return {
    id: preview.id,
    settlementMonth: preview.settlement_month,
    salespersonUserId: preview.salesperson_user_id,
    salespersonName: preview.salesperson_name,
    sourceFilename: preview.source_filename,
    fingerprint: preview.fingerprint,
    sheets,
    skippedSheets: parseJson<SalesMonthlyStatsSkippedSheet[]>(preview.skipped_sheets_json, []),
    totalQuantity: formatMicros(sheets.reduce((sum, sheet) => sum + requireAmount(sheet.quantity, '工作表数量', { allowNegative: true }), 0n)),
    grossAmount: amountFromDb(preview.gross_amount),
    existingPerson: existing ? { id: existing.id, sourceFilename: existing.source_filename, grossAmount: amountFromDb(existing.gross_amount) } : null
  };
}

export async function confirmSalesMonthlyStatsPreview(
  db: StagingDatabase,
  previewIdInput: unknown,
  operator: SalesMonthlyStatsOperator
) {
  const previewId = text(previewIdInput);
  if (!previewId) {
    fail(400, 'SALES_MONTHLY_STATS_PREVIEW_NOT_FOUND', '请指定要确认的预览。');
  }
  return db.transaction(async () => {
    const preview = (await db.query<{
      id: string;
      settlement_month: string;
      salesperson_user_id: string;
      salesperson_name: string;
      source_filename: string;
      fingerprint: string;
      sheets_json: unknown;
      skipped_sheets_json: unknown;
      gross_amount: string;
      status: string;
      raw_file: Buffer | null;
    }>(
      `SELECT id, settlement_month, salesperson_user_id, salesperson_name, source_filename, fingerprint,
              sheets_json, skipped_sheets_json, gross_amount::text AS gross_amount, status, raw_file
       FROM sales_monthly_stat_previews
       WHERE id = $1
       FOR UPDATE`,
      [previewId]
    )).rows[0];
    if (!preview) {
      fail(404, 'SALES_MONTHLY_STATS_PREVIEW_NOT_FOUND', '预览不存在。');
    }
    await acquireAdvisoryTransactionLocks(db, [`sales-monthly-stats:${preview.settlement_month}:${preview.salesperson_user_id}`]);
    await assertSettlementMonthOpenForWrite(db, preview.settlement_month);
    if (preview.status !== 'previewed') {
      fail(409, 'SALES_MONTHLY_STATS_PREVIEW_STALE', '该预览已确认或已被更新，请重新上传核对。');
    }
    const sheets = parseJson<SalesMonthlyStatsSheet[]>(preview.sheets_json, []);
    if (sheets.length === 0) {
      fail(422, 'SALES_MONTHLY_STATS_NO_SHEETS', '预览中没有可用的工作表金额合计。');
    }
    const existing = (await db.query<{ id: string }>(
      `SELECT id FROM sales_monthly_stat_people
       WHERE settlement_month = $1 AND salesperson_user_id = $2
       FOR UPDATE`,
      [preview.settlement_month, preview.salesperson_user_id]
    )).rows[0];
    const personId = existing?.id ?? `SMSPN-${randomUUID()}`;
    const data = {
      previewId: preview.id,
      fingerprint: preview.fingerprint,
      skippedSheets: parseJson<SalesMonthlyStatsSkippedSheet[]>(preview.skipped_sheets_json, [])
    };
    if (existing) {
      await db.query(
        `UPDATE sales_monthly_stat_people
         SET salesperson_name = $2, source_filename = $3, preview_id = $4, data_json = $5::jsonb,
             raw_file = COALESCE($6, raw_file), updated_by = $7, updated_at = CURRENT_TIMESTAMP
         WHERE id = $1`,
        [personId, preview.salesperson_name, preview.source_filename, preview.id, json(data), preview.raw_file, operator.name]
      );
    } else {
      await db.query(
        `INSERT INTO sales_monthly_stat_people (
           id, settlement_month, salesperson_user_id, salesperson_name, source_filename,
           gross_amount, fee_net_amount, commission_amount, preview_id, data_json, raw_file, created_by, updated_by
         ) VALUES ($1, $2, $3, $4, $5, $6, 0, $6, $7, $8::jsonb, $9, $10, $10)`,
        [
          personId,
          preview.settlement_month,
          preview.salesperson_user_id,
          preview.salesperson_name,
          preview.source_filename,
          preview.gross_amount,
          preview.id,
          json(data),
          preview.raw_file,
          operator.name
        ]
      );
    }
    await replacePersonSheets(db, personId, sheets);
    const currentFees = (await db.query<AmountRow & { direction: SalesMonthlyStatsFeeDirection }>(
      `SELECT amount::text AS amount, direction FROM sales_monthly_stat_fees WHERE person_id = $1 ORDER BY sort_order, id`,
      [personId]
    )).rows;
    await persistPersonTotals(db, personId, amountFromDb(preview.gross_amount), currentFees);
    await db.query(
      `UPDATE sales_monthly_stat_previews
       SET status = 'replaced'
       WHERE settlement_month = $1 AND salesperson_user_id = $2 AND id <> $3 AND status = 'previewed'`,
      [preview.settlement_month, preview.salesperson_user_id, preview.id]
    );
    await db.query(
      `UPDATE sales_monthly_stat_previews
       SET status = 'confirmed', confirmed_at = CURRENT_TIMESTAMP, confirmed_by = $2
       WHERE id = $1`,
      [preview.id, operator.name]
    );
    await insertAuditLog(db, operator.name, '确认销售月度统计导入', personId, {
      previewId: preview.id,
      settlementMonth: preview.settlement_month,
      salespersonUserId: preview.salesperson_user_id,
      salespersonName: preview.salesperson_name,
      sourceFilename: preview.source_filename,
      fingerprint: preview.fingerprint,
      replacedExisting: Boolean(existing),
      sheetCount: sheets.length,
      grossAmount: amountFromDb(preview.gross_amount),
      actorUserId: operator.id
    });
    return getSalesMonthlyStatsOverview(db, preview.settlement_month);
  });
}

export async function replaceSalesMonthlyStatsFees(
  db: StagingDatabase,
  personIdInput: unknown,
  feesInput: unknown,
  operator: SalesMonthlyStatsOperator
) {
  const personId = text(personIdInput);
  if (!personId) {
    fail(400, 'SALES_MONTHLY_STATS_PERSON_NOT_FOUND', '请指定要维护费用的销售。');
  }
  const fees = normalizeFeeInputs(feesInput);
  return db.transaction(async () => {
    const person = (await db.query<{ id: string; settlement_month: string; salesperson_name: string; gross_amount: string }>(
      `SELECT id, settlement_month, salesperson_name, gross_amount::text AS gross_amount
       FROM sales_monthly_stat_people
       WHERE id = $1
       FOR UPDATE`,
      [personId]
    )).rows[0];
    if (!person) {
      fail(404, 'SALES_MONTHLY_STATS_PERSON_NOT_FOUND', '该月度统计人员不存在。');
    }
    await acquireAdvisoryTransactionLocks(db, [`sales-monthly-stats:${person.settlement_month}:${person.id}`]);
    await assertSettlementMonthOpenForWrite(db, person.settlement_month);
    await replacePersonFees(db, person.id, fees);
    await persistPersonTotals(db, person.id, amountFromDb(person.gross_amount), fees);
    await insertAuditLog(db, operator.name, '更新销售月度统计费用', person.id, {
      settlementMonth: person.settlement_month,
      salespersonName: person.salesperson_name,
      feeCount: fees.length,
      actorUserId: operator.id
    });
    return getSalesMonthlyStatsOverview(db, person.settlement_month);
  });
}

export async function deleteSalesMonthlyStatsPerson(
  db: StagingDatabase,
  personIdInput: unknown,
  operator: SalesMonthlyStatsOperator
) {
  const personId = text(personIdInput);
  if (!personId) {
    fail(400, 'SALES_MONTHLY_STATS_PERSON_NOT_FOUND', '请指定要删除的人员记录。');
  }
  return db.transaction(async () => {
    const person = (await db.query<{
      id: string;
      settlement_month: string;
      salesperson_user_id: string | null;
      salesperson_name: string;
      gross_amount: string;
      source_filename: string;
    }>(
      `SELECT id, settlement_month, salesperson_user_id, salesperson_name,
              gross_amount::text AS gross_amount, source_filename
       FROM sales_monthly_stat_people
       WHERE id = $1
       FOR UPDATE`,
      [personId]
    )).rows[0];
    if (!person) {
      fail(404, 'SALES_MONTHLY_STATS_PERSON_NOT_FOUND', '该月度统计人员不存在或已被删除。');
    }
    await acquireAdvisoryTransactionLocks(db, [`sales-monthly-stats:${person.settlement_month}:${person.id}`]);
    await assertSettlementMonthOpenForWrite(db, person.settlement_month);

    await db.query('DELETE FROM sales_monthly_stat_people WHERE id = $1', [person.id]);

    if (person.salesperson_user_id) {
      await db.query(
        `UPDATE sales_monthly_stat_previews
         SET status = 'replaced'
         WHERE settlement_month = $1 AND salesperson_user_id = $2 AND status = 'confirmed'`,
        [person.settlement_month, person.salesperson_user_id]
      );
    }

    await insertAuditLog(db, operator.name, '删除销售月度统计人员记录', person.id, {
      settlementMonth: person.settlement_month,
      salespersonUserId: person.salesperson_user_id,
      salespersonName: person.salesperson_name,
      grossAmount: amountFromDb(person.gross_amount),
      sourceFilename: person.source_filename,
      actorUserId: operator.id
    });

    return getSalesMonthlyStatsOverview(db, person.settlement_month);
  });
}

export async function getSalesMonthlyStatsPersonSourceFile(
  db: StagingDatabase,
  personIdInput: unknown
): Promise<{ sourceFilename: string; buffer: Buffer } | null> {
  const personId = text(personIdInput);
  if (!personId) {
    fail(400, 'SALES_MONTHLY_STATS_PERSON_NOT_FOUND', '请指定销售人员。');
  }
  const row = (await db.query<{ source_filename: string; raw_file: Buffer | null }>(
    `SELECT source_filename, raw_file FROM sales_monthly_stat_people WHERE id = $1`,
    [personId]
  )).rows[0];
  if (!row) {
    fail(404, 'SALES_MONTHLY_STATS_PERSON_NOT_FOUND', '未找到对应的销售统计人员记录。');
  }
  if (!row.raw_file || row.raw_file.length === 0) {
    return null;
  }
  return {
    sourceFilename: row.source_filename || '销量附件.xlsx',
    buffer: row.raw_file
  };
}
