import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { StagingDatabase } from '../db/connection.js';

export const outboundCoverageSchemaSql = [
  `CREATE TABLE IF NOT EXISTS outbound_coverage_plans (
    business_date TEXT NOT NULL, version INTEGER NOT NULL, data_json JSONB NOT NULL,
    actor_id TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (business_date, version)
  )`,
  `CREATE TABLE IF NOT EXISTS outbound_coverage_confirmations (
    id TEXT PRIMARY KEY, business_date TEXT NOT NULL, plan_version INTEGER NOT NULL,
    warehouse_id TEXT NOT NULL, outcome TEXT NOT NULL CHECK (outcome IN ('complete','zero')),
    source_token TEXT NOT NULL, actor_id TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS idx_outbound_coverage_confirmations_date ON outbound_coverage_confirmations(business_date,plan_version,warehouse_id,created_at DESC)`
];

export class OutboundCoverageError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}
function fail(status: number, code: string, message: string): never { throw new OutboundCoverageError(status, code, message); }
export const coverageDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === value;
});
const planSchema = z.object({
  expectedVersion: z.number().int().nonnegative(),
  warehouseIds: z.array(z.string().trim().min(1).max(120)).min(1).max(200),
  timeZone: z.string().min(1).max(100),
  cutoffLocal: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/),
  scopeConfirmed: z.literal(true),
  catalogToken: z.string().regex(/^[a-f0-9]{64}$/).optional()
}).strict();
type Warehouse = { id:string; name:string; status:string };
type Plan = {
  warehouseIds:string[]; timeZone:string; cutoffLocal:string; cutoffAt:string;
  schemaVersion?:2; warehouseSnapshots?:Array<Warehouse & {snapshotAt:string}>;
  configurationBatchId?:string; effectiveRange?:{from:string;to:string}; catalogToken?:string;
};
function warehouseCatalogToken(warehouses:Warehouse[]) {
  return createHash('sha256').update(JSON.stringify([...warehouses].sort((a,b)=>a.id.localeCompare(b.id)))).digest('hex');
}
async function warehouseCatalog(db:StagingDatabase,lock=false) {
  return db.database.prepare(`SELECT id,name,status FROM warehouses ORDER BY id${lock?' FOR SHARE':''}`).all<Warehouse>();
}
function snapshotPlan(plan:Plan,warehouses:Warehouse[],batchId:string,range:{from:string;to:string},snapshotAt:string):Plan {
  const selected=plan.warehouseIds.map(id=>warehouses.find(row=>row.id===id));
  if(selected.some(row=>!row)) fail(422,'OUTBOUND_COVERAGE_WAREHOUSE_INVALID','应到范围包含不存在的仓库。');
  return {...plan,schemaVersion:2,warehouseSnapshots:selected.map(row=>({...row!,snapshotAt})),
    configurationBatchId:batchId,effectiveRange:range,catalogToken:warehouseCatalogToken(warehouses)};
}
type PlanRow = { version: number; data_json: string };

function dates(from: unknown, to: unknown) {
  const a=coverageDate.safeParse(from), b=coverageDate.safeParse(to);
  if (!a.success || !b.success || a.data > b.data) fail(422,'OUTBOUND_COVERAGE_DATE_INVALID','请选择有效的业务日期范围。');
  const count=(Date.parse(b.data)-Date.parse(a.data))/86400000+1;
  if (count>366) fail(422,'OUTBOUND_COVERAGE_DATE_INVALID','核验范围不能超过 366 天。');
  return Array.from({length:count},(_,i)=>new Date(Date.parse(a.data)+i*86400000).toISOString().slice(0,10));
}

/** Reject nonexistent and ambiguous local times; never guess a DST offset. */
function cutoffInstant(local: string, timeZone: string) {
  let formatter: Intl.DateTimeFormat;
  try { formatter=new Intl.DateTimeFormat('sv-SE',{timeZone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}); }
  catch { return fail(422,'OUTBOUND_COVERAGE_TIME_INVALID','请选择有效时区。'); }
  const date=local.slice(0,10), hour=Number(local.slice(11,13)), minute=Number(local.slice(14,16));
  if (!coverageDate.safeParse(date).success || hour>23 || minute>59) fail(422,'OUTBOUND_COVERAGE_TIME_INVALID','截止时间无效。');
  const target=Date.parse(`${local}:00Z`);
  const rendered=(instant:number)=>formatter.format(new Date(instant)).replace(' ','T');
  const candidates=new Set<number>();
  // All IANA offsets use whole minutes for contemporary business dates.
  for(let offset=-14*60;offset<=14*60;offset++) {
    const instant=target+offset*60000;
    if(rendered(instant)===local) candidates.add(instant);
  }
  if(candidates.size!==1) fail(422,'OUTBOUND_COVERAGE_TIME_INVALID','该时区的截止时间不存在或重复，请选择其他时刻。');
  return new Date([...candidates][0]!).toISOString();
}

async function currentPlan(db:StagingDatabase,date:string) {
  return db.database.prepare('SELECT version,data_json FROM outbound_coverage_plans WHERE business_date=? ORDER BY version DESC LIMIT 1').get<PlanRow>(date);
}
type CoverageContext = Awaited<ReturnType<typeof loadCoverageContext>>;
async function loadCoverageContext(db: StagingDatabase, from: string, to: string) {
  const plans = await db.database.prepare(`SELECT DISTINCT ON (business_date) business_date,version,data_json
    FROM outbound_coverage_plans WHERE business_date>=? AND business_date<=? ORDER BY business_date,version DESC`)
    .all<PlanRow & {business_date:string}>(from,to);
  const rows = await db.database.prepare(`SELECT line.outbound_date, line.warehouse_id, COUNT(*) AS count,
    md5(string_agg(md5(row_to_json(line)::text || batch.status || COALESCE(batch.posted_at::text,'')),'' ORDER BY line.id)) AS token
    FROM warehouse_outbound_lines line JOIN warehouse_outbound_import_batches batch ON batch.id=line.batch_id
    WHERE line.outbound_date>=? AND line.outbound_date<=? AND line.status='active' AND batch.status='confirmed'
    GROUP BY line.outbound_date,line.warehouse_id`).all<{outbound_date:string;warehouse_id:string;count:number;token:string}>(from,to);
  const unsupported = await db.database.prepare(`SELECT DISTINCT line.outbound_date FROM warehouse_outbound_lines line
    LEFT JOIN warehouse_outbound_import_batches batch ON batch.id=line.batch_id
    WHERE line.outbound_date>=? AND line.outbound_date<=? AND line.status='active' AND (batch.status IS NULL OR batch.status<>'confirmed')`)
    .all<{outbound_date:string}>(from,to);
  const pending = await db.database.prepare("SELECT 1 AS present FROM warehouse_outbound_import_batches WHERE status IN ('confirming','reconciling') LIMIT 1").get();
  const confirmations = await db.database.prepare(`SELECT DISTINCT ON (business_date,plan_version,warehouse_id)
    business_date,plan_version,warehouse_id,outcome,source_token,created_at::text AS confirmed_at
    FROM outbound_coverage_confirmations WHERE business_date>=? AND business_date<=?
    ORDER BY business_date,plan_version,warehouse_id,created_at DESC,id DESC`)
    .all<{business_date:string;plan_version:number;warehouse_id:string;outcome:'complete'|'zero';source_token:string;confirmed_at:string}>(from,to);
  const warehouses = await warehouseCatalog(db);
  return {plans,rows,unsupported,pending,confirmations,warehouses};
}
function token(date:string,warehouse:string,count:number,source:string) {
  return createHash('sha256').update(JSON.stringify([date,warehouse,count,source])).digest('hex');
}

function coverageDay(context: CoverageContext,date:string,now:Date) {
  const record=context.plans.find(row=>row.business_date===date);
  const plan=record ? JSON.parse(record.data_json) as Plan : null;
  const rows=context.rows.filter(row=>row.outbound_date===date);
  const blocked=Boolean(context.pending) || context.unsupported.some(row=>row.outbound_date===date);
  const confirmations=context.confirmations.filter(row=>row.business_date===date && row.plan_version===record?.version);
  const warehouses=context.warehouses;
  const deadlinePassed=Boolean(plan && now.getTime()>=Date.parse(plan.cutoffAt));
  const unexpectedWarehouseIds=rows.filter(row=>!plan?.warehouseIds.includes(row.warehouse_id)).map(row=>row.warehouse_id);
  const expected=(plan?.warehouseIds??[]).map(warehouseId=>{
    const row=rows.find(item=>item.warehouse_id===warehouseId);
    const lineCount=Number(row?.count??0), sourceToken=token(date,warehouseId,lineCount,row?.token??'');
    const confirmation=confirmations.find(item=>item.warehouse_id===warehouseId);
    const state=!deadlinePassed ? 'before_cutoff' : blocked ? 'source_pending' : !confirmation ? 'unverified'
      : confirmation.source_token!==sourceToken ? 'source_changed' : 'verified';
    const snapshot=plan?.warehouseSnapshots?.find(w=>w.id===warehouseId);
    const current=warehouses.find(w=>w.id===warehouseId);
    const observedState=blocked?'source_pending':lineCount>0?'imported':'no_valid_import';
    return {warehouseId,warehouseName:snapshot?.name??current?.name??warehouseId,
      warehouseNameSource:snapshot?'configuration_snapshot':'current_catalog',warehouseStatus:snapshot?.status??current?.status??null,
      observedState,zeroActivityConfirmed:state==='verified'&&confirmation?.outcome==='zero',lineCount,sourceToken,state,
      outcome:confirmation?.outcome??null,confirmedAt:confirmation?.confirmed_at??null};
  });
  const verified=Boolean(plan && expected.length && !blocked && !unexpectedWarehouseIds.length && expected.every(row=>row.state==='verified'));
  const reasonCodes:string[]=[];
  if(!plan)reasonCodes.push('plan_missing');
  if(plan&&!deadlinePassed)reasonCodes.push('before_cutoff');
  if(blocked)reasonCodes.push('source_pending');
  if(plan?.warehouseIds.some(id=>!confirmations.some(row=>row.warehouse_id===id)))reasonCodes.push('confirmation_missing');
  if(expected.some(row=>confirmations.some(c=>c.warehouse_id===row.warehouseId&&c.source_token!==row.sourceToken)))reasonCodes.push('source_changed');
  if(plan&&unexpectedWarehouseIds.length)reasonCodes.push('unexpected_warehouse');
  const catalogToken=warehouseCatalogToken(warehouses);
  return {businessDate:date,version:record?.version??0,plan,warehouses,expected,unexpectedWarehouseIds,sourcePending:blocked,deadlinePassed,verified,
    catalogToken,defaultWarehouseIds:warehouses.filter(row=>row.status==='启用').map(row=>row.id),
    snapshotAvailability:!plan?'not_configured':plan.warehouseSnapshots?'available':'legacy_missing',
    catalogChanged:plan?.catalogToken?plan.catalogToken!==catalogToken:null,reasonCodes};
}

export async function getOutboundCoverageDay(db:StagingDatabase,date:string,now=new Date()) {
  dates(date,date);
  return coverageDay(await loadCoverageContext(db,date,date),date,now);
}

export async function getOutboundReportReadiness(db:StagingDatabase,from:string,to:string) {
  const range=dates(from,to);
  const context=await loadCoverageContext(db,from,to);
  const now=new Date();
  const days=range.map(date=>coverageDay(context,date,now));
  const verified=days.every(day=>day.verified);
  const configured=days.every(day=>day.plan);
  const coverageDays=days.map(day=>({businessDate:day.businessDate,planState:day.plan?'configured':'missing',planVersion:day.version,
    snapshotAvailability:day.snapshotAvailability,cutoffAt:day.plan?.cutoffAt??null,deadlinePassed:day.deadlinePassed,
    sourcePending:day.sourcePending,expectedCount:day.plan?day.expected.length:null,
    verifiedCount:day.expected.filter(row=>row.state==='verified').length,unexpectedWarehouseIds:day.unexpectedWarehouseIds,reasonCodes:day.reasonCodes}));
  return {coverageDays,coverageGaps:coverageDays.filter(day=>day.reasonCodes.length>0),status:verified?'verified_expected_coverage':'unverified_expected_coverage',coverageVerified:verified,
    formalReportEligible:verified, expectedWarehouseDates:configured ? days.flatMap(day=>day.expected.map(row=>({
      businessDate:day.businessDate,warehouseId:row.warehouseId,state:row.state,outcome:row.outcome
    }))) : null,
    zeroActivityConfirmed:verified && days.every(day=>day.expected.every(row=>row.outcome==='zero')),
    reason:verified?'应到仓库与业务日期覆盖已核验；金额完整性仍须单独检查。':!configured
      ?'尚未建立完整的逐日应到范围，请在出库页面的覆盖核验中配置并核实；无记录不代表零出库。'
      :'应到范围尚未全部核验、未到截止时间或来源已变化；不可作为正式全仓日报。'};
}

async function lockMonth(db:StagingDatabase,month:string) {
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`settlement-month:${month}`]);
  const locked=await db.database.prepare(`SELECT 1 AS present FROM month_close_batches WHERE settlement_month=? AND locked=1
    UNION ALL SELECT 1 AS present FROM month_close_snapshots WHERE settlement_month=? AND snapshot_type='month_close' AND locked=1 LIMIT 1`).get(month,month);
  if(locked) fail(409,'SETTLEMENT_MONTH_LOCKED','该月份已锁定，不能修改覆盖核验。');
}
async function lockCoverageDays(db:StagingDatabase,range:string[]) {
  for(const month of [...new Set(range.map(date=>date.slice(0,7)))].sort())await lockMonth(db,month);
  for(const date of [...range].sort())await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`outbound-coverage:${date}`]);
}

export async function saveOutboundCoveragePlan(db:StagingDatabase,date:string,input:unknown,actorId:string) {
  dates(date,date);
  const parsed=planSchema.safeParse(input);
  if(!parsed.success) fail(422,'OUTBOUND_COVERAGE_PLAN_INVALID','请选择应到仓库、时区、截止时间，并确认这是当天完整的应到范围。');
  const data=parsed.data,warehouseIds=[...new Set(data.warehouseIds)].sort();
  const cutoffAt=cutoffInstant(data.cutoffLocal,data.timeZone);
  // A daily report cannot close before the business day has ended in its configured timezone.
  const nextDate=new Date(Date.parse(date)+86400000).toISOString().slice(0,10);
  if(data.cutoffLocal.slice(0,10)<nextDate)
    fail(422,'OUTBOUND_COVERAGE_TIME_INVALID','截止时间须在业务日结束后。');
  return db.transaction(async()=>{
    await lockCoverageDays(db,[date]);
    const prior=await currentPlan(db,date);
    if((prior?.version??0)!==data.expectedVersion) fail(409,'OUTBOUND_COVERAGE_CHANGED','核验范围已更新，请刷新后重试。');
    const catalog=await warehouseCatalog(db,true);
    if(data.catalogToken&&data.catalogToken!==warehouseCatalogToken(catalog))fail(409,'OUTBOUND_COVERAGE_CATALOG_CHANGED','仓库目录已变化，请刷新后核对应到范围。');
    const plan=snapshotPlan({warehouseIds,timeZone:data.timeZone,cutoffLocal:data.cutoffLocal,cutoffAt},catalog,randomUUID(),{from:date,to:date},new Date().toISOString());
    await db.database.prepare('INSERT INTO outbound_coverage_plans(business_date,version,data_json,actor_id) VALUES(?,?,?,?)').run(date,data.expectedVersion+1,JSON.stringify(plan),actorId);
    return getOutboundCoverageDay(db,date);
  });
}

export async function confirmOutboundCoverage(db:StagingDatabase,date:string,input:unknown,actorId:string) {
  dates(date,date);
  const parsed=z.object({expectedVersion:z.number().int().positive(),warehouseId:z.string().min(1),sourceToken:z.string().regex(/^[a-f0-9]{64}$/),
    outcome:z.enum(['complete','zero']),confirmed:z.literal(true)}).strict().safeParse(input);
  if(!parsed.success) fail(422,'OUTBOUND_COVERAGE_CONFIRMATION_INVALID','请核对仓库、来源状态并明确确认到齐或零出库。');
  return db.transaction(async()=>{
    await lockCoverageDays(db,[date]);
    const day=await getOutboundCoverageDay(db,date);
    const data=parsed.data,row=day.expected.find(item=>item.warehouseId===data.warehouseId);
    if(day.version!==data.expectedVersion || !row || row.sourceToken!==data.sourceToken) fail(409,'OUTBOUND_COVERAGE_CHANGED','来源或应到范围已更新，请刷新后重新核验。');
    if(!day.deadlinePassed || row.state==='source_pending') fail(409,'OUTBOUND_COVERAGE_NOT_READY','尚未到截止时间或来源仍在处理中，不能确认。');
    if((data.outcome==='zero')!==(row.lineCount===0)) fail(409,'OUTBOUND_COVERAGE_OUTCOME_MISMATCH','零出库确认须没有有效记录；有出库记录时请核验到齐。');
    await db.database.prepare(`INSERT INTO outbound_coverage_confirmations(id,business_date,plan_version,warehouse_id,outcome,source_token,actor_id)
      VALUES(?,?,?,?,?,?,?)`).run(randomUUID(),date,day.version,data.warehouseId,data.outcome,data.sourceToken,actorId);
    return getOutboundCoverageDay(db,date);
  });
}

const batchDraftSchema=z.object({
  from:coverageDate,to:coverageDate,warehouseIds:planSchema.shape.warehouseIds,
  timeZone:planSchema.shape.timeZone,cutoffTime:z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)
}).strict();
const batchSaveSchema=batchDraftSchema.extend({
  expectedVersions:z.record(z.string(),z.number().int().nonnegative()),
  catalogToken:z.string().regex(/^[a-f0-9]{64}$/),scopeConfirmed:z.literal(true)
}).strict();
function batchPlans(data:z.infer<typeof batchDraftSchema>) {
  const range=dates(data.from,data.to),warehouseIds=[...new Set(data.warehouseIds)].sort();
  return range.map(businessDate=>{
    const nextDate=new Date(Date.parse(businessDate)+86400000).toISOString().slice(0,10);
    const cutoffLocal=`${nextDate}T${data.cutoffTime}`;
    return {businessDate,plan:{warehouseIds,timeZone:data.timeZone,cutoffLocal,cutoffAt:cutoffInstant(cutoffLocal,data.timeZone)}};
  });
}
export async function getOutboundCoverageRange(db:StagingDatabase,from:string,to:string) {
  const range=dates(from,to),context=await loadCoverageContext(db,from,to),now=new Date();
  const days=range.map(date=>{
    const day=coverageDay(context,date,now);
    return {businessDate:day.businessDate,version:day.version,plan:day.plan,expected:day.expected,
      unexpectedWarehouseIds:day.unexpectedWarehouseIds,sourcePending:day.sourcePending,deadlinePassed:day.deadlinePassed,
      verified:day.verified,snapshotAvailability:day.snapshotAvailability,catalogChanged:day.catalogChanged,reasonCodes:day.reasonCodes};
  });
  return {from,to,days,warehouses:context.warehouses,catalogToken:warehouseCatalogToken(context.warehouses),
    defaultWarehouseIds:context.warehouses.filter(row=>row.status==='启用').map(row=>row.id),verified:days.every(day=>day.verified)};
}
export async function previewOutboundCoveragePlans(db:StagingDatabase,input:unknown) {
  const parsed=batchDraftSchema.safeParse(input);
  if(!parsed.success)fail(422,'OUTBOUND_COVERAGE_PLAN_INVALID','请选择有效的日期范围、应到仓库、时区和次日截止时间。');
  const plans=batchPlans(parsed.data),catalog=await warehouseCatalog(db);
  if(parsed.data.warehouseIds.some(id=>!catalog.some(row=>row.id===id)))fail(422,'OUTBOUND_COVERAGE_WAREHOUSE_INVALID','应到范围包含不存在的仓库。');
  const current=await db.database.prepare(`SELECT business_date,MAX(version) AS version FROM outbound_coverage_plans
    WHERE business_date>=? AND business_date<=? GROUP BY business_date`).all<{business_date:string;version:number}>(parsed.data.from,parsed.data.to);
  return {...parsed.data,catalogToken:warehouseCatalogToken(catalog),warehouses:catalog,
    expectedVersions:Object.fromEntries(plans.map(row=>[row.businessDate,Number(current.find(day=>day.business_date===row.businessDate)?.version??0)])),
    days:plans.map(row=>({businessDate:row.businessDate,cutoffLocal:row.plan.cutoffLocal,cutoffAt:row.plan.cutoffAt}))};
}
export async function saveOutboundCoveragePlans(db:StagingDatabase,input:unknown,actorId:string) {
  const parsed=batchSaveSchema.safeParse(input);
  if(!parsed.success)fail(422,'OUTBOUND_COVERAGE_PLAN_INVALID','请预览日期范围，并明确确认完整的逐日应到范围。');
  const data=parsed.data,plans=batchPlans(data),range=plans.map(row=>row.businessDate);
  if(Object.keys(data.expectedVersions).length!==range.length||range.some(date=>data.expectedVersions[date]===undefined))
    fail(422,'OUTBOUND_COVERAGE_PLAN_INVALID','预览版本必须覆盖区间内每一个业务日。');
  return db.transaction(async()=>{
    await lockCoverageDays(db,range);
    const catalog=await warehouseCatalog(db,true);
    if(warehouseCatalogToken(catalog)!==data.catalogToken)fail(409,'OUTBOUND_COVERAGE_CATALOG_CHANGED','仓库目录已变化，请重新预览应到范围。');
    for(const date of range){
      const prior=await currentPlan(db,date);
      if(Number(prior?.version??0)!==data.expectedVersions[date])fail(409,'OUTBOUND_COVERAGE_CHANGED','区间内的核验范围已更新，请重新预览；本批未保存。');
    }
    const batchId=randomUUID(),snapshotAt=new Date().toISOString();
    for(const row of plans){
      const plan=snapshotPlan(row.plan,catalog,batchId,{from:data.from,to:data.to},snapshotAt);
      await db.database.prepare('INSERT INTO outbound_coverage_plans(business_date,version,data_json,actor_id) VALUES(?,?,?,?)')
        .run(row.businessDate,data.expectedVersions[row.businessDate]!+1,JSON.stringify(plan),actorId);
    }
    return getOutboundCoverageRange(db,data.from,data.to);
  });
}
export async function getOutboundCoverageHistory(db:StagingDatabase,date:string,beforeVersion?:unknown) {
  dates(date,date);
  const cursor=beforeVersion===undefined?undefined:z.coerce.number().int().positive().max(2147483647).safeParse(beforeVersion);
  if(cursor&&!cursor.success)fail(422,'OUTBOUND_COVERAGE_HISTORY_INVALID','历史版本游标无效。');
  const rows=await db.database.prepare(`SELECT version,data_json,created_at::text AS created_at FROM outbound_coverage_plans
    WHERE business_date=? ${cursor?'AND version<?':''} ORDER BY version DESC LIMIT 21`)
    .all<PlanRow & {created_at:string}>(...[date,...(cursor?[cursor.data]:[])]);
  const visible=rows.slice(0,20);
  const confirmations=visible.length?await db.database.prepare(`SELECT plan_version,warehouse_id,outcome,created_at::text AS confirmed_at
    FROM outbound_coverage_confirmations WHERE business_date=? AND plan_version=ANY(?::int[]) ORDER BY created_at,id`)
    .all<{plan_version:number;warehouse_id:string;outcome:'complete'|'zero';confirmed_at:string}>(date,visible.map(row=>row.version)):[];
  return {businessDate:date,versions:visible.map(row=>{
    const plan=JSON.parse(row.data_json) as Plan;
    return {version:row.version,plan,createdAt:row.created_at,snapshotAvailability:plan.warehouseSnapshots?'available':'legacy_missing',
      confirmations:confirmations.filter(item=>item.plan_version===row.version).map(item=>({warehouseId:item.warehouse_id,outcome:item.outcome,confirmedAt:item.confirmed_at}))};
  }),nextBeforeVersion:rows.length>20?visible.at(-1)!.version:null};
}
