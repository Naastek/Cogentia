import { randomBytes } from 'node:crypto';
import { writeFile, readFile } from 'node:fs/promises';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { bootstrapInitialAdmin } from '../src/db/bootstrapAdmin.js';
import { syncAssessments } from '../src/workflows/assessment/service.js';
import { normalizeAssessmentDocuments, pullAssessmentSource, type AssessmentSourceTable, type FeishuAssessmentSourceConfig } from '../src/workflows/assessment/sourceMapping.js';
import type { FeishuClient } from '../src/workflows/assessment/feishuClient.js';

if (process.env.CONFIRM_LOCAL_ASSESSMENT_FIXTURE !== 'YES' || process.env.NODE_ENV !== 'development' || process.env.COMPOSE_PROJECT_NAME !== 'cogentia-local' || process.env.PGDATABASE !== 'cogentia-assessment-local' || process.env.PGHOST !== '127.0.0.1' || process.env.DATABASE_URL) throw new Error('Refusing non-local or unconfirmed assessment fixture.');
const origin = new URL(process.env.API_BASE_URL ?? '');
if (origin.protocol !== 'http:' || origin.hostname !== '127.0.0.1' || !origin.port || origin.username || origin.password || origin.pathname !== '/') throw new Error('Loopback API_BASE_URL required.');
const out = process.env.LOCAL_ASSESSMENT_FIXTURE_OUTPUT ?? '/tmp/cogentia-assessment-preview.json';
if (!out.startsWith('/tmp/')) throw new Error('Private output must be in /tmp.');
const app = await createApp();
const db = app.locals.stagingDatabase;
try {
  let previousAccounts: Array<{id:string;label:string;loginAccount:string;password:string}> = [];
  let password = randomBytes(20).toString('base64url');
  const account = 'local-assessment-admin';
  const count = (await db.query('SELECT COUNT(*) AS n FROM users')).rows[0].n;
  if (Number(count) === 0) await bootstrapInitialAdmin(db,{loginAccount:account,name:'本地验收·考核管理员',initialPassword:password,roleId:'system_admin'});
  else {
    const existing = JSON.parse(await readFile(out,'utf8'));
    password = existing.accounts[0].password;
    previousAccounts = existing.accounts;
  }
  let token = '';
  const api = async (path: string, method = 'GET', body?: unknown) => {
    const res = await fetch(`${origin.origin}/api${path}`,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{})},body:body === undefined ? undefined : JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(15000)});
    const json = await res.json() as {data: Record<string,unknown>;error?:unknown};
    if (!res.ok) throw new Error(`Fixture request failed: ${path} ${res.status}`);
    return json.data;
  };
  let session=await api('/auth/login','POST',{loginAccount:account,password});token=String(session.token);
  if ((session.user as {passwordResetRequired:boolean}).passwordResetRequired) {
    const next=randomBytes(20).toString('base64url'); await api('/auth/password','POST',{currentPassword:password,newPassword:next});password=next;
    session=await api('/auth/login','POST',{loginAccount:account,password});token=String(session.token);
  }
  const paginationFixture = process.env.LOCAL_ASSESSMENT_PAGINATION_FIXTURE === 'YES';
  const peopleLinkFixture = process.env.LOCAL_ASSESSMENT_PEOPLE_LINK_FIXTURE === 'YES';
  const recordDiagnosticFixture = process.env.LOCAL_ASSESSMENT_RECORD_DIAGNOSTIC_FIXTURE === 'YES';
  if (recordDiagnosticFixture && !peopleLinkFixture) throw new Error('Record diagnostics require the people-link fixture.');
  const fixtureMonths = paginationFixture ? ['09','10','11'] : ['09','10'];
  const config: FeishuAssessmentSourceConfig = {sourceUrl:'https://example.feishu.cn/wiki/LocalFixtureWiki',peopleTableId:'tblPeople',summaryTableId:'tblSummary',periodTableId:'tblPeriod',bindings:['A','B'].map((letter) => ({
    personRecordId:`recDemo${letter}`,detailTableId:`tblDetail${letter}`,
    summaryRecordIds:fixtureMonths.map((month) => `rec${month === '09' ? 'Sep' : month === '10' ? 'Oct' : 'Nov'}${letter}`),
    periodRecordIds:fixtureMonths.map((month) => `recPeriod${letter}${month}`)
  }))};
  const current=await api('/integration/feishu');
  await api('/integration/feishu','PUT',{...config,expectedRevision:current.revision,enabled:true,appId:'cli_localfixture',appSecret:'SYNTHETIC_LOCAL_FIXTURE_ONLY'});
  function table(tableId:string,records:AssessmentSourceTable['records']):AssessmentSourceTable {return {tableId,records,fields:[...new Set(records.flatMap(r=>Object.keys(r.fields)))].map((field_name,i)=>({field_id:`fld${i}`,field_name,type:1}))};}
  const fixtureMonth = (month:string) => `2026-${month}`;
  const longRule = `【分页规则开始】${'逐项核验本地验收分页时规则文本在纸张高度内续行，完整保留目标、口径与评分依据。'.repeat(55)}【分页规则结束】`;
  const longNote = `【分页注释开始】${'本地验收分页注释用于核验超长内容跨页后仍完整呈现，且不会遮挡页眉、表头、页脚与签字区域。'.repeat(120)}【分页注释结束】`;
  const summaryMonthName = (month:string) => month === '09' ? 'Sep' : month === '10' ? 'Oct' : 'Nov';
  const detailRecords = (letter:string,month:string) => {
    if (paginationFixture && month === '11') {
      const businessCount = letter === 'A' ? 30 : 1;
      const businessWeight = letter === 'A' ? .02 : .5;
      const abilityWeight = letter === 'A' ? .08 : .1;
      return Array.from({length:businessCount + 5},(_,i)=>{
        const business=i<businessCount;
        const weight=business?businessWeight:abilityWeight;
        return {record_id:`rec${letter}${month}${i}`,fields:{员工编号:`DEMO-${letter}`,月份:fixtureMonth(month),评价维度:business?'业务考核':'能力与态度',考核项目:`本地验收·11月${business?'业务目标':'能力项目'}${business?i+1:i-businessCount+1}`,目标与评分规则:business&&i===0?longRule:(business?'完成当月约定任务，按来源记录的完成情况评价。':'依据当月工作事实评价，并记录具体反馈。'),满分:100,权重:weight,考核目标:business?100:null,考核结果:business?100:null,数据类计算结果:business?1:null,主管评分:business?null:100,总评价分:100,加权得分:100*weight,评分注释:business&&i===0?longNote:null}};
      });
    }
    return Array.from({length:10},(_,i)=>({record_id:`rec${letter}${month}${i}`,fields:{月份:fixtureMonth(month),评价维度:i<5?'业务考核':'能力与态度',考核项目:`本地验收·${i<5?'业务目标':'能力项目'}${i%5+1}`,目标与评分规则:i<5?'完成当月约定任务，按来源记录的完成情况评价。':'依据当月工作事实评价，并记录具体反馈。',满分:120,权重:.1,考核目标:i<5?100:null,考核结果:i<5&&month==='09'?100:null,数据类计算结果:i<5&&month==='09'?1:null,主管评分:i>=5&&month==='09'?100:null,总评价分:month==='09'?100:null,加权得分:month==='09'?10:null,评分注释:i===0?'本地验收合成数据，不代表真实员工考核。':null}}));
  };
  const tables:AssessmentSourceTable[]=[
    table('tblPeople',['A','B'].map(letter=>({record_id:`recDemo${letter}`,fields:{姓名:`本地验收·员工${letter}`,员工编号:`DEMO-${letter}`,部门:'本地验收组织',岗位:'示例岗位'}}))),
    table('tblSummary',['A','B'].flatMap(letter=>fixtureMonths.map(month=>{const complete=month==='09'||(paginationFixture&&month==='11');const count=month==='11'?(letter==='A'?35:6):10;return {record_id:`rec${summaryMonthName(month)}${letter}`,fields:{员工编号:`DEMO-${letter}`,月份:fixtureMonth(month),最终加权分数:complete?100:null,权重合计:1,考核项目数:count,已评分项目数:complete?count:null}}}))),
    table('tblPeriod',['A','B'].flatMap(letter=>fixtureMonths.map(month=>({record_id:`recPeriod${letter}${month}`,fields:{员工编号:`DEMO-${letter}`,考核月份:fixtureMonth(month),业务得分:month==='09'?50:paginationFixture&&month==='11'?(letter==='A'?60:50):null,能力态度得分:month==='09'?50:paginationFixture&&month==='11'?(letter==='A'?40:50):null,权重合计:1}}))))
  ];
  for(const letter of ['A','B']) tables.push(table(`tblDetail${letter}`,fixtureMonths.flatMap(month=>detailRecords(letter,month))));
  if (process.env.LOCAL_ASSESSMENT_MULTILINE_NAME_FIXTURE === 'YES') {
    for (const sourceTable of tables.filter(source => source.tableId.startsWith('tblDetail'))) {
      for (const record of sourceTable.records) {
        if (record.record_id.endsWith('090')) record.fields['考核项目'] = '本地验收·新项目设计与方案研究\n可利用示例研发与工厂资源；';
        if (record.record_id.endsWith('095')) record.fields['考核项目'] = '本地验收·岗位知识\n结合示例任务评价';
        if (record.record_id.endsWith('110')) record.fields['考核项目'] = '【长名称开始】\n' + '同一记录保留换行与完整说明😀。\n'.repeat(100) + '【长名称结束】';
      }
    }
  }
  if (process.env.LOCAL_ASSESSMENT_MISSING_NUMBER_FIXTURE === 'YES') {
    for (const sourceTable of tables) {
      for (const record of sourceTable.records) {
        if (record.fields['员工编号'] !== 'DEMO-B') continue;
        record.fields['员工编号'] = '';
        if (sourceTable.tableId === 'tblSummary' || sourceTable.tableId === 'tblPeriod') {
          record.fields['人员'] = [{ record_id: 'recDemoB' }];
        }
      }
      sourceTable.fields = table(sourceTable.tableId, sourceTable.records).fields;
    }
  }
  if (process.env.LOCAL_ASSESSMENT_CURRENT_FIELDS_FIXTURE === 'YES') {
    for (const sourceTable of tables.filter(source => source.tableId.startsWith('tblDetail'))) {
      for (const record of sourceTable.records) {
        for (const field of ['考核目标', '考核结果']) {
          record.fields[`${field}（数值）`] = record.fields[field];
          delete record.fields[field];
        }
        record.fields['结果产出'] = '本地验收·被考核人填写：已提交项目说明与成果清单。';
      }
      sourceTable.fields = table(sourceTable.tableId, sourceTable.records).fields;
    }
  }
  if (process.env.LOCAL_ASSESSMENT_UNLINKED_SUMMARY_FIXTURE === 'YES') {
    // Verify that an explicit summary mapping needs no duplicate employee confirmation.
    const summary = tables.find(source => source.tableId === 'tblSummary')!;
    const unlinked = summary.records.find(record => record.record_id === 'recOctA')!;
    delete unlinked.fields['员工编号'];
    delete unlinked.fields['人员'];
    summary.fields = table(summary.tableId, summary.records).fields;
  }
  if (peopleLinkFixture) {
    const people = tables.find(source => source.tableId === 'tblPeople')!;
    for (const record of people.records) {
      const letter = record.record_id.slice(-1);
      record.fields['绩效明细表'] = `[本地验收·员工${letter}](https://example.feishu.cn/base/LocalFixtureBase?table=tblDetail${letter})`;
    }
    people.records.push({ record_id: 'recDemoC', fields: {
      姓名: '本地验收·员工C', 员工编号: 'DEMO-C', 部门: '本地验收组织', 岗位: '示例岗位',
      绩效明细表: 'https://example.feishu.cn/base/LocalFixtureBase?table=tblDetailC'
    } });
    people.fields = table(people.tableId, people.records).fields;
    for (const sourceTable of tables) {
      if (!['tblSummary', 'tblPeriod', 'tblDetailA', 'tblDetailB'].includes(sourceTable.tableId)) continue;
      for (const record of sourceTable.records) {
        const letter = sourceTable.tableId.startsWith('tblDetail') ? sourceTable.tableId.slice(-1)
          : sourceTable.tableId === 'tblPeriod' ? record.record_id.match(/^recPeriod([AB])/)?.[1]
          : record.record_id.slice(-1);
        if (!letter) throw new Error('Unexpected synthetic source record identity.');
        record.fields['人员'] = [{ record_id: `recDemo${letter}` }];
      }
      sourceTable.fields = table(sourceTable.tableId, sourceTable.records).fields;
    }
    const summary = tables.find(source => source.tableId === 'tblSummary')!;
    summary.records.push({ record_id: 'recSepC', fields: {
      员工编号: 'DEMO-C', 月份: '2026-09', 最终加权分数: 100, 权重合计: 1,
      考核项目数: 1, 已评分项目数: 1, 人员: [{ record_id: 'recDemoC' }]
    } });
    summary.fields = table(summary.tableId, summary.records).fields;
    const period = tables.find(source => source.tableId === 'tblPeriod')!;
    period.records.push({ record_id: 'recPeriodC09', fields: {
      员工编号: 'DEMO-C', 考核月份: '2026-09', 业务得分: 100, 能力态度得分: 0,
      权重合计: 1, 人员: [{ record_id: 'recDemoC' }]
    } });
    period.fields = table(period.tableId, period.records).fields;
    tables.push(table('tblDetailC', [{ record_id: 'recC090', fields: {
      月份: '2026-09', 评价维度: '业务考核', 考核项目: '本地验收·示例项目',
      目标与评分规则: '合成来源身份冲突，用于核验隔离与诊断。', 满分: 100, 权重: 1,
      考核目标: 100, 考核结果: 100, 数据类计算结果: 1, 主管评分: null, 评分注释: null,
      总评价分: 100, 加权得分: 100, 姓名: '本地验收·员工B',
      人员: [{ record_id: 'recDemoC' }]
    } }]));
    if (recordDiagnosticFixture) {
      const detail = tables.find(source => source.tableId === 'tblDetailC')!;
      Object.assign(detail.records[0]!.fields, { 姓名: '本地验收·员工C', 记录: '本地验收-202609-001', 考核项目: null, 权重: null });
      detail.fields = table(detail.tableId, detail.records).fields;
    }
  }
  if (process.env.LOCAL_ASSESSMENT_OPTIONAL_TABLES_FIXTURE === 'YES') {
    if (!peopleLinkFixture) throw new Error('Optional-table fixture requires people-table mapping.');
    const summary = tables.find(source => source.tableId === 'tblSummary')!;
    summary.records = summary.records.filter(record => !['recSepA', 'recOctA', 'recOctB'].includes(record.record_id));
    const period = tables.find(source => source.tableId === 'tblPeriod')!;
    period.records = period.records.filter(record => !['recPeriodA10', 'recPeriodB10'].includes(record.record_id));
    const detailA = tables.find(source => source.tableId === 'tblDetailA')!;
    for (const record of detailA.records.filter(record => record.fields['月份'] === '2026-09')) {
      record.fields['总评价分'] = 66.66;
      record.fields['加权得分'] = 6.7;
    }
    const detailB = tables.find(source => source.tableId === 'tblDetailB')!;
    detailB.records.push({ record_id: 'recInvalidNovember', fields: { ...detailB.records[0]!.fields, 月份: '2026-11', 权重: 'invalid' } });
  }
  const syntheticClient: FeishuClient = {
    resolveWikiToken: async () => ({ objToken: 'LocalFixtureBase', objType: 'bitable', nodeToken: 'LocalFixtureWiki' }),
    listTables: async () => tables.map(source => ({ table_id: source.tableId, name: source.tableId })),
    listFields: async (_appToken, tableId) => tables.find(source => source.tableId === tableId)!.fields,
    listRecords: async (_appToken, tableId) => tables.find(source => source.tableId === tableId)!.records
  };
  await syncAssessments(db,loadConfig().integrationCredentialsKey,'local-fixture',async()=>{
    if (peopleLinkFixture) return pullAssessmentSource(syntheticClient, config);
    const documents=normalizeAssessmentDocuments({config,tables});
    if(process.env.LOCAL_ASSESSMENT_LEGACY_OWNERSHIP_FIXTURE==='YES') {
      const legacy=documents.find(doc=>doc.personRecordId==='recDemoA'&&doc.month==='2026-10')!;
      delete legacy.summaryRecordId;
      legacy.issues.push('月度汇总缺少人员关联或员工编号，不能正式归档');
      legacy.readyToArchive=false;
    }
    return {baseToken:'LocalFixtureBase',documents};
  });
  const sourceStatus = peopleLinkFixture ? await api('/assessment/source-status') : null;
  // Stop automatic network requests for this explicitly synthetic example; preserve the successful snapshot.
  await db.query("UPDATE assessment_integrations SET config_json=jsonb_set(config_json,'{enabled}','false'::jsonb),last_message='本地验收合成数据，尚未连接真实飞书。' WHERE id='feishu'");
  await writeFile(out,JSON.stringify({backendUrl:origin.origin,databaseName:'cogentia-assessment-local',accounts:[{id:'admin',label:'本地验收·考核管理员',loginAccount:account,password},...previousAccounts.filter(a=>a.id!=='admin')],...(sourceStatus ? { syntheticSourceSummary: {
    mappingMode: sourceStatus.mappingMode, lastSyncStatus: sourceStatus.lastSyncStatus,
    sources: (sourceStatus.sources as Array<{personRecordId:string;status:string;documentCount:number;message:string|null}>).map(source => ({personRecordId:source.personRecordId,status:source.status,documentCount:source.documentCount,message:source.message}))
  }} : {})},null,2),{mode:0o600});
  console.log(`Local assessment fixture ready: ${peopleLinkFixture ? `3 synthetic source people (2 valid, 1 ${recordDiagnosticFixture ? 'missing weight' : 'identity conflict'})` : '2 synthetic employees'}, ${fixtureMonths.length} months${paginationFixture ? ' (including pagination cases)' : ''}; credentials saved privately.`);
} finally {await db.close();}
