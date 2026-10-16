import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from './helpers/request.js';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';
import { confirmOutboundCoverage, getOutboundCoverageDay, getOutboundReportReadiness, saveOutboundCoveragePlan } from '../src/workflows/outboundCoverage.js';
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
  });
});
