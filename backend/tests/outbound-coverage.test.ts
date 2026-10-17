import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from './helpers/request.js';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';
import { confirmOutboundCoverage, getOutboundCoverageDay, getOutboundCoverageRange, getOutboundCoverageHistory, getOutboundReportReadiness, previewOutboundCoveragePlans, saveOutboundCoveragePlans, saveOutboundCoveragePlan } from '../src/workflows/outboundCoverage.js';
import { getMcpOutboundSummary } from '../src/workflows/integrations/mcpOutbound.js';
import { consistentExternalRead, externalApiDataRevision } from '../src/workflows/integrations/externalReadContract.js';

describe('outbound daily coverage evidence',()=>{
  const apps:Array<Awaited<ReturnType<typeof createApp>>>=[];const dirs:string[]=[];
  afterEach(async()=>{for(const app of apps.splice(0))await app.locals.stagingDatabase.close();for(const dir of dirs.splice(0))rmSync(dir,{recursive:true,force:true});});
  async function setup(){
    const dir=mkdtempSync(join(tmpdir(),'outbound-coverage-'));dirs.push(dir);
    const app=await createApp({databaseUrl:await testDatabaseUrl(join(dir,'coverage'))});apps.push(app);
    const db=app.locals.stagingDatabase;
    await db.database.prepare("INSERT INTO warehouses(id,name,status,data_json) VALUES ('C-A','验收甲仓','启用','{}'),('C-B','验收乙仓','启用','{}')").run();
    return {app,db};
  }
  const date='2026-09-01';
  const plan={expectedVersion:0,warehouseIds:['C-A'],timeZone:'Asia/Shanghai',cutoffLocal:'2026-09-02T09:00',scopeConfirmed:true};
  async function zero(db:Awaited<ReturnType<typeof setup>>['db']){
    const day=await getOutboundCoverageDay(db,date);
    return confirmOutboundCoverage(db,date,{expectedVersion:day.version,warehouseId:'C-A',sourceToken:day.expected[0]!.sourceToken,outcome:'zero',confirmed:true},'test-actor');
  }
  it('never infers zero, requires explicit current evidence, and invalidates plans and source changes',async()=>{
    const {db}=await setup();
    expect((await getMcpOutboundSummary(db,{dateFrom:date,dateTo:date})).sourceCoverage.reportReadiness).toMatchObject({formalReportEligible:false,zeroActivityConfirmed:false,expectedWarehouseDates:null});
    const revision=await externalApiDataRevision(db);
    await saveOutboundCoveragePlan(db,date,plan,'test-actor');
    expect(await externalApiDataRevision(db)).not.toBe(revision);
    expect((await getOutboundCoverageDay(db,date)).verified).toBe(false);
    await expect(confirmOutboundCoverage(db,date,{expectedVersion:1,warehouseId:'C-A',sourceToken:'0'.repeat(64),outcome:'zero',confirmed:true},'test-actor')).rejects.toMatchObject({code:'OUTBOUND_COVERAGE_CHANGED'});
    expect((await zero(db)).verified).toBe(true);
    expect((await getMcpOutboundSummary(db,{dateFrom:date,dateTo:date})).sourceCoverage.reportReadiness).toMatchObject({formalReportEligible:true,zeroActivityConfirmed:true});
    await db.database.prepare("INSERT INTO warehouse_outbound_import_batches(id,warehouse_id,source_filename,template_type,status,row_count,validation_json,data_json) VALUES ('C-BATCH','C-A','synthetic.xlsx','test','confirmed',1,'{}','{}')").run();
    await db.database.prepare("INSERT INTO warehouse_outbound_lines(id,batch_id,warehouse_id,quantity,outbound_date,status,data_json) VALUES ('C-LINE','C-BATCH','C-A',1,?,'active','{}')").run(date);
    expect((await getOutboundCoverageDay(db,date)).expected[0]!.state).toBe('source_changed');
    await expect(zero(db)).rejects.toMatchObject({code:'OUTBOUND_COVERAGE_OUTCOME_MISMATCH'});
    const changed=await getOutboundCoverageDay(db,date);
    await confirmOutboundCoverage(db,date,{expectedVersion:1,warehouseId:'C-A',sourceToken:changed.expected[0]!.sourceToken,outcome:'complete',confirmed:true},'test-actor');
    const summary=await getMcpOutboundSummary(db,{dateFrom:date,dateTo:date});
    expect(summary.sourceCoverage.reportReadiness).toMatchObject({coverageVerified:true,formalReportEligible:false});
    await saveOutboundCoveragePlan(db,date,{...plan,expectedVersion:1},'test-actor');
    expect((await getOutboundCoverageDay(db,date)).expected[0]!.state).toBe('unverified');
    expect((await db.query('SELECT * FROM outbound_coverage_confirmations')).rows).toHaveLength(2);
  });
  it('blocks outside-plan pending sources, unsupported active rows and unexpected warehouses',async()=>{
    const {db}=await setup();await saveOutboundCoveragePlan(db,date,plan,'test-actor');await zero(db);
    await db.database.prepare("INSERT INTO warehouse_outbound_import_batches(id,warehouse_id,source_filename,template_type,status,row_count,validation_json,data_json) VALUES ('PENDING','C-B','synthetic.xlsx','test','confirming',0,'{}','{}')").run();
    expect((await getOutboundCoverageDay(db,date)).verified).toBe(false);
    await expect(zero(db)).rejects.toMatchObject({code:'OUTBOUND_COVERAGE_NOT_READY'});
    await db.database.prepare("UPDATE warehouse_outbound_import_batches SET warehouse_id='C-B',status='previewed' WHERE id='PENDING'").run();
    await db.database.prepare("INSERT INTO warehouse_outbound_lines(id,batch_id,warehouse_id,quantity,outbound_date,status,data_json) VALUES ('OUTSIDE','PENDING','C-B',1,?,'active','{}')").run(date);
    await expect(zero(db)).rejects.toMatchObject({code:'OUTBOUND_COVERAGE_NOT_READY'});
    await db.database.prepare("UPDATE warehouse_outbound_import_batches SET status='confirmed' WHERE id='PENDING'").run();
    expect(await getOutboundCoverageDay(db,date)).toMatchObject({verified:false,unexpectedWarehouseIds:['C-B']});
  });
  it('enforces cutoff, calendar, scope, optimistic versions, month locks, and coherent reads',async()=>{
    const {db}=await setup();
    for(const invalid of [{...plan,scopeConfirmed:false},{...plan,warehouseIds:['unknown']},{...plan,cutoffLocal:'2026-09-01T09:00'},{...plan,timeZone:'not/a-zone'}])
      await expect(saveOutboundCoveragePlan(db,date,invalid,'test-actor')).rejects.toMatchObject({status:422});
    await expect(saveOutboundCoveragePlan(db,'2026-02-30',plan,'test-actor')).rejects.toMatchObject({status:422});
    await saveOutboundCoveragePlan(db,date,plan,'test-actor');
    expect((await getOutboundCoverageDay(db,date,new Date('2026-09-01T00:00:00Z'))).expected[0]!.state).toBe('before_cutoff');
    await expect(saveOutboundCoveragePlan(db,date,plan,'test-actor')).rejects.toMatchObject({code:'OUTBOUND_COVERAGE_CHANGED'});
    await expect(consistentExternalRead(db,{},async()=>{
      const result=await getOutboundCoverageDay(db,date);
      await saveOutboundCoveragePlan(db,date,{...plan,expectedVersion:1},'test-actor');return result;
    })).rejects.toMatchObject({code:'EXTERNAL_DATA_REVISION_CHANGED'});
    await db.database.prepare("INSERT INTO month_close_snapshots(id,settlement_month,locked,snapshot_type,data_json) VALUES ('LOCK','2026-09',1,'month_close','{}')").run();
    await expect(saveOutboundCoveragePlan(db,date,{...plan,expectedVersion:2},'test-actor')).rejects.toMatchObject({code:'SETTLEMENT_MONTH_LOCKED'});
    await expect(zero(db)).rejects.toMatchObject({code:'SETTLEMENT_MONTH_LOCKED'});
    expect((await getOutboundReportReadiness(db,'2026-01-01','2026-12-31')).formalReportEligible).toBe(false);
  });
  it('rejects ambiguous DST times and premature confirmation, and serializes plan versions',async()=>{
    const {db}=await setup();
    for (const [day,cutoffLocal] of [['2026-03-07','2026-03-08T02:30'],['2026-10-31','2026-11-01T01:30']]) {
      await expect(saveOutboundCoveragePlan(db,day!,{...plan,timeZone:'America/New_York',cutoffLocal},'test-actor'))
        .rejects.toMatchObject({code:'OUTBOUND_COVERAGE_TIME_INVALID'});
    }
    const results=await Promise.allSettled([
      saveOutboundCoveragePlan(db,date,plan,'first'),saveOutboundCoveragePlan(db,date,plan,'second')
    ]);
    expect(results.filter(result=>result.status==='fulfilled')).toHaveLength(1);
    const rejected=results.find(result=>result.status==='rejected') as PromiseRejectedResult;
    expect(rejected.reason).toMatchObject({code:'OUTBOUND_COVERAGE_CHANGED'});
    const futureDate='2099-09-01';
    await saveOutboundCoveragePlan(db,futureDate,{...plan,cutoffLocal:'2099-09-02T09:00'},'test-actor');
    const future=await getOutboundCoverageDay(db,futureDate);
    await expect(confirmOutboundCoverage(db,futureDate,{expectedVersion:1,warehouseId:'C-A',sourceToken:future.expected[0]!.sourceToken,outcome:'zero',confirmed:true},'test-actor'))
      .rejects.toMatchObject({code:'OUTBOUND_COVERAGE_NOT_READY'});
  });
  it('requires authenticated management permission and never writes through the read endpoint',async()=>{
    const {app,db}=await setup();await seedDefaultTestUsers(db);
    await request(app).put(`/api/outbound-coverage/${date}`).send(plan).expect(401);
    const login=await request(app).post('/api/auth/login').send({loginAccount:'junyu',password:'Admin123321'}).expect(200);
    const auth=`Bearer ${login.body.data.token}`;
    await request(app).put(`/api/outbound-coverage/${date}`).set('Authorization',auth).send(plan).expect(200);
    const before=await externalApiDataRevision(db);
    const read=await request(app).get(`/api/outbound-coverage/${date}`).set('Authorization',auth).expect(200);
    expect(read.body.data.version).toBe(1);expect(await externalApiDataRevision(db)).toBe(before);
    await db.database.prepare("UPDATE roles SET permissions_json=? WHERE id='system_admin'").run(JSON.stringify(['outbound.view']));
    await request(app).put(`/api/outbound-coverage/${date}`).set('Authorization',auth).send({...plan,expectedVersion:1}).expect(403);
    await request(app).get('/api/outbound-dashboard/amount-issues').set('Authorization',auth).expect(403);
    await request(app).get(`/api/outbound-coverage/${date}/history`).set('Authorization',auth).expect(200);
    await request(app).get(`/api/outbound-coverage?from=${date}&to=${date}`).set('Authorization',auth).expect(200);
    await request(app).post('/api/outbound-coverage/plans/preview').set('Authorization',auth).send({}).expect(403);
    await request(app).put('/api/outbound-coverage/plans/batch').set('Authorization',auth).send({}).expect(403);
  });
  it('captures configuration-time warehouses without inventing historical status or rewriting legacy plans',async()=>{
    const {db}=await setup();
    await db.database.prepare("INSERT INTO warehouses(id,name,status,data_json) VALUES ('C-OFF','停用仓','停用','{}'),('C-ARCH','归档仓','archived','{}')").run();
    const draft=await getOutboundCoverageDay(db,date);
    expect(draft.defaultWarehouseIds).toEqual(expect.arrayContaining(['C-A','C-B']));
    expect(draft.defaultWarehouseIds).not.toContain('C-OFF');expect(draft.defaultWarehouseIds).not.toContain('C-ARCH');
    expect(draft).toMatchObject({snapshotAvailability:'not_configured',verified:false,reasonCodes:['plan_missing']});
    await saveOutboundCoveragePlan(db,date,{...plan,catalogToken:draft.catalogToken},'test');
    await db.database.prepare("UPDATE warehouses SET name='新名称',status='停用' WHERE id='C-A'").run();
    const saved=await getOutboundCoverageDay(db,date);
    expect(saved.expected[0]).toMatchObject({warehouseName:'验收甲仓',warehouseNameSource:'configuration_snapshot',warehouseStatus:'启用',observedState:'no_valid_import',zeroActivityConfirmed:false});
    expect(saved).toMatchObject({catalogChanged:true,snapshotAvailability:'available'});
    expect(saved.plan?.warehouseIds).toEqual(['C-A']);
    await db.database.prepare('INSERT INTO outbound_coverage_plans(business_date,version,data_json,actor_id) VALUES(?,?,?,?)')
      .run('2026-08-31',1,JSON.stringify({warehouseIds:['C-A'],timeZone:plan.timeZone,cutoffLocal:plan.cutoffLocal,cutoffAt:'2026-09-02T01:00:00Z'}),'legacy');
    const legacy=await getOutboundCoverageDay(db,'2026-08-31');
    expect(legacy).toMatchObject({snapshotAvailability:'legacy_missing',catalogChanged:null});
    expect(legacy.expected[0]).toMatchObject({warehouseName:'新名称',warehouseNameSource:'current_catalog'});
    const history=await getOutboundCoverageHistory(db,date);
    expect(history.versions[0]?.plan.warehouseSnapshots?.[0]).toMatchObject({id:'C-A',name:'验收甲仓',status:'启用'});
  });
  it('keeps partial date gaps and never presents stale zero confirmations as current zero',async()=>{
    const {db}=await setup();await saveOutboundCoveragePlan(db,date,plan,'test');await zero(db);
    expect((await getOutboundCoverageDay(db,date)).expected[0]?.zeroActivityConfirmed).toBe(true);
    const readiness=await getOutboundReportReadiness(db,date,'2026-09-02');
    expect(readiness).toMatchObject({coverageVerified:false,formalReportEligible:false,expectedWarehouseDates:null});
    expect(readiness.coverageDays).toEqual(expect.arrayContaining([
      expect.objectContaining({businessDate:date,expectedCount:1,verifiedCount:1}),
      expect.objectContaining({businessDate:'2026-09-02',expectedCount:null,reasonCodes:['plan_missing']})
    ]));
    await db.database.prepare("INSERT INTO warehouse_outbound_import_batches(id,warehouse_id,source_filename,template_type,status,row_count,validation_json,data_json) VALUES ('NEW','C-A','synthetic.xlsx','test','confirmed',1,'{}','{}')").run();
    await db.database.prepare("INSERT INTO warehouse_outbound_lines(id,batch_id,warehouse_id,quantity,outbound_date,status,data_json) VALUES ('NEW-LINE','NEW','C-A',1,?,'active','{}')").run(date);
    expect((await getOutboundCoverageDay(db,date)).expected[0]).toMatchObject({observedState:'imported',state:'source_changed',outcome:'zero',zeroActivityConfirmed:false});
    expect((await getOutboundReportReadiness(db,date,date)).coverageGaps[0]?.reasonCodes).toContain('source_changed');
  });
  it('previews without writes and atomically saves exact daily versions with one snapshot batch',async()=>{
    const {db}=await setup();
    const input={from:'2026-09-29',to:'2026-10-01',warehouseIds:['C-A','C-B'],timeZone:'Asia/Shanghai',cutoffTime:'09:00'};
    const revision=await externalApiDataRevision(db),preview=await previewOutboundCoveragePlans(db,input);
    expect(await externalApiDataRevision(db)).toBe(revision);
    expect(preview.days).toHaveLength(3);
    const saved=await saveOutboundCoveragePlans(db,{...input,expectedVersions:preview.expectedVersions,catalogToken:preview.catalogToken,scopeConfirmed:true},'test');
    expect(saved.days.every(day=>day.version===1&&!day.verified)).toBe(true);
    expect(new Set(saved.days.map(day=>day.plan?.configurationBatchId)).size).toBe(1);
    expect(saved.days[0]?.plan).toMatchObject({schemaVersion:2,effectiveRange:{from:input.from,to:input.to},cutoffLocal:'2026-09-30T09:00'});
    const next=await previewOutboundCoveragePlans(db,input);
    await saveOutboundCoveragePlan(db,input.to,{...plan,expectedVersion:1,cutoffLocal:'2026-10-02T09:00'},'other');
    await expect(saveOutboundCoveragePlans(db,{...input,expectedVersions:next.expectedVersions,catalogToken:next.catalogToken,scopeConfirmed:true},'test')).rejects.toMatchObject({code:'OUTBOUND_COVERAGE_CHANGED'});
    expect((await getOutboundCoverageRange(db,input.from,input.to)).days.map(day=>day.version)).toEqual([1,1,2]);
  });
  it('rejects catalog drift, cross-month locks, invalid ranges and incomplete version maps without partial writes',async()=>{
    const {db}=await setup();
    const input={from:'2026-09-30',to:'2026-10-01',warehouseIds:['C-A'],timeZone:'Asia/Shanghai',cutoffTime:'09:00'};
    const first=await previewOutboundCoveragePlans(db,input);
    const save=(preview:typeof first,changes:Record<string,unknown>={})=>saveOutboundCoveragePlans(db,{...input,catalogToken:preview.catalogToken,expectedVersions:preview.expectedVersions,scopeConfirmed:true,...changes},'test');
    await db.database.prepare("UPDATE warehouses SET status='停用' WHERE id='C-A'").run();
    await expect(save(first)).rejects.toMatchObject({code:'OUTBOUND_COVERAGE_CATALOG_CHANGED'});
    const second=await previewOutboundCoveragePlans(db,input);
    await expect(save(second,{expectedVersions:{'2026-09-30':0}})).rejects.toMatchObject({status:422});
    await db.database.prepare("INSERT INTO month_close_snapshots(id,settlement_month,locked,snapshot_type,data_json) VALUES ('LOCK-BATCH','2026-10',1,'month_close','{}')").run();
    await expect(save(second)).rejects.toMatchObject({code:'SETTLEMENT_MONTH_LOCKED'});
    expect((await getOutboundCoverageRange(db,input.from,input.to)).days.every(day=>day.version===0)).toBe(true);
    for(const changes of [{from:'2026-01-01',to:'2027-01-02'},{warehouseIds:[]},{to:'2026-02-30'},{cutoffTime:'25:00'}])
      await expect(previewOutboundCoveragePlans(db,{...input,...changes})).rejects.toMatchObject({status:422});
  });

  it('serializes overlapping batch and single-day plans and never inherits confirmations into a new version',async()=>{
    const {db}=await setup();
    const input={from:date,to:'2026-09-02',warehouseIds:['C-A'],timeZone:'Asia/Shanghai',cutoffTime:'09:00'};
    const preview=await previewOutboundCoveragePlans(db,input);
    const batch={...input,catalogToken:preview.catalogToken,expectedVersions:preview.expectedVersions,scopeConfirmed:true};
    const results=await Promise.allSettled([saveOutboundCoveragePlans(db,batch,'batch'),saveOutboundCoveragePlan(db,date,plan,'single')]);
    expect(results.filter(row=>row.status==='fulfilled')).toHaveLength(1);
    const winner=await getOutboundCoverageRange(db,input.from,input.to);
    expect(winner.days.map(day=>day.version)).toEqual(results[0]?.status==='fulfilled'?[1,1]:[1,0]);
    await zero(db);
    const next=await previewOutboundCoveragePlans(db,input);
    await saveOutboundCoveragePlans(db,{...batch,catalogToken:next.catalogToken,expectedVersions:next.expectedVersions},'batch');
    expect((await getOutboundCoverageDay(db,date)).expected[0]).toMatchObject({state:'unverified',zeroActivityConfirmed:false});
    const history=await getOutboundCoverageHistory(db,date);
    expect(history.versions.map(row=>row.version)).toEqual([2,1]);
    expect(history.versions[0]?.confirmations).toHaveLength(0);
    expect(history.versions[1]?.confirmations).toHaveLength(1);
  });

});
