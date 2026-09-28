import type { Express, Request, RequestHandler, Response } from 'express';
import type { StagingDatabase } from '../db/connection.js';
import type { AuthenticatedUser } from '../db/types.js';
import { requirePermission } from '../middleware/rbac.js';
import { sendData, sendError } from '../types.js';
import {
  getSupplyChainConfig, getSupplyChainDashboard, saveSupplyChainConfig,
  SupplyChainError, syncSupplyChain
} from '../workflows/supplyChain/service.js';

export function registerSupplyChainRoutes(app: Express, db: StagingDatabase | undefined, key: Uint8Array, writesEnabled: boolean) {
  const user = (response: Response) => response.locals.user as AuthenticatedUser;
  function handle(work: (request: Request, response: Response, database: StagingDatabase) => Promise<unknown>): RequestHandler {
    return (request, response, next) => {
      if (!db) { sendError(response, 503, 'DATABASE_UNAVAILABLE', '供应链数据服务暂不可用。'); return; }
      void work(request, response, db).catch(error => {
        if (error instanceof SupplyChainError) sendError(response, error.status, error.code, error.message);
        else next(error);
      });
    };
  }
  const write: RequestHandler = (_request, response, next) => {
    if (!writesEnabled) { sendError(response, 503, 'INTEGRATION_WRITES_DISABLED', '请联系管理员开启飞书集成并配置加密密钥。'); return; }
    next();
  };
  app.get('/api/inventory/supply-chain', requirePermission('inventory.view'), handle(async (request, response, database) => {
    const asOfDate = request.query.asOfDate;
    if (asOfDate !== undefined && (typeof asOfDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(asOfDate) || Number.isNaN(Date.parse(`${asOfDate}T00:00:00Z`)) || new Date(`${asOfDate}T00:00:00Z`).toISOString().slice(0, 10) !== asOfDate)) {
      throw new SupplyChainError(400, 'INVALID_DATE', '请选择有效的库存截至日期。');
    }
    const canViewValue = user(response).permissions.some(permission => ['product.field.view', 'cost.field.view'].includes(permission));
    sendData(response, { ...await getSupplyChainDashboard(database, asOfDate as string | undefined, canViewValue), writesEnabled });
  }));
  app.get('/api/integration/feishu/supply-chain', requirePermission('integration.view'), handle(async (_request, response, database) => {
    sendData(response, await getSupplyChainConfig(database, writesEnabled));
  }));
  app.put('/api/integration/feishu/supply-chain', requirePermission('integration.manage'), write, handle(async (request, response, database) => {
    await saveSupplyChainConfig(database, request.body, user(response).id);
    sendData(response, await getSupplyChainConfig(database, writesEnabled));
  }));
  const sync = handle(async (_request, response, database) => sendData(response, await syncSupplyChain(database, key, user(response).id)));
  app.post('/api/integration/feishu/supply-chain/sync', requirePermission('integration.manage'), write, sync);
  app.post('/api/inventory/supply-chain/sync', requirePermission('inventory.manage'), write, sync);
}
