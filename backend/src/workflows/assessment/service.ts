import { withAssessmentZeroScores } from './scoreCompatibility.js';
import { createDecipheriv, createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { queryOne, queryRows, type PostgresExecutor, type StagingDatabase } from '../../db/connection.js';
import { effectivePermissionsForPages } from '../../auth/pagePermissionMap.js';
import { encryptCredentialPayload, type EncryptedCredentialEnvelope } from '../integrations/credentialVault.js';
import { createFeishuClient, FeishuClientError, parseFeishuSource } from './feishuClient.js';
import { pullAssessmentSource, AssessmentSourceMappingError, type AssessmentDocument, type AssessmentSourcePerson, type ClosedAssessmentMonths } from './sourceMapping.js';
import { renderAssessmentDocument } from './renderDocument.js';
import { assessmentContentFingerprint, assessmentContentVersion } from './confirmation.js';
import { isAssessmentSyncDue, assessmentSyncIntervalMinutes } from './syncSchedule.js';

const id = z.string().regex(/^[A-Za-z0-9_-]{3,120}$/);
const configSchema = z.object({
  expectedRevision: z.number().int().nonnegative(), enabled: z.boolean(),
  appId: z.string().regex(/^cli_[a-zA-Z0-9]+$/), appSecret: z.string().min(8).max(512).optional(),
  sourceUrl: z.string().url().max(500).refine(value => {
    const u = new URL(value);
    return u.protocol === 'https:' && /^[a-zA-Z0-9-]+\.feishu\.cn$/.test(u.hostname) && /^\/(wiki|base)\/[a-zA-Z0-9]+\/?$/.test(u.pathname) && !u.username && !u.password && !u.port;
  }), peopleTableId: id, periodTableId: id, summaryTableId: id,
  bindings: z.array(z.object({ personRecordId: id, detailTableId: id, summaryRecordIds: z.array(id).max(240).optional(), periodRecordIds: z.array(id).max(240).optional() })).max(200)
}).strict();
type Config = Omit<z.infer<typeof configSchema>, 'expectedRevision' | 'appSecret'>;
type IntegrationRow = { config_json: string; secret: string; revision: number; last_synced_at: string | null; last_status: string; last_message: string | null; lease_until: string | null; sync_token: string | null; last_attempt_at: string | null; last_success_scope: string | null; source_report: unknown; last_source_identity: unknown };
export class AssessmentError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}
function decode<T>(value: unknown): T { return (typeof value === 'string' ? JSON.parse(value) : value) as T; }
function sourceScope(config: Config, baseToken: string) {
  const tables = { peopleTableId: config.peopleTableId, periodTableId: config.periodTableId, summaryTableId: config.summaryTableId, bindings: config.bindings.map(b => ({ ...b, summaryRecordIds: [...new Set(b.summaryRecordIds ?? [])].sort(), periodRecordIds: [...new Set(b.periodRecordIds ?? [])].sort() })).sort((a,b) => a.personRecordId.localeCompare(b.personRecordId)) };
  return { configured: hash(JSON.stringify({ source: parseFeishuSource(config.sourceUrl), ...tables })), resolved: hash(JSON.stringify({ baseToken, ...tables })) };
}
function scopeWasExplicitlyChanged(previous: string | null, next: ReturnType<typeof sourceScope>) {
  if (!previous) return false;
  try {
    const old = JSON.parse(previous) as ReturnType<typeof sourceScope>;
    return Boolean(old.configured && old.resolved && old.configured !== next.configured && old.resolved !== next.resolved);
  } catch { return false; }
}
function resolvedScopeMatches(previous: string | null, next: ReturnType<typeof sourceScope>) {
  if (!previous) return true;
  try {
    const old = JSON.parse(previous) as ReturnType<typeof sourceScope>;
    return old.resolved === next.resolved;
  } catch { return false; }
}
function hash(value: string) { return createHash('sha256').update(value).digest('hex'); }
function withoutSummaryRecordId(doc: AssessmentDocument) {
  const comparable = { ...doc };
  delete comparable.summaryRecordId;
  return comparable;
}
function decrypt(value: string, key: Uint8Array) {
  const envelope = decode<EncryptedCredentialEnvelope>(value);
  if (envelope.version !== 'v1' || envelope.algorithm !== 'aes-256-gcm') throw new AssessmentError(503, 'FEISHU_CREDENTIAL_INVALID', '飞书凭据无法读取，请重新保存凭据。');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.iv, 'base64url'));
  decipher.setAAD(Buffer.from('cogentia:feishu-assessment:v1'));
  decipher.setAuthTag(Buffer.from(envelope.tag, 'base64url'));
  return decode<{ appSecret: string }>(Buffer.concat([decipher.update(Buffer.from(envelope.ciphertext, 'base64url')), decipher.final()]).toString());
}
async function integration(db: StagingDatabase) { return queryOne<IntegrationRow>(db, "SELECT * FROM assessment_integrations WHERE id='feishu'"); }

export async function getFeishuIntegration(db: StagingDatabase, writesEnabled: boolean) {
  const row = await integration(db);
  const c = row ? decode<Config>(row.config_json) : null;
  return { configured: Boolean(c), enabled: c?.enabled ?? false, appId: c?.appId ?? '', appSecretConfigured: Boolean(row?.secret), sourceUrl: c?.sourceUrl ?? '', peopleTableId: c?.peopleTableId ?? '', periodTableId: c?.periodTableId ?? '', summaryTableId: c?.summaryTableId ?? '', bindings: c?.bindings ?? [], revision: row?.revision ?? 0, lastSyncedAt: row?.last_synced_at ?? null, lastSyncStatus: row?.last_status === 'running' && (!row.lease_until || Date.parse(row.lease_until) < Date.now()) ? 'failed' : row?.last_status ?? 'idle', lastSyncMessage: row?.last_status === 'running' && (!row.lease_until || Date.parse(row.lease_until) < Date.now()) ? '上次拉取中断，可重新拉取。' : row?.last_message ?? null, writesEnabled, syncIntervalMinutes: assessmentSyncIntervalMinutes };
}
type SourceReport = { mappingMode: 'people-table' | 'legacy'; sources: AssessmentSourcePerson[] };
type SourceIdentity = { key: string | null; idMode: 'legacy' | 'scoped'; peopleTableId?: string };
function employeeIdentity(baseToken: string, peopleTableId: string, personRecordId: string, mode: SourceIdentity['idMode']) {
  return hash(mode === 'scoped' ? `${baseToken}:${peopleTableId}:${personRecordId}` : `${baseToken}:${personRecordId}`);
}
export async function getAssessmentSourceStatus(db: StagingDatabase, writesEnabled: boolean) {
  const row = await integration(db);
  const report = row?.source_report ? decode<SourceReport>(row.source_report) : null;
  const base = await getFeishuIntegration(db, writesEnabled);
  return {
    configured: base.configured, enabled: base.enabled, writesEnabled,
    lastSyncedAt: base.lastSyncedAt, lastSyncStatus: base.lastSyncStatus, lastSyncMessage: base.lastSyncMessage,
    sourceUrl: base.sourceUrl, peopleTableId: base.peopleTableId, syncIntervalMinutes: base.syncIntervalMinutes,
    mappingMode: report?.mappingMode ?? 'legacy', sources: report?.sources ?? []
  };
}
export async function saveFeishuIntegration(db: StagingDatabase, input: unknown, key: Uint8Array, actorId: string) {
  const parsed = configSchema.safeParse(input);
  if (!parsed.success) throw new AssessmentError(400, 'INVALID_FEISHU_CONFIG', '请填写有效的飞书应用、表格地址和人员对应表。');
  const { expectedRevision, appSecret, ...config } = parsed.data;
  if (new Set(config.bindings.map(b => b.personRecordId)).size !== config.bindings.length || new Set(config.bindings.map(b => b.detailTableId)).size !== config.bindings.length) throw new AssessmentError(400, 'DUPLICATE_SOURCE_BINDING', '每位人员和明细表只能配置一次。');
  await db.transaction(async tx => {
    await tx.query("SELECT pg_advisory_xact_lock(hashtextextended('assessment-config',0))");
    const row = await queryOne<IntegrationRow>(tx, "SELECT * FROM assessment_integrations WHERE id='feishu' FOR UPDATE");
    if ((row?.revision ?? 0) !== expectedRevision) throw new AssessmentError(409, 'CONFIG_CHANGED', '配置已被修改，请刷新后重试。');
    if ((!row || decode<Config>(row.config_json).appId !== config.appId) && !appSecret) throw new AssessmentError(400, 'SECRET_REQUIRED', '首次配置或更换应用时，请填写应用密钥。');
    const secret = appSecret ? encryptCredentialPayload({ appSecret }, key, 'feishu-assessment').encryptedPayload : row!.secret;
    const previousConfig = row ? decode<Config>(row.config_json) : null;
    const sameSource = Boolean(previousConfig && sourceScope(previousConfig, 'configured').configured === sourceScope(config, 'configured').configured);
    // Rows written before source identities existed only retain a hash of the resolved
    // scope. Save the old people table before replacing config_json. At the next pull,
    // persisted document IDs must also prove the Base token before IDs are reused.
    const pendingIdentity: SourceIdentity | null = previousConfig && !row?.last_source_identity
      ? { key: null, peopleTableId: previousConfig.peopleTableId, idMode: 'legacy' } : null;
    await tx.query(`INSERT INTO assessment_integrations (id,config_json,secret,revision,last_status) VALUES ('feishu',$1::jsonb,$2,1,'idle') ON CONFLICT (id) DO UPDATE SET config_json=$1::jsonb,secret=$2,revision=assessment_integrations.revision+1,last_status='idle',last_message=NULL,lease_until=NULL,sync_token=NULL,last_attempt_at=NULL,source_report=CASE WHEN $3 THEN assessment_integrations.source_report ELSE NULL END,last_source_identity=COALESCE(assessment_integrations.last_source_identity,$4::jsonb)`, [JSON.stringify(config), secret, sameSource, pendingIdentity ? JSON.stringify(pendingIdentity) : null]);
    await tx.query('INSERT INTO assessment_events (id,actor_id,action) VALUES ($1,$2,$3)', [randomUUID(), actorId, 'configuration.saved']);
  });
}

export type SourceLoader = (config: Config, secret: string, closedMonths?: ClosedAssessmentMonths) => Promise<{ baseToken: string; documents: AssessmentDocument[]; mappingMode?: 'people-table' | 'legacy'; sources?: AssessmentSourcePerson[] }>;
const defaultLoader: SourceLoader = (config, secret, closedMonths) => pullAssessmentSource(createFeishuClient({ appId: config.appId, appSecret: secret }), config, closedMonths);
// Existing saved deadlines remain effective; months without one use the following month's 10th.
const effectiveDocumentDeadlineSql = "COALESCE(w.deadline, ((d.month || '-10')::date + INTERVAL '1 month')::date)";
const effectiveDocumentDeadlineWithoutJoinSql = "COALESCE((SELECT w.deadline FROM assessment_monthly_deadlines w WHERE w.month=d.month), ((d.month || '-10')::date + INTERVAL '1 month')::date)";
const effectiveMonthDeadlineSql = "COALESCE((SELECT deadline FROM assessment_monthly_deadlines WHERE month=$1), (($1::text || '-10')::date + INTERVAL '1 month')::date)";
export async function syncAssessments(db: StagingDatabase, key: Uint8Array, actorId: string, loader: SourceLoader = defaultLoader, dueOnly = false) {
  const token = randomUUID();
  const snapshot = await db.transaction(async tx => {
    const row = await queryOne<IntegrationRow>(tx, "SELECT * FROM assessment_integrations WHERE id='feishu' FOR UPDATE");
    if (!row || !decode<Config>(row.config_json).enabled) throw new AssessmentError(409, 'FEISHU_DISABLED', '请先配置并启用飞书拉取。');
    if (row.lease_until && Date.parse(row.lease_until) > Date.now()) throw new AssessmentError(409, 'SYNC_RUNNING', '正在拉取，请稍后查看结果。');
    if (dueOnly && !isAssessmentSyncDue(new Date(), row.last_attempt_at)) return null;
    await tx.query("UPDATE assessment_integrations SET last_status='running',last_message=NULL,sync_token=$1,lease_until=$2,last_attempt_at=$3 WHERE id='feishu'", [token, new Date(Date.now() + 15 * 60_000).toISOString(), new Date().toISOString()]);
    const closedRows = await queryRows<{data_json: string; month: string}>(tx, `SELECT d.data_json,d.month FROM assessment_documents d
      LEFT JOIN assessment_monthly_deadlines w ON w.month=d.month
      WHERE d.is_current AND ${effectiveDocumentDeadlineSql} < (NOW() AT TIME ZONE 'Asia/Shanghai')::date`);
    const byPerson = new Map<string, Set<string>>();
    const summaryRecordIds = new Map<string, Map<string, string>>();
    for (const closed of closedRows) {
      const previousDoc = decode<AssessmentDocument>(closed.data_json);
      const personId = previousDoc.personRecordId;
      byPerson.set(personId, (byPerson.get(personId) ?? new Set()).add(closed.month));
      if (previousDoc.summaryRecordId) {
        const summaries = summaryRecordIds.get(personId) ?? new Map<string, string>();
        summaries.set(closed.month, previousDoc.summaryRecordId);
        summaryRecordIds.set(personId, summaries);
      }
    }
    const identity = row.last_source_identity ? decode<SourceIdentity>(row.last_source_identity) : null;
    return { ...row, closedMonths: { expectedIdentityKey: identity?.key ?? null, byPerson, summaryRecordIds } satisfies ClosedAssessmentMonths };
  });
  if (!snapshot) return null;
  try {
    const config = decode<Config>(snapshot.config_json);
    const pulled = await loader(config, decrypt(snapshot.secret, key).appSecret, snapshot.closedMonths);
    const syncedAt = new Date().toISOString();
    const peopleMode = pulled.mappingMode === 'people-table';
    let syncedDocuments = pulled.documents;
    let sources = pulled.sources ?? [];
    await db.transaction(async tx => {
      const current = await queryOne<IntegrationRow>(tx, "SELECT * FROM assessment_integrations WHERE id='feishu' FOR UPDATE");
      if (current?.revision !== snapshot.revision || current.sync_token !== token) throw new AssessmentError(409, 'CONFIG_CHANGED', '配置已变化，请重新拉取。');
      if (!peopleMode && !pulled.documents.length && !snapshot.closedMonths.byPerson.size) throw new AssessmentError(422, 'EMPTY_SOURCE', '来源没有返回考核记录，已保留上次成功数据。');
      if (peopleMode && !sources.length) throw new AssessmentError(422, 'EMPTY_SOURCE', '人员配置表没有返回人员，已保留上次成功数据。');
      const scope = sourceScope(config, pulled.baseToken);
      const previousIdentity = current.last_source_identity ? decode<SourceIdentity>(current.last_source_identity) : null;
      const identityKey = hash(JSON.stringify({ baseToken: pulled.baseToken, peopleTableId: config.peopleTableId }));
      let sameSource: boolean;
      if (!peopleMode) sameSource = !scopeWasExplicitlyChanged(current.last_success_scope, scope);
      else if (previousIdentity?.key) sameSource = previousIdentity.key === identityKey;
      else if (previousIdentity?.peopleTableId) {
        const oldDocuments = await queryRows<{ employee_id: string; data_json: unknown }>(tx,
          'SELECT employee_id,data_json FROM assessment_documents WHERE is_current');
        sameSource = previousIdentity.peopleTableId === config.peopleTableId && oldDocuments.length > 0
          && oldDocuments.every(row => {
            const doc = decode<AssessmentDocument>(row.data_json);
            return row.employee_id === employeeIdentity(pulled.baseToken, config.peopleTableId, doc.personRecordId, 'legacy');
          });
      } else sameSource = resolvedScopeMatches(current.last_success_scope, scope);
      const identity: SourceIdentity = {
        key: identityKey,
        // Preserve existing account bindings on the first migration to the people-table field.
        // A later source switch gets a people-table-qualified identity, even if record IDs collide.
        idMode: peopleMode && !sameSource ? 'scoped' : peopleMode ? previousIdentity?.idMode ?? 'legacy' : 'legacy'
      };
      if (peopleMode) sources = sources.map(source => ({ ...source, id: employeeIdentity(pulled.baseToken, config.peopleTableId, source.personRecordId, identity.idMode) }));
      const previous = !sameSource ? [] : await queryRows<{id:string;employee_id:string;data_json:unknown}>(tx, 'SELECT id,employee_id,data_json FROM assessment_documents WHERE is_current');
      const incomingIds = new Set(pulled.documents.map(doc => hash(`${employeeIdentity(pulled.baseToken, config.peopleTableId, doc.personRecordId, identity.idMode)}:${doc.month}`)));
      if (peopleMode) {
        const presentPeople = new Set(sources.map(source => source.id));
        const oldReport = current.source_report ? decode<SourceReport>(current.source_report) : null;
        for (const oldSource of sameSource ? oldReport?.sources ?? [] : []) {
          if (!presentPeople.has(oldSource.id)) sources = [...sources, { ...oldSource, status: 'needs-attention', message: '人员记录已从来源消失，原考核文档已保留。', documentCount: 0 }];
        }
        const knownIds = new Set(sources.map(source => source.id));
        for (const oldDocument of previous) {
          if (knownIds.has(oldDocument.employee_id)) continue;
          const old = decode<AssessmentDocument>(oldDocument.data_json);
          sources = [...sources, {
            id: oldDocument.employee_id, personRecordId: old.personRecordId,
            name: old.employee.name, employeeNo: old.employee.employeeNo,
            department: old.employee.department, position: old.employee.position,
            detailTableId: null, detailTableName: null, detailUrl: null,
            status: 'needs-attention', message: '人员记录已从来源消失，原考核文档已保留。', documentCount: 0
          }];
          knownIds.add(oldDocument.employee_id);
        }
        const reducedPeople = new Set<string>();
        for (const oldDocument of previous.filter(doc => presentPeople.has(doc.employee_id) && !incomingIds.has(doc.id))) {
          const oldMonth = decode<AssessmentDocument>(oldDocument.data_json).month;
          const closed = await queryOne(tx, `SELECT 1 WHERE ${effectiveMonthDeadlineSql} < (NOW() AT TIME ZONE 'Asia/Shanghai')::date`, [oldMonth]);
          if (!closed) reducedPeople.add(oldDocument.employee_id);
        }
        if (reducedPeople.size) {
          sources = sources.map(source => reducedPeople.has(source.id) && source.status === 'ready'
            ? { ...source, status: 'needs-attention', message: '来源返回的历史月份减少，原考核文档已保留，请核对。', documentCount: 0 }
            : source);
        }
        const readyPeople = new Set(sources.filter(source => source.status === 'ready').map(source => source.personRecordId));
        syncedDocuments = pulled.documents.filter(doc => readyPeople.has(doc.personRecordId));
      } else {
        const removedOpenDocument = previous.some(doc => {
          const old = decode<AssessmentDocument>(doc.data_json);
          return !incomingIds.has(doc.id) && !snapshot.closedMonths.byPerson.get(old.personRecordId)?.has(old.month);
        });
        if (removedOpenDocument) throw new AssessmentError(422, 'SOURCE_RECORDS_REMOVED', '来源返回的人员或月份减少，已保留上次成功数据。请核对来源后重新保存明确的范围配置。');
      }
      if (!sameSource) await tx.query('UPDATE assessment_documents SET is_current=false WHERE is_current=true');
      else if (!peopleMode) await tx.query(`UPDATE assessment_documents d SET is_current=false WHERE d.is_current=true
        AND ${effectiveDocumentDeadlineWithoutJoinSql} >= (NOW() AT TIME ZONE 'Asia/Shanghai')::date`);
      const seen = new Set<string>();
      for (const doc of syncedDocuments) {
        const employeeId = employeeIdentity(pulled.baseToken, config.peopleTableId, doc.personRecordId, identity.idMode);
        const documentId = hash(`${employeeId}:${doc.month}`);
        if (seen.has(documentId)) throw new AssessmentError(422, 'DUPLICATE_MONTH', '同一人员月份存在重复记录，请检查飞书来源。');
        seen.add(documentId);
        const closed = await queryOne(tx, `SELECT 1 WHERE ${effectiveMonthDeadlineSql} < (NOW() AT TIME ZONE 'Asia/Shanghai')::date`, [doc.month]);
        if (closed) continue;
        const json = JSON.stringify(doc);
        const prior = await queryOne<{ data_json: string; fingerprint: string; config_revision: number; content_revision: number; content_fingerprint: string | null }>(tx,
          'SELECT data_json,fingerprint,config_revision,content_revision,content_fingerprint FROM assessment_documents WHERE id=$1 FOR UPDATE', [documentId]);
        const priorDoc = prior && decode<AssessmentDocument>(prior.data_json);
        const contentFingerprint = assessmentContentFingerprint(doc);
        const previousContentFingerprint = prior && (prior.content_fingerprint ?? assessmentContentFingerprint(priorDoc!));
        const wasCurrent = sameSource && previous.some(old => old.id === documentId);
        const contentRevision = prior ? Number(prior.content_revision) + Number(!wasCurrent || previousContentFingerprint !== contentFingerprint) : 1;
        const onlyProvenanceAdded = prior && priorDoc && priorDoc.summaryRecordId === undefined && Boolean(doc.summaryRecordId)
          && isDeepStrictEqual(priorDoc, withoutSummaryRecordId(doc));
        // An old export's fingerprint remains valid when the only change is the
        // first saved source record ID. All business/source changes get a new token.
        const fingerprint = prior && prior.config_revision === snapshot.revision
          && (isDeepStrictEqual(priorDoc, doc) || onlyProvenanceAdded) ? prior.fingerprint
          : hash(prior && prior.config_revision !== snapshot.revision ? `${snapshot.revision}:${json}` : json);
        await tx.query(`INSERT INTO assessment_documents (id,employee_id,month,data_json,fingerprint,config_revision,synced_at,is_current,content_revision,content_fingerprint) VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7,true,$8,$9) ON CONFLICT (id) DO UPDATE SET data_json=EXCLUDED.data_json,fingerprint=EXCLUDED.fingerprint,config_revision=EXCLUDED.config_revision,synced_at=EXCLUDED.synced_at,is_current=true,content_revision=EXCLUDED.content_revision,content_fingerprint=EXCLUDED.content_fingerprint`, [documentId, employeeId, doc.month, json, fingerprint, snapshot.revision, syncedAt, contentRevision, contentFingerprint]);
      }
      if (sameSource) {
        // A closed month is absent from normalized documents. Refresh only rows
        // whose person passed this pull's source and identity validation.
        const validatedEmployees = sources.filter(source => source.identityVerified || source.status === 'ready').map(source => source.id);
        if (validatedEmployees.length) await tx.query(`UPDATE assessment_documents d
          SET config_revision=$1,synced_at=$2
          WHERE d.is_current AND d.employee_id=ANY($3::text[])
            AND ${effectiveDocumentDeadlineWithoutJoinSql} < (NOW() AT TIME ZONE 'Asia/Shanghai')::date`, [snapshot.revision, syncedAt, validatedEmployees]);
      }
      const warnings = sources.filter(source => source.status === 'needs-attention').map(source => `${source.name || source.personRecordId}：${source.message}`);
      await tx.query("UPDATE assessment_integrations SET last_status=$1,last_synced_at=$2,last_success_scope=$3,last_message=$4,source_report=$5::jsonb,last_source_identity=$6::jsonb,lease_until=NULL,sync_token=NULL WHERE id='feishu'", [warnings.length ? 'partial' : 'success', syncedAt, JSON.stringify(scope), warnings.length ? `已同步 ${syncedDocuments.length} 份文档；${warnings.length} 位人员需要核对来源。` : null, JSON.stringify({ mappingMode: peopleMode ? 'people-table' : 'legacy', sources }), JSON.stringify(identity)]);
      await tx.query('INSERT INTO assessment_events (id,actor_id,action) VALUES ($1,$2,$3)', [randomUUID(), actorId, 'source.synced']);
    });
    return { syncedAt, employeeCount: pulled.sources?.length ?? new Set(pulled.documents.map(doc => doc.personRecordId)).size, documentCount: syncedDocuments.length, warnings: sources.filter(source => source.status === 'needs-attention').map(source => `${source.name || source.personRecordId}：${source.message}`) };
  } catch (error) {
    const message = error instanceof AssessmentError ? error.message : error instanceof AssessmentSourceMappingError || error instanceof FeishuClientError ? error.publicMessage : '飞书拉取失败，请检查应用凭据、只读权限、表格授权和字段配置。';
    await db.query("UPDATE assessment_integrations SET last_status='failed',last_message=$1,lease_until=NULL,sync_token=NULL WHERE id='feishu' AND sync_token=$2", [message, token]);
    if (error instanceof AssessmentError) throw error;
    throw new AssessmentError(502, 'FEISHU_SYNC_FAILED', message);
  }
}
export interface AssessmentViewer { id: string; permissions: string[] }
type DocumentRow = { is_current: boolean; last_success_scope?: string | null; source_config?: Config; source_report?: SourceReport | string | null; is_self?: boolean; is_direct?: boolean; is_report?: boolean; report_depth?: number | null; report_path?: string[] | null; id: string; employee_id: string; month: string; data_json: string; fingerprint: string; synced_at: string; archive_version?: number | null; config_revision: number; current_revision: number; ownership_confirmed: boolean; content_revision: number; content_fingerprint: string | null; deadline: string | null; confirmed_version: string | null; confirmed_at: string | null; confirmed_by: string | null; confirmed_data_json: string | null; confirmed_content_revision: number | null; confirmed_content_fingerprint: string | null };
const missingOwnershipIssue = '月度汇总缺少人员关联或员工编号，不能正式归档';
function allAccess(user: AssessmentViewer) { return user.permissions.includes('assessment.viewAll'); }
function hasSavedSummaryBinding(row: DocumentRow, doc: AssessmentDocument) {
  // Older snapshots may carry the old issue. Only an exact saved summary record ID
  // plus its matching, current configuration can clear it without another sync.
  const summaryRecordId = doc.summaryRecordId;
  if (row.config_revision !== row.current_revision || row.month !== doc.month || row.id !== hash(`${row.employee_id}:${doc.month}`)
    || !row.source_config || !summaryRecordId || !/^[A-Za-z0-9_-]{3,128}$/.test(summaryRecordId)) return false;
  const config = decode<Config>(row.source_config);
  if (!Array.isArray(config?.bindings)) return false;
  const owners = config.bindings.filter((binding) => (binding.summaryRecordIds ?? []).includes(summaryRecordId));
  return owners.length === 1 && owners[0]?.personRecordId === doc.personRecordId;
}
function hasLegacyImportedBinding(row: DocumentRow, doc: AssessmentDocument) {
  // Before summaryRecordId was retained, the importer could emit this issue only
  // for explicitly selected summaries: relation-selected rows necessarily had a
  // person link. That successful import already enforced one person/month and
  // rejected shared records. Trust that same saved scope, never infer by name.
  if (!row.is_current || doc.summaryRecordId !== undefined || !doc.issues.includes(missingOwnershipIssue)
    || row.config_revision !== row.current_revision || row.month !== doc.month
    || !/^\d{4}-(0[1-9]|1[0-2])$/.test(doc.month)
    || row.id !== hash(`${row.employee_id}:${doc.month}`) || !row.source_config || !row.last_success_scope) return false;
  try {
    const config = decode<Config>(row.source_config);
    if (!configSchema.omit({ expectedRevision: true, appSecret: true }).safeParse(config).success) return false;
    const scope = decode<{ configured?: string; resolved?: string }>(row.last_success_scope);
    if (scope.configured !== sourceScope(config, 'legacy-scope-check').configured || !scope.resolved || !/^[a-f0-9]{64}$/.test(scope.resolved)) return false;
    const owners = config.bindings.filter(binding => binding.personRecordId === doc.personRecordId);
    if (owners.length !== 1 || !owners[0]?.summaryRecordIds?.length) return false;
    const summaryIds = new Set(owners[0].summaryRecordIds);
    return config.bindings.every(binding => binding.personRecordId === doc.personRecordId
      || !(binding.summaryRecordIds ?? []).some(recordId => summaryIds.has(recordId)));
  } catch { return false; }
}
function effectiveDocument(row: DocumentRow) {
  const doc = withAssessmentZeroScores(decode<AssessmentDocument>(row.data_json));
  if (row.config_revision !== row.current_revision || !doc.issues.includes(missingOwnershipIssue) || (!row.ownership_confirmed && !hasSavedSummaryBinding(row, doc) && !hasLegacyImportedBinding(row, doc))) return doc;
  const issues = doc.issues.filter(issue => issue !== missingOwnershipIssue);
  return { ...doc, issues, readyToArchive: issues.length === 0 };
}
function sourceIssue(row: DocumentRow) {
  if (!row.source_report) return null;
  const report = decode<SourceReport>(row.source_report);
  if (report.mappingMode !== 'people-table') return null;
  const source = report.sources.find(source => source.id === row.employee_id);
  if (isClosed(row) && row.confirmed_data_json && source?.identityVerified) return null;
  return source?.status === 'ready' ? null : source?.message ?? '该人员的飞书来源尚未核对，原考核文档已保留。';
}
function metadata(row: DocumentRow, user: AssessmentViewer) {
  const frozen = isClosed(row) && Boolean(row.confirmed_data_json);
  const doc = frozen ? decode<AssessmentDocument>(row.confirmed_data_json!) : effectiveDocument(row);
  const issue = frozen ? null : sourceIssue(row);
  const confirmation = confirmationMetadata(row, user, doc.readyToArchive && !issue);
  return { scopes: [row.is_self ? 'self' : null, row.is_direct ? 'direct' : null, row.is_report ? 'reports' : null].filter((scope): scope is string => scope !== null), reportDepth: row.report_depth ?? null, reportPath: row.report_path ?? [], id: row.id, employeeId: row.employee_id, employeeName: doc.employee.name, month: doc.month, department: doc.employee.department, position: doc.employee.position, status: doc.readyToArchive && !issue ? 'ready' : 'draft', score: doc.finalScore, qualified: doc.finalScore == null ? null : doc.finalScore >= 90, updatedAt: row.synced_at, archiveVersion: row.archive_version ?? null, canExport: confirmation.canExportConfirmed && confirmation.status === 'confirmed' && doc.readyToArchive && !issue, confirmation, ownershipConfirmed: row.ownership_confirmed && row.config_revision === row.current_revision && decode<AssessmentDocument>(row.data_json).issues.includes(missingOwnershipIssue) };
}
function contentVersion(row: DocumentRow) {
  return assessmentContentVersion(Number(row.content_revision), row.content_fingerprint ?? assessmentContentFingerprint(decode<AssessmentDocument>(row.data_json)));
}
function shanghaiToday() {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const part = (name: string) => parts.find(item => item.type === name)!.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}
function isClosed(row: DocumentRow) { return Boolean(row.deadline && row.deadline < shanghaiToday()); }
function confirmationMetadata(row: DocumentRow, user: AssessmentViewer, ready: boolean) {
  const currentConfirmed = row.confirmed_version === contentVersion(row);
  const closed = isClosed(row);
  const status = closed && !row.confirmed_version ? 'expired' : row.confirmed_version && (currentConfirmed || closed) ? 'confirmed' : row.confirmed_version ? 'changed' : 'pending';
  const canExportConfirmed = Boolean(row.is_self && row.confirmed_version && row.config_revision === row.current_revision && !sourceIssue(row));
  return { status, deadline: row.deadline ?? null, version: closed && row.confirmed_version ? row.confirmed_version : contentVersion(row), confirmedAt: row.confirmed_at ?? null, confirmedBy: row.confirmed_by ?? null, confirmedVersion: row.confirmed_version ?? null,
    canConfirm: Boolean(!closed && row.is_self && user.permissions.includes('assessment.view') && row.config_revision === row.current_revision && ready && !currentConfirmed), canExportConfirmed };
}
// One SQL snapshot resolves the current reporting tree and bindings for every read/export.
// Disabled accounts retain their place in the tree; active bindings identify the documents.
const visibleUsersCte = `WITH RECURSIVE visible_users AS (
  SELECT $1::text AS id, 0 AS depth, ARRAY[$1::text] AS path, ARRAY[]::text[] AS names
  UNION ALL
  SELECT u.id, v.depth + 1, v.path || u.id, v.names || u.name
  FROM users u JOIN visible_users v ON u.manager_user_id = v.id
  WHERE (($2::boolean AND v.depth = 0) OR $3::boolean) AND NOT u.id = ANY(v.path)
)`;
const documentVisibilityJoin = `LEFT JOIN LATERAL (
  SELECT v.depth, v.names, bool_or(v.depth = 0) OVER () AS is_self, bool_or(v.depth = 1) OVER () AS is_direct, bool_or(v.depth > 0) OVER () AS is_report FROM assessment_bindings b JOIN visible_users v ON v.id=b.user_id
  WHERE b.employee_id=d.employee_id AND b.active ORDER BY v.depth, v.id LIMIT 1
) access ON true`;
const ownershipConfirmationProjection = `EXISTS (
  SELECT 1 FROM assessment_ownership_confirmations c
  WHERE c.document_id=d.id AND c.employee_id=d.employee_id
    AND c.fingerprint=d.fingerprint AND c.config_revision=d.config_revision
) AS ownership_confirmed`;
const employeeConfirmationProjection = `${effectiveDocumentDeadlineSql}::text AS deadline, ec.version AS confirmed_version, ec.confirmed_at, cu.name AS confirmed_by,
  ec.data_json AS confirmed_data_json, ec.content_revision AS confirmed_content_revision, ec.content_fingerprint AS confirmed_content_fingerprint`;
const employeeConfirmationJoin = `LEFT JOIN assessment_monthly_deadlines w ON w.month=d.month
  LEFT JOIN LATERAL (SELECT c.* FROM assessment_employee_confirmations c WHERE c.document_id=d.id ORDER BY c.content_revision DESC LIMIT 1) ec ON true
  LEFT JOIN users cu ON cu.id=ec.actor_id`;
function visibilityParameters(user: AssessmentViewer) {
  return [user.id, allAccess(user) || user.permissions.includes('assessment.viewDirectReports'), allAccess(user) || user.permissions.includes('assessment.viewAllReports'), allAccess(user)];
}
export async function listAssessmentDocuments(db: StagingDatabase, user: AssessmentViewer) {
  const rows = await queryRows<DocumentRow>(db, `${visibleUsersCte} SELECT d.*, access.is_self, access.is_direct, access.is_report, access.depth AS report_depth, access.names AS report_path, i.revision AS current_revision, i.config_json AS source_config, i.source_report, i.last_success_scope, ${ownershipConfirmationProjection}, ${employeeConfirmationProjection}, (SELECT MAX(version) FROM assessment_exports e WHERE e.document_id=d.id) AS archive_version FROM assessment_documents d JOIN assessment_integrations i ON i.id='feishu' ${documentVisibilityJoin} ${employeeConfirmationJoin} WHERE d.is_current AND ($4::boolean OR access.depth IS NOT NULL) ORDER BY d.month DESC,d.employee_id`, visibilityParameters(user));
  return rows.map(row => metadata(row, user));
}
async function getVisibleDocument(db: PostgresExecutor, documentId: string, user: AssessmentViewer) {
  const row = await queryOne<DocumentRow>(db, `${visibleUsersCte} SELECT d.*, access.is_self, access.is_direct, access.is_report, access.depth AS report_depth, access.names AS report_path, i.revision AS current_revision, i.config_json AS source_config, i.source_report, i.last_success_scope, ${ownershipConfirmationProjection}, ${employeeConfirmationProjection}, (SELECT MAX(version) FROM assessment_exports e WHERE e.document_id=d.id) AS archive_version FROM assessment_documents d JOIN assessment_integrations i ON i.id='feishu' ${documentVisibilityJoin} ${employeeConfirmationJoin} WHERE d.id=$5 AND d.is_current AND ($4::boolean OR access.depth IS NOT NULL)`, [...visibilityParameters(user), documentId]);
  if (!row) throw new AssessmentError(404, 'DOCUMENT_NOT_FOUND', '未找到可访问的考核文档。');
  return row;
}
function summarySourceUrl(row: DocumentRow, user: AssessmentViewer) {
  // Source configuration is visible only to integration readers, and must match this snapshot.
  if (!user.permissions.includes('integration.view') || row.config_revision !== row.current_revision || !row.source_config) return null;
  const config = decode<Config>(row.source_config);
  const parsed = configSchema.shape.sourceUrl.safeParse(config.sourceUrl);
  if (!parsed.success || !id.safeParse(config.summaryTableId).success) return null;
  const url = new URL(parsed.data);
  url.search = '';
  url.hash = '';
  url.searchParams.set('table', config.summaryTableId);
  return url.toString();
}

export async function getAssessmentDocument(db: StagingDatabase, documentId: string, user: AssessmentViewer) {
  const row = await getVisibleDocument(db, documentId, user);
  return detail(row, user);
}
function detail(row: DocumentRow, user: AssessmentViewer) {
  const doc = effectiveDocument(row);
  const confirmed = row.confirmed_data_json ? decode<AssessmentDocument>(row.confirmed_data_json) : null;
  const shown = confirmed && (isClosed(row) || row.confirmed_version === contentVersion(row)) ? confirmed : doc;
  return { ...metadata(row, user), sourceUrl: summarySourceUrl(row, user), employeeNo: shown.employee.employeeNo, hireDate: shown.employee.hireDate, readinessMessage: isClosed(row) ? '' : row.config_revision !== row.current_revision ? '来源配置已变化，请先完成一次成功拉取。' : [sourceIssue(row), ...doc.issues].filter(Boolean).join('；'), previewHtml: renderAssessmentDocument(shown), confirmedPreviewHtml: confirmed ? renderAssessmentDocument(confirmed) : null, confirmedScore: confirmed?.finalScore ?? null, sourceUpdatedAt: row.synced_at };
}

const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const deadlineSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/).refine(value => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value);
function canManageConfirmation(user: AssessmentViewer) {
  return user.permissions.includes('assessment.confirmation.manage') || user.permissions.includes('assessment.manage');
}
export async function getAssessmentMonthlyDeadline(db: StagingDatabase, month: string, user: AssessmentViewer) {
  if (!canManageConfirmation(user)) throw new AssessmentError(403, 'FORBIDDEN', '没有考核确认截止管理权限。');
  if (!monthSchema.safeParse(month).success) throw new AssessmentError(400, 'INVALID_MONTH', '月份格式应为 YYYY-MM。');
  const row = await queryOne<{deadline: string}>(db, 'SELECT deadline::text AS deadline FROM assessment_monthly_deadlines WHERE month=$1', [month]);
  const [year, monthNumber] = month.split('-').map(Number);
  const deadline = row?.deadline ?? `${String(year + Number(monthNumber === 12)).padStart(4, '0')}-${String(monthNumber === 12 ? 1 : monthNumber + 1).padStart(2, '0')}-10`;
  return { month, deadline, status: deadline < shanghaiToday() ? 'closed' : 'open' };
}
export async function setAssessmentMonthlyDeadline(db: StagingDatabase, month: string, input: unknown, user: AssessmentViewer) {
  if (!canManageConfirmation(user)) throw new AssessmentError(403, 'FORBIDDEN', '没有考核确认截止管理权限。');
  if (!monthSchema.safeParse(month).success) throw new AssessmentError(400, 'INVALID_MONTH', '月份格式应为 YYYY-MM。');
  const parsed = z.object({ deadline: deadlineSchema, expectedDeadline: deadlineSchema.nullable() }).strict().safeParse(input);
  if (!parsed.success || parsed.data.deadline < `${month}-01`) throw new AssessmentError(400, 'INVALID_DEADLINE', '请选择该考核月或之后的有效截止日期。');
  return db.transaction(async tx => {
    await tx.query("SELECT id FROM assessment_integrations WHERE id='feishu' FOR UPDATE");
    await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`assessment-deadline:${month}`]);
    const previous = await queryOne<{deadline: string}>(tx, 'SELECT deadline::text AS deadline FROM assessment_monthly_deadlines WHERE month=$1 FOR UPDATE', [month]);
    if ((previous?.deadline ?? null) !== parsed.data.expectedDeadline) throw new AssessmentError(409, 'DEADLINE_CHANGED', '截止日期已变化，请刷新后重试。');
    if (previous && previous.deadline < shanghaiToday()) throw new AssessmentError(409, 'DEADLINE_CLOSED', '确认窗口已关闭，不能重新开放；如需修订，请另行处理已归档版本。');
    await tx.query(`INSERT INTO assessment_monthly_deadlines (month,deadline,actor_id) VALUES ($1,$2,$3)
      ON CONFLICT (month) DO UPDATE SET deadline=EXCLUDED.deadline,actor_id=EXCLUDED.actor_id,updated_at=CURRENT_TIMESTAMP`, [month, parsed.data.deadline, user.id]);
    await tx.query('INSERT INTO assessment_events (id,actor_id,action,data_json) VALUES ($1,$2,$3,$4::jsonb)', [randomUUID(), user.id, 'confirmation.deadline.saved', JSON.stringify({ month, previousDeadline: previous?.deadline ?? null, deadline: parsed.data.deadline })]);
    return { month, deadline: parsed.data.deadline, status: parsed.data.deadline < shanghaiToday() ? 'closed' as const : 'open' as const };
  });
}

export async function confirmAssessmentDocument(db: StagingDatabase, documentId: string, input: unknown, user: AssessmentViewer) {
  if (!user.permissions.includes('assessment.view')) throw new AssessmentError(403, 'FORBIDDEN', '没有查看本人考核的权限。');
  const parsed = z.object({ expectedVersion: z.string().min(1).max(100) }).strict().safeParse(input);
  if (!parsed.success) throw new AssessmentError(400, 'INVALID_CONFIRMATION', '请刷新考核内容后再确认。');
  return db.transaction(async tx => {
    await tx.query("SELECT id FROM assessment_integrations WHERE id='feishu' FOR UPDATE");
    const account = await queryOne<{status: string; role_data_json: string; permissions_json: string}>(tx, `SELECT u.status,r.data_json AS role_data_json,r.permissions_json
      FROM users u JOIN roles r ON r.id=u.role_id WHERE u.id=$1 FOR UPDATE OF u`, [user.id]);
    const role = account && decode<{status?: string; visiblePages?: string[]}>(account.role_data_json);
    if (!account || account.status !== '启用' || (role?.status ?? '启用') !== '启用'
      || !effectivePermissionsForPages(decode<string[]>(account.permissions_json), role?.visiblePages).includes('assessment.view'))
      throw new AssessmentError(403, 'FORBIDDEN', '当前账号不可确认考核。');
    await tx.query('SELECT id FROM assessment_documents WHERE id=$1 FOR UPDATE', [documentId]);
    const row = await getVisibleDocument(tx, documentId, user);
    const binding = await queryOne(tx, 'SELECT 1 FROM assessment_bindings WHERE user_id=$1 AND employee_id=$2 AND active=true', [user.id, row.employee_id]);
    if (!binding || !row.is_self) throw new AssessmentError(403, 'NOT_SELF', '只能确认本人账号匹配的考核。');
    const version = contentVersion(row);
    if (isClosed(row)) throw new AssessmentError(409, 'DEADLINE_CLOSED', '本月确认窗口已关闭，无法再确认。');
    if (version !== parsed.data.expectedVersion) throw new AssessmentError(409, 'CONFIRMATION_VERSION_CHANGED', '考核内容已变化，请查看新版后重新确认。');
    if (row.config_revision !== row.current_revision) throw new AssessmentError(409, 'SOURCE_CONFIG_CHANGED', '来源配置已变化，请先成功拉取后再确认。');
    if (sourceIssue(row)) throw new AssessmentError(409, 'ASSESSMENT_SOURCE_UNVERIFIED', sourceIssue(row)!);
    const doc = effectiveDocument(row);
    if (!doc.readyToArchive) throw new AssessmentError(409, 'ASSESSMENT_INCOMPLETE', '评分或来源资料尚未完成，不能确认。');
    if (row.confirmed_version === version) return detail(row, user);
    await tx.query(`INSERT INTO assessment_employee_confirmations (id,document_id,employee_id,content_revision,content_fingerprint,version,data_json,actor_id)
      VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8)`, [randomUUID(), documentId, row.employee_id, row.content_revision, row.content_fingerprint ?? assessmentContentFingerprint(decode<AssessmentDocument>(row.data_json)), version, JSON.stringify(doc), user.id]);
    await tx.query('INSERT INTO assessment_events (id,actor_id,action) VALUES ($1,$2,$3)', [randomUUID(), user.id, 'employee.confirmed']);
    return detail(await getVisibleDocument(tx, documentId, user), user);
  });
}

export async function exportAssessmentDocument(db: StagingDatabase, documentId: string, user: AssessmentViewer, confirmedVersion?: string) {
  if (!user.permissions.includes('assessment.view')) throw new AssessmentError(403, 'FORBIDDEN', '没有查看本人考核的权限。');
  return db.transaction(async tx => {
    await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`assessment-export:${documentId}`]);
    // Lock in the same order as synchronization: integration, then document.
    await tx.query("SELECT id FROM assessment_integrations WHERE id='feishu' FOR UPDATE");
    await tx.query('SELECT id FROM assessment_documents WHERE id=$1 FOR UPDATE', [documentId]);
    const row = await getVisibleDocument(tx, documentId, user);
    const binding = await queryOne(tx, 'SELECT 1 FROM assessment_bindings WHERE user_id=$1 AND employee_id=$2 AND active=true', [user.id, row.employee_id]);
    if (!binding || !row.is_self) throw new AssessmentError(403, 'NOT_SELF', '只能打印归档本人账号匹配的考核。');
    if (row.config_revision !== row.current_revision) throw new AssessmentError(409, 'SOURCE_CONFIG_CHANGED', '来源配置已变化，请先成功拉取后再导出归档。');
    if (sourceIssue(row)) throw new AssessmentError(409, 'ASSESSMENT_SOURCE_UNVERIFIED', sourceIssue(row)!);
    if (!confirmedVersion && !isClosed(row) && !effectiveDocument(row).readyToArchive) throw new AssessmentError(409, 'ASSESSMENT_INCOMPLETE', '评分尚未完成，不能导出签字归档。');
    if (!row.confirmed_version) throw new AssessmentError(409, 'ASSESSMENT_NOT_CONFIRMED', '员工尚未确认考核，不能导出打印。');
    if (!confirmedVersion && row.confirmed_version !== contentVersion(row) && !isClosed(row)) throw new AssessmentError(409, 'ASSESSMENT_CONFIRMATION_CHANGED', '当前考核内容已变化，请员工重新确认；如需打印已确认版本，请明确选择该版本。');
    const selectedVersion = confirmedVersion ?? row.confirmed_version;
    const confirmation = await queryOne<{data_json: string; employee_id: string}>(tx, `SELECT data_json,employee_id FROM assessment_employee_confirmations
      WHERE document_id=$1 AND version=$2`, [documentId, selectedVersion]);
    if (!confirmation || confirmation.employee_id !== row.employee_id) throw new AssessmentError(409, 'ASSESSMENT_CONFIRMATION_MISSING', '所选员工确认版本不存在，请刷新后重试。');
    const doc = decode<AssessmentDocument>(confirmation.data_json);
    if (!doc.readyToArchive) throw new AssessmentError(409, 'ASSESSMENT_INCOMPLETE', '确认版本资料不完整，不能导出打印。');
    const html = renderAssessmentDocument(doc);
    const exportFingerprint = hash(`${selectedVersion}:${html}`);
    const old = await queryOne<{ version: number }>(tx, 'SELECT version FROM assessment_exports WHERE document_id=$1 AND fingerprint=$2', [documentId, exportFingerprint]);
    if (!old) {
      await tx.query(`INSERT INTO assessment_exports (id,document_id,fingerprint,version,html,actor_id) SELECT $1,$2,$3,COALESCE(MAX(version),0)+1,$4,$5 FROM assessment_exports WHERE document_id=$2`, [randomUUID(), documentId, exportFingerprint, html, user.id]);
    }
    const saved = await queryOne<{version:number}>(tx, 'SELECT version FROM assessment_exports WHERE document_id=$1 AND fingerprint=$2', [documentId, exportFingerprint]);
    return { html, fileName: `${doc.month}-${(doc.employee.employeeNo || doc.employee.name).replace(/[^\p{L}\p{N}_-]/gu, '_')}-V${saved!.version}-考核归档.html`, version: saved!.version };
  });
}
export async function getAssessmentBindings(db: StagingDatabase) {
  const documents = await queryRows<DocumentRow>(db, "SELECT d.*, i.revision AS current_revision FROM assessment_documents d JOIN assessment_integrations i ON i.id='feishu' WHERE d.is_current AND d.config_revision=i.revision ORDER BY d.month DESC,d.id");
  const employeesById = new Map<string, { id: string; name: string; employeeNo: string | null; department: string; position: string }>();
  const source = await integration(db);
  const report = source?.source_report ? decode<SourceReport>(source.source_report) : null;
  for (const person of report?.sources ?? []) {
    employeesById.set(person.id, { id: person.id, name: person.name, employeeNo: person.employeeNo || null, department: person.department, position: person.position });
  }
  for (const row of documents) {
    if (employeesById.has(row.employee_id)) continue;
    const doc = withAssessmentZeroScores(decode<AssessmentDocument>(row.data_json));
    employeesById.set(row.employee_id, { id: row.employee_id, name: doc.employee.name, employeeNo: doc.employee.employeeNo, department: doc.employee.department, position: doc.employee.position });
  }
  const employees = [...employeesById.values()];
  const rows = await queryRows<{ user_id: string; employee_id: string; active: boolean }>(db, 'SELECT user_id,employee_id,active FROM assessment_bindings');
  const accounts = await queryRows<{ id: string; name: string; user_status: string; permissions_json: string; role_data_json: string }>(db, 'SELECT u.id,u.name,u.status AS user_status,r.permissions_json,r.data_json AS role_data_json FROM users u JOIN roles r ON r.id=u.role_id ORDER BY u.name,u.id');
  return { employees, accounts: accounts.map(account => {
    const role = decode<{ status?: string; visiblePages?: string[] | null }>(account.role_data_json);
    const active = account.user_status === '启用' && (role.status ?? '启用') === '启用';
    const permissions = active ? effectivePermissionsForPages(decode<string[]>(account.permissions_json), role.visiblePages) : [];
    const canViewAssessment = permissions.includes('assessment.view');
    return { id: account.id, name: account.name, active, canViewAssessment, canViewAll: canViewAssessment && permissions.includes('assessment.viewAll'), canViewDirectReports: canViewAssessment && permissions.includes('assessment.viewDirectReports'), canViewAllReports: canViewAssessment && permissions.includes('assessment.viewAllReports') };
  }), bindings: rows.map(b => ({ id: b.user_id, accountUserId: b.user_id, employeeId: b.employee_id, employeeName: employees.find(e => e.id === b.employee_id)?.name ?? '来源已变更', employeeNo: employees.find(e => e.id === b.employee_id)?.employeeNo ?? null, active: b.active })) };
}
export async function saveAssessmentBinding(db: StagingDatabase, input: unknown, actorId: string) {
  const employeeId = z.string().regex(/^[a-f0-9]{64}$/);
  const parsed = z.object({ accountUserId: z.string().min(1).max(120), employeeId, active: z.boolean(), expectedBinding: z.object({ employeeId, active: z.boolean() }).strict().nullable() }).strict().safeParse(input);
  if (!parsed.success) throw new AssessmentError(400, 'INVALID_BINDING', '请选择账号和来源人员。');
  const b = parsed.data;
  await db.transaction(async tx => {
    // Lock the parent account first: it also serializes the initial insert when no binding row exists yet.
    const user = await queryOne<{ status: string; role_data_json: string }>(tx, 'SELECT u.status,r.data_json AS role_data_json FROM users u JOIN roles r ON r.id=u.role_id WHERE u.id=$1 FOR UPDATE OF u', [b.accountUserId]);
    if (!user) throw new AssessmentError(400, 'INVALID_BINDING', '人员或账号已变化，请刷新后选择。');
    const existing = await queryOne<{ employee_id: string; active: boolean }>(tx, 'SELECT employee_id,active FROM assessment_bindings WHERE user_id=$1 FOR UPDATE', [b.accountUserId]);
    if (b.expectedBinding === null ? Boolean(existing) : !existing || existing.employee_id !== b.expectedBinding.employeeId || existing.active !== b.expectedBinding.active) {
      throw new AssessmentError(409, 'BINDING_CHANGED', '访问分配已被修改，请刷新后重试。');
    }
    if (!b.active) {
      if (!existing || existing.employee_id !== b.employeeId) throw new AssessmentError(400, 'INVALID_BINDING', '原有分配已变化，请刷新后重试。');
    } else {
      const source = await queryOne<IntegrationRow>(tx, "SELECT * FROM assessment_integrations WHERE id='feishu'");
      const report = source?.source_report ? decode<SourceReport>(source.source_report) : null;
      const listed = report?.sources.some(person => person.id === b.employeeId && Boolean(person.name));
      const person = listed || await queryOne(tx, "SELECT d.id FROM assessment_documents d JOIN assessment_integrations i ON i.id='feishu' WHERE d.employee_id=$1 AND d.is_current AND d.config_revision=i.revision LIMIT 1", [b.employeeId]);
      const role = decode<{ status?: string }>(user.role_data_json);
      if (!person || user.status !== '启用' || (role.status ?? '启用') !== '启用') throw new AssessmentError(400, 'INVALID_BINDING', '人员或账号已变化，请刷新后选择。');
    }
    await tx.query('INSERT INTO assessment_bindings (user_id,employee_id,active) VALUES ($1,$2,$3) ON CONFLICT (user_id) DO UPDATE SET employee_id=$2,active=$3', [b.accountUserId, b.employeeId, b.active]);
    await tx.query('INSERT INTO assessment_events (id,actor_id,action) VALUES ($1,$2,$3)', [randomUUID(), actorId, 'binding.saved']);
  });
}
