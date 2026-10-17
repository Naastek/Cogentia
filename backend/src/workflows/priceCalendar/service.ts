import { z } from 'zod';
import { isDeepStrictEqual } from 'node:util';
import type { StagingDatabase } from '../../db/connection.js';
import { PriceCalendarError, days, invalid, validatePlan, type PricePlan } from './model.js';

const empty: PricePlan = { listings: [], rules: [] };
function fail(status: number, code: string, message: string): never { throw new PriceCalendarError(status, code, message); }
export async function priceCalendarCatalog(db: StagingDatabase) {
  const products = await db.database.prepare(`SELECT product_id AS id, product_code AS code, product_name AS name,
    COALESCE(data_json->>'specification','') AS specification, COALESCE(data_json->>'brandName','') AS brand, status
    FROM products ORDER BY product_name,product_code,product_id`).all();
  const shops = await db.database.prepare(`SELECT id,platform,shop AS name,status FROM platform_shops ORDER BY platform,shop,id`).all();
  return { products, shops };
}
export async function getPriceCalendar(db: StagingDatabase, shopId: string) {
  const shop = await db.database.prepare('SELECT id,status FROM platform_shops WHERE id=?').get<{id:string;status:string}>(shopId);
  if (!shop) fail(404, 'PRICE_CALENDAR_SHOP_NOT_FOUND', '店铺不存在，请刷新店铺列表。');
  const row = await db.database.prepare('SELECT version,data_json,created_at::text AS updated_at FROM price_calendar_plans WHERE shop_id=? ORDER BY version DESC LIMIT 1')
    .get<{version:number;data_json:string;updated_at:string}>(shopId);
  const locks = await db.database.prepare(`SELECT settlement_month AS month FROM month_close_batches WHERE locked=1
    UNION SELECT settlement_month AS month FROM month_close_snapshots WHERE snapshot_type='month_close' AND locked=1`).all<{month:string}>();
  return { shopId, version: row?.version ?? 0, plan: row ? JSON.parse(row.data_json) as PricePlan : empty,
    updatedAt: row?.updated_at ?? null, lockedMonths: locks.map(row => row.month), archived: shop.status === '已归档' || shop.status === 'archived' };
}
export async function validateCalendarProducts(db: StagingDatabase, plan: PricePlan) {
  const productIds = [...new Set([...plan.listings.map(row => row.productId), ...plan.rules.flatMap(rule => rule.productIds)])];
  if (!productIds.length) return;
  const found = await db.database.prepare('SELECT product_id FROM products WHERE product_id=ANY(?::text[])').all<{product_id:string}>(productIds);
  if (found.length !== productIds.length) invalid('包含已不存在的产品或规格，请刷新产品目录。');
}
function affectedMonths(oldPlan: PricePlan, newPlan: PricePlan) {
  const changed: Array<{from:string;to:string}> = [];
  const oldRows = [...oldPlan.listings, ...oldPlan.rules], newRows = [...newPlan.listings, ...newPlan.rules];
  // PostgreSQL JSONB may reorder object keys; compare values, not serialization.
  for (const row of oldRows) if (!isDeepStrictEqual(row, newRows.find(next => next.id === row.id))) changed.push(row);
  for (const row of newRows) if (!isDeepStrictEqual(row, oldRows.find(prior => prior.id === row.id))) changed.push(row);
  // Insertion/removal is already covered above. Existing rules only change
  // calculation order when their relative order reverses in a shared scenario.
  // Do not make a new October rule rewrite an untouched, locked September.
  const common = oldPlan.rules.filter(rule => !rule.archived && newPlan.rules.some(next => next.id === rule.id && !next.archived));
  const newIndices = new Map(newPlan.rules.map((rule, index) => [rule.id, index]));
  for (let i = 0; i < common.length; i++) for (let j = i + 1; j < common.length; j++) {
    const first = common[i]!, second = common[j]!;
    if (newIndices.get(first.id)! < newIndices.get(second.id)!) continue;
    if (!first.audiences.some(audience => second.audiences.includes(audience))) continue;
    if (first.productIds.length && second.productIds.length && !first.productIds.some(id => second.productIds.includes(id))) continue;
    const from = first.from > second.from ? first.from : second.from;
    const to = first.to < second.to ? first.to : second.to;
    if (from <= to) changed.push({ from, to });
  }
  return [...new Set(changed.flatMap(row => days(row.from, row.to).map(day => day.slice(0, 7))))].sort();
}
export async function savePriceCalendar(db: StagingDatabase, shopId: string, input: unknown, actorId: string) {
  const envelope = z.object({ expectedVersion: z.number().int().nonnegative(), plan: z.unknown() }).strict().safeParse(input);
  if (!envelope.success) invalid('保存版本无效，请刷新后重试。');
  const plan = validatePlan(envelope.data.plan);
  return db.transaction(async () => {
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`price-calendar:${shopId}`]);
    await db.query('SELECT id FROM platform_shops WHERE id=$1 FOR SHARE', [shopId]);
    const current = await getPriceCalendar(db, shopId);
    if (current.archived) fail(409, 'PRICE_CALENDAR_SHOP_ARCHIVED', '店铺已归档，不能修改价格日历。');
    if (current.version !== envelope.data.expectedVersion) fail(409, 'PRICE_CALENDAR_CHANGED', '价格日历已被其他人更新，请刷新后重新编辑。');
    for (const month of affectedMonths(current.plan, plan)) {
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`settlement-month:${month}`]);
      const lock = await db.database.prepare(`SELECT 1 AS present FROM month_close_batches WHERE settlement_month=? AND locked=1
        UNION ALL SELECT 1 AS present FROM month_close_snapshots WHERE settlement_month=? AND snapshot_type='month_close' AND locked=1 LIMIT 1`).get(month, month);
      if (lock) fail(409, 'SETTLEMENT_MONTH_LOCKED', `${month} 已锁定，不能修改影响该月份的上架价、活动或顺序。`);
    }
    await validateCalendarProducts(db, plan);
    const productIds = [...new Set([...plan.listings.map(row => row.productId), ...plan.rules.flatMap(rule => rule.productIds)])];
    for (const productId of productIds) await db.database.prepare('INSERT INTO price_calendar_product_links(shop_id,product_id) VALUES(?,?) ON CONFLICT DO NOTHING').run(shopId, productId);
    await db.database.prepare('INSERT INTO price_calendar_plans(shop_id,version,data_json,actor_id) VALUES(?,?,?,?)').run(shopId, current.version + 1, JSON.stringify(plan), actorId);
    return getPriceCalendar(db, shopId);
  });
}
