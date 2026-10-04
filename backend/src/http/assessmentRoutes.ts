import type { Express, Request, Response, RequestHandler } from 'express';
import type { StagingDatabase } from '../db/connection.js';
import type { AuthenticatedUser } from '../db/types.js';
import { requireAnyPermission, requirePermission } from '../middleware/rbac.js';
import { sendData, sendError } from '../types.js';
import { AssessmentError, getFeishuIntegration, getAssessmentSourceStatus, saveFeishuIntegration, syncAssessments, listAssessmentDocuments, getAssessmentDocument, archiveAssessmentDocument, reprintAssessmentDocument, refreshAssessmentDocument, getAssessmentBindings, saveAssessmentBinding } from '../workflows/assessment/service.js';

export function registerAssessmentRoutes(app: Express, db: StagingDatabase | undefined, key: Uint8Array, writesEnabled: boolean) {
  const user = (r: Response) => r.locals.user as AuthenticatedUser;
  function handler(work: (request: Request, response: Response, database: StagingDatabase) => Promise<unknown>): RequestHandler {
    return (request, response, next) => {
      if (!db) { sendError(response, 503, 'DATABASE_UNAVAILABLE', '考核数据服务暂不可用。'); return; }
      void work(request, response, db).catch(error => {
        if (error instanceof AssessmentError) sendError(response, error.status, error.code, error.message);
        else next(error);
      });
    };
  }
  const write: RequestHandler = (_req, res, next) => {
    if (!writesEnabled) { sendError(res, 503, 'INTEGRATION_WRITES_DISABLED', '飞书配置尚未开放，请联系管理员开启集成配置并设置加密密钥。'); return; }
    next();
  };
  app.get('/api/integration/feishu', requirePermission('integration.view'), handler(async (_q,r,d) => sendData(r, await getFeishuIntegration(d,writesEnabled))));
  app.put('/api/integration/feishu', requirePermission('integration.manage'), requirePermission('integration.credentials.manage'), write, handler(async (q,r,d) => {
    await saveFeishuIntegration(d,q.body,key,user(r).id); sendData(r,await getFeishuIntegration(d,writesEnabled));
  }));
  app.post('/api/integration/feishu/sync', requirePermission('integration.manage'), write, handler(async (_q,r,d) => sendData(r,await syncAssessments(d,key,user(r).id))));
  app.get('/api/assessment/source-status', requireAnyPermission(['assessment.manage', 'integration.view']), handler(async (_q,r,d) => sendData(r,await getAssessmentSourceStatus(d,writesEnabled))));
  app.post('/api/assessment/sync', requirePermission('assessment.manage'), write, handler(async (_q,r,d) => sendData(r,await syncAssessments(d,key,user(r).id))));
  app.get('/api/assessment/documents',requirePermission('assessment.view'),handler(async (_q,r,d) => sendData(r,await listAssessmentDocuments(d,user(r),writesEnabled))));
  app.get('/api/assessment/documents/:id',requirePermission('assessment.view'),handler(async (q,r,d) => {
    const raw = q.query.archiveVersion;
    const version = raw === undefined ? undefined : typeof raw === 'string' && /^[1-9]\d*$/.test(raw) ? Number(raw) : NaN;
    sendData(r,await getAssessmentDocument(d,q.params.id,user(r),version,writesEnabled));
  }));
  app.post('/api/assessment/documents/:id/archive',requirePermission('assessment.view'),handler(async (q,r,d) => sendData(r,await archiveAssessmentDocument(d,q.params.id,q.body,user(r)))));
  app.post('/api/assessment/documents/:id/refresh',requirePermission('assessment.view'),requireAnyPermission(['assessment.manage','assessment.confirmation.manage']),write,handler(async (q,r,d) => sendData(r,await refreshAssessmentDocument(d,q.params.id,q.body,user(r),key))));
  app.post('/api/assessment/documents/:id/export',requirePermission('assessment.view'),handler(async (q,r,d) => {
    if (!q.body || typeof q.body !== 'object' || Array.isArray(q.body) || Object.keys(q.body).some(field => field !== 'archiveVersion')) throw new AssessmentError(400,'INVALID_ARCHIVE_VERSION','请刷新页面后选择归档版本。');
    const parsed = q.body?.archiveVersion;
    if (parsed !== undefined && (!Number.isSafeInteger(parsed) || parsed < 1)) throw new AssessmentError(400,'INVALID_ARCHIVE_VERSION','请选择有效的归档版本。');
    sendData(r,await reprintAssessmentDocument(d,q.params.id,user(r),parsed));
  }));
  app.get('/api/assessment/bindings',requirePermission('assessment.manage'),handler(async (_q,r,d) => sendData(r,await getAssessmentBindings(d))));
  app.put('/api/assessment/bindings',requirePermission('assessment.manage'),handler(async (q,r,d) => {
    await saveAssessmentBinding(d,q.body,user(r).id);sendData(r,await getAssessmentBindings(d));
  }));
}
