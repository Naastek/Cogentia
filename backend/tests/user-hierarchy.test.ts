import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/auth/password.js';
import type { StagingDatabase } from '../src/db/connection.js';
import request from './helpers/request.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';
import { confirmAssessmentDocument, getAssessmentDocument, setAssessmentMonthlyDeadline } from '../src/workflows/assessment/service.js';

const apps: Array<Awaited<ReturnType<typeof createApp>>> = [];
const dirs: string[] = [];

const roleDefinitions = [
  { id: 'hierarchy_control', label: '层级管理员', code: 'HCTRL', permissions: ['dashboard.view', 'system.view', 'user.manage', 'assessment.view', 'assessment.viewAll'] },
  { id: 'hierarchy_restricted', label: '受限层级管理员', code: 'HREST', permissions: ['dashboard.view', 'system.view', 'user.manage', 'assessment.view'] },
  { id: 'hierarchy_direct', label: '直属主管', code: 'HDIR', permissions: ['assessment.view', 'assessment.viewDirectReports', 'assessment.export'] },
  { id: 'hierarchy_all', label: '全级主管', code: 'HALL', permissions: ['assessment.view', 'assessment.viewAllReports', 'assessment.export'] },
  { id: 'hierarchy_member', label: '层级成员', code: 'HMEM', permissions: ['dashboard.view', 'assessment.view'] }
] as const;

function documentFor(employeeName: string, month: string) {
  return {
    personRecordId: `person-${employeeName}`,
    month,
    employee: { name: employeeName, employeeNo: null, department: '本地验收组织', position: '示例岗位', hireDate: null },
    items: [{ recordId: `item-${employeeName}`, dimension: '业务考核', name: '示例目标', rule: '本地回归', maxScore: 100, weight: 1, target: 100, actual: 100, dataScore: 100, evaluationScore: null, totalScore: 100, weightedScore: 100, note: '' }],
    finalScore: 100,
    businessScore: 100,
    abilityScore: null,
    weightTotal: 1,
    readyToArchive: true,
    issues: []
  };
}

async function insertRole(db: StagingDatabase, role: typeof roleDefinitions[number]) {
  const record = { ...role, name: role.label, role: role.label, status: '启用', visiblePages: null };
  await db.query(
    'INSERT INTO roles (id,label,name,permissions_json,data_json) VALUES ($1,$2,$3,$4::jsonb,$5::jsonb)',
    [role.id, role.label, role.label, JSON.stringify(role.permissions), JSON.stringify(record)]
  );
}

async function insertUser(db: StagingDatabase, input: {
  id: string;
  name: string;
  roleId: typeof roleDefinitions[number]['id'];
  managerUserId?: string | null;
  status?: '启用' | '停用';
}) {
  const role = roleDefinitions.find((candidate) => candidate.id === input.roleId)!;
  const loginAccount = input.id.toLowerCase();
  const status = input.status ?? '启用';
  const user = {
    id: input.id,
    name: input.name,
    loginAccount,
    email: loginAccount,
    roleId: role.id,
    role: role.label,
    roleLabel: role.label,
    roleCode: role.code,
    status,
    tokenVersion: 0,
    passwordResetRequired: false
  };
  await db.query(
    `INSERT INTO users (id,email,name,role_id,password_hash,status,data_json,manager_user_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8)`,
    [user.id, loginAccount, user.name, user.roleId, hashPassword('Hierarchy123!'), status, JSON.stringify(user), input.managerUserId ?? null]
  );
}

async function insertAssessment(db: StagingDatabase, input: { userId: string; employeeId: string; name: string; month: string }) {
  const id = `assessment-${input.employeeId}-${input.month}`;
  await db.query(
    `INSERT INTO assessment_documents (id,employee_id,month,data_json,fingerprint,config_revision,synced_at,is_current)
     VALUES ($1,$2,$3,$4::jsonb,$5,1,'2026-09-25T00:00:00.000Z',true)`,
    [id, input.employeeId, input.month, JSON.stringify(documentFor(input.name, input.month)), `fingerprint-${id}`]
  );
  await db.query('INSERT INTO assessment_bindings (user_id,employee_id,active) VALUES ($1,$2,true)', [input.userId, input.employeeId]);
  return id;
}

async function login(app: Awaited<ReturnType<typeof createApp>>, loginAccount: string, password = 'Hierarchy123!') {
  const response = await request(app).post('/api/auth/login').send({ loginAccount, password }).expect(200);
  return `Bearer ${response.body.data.token as string}`;
}

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'user-hierarchy-test-'));
  dirs.push(dir);
  const app = await createApp({ databaseUrl: await testDatabaseUrl(join(dir, 'hierarchy')) });
  apps.push(app);
  const db = app.locals.stagingDatabase;
  await seedDefaultTestUsers(db);
  for (const role of roleDefinitions) await insertRole(db, role);

  await insertUser(db, { id: 'U-HIER-ALL', name: '全级主管', roleId: 'hierarchy_all' });
  await insertUser(db, { id: 'U-HIER-MANAGER', name: '直属主管', roleId: 'hierarchy_direct', managerUserId: 'U-HIER-ALL', status: '停用' });
  await insertUser(db, { id: 'U-HIER-CONTROL', name: '层级管理员', roleId: 'hierarchy_control' });
  await insertUser(db, { id: 'U-HIER-RESTRICTED', name: '受限层级管理员', roleId: 'hierarchy_restricted' });
  await insertUser(db, { id: 'U-HIER-CHILD', name: '直属下属', roleId: 'hierarchy_member', managerUserId: 'U-HIER-MANAGER', status: '停用' });
  await insertUser(db, { id: 'U-HIER-GRANDCHILD', name: '间接下属', roleId: 'hierarchy_member', managerUserId: 'U-HIER-CHILD' });
  await insertUser(db, { id: 'U-HIER-SHARED-DIRECT', name: '共享直属绑定', roleId: 'hierarchy_member', managerUserId: 'U-HIER-MANAGER' });
  await insertUser(db, { id: 'U-HIER-SHARED-INDIRECT', name: '共享间接绑定', roleId: 'hierarchy_member', managerUserId: 'U-HIER-GRANDCHILD' });
  await insertUser(db, { id: 'U-HIER-TRANSFER', name: '历史调入人员', roleId: 'hierarchy_member' });
  await insertUser(db, { id: 'U-HIER-OUTSIDER', name: '组织外人员', roleId: 'hierarchy_member' });

  await db.query("INSERT INTO assessment_integrations (id,config_json,secret,revision) VALUES ('feishu','{}'::jsonb,'fixture-secret',1)");
  const documentIds = {
    all: await insertAssessment(db, { userId: 'U-HIER-ALL', employeeId: 'EMP-ALL', name: '全级主管', month: '2026-01' }),
    manager: await insertAssessment(db, { userId: 'U-HIER-MANAGER', employeeId: 'EMP-MANAGER', name: '直属主管', month: '2026-02' }),
    child: await insertAssessment(db, { userId: 'U-HIER-CHILD', employeeId: 'EMP-CHILD', name: '直属下属', month: '2026-03' }),
    grandchild: await insertAssessment(db, { userId: 'U-HIER-GRANDCHILD', employeeId: 'EMP-GRANDCHILD', name: '间接下属', month: '2026-04' }),
    transfer: await insertAssessment(db, { userId: 'U-HIER-TRANSFER', employeeId: 'EMP-TRANSFER', name: '历史调入人员', month: '2025-01' }),
    outsider: await insertAssessment(db, { userId: 'U-HIER-OUTSIDER', employeeId: 'EMP-OUTSIDER', name: '组织外人员', month: '2026-05' })
  };
  const owners = [
    ['U-HIER-ALL', documentIds.all, '2026-01'],
    ['U-HIER-MANAGER', documentIds.manager, '2026-02'],
    ['U-HIER-CHILD', documentIds.child, '2026-03'],
    ['U-HIER-GRANDCHILD', documentIds.grandchild, '2026-04'],
    ['U-HIER-TRANSFER', documentIds.transfer, '2025-01'],
    ['U-HIER-OUTSIDER', documentIds.outsider, '2026-05']
  ] as const;
  for (const [ownerId, documentId, month] of owners) {
    await db.query("UPDATE users SET status='启用' WHERE id=$1", [ownerId]);
    await setAssessmentMonthlyDeadline(db, month, { deadline: '2099-12-31', expectedDeadline: null }, { id: 'U-ADMIN-01', permissions: ['assessment.manage'] });
    const employee = { id: ownerId, permissions: ['assessment.view'] };
    const item = await getAssessmentDocument(db, documentId, employee);
    await confirmAssessmentDocument(db, documentId, { expectedVersion: item.confirmation.version }, employee);
  }
  await db.query("UPDATE users SET status='停用' WHERE id IN ('U-HIER-MANAGER','U-HIER-CHILD')");
  return { app, db, documentIds, adminAuth: await login(app, 'junyu', 'Admin123321') };
}

afterEach(async () => {
  for (const app of apps.splice(0)) await app.locals.stagingDatabase.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('user hierarchy', () => {
  it('persists manager ids, protects optimistic updates, and rejects invalid hierarchy writes', async () => {
    const { app, adminAuth } = await setup();
    const created = await request(app)
      .post('/api/users')
      .set('Authorization', adminAuth)
      .send({ id: 'U-HIER-CREATED', name: '新建直属下属', loginAccount: 'hierarchy-created', initialPassword: 'Created123!', roleId: 'hierarchy_member', status: '启用', managerUserId: 'U-HIER-MANAGER' })
      .expect(201);
    expect(created.body.data).toMatchObject({ id: 'U-HIER-CREATED', managerUserId: 'U-HIER-MANAGER' });

    const users = await request(app).get('/api/users').set('Authorization', adminAuth).expect(200);
    expect(users.body.data.find((user: { id: string }) => user.id === 'U-HIER-CREATED')).toMatchObject({ managerUserId: 'U-HIER-MANAGER' });

    const restrictedAuth = await login(app, 'u-hier-restricted');
    await request(app)
      .patch('/api/users/U-HIER-CREATED')
      .set('Authorization', restrictedAuth)
      .send({ managerUserId: 'U-HIER-ALL', expectedManagerUserId: 'U-HIER-MANAGER' })
      .expect(403);

    const controlAuth = await login(app, 'u-hier-control');
    const reassigned = await request(app)
      .patch('/api/users/U-HIER-CREATED')
      .set('Authorization', controlAuth)
      .send({ managerUserId: 'U-HIER-ALL', expectedManagerUserId: 'U-HIER-MANAGER' })
      .expect(200);
    expect(reassigned.body.data.managerUserId).toBe('U-HIER-ALL');
    await request(app)
      .patch('/api/users/U-HIER-CREATED')
      .set('Authorization', controlAuth)
      .send({ managerUserId: null, expectedManagerUserId: 'U-HIER-MANAGER' })
      .expect(409);
    await request(app)
      .patch('/api/users/U-HIER-CREATED')
      .set('Authorization', controlAuth)
      .send({ managerUserId: null })
      .expect(409);
    await request(app)
      .patch('/api/users/U-HIER-CREATED')
      .set('Authorization', controlAuth)
      .send({ managerUserId: 'U-HIER-CREATED', expectedManagerUserId: 'U-HIER-ALL' })
      .expect(409);
    await request(app)
      .patch('/api/users/U-HIER-CREATED')
      .set('Authorization', controlAuth)
      .send({ managerUserId: 'does-not-exist', expectedManagerUserId: 'U-HIER-ALL' })
      .expect(400);

    const unassigned = await request(app)
      .patch('/api/users/U-HIER-CREATED')
      .set('Authorization', controlAuth)
      .send({ managerUserId: null, expectedManagerUserId: 'U-HIER-ALL' })
      .expect(200);
    expect(unassigned.body.data.managerUserId).toBeNull();
    await request(app).delete('/api/users/U-HIER-MANAGER').set('Authorization', adminAuth).expect(409);
  });

  it('serializes competing writes so concurrent requests cannot create a management cycle', async () => {
    const { app, db, adminAuth } = await setup();
    for (const id of ['U-HIER-CYCLE-A', 'U-HIER-CYCLE-B']) {
      await request(app)
        .post('/api/users')
        .set('Authorization', adminAuth)
        .send({ id, name: id, loginAccount: id.toLowerCase(), initialPassword: 'Cycle123!', roleId: 'hierarchy_member', status: '启用', managerUserId: null })
        .expect(201);
    }
    const responses = await Promise.all([
      request(app).patch('/api/users/U-HIER-CYCLE-A').set('Authorization', adminAuth).send({ managerUserId: 'U-HIER-CYCLE-B', expectedManagerUserId: null }),
      request(app).patch('/api/users/U-HIER-CYCLE-B').set('Authorization', adminAuth).send({ managerUserId: 'U-HIER-CYCLE-A', expectedManagerUserId: null })
    ]);
    expect(responses.filter((response) => response.status === 200)).toHaveLength(1);
    expect(responses.filter((response) => response.status >= 400 && response.status < 500)).toHaveLength(1);
    const stored: { rows: Array<{ id: string; manager_user_id: string | null }> } = await db.query(
      "SELECT id,manager_user_id FROM users WHERE id IN ('U-HIER-CYCLE-A','U-HIER-CYCLE-B') ORDER BY id"
    );
    expect(stored.rows).not.toEqual([
      { id: 'U-HIER-CYCLE-A', manager_user_id: 'U-HIER-CYCLE-B' },
      { id: 'U-HIER-CYCLE-B', manager_user_id: 'U-HIER-CYCLE-A' }
    ]);
  });

  it('scopes assessment documents by direct and recursive reports, including disabled bound accounts', async () => {
    const { app, db, documentIds, adminAuth } = await setup();

    // The manager is intentionally disabled only after its token is issued. It remains a hierarchy node and its
    // disabled direct report is still a subject whose historical binding must stay visible to authorized managers.
    await request(app)
      .patch('/api/users/U-HIER-MANAGER')
      .set('Authorization', adminAuth)
      .send({ status: '启用' })
      .expect(200);
    const directAuth = await login(app, 'u-hier-manager');
    await db.query('INSERT INTO assessment_bindings (user_id,employee_id,active) VALUES ($1,$2,true)', ['U-HIER-SHARED-DIRECT', 'EMP-MANAGER']);
    const directBefore = await request(app).get('/api/assessment/documents').set('Authorization', directAuth).expect(200);
    expect(new Set(directBefore.body.data.map((document: { id: string }) => document.id))).toEqual(new Set([documentIds.manager, documentIds.child]));
    expect(directBefore.body.data.find((document: { id: string }) => document.id === documentIds.manager).scopes).toEqual(expect.arrayContaining(['self', 'direct']));
    await request(app).get(`/api/assessment/documents/${documentIds.manager}`).set('Authorization', directAuth).expect(200).expect((response) => {
      expect(response.body.data.scopes).toEqual(expect.arrayContaining(['self', 'direct']));
    });
    await request(app).post(`/api/assessment/documents/${documentIds.manager}/export`).set('Authorization', directAuth).expect(200);
    await request(app).get(`/api/assessment/documents/${documentIds.child}`).set('Authorization', directAuth).expect(200);
    await request(app).post(`/api/assessment/documents/${documentIds.child}/export`).set('Authorization', directAuth).expect(200);
    await request(app).get(`/api/assessment/documents/${documentIds.grandchild}`).set('Authorization', directAuth).expect(404);
    await request(app).post(`/api/assessment/documents/${documentIds.grandchild}/export`).set('Authorization', directAuth).expect(404);

    await request(app)
      .patch('/api/users/U-HIER-TRANSFER')
      .set('Authorization', adminAuth)
      .send({ managerUserId: 'U-HIER-MANAGER', expectedManagerUserId: null })
      .expect(200);
    const directAfter = await request(app).get('/api/assessment/documents').set('Authorization', directAuth).expect(200);
    expect(new Set(directAfter.body.data.map((document: { id: string }) => document.id))).toEqual(new Set([documentIds.manager, documentIds.child, documentIds.transfer]));

    await request(app)
      .patch('/api/users/U-HIER-MANAGER')
      .set('Authorization', adminAuth)
      .send({ status: '停用' })
      .expect(200);
    const allAuth = await login(app, 'u-hier-all');
    await db.query('INSERT INTO assessment_bindings (user_id,employee_id,active) VALUES ($1,$2,true)', ['U-HIER-SHARED-INDIRECT', 'EMP-ALL']);
    const recursive = await request(app).get('/api/assessment/documents').set('Authorization', allAuth).expect(200);
    expect(new Set(recursive.body.data.map((document: { id: string }) => document.id))).toEqual(new Set([
      documentIds.all,
      documentIds.manager,
      documentIds.child,
      documentIds.grandchild,
      documentIds.transfer
    ]));
    expect(recursive.body.data.find((document: { id: string }) => document.id === documentIds.all).scopes).toEqual(expect.arrayContaining(['self', 'reports']));
    await request(app).get(`/api/assessment/documents/${documentIds.all}`).set('Authorization', allAuth).expect(200).expect((response) => {
      expect(response.body.data.scopes).toEqual(expect.arrayContaining(['self', 'reports']));
    });
    await request(app).post(`/api/assessment/documents/${documentIds.all}/export`).set('Authorization', allAuth).expect(200);
    await request(app).get(`/api/assessment/documents/${documentIds.grandchild}`).set('Authorization', allAuth).expect(200);
    await request(app).post(`/api/assessment/documents/${documentIds.grandchild}/export`).set('Authorization', allAuth).expect(200);
    await request(app).get(`/api/assessment/documents/${documentIds.outsider}`).set('Authorization', allAuth).expect(404);
    await request(app).post(`/api/assessment/documents/${documentIds.outsider}/export`).set('Authorization', allAuth).expect(404);
  });
});
