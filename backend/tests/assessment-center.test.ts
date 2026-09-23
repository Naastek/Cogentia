import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import request from './helpers/request.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';
import { exportAssessmentDocument, getAssessmentDocument, listAssessmentDocuments, saveAssessmentBinding, syncAssessments } from '../src/workflows/assessment/service.js';
import type { PostgresTransaction } from '../src/db/connection.js';
import type { AssessmentDocument } from '../src/workflows/assessment/sourceMapping.js';

const key = Buffer.alloc(32, 7);
const source = { expectedRevision: 0, enabled: true, appId: 'cli_test123', appSecret: 'synthetic-only-secret', sourceUrl: 'https://example.feishu.cn/base/BaseToken123', peopleTableId: 'tblPeople', periodTableId: 'tblPeriod', summaryTableId: 'tblSummary', bindings: [{ personRecordId: 'recAlice', detailTableId: 'tblAlice', summaryRecordIds: ['recSummary'] }] };
const document = { personRecordId: 'recAlice', month: '2026-09', employee: { name: '本地验收甲', employeeNo: 'DEMO001', department: '示例组织', position: '示例岗位', hireDate: null }, items: [{ recordId: 'recItem', dimension: '业务考核', name: '示例任务', rule: '按来源评价', maxScore: 120, weight: 1, target: 100, actual: 100, dataScore: 100, evaluationScore: null, totalScore: 100, weightedScore: 100, note: '' }], finalScore: 100, businessScore: 100, abilityScore: null, weightTotal: 1, readyToArchive: true, issues: [] } as AssessmentDocument;

describe('assessment center and Feishu integration', () => {
  const apps: Array<Awaited<ReturnType<typeof createApp>>> = []; const dirs: string[] = [];
  afterEach(async () => { for (const a of apps.splice(0)) await a.locals.stagingDatabase.close(); for (const d of dirs.splice(0)) rmSync(d,{recursive:true,force:true}); });
  async function setup() {
    const dir = mkdtempSync(join(tmpdir(),'assessment-test-')); dirs.push(dir);
    const app = await createApp({databaseUrl: await testDatabaseUrl(join(dir,'assessment')), integrationWritesEnabled:true, integrationCredentialsKey:key}); apps.push(app);
    await seedDefaultTestUsers(app.locals.stagingDatabase);
    const login = await request(app).post('/api/auth/login').send({loginAccount:'junyu',password:'Admin123321'}).expect(200);
    return {app, db:app.locals.stagingDatabase, auth:`Bearer ${login.body.data.token}`};
  }
  it('requires authorization, encrypts secrets, rejects stale configuration and unsafe source addresses', async () => {
    const {app,db,auth}=await setup();
    await request(app).get('/api/integration/feishu').expect(401);
    const initial=await request(app).get('/api/integration/feishu').set('Authorization',auth).expect(200);
    expect(initial.body.data.configured).toBe(false);
    expect(initial.body.data.syncIntervalMinutes).toBe(1440);
    const saved=await request(app).put('/api/integration/feishu').set('Authorization',auth).send(source).expect(200);
    expect(JSON.stringify(saved.body)).not.toContain(source.appSecret);
    const stored=await db.query("SELECT secret FROM assessment_integrations WHERE id='feishu'");
    expect(stored.rows[0].secret).not.toContain(source.appSecret);
    await request(app).put('/api/integration/feishu').set('Authorization',auth).send(source).expect(409);
    await request(app).put('/api/integration/feishu').set('Authorization',auth).send({...source,expectedRevision:1,sourceUrl:'http://127.0.0.1/private'}).expect(400);
  });
  it('scopes employees, preserves last good sync and immutable exports, and enforces daily scheduling', async () => {
    const {app,db,auth}=await setup();
    await request(app).put('/api/integration/feishu').set('Authorization',auth).send(source).expect(200);
    const loader=async()=>({baseToken:'BaseToken123',documents:[document]});
    await syncAssessments(db,key,'test',loader);
    const admin={id:'admin',permissions:['assessment.view','assessment.viewAll','assessment.export']};
    const rows=await listAssessmentDocuments(db,admin);expect(rows).toHaveLength(1);
    const restricted={id:'unbound',permissions:['assessment.view','assessment.export']};
    expect(await listAssessmentDocuments(db,restricted)).toEqual([]);
    await expect(getAssessmentDocument(db,rows[0].id,restricted)).rejects.toMatchObject({status:404});
    await expect(exportAssessmentDocument(db,rows[0].id,restricted)).rejects.toMatchObject({status:404});
    const users=await db.query('SELECT id FROM users LIMIT 1');
    await saveAssessmentBinding(db,{accountUserId:users.rows[0].id,employeeId:rows[0].employeeId,active:true},'admin');
    expect(await listAssessmentDocuments(db,{...restricted,id:users.rows[0].id})).toHaveLength(1);
    const exported=await exportAssessmentDocument(db,rows[0].id,admin);expect(exported.html).toContain('本地验收甲');
    await exportAssessmentDocument(db,rows[0].id,admin);
    expect((await db.query('SELECT * FROM assessment_exports')).rows).toHaveLength(1);
    expect(await syncAssessments(db,key,'automatic-sync',loader,true)).toBeNull();
    await expect(syncAssessments(db,key,'test',async()=>{throw new Error('secret-token-never-echo');})).rejects.toMatchObject({code:'FEISHU_SYNC_FAILED'});
    expect(await listAssessmentDocuments(db,admin)).toHaveLength(1);
    const status=await request(app).get('/api/integration/feishu').set('Authorization',auth).expect(200);
    expect(status.body.data.lastSyncStatus).toBe('failed');expect(JSON.stringify(status.body)).not.toContain('secret-token');
    await syncAssessments(db,key,'test',async()=>({baseToken:'BaseToken123',documents:[{...document,finalScore:null,readyToArchive:false}]}));
    await expect(exportAssessmentDocument(db,rows[0].id,admin)).rejects.toMatchObject({status:409});
    expect((await db.query('SELECT html FROM assessment_exports')).rows[0].html).toBe(exported.html);
  });
  it('retains successful data across config edits and failed or shrinking pulls', async () => {
    const {app,db,auth}=await setup();
    await request(app).put('/api/integration/feishu').set('Authorization',auth).send(source).expect(200);
    await syncAssessments(db,key,'test',async()=>({baseToken:'BaseToken123',documents:[document,{...document,month:'2026-10'}]}));
    const admin={id:'admin',permissions:['assessment.view','assessment.viewAll','assessment.export']};
    await expect(syncAssessments(db,key,'test',async()=>({baseToken:'BaseToken123',documents:[document]}))).rejects.toMatchObject({code:'SOURCE_RECORDS_REMOVED'});
    expect(await listAssessmentDocuments(db,admin)).toHaveLength(2);
    await expect(syncAssessments(db,key,'test',async()=>({baseToken:'BaseToken123',documents:[]}))).rejects.toMatchObject({code:'EMPTY_SOURCE'});
    await request(app).put('/api/integration/feishu').set('Authorization',auth).send({...source,expectedRevision:1,sourceUrl:source.sourceUrl+'?view=another',bindings:[{...source.bindings[0],summaryRecordIds:['recSummary','recSummary']}]}).expect(200);
    await expect(syncAssessments(db,key,'test',async()=>({baseToken:'BaseToken123',documents:[document]}))).rejects.toMatchObject({code:'SOURCE_RECORDS_REMOVED'});
    await expect(syncAssessments(db,key,'test',async()=>({baseToken:'UnexpectedBase',documents:[document]}))).rejects.toMatchObject({code:'SOURCE_RECORDS_REMOVED'});
    const rows=await listAssessmentDocuments(db,admin);expect(rows).toHaveLength(2);expect(rows[0].canExport).toBe(false);
    await expect(exportAssessmentDocument(db,rows[0].id,admin)).rejects.toMatchObject({code:'SOURCE_CONFIG_CHANGED'});
    expect((await getAssessmentDocument(db,rows[0].id,admin)).previewHtml).toContain('本地验收甲');
  });
  it('does not commit a pull started under a superseded configuration', async () => {
    const {app,db,auth}=await setup();
    await request(app).put('/api/integration/feishu').set('Authorization',auth).send(source).expect(200);
    await expect(syncAssessments(db,key,'test',async()=>{
      await request(app).put('/api/integration/feishu').set('Authorization',auth).send({...source,expectedRevision:1,enabled:false}).expect(200);
      return {baseToken:'BaseToken123',documents:[document]};
    })).rejects.toMatchObject({code:'CONFIG_CHANGED'});
    expect((await db.query('SELECT id FROM assessment_documents')).rows).toHaveLength(0);
  });
  it('serializes archive validation against a concurrent configuration change', async () => {
    const {app,db,auth}=await setup();
    await request(app).put('/api/integration/feishu').set('Authorization',auth).send(source).expect(200);
    await syncAssessments(db,key,'test',async()=>({baseToken:'BaseToken123',documents:[document]}));
    const admin={id:'admin',permissions:['assessment.view','assessment.viewAll','assessment.export']};
    const [row]=await listAssessmentDocuments(db,admin);
    let unlock!:()=>void; let locked!:()=>void;
    const release=new Promise<void>(resolve=>{unlock=resolve;});
    const acquired=new Promise<void>(resolve=>{locked=resolve;});
    const change=db.transaction(async (tx: PostgresTransaction)=>{
      await tx.query("UPDATE assessment_integrations SET revision=revision+1 WHERE id='feishu'");
      locked(); await release;
    });
    await acquired;
    let settled=false;
    const exported=exportAssessmentDocument(db,row.id,admin).then(value=>({value,error:null}),error=>({value:null,error})).finally(()=>{settled=true;});
    try { await new Promise(resolve=>setTimeout(resolve,50)); expect(settled).toBe(false); }
    finally { unlock(); await change; }
    expect((await exported).error).toMatchObject({code:'SOURCE_CONFIG_CHANGED'});
    expect((await db.query('SELECT id FROM assessment_exports')).rows).toHaveLength(0);
  });

});
