import type { Express, Request, Response, RequestHandler } from 'express';
import type { StagingDatabase } from '../db/connection.js';
import { requireAnyPermission, requirePermission } from '../middleware/rbac.js';
import { sendData, sendError } from '../types.js';
import { confirmOutboundCoverage, getOutboundCoverageDay, getOutboundCoverageHistory, getOutboundCoverageRange, previewOutboundCoveragePlans, saveOutboundCoveragePlans, OutboundCoverageError, saveOutboundCoveragePlan } from '../workflows/outboundCoverage.js';
import { getMcpOutboundLines, isMcpOutboundValidationError } from '../workflows/integrations/mcpOutbound.js';
import { consistentExternalRead } from '../workflows/integrations/externalReadContract.js';

export function registerOutboundCoverageRoutes(app:Express,db:StagingDatabase|undefined) {
  const handler=(work:(request:Request,response:Response,database:StagingDatabase)=>Promise<unknown>):RequestHandler => (request,response,next)=>{
    if(!db) {sendError(response,503,'DATABASE_UNAVAILABLE','覆盖核验暂不可用。');return;}
    void work(request,response,db).catch(error=>{
      if(error instanceof OutboundCoverageError) sendError(response,error.status,error.code,error.message);
      else if(isMcpOutboundValidationError(error)) sendError(response,'statusCode' in error ? error.statusCode : 422,error.code,error.publicMessage);
      else next(error);
    });
  };
  const readCoverage=requireAnyPermission(['outbound.view','inventory.view','inventory.manage','salesData.view','sales.view']);
  app.get('/api/outbound-coverage',readCoverage,handler(async(q,r,d)=>{
    const result=await consistentExternalRead(d,q.query,()=>getOutboundCoverageRange(d,String(q.query.from??''),String(q.query.to??'')));
    sendData(r,result.data,{dataRevision:result.dataRevision});
  }));
  app.post('/api/outbound-coverage/plans/preview',requirePermission('inventory.manage'),handler(async(q,r,d)=>{
    const result=await consistentExternalRead(d,{},()=>previewOutboundCoveragePlans(d,q.body));sendData(r,result.data,{dataRevision:result.dataRevision});
  }));
  app.put('/api/outbound-coverage/plans/batch',requirePermission('inventory.manage'),handler(async(q,r,d)=>sendData(r,await saveOutboundCoveragePlans(d,q.body,r.locals.user.id))));
  app.get('/api/outbound-coverage/:date/history',readCoverage,handler(async(q,r,d)=>{
    const result=await consistentExternalRead(d,q.query,()=>getOutboundCoverageHistory(d,q.params.date,q.query.beforeVersion));
    sendData(r,result.data,{dataRevision:result.dataRevision});
  }));
  app.get('/api/outbound-coverage/:date',requireAnyPermission(['outbound.view','inventory.view','inventory.manage','salesData.view','sales.view']),
    handler(async(q,r,d)=>{ const result=await consistentExternalRead(d,q.query,()=>getOutboundCoverageDay(d,q.params.date)); sendData(r,result.data,{dataRevision:result.dataRevision}); }));
  app.put('/api/outbound-coverage/:date',requirePermission('inventory.manage'),
    handler(async(q,r,d)=>sendData(r,await saveOutboundCoveragePlan(d,q.params.date,q.body,r.locals.user.id))));
  app.post('/api/outbound-coverage/:date/confirmations',requirePermission('inventory.manage'),
    handler(async(q,r,d)=>sendData(r,await confirmOutboundCoverage(d,q.params.date,q.body,r.locals.user.id))));
  app.get('/api/outbound-dashboard/amount-issues',requireAnyPermission(['outbound.view','inventory.view','inventory.manage','salesData.view','sales.view']),requirePermission('quote.field.view'),
    handler(async(q,r,d)=>{
      const result=await consistentExternalRead(d,q.query,()=>getMcpOutboundLines(d,q.query),{requireSettledOutbound:true,allowWarehouseIsolation:true});
      sendData(r,result);
    }));
}
