import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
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
  it('protects authentication, identities and draft ownership',async()=>{
    await request(app).get(base).expect(401);
    await request(app).post(base).set(auth()).send({month:'2026-08',salespersonUserId:'nonexistent'}).expect(409);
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
  it('rejects disabled people and a revoked submit-for-others permission',async()=>{
    const d=await draft('2026-08','U-SALES-01');
    const db=app.locals.stagingDatabase;
    await db.query("UPDATE users SET status='停用' WHERE id='U-SALES-01'");
    await request(app).post(base).set(auth()).send({month:'2026-08',salespersonUserId:'U-SALES-01'}).expect(409);
    await db.query("UPDATE users SET status='启用' WHERE id='U-SALES-01'");
    const permissions=(await db.query("SELECT permissions_json FROM roles WHERE id='system_admin'")).rows[0].permissions_json;
    const parsed=typeof permissions==='string'?JSON.parse(permissions):permissions;
    try {
      await db.query("UPDATE roles SET permissions_json=$1::jsonb WHERE id='system_admin'",[JSON.stringify(parsed.filter((p:string)=>p!=='salesApproval.submitForOthers'))]);
      await request(app).get(`${base}/${d.id}`).set(auth()).expect(403);
      await request(app).post(`${base}/${d.id}/preview`).set(auth()).expect(403);
    } finally { await db.query("UPDATE roles SET permissions_json=$1::jsonb WHERE id='system_admin'",[JSON.stringify(parsed)]); }
  });
  it('keeps a draft editable if month locking wins before the external create',async()=>{
    const {d,p}=await prepared();
    const db=app.locals.stagingDatabase;
    api.upload.mockImplementationOnce(async()=>{await db.query("INSERT INTO month_close_batches(id,settlement_month,locked,status,diff_json,data_json) VALUES('SA-FINAL-LOCK','2026-08',1,'已锁账','{}','{}')");return 'uploaded-file';});
    const count=api.create.mock.calls.length;
    try {
      await request(app).post(`${base}/${d.id}/submit`).set(auth()).send({revision:d.revision,token:p.token}).expect(409);
      const result=await request(app).get(`${base}/${d.id}`).set(auth()).expect(200);
      expect(result.body.data.status).toBe('DRAFT');
      expect(api.create.mock.calls.length).toBe(count);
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
  it('checks the source month when uploading and creating',async()=>{
    const d=await draft('2026-07');
    await app.locals.stagingDatabase.query("INSERT INTO month_close_batches(id,settlement_month,locked,status,diff_json,data_json) VALUES('SA-LOCK','2026-07',1,'已锁账','{}','{}')");
    await request(app).post(`${base}/${d.id}/files?filename=details.pdf&kind=attachment&revision=1`).set(auth()).set('Content-Type','application/octet-stream').send(Buffer.from('%PDF-1.4')).expect(409);
    await request(app).post(base).set(auth()).send({month:'2026-07',salespersonUserId:'U-ADMIN-01'}).expect(409);
  });
});
