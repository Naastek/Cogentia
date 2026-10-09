import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import request from './helpers/request.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';
import { archiveAssessmentDocument, reprintAssessmentDocument, getAssessmentBindings, getAssessmentDocument, listAssessmentDocuments, saveAssessmentBinding, syncAssessments } from '../src/workflows/assessment/service.js';
import type { StagingDatabase } from '../src/db/connection.js';
import type { PostgresTransaction } from '../src/db/connection.js';
import type { AssessmentDocument } from '../src/workflows/assessment/sourceMapping.js';

const key = Buffer.alloc(32, 7);
const source = { expectedRevision: 0, enabled: true, appId: 'cli_test123', appSecret: 'synthetic-only-secret', sourceUrl: 'https://example.feishu.cn/base/BaseToken123', peopleTableId: 'tblPeople', periodTableId: 'tblPeriod', summaryTableId: 'tblSummary', bindings: [{ personRecordId: 'recAlice', detailTableId: 'tblAlice', summaryRecordIds: ['recSummary'] }] };
const document = { personRecordId: 'recAlice', month: '2026-09', employee: { name: '本地验收甲', employeeNo: 'DEMO001', department: '示例组织', position: '示例岗位', hireDate: null }, items: [{ recordId: 'recItem', dimension: '业务考核', name: '示例任务', rule: '按来源评价', maxScore: 120, weight: 1, target: 100, actual: 100, dataScore: 100, evaluationScore: null, totalScore: 100, weightedScore: 100, note: '' }], finalScore: 100, businessScore: 100, abilityScore: null, weightTotal: 1, readyToArchive: true, issues: [] } as AssessmentDocument;
async function confirmForExport(db: StagingDatabase, row: {id: string; employeeId: string; month: string}, accountUserId = 'U-SALES-01') {
  const manager = { id: 'U-ADMIN-01', permissions: ['assessment.manage'] };
  const binding = await db.query<{employee_id: string; active: boolean}>('SELECT employee_id,active FROM assessment_bindings WHERE user_id=$1', [accountUserId]);
  if (!binding.rows.length) await saveAssessmentBinding(db, { accountUserId, employeeId: row.employeeId, active: true, expectedBinding: null }, manager.id);
  const employee = { id: accountUserId, permissions: ['assessment.view'] };
  const detail = await getAssessmentDocument(db, row.id, employee);
  return detail.archive.status === 'archived' ? detail : archiveAssessmentDocument(db, row.id, { expectedVersion: detail.archive.contentVersion }, employee);
}
async function exportAsEmployee(db: StagingDatabase, documentId: string, archiveVersion?: number) {
  const document = await db.query<{ employee_id: string }>('SELECT employee_id FROM assessment_documents WHERE id=$1', [documentId]);
  const employeeId = document.rows[0]!.employee_id;
  let binding = await db.query<{ user_id: string }>('SELECT user_id FROM assessment_bindings WHERE employee_id=$1 AND active=true LIMIT 1', [employeeId]);
  if (!binding.rows.length) {
    const occupied = await db.query('SELECT 1 FROM assessment_bindings WHERE user_id=$1 AND active=true', ['U-SALES-01']);
    const accountUserId = occupied.rows.length ? 'U-FIN-01' : 'U-SALES-01';
    await saveAssessmentBinding(db, { accountUserId, employeeId, active: true, expectedBinding: null }, 'admin');
    binding = { rows: [{ user_id: accountUserId }] } as typeof binding;
  }
  return reprintAssessmentDocument(db, documentId, { id: binding.rows[0]!.user_id, permissions: ['assessment.view'] }, archiveVersion);
}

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
  it('saves optional table configuration and isolates monthly failures without changing archived snapshots', async () => {
    const { app, db, auth } = await setup();
    await request(app).put('/api/integration/feishu').set('Authorization', auth)
      .send({ ...source, summaryTableId: '', periodTableId: '', bindings: [] }).expect(200);
    const person = {
      id: '', personRecordId: document.personRecordId, ...document.employee,
      detailTableId: 'tblAlice', detailTableName: '本地验收', detailUrl: `${source.sourceUrl}?table=tblAlice`,
      status: 'ready' as const, message: null, documentCount: 3, identityVerified: true
    };
    await syncAssessments(db, key, 'test', async () => ({ baseToken: 'BaseToken123', mappingMode: 'people-table',
      documents: ['2026-08', '2026-09', '2026-10'].map(month => ({ ...document, month })), sources: [person] }));
    const admin = { id: 'U-ADMIN-01', permissions: ['assessment.view', 'assessment.viewAll'] };
    const rows = await listAssessmentDocuments(db, admin);
    const august = rows.find(row => row.month === '2026-08')!;
    await confirmForExport(db, august);
    const employee = { id: 'U-SALES-01', permissions: ['assessment.view'] };
    const before = await getAssessmentDocument(db, august.id, employee);
    expect(before.previewHtml.includes('未填写按 0 分')).toBe(false);
    expect(before.previewHtml.includes('未填写')).toBe(true);
    await syncAssessments(db, key, 'test', async () => ({ baseToken: 'BaseToken123', mappingMode: 'people-table',
      documents: [{ ...document, finalScore: 95 }, { ...document, month: '2026-08', finalScore: 1 }],
      sources: [{ ...person, status: 'needs-attention', message: '十月权重无效', monthIssues: [{ month: '2026-10', message: '十月权重无效' }] }] }));
    const after = await listAssessmentDocuments(db, employee);
    expect(after.find(row => row.month === '2026-09')).toMatchObject({ score: 95, status: 'ready', archive: { canArchive: true } });
    expect(after.find(row => row.month === '2026-10')).toMatchObject({ score: 100, status: 'draft', archive: { canArchive: false } });
    const october = after.find(row => row.month === '2026-10')!;
    const bad = await getAssessmentDocument(db, october.id, employee);
    expect(bad.readinessMessage).toContain('十月权重无效');
    await expect(archiveAssessmentDocument(db, october.id, { expectedVersion: bad.archive.contentVersion }, employee))
      .rejects.toMatchObject({ code: 'ASSESSMENT_SOURCE_UNVERIFIED' });
    const unchanged = await getAssessmentDocument(db, august.id, employee);
    expect(unchanged.score).toBe(100);
    expect(unchanged.previewHtml === before.previewHtml).toBe(true);
    expect(unchanged.archive.version).toBe(before.archive.version);
  });

  it('lets HR read all employees while each employee alone prints their own archive', async () => {
    const { app, db, auth } = await setup();
    await request(app).put('/api/integration/feishu').set('Authorization', auth).send(source).expect(200);
    await syncAssessments(db, key, 'test', async () => ({ baseToken: 'BaseToken123', documents: [
      document, { ...document, personRecordId: 'recBob', employee: { ...document.employee, name: '本地验收乙', employeeNo: 'DEMO002' } }
    ] }));
    await request(app).post('/api/users').set('Authorization', auth).send({
      loginAccount: 'local-hr', name: '本地验收·人事', roleId: 'human_resources', initialPassword: 'LocalHrPassword123!'
    }).expect(201);
    const login = await request(app).post('/api/auth/login').send({ loginAccount: 'local-hr', password: 'LocalHrPassword123!' }).expect(200);
    const changed = await request(app).post('/api/auth/password').set('Authorization', `Bearer ${login.body.data.token}`)
      .send({ currentPassword: 'LocalHrPassword123!', newPassword: 'LocalHrChangedPassword123!' }).expect(200);
    const hrAuth = `Bearer ${changed.body.data.token}`;
    const me = await request(app).get('/api/auth/me').set('Authorization', hrAuth).expect(200);
    expect(me.body.data.permissions).toEqual(['assessment.view', 'assessment.viewAll', 'assessment.confirmation.manage']);
    const list = await request(app).get('/api/assessment/documents').set('Authorization', hrAuth).expect(200);
    expect(list.body.data).toHaveLength(2);
    for (const [index, row] of list.body.data.entries()) {
      await request(app).get(`/api/assessment/documents/${row.id}`).set('Authorization', hrAuth).expect(200);
      await confirmForExport(db, row, index === 0 ? 'U-SALES-01' : 'U-FIN-01');
      await request(app).post(`/api/assessment/documents/${row.id}/export`).set('Authorization', hrAuth).expect(403);
      expect((await exportAsEmployee(db, row.id)).html).toContain(row.employeeName);
    }
    for (const path of ['/api/products', '/api/sales-units', '/api/users', '/api/roles', '/api/integration/feishu', '/api/assessment/bindings']) {
      await request(app).get(path).set('Authorization', hrAuth).expect(403);
    }
    await request(app).get('/api/assessment/source-status').set('Authorization', hrAuth).expect(403);
    await request(app).post('/api/assessment/sync').set('Authorization', hrAuth).expect(403);
    await request(app).put('/api/assessment/bindings').set('Authorization', hrAuth).send({}).expect(403);
    await request(app).post('/api/integration/feishu/sync').set('Authorization', hrAuth).expect(403);
  });
  it('requires authorization, encrypts secrets, rejects stale configuration and unsafe source addresses', async () => {
    const {app,db,auth}=await setup();
    await request(app).get('/api/integration/feishu').expect(401);
    await request(app).get('/api/assessment/source-status').expect(401);
    await request(app).post('/api/assessment/sync').expect(401);
    const assessmentStatus = await request(app).get('/api/assessment/source-status').set('Authorization',auth).expect(200);
    expect(assessmentStatus.body.data).toMatchObject({configured:false,mappingMode:'legacy',sources:[]});
    const syncBeforeConfiguration = await request(app).post('/api/assessment/sync').set('Authorization',auth).expect(409);
    expect(syncBeforeConfiguration.body.error.code).toBe('FEISHU_DISABLED');
    const initial=await request(app).get('/api/integration/feishu').set('Authorization',auth).expect(200);
    expect(initial.body.data.configured).toBe(false);
    expect(initial.body.data.syncIntervalMinutes).toBe(5);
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
    await expect(reprintAssessmentDocument(db,rows[0].id,restricted)).rejects.toMatchObject({status:404});
    const users=await db.query('SELECT id FROM users LIMIT 1');
    await saveAssessmentBinding(db,{accountUserId:users.rows[0].id,employeeId:rows[0].employeeId,active:true,expectedBinding:null},'admin');
    expect(await listAssessmentDocuments(db,{...restricted,id:users.rows[0].id})).toHaveLength(1);
    await confirmForExport(db, rows[0], users.rows[0].id);
    const exported=await exportAsEmployee(db,rows[0].id);expect(exported.html).toContain('本地验收甲');
    await exportAsEmployee(db,rows[0].id);
    expect((await db.query('SELECT * FROM assessment_exports')).rows).toHaveLength(1);
    expect(await syncAssessments(db,key,'automatic-sync',loader,true)).toBeNull();
    await expect(syncAssessments(db,key,'test',async()=>{throw new Error('secret-token-never-echo');})).rejects.toMatchObject({code:'FEISHU_SYNC_FAILED'});
    expect(await listAssessmentDocuments(db,admin)).toHaveLength(1);
    const status=await request(app).get('/api/integration/feishu').set('Authorization',auth).expect(200);
    expect(status.body.data.lastSyncStatus).toBe('failed');expect(JSON.stringify(status.body)).not.toContain('secret-token');
    await syncAssessments(db,key,'test',async()=>({baseToken:'BaseToken123',documents:[{...document,finalScore:null,readyToArchive:false}]}));
    expect((await getAssessmentDocument(db,rows[0].id,admin))).toMatchObject({score:100,qualified:true,status:'ready',archive:{status:'archived'}});
    expect((await exportAsEmployee(db,rows[0].id)).html).toBe(exported.html);
    expect((await db.query('SELECT html FROM assessment_exports')).rows[0].html).toBe(exported.html);
  });
  it('keeps blank-number employees separate and preserves assignment when a number is supplied later', async () => {
    const { app, db, auth } = await setup();
    await request(app).put('/api/integration/feishu').set('Authorization', auth).send(source).expect(200);
    const blank = { ...document, employee: { ...document.employee, employeeNo: '' } };
    const other = { ...blank, personRecordId: 'recBob', employee: { ...blank.employee, name: '本地验收乙' } };
    await syncAssessments(db, key, 'test', async () => ({ baseToken: 'BaseToken123', documents: [blank, other] }));
    const admin = { id: 'admin', permissions: ['assessment.view', 'assessment.viewAll'] };
    const before = await listAssessmentDocuments(db, admin);
    expect(before).toHaveLength(2);
    expect(new Set(before.map(row => row.employeeId)).size).toBe(2);
    const alice = before.find(row => row.employeeName === blank.employee.name)!;
    await saveAssessmentBinding(db, { accountUserId: 'U-SALES-01', employeeId: alice.employeeId, active: true, expectedBinding: null }, 'admin');
    const viewer = { id: 'U-SALES-01', permissions: ['assessment.view'] };
    expect((await getAssessmentDocument(db, alice.id, viewer)).employeeNo).toBe('');
    expect((await listAssessmentDocuments(db, viewer)).map(row => row.id)).toEqual([alice.id]);
    await syncAssessments(db, key, 'test', async () => ({ baseToken: 'BaseToken123', documents: [document, other] }));
    expect((await listAssessmentDocuments(db, viewer)).map(row => row.id)).toEqual([alice.id]);
    expect((await getAssessmentDocument(db, alice.id, viewer)).employeeNo).toBe('DEMO001');
  });

  it('only links a current snapshot to its summary source for integration readers', async () => {
    const { app, db, auth } = await setup();
    await request(app).put('/api/integration/feishu').set('Authorization', auth)
      .send({ ...source, sourceUrl: `${source.sourceUrl}?view=old&table=tblOther#old` }).expect(200);
    await syncAssessments(db, key, 'test', async () => ({ baseToken: 'BaseToken123', documents: [document] }));
    const viewer = { id: 'admin', permissions: ['assessment.view', 'assessment.viewAll'] };
    const [row] = await listAssessmentDocuments(db, viewer);
    expect((await getAssessmentDocument(db, row.id, viewer)).sourceUrl).toBeNull();
    const reader = { ...viewer, permissions: [...viewer.permissions, 'integration.view'] };
    const detail = await getAssessmentDocument(db, row.id, reader);
    expect(detail.sourceUrl).toBe(`${source.sourceUrl}?table=tblSummary`);
    expect(detail).not.toHaveProperty('source_config');
    expect(JSON.stringify(detail)).not.toContain(source.appSecret);
    await expect(getAssessmentDocument(db, row.id, { id: 'unbound', permissions: ['assessment.view', 'integration.view'] })).rejects.toMatchObject({ status: 404 });
    await request(app).put('/api/integration/feishu').set('Authorization', auth)
      .send({ ...source, expectedRevision: 1, sourceUrl: 'https://example.feishu.cn/base/NewBase' }).expect(200);
    expect((await getAssessmentDocument(db, row.id, reader)).sourceUrl).toBeNull();
  });

  it('reports account access using effective role permissions and uses the newest employee details', async () => {
    const { app, db, auth } = await setup();
    await request(app).put('/api/integration/feishu').set('Authorization', auth).send(source).expect(200);
    await syncAssessments(db, key, 'test', async () => ({ baseToken: 'BaseToken123', documents: [
      document,
      { ...document, month: '2026-10', employee: { ...document.employee, department: '新部门', position: '新岗位' } }
    ] }));
    await db.query("UPDATE roles SET permissions_json=$1,data_json=jsonb_set(data_json,'{visiblePages}',$2::jsonb) WHERE id='sales'", [JSON.stringify(['assessment.view']), JSON.stringify(['assessment.documents'])]);
    await db.query("UPDATE roles SET permissions_json=$1,data_json=jsonb_set(data_json,'{visiblePages}',$2::jsonb) WHERE id='finance'", [JSON.stringify(['assessment.view', 'assessment.viewAll']), JSON.stringify(['assessment.documents'])]);
    await db.query("UPDATE roles SET permissions_json=$1,data_json=jsonb_set(data_json,'{visiblePages}',$2::jsonb) WHERE id='product_manager'", [JSON.stringify(['assessment.view', 'assessment.viewAll']), JSON.stringify(['products.products'])]);
    await db.query("UPDATE roles SET permissions_json=$1,data_json=jsonb_set(data_json,'{visiblePages}',$2::jsonb) WHERE id='supervisor'", [JSON.stringify(['assessment.viewAll']), JSON.stringify(['assessment.documents'])]);
    const result = await getAssessmentBindings(db);
    expect(result.employees).toEqual([{ id: result.employees[0].id, name: '本地验收甲', employeeNo: 'DEMO001', department: '新部门', position: '新岗位' }]);
    expect(result.accounts.find(account => account.id === 'U-SALES-01')).toMatchObject({ active: true, canViewAssessment: true, canViewAll: false });
    expect(result.accounts.find(account => account.id === 'U-FIN-01')).toMatchObject({ active: true, canViewAssessment: true, canViewAll: true });
    expect(result.accounts.find(account => account.id === 'U-PM-01')).toMatchObject({ active: true, canViewAssessment: false, canViewAll: false });
    expect(result.accounts.find(account => account.id === 'U-SUP-01')).toMatchObject({ active: true, canViewAssessment: false, canViewAll: false });
    expect(JSON.stringify(result.accounts)).not.toContain('loginAccount');
  });
  it('lets an administrator preassign a person without granting the recipient assessment access', async () => {
    const { app, db, auth } = await setup();
    // Explicitly restricted role: default employee roles now include self assessment access.
    await db.query("UPDATE roles SET permissions_json='[]'::jsonb WHERE id='product_manager'");
    await request(app).put('/api/integration/feishu').set('Authorization', auth).send(source).expect(200);
    await syncAssessments(db, key, 'test', async () => ({ baseToken: 'BaseToken123', documents: [document,
      { ...document, personRecordId: 'recBob', employee: { ...document.employee, name: '本地验收乙' } }
    ] }));
    const rows = await listAssessmentDocuments(db, { id: 'admin', permissions: ['assessment.view', 'assessment.viewAll'] });
    const alice = rows.find(row => row.employeeName === document.employee.name)!;
    const bob = rows.find(row => row.id !== alice.id)!;
    const rolesBefore = (await db.query("SELECT permissions_json,data_json FROM roles WHERE id='product_manager'")).rows;
    const assigned = await request(app).put('/api/assessment/bindings').set('Authorization', auth)
      .send({ accountUserId: 'U-PM-01', employeeId: alice.employeeId, active: true, expectedBinding: null }).expect(200);
    expect(assigned.body.data.accounts.find((account: {id: string}) => account.id === 'U-PM-01').canViewAssessment).toBe(false);
    expect(assigned.body.data.bindings).toContainEqual(expect.objectContaining({ accountUserId: 'U-PM-01', employeeId: alice.employeeId, active: true }));
    expect((await db.query("SELECT permissions_json,data_json FROM roles WHERE id='product_manager'")).rows).toEqual(rolesBefore);
    const login = await request(app).post('/api/auth/login').send({ loginAccount: 'caiyan', password: 'Demo123!' }).expect(200);
    const changed = await request(app).post('/api/auth/password').set('Authorization', `Bearer ${login.body.data.token}`)
      .send({ currentPassword: 'Demo123!', newPassword: 'LocalAssessment123!' }).expect(200);
    const viewerAuth = `Bearer ${changed.body.data.token}`;
    await request(app).get('/api/assessment/documents').set('Authorization', viewerAuth).expect(403);
    await request(app).get(`/api/assessment/documents/${alice.id}`).set('Authorization', viewerAuth).expect(403);
    await request(app).put('/api/assessment/bindings').set('Authorization', viewerAuth)
      .send({ accountUserId: 'U-PM-01', employeeId: bob.employeeId, active: true, expectedBinding: { employeeId: alice.employeeId, active: true } }).expect(403);
    await db.query("UPDATE roles SET permissions_json=$1,data_json=jsonb_set(data_json,'{visiblePages}',$2::jsonb) WHERE id='product_manager'", [JSON.stringify(['assessment.view']), JSON.stringify(['assessment.documents'])]);
    const visible = await request(app).get('/api/assessment/documents').set('Authorization', viewerAuth).expect(200);
    expect(visible.body.data.map((row: {id: string}) => row.id)).toEqual([alice.id]);
    await request(app).get(`/api/assessment/documents/${bob.id}`).set('Authorization', viewerAuth).expect(404);
  });
  it('limits a regular account to its assigned person even when another person is current', async () => {
    const { app, db, auth } = await setup();
    await request(app).put('/api/integration/feishu').set('Authorization', auth).send(source).expect(200);
    await syncAssessments(db, key, 'test', async () => ({ baseToken: 'BaseToken123', documents: [document, { ...document, personRecordId: 'recBob', employee: { ...document.employee, name: '本地验收乙', employeeNo: 'DEMO002' } }] }));
    const all = await listAssessmentDocuments(db, { id: 'admin', permissions: ['assessment.view', 'assessment.viewAll'] });
    const alice = all.find(row => row.employeeName === '本地验收甲')!;
    const bob = all.find(row => row.employeeName === '本地验收乙')!;
    await saveAssessmentBinding(db, { accountUserId: 'U-SALES-01', employeeId: alice.employeeId, active: true, expectedBinding: null }, 'admin');
    const viewer = { id: 'U-SALES-01', permissions: ['assessment.view'] };
    expect((await listAssessmentDocuments(db, viewer)).map(row => row.id)).toEqual([alice.id]);
    await expect(getAssessmentDocument(db, bob.id, viewer)).rejects.toMatchObject({ status: 404 });
  });
  it('uses an exact saved summary record to clear only the legacy ownership issue', async () => {
    const { app, db, auth } = await setup();
    await request(app).put('/api/integration/feishu').set('Authorization', auth).send(source).expect(200);
    const manager = { id: 'admin', permissions: ['assessment.view', 'assessment.viewAll', 'assessment.manage', 'assessment.export'] };
    const legacyIssues = ['月度汇总缺少人员关联或员工编号，不能正式归档'];
    const evidenced = { ...document, summaryRecordId: 'recSummary', issues: legacyIssues, readyToArchive: false };
    const loader = async () => ({ baseToken: 'BaseToken123', documents: [evidenced] });
    await syncAssessments(db, key, 'test', loader);
    const [row] = await listAssessmentDocuments(db, manager);
    expect(row).toMatchObject({ status: 'ready', canExport: false, ownershipConfirmed: false });
    expect(await getAssessmentDocument(db, row.id, manager)).toMatchObject({ readinessMessage: '' });
    await confirmForExport(db, row);
    const exported = await exportAsEmployee(db, row.id);
    await syncAssessments(db, key, 'test', loader);
    expect((await getAssessmentDocument(db, row.id, manager)).status).toBe('ready');
    expect((await exportAsEmployee(db, row.id)).version).toBe(exported.version);
    expect((await db.query('SELECT id FROM assessment_ownership_confirmations')).rows).toHaveLength(0);

    // A saved record ID belonging to another summary stays blocked.
    // Legacy snapshots instead use the successful importer and unchanged scope.
    await syncAssessments(db, key, 'test', async () => ({ baseToken: 'BaseToken123', documents: [{ ...evidenced, summaryRecordId: 'recOther' }] }));
    expect(await getAssessmentDocument(db, row.id, manager)).toMatchObject({ status: 'ready', canExport: false, archive: { status: 'archived' } });
    await syncAssessments(db, key, 'test', async () => ({ baseToken: 'BaseToken123', documents: [{ ...document, issues: legacyIssues, readyToArchive: false }] }));
    expect(await getAssessmentDocument(db, row.id, { id: 'U-SALES-01', permissions: ['assessment.view'] })).toMatchObject({ status: 'ready', canExport: true });
    await request(app).put('/api/integration/feishu').set('Authorization', auth).send({ ...source, expectedRevision: 1 }).expect(200);
    expect(await getAssessmentDocument(db, row.id, manager)).toMatchObject({ status: 'draft', canExport: false });
  });
  it('keeps an archived source snapshot unchanged across provenance and score changes', async () => {
    const { app, db, auth } = await setup();
    const twoSummaries = { ...source, bindings: [{ ...source.bindings[0]!, summaryRecordIds: ['recSummary', 'recSummary2'] }] };
    await request(app).put('/api/integration/feishu').set('Authorization', auth).send(twoSummaries).expect(200);
    const manager = { id: 'admin', permissions: ['assessment.view', 'assessment.viewAll', 'assessment.export'] };
    await syncAssessments(db, key, 'test', async () => ({ baseToken: 'BaseToken123', documents: [document] }));
    const [row] = await listAssessmentDocuments(db, manager);
    await confirmForExport(db, row);
    const first = await exportAsEmployee(db, row.id);
    const before = (await db.query('SELECT data_json,fingerprint FROM assessment_documents WHERE id=$1', [row.id])).rows[0];
    const changed = { ...document, summaryRecordId: 'recSummary2', finalScore: 95 };
    await syncAssessments(db, key, 'test', async () => ({ baseToken: 'BaseToken123', documents: [changed] }));
    const after = (await db.query('SELECT data_json,fingerprint FROM assessment_documents WHERE id=$1', [row.id])).rows[0];
    expect(after).toEqual(before);
    expect((await exportAsEmployee(db, row.id)).html).toBe(first.html);
    expect((await db.query('SELECT version FROM assessment_exports WHERE document_id=$1', [row.id])).rows).toEqual([{ version: 1 }]);
  });
  it('reads legacy imported ownership without a confirmation or any data rewrite', async () => {
    const { app, db, auth } = await setup();
    await request(app).put('/api/integration/feishu').set('Authorization', auth).send(source).expect(200);
    const legacy = { ...document, issues: ['月度汇总缺少人员关联或员工编号，不能正式归档'], readyToArchive: false };
    await syncAssessments(db, key, 'test', async () => ({ baseToken: 'BaseToken123', documents: [legacy] }));
    const manager = { id: 'admin', permissions: ['assessment.view', 'assessment.viewAll', 'assessment.manage', 'assessment.export'] };
    const before = (await db.query('SELECT * FROM assessment_documents')).rows;
    const [row] = await listAssessmentDocuments(db, manager);
    expect(row).toMatchObject({ status: 'ready', canExport: false });
    const detail = await getAssessmentDocument(db, row.id, manager);
    expect(detail.readinessMessage).toBe('');
    expect(detail).not.toHaveProperty('ownershipConfirmation');
    await confirmForExport(db, row);
    const first = await exportAsEmployee(db, row.id);
    expect((await exportAsEmployee(db, row.id)).version).toBe(first.version);
    expect((await db.query('SELECT data_json,fingerprint FROM assessment_documents')).rows).toEqual(before.map((item: {data_json:string;fingerprint:string}) => ({data_json:item.data_json,fingerprint:item.fingerprint})));
    expect((await db.query('SELECT id FROM assessment_ownership_confirmations')).rows).toHaveLength(0);
    await request(app).post(`/api/assessment/documents/${row.id}/confirm-ownership`).set('Authorization', auth).send({}).expect(404);
    await expect(getAssessmentDocument(db, row.id, { id: 'unmatched', permissions: ['assessment.view'] })).rejects.toMatchObject({ status: 404 });
    await expect(reprintAssessmentDocument(db, row.id, { id: 'unmatched', permissions: ['assessment.view'] })).rejects.toMatchObject({ status: 404 });
  });
  it('does not clear other archive issues or trust legacy snapshots outside their successful scope', async () => {
    const { app, db, auth } = await setup();
    await request(app).put('/api/integration/feishu').set('Authorization', auth).send(source).expect(200);
    const issue = '月度汇总缺少人员关联或员工编号，不能正式归档';
    const legacy = { ...document, issues: [issue, '权重合计不是 100%'], readyToArchive: false };
    await syncAssessments(db, key, 'test', async () => ({ baseToken: 'BaseToken123', documents: [legacy] }));
    const manager = { id: 'admin', permissions: ['assessment.view', 'assessment.viewAll', 'assessment.export'] };
    const [row] = await listAssessmentDocuments(db, manager);
    expect(await getAssessmentDocument(db, row.id, manager)).toMatchObject({ status: 'draft', canExport: false, readinessMessage: '权重合计不是 100%' });
    await expect(confirmForExport(db, row)).rejects.toMatchObject({ code: 'ASSESSMENT_INCOMPLETE' });
    const original = (await db.query("SELECT last_success_scope FROM assessment_integrations WHERE id='feishu'")).rows[0].last_success_scope;
    for (const scope of [null, '{}', 'invalid', JSON.stringify({ configured: '0'.repeat(64), resolved: '1'.repeat(64) })]) {
      await db.query("UPDATE assessment_integrations SET last_success_scope=$1 WHERE id='feishu'", [scope]);
      expect((await getAssessmentDocument(db, row.id, manager)).readinessMessage).toContain(issue);
    }
    await db.query("UPDATE assessment_integrations SET last_success_scope=$1 WHERE id='feishu'", [original]);
    await db.query("UPDATE assessment_documents SET month='2026-10' WHERE id=$1", [row.id]);
    expect((await getAssessmentDocument(db, row.id, manager)).readinessMessage).toContain(issue);
    await db.query("UPDATE assessment_documents SET month='2026-09' WHERE id=$1", [row.id]);
    await request(app).put('/api/integration/feishu').set('Authorization', auth).send({ ...source, expectedRevision: 1 }).expect(200);
    expect(await getAssessmentDocument(db, row.id, manager)).toMatchObject({ status: 'draft', canExport: false, readinessMessage: '来源配置已变化，请先完成一次成功拉取。' });
  });
  it('rejects missing or shared explicit legacy bindings and preserves historical confirmations', async () => {
    const { app, db, auth } = await setup();
    await request(app).put('/api/integration/feishu').set('Authorization', auth).send(source).expect(200);
    const legacy = { ...document, issues: ['月度汇总缺少人员关联或员工编号，不能正式归档'], readyToArchive: false };
    const manager = { id: 'admin', permissions: ['assessment.view', 'assessment.viewAll', 'assessment.export'] };
    const loader = async () => ({ baseToken: 'BaseToken123', documents: [legacy] });
    for (const [index, bindings] of [
      [{ personRecordId: 'recAlice', detailTableId: 'tblAlice' }],
      [...source.bindings, { personRecordId: 'recBob', detailTableId: 'tblBob', summaryRecordIds: ['recSummary'] }]
    ].entries()) {
      await request(app).put('/api/integration/feishu').set('Authorization', auth).send({ ...source, expectedRevision: index + 1, bindings }).expect(200);
      // Inject an impossible legacy loader result to exercise fail-closed reading.
      await syncAssessments(db, key, 'test', loader);
      const [row] = await listAssessmentDocuments(db, manager);
      expect(await getAssessmentDocument(db, row.id, manager)).toMatchObject({ status: 'draft', canExport: false });
    }
    await request(app).put('/api/integration/feishu').set('Authorization', auth).send({ ...source, expectedRevision: 3 }).expect(200);
    await syncAssessments(db, key, 'test', loader);
    const saved = (await db.query('SELECT * FROM assessment_documents WHERE is_current ORDER BY synced_at DESC LIMIT 1')).rows[0];
    await db.query('INSERT INTO assessment_ownership_confirmations (id,document_id,employee_id,fingerprint,config_revision,actor_id) VALUES ($1,$2,$3,$4,$5,$6)', ['historical-confirmation', saved.id, saved.employee_id, saved.fingerprint, saved.config_revision, 'prior-admin']);
    await confirmForExport(db, { id: saved.id, employeeId: saved.employee_id, month: document.month });
    const first = await exportAsEmployee(db, saved.id);
    expect((await exportAsEmployee(db, saved.id)).version).toBe(first.version);
    expect((await db.query('SELECT id FROM assessment_ownership_confirmations')).rows).toEqual([{ id: 'historical-confirmation' }]);
  });
  it('can disable only the existing assignment after its source person is no longer current', async () => {
    const { app, db, auth } = await setup();
    await request(app).put('/api/integration/feishu').set('Authorization', auth).send(source).expect(200);
    await syncAssessments(db, key, 'test', async () => ({ baseToken: 'BaseToken123', documents: [document] }));
    const [alice] = await listAssessmentDocuments(db, { id: 'admin', permissions: ['assessment.view', 'assessment.viewAll'] });
    await saveAssessmentBinding(db, { accountUserId: 'U-SALES-01', employeeId: alice.employeeId, active: true, expectedBinding: null }, 'admin');
    await request(app).put('/api/integration/feishu').set('Authorization', auth).send({ ...source, expectedRevision: 1, bindings: [{ personRecordId: 'recBob', detailTableId: 'tblBob' }] }).expect(200);
    await syncAssessments(db, key, 'test', async () => ({ baseToken: 'BaseToken123', documents: [{ ...document, personRecordId: 'recBob', employee: { ...document.employee, name: '本地验收乙', employeeNo: 'DEMO002' } }] }));
    const [bob] = await listAssessmentDocuments(db, { id: 'admin', permissions: ['assessment.view', 'assessment.viewAll'] });
    const previous = { employeeId: alice.employeeId, active: true };
    await expect(saveAssessmentBinding(db, { accountUserId: 'U-SALES-01', employeeId: bob.employeeId, active: false, expectedBinding: previous }, 'admin')).rejects.toMatchObject({ code: 'INVALID_BINDING' });
    await expect(saveAssessmentBinding(db, { accountUserId: 'U-FIN-01', employeeId: alice.employeeId, active: false, expectedBinding: null }, 'admin')).rejects.toMatchObject({ code: 'INVALID_BINDING' });
    await expect(saveAssessmentBinding(db, { accountUserId: 'U-SALES-01', employeeId: alice.employeeId, active: true, expectedBinding: previous }, 'admin')).rejects.toMatchObject({ code: 'INVALID_BINDING' });
    await saveAssessmentBinding(db, { accountUserId: 'U-SALES-01', employeeId: alice.employeeId, active: false, expectedBinding: previous }, 'admin');
    expect((await getAssessmentBindings(db)).bindings.find(row => row.accountUserId === 'U-SALES-01')).toMatchObject({ employeeId: alice.employeeId, active: false });
  });
  it('rejects stale snapshots for concurrent first assignment and later changes', async () => {
    const { app, db, auth } = await setup();
    await request(app).put('/api/integration/feishu').set('Authorization', auth).send(source).expect(200);
    await syncAssessments(db, key, 'test', async () => ({ baseToken: 'BaseToken123', documents: [document, { ...document, personRecordId: 'recBob', employee: { ...document.employee, name: '本地验收乙', employeeNo: 'DEMO002' } }] }));
    const all = await listAssessmentDocuments(db, { id: 'admin', permissions: ['assessment.view', 'assessment.viewAll'] });
    const alice = all.find(row => row.employeeName === '本地验收甲')!;
    const bob = all.find(row => row.employeeName === '本地验收乙')!;
    const accountUserId = 'U-SALES-01';
    await expect(saveAssessmentBinding(db, { accountUserId, employeeId: alice.employeeId, active: true }, 'admin')).rejects.toMatchObject({ status: 400, code: 'INVALID_BINDING' });
    const first = await Promise.allSettled([
      saveAssessmentBinding(db, { accountUserId, employeeId: alice.employeeId, active: true, expectedBinding: null }, 'admin-a'),
      saveAssessmentBinding(db, { accountUserId, employeeId: bob.employeeId, active: true, expectedBinding: null }, 'admin-b')
    ]);
    expect(first.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(first.filter(result => result.status === 'rejected').map(result => result.reason)).toMatchObject([{ status: 409, code: 'BINDING_CHANGED' }]);
    const original = (await getAssessmentBindings(db)).bindings.find(row => row.accountUserId === accountUserId)!;
    const changedEmployeeId = original.employeeId === alice.employeeId ? bob.employeeId : alice.employeeId;
    const expectedBinding = { employeeId: original.employeeId, active: true };
    const second = await Promise.allSettled([
      saveAssessmentBinding(db, { accountUserId, employeeId: original.employeeId, active: false, expectedBinding }, 'admin-a'),
      saveAssessmentBinding(db, { accountUserId, employeeId: changedEmployeeId, active: true, expectedBinding }, 'admin-b')
    ]);
    expect(second.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(second.filter(result => result.status === 'rejected').map(result => result.reason)).toMatchObject([{ status: 409, code: 'BINDING_CHANGED' }]);
  });
  it('retains successful data across config edits and failed or shrinking pulls', async () => {
    const {app,db,auth}=await setup();
    await request(app).put('/api/integration/feishu').set('Authorization',auth).send(source).expect(200);
    await syncAssessments(db,key,'test',async()=>({baseToken:'BaseToken123',documents:[document,{...document,month:'2026-10'}]}));
    const admin={id:'admin',permissions:['assessment.view','assessment.viewAll','assessment.export']};
    const [boundDocument] = await listAssessmentDocuments(db, admin);
    await saveAssessmentBinding(db, { accountUserId: 'U-SALES-01', employeeId: boundDocument.employeeId, active: true, expectedBinding: null }, 'admin');
    await expect(syncAssessments(db,key,'test',async()=>({baseToken:'BaseToken123',documents:[document]}))).rejects.toMatchObject({code:'SOURCE_RECORDS_REMOVED'});
    expect(await listAssessmentDocuments(db,admin)).toHaveLength(2);
    await expect(syncAssessments(db,key,'test',async()=>({baseToken:'BaseToken123',documents:[]}))).rejects.toMatchObject({code:'EMPTY_SOURCE'});
    await request(app).put('/api/integration/feishu').set('Authorization',auth).send({...source,expectedRevision:1,sourceUrl:source.sourceUrl+'?view=another',bindings:[{...source.bindings[0],summaryRecordIds:['recSummary','recSummary']}]}).expect(200);
    await expect(syncAssessments(db,key,'test',async()=>({baseToken:'BaseToken123',documents:[document]}))).rejects.toMatchObject({code:'SOURCE_RECORDS_REMOVED'});
    await expect(syncAssessments(db,key,'test',async()=>({baseToken:'UnexpectedBase',documents:[document]}))).rejects.toMatchObject({code:'SOURCE_RECORDS_REMOVED'});
    const rows=await listAssessmentDocuments(db,admin);expect(rows).toHaveLength(2);expect(rows[0].canExport).toBe(false);
    await expect(confirmForExport(db,rows[0])).rejects.toMatchObject({code:'SOURCE_CONFIG_CHANGED'});
    expect((await getAssessmentDocument(db,rows[0].id,admin)).previewHtml).toContain('本地验收甲');
  });
  it('preserves only same-source failed people and retires old current documents when the people table changes', async () => {
    const { app, db, auth } = await setup();
    await request(app).put('/api/integration/feishu').set('Authorization', auth).send(source).expect(200);
    const bob = { ...document, personRecordId: 'recBob', employee: { ...document.employee, name: '本地验收乙', employeeNo: 'DEMO002' } };
    const sourcePerson = (personRecordId: string, name: string, status: 'ready' | 'needs-attention', message: string | null) => ({
      id: 'loader-id-is-replaced-by-service', personRecordId, name, employeeNo: personRecordId === 'recAlice' ? 'DEMO001' : '',
      department: '示例组织', position: '示例岗位', detailTableId: `tbl${personRecordId}`,
      detailTableName: name, detailUrl: `${source.sourceUrl}?table=tbl${personRecordId}`,
      status, message, documentCount: status === 'ready' ? 1 : 0
    });
    const initial = [sourcePerson('recAlice', '本地验收甲', 'ready', null), sourcePerson('recBob', '本地验收乙', 'ready', null)];
    await syncAssessments(db, key, 'test', async () => ({ baseToken: 'BaseToken123', mappingMode: 'people-table', documents: [document, bob], sources: initial }));
    const admin = { id: 'admin', permissions: ['assessment.view', 'assessment.viewAll', 'assessment.export'] };
    const first = await listAssessmentDocuments(db, admin);
    const oldAlice = first.find(row => row.employeeName === '本地验收甲')!;
    const oldBob = first.find(row => row.employeeName === '本地验收乙')!;
    const partial = await syncAssessments(db, key, 'test', async () => ({
      baseToken: 'BaseToken123', mappingMode: 'people-table', documents: [document],
      sources: [initial[0]!, sourcePerson('recBob', '本地验收乙', 'needs-attention', '明细身份冲突。'), sourcePerson('recCarol', '本地验收丙', 'needs-attention', '暂无明细。')]
    }));
    expect(partial?.warnings).toHaveLength(2);
    const kept = await listAssessmentDocuments(db, admin);
    expect(kept).toHaveLength(2);
    expect(kept.find(row => row.id === oldBob.id)).toMatchObject({ status: 'draft', canExport: false });
    await saveAssessmentBinding(db, { accountUserId: 'U-FIN-01', employeeId: oldBob.employeeId, active: true, expectedBinding: null }, 'admin');
    await expect(confirmForExport(db, oldBob, 'U-FIN-01')).rejects.toMatchObject({ code: 'ASSESSMENT_SOURCE_UNVERIFIED' });
    const status = await request(app).get('/api/assessment/source-status').set('Authorization', auth).expect(200);
    expect(status.body.data).toMatchObject({ lastSyncStatus: 'partial', mappingMode: 'people-table' });
    expect(status.body.data.sources).toHaveLength(3);
    const roster = await getAssessmentBindings(db);
    const carol = roster.employees.find(person => person.name === '本地验收丙')!;
    expect(carol).toBeDefined();
    await saveAssessmentBinding(db, { accountUserId: 'U-SALES-01', employeeId: carol.id, active: true, expectedBinding: null }, 'admin');

    await request(app).put('/api/integration/feishu').set('Authorization', auth)
      .send({ ...source, expectedRevision: 1, peopleTableId: 'tblPeopleNext' }).expect(200);
    expect((await getAssessmentBindings(db)).employees).toEqual([]);
    await expect(saveAssessmentBinding(db, { accountUserId: 'U-ADMIN-01', employeeId: oldBob.employeeId, active: true, expectedBinding: null }, 'admin'))
      .rejects.toMatchObject({ code: 'INVALID_BINDING' });
    await syncAssessments(db, key, 'test', async () => ({
      baseToken: 'BaseToken123', mappingMode: 'people-table', documents: [document], sources: [initial[0]!]
    }));
    const switched = await listAssessmentDocuments(db, admin);
    expect(switched).toHaveLength(1);
    expect(switched[0]?.employeeId).not.toBe(oldAlice.employeeId);
    expect((await db.query('SELECT id,is_current FROM assessment_documents WHERE id=$1', [oldAlice.id])).rows[0].is_current).toBe(false);
    expect((await db.query('SELECT id,is_current FROM assessment_documents WHERE id=$1', [oldBob.id])).rows[0].is_current).toBe(false);
    await expect(getAssessmentDocument(db, oldAlice.id, admin)).rejects.toMatchObject({ status: 404 });
    await expect(saveAssessmentBinding(db, { accountUserId: 'U-ADMIN-01', employeeId: oldBob.employeeId, active: true, expectedBinding: null }, 'admin'))
      .rejects.toMatchObject({ code: 'INVALID_BINDING' });
    expect((await getAssessmentBindings(db)).employees.map(person => person.name)).toEqual(['本地验收甲']);
  });
  it('retains legacy bindings on first people-table sync after removing obsolete configured bindings', async () => {
    const { app, db, auth } = await setup();
    await request(app).put('/api/integration/feishu').set('Authorization', auth).send(source).expect(200);
    await syncAssessments(db, key, 'test', async () => ({ baseToken: 'BaseToken123', documents: [document] }));
    const viewer = { id: 'admin', permissions: ['assessment.view', 'assessment.viewAll'] };
    const [before] = await listAssessmentDocuments(db, viewer);
    await saveAssessmentBinding(db, { accountUserId: 'U-SALES-01', employeeId: before!.employeeId, active: true, expectedBinding: null }, 'admin');
    // Simulate a production row synchronized before the additive identity migration.
    await db.query("UPDATE assessment_integrations SET last_source_identity=NULL WHERE id='feishu'");
    await request(app).put('/api/integration/feishu').set('Authorization', auth)
      .send({ ...source, expectedRevision: 1, bindings: [] }).expect(200);
    const pending = (await db.query("SELECT last_source_identity FROM assessment_integrations WHERE id='feishu'")).rows[0].last_source_identity;
    expect(JSON.parse(pending)).toMatchObject({ key: null, peopleTableId: 'tblPeople' });
    const person = {
      id: 'loader-id', personRecordId: 'recAlice', name: document.employee.name, employeeNo: document.employee.employeeNo,
      department: document.employee.department, position: document.employee.position,
      detailTableId: 'tblAlice', detailTableName: '本地验收甲', detailUrl: `${source.sourceUrl}?table=tblAlice`,
      status: 'ready' as const, message: null, documentCount: 1
    };
    await syncAssessments(db, key, 'test', async () => ({
      baseToken: 'BaseToken123', mappingMode: 'people-table', documents: [document], sources: [person]
    }));
    const [after] = await listAssessmentDocuments(db, viewer);
    expect(after?.employeeId).toBe(before?.employeeId);
    expect((await getAssessmentBindings(db)).bindings.find(binding => binding.accountUserId === 'U-SALES-01'))
      .toMatchObject({ employeeId: before?.employeeId, employeeName: document.employee.name });
    expect((await listAssessmentDocuments(db, { id: 'U-SALES-01', permissions: ['assessment.view'] })).map(row => row.id)).toEqual([before!.id]);

    // The same old row must not transfer that binding to a different Base.
    await db.query("UPDATE assessment_integrations SET last_source_identity=NULL WHERE id='feishu'");
    await request(app).put('/api/integration/feishu').set('Authorization', auth)
      .send({ ...source, expectedRevision: 2, sourceUrl: 'https://example.feishu.cn/base/BaseTokenOther', bindings: [] }).expect(200);
    await syncAssessments(db, key, 'test', async () => ({
      baseToken: 'BaseTokenOther', mappingMode: 'people-table', documents: [document],
      sources: [{ ...person, detailUrl: 'https://example.feishu.cn/base/BaseTokenOther?table=tblAlice' }]
    }));
    const [differentBase] = await listAssessmentDocuments(db, viewer);
    expect(differentBase?.employeeId).not.toBe(before?.employeeId);
    expect(await listAssessmentDocuments(db, { id: 'U-SALES-01', permissions: ['assessment.view'] })).toEqual([]);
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
    await saveAssessmentBinding(db,{accountUserId:'U-SALES-01',employeeId:row.employeeId,active:true,expectedBinding:null},'admin');
    const employee={id:'U-SALES-01',permissions:['assessment.view']};
    const version=(await getAssessmentDocument(db,row.id,employee)).archive.contentVersion;
    let unlock!:()=>void; let locked!:()=>void;
    const release=new Promise<void>(resolve=>{unlock=resolve;});
    const acquired=new Promise<void>(resolve=>{locked=resolve;});
    const change=db.transaction(async (tx: PostgresTransaction)=>{
      await tx.query("UPDATE assessment_integrations SET revision=revision+1 WHERE id='feishu'");
      locked(); await release;
    });
    await acquired;
    let settled=false;
    const exported=archiveAssessmentDocument(db,row.id,{expectedVersion:version},employee).then(value=>({value,error:null}),error=>({value:null,error})).finally(()=>{settled=true;});
    try { await new Promise(resolve=>setTimeout(resolve,50)); expect(settled).toBe(false); }
    finally { unlock(); await change; }
    expect((await exported).error).toMatchObject({code:'SOURCE_CONFIG_CHANGED'});
    expect((await db.query('SELECT id FROM assessment_exports')).rows).toHaveLength(0);
  });

});
