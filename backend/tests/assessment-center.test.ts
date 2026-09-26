import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import request from './helpers/request.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';
import { confirmAssessmentOwnership, exportAssessmentDocument, getAssessmentBindings, getAssessmentDocument, listAssessmentDocuments, saveAssessmentBinding, syncAssessments } from '../src/workflows/assessment/service.js';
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
    await saveAssessmentBinding(db,{accountUserId:users.rows[0].id,employeeId:rows[0].employeeId,active:true,expectedBinding:null},'admin');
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
    expect((await getAssessmentDocument(db,rows[0].id,admin))).toMatchObject({score:0,qualified:false,status:'ready'});
    expect((await exportAssessmentDocument(db,rows[0].id,admin)).html).toContain('>不合格</strong>');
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
    expect(row).toMatchObject({ status: 'ready', canExport: true, ownershipConfirmed: false });
    expect(await getAssessmentDocument(db, row.id, manager)).toMatchObject({ ownershipConfirmation: null, readinessMessage: '' });
    const exported = await exportAssessmentDocument(db, row.id, manager);
    await syncAssessments(db, key, 'test', loader);
    expect((await getAssessmentDocument(db, row.id, manager)).status).toBe('ready');
    expect((await exportAssessmentDocument(db, row.id, manager)).version).toBe(exported.version);
    expect((await db.query('SELECT id FROM assessment_ownership_confirmations')).rows).toHaveLength(0);

    // A record ID from another summary, or an old snapshot with no saved ID,
    // cannot acquire the configured person's ownership by inference.
    await syncAssessments(db, key, 'test', async () => ({ baseToken: 'BaseToken123', documents: [{ ...evidenced, summaryRecordId: 'recOther' }] }));
    expect(await getAssessmentDocument(db, row.id, manager)).toMatchObject({ status: 'draft', canExport: false, ownershipConfirmation: expect.any(Object) });
    await syncAssessments(db, key, 'test', async () => ({ baseToken: 'BaseToken123', documents: [{ ...document, issues: legacyIssues, readyToArchive: false }] }));
    expect(await getAssessmentDocument(db, row.id, manager)).toMatchObject({ status: 'draft', canExport: false, ownershipConfirmation: expect.any(Object) });
    await request(app).put('/api/integration/feishu').set('Authorization', auth).send({ ...source, expectedRevision: 1 }).expect(200);
    expect(await getAssessmentDocument(db, row.id, manager)).toMatchObject({ status: 'draft', canExport: false, ownershipConfirmation: null });
  });
  it('reuses a prior archive when only the first summary record ID is saved', async () => {
    const { app, db, auth } = await setup();
    const twoSummaries = { ...source, bindings: [{ ...source.bindings[0]!, summaryRecordIds: ['recSummary', 'recSummary2'] }] };
    await request(app).put('/api/integration/feishu').set('Authorization', auth).send(twoSummaries).expect(200);
    const manager = { id: 'admin', permissions: ['assessment.view', 'assessment.viewAll', 'assessment.export'] };
    await syncAssessments(db, key, 'test', async () => ({ baseToken: 'BaseToken123', documents: [document] }));
    const [row] = await listAssessmentDocuments(db, manager);
    const first = await exportAssessmentDocument(db, row.id, manager);
    const originalFingerprint = (await db.query('SELECT fingerprint FROM assessment_documents WHERE id=$1', [row.id])).rows[0].fingerprint;
    const withSourceId = { ...document, summaryRecordId: 'recSummary' };
    await syncAssessments(db, key, 'test', async () => ({ baseToken: 'BaseToken123', documents: [withSourceId] }));
    const saved = (await db.query('SELECT data_json,fingerprint FROM assessment_documents WHERE id=$1', [row.id])).rows[0];
    expect(JSON.parse(saved.data_json).summaryRecordId).toBe('recSummary');
    expect(saved.fingerprint).toBe(originalFingerprint);
    expect((await exportAssessmentDocument(db, row.id, manager)).version).toBe(first.version);
    await syncAssessments(db, key, 'test', async () => ({ baseToken: 'BaseToken123', documents: [withSourceId] }));
    expect((await exportAssessmentDocument(db, row.id, manager)).version).toBe(first.version);

    // Changing the configured summary identity creates a version even though
    // the printed document remains byte-for-byte identical.
    const changedSummary = { ...withSourceId, summaryRecordId: 'recSummary2' };
    await syncAssessments(db, key, 'test', async () => ({ baseToken: 'BaseToken123', documents: [changedSummary] }));
    const second = await exportAssessmentDocument(db, row.id, manager);
    expect(second.html).toBe(first.html);
    expect(second.version).toBe(first.version + 1);
    const changedSource = { ...changedSummary, items: [{ ...changedSummary.items[0]!, recordId: 'recItemChanged' }] };
    await syncAssessments(db, key, 'test', async () => ({ baseToken: 'BaseToken123', documents: [changedSource] }));
    const third = await exportAssessmentDocument(db, row.id, manager);
    expect(third.html).not.toBe(second.html);
    expect(third.version).toBe(second.version + 1);
    const changedScore = { ...changedSource, finalScore: 95 };
    await syncAssessments(db, key, 'test', async () => ({ baseToken: 'BaseToken123', documents: [changedScore] }));
    const fourth = await exportAssessmentDocument(db, row.id, manager);
    expect(fourth.html).not.toBe(third.html);
    expect(fourth.version).toBe(third.version + 1);
    await request(app).put('/api/integration/feishu').set('Authorization', auth).send({ ...twoSummaries, expectedRevision: 1 }).expect(200);
    await syncAssessments(db, key, 'test', async () => ({ baseToken: 'BaseToken123', documents: [changedScore] }));
    expect((await exportAssessmentDocument(db, row.id, manager)).version).toBe(fourth.version + 1);
  });
  it('invalidates a pending ownership confirmation when a new source record resolves its issue', async () => {
    const { app, db, auth } = await setup();
    await request(app).put('/api/integration/feishu').set('Authorization', auth).send(source).expect(200);
    const missing = { ...document, issues: ['月度汇总缺少人员关联或员工编号，不能正式归档'], readyToArchive: false };
    await syncAssessments(db, key, 'test', async () => ({ baseToken: 'BaseToken123', documents: [missing] }));
    const manager = { id: 'admin', permissions: ['assessment.view', 'assessment.viewAll', 'assessment.manage'] };
    const [row] = await listAssessmentDocuments(db, manager);
    const pending = (await getAssessmentDocument(db, row.id, manager)).ownershipConfirmation!;
    await syncAssessments(db, key, 'test', async () => ({ baseToken: 'BaseToken123', documents: [{ ...document, summaryRecordId: 'recSummary' }] }));
    expect(await getAssessmentDocument(db, row.id, manager)).toMatchObject({ status: 'ready', ownershipConfirmation: null });
    expect((await db.query('SELECT fingerprint FROM assessment_documents WHERE id=$1', [row.id])).rows[0].fingerprint).not.toBe(pending.expectedFingerprint);
    await request(app).post(`/api/assessment/documents/${row.id}/confirm-ownership`).set('Authorization', auth)
      .send({ employeeId: pending.employeeId, expectedFingerprint: pending.expectedFingerprint, expectedRevision: pending.expectedRevision }).expect(409);
    expect((await db.query('SELECT id FROM assessment_ownership_confirmations')).rows).toHaveLength(0);
  });
  it('confirms a current source person locally without changing the source document or prior exports', async () => {
    const { app, db, auth } = await setup();
    await request(app).put('/api/integration/feishu').set('Authorization', auth).send(source).expect(200);
    const missingOwnership = { ...document, issues: ['月度汇总缺少人员关联或员工编号，不能正式归档'], readyToArchive: false };
    await syncAssessments(db, key, 'test', async () => ({ baseToken: 'BaseToken123', documents: [missingOwnership] }));
    const manager = { id: 'admin', permissions: ['assessment.view', 'assessment.viewAll', 'assessment.manage', 'assessment.export'] };
    const [row] = await listAssessmentDocuments(db, manager);
    const before = await getAssessmentDocument(db, row.id, manager);
    expect(before).toMatchObject({ status: 'draft', canExport: false, ownershipConfirmed: false,
      ownershipConfirmation: { employeeId: row.employeeId, employeeName: '本地验收甲', month: '2026-09', expectedRevision: 1 } });
    const confirmation = before.ownershipConfirmation!;
    const input = { employeeId: confirmation.employeeId, expectedFingerprint: confirmation.expectedFingerprint, expectedRevision: confirmation.expectedRevision };
    expect(JSON.parse((await db.query('SELECT data_json FROM assessment_documents WHERE id=$1', [row.id])).rows[0].data_json)).toMatchObject({ issues: missingOwnership.issues });
    await request(app).post(`/api/assessment/documents/${row.id}/confirm-ownership`).send(input).expect(401);
    await request(app).post(`/api/assessment/documents/${'0'.repeat(64)}/confirm-ownership`).set('Authorization', auth).send(input).expect(404);
    await request(app).post(`/api/assessment/documents/${row.id}/confirm-ownership`).set('Authorization', auth)
      .send({ ...input, expectedFingerprint: '0'.repeat(64) }).expect(409);
    await request(app).post(`/api/assessment/documents/${row.id}/confirm-ownership`).set('Authorization', auth)
      .send({ ...input, employeeId: '0'.repeat(64) }).expect(409);
    await request(app).post(`/api/assessment/documents/${row.id}/confirm-ownership`).set('Authorization', auth)
      .send({ ...input, expectedRevision: 0 }).expect(409);
    const response = await request(app).post(`/api/assessment/documents/${row.id}/confirm-ownership`).set('Authorization', auth).send(input).expect(200);
    expect(response.body.data).toMatchObject({ status: 'ready', canExport: true, ownershipConfirmed: true, ownershipConfirmation: null, readinessMessage: '' });
    await request(app).post(`/api/assessment/documents/${row.id}/confirm-ownership`).set('Authorization', auth).send(input).expect(409);
    expect(JSON.parse((await db.query('SELECT data_json FROM assessment_documents WHERE id=$1', [row.id])).rows[0].data_json)).toMatchObject({ issues: missingOwnership.issues });
    expect((await db.query('SELECT employee_id,fingerprint,config_revision,actor_id FROM assessment_ownership_confirmations')).rows).toMatchObject([{ employee_id: row.employeeId, fingerprint: confirmation.expectedFingerprint, config_revision: 1, actor_id: 'U-ADMIN-01' }]);
    const exported = await exportAssessmentDocument(db, row.id, manager);
    await syncAssessments(db, key, 'test', async () => ({ baseToken: 'BaseToken123', documents: [missingOwnership] }));
    expect((await getAssessmentDocument(db, row.id, manager)).status).toBe('ready');
    expect((await exportAssessmentDocument(db, row.id, manager)).version).toBe(exported.version);
    await syncAssessments(db, key, 'test', async () => ({ baseToken: 'BaseToken123', documents: [{ ...document, summaryRecordId: 'recSummary' }] }));
    expect((await getAssessmentDocument(db, row.id, manager))).toMatchObject({ status: 'ready', ownershipConfirmation: null });
    expect((await exportAssessmentDocument(db, row.id, manager)).version).toBe(exported.version + 1);
    const changed = { ...missingOwnership, employee: { ...missingOwnership.employee, position: '更新岗位' } };
    await syncAssessments(db, key, 'test', async () => ({ baseToken: 'BaseToken123', documents: [changed] }));
    expect((await getAssessmentDocument(db, row.id, manager))).toMatchObject({ status: 'draft', ownershipConfirmed: false });
    await expect(exportAssessmentDocument(db, row.id, manager)).rejects.toMatchObject({ code: 'ASSESSMENT_INCOMPLETE' });
    expect((await db.query('SELECT html FROM assessment_exports')).rows[0].html).toBe(exported.html);
    expect((await db.query('SELECT id FROM assessment_ownership_confirmations')).rows).toHaveLength(1);
    const refreshed = (await getAssessmentDocument(db, row.id, manager)).ownershipConfirmation!;
    await request(app).post(`/api/assessment/documents/${row.id}/confirm-ownership`).set('Authorization', auth).send(input).expect(409);
    await confirmAssessmentOwnership(db, row.id, { employeeId: refreshed.employeeId, expectedFingerprint: refreshed.expectedFingerprint, expectedRevision: refreshed.expectedRevision }, manager);
    await request(app).put('/api/integration/feishu').set('Authorization', auth).send({ ...source, expectedRevision: 1 }).expect(200);
    expect((await getAssessmentDocument(db, row.id, manager))).toMatchObject({ status: 'draft', canExport: false, ownershipConfirmed: false, ownershipConfirmation: null });
    await syncAssessments(db, key, 'test', async () => ({ baseToken: 'BaseToken123', documents: [changed] }));
    expect((await getAssessmentDocument(db, row.id, manager)).ownershipConfirmation).toMatchObject({ expectedRevision: 2 });
    expect((await db.query('SELECT id FROM assessment_ownership_confirmations')).rows).toHaveLength(2);
  });

  it('keeps other archive issues and isolates ownership confirmation from ordinary viewers', async () => {
    const { app, db, auth } = await setup();
    await request(app).put('/api/integration/feishu').set('Authorization', auth).send(source).expect(200);
    const issues = ['月度汇总缺少人员关联或员工编号，不能正式归档', '权重合计不是 100%'];
    await syncAssessments(db, key, 'test', async () => ({ baseToken: 'BaseToken123', documents: [{ ...document, issues, readyToArchive: false }] }));
    const manager = { id: 'admin', permissions: ['assessment.view', 'assessment.viewAll', 'assessment.manage', 'assessment.export'] };
    const [row] = await listAssessmentDocuments(db, manager);
    await saveAssessmentBinding(db, { accountUserId: 'U-SALES-01', employeeId: row.employeeId, active: true, expectedBinding: null }, 'admin');
    const ordinary = { id: 'U-SALES-01', permissions: ['assessment.view'] };
    expect((await getAssessmentDocument(db, row.id, ordinary)).ownershipConfirmation).toBeNull();
    await expect(confirmAssessmentOwnership(db, row.id, {}, ordinary)).rejects.toMatchObject({ status: 403 });
    const login = await request(app).post('/api/auth/login').send({ loginAccount: 'chenbinghong', password: 'Demo123!' }).expect(200);
    const changed = await request(app).post('/api/auth/password').set('Authorization', `Bearer ${login.body.data.token}`)
      .send({ currentPassword: 'Demo123!', newPassword: 'LocalAssessment123!' }).expect(200);
    const confirmation = (await getAssessmentDocument(db, row.id, manager)).ownershipConfirmation!;
    const input = { employeeId: confirmation.employeeId, expectedFingerprint: confirmation.expectedFingerprint, expectedRevision: confirmation.expectedRevision };
    await request(app).post(`/api/assessment/documents/${row.id}/confirm-ownership`).set('Authorization', `Bearer ${changed.body.data.token}`)
      .send(input).expect(403);
    await confirmAssessmentOwnership(db, row.id, input, manager);
    expect((await getAssessmentDocument(db, row.id, ordinary))).toMatchObject({ status: 'draft', ownershipConfirmed: true, ownershipConfirmation: null, readinessMessage: '权重合计不是 100%' });
    expect((await listAssessmentDocuments(db, manager))[0]).toMatchObject({ status: 'draft', canExport: false });
    await expect(exportAssessmentDocument(db, row.id, manager)).rejects.toMatchObject({ code: 'ASSESSMENT_INCOMPLETE' });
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
