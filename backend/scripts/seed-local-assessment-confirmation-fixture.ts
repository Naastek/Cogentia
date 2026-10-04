import { randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { createApp } from '../src/app.js';
import type { StagingDatabase } from '../src/db/connection.js';
import { loadConfig } from '../src/config.js';
import { getAssessmentDocument, refreshAssessmentDocument, syncAssessments } from '../src/workflows/assessment/service.js';
import type { AssessmentDocument } from '../src/workflows/assessment/sourceMapping.js';

// Explicit synthetic acceptance: no ordinary startup seed and no remote database.
if (process.env.CONFIRM_LOCAL_ASSESSMENT_CONFIRMATION_FIXTURE !== 'YES' || process.env.NODE_ENV !== 'development' || process.env.COMPOSE_PROJECT_NAME !== 'cogentia-local' || process.env.PGDATABASE !== 'cogentia-assessment-local' || process.env.PGHOST !== '127.0.0.1' || process.env.DATABASE_URL) throw new Error('Refusing non-local or unconfirmed fixture.');
const origin = new URL(process.env.API_BASE_URL ?? '');
if (origin.protocol !== 'http:' || origin.hostname !== '127.0.0.1' || !origin.port || origin.username || origin.password || origin.pathname !== '/') throw new Error('Loopback API_BASE_URL required.');
const file = process.env.LOCAL_ASSESSMENT_FIXTURE_OUTPUT ?? '/tmp/cogentia-assessment-preview.json';
if (!file.startsWith('/tmp/')) throw new Error('Private /tmp fixture file required.');
const phase = process.env.LOCAL_ASSESSMENT_CONFIRMATION_PHASE ?? 'prepare';
if (!['prepare', 'change', 'repeat', 'revert', 'refresh'].includes(phase)) throw new Error('Unknown fixture phase.');
type Account = {id: string; label: string; loginAccount: string; password: string};
const saved = JSON.parse(await readFile(file, 'utf8')) as {backendUrl: string; databaseName: string; accounts: Account[]};
if (saved.backendUrl !== origin.origin || saved.databaseName !== 'cogentia-assessment-local') throw new Error('Fixture identity mismatch.');
const admin = saved.accounts.find(account => account.id === 'admin')!;
async function api<T>(path: string, token = '', method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(`${origin.origin}/api${path}`, {method, headers: {'Content-Type':'application/json', ...(token ? {Authorization: `Bearer ${token}`} : {})}, body: body === undefined ? undefined : JSON.stringify(body), redirect:'error', signal:AbortSignal.timeout(15000)});
  if (!response.ok) throw new Error(`Fixture API failed: ${path} ${response.status}`);
  return ((await response.json()) as {data:T}).data;
}
const login = (account: Account) => api<{token:string;user:{passwordResetRequired:boolean}}>('/auth/login','','POST',{loginAccount:account.loginAccount,password:account.password});
const token = (await login(admin)).token;
if (phase === 'prepare') {
  const roleId = 'assessment_confirmation_local_hr';
  const roles = await api<Array<{id:string}>>('/roles',token);
  if (!roles.some(role => role.id === roleId)) await api('/roles',token,'POST',{id:roleId,label:'本地验收·考核人事',role:'本地验收·考核人事',code:'LOCAL_ASSESSMENT_HR',permissions:['assessment.view','assessment.viewAll','assessment.confirmation.manage'],visiblePages:['assessment.documents'],status:'启用'});
  let hr = saved.accounts.find(account => account.id === 'confirmation-hr');
  if (!hr) {
    const loginAccount = 'local-assessment-confirmation-hr';
    const users = await api<Array<{loginAccount:string}>>('/users',token);
    if (users.some(user => user.loginAccount === loginAccount)) throw new Error('Existing synthetic user has no saved credential; refusing reset.');
    const password = randomBytes(24).toString('base64url');
    await api('/users',token,'POST',{loginAccount,name:'本地验收·考核人事',roleId,initialPassword:password,status:'启用'});
    hr = {id:'confirmation-hr',label:'本地验收·考核人事',loginAccount,password};
    saved.accounts.push(hr);
    await writeFile(file,JSON.stringify(saved,null,2),{mode:0o600});
  }
  const session = await login(hr);
  if (session.user.passwordResetRequired) {
    const next = randomBytes(24).toString('base64url');
    await api('/auth/password',session.token,'POST',{currentPassword:hr.password,newPassword:next});
    hr.password = next;
    await writeFile(file,JSON.stringify(saved,null,2),{mode:0o600});
  }
}
const app = await createApp();
const db = app.locals.stagingDatabase as StagingDatabase;
let originalEnabled: boolean | undefined;
try {
  const configRow = (await db.query("SELECT config_json FROM assessment_integrations WHERE id='feishu'")).rows[0];
  const config = typeof configRow?.config_json === 'string' ? JSON.parse(configRow.config_json) : configRow?.config_json;
  if (config?.sourceUrl !== 'https://example.feishu.cn/wiki/LocalFixtureWiki' || config?.appId !== 'cli_localfixture') throw new Error('Only the established synthetic source may be changed.');
  const records = (await db.query<{data_json: AssessmentDocument | string}>('SELECT data_json FROM assessment_documents WHERE is_current ORDER BY id')).rows;
  const documents: AssessmentDocument[] = records.map((row: {data_json: AssessmentDocument | string}) => typeof row.data_json === 'string' ? JSON.parse(row.data_json) : row.data_json);
  if (!documents.length || documents.some(doc => !doc.employee.name.startsWith('本地验收·') || !['recDemoA','recDemoB'].includes(doc.personRecordId))) throw new Error('Unexpected non-synthetic source record.');
  if (phase === 'prepare' && !documents.some(doc => doc.month === '2026-08')) {
    const sample = documents.find(doc => doc.personRecordId === 'recDemoA' && doc.month === '2026-09');
    if (!sample) throw new Error('September employee A fixture required.');
    documents.push({...structuredClone(sample),month:'2026-08',summaryRecordId:'recAugA'});
  }
  const marker = '【本地验收·确认后来源变更】';
  for (const doc of documents) {
    if (doc.personRecordId !== 'recDemoA' || !['2026-08','2026-09'].includes(doc.month)) continue;
    if (phase === 'change' && !doc.items[0].note?.includes(marker)) doc.items[0].note = `${doc.items[0].note ?? ''}${marker}`;
    if (phase === 'revert') doc.items[0].note = (doc.items[0].note ?? '').replace(marker,'');
  }
  originalEnabled = config.enabled;
  // This local connector toggle enables the normal sync transaction with a synthetic loader.
  // It does not alter its revision, permissions, confirmation state, or source business rules.
  await db.query("UPDATE assessment_integrations SET config_json=jsonb_set(config_json,'{enabled}','true'::jsonb) WHERE id='feishu'");
  if (phase === 'refresh') {
    const hr = saved.accounts.find(account => account.id === 'confirmation-hr');
    if (!hr) throw new Error('Run prepare phase to provision synthetic HR first.');
    const hrSession = await login(hr);
    const hrUser = await api<{id:string;permissions:string[]}>('/auth/me',hrSession.token);
    if (!hrUser.permissions.includes('assessment.confirmation.manage')) throw new Error('Synthetic HR refresh permission missing.');
    const target = (await db.query<{id:string;data_json:string}>("SELECT id,data_json FROM assessment_documents WHERE is_current AND month='2026-08' ORDER BY id")).rows.find(row => {
      const doc = typeof row.data_json === 'string' ? JSON.parse(row.data_json) : row.data_json;
      return doc.personRecordId === 'recDemoA';
    });
    if (!target) throw new Error('Synthetic August employee A document missing.');
    const viewer = {id:hrUser.id,permissions:hrUser.permissions};
    const before = await getAssessmentDocument(db,target.id,viewer);
    if (before.archive.status !== 'archived') throw new Error('Archive V1 is required before synthetic refresh.');
    const oldHtml = (await db.query<{html:string}>('SELECT html FROM assessment_exports WHERE document_id=$1 AND version=$2',[target.id,before.archive.version])).rows[0]?.html;
    const refreshedDoc = documents.find(doc => doc.personRecordId === 'recDemoA' && doc.month === '2026-08');
    if (!oldHtml || !refreshedDoc) throw new Error('Synthetic archive snapshot missing.');
    refreshedDoc.items[0]!.note = `${refreshedDoc.items[0]!.note ?? ''}【本地验收·重新拉取】`;
    const syntheticLoader = async () => ({baseToken:'LocalFixtureBase',documents:[refreshedDoc],mappingMode:'people-table' as const,sources:[{
      id:'',personRecordId:'recDemoA',name:refreshedDoc.employee.name,employeeNo:refreshedDoc.employee.employeeNo ?? '',department:refreshedDoc.employee.department,position:refreshedDoc.employee.position,
      detailTableId:'tblDetailA',detailTableName:'本地验收·员工A',detailUrl:'https://example.feishu.cn/base/LocalFixtureBase?table=tblDetailA',status:'ready' as const,message:null,documentCount:1,identityVerified:true
    }]});
    try { await refreshAssessmentDocument(db,target.id,{expectedVersion:before.archive.contentVersion},viewer,loadConfig().integrationCredentialsKey,async()=>{throw new Error('synthetic refresh failure');}); throw new Error('Synthetic failure was not rejected.'); }
    catch (error) { if (!(error instanceof Error) || !error.message.includes('飞书拉取失败')) throw error; }
    if ((await getAssessmentDocument(db,target.id,viewer)).archive.status !== 'archived') throw new Error('Failed refresh changed archive state.');
    const result = await refreshAssessmentDocument(db,target.id,{expectedVersion:before.archive.contentVersion},viewer,loadConfig().integrationCredentialsKey,syntheticLoader);
    if (result.archive.status !== 'unarchived' || result.archives[0]?.version !== before.archive.version) throw new Error('Refresh state or history is incorrect.');
    if ((await getAssessmentDocument(db,target.id,viewer,before.archive.version!)).previewHtml !== oldHtml) throw new Error('Old archive HTML changed.');
    console.log(JSON.stringify({phase,documentId:target.id,oldVersion:before.archive.version,oldHtmlPreserved:true,newStatus:result.archive.status,syntheticOnly:true,credentialsFile:file}));
  } else {
    const result = await syncAssessments(db,loadConfig().integrationCredentialsKey,'local-archive-fixture',async () => ({baseToken:'LocalFixtureBase',documents,mappingMode:'people-table',sources:['A','B'].map(letter => ({id:'',personRecordId:`recDemo${letter}`,name:`本地验收·员工${letter}`,employeeNo:`DEMO-${letter}`,department:'本地验收组织',position:'示例岗位',detailTableId:`tblDetail${letter}`,detailTableName:`本地验收·员工${letter}`,detailUrl:`https://example.feishu.cn/base/LocalFixtureBase?table=tblDetail${letter}`,status:'ready',message:null,documentCount:documents.filter(doc => doc.personRecordId === `recDemo${letter}`).length}))}));
    console.log(JSON.stringify({phase,documentCount:result?.documentCount,syntheticOnly:true,credentialsFile:file}));
  }
} finally {
  if (originalEnabled !== undefined) await db.query("UPDATE assessment_integrations SET config_json=jsonb_set(config_json,'{enabled}',$1::jsonb) WHERE id='feishu'",[JSON.stringify(originalEnabled)]);
  await db.close();
}
