import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from './helpers/request.js';
import { createApp } from '../src/app.js';
import { openStagingDatabase } from '../src/db/connection.js';
import { createSalesApprovalService } from '../src/workflows/salesApproval/service.js';
import { encryptCredentialPayload } from '../src/workflows/integrations/credentialVault.js';
import { DEFAULT_SALES_APPROVAL_CODE } from '../src/workflows/salesApproval/contract.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';
import { definitionFixture } from './helpers/salesApprovalFixture.js';

const api = { definition: vi.fn(async()=>definitionFixture()), upload: vi.fn(async()=> 'uploaded-file'), create: vi.fn(async()=> 'approval-instance'), instance: vi.fn<(...args: string[])=>Promise<Record<string,unknown>>>(async()=>({})) };
let app: Awaited<ReturnType<typeof createApp>>, token: string;
const auth = () => ({Authorization:`Bearer ${token}`});
const base = '/api/sales-approvals';
const input = {description:'合成销售审批', paymentMethod:'salary',rows:[{platform:'合成平台',startDate:'2026-08-01',endDate:'2026-08-31',salesAmount:'1000.15',commissionAmount:'20.00'}],fileIds:[] as string[]};
async function draft(month='2026-08', salespersonUserId='U-ADMIN-01') {
  return (await request(app).post(base).set(auth()).send({month,salespersonUserId}).expect(201)).body.data;
}
async function prepared() {
  let d=await draft();
  d=(await request(app).post(`${base}/${d.id}/files?filename=details.pdf&kind=attachment&revision=${d.revision}`).set(auth()).set('Content-Type','application/octet-stream').send(Buffer.from('%PDF-1.4\nfixture')).expect(200)).body.data;
  d=(await request(app).put(`${base}/${d.id}`).set(auth()).send({revision:d.revision,input:{...input,fileIds:[d.files[0].id]}}).expect(200)).body.data;
  const p=(await request(app).post(`${base}/${d.id}/preview`).set(auth()).expect(200)).body.data;
  return {d,p};
}
async function preparedBatch() {
  let d=await draft();
  d=(await request(app).post(`${base}/${d.id}/files?filename=details.xlsx&kind=attachment&revision=${d.revision}`).set(auth()).set('Content-Type','application/octet-stream').send(Buffer.from('PK\x03\x04fixture')).expect(200)).body.data;
  d=(await request(app).post(`${base}/${d.id}/files?filename=ad.png&kind=image&revision=${d.revision}`).set(auth()).set('Content-Type','application/octet-stream').send(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a])).expect(200)).body.data;
  const batch={paymentMethod:'salary',remarks:'已核对',rows:[
    {platform:'抖音',startDate:'2026-08-01',endDate:'2026-08-31',salesAmount:'1020.10',commissionAmount:'20.00',settlement:{personName:'张三',month:'2026-08',grossAmount:'1000.10',addAmount:'30.00',deductAmount:'10.00'}},
    {platform:'小红书',startDate:'2026-09-01',endDate:'2026-09-30',salesAmount:'500.00',commissionAmount:'10.50',settlement:{personName:'李四',month:'2026-09',grossAmount:'500.00',addAmount:'0.00',deductAmount:'0.00'}}
  ],fileIds:d.files.map((file:{id:string})=>file.id)};
  d=(await request(app).put(`${base}/${d.id}`).set(auth()).send({revision:d.revision,input:batch}).expect(200)).body.data;
  const p=(await request(app).post(`${base}/${d.id}/preview`).set(auth()).expect(200)).body.data;
  return {d,p};
}
beforeAll(async()=>{
  const key=randomBytes(32);
  app=await createApp({databaseUrl:await testDatabaseUrl(),integrationCredentialsKey:key,integrationWritesEnabled:true,salesApprovalApiFactory:()=>api});
  const db=app.locals.stagingDatabase;
  await seedDefaultTestUsers(db);
  const secret=encryptCredentialPayload({appSecret:'synthetic-only-secret'},key,'feishu-assessment').encryptedPayload;
  await db.query("INSERT INTO assessment_integrations(id,config_json,secret,revision,last_status) VALUES('feishu',$1::jsonb,$2,1,'idle')",[JSON.stringify({appId:'cli_synthetic'}),secret]);
  token=(await request(app).post('/api/auth/login').send({loginAccount:'junyu',password:'Admin123321'}).expect(200)).body.data.token;
  await request(app).put('/api/integration/feishu/sales-approval').set(auth()).send({enabled:true,approvalCode:DEFAULT_SALES_APPROVAL_CODE,revision:0}).expect(200);
  for(const userId of ['U-ADMIN-01','U-SALES-01'])await request(app).put('/api/integration/feishu/sales-approval/bindings').set(auth()).send({userId,feishuUserId:`synthetic_${userId}`,feishuName:'合成映射'}).expect(200);
});
afterAll(async()=>{await app?.locals.stagingDatabase?.close();});
describe('sales approval API',()=>{
  it('saves incomplete drafts while preserving submission validation and rejecting invalid values',async()=>{
    const d=await draft();
    const incomplete={description:'本地验收草稿',paymentMethod:'',rows:[{platform:'',startDate:'2026-08-01',endDate:'',salesAmount:'',commissionAmount:''}],fileIds:[]};
    const saved=await request(app).put(`${base}/${d.id}/draft`).set(auth()).send({revision:d.revision,input:incomplete}).expect(200);
    expect(saved.body.data.input).toEqual(incomplete);
    await request(app).post(`${base}/${d.id}/preview`).set(auth()).expect(400);
    await request(app).put(`${base}/${d.id}/draft`).set(auth()).send({revision:d.revision,input:incomplete}).expect(409);
    for(const salesAmount of ['-1','NaN','1.001'])await request(app).put(`${base}/${d.id}/draft`).set(auth()).send({revision:saved.body.data.revision,input:{...incomplete,rows:[{...incomplete.rows[0],salesAmount}]}}).expect(400);
    await request(app).put(`${base}/${d.id}/draft`).send({revision:2,input:incomplete}).expect(401);
  });
  it('archives only current owned drafts, keeps files, and blocks later writes',async()=>{
    const {d}=await prepared();
    await request(app).post(`${base}/${d.id}/archive`).set(auth()).send({revision:d.revision-1}).expect(409);
    await request(app).post(`${base}/${d.id}/archive`).send({revision:d.revision}).expect(401);
    await request(app).post(`${base}/${d.id}/archive`).set(auth()).send({revision:d.revision}).expect(200);
    const list=await request(app).get(base).set(auth()).expect(200);
    expect(list.body.data.some((r:{id:string})=>r.id===d.id)).toBe(false);
    const archived=await request(app).get(`${base}/${d.id}`).set(auth()).expect(200);
    expect(archived.body.data.status).toBe('ARCHIVED');
    expect(archived.body.data.files).toHaveLength(d.files.length);
    await request(app).post(`${base}/${d.id}/archive`).set(auth()).send({revision:archived.body.data.revision}).expect(409);
    await request(app).put(`${base}/${d.id}/draft`).set(auth()).send({revision:archived.body.data.revision,input:d.input}).expect(409);
    const submitted=await prepared();
    await app.locals.stagingDatabase.query("UPDATE sales_approval_drafts SET status='PENDING',instance_code='archive-test-submitted' WHERE id=$1",[submitted.d.id]);
    await request(app).post(`${base}/${submitted.d.id}/archive`).set(auth()).send({revision:submitted.d.revision}).expect(409);
  });
  it('rejects a predicted revision when another save changes the months before archival',async()=>{
    const d=await draft('2028-01');
    const db=app.locals.stagingDatabase;
    const concurrentDb=openStagingDatabase(db.databaseUrl);
    const concurrentService=createSalesApprovalService(concurrentDb,randomBytes(32));
    const originalQuery=db.query.bind(db);
    let interleaved=false;
    const spy=vi.spyOn(db,'query').mockImplementation(async(...args:unknown[])=>{
      const [text,values]=args as [string,readonly unknown[]|undefined];
      const result=await originalQuery(text,values);
      if(!interleaved&&db.database.isTransaction&&text.startsWith('SELECT * FROM sales_approval_drafts')&&!text.includes('FOR UPDATE')&&values?.[0]===d.id){
        interleaved=true;
        const input={description:'并发扩展月份',paymentMethod:'',rows:[{platform:'',startDate:'2028-02-01',endDate:'2028-02-29',salesAmount:'',commissionAmount:''}],fileIds:[]};
        await concurrentService.saveDraft(d.id,'U-ADMIN-01',{revision:d.revision,input});
        await concurrentDb.query("INSERT INTO month_close_batches(id,settlement_month,locked,status,diff_json,data_json) VALUES('SA-ARCHIVE-RACE','2028-02',1,'已锁账','{}','{}')");
      }
      return result;
    });
    try{
      await request(app).post(`${base}/${d.id}/archive`).set(auth()).send({revision:d.revision+1}).expect(409);
      expect(interleaved).toBe(true);
      const stored=await request(app).get(`${base}/${d.id}`).set(auth()).expect(200);
      expect(stored.body.data.status).toBe('DRAFT');
      expect(stored.body.data.revision).toBe(d.revision+1);
    }finally{spy.mockRestore();await concurrentDb.close();await db.query("UPDATE month_close_batches SET locked=0 WHERE id='SA-ARCHIVE-RACE'");}
  });
  it('rejects another owner and enforces submit and amount permissions for draft writes',async()=>{
    const db=app.locals.stagingDatabase;
    const foreign=randomUUID();
    await db.query('INSERT INTO sales_approval_drafts(id,owner_id,salesperson_user_id,source_month) VALUES($1,$2,$2,$3)',[foreign,'U-SALES-01','2026-08']);
    await request(app).post(`${base}/${foreign}/archive`).set(auth()).send({revision:1}).expect(404);
    const d=await draft();
    const permissions=JSON.parse((await db.query("SELECT permissions_json FROM roles WHERE id='system_admin'")).rows[0].permissions_json);
    try{for(const permission of ['salesApproval.submit','salesApproval.amount.field.view']){
      await db.query("UPDATE roles SET permissions_json=$1::jsonb WHERE id='system_admin'",[JSON.stringify(permissions.filter((p:string)=>p!==permission))]);
      await request(app).post(`${base}/${d.id}/archive`).set(auth()).send({revision:d.revision}).expect(403);
      await request(app).put(`${base}/${d.id}/draft`).set(auth()).send({revision:d.revision,input:{description:'',paymentMethod:'',rows:[],fileIds:[]}}).expect(403);
    }}finally{await db.query("UPDATE roles SET permissions_json=$1::jsonb WHERE id='system_admin'",[JSON.stringify(permissions)]);}
  });
  it('protects authentication, identities and draft ownership',async()=>{
    await request(app).get(base).expect(401);
    const other=await request(app).post(base).set(auth()).send({month:'2026-08',salespersonUserId:'nonexistent'}).expect(403);
    expect(other.body.error.code).toBe('SELF_APPLICANT_REQUIRED');
    await request(app).get(`${base}/not-a-uuid`).set(auth()).expect(404);
    const d=await draft();
    await request(app).put(`${base}/${d.id}`).set(auth()).send({revision:1,input:{...input,userId:'override'}}).expect(400);
  });
  it('submits native form with the mapped identity once, persists receipt and excludes bytes',async()=>{
    const {d,p}=await prepared();
    expect(d.files[0]).not.toHaveProperty('content');
    const before=api.create.mock.calls.length;
    const replies=await Promise.all([1,2].map(()=>request(app).post(`${base}/${d.id}/submit`).set(auth()).send({revision:d.revision,token:p.token})));
    expect(replies.map(r=>r.status).sort()).toEqual([200,409]);
    expect(api.create.mock.calls.length-before).toBe(1);
    expect(api.create).toHaveBeenLastCalledWith('synthetic_U-ADMIN-01',d.id,expect.arrayContaining([expect.objectContaining({type:'attachmentV2',value:['uploaded-file']})]));
    const again=await request(app).post(`${base}/${d.id}/submit`).set(auth()).send({revision:d.revision,token:p.token}).expect(200);
    expect(again.body.data.instanceCode).toBe('approval-instance');
    expect(api.create.mock.calls.length-before).toBe(1);
  });
  it('submits all people and uploaded files in one Feishu instance',async()=>{
    const {d,p}=await preparedBatch();
    expect(d.input.description).toContain('计提成销售额合计：1520.10');
    const before=api.create.mock.calls.length;
    await request(app).post(`${base}/${d.id}/submit`).set(auth()).send({revision:d.revision,token:p.token}).expect(200);
    expect(api.create.mock.calls.length-before).toBe(1);
    const calls=api.create.mock.calls as unknown as Array<[string,string,Array<{id:string;value:unknown}>]>;
    const form=calls[calls.length-1]![2];
    expect(form.find(field=>field.id==='description')?.value).toContain('姓名：张三');
    expect(form.find(field=>field.id==='description')?.value).toContain('姓名：李四');
    expect(form.find(field=>field.id==='details')?.value).toEqual(expect.arrayContaining([expect.arrayContaining([expect.objectContaining({id:'platform',value:'张三 · 抖音'})]),expect.arrayContaining([expect.objectContaining({id:'platform',value:'李四 · 小红书'})]) ]));
    expect(form.find(field=>field.id==='image')?.value).toEqual(['uploaded-file']);
  });
  it('downloads only files belonging to the current draft as attachments',async()=>{
    const {d}=await prepared();
    const fileId=d.files[0].id;
    const reply=await request(app).get(`${base}/${d.id}/files/${fileId}`).set(auth()).expect(200);
    expect(reply.headers['content-disposition']).toContain('attachment;');
    expect(reply.headers['x-content-type-options']).toBe('nosniff');
    expect(reply.headers['content-type']).toContain('application/pdf');
    expect(reply.body.toString()).toContain('%PDF-1.4');
    const another=await draft();
    await request(app).get(`${base}/${another.id}/files/${fileId}`).set(auth()).expect(404);
    await request(app).get(`${base}/${d.id}/files/${fileId}`).expect(401);
  });
  it('rejects a preview after a binding change before any external write',async()=>{
    const {d,p}=await prepared();
    await request(app).put('/api/integration/feishu/sales-approval/bindings').set(auth()).send({userId:'U-ADMIN-01',feishuUserId:'synthetic_U-ADMIN-01',feishuName:'新映射姓名'}).expect(200);
    const before=api.upload.mock.calls.length;
    await request(app).post(`${base}/${d.id}/submit`).set(auth()).send({revision:d.revision,token:p.token}).expect(409);
    expect(api.upload.mock.calls.length).toBe(before);
  });
  it('keeps uncertain create outcomes blocked instead of retrying',async()=>{
    const {d,p}=await prepared();api.create.mockRejectedValueOnce(new Error('network after send'));
    const result=await request(app).post(`${base}/${d.id}/submit`).set(auth()).send({revision:d.revision,token:p.token}).expect(200);
    expect(result.body.data.status).toBe('UNKNOWN');
    const before=api.create.mock.calls.length;
    await request(app).post(`${base}/${d.id}/submit`).set(auth()).send({revision:d.revision,token:p.token}).expect(409);
    expect(api.create.mock.calls.length).toBe(before);
    api.instance.mockResolvedValueOnce({uuid:d.id,instance_code:'recovered-instance',approval_code:DEFAULT_SALES_APPROVAL_CODE,user_id:'synthetic_U-ADMIN-01',status:'PENDING'});
    const recovered=await request(app).post(`${base}/${d.id}/refresh`).set(auth()).expect(200);
    expect(api.instance).toHaveBeenLastCalledWith(d.id);
    expect(recovered.body.data.instanceCode).toBe('recovered-instance');
    expect(api.create.mock.calls.length).toBe(before);
  });
  it('requires a self applicant and preserves old delegated drafts as read-only records',async()=>{
    const rejected=await request(app).post(base).set(auth()).send({month:'2026-08',salespersonUserId:'U-SALES-01'}).expect(403);
    expect(rejected.body.error.code).toBe('SELF_APPLICANT_REQUIRED');
    const d=await draft();
    const db=app.locals.stagingDatabase;
    await db.query("UPDATE sales_approval_drafts SET salesperson_user_id='U-SALES-01' WHERE id=$1",[d.id]);
    await request(app).get(`${base}/${d.id}`).set(auth()).expect(200);
    await request(app).post(`${base}/${d.id}/archive`).set(auth()).send({revision:d.revision}).expect(409);
    const preview=await request(app).post(`${base}/${d.id}/preview`).set(auth()).expect(409);
    expect(preview.body.error.code).toBe('SELF_APPLICANT_REQUIRED');
    const submit=await request(app).post(`${base}/${d.id}/submit`).set(auth()).send({revision:d.revision,token:'018f046f-a790-4d9c-8068-93e20e472a3e'}).expect(409);
    expect(submit.body.error.code).toBe('SELF_APPLICANT_REQUIRED');
    const permissions=(await db.query("SELECT permissions_json FROM roles WHERE id='system_admin'")).rows[0].permissions_json;
    const parsed=typeof permissions==='string'?JSON.parse(permissions):permissions;
    try {
      await db.query("UPDATE roles SET permissions_json=$1::jsonb WHERE id='system_admin'",[JSON.stringify(parsed.filter((p:string)=>p!=='salesApproval.submitForOthers'))]);
      await request(app).get(`${base}/${d.id}`).set(auth()).expect(403);
      await request(app).post(`${base}/${d.id}/preview`).set(auth()).expect(403);
    } finally { await db.query("UPDATE roles SET permissions_json=$1::jsonb WHERE id='system_admin'",[JSON.stringify(parsed)]); }
  });
  it('submits normally with a historical locked month before the external create',async()=>{
    const {d,p}=await prepared();
    const db=app.locals.stagingDatabase;
    api.upload.mockImplementationOnce(async()=>{await db.query("INSERT INTO month_close_batches(id,settlement_month,locked,status,diff_json,data_json) VALUES('SA-FINAL-LOCK','2026-08',1,'已锁账','{}','{}')");return 'uploaded-file';});
    const count=api.create.mock.calls.length;
    api.create.mockResolvedValueOnce('historical-month-approval-instance');
    try {
      await request(app).post(`${base}/${d.id}/submit`).set(auth()).send({revision:d.revision,token:p.token}).expect(200);
      const result=await request(app).get(`${base}/${d.id}`).set(auth()).expect(200);
      expect(result.body.data.status).toBe('PENDING');
      expect(api.create.mock.calls.length).toBe(count+1);
    } finally {await db.query("UPDATE month_close_batches SET locked=0 WHERE id='SA-FINAL-LOCK'");}
  });
  it('does not overwrite a terminal receipt recovered while create is returning',async()=>{
    const {d,p}=await prepared();
    let release!:()=>void, entered!:()=>void;
    const started=new Promise<void>(resolve=>{entered=resolve;});
    const wait=new Promise<void>(resolve=>{release=resolve;});
    api.create.mockImplementationOnce(async()=>{entered();await wait;return 'concurrent-terminal';});
    const pending=request(app).post(`${base}/${d.id}/submit`).set(auth()).send({revision:d.revision,token:p.token}).then(r=>r);
    await started;
    try {
      api.instance.mockResolvedValueOnce({uuid:d.id,instance_code:'concurrent-terminal',approval_code:DEFAULT_SALES_APPROVAL_CODE,user_id:'synthetic_U-ADMIN-01',status:'APPROVED'});
      const refreshed=await request(app).post(`${base}/${d.id}/refresh`).set(auth()).expect(200);
      expect(refreshed.body.data.status).toBe('APPROVED');
    } finally { release(); }
    const result=await pending;expect(result.status).toBe(200);expect(result.body.data.status).toBe('APPROVED');
  });
  it('allows draft creation, attachment, editing and archival in a historical month',async()=>{
    let d=await draft('2026-07');
    await app.locals.stagingDatabase.query("INSERT INTO month_close_batches(id,settlement_month,locked,status,diff_json,data_json) VALUES('SA-LOCK','2026-07',1,'已锁账','{}','{}')");
    d=(await request(app).post(`${base}/${d.id}/files?filename=details.pdf&kind=attachment&revision=${d.revision}`).set(auth()).set('Content-Type','application/octet-stream').send(Buffer.from('%PDF-1.4')).expect(200)).body.data;
    await request(app).post(base).set(auth()).send({month:'2026-07',salespersonUserId:'U-ADMIN-01'}).expect(201);
    d=(await request(app).put(`${base}/${d.id}/draft`).set(auth()).send({revision:d.revision,input:{description:'',paymentMethod:'',rows:[],fileIds:[]}}).expect(200)).body.data;
    await request(app).post(`${base}/${d.id}/archive`).set(auth()).send({revision:d.revision}).expect(200);
  });
  it('saves a batch with a historical settlement month',async()=>{
    let d=await draft('2026-08');
    d=(await request(app).post(`${base}/${d.id}/files?filename=details.pdf&kind=attachment&revision=${d.revision}`).set(auth()).set('Content-Type','application/octet-stream').send(Buffer.from('%PDF-1.4\nfixture')).expect(200)).body.data;
    const db=app.locals.stagingDatabase;
    await db.query("INSERT INTO month_close_batches(id,settlement_month,locked,status,diff_json,data_json) VALUES('SA-SETTLEMENT-LOCK','2026-09',1,'已锁账','{}','{}')");
    try {
      await request(app).put(`${base}/${d.id}`).set(auth()).send({revision:d.revision,input:{paymentMethod:'salary',fileIds:[d.files[0].id],rows:[{platform:'抖音',startDate:'2026-08-01',endDate:'2026-08-31',salesAmount:'100.00',commissionAmount:'2.00',settlement:{personName:'张三',month:'2026-09',grossAmount:'100.00',addAmount:'0.00',deductAmount:'0.00'}}]}}).expect(200);
    } finally { await db.query("UPDATE month_close_batches SET locked=0 WHERE id='SA-SETTLEMENT-LOCK'"); }
  });
});
