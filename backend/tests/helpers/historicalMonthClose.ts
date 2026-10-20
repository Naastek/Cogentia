import type { StagingDatabase } from '../../src/db/connection.js';

/** Synthetic historical records only; no retired month-close write API is invoked. */
export async function seedHistoricalMonthClose(db: StagingDatabase, month: string) {
  const data = { id: `MC-HISTORY-${month}`, settlementMonth: month, locked: true, status: '已锁账' };
  await db.query(`INSERT INTO month_close_batches (id, settlement_month, locked, status, diff_json, data_json)
    VALUES ($1, $2, 1, '已锁账', '{}', $3)`, [data.id, month, JSON.stringify(data)]);
  await db.query(`INSERT INTO month_close_snapshots (id, settlement_month, locked, snapshot_type, data_json)
    VALUES ($1, $2, 1, 'month_close', $3)`, [`SNAP-HISTORY-${month}`, month, JSON.stringify(data)]);
  return data;
}
