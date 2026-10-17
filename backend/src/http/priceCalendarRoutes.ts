import type { Express, Request, Response, RequestHandler } from 'express';
import { z } from 'zod';
import type { StagingDatabase } from '../db/connection.js';
import { requirePermission } from '../middleware/rbac.js';
import { sendData, sendError } from '../types.js';
import { dateSchema, invalid, preview, PriceCalendarError, validatePlan } from '../workflows/priceCalendar/model.js';
import { getPriceCalendar, priceCalendarCatalog, savePriceCalendar, validateCalendarProducts } from '../workflows/priceCalendar/service.js';

export function registerPriceCalendarRoutes(app: Express, db: StagingDatabase | undefined) {
  const handler = (work: (request: Request, response: Response, database: StagingDatabase) => Promise<void>): RequestHandler => (request, response, next) => {
    if (!db) { sendError(response, 503, 'DATABASE_UNAVAILABLE', '价格日历暂不可用。'); return; }
    void work(request, response, db).catch(error => {
      if (error instanceof PriceCalendarError) sendError(response, error.status, error.code, error.message, error.details);
      else next(error);
    });
  };
  const read = [requirePermission('quote.view'), requirePermission('quote.field.view')];
  app.get('/api/price-calendar/catalog', ...read, handler(async (_q, r, d) => { sendData(r, await priceCalendarCatalog(d)); }));
  app.get('/api/price-calendar/:shopId', ...read, handler(async (q, r, d) => { sendData(r, await getPriceCalendar(d, q.params.shopId)); }));
  app.put('/api/price-calendar/:shopId', ...read, requirePermission('quote.edit'), handler(async (q, r, d) => {
    sendData(r, await savePriceCalendar(d, q.params.shopId, q.body, r.locals.user.id));
  }));
  app.post('/api/price-calendar/:shopId/preview', ...read, handler(async (q, r, d) => {
    const parsed = z.object({ plan: z.unknown(), productId: z.string().min(1).max(120), from: dateSchema, to: dateSchema }).strict().safeParse(q.body);
    if (!parsed.success) invalid('请选择产品和有效的查看日期。');
    await getPriceCalendar(d, q.params.shopId);
    const plan = validatePlan(parsed.data.plan);
    await validateCalendarProducts(d, { ...plan, listings: [...plan.listings, { id: 'preview-product', productId: parsed.data.productId, from: parsed.data.from, to: parsed.data.to, priceCents: null }] });
    sendData(r, { days: preview(plan, parsed.data.productId, parsed.data.from, parsed.data.to) });
  }));
}
