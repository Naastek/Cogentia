import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import request from './helpers/request.js';
import type { StagingDatabase } from '../src/db/connection.js';
import type { AssessmentDocument } from '../src/workflows/assessment/sourceMapping.js';
import { archiveAssessmentDocument, getAssessmentDocument, listAssessmentDocuments, refreshAssessmentDocument,
  reprintAssessmentDocument, saveAssessmentBinding, saveFeishuIntegration, syncAssessments } from '../src/workflows/assessment/service.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';

const key = Buffer.alloc(32, 7);
const source = { expectedRevision: 0, enabled: true, appId: 'cli_test123', appSecret: 'synthetic-only-secret', sourceUrl: 'https://example.feishu.cn/base/BaseToken123', peopleTableId: 'tblPeople', periodTableId: 'tblPeriod', summaryTableId: 'tblSummary', bindings: [{ personRecordId: 'recAlice', detailTableId: 'tblAlice', summaryRecordIds: ['recSummary'] }] };
const document: AssessmentDocument = {
  personRecordId: 'recAlice', month: '2026-08', employee: { name: '合成员工', employeeNo: 'DEMO-A', department: '合成部门', position: '合成岗位', hireDate: null },
  items: [{ recordId: 'recOne', dimension: '业务考核', name: '销售任务', rule: '完成目标', maxScore: 100, weight: 1, target: 100, actual: 95, dataScore: 95, evaluationScore: null, totalScore: 95, weightedScore: 95, note: null }],
  finalScore: 95, businessScore: 95, abilityScore: null, weightTotal: 1, readyToArchive: true, issues: []
};
const employee = { id: 'U-SALES-01', permissions: ['assessment.view'] };
const admin = { id: 'U-ADMIN-01', permissions: ['assessment.view', 'assessment.viewAll', 'assessment.manage'] };
const hr = { id: 'U-FIN-01', permissions: ['assessment.view', 'assessment.viewAll', 'assessment.confirmation.manage'] };
const apps: Array<Awaited<ReturnType<typeof createApp>>> = [];
const dirs: string[] = [];
afterEach(async () => { for (const app of apps.splice(0)) await app.locals.stagingDatabase.close(); for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'assessment-archive-')); dirs.push(dir);
  const app = await createApp({ databaseUrl: await testDatabaseUrl(join(dir, 'assessment')), integrationWritesEnabled: true, integrationCredentialsKey: key }); apps.push(app);
  const db = app.locals.stagingDatabase as StagingDatabase;
  await seedDefaultTestUsers(db);
  await db.query("UPDATE users SET role_id='human_resources' WHERE id='U-FIN-01'");
  await saveFeishuIntegration(db, source, key, admin.id);
  await syncAssessments(db, key, admin.id, async () => ({ baseToken: 'BaseToken123', documents: [document] }));
  const [row] = await listAssessmentDocuments(db, admin);
  await saveAssessmentBinding(db, { accountUserId: employee.id, employeeId: row.employeeId, active: true, expectedBinding: null }, admin.id);
  const refreshLoader = async (_config: unknown, _secret: string, _closed?: unknown, target?: string) => ({ baseToken: 'BaseToken123', mappingMode: 'legacy' as const,
    documents: [{ ...document, finalScore: 85, employee: { ...document.employee, name: '新来源姓名' } }],
    sources: [{ id: row.employeeId, personRecordId: 'recAlice', name: '新来源姓名', employeeNo: 'DEMO-A', department: '合成部门', position: '合成岗位', detailTableId: 'tblAlice', detailTableName: '合成明细', detailUrl: null, status: 'ready' as const, message: null, documentCount: 1 }], target });
  return { app, db, row, refreshLoader };
}
async function archive(db: StagingDatabase, documentId: string) {
  const detail = await getAssessmentDocument(db, documentId, employee);
  return archiveAssessmentDocument(db, documentId, { expectedVersion: detail.archive.contentVersion }, employee);
}

describe('assessment archive', () => {
  it('archives fractional dimension totals as 100% and preserves the previous HTML snapshot', async () => {
    const { db, row, refreshLoader } = await setup();
    const first = await archive(db, row.id);
    const before = await getAssessmentDocument(db, row.id, hr);
    const fractional = { ...document, items: Array.from({ length: 40 }, (_, index) => ({
      ...document.items[0], recordId: `fraction-${index}`, weight: 0.025
    })), weightTotal: Array.from({ length: 40 }, () => 0.025).reduce((sum, weight) => sum + weight, 0) };
    await refreshAssessmentDocument(db, row.id, { expectedVersion: before.archive.contentVersion }, hr, key, async (...args) => ({
      ...await refreshLoader(...args), documents: [fractional]
    }));
    const second = await archive(db, row.id);
    expect(second.version).toBe(2);
    expect(second.html).toContain('<td colspan="4">Total</td><td class="number">100%</td>');
    expect(second.html).toContain('<td>业务考核总得分</td><td>95</td><td>100%</td>');
    expect(second.html).toContain('<td>最终加权总分</td><td>95</td><td>100%</td>');
    expect((await reprintAssessmentDocument(db, row.id, employee, 1)).html).toBe(first.html);
    expect((await getAssessmentDocument(db, row.id, employee, 1)).previewHtml).toBe(first.html);
    expect((await db.query('SELECT version,html FROM assessment_exports WHERE document_id=$1 ORDER BY version', [row.id])).rows)
      .toEqual([{ version: 1, html: first.html }, { version: 2, html: second.html }]);
  });

  it('archives directly at any date, protects content and identity during ordinary sync, and reprints the exact HTML', async () => {
    const { db, row } = await setup();
    const first = await archive(db, row.id);
    expect(first.version).toBe(1);
    const changed = { ...document, finalScore: 60, employee: { ...document.employee, name: '被来源改名' } };
    await syncAssessments(db, key, admin.id, async () => ({ baseToken: 'BaseToken123', documents: [changed] }));
    const detail = await getAssessmentDocument(db, row.id, employee);
    expect(detail).toMatchObject({ employeeName: '合成员工', score: 95, archive: { status: 'archived', version: 1 }, selectedArchiveVersion: null });
    expect(detail.archives).toHaveLength(1);
    expect((await reprintAssessmentDocument(db, row.id, employee)).html).toBe(first.html);
    await expect(archive(db, row.id)).rejects.toMatchObject({ status: 409, code: 'ALREADY_ARCHIVED' });
    expect((await db.query('SELECT version FROM assessment_exports WHERE document_id=$1', [row.id])).rows).toHaveLength(1);
  });

  it('allows only active HR/admin permission to refresh this employee-month; old versions remain immutable', async () => {
    const { db, row, refreshLoader } = await setup();
    const first = await archive(db, row.id);
    const before = await getAssessmentDocument(db, row.id, hr);
    expect(before.archive.canRefresh).toBe(true);
    expect((await getAssessmentDocument(db, row.id, hr, undefined, false)).archive.canRefresh).toBe(false);
    await expect(refreshAssessmentDocument(db, row.id, { expectedVersion: before.archive.contentVersion }, employee, key, refreshLoader)).rejects.toMatchObject({ status: 403 });
    await db.query("UPDATE assessment_integrations SET sync_token='expired-sync',lease_until='2020-01-01T00:00:00Z' WHERE id='feishu'");
    const refreshed = await refreshAssessmentDocument(db, row.id, { expectedVersion: before.archive.contentVersion }, hr, key, refreshLoader);
    expect(refreshed).toMatchObject({ employeeName: '新来源姓名', score: 85, archive: { status: 'unarchived', version: 1 }, selectedArchiveVersion: null });
    expect((await getAssessmentDocument(db, row.id, employee, 1)).previewHtml).toBe(first.html);
    expect((await reprintAssessmentDocument(db, row.id, employee, 1)).html).toBe(first.html);
    const second = await archive(db, row.id);
    expect(second.version).toBe(2);
    expect((await getAssessmentDocument(db, row.id, employee)).employeeName).toBe('新来源姓名');
    expect((await getAssessmentDocument(db, row.id, employee, 1)).previewHtml).toBe(first.html);
    expect((await db.query('SELECT version,html FROM assessment_exports WHERE document_id=$1 ORDER BY version', [row.id])).rows).toEqual([{ version: 1, html: first.html }, { version: 2, html: second.html }]);
    expect((await db.query("SELECT sync_token FROM assessment_integrations WHERE id='feishu'")).rows[0].sync_token).toBeNull();
  });

  it('keeps the original archive on failed or conflicting refresh and on source configuration change', async () => {
    const { db, row, refreshLoader } = await setup();
    const first = await archive(db, row.id);
    const expectedVersion = (await getAssessmentDocument(db, row.id, admin)).archive.contentVersion;
    await expect(refreshAssessmentDocument(db, row.id, { expectedVersion }, admin, key, async () => { throw new Error('network failed'); })).rejects.toMatchObject({ status: 502, code: 'FEISHU_REFRESH_FAILED' });
    await expect(refreshAssessmentDocument(db, row.id, { expectedVersion: 'stale' }, admin, key, refreshLoader)).rejects.toMatchObject({ status: 409 });
    expect((await getAssessmentDocument(db, row.id, employee)).previewHtml).toBe(first.html);
    await saveFeishuIntegration(db, { ...source, expectedRevision: 1, sourceUrl: 'https://example.feishu.cn/base/OtherBaseToken' }, key, admin.id);
    await syncAssessments(db, key, admin.id, async () => ({ baseToken: 'OtherBaseToken', documents: [document] }));
    expect((await getAssessmentDocument(db, row.id, employee)).previewHtml).toBe(first.html);
  });

  it('reads old confirmation-only and export-only history without changing either table', async () => {
    const { db, row } = await setup();
    const version = (await getAssessmentDocument(db, row.id, employee)).archive.contentVersion;
    await db.query(`INSERT INTO assessment_employee_confirmations (id,document_id,employee_id,content_revision,content_fingerprint,version,data_json,actor_id)
      VALUES ('legacy-confirm',$1,$2,1,$3,$4,$5::jsonb,$6)`, [row.id, row.employeeId, version.split('-')[1], version, JSON.stringify(document), employee.id]);
    const legacy = await getAssessmentDocument(db, row.id, employee);
    expect(legacy.archive).toMatchObject({ status: 'archived', version: 1 });
    expect(legacy.archives).toHaveLength(1);
    const old = await reprintAssessmentDocument(db, row.id, employee, 1);
    expect(old.html).toContain('合成员工');
    expect((await db.query('SELECT COUNT(*)::integer AS count FROM assessment_exports WHERE document_id=$1', [row.id])).rows[0].count).toBe(0);
    await db.query('DELETE FROM assessment_employee_confirmations WHERE document_id=$1', [row.id]);
    await db.query(`INSERT INTO assessment_exports (id,document_id,fingerprint,version,html,actor_id) VALUES ('legacy-export',$1,'legacy-fingerprint',1,$2,$3)`, [row.id, '<html>old immutable export</html>', employee.id]);
    expect((await getAssessmentDocument(db, row.id, employee, 1)).previewHtml).toBe('<html>old immutable export</html>');
  });

  it('keeps archived identity separate when a legacy source switches people tables with the same record ID', async () => {
    const { db, row } = await setup();
    const first = await archive(db, row.id);
    await saveFeishuIntegration(db, { ...source, expectedRevision: 1, peopleTableId: 'tblPeopleNext' }, key, admin.id);
    await syncAssessments(db, key, admin.id, async () => ({ baseToken: 'BaseToken123', documents: [{ ...document, employee: { ...document.employee, name: '另一来源人员' } }] }));
    const rows = await listAssessmentDocuments(db, admin);
    expect(rows).toHaveLength(2);
    expect(rows.find(item => item.id === row.id)?.archive.status).toBe('archived');
    expect(rows.find(item => item.id !== row.id)?.employeeName).toBe('另一来源人员');
    expect((await getAssessmentDocument(db, row.id, employee)).previewHtml).toBe(first.html);
  });

  it('retires an old unarchived source row when it has no history', async () => {
    const { db, row } = await setup();
    await saveFeishuIntegration(db, { ...source, expectedRevision: 1, peopleTableId: 'tblPeopleNext' }, key, admin.id);
    await syncAssessments(db, key, admin.id, async () => ({ baseToken: 'BaseToken123', documents: [document] }));
    const rows = await listAssessmentDocuments(db, admin);
    expect(rows).toHaveLength(1);
    expect(rows[0].id).not.toBe(row.id);
    expect((await db.query('SELECT is_current FROM assessment_documents WHERE id=$1', [row.id])).rows[0].is_current).toBe(false);
  });

  it('uses archive time for mixed historical records and rejects obsolete export requests', async () => {
    const { app, db, row, refreshLoader } = await setup();
    const contentVersion = (await getAssessmentDocument(db, row.id, employee)).archive.contentVersion;
    await db.query(`INSERT INTO assessment_employee_confirmations (id,document_id,employee_id,content_revision,content_fingerprint,version,data_json,actor_id,confirmed_at)
      VALUES ('old-confirm',$1,$2,1,$3,$4,$5::jsonb,$6,'2026-01-01T00:00:00Z')`, [row.id, row.employeeId, contentVersion.split('-')[1], contentVersion, JSON.stringify(document), employee.id]);
    await db.query(`INSERT INTO assessment_exports (id,document_id,fingerprint,version,html,actor_id,created_at)
      VALUES ('new-export',$1,'old-export-fingerprint',1,'<html>newest saved export</html>',$2,'2026-02-01T00:00:00Z')`, [row.id, employee.id]);
    expect((await getAssessmentDocument(db, row.id, employee)).previewHtml).toBe('<html>newest saved export</html>');
    expect((await getAssessmentDocument(db, row.id, employee, 2)).previewHtml).toContain('合成员工');
    const login = await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200);
    const obsolete = await request(app).post(`/api/assessment/documents/${row.id}/export`).set('Authorization', `Bearer ${login.body.data.token}`).send({ confirmedVersion: contentVersion }).expect(400);
    expect(obsolete.body.error.code).toBe('INVALID_ARCHIVE_VERSION');
    await refreshAssessmentDocument(db, row.id, { expectedVersion: contentVersion }, hr, key, refreshLoader);
    const next = await archive(db, row.id);
    expect(next.version).toBe(3);
    expect((await getAssessmentDocument(db, row.id, employee, 2)).previewHtml).toContain('合成员工');
  });
});
