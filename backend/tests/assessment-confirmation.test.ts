import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import type { StagingDatabase } from '../src/db/connection.js';
import type { AssessmentDocument } from '../src/workflows/assessment/sourceMapping.js';
import {
  confirmAssessmentDocument, exportAssessmentDocument, getAssessmentDocument,
  getAssessmentMonthlyDeadline, listAssessmentDocuments, saveAssessmentBinding,
  saveFeishuIntegration, setAssessmentMonthlyDeadline, syncAssessments
} from '../src/workflows/assessment/service.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';

const key = Buffer.alloc(32, 7);
const source = { expectedRevision: 0, enabled: true, appId: 'cli_test123', appSecret: 'synthetic-only-secret', sourceUrl: 'https://example.feishu.cn/base/BaseToken123', peopleTableId: 'tblPeople', periodTableId: 'tblPeriod', summaryTableId: 'tblSummary', bindings: [{ personRecordId: 'recAlice', detailTableId: 'tblAlice', summaryRecordIds: ['recSummary'] }] };
const document: AssessmentDocument = {
  personRecordId: 'recAlice', month: '2026-09', employee: { name: '合成员工', employeeNo: 'DEMO-A', department: '合成部门', position: '合成岗位', hireDate: null },
  items: [
    { recordId: 'recOne', dimension: '业务考核', name: '销售任务', rule: '完成目标', maxScore: 100, weight: 0.5, target: 100, actual: 100, dataScore: 100, evaluationScore: null, totalScore: 100, weightedScore: 50, note: null },
    { recordId: 'recTwo', dimension: '能力与态度', name: '团队协作', rule: '主管评价', maxScore: 100, weight: 0.5, target: null, actual: null, dataScore: null, evaluationScore: 90, totalScore: 90, weightedScore: 45, note: null }
  ],
  finalScore: 95, businessScore: 50, abilityScore: 45, weightTotal: 1, readyToArchive: true, issues: []
};
const employee = { id: 'U-SALES-01', permissions: ['assessment.view'] };
const admin = { id: 'U-ADMIN-01', permissions: ['assessment.view', 'assessment.viewAll', 'assessment.export', 'assessment.manage'] };
const hr = { id: 'U-FIN-01', permissions: ['assessment.view', 'assessment.viewAll', 'assessment.export'] };
const apps: Array<Awaited<ReturnType<typeof createApp>>> = [];
const dirs: string[] = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const app of apps.splice(0)) await app.locals.stagingDatabase.close();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
async function setup(initialDocument: AssessmentDocument = document, initialDeadline?: string) {
  const dir = mkdtempSync(join(tmpdir(), 'assessment-confirmation-')); dirs.push(dir);
  const app = await createApp({ databaseUrl: await testDatabaseUrl(join(dir, 'assessment')), integrationWritesEnabled: true, integrationCredentialsKey: key }); apps.push(app);
  const db = app.locals.stagingDatabase as StagingDatabase;
  await seedDefaultTestUsers(db);
  await saveFeishuIntegration(db, source, key, admin.id);
  if (initialDeadline) await setAssessmentMonthlyDeadline(db, initialDocument.month, { deadline: initialDeadline, expectedDeadline: null }, admin);
  const sync = (doc: AssessmentDocument = initialDocument) => syncAssessments(db, key, admin.id, async () => ({ baseToken: 'BaseToken123', documents: [doc] }));
  await sync();
  const [row] = await listAssessmentDocuments(db, admin);
  await saveAssessmentBinding(db, { accountUserId: employee.id, employeeId: row.employeeId, active: true, expectedBinding: null }, admin.id);
  return { db, row, sync };
}
async function open(db: Awaited<ReturnType<typeof setup>>['db']) {
  return setAssessmentMonthlyDeadline(db, document.month, { deadline: '2099-12-31', expectedDeadline: null }, admin);
}
async function confirm(db: Awaited<ReturnType<typeof setup>>['db'], documentId: string) {
  const detail = await getAssessmentDocument(db, documentId, employee);
  return confirmAssessmentDocument(db, documentId, { expectedVersion: detail.confirmation.version }, employee);
}

describe('employee assessment confirmation', () => {
  it('archives forty small weights as 100% and preserves existing export HTML', async () => {
    const weighted = { ...document, items: Array.from({ length: 40 }, (_, index) => ({
      ...document.items[0], recordId: `recWeight${index}`, weight: 0.025, weightedScore: 2.5
    })), businessScore: 100, abilityScore: 0, finalScore: 100, weightTotal: Array.from({ length: 40 }, () => 0.025).reduce((sum, weight) => sum + weight, 0) };
    const { db, row } = await setup(weighted);
    await open(db);
    await confirm(db, row.id);
    const historicalHtml = '<html><body>历史归档权重合计：1%</body></html>';
    await db.query(`INSERT INTO assessment_exports (id,document_id,fingerprint,version,html,actor_id)
      VALUES ($1,$2,$3,1,$4,$5)`, ['historical-weight-export', row.id, 'historical-weight-fingerprint', historicalHtml, employee.id]);
    const exported = await exportAssessmentDocument(db, row.id, employee);
    expect(exported.html).toContain('<td colspan="4">Total</td><td class="number">100%</td>');
    expect(exported.html).toContain('<td>业务考核总得分</td><td>100</td><td>100%</td>');
    expect(exported.html).toContain('<td>最终加权总分</td><td>100</td><td>100%</td>');
    const snapshots = (await db.query('SELECT version,html FROM assessment_exports WHERE document_id=$1 ORDER BY version', [row.id])).rows;
    expect(snapshots).toHaveLength(2);
    expect(snapshots[0]).toMatchObject({ version: 1, html: historicalHtml });
    expect(snapshots[1]).toMatchObject({ version: 2, html: exported.html });
    expect((await exportAssessmentDocument(db, row.id, employee)).html).toBe(exported.html);
    expect((await db.query('SELECT id FROM assessment_exports WHERE document_id=$1', [row.id])).rows).toHaveLength(2);
  });

  it('uses the next-month 10th by default and only lets the employee confirm', async () => {
    const { db, row } = await setup();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-29T05:00:00.000Z'));
    const initial = await getAssessmentDocument(db, row.id, employee);
    expect(initial.confirmation).toMatchObject({ status: 'pending', deadline: '2026-10-10', canConfirm: true, confirmedVersion: null });
    expect(await getAssessmentMonthlyDeadline(db, document.month, admin)).toMatchObject({ deadline: '2026-10-10', status: 'open' });
    expect(await getAssessmentMonthlyDeadline(db, '2026-12', admin)).toMatchObject({ deadline: '2027-01-10', status: 'open' });
    await expect(exportAssessmentDocument(db, row.id, employee)).rejects.toMatchObject({ status: 409, code: 'ASSESSMENT_NOT_CONFIRMED' });
    await expect(confirmAssessmentDocument(db, row.id, { expectedVersion: initial.confirmation.version }, hr)).rejects.toMatchObject({ status: 403, code: 'NOT_SELF' });
    await expect(confirmAssessmentDocument(db, row.id, { expectedVersion: initial.confirmation.version }, admin)).rejects.toMatchObject({ status: 403, code: 'NOT_SELF' });
    const confirmed = await confirm(db, row.id);
    expect(confirmed.confirmation).toMatchObject({ status: 'confirmed', confirmedBy: '陈秉宏', canConfirm: false });
    expect((await exportAssessmentDocument(db, row.id, employee)).html).toContain('合成员工');
    await confirmAssessmentDocument(db, row.id, { expectedVersion: initial.confirmation.version }, employee);
    expect((await db.query('SELECT id FROM assessment_employee_confirmations')).rows).toHaveLength(1);
  });

  it('keeps the default 10th open through the end of the Shanghai day', async () => {
    const { db, row } = await setup();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-10T15:59:59.000Z'));
    const before = await getAssessmentDocument(db, row.id, employee);
    expect(before.confirmation).toMatchObject({ deadline: '2026-10-10', status: 'pending', canConfirm: true });
    vi.setSystemTime(new Date('2026-10-10T16:00:00.000Z'));
    const after = await getAssessmentDocument(db, row.id, employee);
    expect(after.confirmation).toMatchObject({ deadline: '2026-10-10', status: 'expired', canConfirm: false });
    await expect(confirmAssessmentDocument(db, row.id, { expectedVersion: after.confirmation.version }, employee))
      .rejects.toMatchObject({ status: 409, code: 'DEADLINE_CLOSED' });
  });

  it('preserves a saved override and freezes an existing month when its default deadline has passed', async () => {
    const historical = { ...document, month: '2026-08' };
    const { db, row, sync } = await setup(historical, '2099-12-31');
    const overridden = await getAssessmentDocument(db, row.id, employee);
    expect(overridden.confirmation).toMatchObject({ deadline: '2099-12-31', status: 'pending', canConfirm: true });

    // Remove only this ephemeral test override to exercise an older document without a saved deadline.
    await db.query('DELETE FROM assessment_monthly_deadlines WHERE month=$1', [historical.month]);
    const automatic = await getAssessmentDocument(db, row.id, employee);
    expect(automatic.confirmation).toMatchObject({ deadline: '2026-09-10', status: 'expired', canConfirm: false });
    await sync({ ...historical, finalScore: 70 });
    const frozen = await getAssessmentDocument(db, row.id, employee);
    expect(frozen.score).toBe(95);
    expect(frozen.confirmation).toMatchObject({ deadline: '2026-09-10', status: 'expired' });
  });

  it('keeps confirmation across identical resync and row reordering, but requires a fresh confirmation after A-B-A', async () => {
    const { db, row, sync } = await setup();
    await open(db);
    const first = await confirm(db, row.id);
    await sync({ ...document, items: [...document.items].reverse(), summaryRecordId: 'recSummary' });
    const same = await getAssessmentDocument(db, row.id, employee);
    expect(same.confirmation.version).toBe(first.confirmation.version);
    expect(same.confirmation.status).toBe('confirmed');
    const changed = { ...document, finalScore: 88 };
    await sync(changed);
    const second = await getAssessmentDocument(db, row.id, employee);
    expect(second.confirmation).toMatchObject({ status: 'changed', confirmedVersion: first.confirmation.version });
    await expect(exportAssessmentDocument(db, row.id, employee)).rejects.toMatchObject({ code: 'ASSESSMENT_CONFIRMATION_CHANGED' });
    expect((await exportAssessmentDocument(db, row.id, employee, first.confirmation.version)).html).toContain('合成员工');
    await expect(confirmAssessmentDocument(db, row.id, { expectedVersion: first.confirmation.version }, employee)).rejects.toMatchObject({ code: 'CONFIRMATION_VERSION_CHANGED' });
    await sync(document);
    const reverted = await getAssessmentDocument(db, row.id, employee);
    expect(reverted.confirmation.status).toBe('changed');
    expect(reverted.confirmation.version).not.toBe(first.confirmation.version);
    await confirm(db, row.id);
    expect((await db.query('SELECT content_revision FROM assessment_employee_confirmations WHERE document_id=$1 ORDER BY content_revision', [row.id])).rows.map(value => Number(value.content_revision))).toEqual([1, 3]);
  });

  it('rejects replays of the already confirmed version after the window closes', async () => {
    const { db, row } = await setup();
    await open(db);
    const signed = await confirm(db, row.id);
    await setAssessmentMonthlyDeadline(db, document.month, { deadline: '2026-09-01', expectedDeadline: '2099-12-31' }, admin);
    await expect(confirmAssessmentDocument(db, row.id, { expectedVersion: signed.confirmation.version }, employee)).rejects.toMatchObject({ status: 409, code: 'DEADLINE_CLOSED' });
    expect((await db.query('SELECT id FROM assessment_employee_confirmations')).rows).toHaveLength(1);
  });

  it('freezes the last confirmed snapshot at the Shanghai deadline and never invents confirmation for an expired document', async () => {
    const { db, row, sync } = await setup();
    await open(db);
    const signed = await confirm(db, row.id);
    await sync({ ...document, finalScore: 70, readyToArchive: false, issues: ['评分资料未完成'] });
    expect((await getAssessmentDocument(db, row.id, employee)).confirmation.status).toBe('changed');
    const closed = await setAssessmentMonthlyDeadline(db, document.month, { deadline: '2026-09-01', expectedDeadline: '2099-12-31' }, admin);
    expect(closed.status).toBe('closed');
    await expect(confirmAssessmentDocument(db, row.id, { expectedVersion: signed.confirmation.version }, employee)).rejects.toMatchObject({ code: 'DEADLINE_CLOSED' });
    await sync({ ...document, finalScore: 60, employee: { ...document.employee, name: '错误改名' } });
    const frozen = await getAssessmentDocument(db, row.id, admin);
    expect(frozen).toMatchObject({ employeeName: '合成员工', score: 95, confirmedScore: 95 });
    expect(frozen.confirmation).toMatchObject({ status: 'confirmed', confirmedVersion: signed.confirmation.version, canConfirm: false });
    expect(frozen.confirmation.version).toBe(signed.confirmation.version);
    expect(frozen.readinessMessage).toBe('');
    expect(frozen.previewHtml).toBe(frozen.confirmedPreviewHtml);
    expect((await exportAssessmentDocument(db, row.id, employee)).html).toContain('合成员工');
    await expect(setAssessmentMonthlyDeadline(db, document.month, { deadline: '2099-12-31', expectedDeadline: '2026-09-01' }, admin)).rejects.toMatchObject({ code: 'DEADLINE_CLOSED' });
    const { db: otherDb, row: otherRow } = await setup();
    await setAssessmentMonthlyDeadline(otherDb, document.month, { deadline: '2026-09-01', expectedDeadline: null }, admin);
    expect((await getAssessmentDocument(otherDb, otherRow.id, employee)).confirmation.status).toBe('expired');
    await expect(exportAssessmentDocument(otherDb, otherRow.id, employee)).rejects.toMatchObject({ code: 'ASSESSMENT_NOT_CONFIRMED' });
  });

  it('removes frozen documents from the current view when the configured source changes', async () => {
    const { db, row } = await setup();
    await open(db);
    await confirm(db, row.id);
    await setAssessmentMonthlyDeadline(db, document.month, { deadline: '2026-09-01', expectedDeadline: '2099-12-31' }, admin);
    await saveFeishuIntegration(db, { ...source, expectedRevision: 1, sourceUrl: 'https://example.feishu.cn/base/OtherBaseToken' }, key, admin.id);
    await syncAssessments(db, key, admin.id, async () => ({ baseToken: 'OtherBaseToken', documents: [document] }));
    await expect(getAssessmentDocument(db, row.id, admin)).rejects.toMatchObject({ status: 404 });
    expect((await db.query('SELECT id FROM assessment_employee_confirmations WHERE document_id=$1', [row.id])).rows).toHaveLength(1);
  });

  it('refreshes a frozen snapshot after a same-source configuration revision even when no closed document is returned', async () => {
    const { db, row } = await setup();
    await open(db);
    await confirm(db, row.id);
    await setAssessmentMonthlyDeadline(db, document.month, { deadline: '2026-09-01', expectedDeadline: '2099-12-31' }, admin);
    await saveFeishuIntegration(db, { ...source, expectedRevision: 1 }, key, admin.id);
    const validated = { id: row.employeeId, personRecordId: document.personRecordId, name: document.employee.name, employeeNo: document.employee.employeeNo,
      department: document.employee.department, position: document.employee.position, detailTableId: 'tblAlice', detailTableName: '合成表', detailUrl: null,
      status: 'ready' as const, message: null, documentCount: 0, identityVerified: true };
    const pulled = await syncAssessments(db, key, admin.id, async () => ({ baseToken: 'BaseToken123', mappingMode: 'people-table', documents: [], sources: [validated] }));
    expect(pulled?.warnings).toEqual([]);
    const saved = await db.query<{config_revision: number; data_json: string}>('SELECT config_revision,data_json FROM assessment_documents WHERE id=$1', [row.id]);
    expect(saved.rows[0].config_revision).toBe(2);
    expect(JSON.parse(saved.rows[0].data_json).finalScore).toBe(95);
    expect((await getAssessmentDocument(db, row.id, employee)).confirmation.canExportConfirmed).toBe(true);
    expect((await exportAssessmentDocument(db, row.id, employee)).html).toContain('合成员工');
  });

  it('keeps a closed confirmed month printable when a later month has a business error, but blocks an identity conflict', async () => {
    const { db, row } = await setup();
    await open(db);
    await confirm(db, row.id);
    await setAssessmentMonthlyDeadline(db, document.month, { deadline: '2026-09-01', expectedDeadline: '2099-12-31' }, admin);
    const person = { id: row.employeeId, personRecordId: document.personRecordId, name: document.employee.name, employeeNo: document.employee.employeeNo,
      department: document.employee.department, position: document.employee.position, detailTableId: 'tblAlice', detailTableName: '合成表', detailUrl: null,
      status: 'needs-attention' as const, message: '十月权重必须是有效数字', documentCount: 0, identityVerified: true };
    await syncAssessments(db, key, admin.id, async () => ({ baseToken: 'BaseToken123', mappingMode: 'people-table', documents: [], sources: [person] }));
    expect((await getAssessmentDocument(db, row.id, employee)).confirmation.canExportConfirmed).toBe(true);
    expect((await exportAssessmentDocument(db, row.id, employee)).html).toContain('合成员工');
    await syncAssessments(db, key, admin.id, async () => ({ baseToken: 'BaseToken123', mappingMode: 'people-table', documents: [], sources: [{ ...person, message: '十月人员关联冲突', identityVerified: false }] }));
    await expect(exportAssessmentDocument(db, row.id, employee)).rejects.toMatchObject({ code: 'ASSESSMENT_SOURCE_UNVERIFIED' });
  });

  it('does not revive an old confirmation after switching away from and back to its source', async () => {
    const { db, row } = await setup();
    await open(db);
    const original = await confirm(db, row.id);
    await saveFeishuIntegration(db, { ...source, expectedRevision: 1, sourceUrl: 'https://example.feishu.cn/base/OtherBaseToken' }, key, admin.id);
    await syncAssessments(db, key, admin.id, async () => ({ baseToken: 'OtherBaseToken', documents: [document] }));
    await saveFeishuIntegration(db, { ...source, expectedRevision: 2 }, key, admin.id);
    await syncAssessments(db, key, admin.id, async () => ({ baseToken: 'BaseToken123', documents: [document] }));
    const returned = await getAssessmentDocument(db, row.id, employee);
    expect(returned.confirmation).toMatchObject({ status: 'changed', confirmedVersion: original.confirmation.version });
    expect(returned.confirmation.version).not.toBe(original.confirmation.version);
    await expect(exportAssessmentDocument(db, row.id, employee)).rejects.toMatchObject({ code: 'ASSESSMENT_CONFIRMATION_CHANGED' });
  });

  it('serializes first deadline settings before an integration row exists', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'assessment-deadline-race-')); dirs.push(dir);
    const app = await createApp({ databaseUrl: await testDatabaseUrl(join(dir, 'assessment')) }); apps.push(app);
    const db = app.locals.stagingDatabase as StagingDatabase;
    await seedDefaultTestUsers(db);
    const results = await Promise.allSettled([
      setAssessmentMonthlyDeadline(db, '2026-09', { deadline: '2099-12-30', expectedDeadline: null }, admin),
      setAssessmentMonthlyDeadline(db, '2026-09', { deadline: '2099-12-31', expectedDeadline: null }, admin)
    ]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter(result => result.status === 'rejected')).toHaveLength(1);
    expect((results.find(result => result.status === 'rejected') as PromiseRejectedResult).reason).toMatchObject({ code: 'DEADLINE_CHANGED' });
    expect((await db.query('SELECT id FROM assessment_events WHERE action=$1', ['confirmation.deadline.saved'])).rows).toHaveLength(1);
  });

  it('rejects stale deadline writes and keeps the historical confirmation snapshot immutable', async () => {
    const { db, row, sync } = await setup();
    await open(db);
    const signed = await confirm(db, row.id);
    await expect(setAssessmentMonthlyDeadline(db, document.month, { deadline: '2099-12-30', expectedDeadline: null }, admin)).rejects.toMatchObject({ code: 'DEADLINE_CHANGED' });
    expect(await getAssessmentMonthlyDeadline(db, document.month, admin)).toMatchObject({ deadline: '2099-12-31', status: 'open' });
    await sync({ ...document, finalScore: 87 });
    const snapshot = await db.query<{data_json: string}>('SELECT data_json FROM assessment_employee_confirmations WHERE document_id=$1 AND version=$2', [row.id, signed.confirmation.version]);
    expect(JSON.parse(snapshot.rows[0].data_json).finalScore).toBe(95);
    const events = await db.query<{action: string; data_json: string}>("SELECT action,data_json FROM assessment_events WHERE action LIKE 'confirmation.%' OR action='employee.confirmed' ORDER BY action");
    expect(events.rows.map(value => value.action)).toEqual(['confirmation.deadline.saved', 'employee.confirmed']);
    expect(JSON.parse(events.rows[0].data_json)).toEqual({ month: '2026-09', previousDeadline: null, deadline: '2099-12-31' });
  });
});
