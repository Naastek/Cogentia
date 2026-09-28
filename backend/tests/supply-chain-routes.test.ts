import express from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from './helpers/request.js';
import type { StagingDatabase } from '../src/db/connection.js';
import { registerSupplyChainRoutes } from '../src/http/supplyChainRoutes.js';
import { getSupplyChainDashboard, saveSupplyChainConfig, syncSupplyChain } from '../src/workflows/supplyChain/service.js';

vi.mock('../src/workflows/supplyChain/service.js', () => ({
  SupplyChainError: class extends Error { constructor(readonly status: number, readonly code: string, message: string) { super(message); } },
  getSupplyChainConfig: vi.fn(async () => ({ configured: true, revision: 1 })),
  saveSupplyChainConfig: vi.fn(async () => undefined),
  syncSupplyChain: vi.fn(async () => ({ versionId: 'version', unchanged: true })),
  getSupplyChainDashboard: vi.fn(async (_db, _date, canViewValue) => ({ batches: [{ unitValue: canViewValue ? 12 : null }] }))
}));

function app(permissions?: string[], writesEnabled = true) {
  const result = express();
  result.use(express.json());
  result.use((_req, res, next) => {
    if (permissions) res.locals.user = { id: 'test-viewer', permissions, passwordResetRequired: false };
    next();
  });
  registerSupplyChainRoutes(result, {} as StagingDatabase, Buffer.alloc(32), writesEnabled);
  return result;
}

describe('supply chain HTTP permission boundary', () => {
  beforeEach(() => vi.clearAllMocks());
  it('requires inventory read access and passes the effective value permission to the service', async () => {
    await request(app()).get('/api/inventory/supply-chain').expect(401);
    await request(app(['integration.view'])).get('/api/inventory/supply-chain').expect(403);
    const masked = await request(app(['inventory.view'])).get('/api/inventory/supply-chain?asOfDate=2026-09-28').expect(200);
    expect(masked.body.data.batches[0].unitValue).toBeNull();
    expect(getSupplyChainDashboard).toHaveBeenLastCalledWith(expect.anything(), '2026-09-28', false);
    await request(app(['inventory.view', 'cost.field.view'])).get('/api/inventory/supply-chain').expect(200);
    expect(getSupplyChainDashboard).toHaveBeenLastCalledWith(expect.anything(), undefined, true);
  });
  it('rejects invalid dates and keeps integration configuration separate from inventory management', async () => {
    await request(app(['inventory.view'])).get('/api/inventory/supply-chain?asOfDate=2026-02-30').expect(400);
    expect(getSupplyChainDashboard).not.toHaveBeenCalled();
    await request(app(['inventory.manage'])).put('/api/integration/feishu/supply-chain').send({}).expect(403);
    await request(app(['integration.manage'])).put('/api/integration/feishu/supply-chain').send({ enabled: false }).expect(200);
    expect(saveSupplyChainConfig).toHaveBeenCalledWith(expect.anything(), { enabled: false }, 'test-viewer');
  });
  it('denies read-only sync and rejects writes when integration writes are disabled', async () => {
    await request(app(['inventory.view'])).post('/api/inventory/supply-chain/sync').expect(403);
    await request(app(['inventory.manage'], false)).post('/api/inventory/supply-chain/sync').expect(503);
    expect(syncSupplyChain).not.toHaveBeenCalled();
    await request(app(['inventory.manage'])).post('/api/inventory/supply-chain/sync').expect(200);
    expect(syncSupplyChain).toHaveBeenCalledWith(expect.anything(), expect.any(Uint8Array), 'test-viewer');
  });
});
