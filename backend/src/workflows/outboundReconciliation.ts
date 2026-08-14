import { randomUUID } from 'node:crypto';
import { insertAuditLog } from '../audit/requestAuditContext.js';
import type { StagingDatabase } from '../db/connection.js';
import { WorkflowError } from './trialWorkflows.js';

type RemarkOptionRow = {
    id: string;
    label: string;
    created_by: string;
    created_at: string;
    updated_at: string;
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

function optionRecord(row: RemarkOptionRow) {
    return {
        id: row.id,
        label: row.label,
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
    const rows = await db.database.prepare(`SELECT id, label, created_by, created_at, updated_at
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
    return await db.transaction(async () => {
        await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`outbound-remark-option:${normalizedLabel}`]);
        const existing = await db.database.prepare(`SELECT id, label, created_by, created_at, updated_at
          FROM outbound_line_remark_options
          WHERE normalized_label = ? AND status = 'active'
          FOR UPDATE`).get<RemarkOptionRow>(normalizedLabel);
        if (existing) return optionRecord(existing);
        const id = `ORO-${randomUUID().slice(0, 10).toUpperCase()}`;
        await db.database.prepare(`INSERT INTO outbound_line_remark_options
          (id, label, normalized_label, status, created_by, created_at, updated_at)
          VALUES (?, ?, ?, 'active', ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`).run(id, label, normalizedLabel, operator);
        await insertAuditLog(db, operator, '创建出库备注选项', `备注选项 ${id}`, { optionId: id, label });
        const created = await db.database.prepare(`SELECT id, label, created_by, created_at, updated_at
          FROM outbound_line_remark_options WHERE id = ?`).get<RemarkOptionRow>(id);
        if (!created) throw new Error('Created outbound remark option could not be read back.');
        return optionRecord(created);
    });
}

export async function saveOutboundLineRemark(db: StagingDatabase, lineIdValue: string, input: Record<string, unknown>, operator: string) {
    const lineId = text(lineIdValue);
    const optionId = text(input.optionId ?? input.option_id);
    if (!lineId) fail(422, 'OUTBOUND_REMARK_LINE_REQUIRED', '请选择需要备注的出库行。');
    return await db.transaction(async () => {
        const candidate = await db.database.prepare(`SELECT id, outbound_date
          FROM warehouse_outbound_lines
          WHERE id = ? AND status = 'active'`).get<{ id: string; outbound_date: string }>(lineId);
        if (!candidate) fail(404, 'OUTBOUND_REMARK_LINE_NOT_FOUND', '需要备注的出库行不存在或已被替换。');
        const settlementMonth = candidate.outbound_date.slice(0, 7);
        // Keep the global lock order aligned with outbound replacement: settlement month before outbound rows.
        // Locking the row first can deadlock with a replacement that already owns the month lock.
        await lockOpenSettlementMonth(db, settlementMonth);
        const line = await db.database.prepare(`SELECT id, outbound_date
          FROM warehouse_outbound_lines
          WHERE id = ? AND status = 'active'
          FOR UPDATE`).get<{ id: string; outbound_date: string }>(lineId);
        if (!line) fail(404, 'OUTBOUND_REMARK_LINE_NOT_FOUND', '需要备注的出库行不存在或已被替换。');
        if (line.outbound_date.slice(0, 7) !== settlementMonth) {
            fail(409, 'OUTBOUND_REMARK_LINE_CHANGED', '出库日期已变化，请刷新后重新维护备注。');
        }
        const previous = await db.database.prepare(`SELECT option_id, option_label_snapshot
          FROM outbound_line_remarks WHERE line_id = ? FOR UPDATE`).get<{ option_id: string | null; option_label_snapshot: string | null }>(line.id);
        const option = optionId
            ? await db.database.prepare(`SELECT id, label, created_by, created_at, updated_at
                FROM outbound_line_remark_options WHERE id = ? AND status = 'active'`).get<RemarkOptionRow>(optionId)
            : undefined;
        if (optionId && !option) fail(422, 'OUTBOUND_REMARK_OPTION_INVALID', '所选备注已停用，请刷新后重新选择。');
        const label = option?.label ?? null;
        await db.database.prepare(`INSERT INTO outbound_line_remarks
          (line_id, option_id, option_label_snapshot, updated_by, updated_at, data_json)
          VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP, ?)
          ON CONFLICT (line_id) DO UPDATE SET option_id = excluded.option_id,
            option_label_snapshot = excluded.option_label_snapshot, updated_by = excluded.updated_by,
            updated_at = CURRENT_TIMESTAMP, data_json = excluded.data_json`).run(
            line.id, option?.id ?? null, label, operator, JSON.stringify({ optionId: option?.id ?? null, label })
        );
        await insertAuditLog(db, operator, label ? '更新出库行备注' : '清除出库行备注', `出库行 ${line.id}`, {
            lineId: line.id,
            settlementMonth,
            fromOptionId: previous?.option_id ?? null,
            fromLabel: previous?.option_label_snapshot ?? null,
            optionId: option?.id ?? null,
            label
        });
        const saved = await db.database.prepare(`SELECT updated_by, updated_at
          FROM outbound_line_remarks WHERE line_id = ?`).get<{ updated_by: string; updated_at: string }>(line.id);
        return {
            lineId: line.id,
            remarkOptionId: option?.id ?? null,
            remarkLabel: label,
            remarkUpdatedBy: saved?.updated_by ?? operator,
            remarkUpdatedAt: saved?.updated_at ?? ''
        };
    });
}
