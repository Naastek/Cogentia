import express, { type Express, type Request, type RequestHandler, type Response } from 'express';
import { requirePermission } from '../middleware/rbac.js';
import type { StagingDatabase } from '../db/connection.js';
import { sendData, sendError } from '../types.js';
import { createSalesApprovalService, type SalesApprovalApiFactory } from '../workflows/salesApproval/service.js';
import { SalesApprovalError } from '../workflows/salesApproval/contract.js';
import { WorkflowError } from '../workflows/trialWorkflows.js';

export function registerSalesApprovalRoutes(app: Express, db: StagingDatabase | undefined, key: Uint8Array, writesEnabled: boolean, factory?: SalesApprovalApiFactory) {
  const service = db ? createSalesApprovalService(db,key,factory) : undefined;
  const user = (response: Response) => String(response.locals.user.id);
  const canSubmitForOthers = (r: Response) => r.locals.user.permissions.includes('salesApproval.submitForOthers');
  const handler = (work: (q: Request,r: Response,s: NonNullable<typeof service>) => Promise<unknown>): RequestHandler => (q,r,next) => {
    if (!service) { sendError(r,503,'DATABASE_UNAVAILABLE','审批数据服务暂不可用。'); return; }
    void work(q,r,service).catch(error => {
      if (error instanceof SalesApprovalError) sendError(r,error.status,error.code,error.message);
      else if (error instanceof WorkflowError) sendError(r,error.statusCode,error.code,error.publicMessage);
      else next(error);
    });
  };
  const enabled: RequestHandler = (_q,r,next) => { if (!writesEnabled) { sendError(r,503,'INTEGRATION_WRITES_DISABLED','当前环境未开放飞书审批，请联系管理员。'); return; } next(); };
  const read = [requirePermission('salesApproval.view')];
  const amounts = [...read,requirePermission('salesApproval.amount.field.view')];
  const write = [...amounts,requirePermission('salesApproval.submit'),enabled];
  const admin = [requirePermission('integration.manage'),requirePermission('integration.credentials.manage'),enabled];
  app.get('/api/integration/feishu/sales-approval',requirePermission('integration.view'),handler(async (_q,r,s) => sendData(r,{...await s.configuration(),writesEnabled})));
  app.put('/api/integration/feishu/sales-approval',...admin,handler(async (q,r,s) => sendData(r,await s.configure(q.body,user(r)))));
  app.put('/api/integration/feishu/sales-approval/bindings',...admin,handler(async (q,r,s) => sendData(r,await s.bind(q.body,user(r)))));
  app.post('/api/integration/feishu/sales-approval/check',...admin,handler(async (_q,r,s) => sendData(r,await s.check())));
  app.get('/api/sales-approvals/status',...read,handler(async (_q,r,s) => sendData(r,{...await s.status(user(r),canSubmitForOthers(r)),writesEnabled})));
  app.get('/api/sales-approvals/source',...amounts,handler(async(q,r,s)=>{ if(typeof q.query.salespersonUserId!=='string'||typeof q.query.month!=='string')throw new SalesApprovalError(400,'INVALID_SOURCE','请选择人员和月份。');sendData(r,await s.source(user(r),q.query.salespersonUserId,q.query.month,canSubmitForOthers(r))); }));
  app.get('/api/sales-approvals',...read,handler(async (_q,r,s) => sendData(r,await s.list(user(r)))));
  app.post('/api/sales-approvals',...write,handler(async (q,r,s) => sendData(r.status(201),await s.create(user(r),q.body))));
  app.use('/api/sales-approvals/:id',...amounts,(q,r,next) => { if(!service){sendError(r,503,'DATABASE_UNAVAILABLE','审批数据服务暂不可用。');return;} void service.authorizeTarget(q.params.id,user(r),canSubmitForOthers(r)).then(()=>next()).catch(error=>{if(error instanceof SalesApprovalError)sendError(r,error.status,error.code,error.message);else next(error);}); });
  app.get('/api/sales-approvals/:id',...amounts,handler(async (q,r,s) => sendData(r,await s.view(q.params.id,user(r)))));
  app.get('/api/sales-approvals/:id/files/:fileId',...amounts,handler(async (q,r,s) => {
    const file = await s.downloadFile(q.params.id,user(r),q.params.fileId);
    r.set('X-Content-Type-Options','nosniff').attachment(file.filename).type(file.mime).send(file.content);
  }));
  app.put('/api/sales-approvals/:id/draft',...write,handler(async (q,r,s) => sendData(r,await s.saveDraft(q.params.id,user(r),q.body))));
  app.post('/api/sales-approvals/:id/archive',...write,handler(async (q,r,s) => sendData(r,await s.archiveDraft(q.params.id,user(r),q.body))));
  app.put('/api/sales-approvals/:id',...write,handler(async (q,r,s) => sendData(r,await s.save(q.params.id,user(r),q.body))));
  app.post('/api/sales-approvals/:id/files',...write,express.raw({type:()=>true,limit:'20mb'}),handler(async (q,r,s) => {
    if (typeof q.query.filename !== 'string' || typeof q.query.kind !== 'string' || typeof q.query.revision !== 'string' || !/^\d+$/.test(q.query.revision)) throw new SalesApprovalError(400,'INVALID_APPROVAL_FILE','上传参数不完整。');
    sendData(r,await s.upload(q.params.id,user(r),q.query.filename,q.query.kind,q.body,Number(q.query.revision)));
  }));
  app.post('/api/sales-approvals/:id/preview',...write,handler(async (q,r,s) => sendData(r,await s.preview(q.params.id,user(r)))));
  app.post('/api/sales-approvals/:id/submit',...write,handler(async (q,r,s) => sendData(r,await s.submit(q.params.id,user(r),q.body))));
  app.post('/api/sales-approvals/:id/refresh',...amounts,handler(async (q,r,s) => sendData(r,await s.refresh(q.params.id,user(r)))));
}
