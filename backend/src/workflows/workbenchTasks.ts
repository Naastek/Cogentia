import type { AuthenticatedUser } from '../db/types.js';
import type { StagingDatabase } from '../db/connection.js';
import { listContentVideos } from './contentManagement.js';
import { listSalesExceptions, type SalesExceptionFilters } from './salesData/exceptions.js';

export type WorkbenchTaskStatus = 'available' | 'empty' | 'unavailable' | 'error';
export type WorkbenchTaskKind =
  | 'reconciliation_waiting_platform'
  | 'reconciliation_waiting_outbound'
  | 'sales_amount_attribution_pending'
  | 'sales_price_missing'
  | 'sales_identity_conflict'
  | 'goods_correction_pending'
  | 'content_identity_unmatched'
  | 'content_identity_pending'
  | 'warehouse_snapshot_missing';

export type WorkbenchTaskScope = {
  dateBasis: 'settlement_month' | 'content_identity_status' | 'goods_correction_status' | 'current_warehouse_snapshot';
  period: string | null;
  allowedFilters: readonly string[];
  filters: Readonly<Record<string, string>>;
};

export type WorkbenchTask = {
  kind: WorkbenchTaskKind;
  title: string;
  objectType: 'sales_order' | 'goods' | 'content_video' | 'warehouse';
  unit: 'orders' | 'goods' | 'videos' | 'warehouses';
  reason: string;
  count: number | null;
  status: WorkbenchTaskStatus;
  scope: WorkbenchTaskScope;
  deepLink: string;
};

export type WorkbenchTasksResult = {
  month: string | null;
  tasks: WorkbenchTask[];
};

export type WorkbenchTaskActor = Pick<AuthenticatedUser, 'id' | 'roleId' | 'permissions' | 'visiblePages'>;
export type WorkbenchTaskQuery = { month?: unknown };

export class WorkbenchTaskQueryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkbenchTaskQueryError';
  }
}

const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/;

function normalizedMonth(value: unknown) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'string' && monthPattern.test(value)) return value;
  throw new WorkbenchTaskQueryError('month 必须是 YYYY-MM。');
}

function canAccess(actor: WorkbenchTaskActor, permission: string) {
  return actor.permissions.includes(permission);
}

function queryString(filters: Readonly<Record<string, string>>) {
  const params = new URLSearchParams(filters);
  const query = params.toString();
  return query ? `?${query}` : '';
}

function task(input: Omit<WorkbenchTask, 'count' | 'status'>, count: number): WorkbenchTask {
  return { ...input, count, status: count > 0 ? 'available' : 'empty' };
}

function erroredTask(input: Omit<WorkbenchTask, 'count' | 'status'>): WorkbenchTask {
  return { ...input, count: null, status: 'error' };
}

async function isolatedTask(
  input: Omit<WorkbenchTask, 'count' | 'status'>,
  readCount: () => Promise<number>
): Promise<WorkbenchTask> {
  try {
    return task(input, await readCount());
  } catch {
    // Each source is read independently. A failed source must never turn into an
    // empty queue, and it must not abort the other task sources.
    return erroredTask(input);
  }
}

function salesTask(input: {
  kind: Extract<WorkbenchTaskKind, `reconciliation_${string}` | `sales_${string}`>;
  title: string;
  reason: string;
  state: string;
  month: string | null;
}) {
  const filters = { ...(input.month ? { month: input.month } : {}), state: input.state };
  return {
    kind: input.kind,
    title: input.title,
    objectType: 'sales_order' as const,
    unit: 'orders' as const,
    reason: input.reason,
    scope: {
      dateBasis: 'settlement_month' as const,
      period: input.month,
      allowedFilters: ['month', 'state'],
      filters
    },
    deepLink: `/sales/exceptions${queryString(filters)}`
  };
}

async function salesExceptionCount(database: StagingDatabase, month: string | null, state: string) {
  const filters: SalesExceptionFilters = { state, page: 1, pageSize: 1 };
  if (month) filters.month = month;
  return (await listSalesExceptions(database, filters, false)).total;
}

async function goodsCorrectionCount(database: StagingDatabase) {
  const row = await database.database.prepare(`SELECT COUNT(*)::int AS count FROM (
    SELECT id
    FROM sales_units_optional
    WHERE status <> 'archived' AND status <> '已归档'
      AND COALESCE(data_json ->> 'codeReviewStatus', 'pending') = 'pending'
    UNION ALL
    SELECT id
    FROM sales_units
    WHERE status <> 'archived' AND status <> '已归档'
      AND COALESCE(data_json ->> 'codeReviewStatus', 'confirmed') = 'pending'
  ) pending_goods`).get<{ count: number }>();
  return Number(row?.count ?? 0);
}

export async function getWorkbenchTasks(
  database: StagingDatabase,
  actor: WorkbenchTaskActor,
  query: WorkbenchTaskQuery = {}
): Promise<WorkbenchTasksResult> {
  const month = normalizedMonth(query.month);
  const tasks: Array<Promise<WorkbenchTask>> = [];

  if (canAccess(actor, 'salesData.view')) {
    const sales = [
      ['reconciliation_waiting_platform', '待补平台订单', '仓库出库已有记录，等待平台订单匹配。', 'waiting_platform'],
      ['reconciliation_waiting_outbound', '待补仓库出库', '平台订单已有记录，等待仓库出库匹配。', 'waiting_outbound'],
      ['sales_amount_attribution_pending', '销售金额归属待处理', '组合货品的销售金额尚未完成归属。', 'amount_attribution_pending'],
      ['sales_price_missing', '销售金额依据缺失', '订单缺少可用的经销商价格依据。', 'price_missing'],
      ['sales_identity_conflict', '销售身份冲突', '订单或来源身份冲突，不能作为同一销售事实处理。', 'identity_conflict']
    ] as const;
    for (const [kind, title, reason, state] of sales) {
      const definition = salesTask({ kind, title, reason, state, month });
      tasks.push(isolatedTask(definition, () => salesExceptionCount(database, month, state)));
    }
  }

  if (canAccess(actor, 'salesUnit.edit')) {
    const definition: Omit<WorkbenchTask, 'count' | 'status'> = {
      kind: 'goods_correction_pending',
      title: '待校正货品',
      objectType: 'goods',
      unit: 'goods',
      reason: '活跃货品仍缺少已确认的编号或组成关系。',
      scope: { dateBasis: 'goods_correction_status', period: null, allowedFilters: ['workspace'], filters: { workspace: 'pending' } },
      deepLink: '/goods?workspace=pending'
    };
    tasks.push(isolatedTask(definition, () => goodsCorrectionCount(database)));
  }

  if (canAccess(actor, 'content.view')) {
    for (const [kind, title, identityStatus, reason] of [
      ['content_identity_unmatched', '未匹配内容映射', 'unmatched', '内容视频尚未关联外部身份。'],
      ['content_identity_pending', '待确认内容映射', 'pending', '内容视频已有外部身份，仍待确认。']
    ] as const) {
      const filters = { identityStatus };
      const definition: Omit<WorkbenchTask, 'count' | 'status'> = {
        kind,
        title,
        objectType: 'content_video',
        unit: 'videos',
        reason,
        scope: { dateBasis: 'content_identity_status', period: null, allowedFilters: ['identityStatus'], filters },
        deepLink: `/content/videos${queryString(filters)}`
      };
      tasks.push(isolatedTask(definition, async () => (await listContentVideos(database, { ...filters, page: 1, pageSize: 1 }, { canViewMetrics: false })).total));
    }
  }

  if (canAccess(actor, 'inventory.view')) {
    tasks.push((async () => {
      try {
        const row = await database.database.prepare(`WITH latest_snapshot AS (
          SELECT MAX(cutoff_date) AS cutoff_date FROM (
            SELECT cutoff_date FROM inventory_snapshots
            UNION ALL SELECT cutoff_date FROM warehouse_goods_inventory_snapshots
          ) snapshots
        )
        SELECT latest_snapshot.cutoff_date, COUNT(*)::int AS count
        FROM warehouses warehouse
        CROSS JOIN latest_snapshot
        WHERE warehouse.status IN ('active', '启用')
          AND (latest_snapshot.cutoff_date IS NULL OR (
            NOT EXISTS (
              SELECT 1 FROM inventory_snapshots snapshot
              WHERE snapshot.warehouse_id = warehouse.id AND snapshot.cutoff_date = latest_snapshot.cutoff_date
            )
            AND NOT EXISTS (
              SELECT 1 FROM warehouse_goods_inventory_snapshots goods_snapshot
              WHERE goods_snapshot.warehouse_id = warehouse.id AND goods_snapshot.cutoff_date = latest_snapshot.cutoff_date
            )
          ))
        GROUP BY latest_snapshot.cutoff_date`).get<{ count: number; cutoff_date: string | null }>();
        const cutoffDate = row?.cutoff_date ?? null;
        const filters = { workspace: 'warehouses', snapshot: 'missing', ...(cutoffDate ? { cutoffDate } : {}) };
        return task({
          kind: 'warehouse_snapshot_missing',
          title: '缺少库存快照的仓库',
          objectType: 'warehouse',
          unit: 'warehouses',
          reason: cutoffDate ? '启用仓库缺少当前最新日期的库存快照。' : '尚未保存任何库存快照，无法确定当前快照日期。',
          scope: { dateBasis: 'current_warehouse_snapshot', period: cutoffDate, allowedFilters: ['workspace', 'snapshot', 'cutoffDate'], filters },
          deepLink: `/inventory${queryString(filters)}`
        }, Number(row?.count ?? 0));
      } catch {
        const filters = { workspace: 'warehouses', snapshot: 'missing' };
        return erroredTask({
          kind: 'warehouse_snapshot_missing',
          title: '缺少库存快照的仓库',
          objectType: 'warehouse',
          unit: 'warehouses',
          reason: '库存快照来源暂时不可用。',
          scope: { dateBasis: 'current_warehouse_snapshot', period: null, allowedFilters: ['workspace', 'snapshot', 'cutoffDate'], filters },
          deepLink: `/inventory${queryString(filters)}`
        });
      }
    })());
  }

  return { month, tasks: await Promise.all(tasks) };
}
