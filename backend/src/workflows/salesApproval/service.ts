import { createDecipheriv, createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { queryOne, queryRows, type PostgresExecutor, type StagingDatabase } from '../../db/connection.js';
import { insertAuditLog } from '../../audit/requestAuditContext.js';
import { getSalesMonthlyStatsOverview } from '../salesMonthlyStats.js';
import { assertSettlementMonthOpenForWrite } from '../trialWorkflows.js';
import { createSalesApprovalApi, type SalesApprovalApi } from './client.js';
import { buildSalesApprovalForm, DEFAULT_SALES_APPROVAL_CODE, parseSalesApprovalDefinition, parseSalesApprovalInput, parseSalesApprovalDraft, SalesApprovalError, type SalesApprovalInput } from './contract.js';

export type SalesApprovalApiFactory = (appId: string, appSecret: string, approvalCode: string) => SalesApprovalApi;
type Settings = { enabled: boolean; approval_code: string; revision: number };
type Binding = { user_id: string; app_id: string; feishu_user_id: string; feishu_name: string; revision: number };
type Draft = { id: string; owner_id: string; salesperson_user_id: string; source_month: string; data_json: string; revision: number; status: string; preview_json: string | null; instance_code: string | null; submission_app_id: string | null; submission_approval_code: string | null; submission_user_id: string | null; last_message: string | null; created_at: string; updated_at: string };
type FileRow = { id: string; draft_id: string; filename: string; mime: string; kind: 'attachment' | 'image'; content: Buffer; size: number; sha256: string };
type Preview = { token: string; connection: string; binding: string; definition: string };
const decode = <T>(value: unknown): T => (typeof value === 'string' ? JSON.parse(value) : value) as T;
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const timestamp = () => new Date().toISOString();
const uuid = z.string().uuid();
const fail = (status: number, code: string, message: string): never => { throw new SalesApprovalError(status, code, message); };
const assertUuid = (value: string) => { if (!uuid.safeParse(value).success) fail(404, 'APPROVAL_NOT_FOUND', '找不到这条审批记录。'); };

export function createSalesApprovalService(db: StagingDatabase, key: Uint8Array, factory: SalesApprovalApiFactory = createSalesApprovalApi) {
  async function settings(executor: PostgresExecutor = db): Promise<Settings> {
    return await queryOne<Settings>(executor, "SELECT enabled,approval_code,revision FROM sales_approval_settings WHERE id='sales'") ?? { enabled: false, approval_code: DEFAULT_SALES_APPROVAL_CODE, revision: 0 };
  }
  async function connection(requireEnabled = true) {
    const config = await settings();
    const row = await queryOne<{ config_json: string; secret: string; revision: number }>(db, "SELECT config_json,secret,revision FROM assessment_integrations WHERE id='feishu'");
    if (!row) return fail(409, 'FEISHU_NOT_CONFIGURED', '请管理员先配置飞书集成。');
    if (requireEnabled && !config.enabled) return fail(409, 'SALES_APPROVAL_DISABLED', '请管理员先启用商务销售审批。');
    const info = decode<{ appId: string }>(row.config_json);
    try {
      const envelope = decode<{ version: string; algorithm: string; iv: string; tag: string; ciphertext: string }>(row.secret);
      if (envelope.version !== 'v1' || envelope.algorithm !== 'aes-256-gcm') throw new Error('invalid envelope');
      const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.iv, 'base64url'));
      decipher.setAAD(Buffer.from('cogentia:feishu-assessment:v1')); decipher.setAuthTag(Buffer.from(envelope.tag, 'base64url'));
      const secret = decode<{ appSecret: string }>(Buffer.concat([decipher.update(Buffer.from(envelope.ciphertext, 'base64url')), decipher.final()]).toString());
      return { appId: info.appId, approvalCode: config.approval_code, fingerprint: hash([info.appId, row.secret, config]), api: factory(info.appId, secret.appSecret, config.approval_code) };
    } catch { return fail(503, 'FEISHU_CREDENTIAL_INVALID', '飞书凭据无法读取，请管理员检查集成配置。'); }
  }
  async function binding(userId: string, appId: string) {
    const row = await queryOne<Binding>(db, "SELECT b.* FROM sales_approval_bindings b JOIN users u ON u.id=b.user_id WHERE b.user_id=$1 AND b.app_id=$2 AND u.status='启用'", [userId, appId]);
    if (!row) return fail(409, 'FEISHU_IDENTITY_REQUIRED', '请管理员先绑定你的飞书审批账号。');
    return row;
  }
  async function ownDraft(id: string, userId: string, executor: PostgresExecutor = db, lock = false) {
    assertUuid(id);
    const row = await queryOne<Draft>(executor, `SELECT * FROM sales_approval_drafts WHERE id=$1 AND owner_id=$2${lock ? ' FOR UPDATE' : ''}`, [id, userId]);
    if (!row) return fail(404, 'APPROVAL_NOT_FOUND', '找不到这条审批记录。');
    return row;
  }
  function editable(row: Draft, revision: unknown) {
    if (row.status !== 'DRAFT') fail(409, 'APPROVAL_ALREADY_SUBMITTED', '这条审批已进入提交流程，请查看当前状态。');
    if (row.revision !== revision) fail(409, 'APPROVAL_DRAFT_CHANGED', '草稿已变化，请重新打开后操作。');
  }
  function assertSelfApplicant(row: Draft) {
    if (row.salesperson_user_id !== row.owner_id) fail(409, 'SELF_APPLICANT_REQUIRED', '旧草稿的发起人不是当前账号，请新建本人发起的审批；历史记录保留。');
  }
  async function guardMonths(input: SalesApprovalInput, sourceMonth: string) {
    const months = new Set<string>([sourceMonth]);
    for (const row of input.rows) {
      if (row.settlement?.month) months.add(row.settlement.month);
      if (row.startDate) months.add(row.startDate.slice(0, 7));
      if (row.endDate) months.add(row.endDate.slice(0, 7));
      if (!row.startDate || !row.endDate) continue;
      let year = Number(row.startDate.slice(0, 4)), month = Number(row.startDate.slice(5, 7));
      while (`${year}-${String(month).padStart(2, '0')}` <= row.endDate.slice(0, 7)) {
        months.add(`${year}-${String(month).padStart(2, '0')}`);
        if (months.size > 120) fail(400, 'APPROVAL_PERIOD_TOO_LONG', '一次审批最多覆盖 120 个月，请缩短销售周期。');
        month++; if (month === 13) { month = 1; year++; }
      }
    }
    for (const month of [...months].sort()) await assertSettlementMonthOpenForWrite(db, month);
  }
  async function filesFor(input: SalesApprovalInput, id: string) {
    const files = await queryRows<FileRow>(db, 'SELECT * FROM sales_approval_files WHERE draft_id=$1 AND id=ANY($2::uuid[])', [id, input.fileIds]);
    if (files.length !== input.fileIds.length || !files.some(file => file.kind === 'attachment')) fail(400, 'ATTACHMENT_REQUIRED', '请添加本次审批的销售提成明细附件。');
    return input.fileIds.map(id => files.find(file => file.id === id)!);
  }
  async function downloadFile(id: string, userId: string, fileId: string) {
    assertUuid(id); assertUuid(fileId);
    await ownDraft(id, userId);
    const file = await queryOne<FileRow>(db, 'SELECT * FROM sales_approval_files WHERE id=$1 AND draft_id=$2', [fileId, id]);
    if (!file) return fail(404, 'APPROVAL_FILE_NOT_FOUND', '找不到该审批附件。');
    return { filename: file.filename, mime: file.mime, content: file.content };
  }
  async function view(id: string, userId: string) {
    const row = await ownDraft(id, userId);
    const files = await queryRows<Omit<FileRow, 'content' | 'sha256'>>(db, 'SELECT id,draft_id,filename,mime,kind,size FROM sales_approval_files WHERE draft_id=$1 ORDER BY created_at,id', [id]);
    return { id: row.id, salespersonUserId: row.salesperson_user_id, month: row.source_month, input: decode<Partial<SalesApprovalInput>>(row.data_json), revision: row.revision, status: row.status, instanceCode: row.instance_code, message: row.last_message, files, createdAt: row.created_at, updatedAt: row.updated_at };
  }
  async function save(id: string, userId: string, body: unknown) {
    const parsed = z.object({ revision: z.number().int().positive(), input: z.unknown() }).strict().safeParse(body);
    if (!parsed.success) return fail(400, 'INVALID_APPROVAL_DRAFT', '请刷新后重试。');
    const input = parseSalesApprovalInput(parsed.data.input);
    await db.transaction(async tx => {
      await guardMonths(input, (await ownDraft(id, userId)).source_month);
      const row = await ownDraft(id, userId, tx, true); editable(row, parsed.data.revision);
      await filesFor(input, id);
      await tx.query('UPDATE sales_approval_drafts SET data_json=$1::jsonb,revision=revision+1,preview_json=NULL,updated_at=$2 WHERE id=$3', [JSON.stringify(input), timestamp(), id]);
    });
    return view(id, userId);
  }
  return {
    async configuration() {
      const config = await settings();
      const integration = await queryOne<{ app_id: string }>(db, "SELECT config_json->>'appId' AS app_id FROM assessment_integrations WHERE id='feishu'");
      const bindings = await queryRows<Binding & { name: string }>(db, 'SELECT b.*,u.name FROM sales_approval_bindings b JOIN users u ON u.id=b.user_id ORDER BY u.name');
      const users = await queryRows<{ id: string; name: string }>(db, "SELECT id,name FROM users WHERE status='启用' ORDER BY name");
      return { enabled: config.enabled, approvalCode: config.approval_code, revision: config.revision, appId: integration?.app_id ?? null, bindings, users };
    },
    async configure(body: unknown, actorId: string) {
      const parsed = z.object({ enabled: z.boolean(), approvalCode: z.string().regex(/^[A-Za-z0-9-]{8,100}$/), revision: z.number().int().nonnegative() }).strict().safeParse(body);
      if (!parsed.success) return fail(400, 'INVALID_APPROVAL_SETTINGS', '请填写有效的审批配置。');
      await db.transaction(async tx => {
        await tx.query("SELECT pg_advisory_xact_lock(hashtextextended('sales-approval-settings',0))");
        const old = await settings(tx);
        if (old.revision !== parsed.data.revision) fail(409, 'APPROVAL_SETTINGS_CHANGED', '审批配置已变化，请刷新。');
        await tx.query("INSERT INTO sales_approval_settings(id,enabled,approval_code,revision) VALUES('sales',$1,$2,1) ON CONFLICT(id) DO UPDATE SET enabled=$1,approval_code=$2,revision=sales_approval_settings.revision+1", [parsed.data.enabled, parsed.data.approvalCode]);
        await insertAuditLog(db, actorId, 'salesApproval.settings.saved', 'sales', {});
      });
      return this.configuration();
    },
    async bind(body: unknown, actorId: string) {
      const parsed = z.object({ userId: z.string().min(1).max(120), feishuUserId: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/), feishuName: z.string().trim().min(1).max(100) }).strict().safeParse(body);
      if (!parsed.success) return fail(400, 'INVALID_FEISHU_IDENTITY', '请选择系统账号并填写飞书用户 ID 和姓名。');
      const c = await connection(false);
      await db.transaction(async tx => {
        await tx.query("SELECT pg_advisory_xact_lock(hashtextextended('sales-approval-settings',0))");
        const u = await queryOne(tx, "SELECT id FROM users WHERE id=$1 AND status='启用'", [parsed.data.userId]);
        if (!u) fail(400, 'USER_NOT_FOUND', '请选择有效的系统账号。');
        const duplicate = await queryOne(tx, 'SELECT user_id FROM sales_approval_bindings WHERE app_id=$1 AND feishu_user_id=$2 AND user_id<>$3', [c.appId, parsed.data.feishuUserId, parsed.data.userId]);
        if (duplicate) fail(409, 'FEISHU_IDENTITY_IN_USE', '该飞书账号已绑定其他系统账号。');
        await tx.query('INSERT INTO sales_approval_bindings(user_id,app_id,feishu_user_id,feishu_name) VALUES($1,$2,$3,$4) ON CONFLICT(user_id) DO UPDATE SET app_id=$2,feishu_user_id=$3,feishu_name=$4,revision=sales_approval_bindings.revision+1', [parsed.data.userId, c.appId, parsed.data.feishuUserId, parsed.data.feishuName]);
        await insertAuditLog(db, actorId, 'salesApproval.identity.saved', parsed.data.userId, {});
      });
      return this.configuration();
    },
    async check() { const c = await connection(false); const definition = parseSalesApprovalDefinition(await c.api.definition()); return { name: definition.name, paymentOptions: definition.paymentOptions }; },
    async status(userId: string, canSubmitForOthers: boolean) {
      const c = await connection(); const definition = parseSalesApprovalDefinition(await c.api.definition());
      const people = await queryRows<Binding & {name:string}>(db, "SELECT b.*,u.name FROM sales_approval_bindings b JOIN users u ON u.id=b.user_id WHERE b.app_id=$1 AND u.status='启用' AND ($2 OR b.user_id=$3) ORDER BY u.name",[c.appId,canSubmitForOthers,userId]);
      return { name: definition.name, paymentOptions: definition.paymentOptions, people: people.map(p=>({ userId:p.user_id,name:p.name,applicant:p.feishu_name,applicantId:p.feishu_user_id })), appId: c.appId };
    },
    async source(userId: string, targetUserId: string, month: string, canSubmitForOthers: boolean) {
      if (targetUserId !== userId && !canSubmitForOthers) return fail(403,'APPROVAL_APPLICANT_FORBIDDEN','只能为本人填写审批。');
      const c = await connection(); await binding(targetUserId,c.appId);
      const overview = await getSalesMonthlyStatsOverview(db,month);
      const person = overview.people.find(p=>p.salespersonUserId===targetUserId);
      return { locked: overview.locked, person: person ? { name:person.salespersonName,grossAmount:person.grossAmount,commissionBase:person.commissionAmount,settlementBlock:person.settlementBlock,sourceFilename:person.sourceFilename } : null };
    },
    async list(userId: string) {
      return queryRows(db, 'SELECT id,revision,source_month AS month,salesperson_user_id AS "salespersonUserId",status,instance_code AS "instanceCode",last_message AS message,created_at AS "createdAt",updated_at AS "updatedAt" FROM sales_approval_drafts WHERE owner_id=$1 AND status<>\'ARCHIVED\' ORDER BY created_at DESC LIMIT 100', [userId]);
    },
    async create(userId: string, body: unknown) {
      const parsed=z.object({salespersonUserId:z.string().min(1).max(120),month:z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)}).strict().safeParse(body);
      if(!parsed.success) return fail(400,'INVALID_APPROVAL_PERSON','请选择销售人员和月份。');
      if(parsed.data.salespersonUserId!==userId) return fail(403,'SELF_APPLICANT_REQUIRED','只能新建本人发起的审批。');
      const c = await connection(); await binding(parsed.data.salespersonUserId, c.appId);
      const id = randomUUID();
      await db.transaction(async tx=>{await assertSettlementMonthOpenForWrite(db,parsed.data.month);await tx.query('INSERT INTO sales_approval_drafts(id,owner_id,salesperson_user_id,source_month) VALUES($1,$2,$3,$4)', [id,userId,parsed.data.salespersonUserId,parsed.data.month]);});
      return view(id, userId);
    },
    view, save, downloadFile,
    async saveDraft(id: string, userId: string, body: unknown) {
      const parsed = z.object({ revision: z.number().int().positive(), input: z.unknown() }).strict().safeParse(body);
      if (!parsed.success) return fail(400, 'INVALID_APPROVAL_DRAFT', '请刷新后重试。');
      const input = parseSalesApprovalDraft(parsed.data.input);
      await db.transaction(async tx => {
        await guardMonths(input, (await ownDraft(id, userId)).source_month);
        const row = await ownDraft(id, userId, tx, true);
        editable(row, parsed.data.revision); assertSelfApplicant(row);
        const files = await queryRows(tx, 'SELECT id FROM sales_approval_files WHERE draft_id=$1 AND id=ANY($2::uuid[])', [id, input.fileIds]);
        if (files.length !== input.fileIds.length) fail(400, 'INVALID_APPROVAL_FILE', '附件不属于当前草稿，请重新选择。');
        await tx.query('UPDATE sales_approval_drafts SET data_json=$1::jsonb,revision=revision+1,preview_json=NULL,updated_at=$2 WHERE id=$3', [JSON.stringify(input), timestamp(), id]);
        await insertAuditLog(db, userId, 'salesApproval.draft.saved', id, {});
      });
      return view(id, userId);
    },
    async archiveDraft(id: string, userId: string, body: unknown) {
      const parsed = z.object({ revision: z.number().int().positive() }).strict().safeParse(body);
      if (!parsed.success) return fail(400, 'INVALID_APPROVAL_DRAFT', '请刷新后重试。');
      await db.transaction(async tx => {
        const before = await ownDraft(id, userId);
        editable(before, parsed.data.revision);
        const input = parseSalesApprovalDraft({ description: '', paymentMethod: '', rows: [], fileIds: [], ...decode<object>(before.data_json) });
        await guardMonths(input, before.source_month);
        const row = await ownDraft(id, userId, tx, true);
        editable(row, parsed.data.revision); assertSelfApplicant(row);
        if (row.instance_code) fail(409, 'APPROVAL_ALREADY_SUBMITTED', '已提交审批不能删除。');
        await tx.query("UPDATE sales_approval_drafts SET status='ARCHIVED',revision=revision+1,preview_json=NULL,updated_at=$2 WHERE id=$1", [id, timestamp()]);
        await insertAuditLog(db, userId, 'salesApproval.draft.archived', id, {});
      });
      return { id };
    },
    async authorizeTarget(id: string, userId: string, canForOthers: boolean) {
      const row = await ownDraft(id, userId);
      if (row.salesperson_user_id !== userId && !canForOthers) fail(403,'APPROVAL_APPLICANT_FORBIDDEN','只能为本人填写审批。');
    },
    async upload(id: string, userId: string, name: string, kind: string, content: Buffer, revision: number) {
      const extension = name.toLowerCase().split('.').pop() ?? '';
      const mimes: Record<string, string> = { pdf: 'application/pdf', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', xls: 'application/vnd.ms-excel', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' };
      if (!name || name.length > 180 || (/[\\/]/.test(name) || [...name].some(character => character.charCodeAt(0) < 32)) || !mimes[extension] || !['attachment', 'image'].includes(kind) || (kind === 'image' && !['png','jpg','jpeg'].includes(extension))) fail(400, 'INVALID_APPROVAL_FILE', '请选择 PDF、Excel、Word 附件或 PNG/JPEG 图片。');
      if (!Buffer.isBuffer(content) || !content.length || content.length > (kind === 'image' ? 10 : 20) * 1024 * 1024) fail(413, 'APPROVAL_FILE_TOO_LARGE', '附件最多 20 MB，图片最多 10 MB。');
      const magic = content.subarray(0, 8).toString('hex');
      const valid = extension === 'pdf' ? content.subarray(0,5).toString() === '%PDF-' : extension === 'png' ? magic === '89504e470d0a1a0a' : ['jpg','jpeg'].includes(extension) ? magic.startsWith('ffd8ff') : extension === 'xls' ? magic === 'd0cf11e0a1b11ae1' : magic.startsWith('504b0304');
      if (!valid) fail(400, 'INVALID_APPROVAL_FILE', '文件内容与扩展名不符，请重新选择。');
      await db.transaction(async tx => {
        await assertSettlementMonthOpenForWrite(db, (await ownDraft(id, userId)).source_month);
        const row = await ownDraft(id, userId, tx, true); editable(row, revision);
        const totals = await queryOne<{ count: number; size: number }>(tx, 'SELECT count(*)::integer AS count,COALESCE(sum(size),0)::integer AS size FROM sales_approval_files WHERE draft_id=$1', [id]);
        if (totals!.count >= 20 || totals!.size + content.length > 100 * 1024 * 1024) fail(413, 'APPROVAL_FILES_LIMIT', '每条审批最多 20 个文件、合计 100 MB。');
        await tx.query('INSERT INTO sales_approval_files(id,draft_id,filename,mime,kind,content,size,sha256) VALUES($1,$2,$3,$4,$5,$6,$7,$8)', [randomUUID(),id,name,mimes[extension],kind,content,content.length,createHash('sha256').update(content).digest('hex')]);
        await tx.query('UPDATE sales_approval_drafts SET revision=revision+1,preview_json=NULL,updated_at=$1 WHERE id=$2', [timestamp(),id]);
      });
      return view(id, userId);
    },
    async preview(id: string, userId: string) {
      const row = await ownDraft(id, userId); assertSelfApplicant(row); editable(row, row.revision);
      const input = parseSalesApprovalInput(decode(row.data_json)); const files = await filesFor(input, id);
      const c = await connection(); const b = await binding(row.salesperson_user_id, c.appId); const definition = parseSalesApprovalDefinition(await c.api.definition());
      buildSalesApprovalForm(definition, input, files.map(file => ({ kind: file.kind, code: file.id })));
      const preview: Preview = { token: randomUUID(), connection: c.fingerprint, binding: hash(b), definition: definition.fingerprint };
      await db.transaction(async tx => {
        await guardMonths(input, (await ownDraft(id, userId)).source_month);
        const current = await ownDraft(id, userId, tx, true); editable(current, row.revision);
        await tx.query('UPDATE sales_approval_drafts SET preview_json=$1::jsonb WHERE id=$2', [JSON.stringify(preview),id]);
      });
      return { draft: await view(id,userId), token: preview.token, applicant: b.feishu_name, applicantId: b.feishu_user_id, paymentLabel: definition.paymentOptions.find(option => option.value === input.paymentMethod)!.label };
    },
    async submit(id: string, userId: string, body: unknown) {
      const parsed = z.object({ revision: z.number().int().positive(), token: z.string().uuid() }).strict().safeParse(body);
      if (!parsed.success) return fail(400, 'INVALID_APPROVAL_CONFIRMATION', '请重新预览并确认提交内容。');
      const row = await ownDraft(id,userId);
      assertSelfApplicant(row);
      if (row.instance_code) return view(id,userId);
      editable(row, parsed.data.revision);
      const p = row.preview_json ? decode<Preview>(row.preview_json) : null;
      if (!p || p.token !== parsed.data.token) return fail(409, 'APPROVAL_PREVIEW_REQUIRED', '请重新预览并确认提交内容。');
      const input = parseSalesApprovalInput(decode(row.data_json)); const files = await filesFor(input,id);
      const c = await connection(); const b = await binding(row.salesperson_user_id,c.appId); const definition = parseSalesApprovalDefinition(await c.api.definition());
      if (p.connection !== c.fingerprint || p.binding !== hash(b) || p.definition !== definition.fingerprint) return fail(409, 'APPROVAL_PREVIEW_CHANGED', '配置、身份或飞书表单已变化，请重新预览。');
      buildSalesApprovalForm(definition,input,files.map(file => ({kind:file.kind,code:file.id})));
      await db.transaction(async tx => {
        await guardMonths(input, (await ownDraft(id, userId)).source_month);
        const current = await ownDraft(id,userId,tx,true); editable(current,row.revision);
        if (hash(decode(current.preview_json)) !== hash(decode(row.preview_json))) fail(409,'APPROVAL_PREVIEW_CHANGED','预览已变化，请重新确认。');
        await tx.query("UPDATE sales_approval_drafts SET status='UPLOADING',submission_app_id=$1,submission_approval_code=$2,submission_user_id=$3,last_message=NULL,updated_at=$4 WHERE id=$5", [c.appId,c.approvalCode,b.feishu_user_id,timestamp(),id]);
      });
      let sending = false;
      try {
        const uploaded: Array<{kind:'attachment'|'image';code:string}> = [];
        for (const file of files) uploaded.push({kind:file.kind,code:await c.api.upload(file.filename,file.content,file.kind,file.mime)});
        const latestConnection = await connection(); const latestBinding = await binding(row.salesperson_user_id,c.appId);
        if (latestConnection.fingerprint !== p.connection || hash(latestBinding) !== p.binding || parseSalesApprovalDefinition(await c.api.definition()).fingerprint !== p.definition) fail(409,'APPROVAL_PREVIEW_CHANGED','配置、身份或飞书表单已变化，请重新预览。');
        const form = buildSalesApprovalForm(definition,input,uploaded);
        // Persist uncertainty before the external write. A crash cannot reopen this draft for another submission.
        await db.query("UPDATE sales_approval_drafts SET status='SUBMITTING',updated_at=$1 WHERE id=$2 AND status='UPLOADING'",[timestamp(),id]);
        const instanceCode = await db.transaction(async tx => {
          await tx.query("SELECT pg_advisory_xact_lock(hashtextextended('assessment-config',0))");
          await tx.query("SELECT pg_advisory_xact_lock(hashtextextended('sales-approval-settings',0))");
          await guardMonths(input, (await ownDraft(id, userId)).source_month);
          const finalConnection = await connection();
          const finalBinding = await binding(row.salesperson_user_id, c.appId);
          if (finalConnection.fingerprint !== p.connection || hash(finalBinding) !== p.binding) fail(409,'APPROVAL_PREVIEW_CHANGED','配置或身份已变化，请重新预览。');
          sending = true;
          return c.api.create(b.feishu_user_id,id,form);
        });
        await db.query("UPDATE sales_approval_drafts SET status='PENDING',instance_code=$1,last_message=NULL,updated_at=$2 WHERE id=$3 AND instance_code IS NULL AND status IN ('SUBMITTING','UNKNOWN')",[instanceCode,timestamp(),id]);
        await insertAuditLog(db,userId,'salesApproval.submitted',id,{});
      } catch (error) {
        await db.query('UPDATE sales_approval_drafts SET status=$1,last_message=$2,preview_json=NULL,updated_at=$3 WHERE id=$4 AND instance_code IS NULL', [sending?'UNKNOWN':'DRAFT',sending?'提交结果待确认，请勿重复发起，请联系管理员核对飞书记录。':'提交未发起，请重新预览后重试。',timestamp(),id]);
        if (sending) return view(id,userId);
        throw error;
      }
      return view(id,userId);
    },
    async refresh(id: string, userId: string) {
      const row = await ownDraft(id,userId);
      if (!row.instance_code && !['UNKNOWN','SUBMITTING'].includes(row.status)) return view(id,userId);
      const c = await connection(false);
      if (row.submission_app_id !== c.appId || row.submission_approval_code !== c.approvalCode) return fail(409,'APPROVAL_CONNECTION_CHANGED','原审批连接已变化，请联系管理员核对。');
      const detail = row.instance_code ? await c.api.instance(row.instance_code) : await c.api.instance(row.id);
      if (!detail) return view(id,userId);
      if (detail.approval_code !== row.submission_approval_code || detail.user_id !== row.submission_user_id || (row.instance_code ? detail.instance_code !== row.instance_code : detail.uuid !== row.id || typeof detail.instance_code !== 'string' || !detail.instance_code)) return fail(502,'APPROVAL_INSTANCE_MISMATCH','飞书返回的审批身份不匹配，状态未更新。');
      const status = String(detail.status);
      if (!['PENDING','APPROVED','REJECTED','CANCELED','DELETED'].includes(status)) return fail(502,'APPROVAL_STATUS_UNKNOWN','飞书返回了未知审批状态。');
      await db.query('UPDATE sales_approval_drafts SET status=$1,updated_at=$2,instance_code=$5,last_message=NULL WHERE id=$3 AND status=$4',[status,timestamp(),id,row.status,detail.instance_code]);
      return view(id,userId);
    }
  };
}
