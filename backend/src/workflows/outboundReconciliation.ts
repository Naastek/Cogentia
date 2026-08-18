import { randomUUID } from 'node:crypto';
import { insertAuditLog } from '../audit/requestAuditContext.js';
import { OUTBOUND_AMOUNT_GRANULARITY } from '../data/salesAmountPolicy.js';
import type { StagingDatabase } from '../db/connection.js';
import { outboundAmountGroupId, outboundPackageIdentity } from './outboundAmountIdentity.js';
import { WorkflowError } from './trialWorkflows.js';

export type OutboundReconciliationAmountRule = 'keep_source' | 'manual_actual' | 'manual_refund' | 'zero' | 'negate_source' | 'manual';
type ConfigurableAmountRule = Exclude<OutboundReconciliationAmountRule, 'negate_source' | 'manual'>;

type RemarkOptionRow = {
    id: string;
    label: string;
    amount_rule: OutboundReconciliationAmountRule;
    allow_amount_override: boolean;
    created_by: string;
    created_at: string;
    updated_at: string;
};

type ReconciliationLineRow = {
    id: string;
    warehouse_id: string;
    shop_id: string | null;
    order_no: string | null;
    normalized_order_no: string | null;
    express_no: string | null;
    system_order_no: string | null;
    source_sub_order_no: string | null;
    source_sku_code: string;
    outbound_date: string;
    data_json: unknown;
    option_id: string | null;
    option_label_snapshot: string | null;
    amount_rule_snapshot: OutboundReconciliationAmountRule | null;
    imported_allocation_cents: number | null;
    allocation_is_explicit: boolean | null;
    reconciled_amount_cents: number | null;
    amount_is_manual: boolean | null;
};

function text(value: unknown) {
    return typeof value === 'string' ? value.trim() : '';
}

function fail(statusCode: number, code: string, publicMessage: string): never {
    throw new WorkflowError(statusCode, code, publicMessage);
}

function normalizeLabel(value: string) {
    return value.normalize('NFKC').toLocaleLowerCase('zh-CN');
}

function isAmountRule(value: unknown): value is OutboundReconciliationAmountRule {
    return value === 'keep_source' || value === 'manual_actual' || value === 'manual_refund'
        || value === 'zero' || value === 'negate_source' || value === 'manual';
}

function isConfigurableAmountRule(value: unknown): value is ConfigurableAmountRule {
    return value === 'keep_source' || value === 'manual_actual' || value === 'manual_refund' || value === 'zero';
}

function amountRule(value: unknown) {
    return isAmountRule(value) ? value : 'keep_source';
}

function booleanValue(value: unknown) {
    if (typeof value === 'boolean') return value;
    if (typeof value === 'number') return value === 1;
    return ['true', '1', 'yes', 'on'].includes(text(value).toLocaleLowerCase());
}

function safeCents(value: unknown, field: string, required = false) {
    if ((value === undefined || value === null || value === '') && !required) return undefined;
    const amount = typeof value === 'number' ? value : Number(value);
    if (!Number.isSafeInteger(amount)) fail(422, 'OUTBOUND_RECONCILIATION_AMOUNT_INVALID', `${field}必须是有效的分金额。`);
    return amount;
}

function storedData(value: unknown) {
    if (typeof value === 'string') {
        try {
            return storedData(JSON.parse(value));
        }
        catch {
            return {} as Record<string, unknown>;
        }
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {} as Record<string, unknown>;
    return value as Record<string, unknown>;
}

function sourceAmountCents(row: ReconciliationLineRow) {
    const amount = storedData(row.data_json).sourceAmountCents;
    return Number.isSafeInteger(amount) && Number(amount) >= 0 ? Number(amount) : undefined;
}

function amountGranularity(row: ReconciliationLineRow) {
    return text(storedData(row.data_json).amountGranularity);
}

function stableLineOrder(left: ReconciliationLineRow, right: ReconciliationLineRow) {
    const leftKey = [left.system_order_no, left.source_sub_order_no, left.source_sku_code, left.id].map(text).join('\u001f');
    const rightKey = [right.system_order_no, right.source_sub_order_no, right.source_sku_code, right.id].map(text).join('\u001f');
    return leftKey.localeCompare(rightKey, 'zh-Hans-CN');
}

async function loadReconciliationLine(db: StagingDatabase, lineId: string, lock = false) {
    return await db.database.prepare(`SELECT line.id, line.warehouse_id, line.shop_id, line.order_no, line.express_no,
        line.normalized_order_no,
        line.system_order_no, line.source_sub_order_no, line.source_sku_code, line.outbound_date, line.data_json,
        remark.option_id, remark.option_label_snapshot, remark.amount_rule_snapshot,
        remark.imported_allocation_cents, remark.allocation_is_explicit, remark.reconciled_amount_cents, remark.amount_is_manual
      FROM warehouse_outbound_lines line
      LEFT JOIN outbound_line_remarks remark ON remark.line_id = line.id
      WHERE line.id = ? AND line.status = 'active'${lock ? ' FOR UPDATE OF line' : ''}`).get<ReconciliationLineRow>(lineId);
}

async function loadAmountGroup(db: StagingDatabase, target: ReconciliationLineRow, lock = false) {
    if (amountGranularity(target) !== OUTBOUND_AMOUNT_GRANULARITY || !target.shop_id || !text(target.order_no) || !text(target.express_no)) {
        return [target];
    }
    const rows = await db.database.prepare(`SELECT line.id, line.warehouse_id, line.shop_id, line.order_no, line.express_no,
        line.normalized_order_no,
        line.system_order_no, line.source_sub_order_no, line.source_sku_code, line.outbound_date, line.data_json,
        remark.option_id, remark.option_label_snapshot, remark.amount_rule_snapshot,
        remark.imported_allocation_cents, remark.allocation_is_explicit, remark.reconciled_amount_cents, remark.amount_is_manual
      FROM warehouse_outbound_lines line
      LEFT JOIN outbound_line_remarks remark ON remark.line_id = line.id
      WHERE line.status = 'active' AND line.warehouse_id = ? AND line.shop_id = ?
        AND LEFT(line.outbound_date, 7) = ?
        AND (line.normalized_order_no = ? OR line.normalized_order_no IS NULL)
      ORDER BY line.id${lock ? ' FOR UPDATE OF line' : ''}`).all(
        target.warehouse_id, target.shop_id, target.outbound_date.slice(0, 7),
        target.normalized_order_no || target.order_no?.normalize('NFKC').trim().toLocaleLowerCase()
      ) as ReconciliationLineRow[];
    const identity = groupIdentity(target);
    return rows.filter((row) => groupIdentity(row) === identity).sort(stableLineOrder);
}

function groupIdentity(row: ReconciliationLineRow) {
    return outboundPackageIdentity({
        warehouseId: row.warehouse_id,
        shopId: row.shop_id,
        orderNo: row.order_no,
        expressNo: row.express_no,
        settlementMonth: row.outbound_date.slice(0, 7)
    });
}

function allocationsForGroup(rows: ReconciliationLineRow[]) {
    const sourceAmounts = new Set(rows.map(sourceAmountCents).filter((value): value is number => value !== undefined));
    if (sourceAmounts.size !== 1) fail(409, 'OUTBOUND_RECONCILIATION_SOURCE_AMOUNT_CONFLICT', '当前包裹导入金额不完整或不一致，请先处理金额问题。');
    const sourceAmount = [...sourceAmounts][0]!;
    const explicitSplit = rows.some((row) => Boolean(row.allocation_is_explicit));
    const explicit = rows.every((row) => Boolean(row.allocation_is_explicit) && Number.isSafeInteger(row.imported_allocation_cents));
    if (explicitSplit && explicit) {
        const allocations = new Map(rows.map((row) => [row.id, Number(row.imported_allocation_cents)]));
        const total = [...allocations.values()].reduce((sum, value) => sum + value, 0);
        if (total === sourceAmount && [...allocations.values()].every((value) => value >= 0)) return allocations;
    }
    if (explicitSplit) fail(409, 'OUTBOUND_RECONCILIATION_ALLOCATION_STALE', '包裹导入金额或明细已变化，请重新拆分金额后继续对账。');
    return new Map(rows.map((row, index) => [row.id, index === 0 ? sourceAmount : 0]));
}

function calculatedAmount(rule: OutboundReconciliationAmountRule, allocation: number) {
    if (rule === 'negate_source') return -Math.abs(allocation);
    if (rule === 'zero') return 0;
    return allocation;
}

function isManualInputRule(rule: OutboundReconciliationAmountRule) {
    return rule === 'manual_actual' || rule === 'manual_refund' || rule === 'manual';
}

function resolvedAmount(rule: OutboundReconciliationAmountRule, allocation: number, input: unknown) {
    const label = rule === 'manual_refund' ? '退款金额' : rule === 'manual_actual' ? '实际收款金额' : '对账金额';
    const submitted = safeCents(input, label, isManualInputRule(rule));
    const automatic = calculatedAmount(rule, allocation);
    if (rule === 'manual_refund') {
        if (submitted! < 0 || submitted! > allocation) fail(422, 'OUTBOUND_RECONCILIATION_REFUND_AMOUNT_INVALID', '退款金额必须在 0 元与当前分配金额之间。');
        return { amount: allocation - submitted!, inputAmount: submitted!, manual: true };
    }
    if (rule === 'manual_actual' || rule === 'manual') {
        if (submitted! < 0 || submitted! > allocation) fail(422, 'OUTBOUND_RECONCILIATION_ACTUAL_AMOUNT_INVALID', '实际收款金额必须在 0 元与当前分配金额之间。');
        return { amount: submitted!, inputAmount: submitted!, manual: true };
    }
    return { amount: automatic, inputAmount: undefined, manual: false };
}

function optionRecord(row: RemarkOptionRow) {
    return {
        id: row.id,
        label: row.label,
        amountRule: amountRule(row.amount_rule),
        allowAmountOverride: Boolean(row.allow_amount_override),
        createdBy: row.created_by,
        createdAt: row.created_at,
        updatedAt: row.updated_at
    };
}

async function lockOpenSettlementMonth(db: StagingDatabase, settlementMonth: string) {
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`settlement-month:${settlementMonth}`]);
    const batch = await db.database.prepare('SELECT locked FROM month_close_batches WHERE settlement_month = ? FOR UPDATE').get<{ locked: number }>(settlementMonth);
    const snapshot = await db.database.prepare("SELECT locked FROM month_close_snapshots WHERE settlement_month = ? AND snapshot_type = 'month_close' FOR UPDATE").get<{ locked: number }>(settlementMonth);
    if (batch?.locked || snapshot?.locked) {
        fail(409, 'SETTLEMENT_MONTH_LOCKED', `结算月份 ${settlementMonth} 已锁账，不能继续写入。`);
    }
}

export async function listOutboundRemarkOptions(db: StagingDatabase) {
    const rows = await db.database.prepare(`SELECT id, label, amount_rule, allow_amount_override, created_by, created_at, updated_at
      FROM outbound_line_remark_options
      WHERE status = 'active'
      ORDER BY label COLLATE "C", id`).all() as RemarkOptionRow[];
    return rows.map(optionRecord);
}

export async function createOutboundRemarkOption(db: StagingDatabase, input: Record<string, unknown>, operator: string) {
    const label = text(input.label);
    if (!label) fail(422, 'OUTBOUND_REMARK_OPTION_LABEL_REQUIRED', '请输入备注选项。');
    if (label.length > 40) fail(422, 'OUTBOUND_REMARK_OPTION_LABEL_TOO_LONG', '备注选项不能超过 40 个字符。');
    const normalizedLabel = normalizeLabel(label);
    const ruleInput = input.amountRule ?? input.amount_rule ?? 'keep_source';
    if (!isConfigurableAmountRule(ruleInput)) fail(422, 'OUTBOUND_REMARK_OPTION_AMOUNT_RULE_INVALID', '请选择有效的金额处理方式。');
    const rule = ruleInput;
    const allowAmountOverride = false;
    return await db.transaction(async () => {
        await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`outbound-remark-option:${normalizedLabel}`]);
        const existing = await db.database.prepare(`SELECT id, label, amount_rule, allow_amount_override, created_by, created_at, updated_at
          FROM outbound_line_remark_options
          WHERE normalized_label = ? AND status = 'active'
          FOR UPDATE`).get<RemarkOptionRow>(normalizedLabel);
        if (existing) return optionRecord(existing);
        const id = `ORO-${randomUUID().slice(0, 10).toUpperCase()}`;
        await db.database.prepare(`INSERT INTO outbound_line_remark_options
          (id, label, normalized_label, status, amount_rule, allow_amount_override, created_by, created_at, updated_at)
          VALUES (?, ?, ?, 'active', ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`).run(id, label, normalizedLabel, rule, allowAmountOverride, operator);
        await insertAuditLog(db, operator, '创建出库备注选项', `对账项目 ${id}`, { optionId: id, label, amountRule: rule, allowAmountOverride });
        const created = await db.database.prepare(`SELECT id, label, amount_rule, allow_amount_override, created_by, created_at, updated_at
          FROM outbound_line_remark_options WHERE id = ?`).get<RemarkOptionRow>(id);
        if (!created) throw new Error('Created outbound remark option could not be read back.');
        return optionRecord(created);
    });
}

export async function updateOutboundRemarkOption(db: StagingDatabase, optionIdValue: string, input: Record<string, unknown>, operator: string) {
    const optionId = text(optionIdValue);
    const label = text(input.label);
    if (!optionId) fail(422, 'OUTBOUND_REMARK_OPTION_REQUIRED', '请选择需要设置的对账项目。');
    if (!label) fail(422, 'OUTBOUND_REMARK_OPTION_LABEL_REQUIRED', '请输入对账项目名称。');
    if (label.length > 40) fail(422, 'OUTBOUND_REMARK_OPTION_LABEL_TOO_LONG', '对账项目名称不能超过 40 个字符。');
    const normalizedLabel = normalizeLabel(label);
    const ruleInput = input.amountRule ?? input.amount_rule;
    if (!isConfigurableAmountRule(ruleInput)) fail(422, 'OUTBOUND_REMARK_OPTION_AMOUNT_RULE_INVALID', '请选择有效的金额处理方式。');
    const allowAmountOverride = false;
    const confirmActiveDraftRecalculation = booleanValue(input.confirmActiveDraftRecalculation ?? input.confirm_active_draft_recalculation);
    return await db.transaction(async () => {
        await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`outbound-remark-option:${normalizedLabel}`]);
        const affectedMonths = await db.database.prepare(`SELECT DISTINCT LEFT(line.outbound_date, 7) AS settlement_month
          FROM outbound_line_remarks remark
          JOIN warehouse_outbound_lines line ON line.id = remark.line_id AND line.status = 'active'
          WHERE remark.option_id = ?
            AND NOT EXISTS (SELECT 1 FROM month_close_batches batch WHERE batch.settlement_month = LEFT(line.outbound_date, 7) AND batch.locked = 1)
            AND NOT EXISTS (SELECT 1 FROM month_close_snapshots snapshot WHERE snapshot.settlement_month = LEFT(line.outbound_date, 7) AND snapshot.snapshot_type = 'month_close' AND snapshot.locked = 1)
          ORDER BY settlement_month`).all(optionId) as Array<{ settlement_month: string }>;
        for (const month of affectedMonths) await lockOpenSettlementMonth(db, month.settlement_month);
        const previous = await db.database.prepare(`SELECT id, label, amount_rule, allow_amount_override, created_by, created_at, updated_at
          FROM outbound_line_remark_options WHERE id = ? AND status = 'active' FOR UPDATE`).get<RemarkOptionRow>(optionId);
        if (!previous) fail(404, 'OUTBOUND_REMARK_OPTION_NOT_FOUND', '对账项目不存在或已停用。');
        const duplicate = await db.database.prepare(`SELECT id FROM outbound_line_remark_options
          WHERE normalized_label = ? AND status = 'active' AND id <> ?`).get<{ id: string }>(normalizedLabel, optionId);
        if (duplicate) fail(409, 'OUTBOUND_REMARK_OPTION_LABEL_DUPLICATE', '已经存在同名对账项目。');
        const ruleChanged = previous.amount_rule !== ruleInput;
        const activeImpact = await db.database.prepare(`SELECT
            COUNT(*)::integer AS line_count,
            COUNT(*) FILTER (WHERE remark.amount_is_manual = TRUE)::integer AS manual_line_count,
            COUNT(*) FILTER (WHERE remark.amount_is_manual = FALSE)::integer AS automatic_line_count
          FROM outbound_line_remarks remark
          JOIN warehouse_outbound_lines line ON line.id = remark.line_id AND line.status = 'active'
          WHERE remark.option_id = ?
            AND NOT EXISTS (SELECT 1 FROM month_close_batches batch WHERE batch.settlement_month = LEFT(line.outbound_date, 7) AND batch.locked = 1)
            AND NOT EXISTS (SELECT 1 FROM month_close_snapshots snapshot WHERE snapshot.settlement_month = LEFT(line.outbound_date, 7) AND snapshot.snapshot_type = 'month_close' AND snapshot.locked = 1)`)
          .get<{ line_count: number; manual_line_count: number; automatic_line_count: number }>(optionId)
          ?? { line_count: 0, manual_line_count: 0, automatic_line_count: 0 };
        if (ruleChanged && activeImpact.line_count > 0 && !confirmActiveDraftRecalculation) {
            throw new WorkflowError(409, 'OUTBOUND_RECONCILIATION_PROJECT_CHANGE_CONFIRMATION_REQUIRED',
                `新规则将重算 ${activeImpact.automatic_line_count} 行未锁账草稿；${activeImpact.manual_line_count} 行人工金额保持不变。`, activeImpact);
        }
        if (ruleChanged) {
            const automaticRows = await db.database.prepare(`SELECT line.id
              FROM outbound_line_remarks remark
              JOIN warehouse_outbound_lines line ON line.id = remark.line_id AND line.status = 'active'
              WHERE remark.option_id = ? AND remark.amount_is_manual = FALSE
                AND NOT EXISTS (SELECT 1 FROM month_close_batches batch WHERE batch.settlement_month = LEFT(line.outbound_date, 7) AND batch.locked = 1)
                AND NOT EXISTS (SELECT 1 FROM month_close_snapshots snapshot WHERE snapshot.settlement_month = LEFT(line.outbound_date, 7) AND snapshot.snapshot_type = 'month_close' AND snapshot.locked = 1)
              ORDER BY line.id`).all(optionId) as Array<{ id: string }>;
            for (const candidate of automaticRows) {
                const line = await loadReconciliationLine(db, candidate.id, true);
                if (!line) continue;
                const allocation = allocationsForGroup(await loadAmountGroup(db, line, true)).get(line.id) ?? 0;
                await db.database.prepare(`UPDATE outbound_line_remarks SET imported_allocation_cents = ? WHERE line_id = ?`)
                    .run(allocation, line.id);
            }
        }
        await db.database.prepare(`UPDATE outbound_line_remark_options
          SET label = ?, normalized_label = ?, amount_rule = ?, allow_amount_override = ?, updated_at = CURRENT_TIMESTAMP
          WHERE id = ?`).run(label, normalizedLabel, ruleInput, allowAmountOverride, optionId);
        await db.database.prepare(`UPDATE outbound_line_remarks remark
          SET option_label_snapshot = ?,
              amount_rule_snapshot = CASE WHEN remark.amount_is_manual THEN remark.amount_rule_snapshot ELSE ?::text END,
              reconciled_amount_cents = CASE
                WHEN remark.amount_is_manual THEN remark.reconciled_amount_cents
                WHEN ?::text IN ('manual', 'manual_actual', 'manual_refund') THEN NULL
                WHEN ?::text = 'negate_source' THEN -ABS(remark.imported_allocation_cents)
                WHEN ?::text = 'zero' THEN 0
                ELSE remark.imported_allocation_cents
              END,
              updated_by = ?, updated_at = CURRENT_TIMESTAMP,
              data_json = jsonb_build_object(
                'optionId', remark.option_id, 'label', ?::text,
                'amountRule', CASE WHEN remark.amount_is_manual THEN remark.amount_rule_snapshot ELSE ?::text END,
                'reconciledAmountCents', CASE
                  WHEN remark.amount_is_manual THEN remark.reconciled_amount_cents
                  WHEN ?::text IN ('manual', 'manual_actual', 'manual_refund') THEN NULL
                  WHEN ?::text = 'negate_source' THEN -ABS(remark.imported_allocation_cents)
                  WHEN ?::text = 'zero' THEN 0
                  ELSE remark.imported_allocation_cents
                END,
                'amountIsManual', remark.amount_is_manual
              )
          FROM warehouse_outbound_lines line
          WHERE line.id = remark.line_id AND line.status = 'active' AND remark.option_id = ?
            AND NOT EXISTS (SELECT 1 FROM month_close_batches batch WHERE batch.settlement_month = LEFT(line.outbound_date, 7) AND batch.locked = 1)
            AND NOT EXISTS (SELECT 1 FROM month_close_snapshots snapshot WHERE snapshot.settlement_month = LEFT(line.outbound_date, 7) AND snapshot.snapshot_type = 'month_close' AND snapshot.locked = 1)`)
          .run(label, ruleInput, ruleInput, ruleInput, ruleInput, operator, label, ruleInput, ruleInput, ruleInput, ruleInput, optionId);
        await insertAuditLog(db, operator, '更新出库对账项目', `对账项目 ${optionId}`, {
            optionId, fromLabel: previous.label, label, fromAmountRule: previous.amount_rule,
            amountRule: ruleInput, fromAllowAmountOverride: previous.allow_amount_override, allowAmountOverride
        });
        const updated = await db.database.prepare(`SELECT id, label, amount_rule, allow_amount_override, created_by, created_at, updated_at
          FROM outbound_line_remark_options WHERE id = ?`).get<RemarkOptionRow>(optionId);
        return { ...optionRecord(updated!), recalculation: {
            source: 'draft', activeLineCount: activeImpact.line_count,
            recalculatedLineCount: ruleChanged ? activeImpact.automatic_line_count : 0,
            preservedManualLineCount: activeImpact.manual_line_count
        } };
    });
}

export async function saveOutboundLineRemark(
    db: StagingDatabase,
    lineIdValue: string,
    input: Record<string, unknown>,
    operator: string,
    options: { canManageAmounts?: boolean } = {}
) {
    const lineId = text(lineIdValue);
    const optionId = text(input.optionId ?? input.option_id);
    const canManageAmounts = options.canManageAmounts !== false;
    if (!lineId) fail(422, 'OUTBOUND_REMARK_LINE_REQUIRED', '请选择需要备注的出库行。');
    return await db.transaction(async () => {
        const candidate = await loadReconciliationLine(db, lineId);
        if (!candidate) fail(404, 'OUTBOUND_REMARK_LINE_NOT_FOUND', '需要备注的出库行不存在或已被替换。');
        const settlementMonth = candidate.outbound_date.slice(0, 7);
        // Keep the global lock order aligned with outbound replacement: settlement month before outbound rows.
        // Locking the row first can deadlock with a replacement that already owns the month lock.
        await lockOpenSettlementMonth(db, settlementMonth);
        const line = await loadReconciliationLine(db, lineId, true);
        if (!line) fail(404, 'OUTBOUND_REMARK_LINE_NOT_FOUND', '需要备注的出库行不存在或已被替换。');
        if (line.outbound_date.slice(0, 7) !== settlementMonth) {
            fail(409, 'OUTBOUND_REMARK_LINE_CHANGED', '出库日期已变化，请刷新后重新维护备注。');
        }
        const previous = await db.database.prepare(`SELECT option_id, option_label_snapshot, reconciled_amount_cents
          FROM outbound_line_remarks WHERE line_id = ? FOR UPDATE`).get<{
            option_id: string | null;
            option_label_snapshot: string | null;
            reconciled_amount_cents: number | null;
        }>(line.id);
        const option = optionId
            ? await db.database.prepare(`SELECT id, label, amount_rule, allow_amount_override, created_by, created_at, updated_at
                FROM outbound_line_remark_options WHERE id = ? AND status = 'active' FOR SHARE`).get<RemarkOptionRow>(optionId)
            : undefined;
        if (optionId && !option) fail(422, 'OUTBOUND_REMARK_OPTION_INVALID', '所选备注已停用，请刷新后重新选择。');
        const label = option?.label ?? null;
        const rule = option ? amountRule(option.amount_rule) : 'keep_source';
        if (!canManageAmounts) {
            await db.database.prepare(`INSERT INTO outbound_line_remarks
              (line_id, option_id, option_label_snapshot, amount_rule_snapshot, imported_allocation_cents,
               reconciled_amount_cents, amount_is_manual, updated_by, updated_at, data_json)
              VALUES (?, ?, ?, ?, NULL, NULL, FALSE, ?, CURRENT_TIMESTAMP, ?)
              ON CONFLICT (line_id) DO UPDATE SET option_id = excluded.option_id,
                option_label_snapshot = excluded.option_label_snapshot,
                updated_by = excluded.updated_by, updated_at = CURRENT_TIMESTAMP, data_json = excluded.data_json`).run(
                line.id, option?.id ?? null, label, rule, operator,
                JSON.stringify({ optionId: option?.id ?? null, label, amountRule: rule })
            );
            await insertAuditLog(db, operator, '更新出库行备注', `出库行 ${line.id}`, {
                lineId: line.id, settlementMonth,
                fromOptionId: previous?.option_id ?? null, fromLabel: previous?.option_label_snapshot ?? null,
                optionId: option?.id ?? null, label, preservedFinancialFields: true
            });
            const saved = await db.database.prepare(`SELECT updated_by, updated_at
              FROM outbound_line_remarks WHERE line_id = ?`).get<{ updated_by: string; updated_at: string }>(line.id);
            return {
                lineId: line.id,
                remarkOptionId: option?.id ?? null,
                remarkLabel: label,
                amountRule: line.amount_rule_snapshot ? amountRule(line.amount_rule_snapshot) : undefined,
                remarkUpdatedBy: saved?.updated_by ?? operator,
                remarkUpdatedAt: saved?.updated_at ?? ''
            };
        }
        const group = await loadAmountGroup(db, line, true);
        const allocation = allocationsForGroup(group).get(line.id) ?? 0;
        const amountInput = input.amountInputCents ?? input.amount_input_cents
            ?? (rule === 'manual' ? input.reconciledAmountCents ?? input.reconciled_amount_cents : undefined);
        const resolved = resolvedAmount(rule, allocation, amountInput);
        await db.database.prepare(`INSERT INTO outbound_line_remarks
          (line_id, option_id, option_label_snapshot, amount_rule_snapshot, imported_allocation_cents,
           reconciled_amount_cents, amount_is_manual, updated_by, updated_at, data_json)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, ?)
          ON CONFLICT (line_id) DO UPDATE SET option_id = excluded.option_id,
            option_label_snapshot = excluded.option_label_snapshot, amount_rule_snapshot = excluded.amount_rule_snapshot,
            imported_allocation_cents = excluded.imported_allocation_cents,
            reconciled_amount_cents = excluded.reconciled_amount_cents, amount_is_manual = excluded.amount_is_manual,
            updated_by = excluded.updated_by,
            updated_at = CURRENT_TIMESTAMP, data_json = excluded.data_json`).run(
            line.id, option?.id ?? null, label, rule, allocation, resolved.amount, resolved.manual,
            operator, JSON.stringify({ optionId: option?.id ?? null, label, amountRule: rule, amountInputCents: resolved.inputAmount, reconciledAmountCents: resolved.amount, amountIsManual: resolved.manual })
        );
        await insertAuditLog(db, operator, '更新出库行备注', `出库行 ${line.id}`, {
            lineId: line.id,
            settlementMonth,
            fromOptionId: previous?.option_id ?? null,
            fromLabel: previous?.option_label_snapshot ?? null,
            optionId: option?.id ?? null,
            label,
            amountRule: rule,
            amountChanged: previous?.reconciled_amount_cents !== resolved.amount,
            amountIsManual: resolved.manual
        });
        const saved = await db.database.prepare(`SELECT updated_by, updated_at
          FROM outbound_line_remarks WHERE line_id = ?`).get<{ updated_by: string; updated_at: string }>(line.id);
        return {
            lineId: line.id,
            remarkOptionId: option?.id ?? null,
            remarkLabel: label,
            amountRule: rule,
            importedAllocationCents: allocation,
            amountInputCents: resolved.inputAmount,
            reconciledAmountCents: resolved.amount,
            reconciliationDifferenceCents: resolved.amount - allocation,
            amountIsManual: resolved.manual,
            remarkUpdatedBy: saved?.updated_by ?? operator,
            remarkUpdatedAt: saved?.updated_at ?? ''
        };
    });
}

export async function saveOutboundAmountAllocations(db: StagingDatabase, groupIdValue: string, input: Record<string, unknown>, operator: string) {
    const groupId = text(groupIdValue);
    const submitted = Array.isArray(input.allocations) ? input.allocations : [];
    if (submitted.length === 0) fail(422, 'OUTBOUND_RECONCILIATION_ALLOCATIONS_REQUIRED', '请填写包裹内每行的分配金额。');
    const parsed = submitted.map((item) => {
        const record = item && typeof item === 'object' && !Array.isArray(item) ? item as Record<string, unknown> : {};
        return { lineId: text(record.lineId ?? record.line_id), amount: safeCents(record.amountCents ?? record.amount_cents, '分配金额', true)! };
    });
    if (parsed.some((item) => !item.lineId || item.amount < 0)) fail(422, 'OUTBOUND_RECONCILIATION_ALLOCATION_INVALID', '分配金额必须是非负数，并对应有效出库明细。');
    if (new Set(parsed.map((item) => item.lineId)).size !== parsed.length) fail(422, 'OUTBOUND_RECONCILIATION_ALLOCATION_DUPLICATE', '同一出库明细不能重复分配。');
    return await db.transaction(async () => {
        const target = await loadReconciliationLine(db, parsed[0]!.lineId);
        if (!target) fail(404, 'OUTBOUND_RECONCILIATION_LINE_NOT_FOUND', '需要分配金额的出库明细不存在或已被替换。');
        await lockOpenSettlementMonth(db, target.outbound_date.slice(0, 7));
        const group = await loadAmountGroup(db, target, true);
        if (group.length < 2 || outboundAmountGroupId(groupIdentity(target)) !== groupId) fail(409, 'OUTBOUND_RECONCILIATION_GROUP_CHANGED', '包裹明细已经变化，请刷新后重新分配。');
        const expectedIds = new Set(group.map((row) => row.id));
        if (parsed.length !== group.length || parsed.some((item) => !expectedIds.has(item.lineId))) fail(409, 'OUTBOUND_RECONCILIATION_GROUP_INCOMPLETE', '必须同时提交当前包裹的全部出库明细。');
        const sourceAmounts = new Set(group.map(sourceAmountCents).filter((value): value is number => value !== undefined));
        if (sourceAmounts.size !== 1) fail(409, 'OUTBOUND_RECONCILIATION_SOURCE_AMOUNT_CONFLICT', '当前包裹导入金额不完整或不一致，请先处理金额问题。');
        const sourceAmount = [...sourceAmounts][0]!;
        const total = parsed.reduce((sum, item) => sum + item.amount, 0);
        if (total !== sourceAmount) fail(422, 'OUTBOUND_RECONCILIATION_ALLOCATION_TOTAL_MISMATCH', `分配金额合计必须等于包裹导入金额 ${(sourceAmount / 100).toFixed(2)} 元。`);
        const byId = new Map(parsed.map((item) => [item.lineId, item.amount]));
        for (const row of group) {
            const allocation = byId.get(row.id)!;
            const rule = amountRule(row.amount_rule_snapshot);
            const currentReconciled = Number.isSafeInteger(row.reconciled_amount_cents) ? Number(row.reconciled_amount_cents) : undefined;
            const manual = Boolean(row.amount_is_manual);
            const previousAllocation = Number.isSafeInteger(row.imported_allocation_cents) ? Number(row.imported_allocation_cents) : allocation;
            const manualInput = rule === 'manual_refund' && manual && currentReconciled !== undefined
                ? previousAllocation - currentReconciled
                : (rule === 'manual_actual' || rule === 'manual') && manual ? currentReconciled : undefined;
            const reconciled = manualInput !== undefined
                ? resolvedAmount(rule, allocation, manualInput).amount
                : manual && currentReconciled !== undefined ? currentReconciled : calculatedAmount(rule, allocation);
            await db.database.prepare(`INSERT INTO outbound_line_remarks
              (line_id, option_id, option_label_snapshot, amount_rule_snapshot, imported_allocation_cents,
               allocation_is_explicit, reconciled_amount_cents, amount_is_manual, updated_by, updated_at, data_json)
              VALUES (?, ?, ?, ?, ?, TRUE, ?, ?, ?, CURRENT_TIMESTAMP, ?)
              ON CONFLICT (line_id) DO UPDATE SET imported_allocation_cents = excluded.imported_allocation_cents,
                allocation_is_explicit = TRUE,
                reconciled_amount_cents = excluded.reconciled_amount_cents, updated_by = excluded.updated_by,
                updated_at = CURRENT_TIMESTAMP, data_json = excluded.data_json`).run(
                row.id, row.option_id, row.option_label_snapshot, rule, allocation, reconciled, manual, operator,
                JSON.stringify({ optionId: row.option_id, label: row.option_label_snapshot, amountRule: rule, importedAllocationCents: allocation, reconciledAmountCents: reconciled, amountIsManual: manual })
            );
        }
        await insertAuditLog(db, operator, '分配出库包裹金额', `金额组 ${groupId}`, {
            groupId,
            settlementMonth: target.outbound_date.slice(0, 7),
            allocationLineIds: parsed.map((item) => item.lineId),
            allocationLineCount: parsed.length
        });
        return { groupId, sourceAmountCents: sourceAmount, allocations: parsed };
    });
}
