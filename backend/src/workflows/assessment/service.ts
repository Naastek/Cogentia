import { withAssessmentZeroScores } from './scoreCompatibility.js';
import { createDecipheriv, createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { queryOne, queryRows, type PostgresExecutor, type StagingDatabase } from '../../db/connection.js';
import { effectivePermissionsForPages } from '../../auth/pagePermissionMap.js';
import { encryptCredentialPayload, type EncryptedCredentialEnvelope } from '../integrations/credentialVault.js';
import { createFeishuClient, FeishuClientError, parseFeishuSource } from './feishuClient.js';
import { pullAssessmentSource, AssessmentSourceMappingError, type AssessmentDocument, type AssessmentSourcePerson } from './sourceMapping.js';
import { renderAssessmentDocument } from './renderDocument.js';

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
  return { configured: Boolean(c), enabled: c?.enabled ?? false, appId: c?.appId ?? '', appSecretConfigured: Boolean(row?.secret), sourceUrl: c?.sourceUrl ?? '', peopleTableId: c?.peopleTableId ?? '', periodTableId: c?.periodTableId ?? '', summaryTableId: c?.summaryTableId ?? '', bindings: c?.bindings ?? [], revision: row?.revision ?? 0, lastSyncedAt: row?.last_synced_at ?? null, lastSyncStatus: row?.last_status === 'running' && (!row.lease_until || Date.parse(row.lease_until) < Date.now()) ? 'failed' : row?.last_status ?? 'idle', lastSyncMessage: row?.last_status === 'running' && (!row.lease_until || Date.parse(row.lease_until) < Date.now()) ? '上次拉取中断，可重新拉取。' : row?.last_message ?? null, writesEnabled, syncIntervalMinutes: 1440 };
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

export type SourceLoader = (config: Config, secret: string) => Promise<{ baseToken: string; documents: AssessmentDocument[]; mappingMode?: 'people-table' | 'legacy'; sources?: AssessmentSourcePerson[] }>;
const defaultLoader: SourceLoader = (config, secret) => pullAssessmentSource(createFeishuClient({ appId: config.appId, appSecret: secret }), config);
export async function syncAssessments(db: StagingDatabase, key: Uint8Array, actorId: string, loader: SourceLoader = defaultLoader, dueOnly = false) {
  const token = randomUUID();
  const snapshot = await db.transaction(async tx => {
    const row = await queryOne<IntegrationRow>(tx, "SELECT * FROM assessment_integrations WHERE id='feishu' FOR UPDATE");
    if (!row || !decode<Config>(row.config_json).enabled) throw new AssessmentError(409, 'FEISHU_DISABLED', '请先配置并启用飞书拉取。');
    if (row.lease_until && Date.parse(row.lease_until) > Date.now()) throw new AssessmentError(409, 'SYNC_RUNNING', '正在拉取，请稍后查看结果。');
    if (dueOnly && row.last_attempt_at && Date.now() - Date.parse(row.last_attempt_at) < 24 * 60 * 60_000) return null;
    await tx.query("UPDATE assessment_integrations SET last_status='running',last_message=NULL,sync_token=$1,lease_until=$2,last_attempt_at=$3 WHERE id='feishu'", [token, new Date(Date.now() + 15 * 60_000).toISOString(), new Date().toISOString()]);
    return row;
  });
  if (!snapshot) return null;
  try {
    const config = decode<Config>(snapshot.config_json);
    const pulled = await loader(config, decrypt(snapshot.secret, key).appSecret);
    const syncedAt = new Date().toISOString();
    const peopleMode = pulled.mappingMode === 'people-table';
    let syncedDocuments = pulled.documents;
    let sources = pulled.sources ?? [];
    await db.transaction(async tx => {
      const current = await queryOne<IntegrationRow>(tx, "SELECT * FROM assessment_integrations WHERE id='feishu' FOR UPDATE");
      if (current?.revision !== snapshot.revision || current.sync_token !== token) throw new AssessmentError(409, 'CONFIG_CHANGED', '配置已变化，请重新拉取。');
      if (!peopleMode && !pulled.documents.length) throw new AssessmentError(422, 'EMPTY_SOURCE', '来源没有返回考核记录，已保留上次成功数据。');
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
        const reducedPeople = new Set(previous.filter(doc => presentPeople.has(doc.employee_id) && !incomingIds.has(doc.id)).map(doc => doc.employee_id));
        if (reducedPeople.size) {
          sources = sources.map(source => reducedPeople.has(source.id) && source.status === 'ready'
            ? { ...source, status: 'needs-attention', message: '来源返回的历史月份减少，原考核文档已保留，请核对。', documentCount: 0 }
            : source);
        }
        const readyPeople = new Set(sources.filter(source => source.status === 'ready').map(source => source.personRecordId));
        syncedDocuments = pulled.documents.filter(doc => readyPeople.has(doc.personRecordId));
      } else {
        if (previous.some(doc => !incomingIds.has(doc.id))) throw new AssessmentError(422, 'SOURCE_RECORDS_REMOVED', '来源返回的人员或月份减少，已保留上次成功数据。请核对来源后重新保存明确的范围配置。');
      }
      if (!peopleMode || !sameSource) await tx.query('UPDATE assessment_documents SET is_current=false WHERE is_current=true');
      const seen = new Set<string>();
      for (const doc of syncedDocuments) {
        const employeeId = employeeIdentity(pulled.baseToken, config.peopleTableId, doc.personRecordId, identity.idMode);
        const documentId = hash(`${employeeId}:${doc.month}`);
        if (seen.has(documentId)) throw new AssessmentError(422, 'DUPLICATE_MONTH', '同一人员月份存在重复记录，请检查飞书来源。');
        seen.add(documentId);
        const json = JSON.stringify(doc);
        const prior = await queryOne<{ data_json: string; fingerprint: string; config_revision: number }>(tx,
          'SELECT data_json,fingerprint,config_revision FROM assessment_documents WHERE id=$1', [documentId]);
        const priorDoc = prior && decode<AssessmentDocument>(prior.data_json);
        const onlyProvenanceAdded = prior && priorDoc && priorDoc.summaryRecordId === undefined && Boolean(doc.summaryRecordId)
          && isDeepStrictEqual(priorDoc, withoutSummaryRecordId(doc));
        // An old export's fingerprint remains valid when the only change is the
        // first saved source record ID. All business/source changes get a new token.
        const fingerprint = prior && prior.config_revision === snapshot.revision
          && (isDeepStrictEqual(priorDoc, doc) || onlyProvenanceAdded) ? prior.fingerprint
          : hash(prior && prior.config_revision !== snapshot.revision ? `${snapshot.revision}:${json}` : json);
        await tx.query(`INSERT INTO assessment_documents (id,employee_id,month,data_json,fingerprint,config_revision,synced_at,is_current) VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7,true) ON CONFLICT (id) DO UPDATE SET data_json=EXCLUDED.data_json,fingerprint=EXCLUDED.fingerprint,config_revision=EXCLUDED.config_revision,synced_at=EXCLUDED.synced_at,is_current=true`, [documentId, employeeId, doc.month, json, fingerprint, snapshot.revision, syncedAt]);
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
type DocumentRow = { is_current: boolean; last_success_scope?: string | null; source_config?: Config; source_report?: SourceReport | string | null; is_self?: boolean; is_direct?: boolean; is_report?: boolean; report_depth?: number | null; report_path?: string[] | null; id: string; employee_id: string; month: string; data_json: string; fingerprint: string; synced_at: string; archive_version?: number | null; config_revision: number; current_revision: number; ownership_confirmed: boolean };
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
  return source?.status === 'ready' ? null : source?.message ?? '该人员的飞书来源尚未核对，原考核文档已保留。';
}
function metadata(row: DocumentRow, user: AssessmentViewer) {
  const doc = effectiveDocument(row);
  const issue = sourceIssue(row);
  return { scopes: [row.is_self ? 'self' : null, row.is_direct ? 'direct' : null, row.is_report ? 'reports' : null].filter((scope): scope is string => scope !== null), reportDepth: row.report_depth ?? null, reportPath: row.report_path ?? [], id: row.id, employeeId: row.employee_id, employeeName: doc.employee.name, month: doc.month, department: doc.employee.department, position: doc.employee.position, status: doc.readyToArchive && !issue ? 'ready' : 'draft', score: doc.finalScore, qualified: doc.finalScore == null ? null : doc.finalScore >= 90, updatedAt: row.synced_at, archiveVersion: row.archive_version ?? null, canExport: doc.readyToArchive && !issue && row.config_revision === row.current_revision && user.permissions.includes('assessment.export'), ownershipConfirmed: row.ownership_confirmed && row.config_revision === row.current_revision && decode<AssessmentDocument>(row.data_json).issues.includes(missingOwnershipIssue) };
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
function visibilityParameters(user: AssessmentViewer) {
  return [user.id, allAccess(user) || user.permissions.includes('assessment.viewDirectReports'), allAccess(user) || user.permissions.includes('assessment.viewAllReports'), allAccess(user)];
}
export async function listAssessmentDocuments(db: StagingDatabase, user: AssessmentViewer) {
  const rows = await queryRows<DocumentRow>(db, `${visibleUsersCte} SELECT d.*, access.is_self, access.is_direct, access.is_report, access.depth AS report_depth, access.names AS report_path, i.revision AS current_revision, i.config_json AS source_config, i.source_report, i.last_success_scope, ${ownershipConfirmationProjection}, (SELECT MAX(version) FROM assessment_exports e WHERE e.document_id=d.id) AS archive_version FROM assessment_documents d JOIN assessment_integrations i ON i.id='feishu' ${documentVisibilityJoin} WHERE d.is_current AND ($4::boolean OR access.depth IS NOT NULL) ORDER BY d.month DESC,d.employee_id`, visibilityParameters(user));
  return rows.map(row => metadata(row, user));
}
async function getVisibleDocument(db: PostgresExecutor, documentId: string, user: AssessmentViewer) {
  const row = await queryOne<DocumentRow>(db, `${visibleUsersCte} SELECT d.*, access.is_self, access.is_direct, access.is_report, access.depth AS report_depth, access.names AS report_path, i.revision AS current_revision, i.config_json AS source_config, i.source_report, i.last_success_scope, ${ownershipConfirmationProjection}, (SELECT MAX(version) FROM assessment_exports e WHERE e.document_id=d.id) AS archive_version FROM assessment_documents d JOIN assessment_integrations i ON i.id='feishu' ${documentVisibilityJoin} WHERE d.id=$5 AND d.is_current AND ($4::boolean OR access.depth IS NOT NULL)`, [...visibilityParameters(user), documentId]);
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
  return { ...metadata(row, user), sourceUrl: summarySourceUrl(row, user), employeeNo: doc.employee.employeeNo, hireDate: doc.employee.hireDate, readinessMessage: row.config_revision !== row.current_revision ? '来源配置已变化，请先完成一次成功拉取。' : [sourceIssue(row), ...doc.issues].filter(Boolean).join('；'), previewHtml: renderAssessmentDocument(doc), sourceUpdatedAt: row.synced_at };
}

export async function exportAssessmentDocument(db: StagingDatabase, documentId: string, user: AssessmentViewer) {
  if (!user.permissions.includes('assessment.export')) throw new AssessmentError(403, 'FORBIDDEN', '没有归档导出权限。');
  return db.transaction(async tx => {
    await tx.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [`assessment-export:${documentId}`]);
    // Lock in the same order as synchronization: integration, then document.
    await tx.query("SELECT id FROM assessment_integrations WHERE id='feishu' FOR UPDATE");
    await tx.query('SELECT id FROM assessment_documents WHERE id=$1 FOR UPDATE', [documentId]);
    const row = await getVisibleDocument(tx, documentId, user); const doc = effectiveDocument(row);
    if (row.config_revision !== row.current_revision) throw new AssessmentError(409, 'SOURCE_CONFIG_CHANGED', '来源配置已变化，请先成功拉取后再导出归档。');
    if (sourceIssue(row)) throw new AssessmentError(409, 'ASSESSMENT_SOURCE_UNVERIFIED', sourceIssue(row)!);
    if (!doc.readyToArchive) throw new AssessmentError(409, 'ASSESSMENT_INCOMPLETE', '评分尚未完成，不能导出签字归档。');
    const html = renderAssessmentDocument(doc);
    const exportFingerprint = hash(`${row.fingerprint}:${html}`);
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
