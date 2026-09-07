import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.js';
import type { StagingDatabase } from '../src/db/connection.js';
import { EXTERNAL_API_CONTRACT_VERSION, consumeIntegrationApiRateLimit } from '../src/workflows/integrations/apiKeys.js';
import * as apiKeys from '../src/workflows/integrations/apiKeys.js';
import { EXTERNAL_MCP_PATH, MCP_CONTRACT_VERSION, MCP_TOOL_NAMES } from '../src/workflows/integrations/mcpContract.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';
import { seedDefaultTestUsers } from './helpers/seedTestUsers.js';
import request from './helpers/request.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { getExternalSalesMetrics } from '../src/workflows/integrations/externalSalesMetrics.js';

describe('MCP-only external reads and HTTP migration', () => {
  const apps: Array<Awaited<ReturnType<typeof createApp>>> = [];
  const dirs: string[] = [];
  afterEach(async () => {
    vi.restoreAllMocks();
    for (const app of apps.splice(0)) await app.locals.stagingDatabase?.close();
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });
  async function setup(scopes = ['products.read', 'sales.metrics.read']) {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-mcp-test-'));
    dirs.push(dir);
    const app = await createApp({ databaseUrl: await testDatabaseUrl(join(dir, 'mcp')) });
    apps.push(app);
    const db = app.locals.stagingDatabase as StagingDatabase;
    await seedDefaultTestUsers(db);
    const admin = (await request(app).post('/api/auth/login').send({ loginAccount: 'junyu', password: 'Admin123321' }).expect(200)).body.data.token as string;
    const key = (await request(app).post('/api/integration/api-keys').set('Authorization', `Bearer ${admin}`)
      .send({ name: '本地验收 MCP 与日报', purpose: 'external_api', expiresInDays: 30, scopes }).expect(201)).body.data as { id: string; secret: string };
    return { app, db, admin, key };
  }
  function rpc(app: Awaited<ReturnType<typeof createApp>>, secret: string, method: string, params: unknown = {}) {
    return request(app).post(EXTERNAL_MCP_PATH).set('X-API-Key', secret)
      .set('Accept', 'application/json, text/event-stream')
      .set('X-Cogentia-Contract-Version', EXTERNAL_API_CONTRACT_VERSION)
      .send({ jsonrpc: '2.0', id: 1, method, params });
  }
  function call(app: Awaited<ReturnType<typeof createApp>>, secret: string, name: string, args = {}) {
    return rpc(app, secret, 'tools/call', { name, arguments: args });
  }

  it('verifies a Bearer-only MCP client through tool arguments without changing HTTP headers', async () => {
    const { app, key, admin } = await setup();
    const invoke = (name: string, args = {}) => request(app).post(EXTERNAL_MCP_PATH)
      .set('Authorization', `Bearer ${key.secret}`).set('Accept', 'application/json, text/event-stream')
      .send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
    const status = async () => (await request(app).get('/api/integration/api-keys')
      .set('Authorization', `Bearer ${admin}`).expect(200)).body.data.find((item: { id: string }) => item.id === key.id).connectionStatus;
    const first = await invoke('cogentia_get_capabilities').expect(200);
    const contractVersion = first.body.result.structuredContent.data.contractVersion;
    expect(contractVersion).toBe(EXTERNAL_API_CONTRACT_VERSION);
    await invoke('cogentia_list_products').expect(200);
    expect(await status()).toBe('unverified');
    const acknowledged = await invoke('cogentia_get_capabilities', { contractVersion }).expect(200);
    expect(acknowledged.body.result.isError).not.toBe(true);
    expect(await status()).toBe('unverified');
    const products = await invoke('cogentia_list_products', { contractVersion, page: 1, pageSize: 1 }).expect(200);
    expect(products.body.result.isError).not.toBe(true);
    expect(await status()).toBe('connected');
    await invoke('cogentia_list_products', { contractVersion: '2020-01-01.1' }).expect(200);
    expect(await status()).toBe('stale');
    await invoke('cogentia_list_products').expect(200);
    expect(await status()).toBe('unverified');
  });

  it('connects the standard MCP SDK using static Bearer auth and argument-based verification', async () => {
    const { app, key, admin } = await setup();
    const server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected a local TCP server');
    const client = new Client({ name: 'cogentia-bearer-compatibility-test', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${address.port}${EXTERNAL_MCP_PATH}`), {
      requestInit: { headers: { Authorization: `Bearer ${key.secret}` } }
    });
    try {
      await client.connect(transport);
      const listed = await client.listTools();
      expect(listed.tools.every((tool) => tool.inputSchema.properties?.contractVersion)).toBe(true);
      const initial = await client.callTool({ name: 'cogentia_get_capabilities', arguments: {} });
      const { data } = initial.structuredContent as { data: { contractVersion: string } };
      expect(data.contractVersion).toBe(EXTERNAL_API_CONTRACT_VERSION);
      const acknowledged = await client.callTool({ name: 'cogentia_get_capabilities', arguments: { contractVersion: data.contractVersion } });
      expect(acknowledged.isError).not.toBe(true);
      const business = await client.callTool({ name: 'cogentia_list_products', arguments: { contractVersion: data.contractVersion, pageSize: 1 } });
      expect(business.isError).not.toBe(true);
      const keys = await request(app).get('/api/integration/api-keys').set('Authorization', `Bearer ${admin}`).expect(200);
      expect(keys.body.data.find((item: { id: string }) => item.id === key.id).connectionStatus).toBe('connected');
    } finally {
      await client.close();
      await transport.close();
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
  });

  it('rejects conflicting or secret-shaped versions without weakening authentication or business validation', async () => {
    const { app, key, db } = await setup();
    const conflict = await call(app, key.secret, 'cogentia_get_capabilities', { contractVersion: '2020-01-01.1' }).expect(200);
    expect(conflict.body.result).toMatchObject({ isError: true, structuredContent: { error: { code: 'MCP_CONTRACT_VERSION_CONFLICT', statusCode: 422 } } });
    const matching = await call(app, key.secret, 'cogentia_get_capabilities', { contractVersion: EXTERNAL_API_CONTRACT_VERSION }).expect(200);
    expect(matching.body.result.isError).not.toBe(true);
    for (const contractVersion of [key.secret, '', null, 123, 'v'.repeat(65), { version: EXTERNAL_API_CONTRACT_VERSION }]) {
      const result = await call(app, key.secret, 'cogentia_list_products', { contractVersion }).expect(200);
      expect(result.body.result.structuredContent.error.code).toBe('MCP_ARGUMENTS_INVALID');
      expect(JSON.stringify(result.body)).not.toContain(key.secret);
    }
    const invalidRange = await call(app, key.secret, 'cogentia_get_sales_metrics', {
      contractVersion: EXTERNAL_API_CONTRACT_VERSION, dateFrom: '2026-09-07', dateTo: '2026-09-01', granularity: 'day'
    }).expect(200);
    expect(invalidRange.body.result.structuredContent.error.statusCode).toBe(422);
    await call(app, '', 'cogentia_list_products', { contractVersion: EXTERNAL_API_CONTRACT_VERSION })
      .expect(401).expect('WWW-Authenticate', 'Bearer realm="Cogentia MCP"');
    const forbidden = await call(app, key.secret, 'cogentia_get_content_sources', { contractVersion: EXTERNAL_API_CONTRACT_VERSION }).expect(200);
    expect(forbidden.body.result.structuredContent.error.statusCode).toBe(403);
    const logs = await db.database.prepare('SELECT request_query_json, client_contract_version FROM integration_api_access_logs WHERE api_key_id = ?').all(key.id);
    expect(JSON.stringify(logs)).not.toContain(key.secret);
    expect(logs.some((row) => String(row.request_query_json).includes('contractVersion'))).toBe(false);
  });

  it('retires every legacy HTTP read while preserving machine credentials and internal application APIs', async () => {
    const { app, key, admin } = await setup();
    // Independent frozen baseline: removal from the registry must not hide a missed route.
    const retired = ['capabilities', 'users', 'products', 'costs', 'goods', 'sales-metrics',
      'inventory', 'goods-sales', 'content-facts', 'content-entities', 'content-analytics', 'content-sources'];
    for (const operation of retired) {
      const response = await request(app).get(`/api/external/v1/${operation}`).set('X-API-Key', key.secret).expect(410);
      expect(response.body.error.code).toBe('EXTERNAL_HTTP_API_RETIRED');
      expect(response.body.error.message).toContain(EXTERNAL_MCP_PATH);
      expect(response.body.data).toBeUndefined();
      expect(response.headers['cache-control']).toBe('no-store');
    }
    await request(app).get('/api/external/v1/products').expect(410);
    await request(app).post('/api/external/v1/products').expect(410);
    const migrated = await call(app, key.secret, 'cogentia_list_products').expect(200);
    expect(migrated.body.result.isError).not.toBe(true);
    await request(app).get('/api/products').set('Authorization', `Bearer ${admin}`).expect(200);
    await request(app).get('/api/products').expect(401);
  });

  it('does not combine historical HTTP success with MCP calls to claim a verified MCP connection', async () => {
    const { app, key, db, admin } = await setup();
    const authenticated = await apiKeys.authenticateIntegrationApiKey(db, key.secret);
    if (!authenticated) throw new Error('fixture credential must authenticate');
    for (const path of ['/api/external/v1/capabilities', '/api/external/v1/products']) {
      await apiKeys.recordIntegrationApiAccess(db, authenticated, {
        method: 'GET', path, statusCode: 200, clientContractVersion: EXTERNAL_API_CONTRACT_VERSION
      });
    }
    const status = async () => (await request(app).get('/api/integration/api-keys')
      .set('Authorization', `Bearer ${admin}`).expect(200)).body.data.find((item: { id: string }) => item.id === key.id);
    expect(await status()).toMatchObject({ connectionStatus: 'unverified', lastCapabilitiesAt: null, lastBusinessCallAt: null });
    await call(app, key.secret, 'cogentia_get_capabilities').expect(200);
    expect(await status()).toMatchObject({ connectionStatus: 'unverified', lastBusinessCallAt: null });
    await call(app, key.secret, 'cogentia_list_products').expect(200);
    expect(await status()).toMatchObject({ connectionStatus: 'connected' });
    const history = await request(app).get('/api/integration/api-access-logs').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(history.body.data).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: '/api/external/v1/products', method: 'GET', statusCode: 200 })
    ]));
  });

  it('initializes without sessions, advertises strict scoped tools, and does not mark discovery as a business connection', async () => {
    const { app, key, admin } = await setup();
    const initialized = await rpc(app, key.secret, 'initialize', {
      protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'daily-report-check', version: '1' }
    }).expect(200);
    expect(initialized.body.result.serverInfo.name).toBe('cogentia');
    expect(initialized.body.result.serverInfo.version).toBe(MCP_CONTRACT_VERSION);
    expect(initialized.body.result.capabilities.tools.listChanged).toBeUndefined();
    expect(initialized.headers['mcp-session-id']).toBeUndefined();
    const tools = await rpc(app, key.secret, 'tools/list').expect(200);
    expect(tools.body.result.tools.map((tool: { name: string }) => tool.name).sort()).toEqual([
      'cogentia_get_capabilities', 'cogentia_get_outbound_filters', 'cogentia_get_outbound_lines',
      'cogentia_get_outbound_summary', 'cogentia_get_sales_metrics', 'cogentia_list_products'
    ]);
    for (const tool of tools.body.result.tools) {
      expect(tool.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
      expect(tool.inputSchema.additionalProperties).toBe(false);
    }
    const keysBefore = await request(app).get('/api/integration/api-keys').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(keysBefore.body.data.find((item: { id: string }) => item.id === key.id).connectionStatus).toBe('unverified');
    await call(app, key.secret, 'cogentia_get_capabilities').expect(200);
    await call(app, key.secret, 'cogentia_list_products').expect(200);
    const keysAfter = await request(app).get('/api/integration/api-keys').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(keysAfter.body.data.find((item: { id: string }) => item.id === key.id).connectionStatus).toBe('connected');
    await rpc(app, key.secret, 'tools/list').expect(200);
    const finalKeys = await request(app).get('/api/integration/api-keys').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(finalKeys.body.data.find((item: { id: string }) => item.id === key.id).connectionStatus).toBe('connected');
  });

  it('keeps existing credentials, product projections and sales values while rejecting mixed revisions', async () => {
    const { app, db, key } = await setup();
    await db.database.prepare(`INSERT INTO products (product_id, product_code, product_name, status, data_json)
      VALUES ('P-MCP-A', 'MCP-A', '本地验收产品 A', '启用', '{}'), ('P-MCP-B', 'MCP-B', '本地验收产品 B', '启用', '{}')`).run();
    const mcp = await call(app, key.secret, 'cogentia_list_products', { page: 1, pageSize: 1 }).expect(200);
    const payload = mcp.body.result.structuredContent;
    expect(payload.data.rows).toEqual([expect.objectContaining({ id: 'P-MCP-A', code: 'MCP-A', name: '本地验收产品 A' })]);
    expect(payload.data.pagination).toMatchObject({ total: 2, page: 1, pageSize: 1, hasMore: true, nextPage: 2 });
    expect(JSON.parse(mcp.body.result.content[0].text)).toEqual(payload);
    expect(mcp.headers['cache-control']).toBe('no-store');
    const next = await call(app, key.secret, 'cogentia_list_products', { page: 2, pageSize: 1, dataRevision: payload.meta.dataRevision }).expect(200);
    expect(next.body.result.structuredContent.data.rows[0].id).toBe('P-MCP-B');
    await db.database.prepare("UPDATE products SET product_name = '本地验收已更新' WHERE product_id = 'P-MCP-A'").run();
    const stale = await call(app, key.secret, 'cogentia_list_products', { page: 2, pageSize: 1, dataRevision: payload.meta.dataRevision }).expect(200);
    expect(stale.body.result).toMatchObject({ isError: true, structuredContent: { error: { statusCode: 409, code: 'EXTERNAL_DATA_REVISION_CHANGED' } } });
    const query = { dateFrom: '2026-08-01', dateTo: '2026-08-31', granularity: 'day' };
    const salesBaseline = await getExternalSalesMetrics(db, query);
    const salesMcp = await call(app, key.secret, 'cogentia_get_sales_metrics', query).expect(200);
    expect(salesMcp.body.result.structuredContent.data).toEqual(salesBaseline);
  });

  it('rechecks current scopes and key revocation and isolates simultaneous keys with identical message IDs', async () => {
    const { app, key, admin } = await setup(['products.read']);
    const contentKey = (await request(app).post('/api/integration/api-keys').set('Authorization', `Bearer ${admin}`)
      .send({ name: '本地验收内容权限', purpose: 'internal_ai', expiresInDays: 30, scopes: ['content.read'] }).expect(201)).body.data;
    const [products, content] = await Promise.all([rpc(app, key.secret, 'tools/list'), rpc(app, contentKey.secret, 'tools/list')]);
    expect(products.body.result.tools.map((tool: { name: string }) => tool.name)).toContain('cogentia_list_products');
    expect(content.body.result.tools.map((tool: { name: string }) => tool.name)).not.toContain('cogentia_list_products');
    const forbidden = await call(app, contentKey.secret, 'cogentia_list_products').expect(200);
    expect(forbidden.body.result.structuredContent.error.statusCode).toBe(403);
    await request(app).patch(`/api/integration/api-keys/${key.id}/scopes`).set('Authorization', `Bearer ${admin}`).send({ scopes: ['goods.read'] }).expect(200);
    const staleTool = await call(app, key.secret, 'cogentia_list_products').expect(200);
    expect(staleTool.body.result.structuredContent.error.code).toBe('API_KEY_SCOPE_FORBIDDEN');
    await request(app).post(`/api/integration/api-keys/${key.id}/revoke`).set('Authorization', `Bearer ${admin}`).expect(200);
    await call(app, key.secret, 'cogentia_list_goods').expect(401);
    await request(app).get('/api/external/v1/goods').set('X-API-Key', key.secret).expect(410);
  });

  it('rejects invalid origins, malformed calls and batches without reflecting or auditing arbitrary secrets', async () => {
    const { app, key, db } = await setup();
    await call(app, '', 'cogentia_get_capabilities').expect(401);
    for (const origin of ['https://evil.example', 'null', 'file://']) {
      await rpc(app, key.secret, 'tools/list').set('Origin', origin).expect(403);
    }
    await rpc(app, key.secret, 'tools/list').set('Origin', 'http://127.0.0.1:5173').expect(200);
    await request(app).get(EXTERNAL_MCP_PATH).set('X-API-Key', key.secret).expect(405);
    await request(app).delete(EXTERNAL_MCP_PATH).set('X-API-Key', key.secret).expect(405);
    await request(app).post(EXTERNAL_MCP_PATH).set('X-API-Key', key.secret).set('Accept', 'application/json, text/event-stream')
      .send([{ jsonrpc: '2.0', id: 1, method: 'tools/list' }]).expect(400);
    const invalid = await call(app, key.secret, 'cogentia_list_products', { page: 'one', password: key.secret }).expect(200);
    expect(invalid.body.result).toMatchObject({ isError: true, structuredContent: { error: { statusCode: 422 } } });
    const unknown = await call(app, key.secret, key.secret).expect(200);
    expect(unknown.body.result.structuredContent.error.code).toBe('MCP_TOOL_NOT_FOUND');
    expect(JSON.stringify([invalid.body, unknown.body])).not.toContain(key.secret);
    const logs = await db.database.prepare('SELECT path, request_query_json, client_contract_version FROM integration_api_access_logs WHERE api_key_id = ?').all(key.id);
    expect(JSON.stringify(logs)).not.toContain(key.secret);
    expect(logs).toEqual(expect.arrayContaining([expect.objectContaining({ path: EXTERNAL_MCP_PATH, request_query_json: expect.stringContaining('cogentia_list_products') })]));
  });

  it('keeps the per-key budget shared across MCP discovery and business calls', async () => {
    const { app, key, db } = await setup();
    for (let index = 0; index < 120; index += 1) {
      await consumeIntegrationApiRateLimit(db, { identity: key.id, bucketKind: 'api_key', limit: 120 });
    }
    await rpc(app, key.secret, 'tools/list').expect(429).expect('Retry-After', /\d+/);
    await call(app, key.secret, 'cogentia_list_products').expect(429);
  });

  it('fails closed with a fixed MCP error if audit storage fails on successful or rejected calls', async () => {
    const { app, key } = await setup();
    const privateError = 'PostgreSQL internal SECRET-DATABASE-DETAILS cost=123456';
    vi.spyOn(apiKeys, 'recordIntegrationApiAccess').mockRejectedValue(new Error(privateError));
    for (const [name, args] of [
      ['cogentia_list_products', {}],
      ['cogentia_get_content_sources', {}],
      ['cogentia_list_products', { page: 'bad' }]
    ] as const) {
      const response = await call(app, key.secret, name, args).expect(200);
      expect(response.body.result).toMatchObject({ isError: true, structuredContent: { error: { code: 'INTERNAL_ERROR', statusCode: 500 } } });
      expect(response.body.result.structuredContent.data).toBeUndefined();
      expect(JSON.stringify(response.body)).not.toContain(privateError);
      expect(JSON.stringify(response.body)).not.toContain('SECRET-DATABASE-DETAILS');
    }
  });

  it('does not mark SDK-level argument parsing failures as successful business reads', async () => {
    const { app, key, admin, db } = await setup();
    await call(app, key.secret, 'cogentia_get_capabilities').expect(200);
    const invalid = await rpc(app, key.secret, 'tools/call', { name: 'cogentia_list_products', arguments: 'bad' }).expect(200);
    expect(invalid.body.error.code).toBe(-32602);
    const keys = await request(app).get('/api/integration/api-keys').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(keys.body.data.find((item: { id: string }) => item.id === key.id).connectionStatus).toBe('unverified');
    const logs = await db.database.prepare('SELECT status_code FROM integration_api_access_logs WHERE api_key_id = ? ORDER BY sequence_no DESC LIMIT 1').get(key.id);
    expect(logs).toMatchObject({ status_code: 422 });
  });

  it('never counts corrupt legacy audit JSON or protocol messages as verified business calls', async () => {
    const { app, key, db, admin } = await setup();
    await call(app, key.secret, 'cogentia_get_capabilities').expect(200);
    await rpc(app, key.secret, 'tools/list').expect(200);
    await db.database.prepare("UPDATE integration_api_access_logs SET request_query_json = 'legacy-invalid-json' WHERE api_key_id = ?").run(key.id);
    const keys = await request(app).get('/api/integration/api-keys').set('Authorization', `Bearer ${admin}`).expect(200);
    expect(keys.body.data.find((item: { id: string }) => item.id === key.id).connectionStatus).toBe('unverified');
    expect(new Set(MCP_TOOL_NAMES).size).toBe(19);
  });

  it('publishes scoped MCP discovery without retired HTTP URLs or unauthorized inventory tools', async () => {
    const { app, key, admin } = await setup(['sales.metrics.read']);
    const before = (await call(app, key.secret, 'cogentia_get_capabilities').expect(200)).body.result.structuredContent;
    expect(before.data.endpoints).toBeUndefined();
    expect(JSON.stringify(before.data)).not.toContain('/api/external/v1/');
    expect(before.meta.apiContract).toEqual({ version: EXTERNAL_API_CONTRACT_VERSION, discoveryPath: EXTERNAL_MCP_PATH, discoveryTool: 'cogentia_get_capabilities' });
    expect(before.data.mcp.compatibility).toMatchObject({ legacyHttpApi: 'retired', scheduledClientsRequireMcpMigration: true });
    expect(before.meta.mcpContract).toMatchObject({ version: MCP_CONTRACT_VERSION, listChangedNotifications: false, refreshPolicy: 'before_each_report' });
    expect(before.data.mcp.catalogFingerprint).toBe(before.meta.mcpContract.catalogFingerprint);
    expect(before.data.mcp.reportingProfile.inventoryTools).toEqual([]);
    expect(before.data.mcp.reportingProfile.outboundTools).toContain('cogentia_get_outbound_summary');
    const denied = await call(app, key.secret, 'cogentia_list_inventory_warehouses').expect(200);
    expect(denied.body.result.structuredContent.error.statusCode).toBe(403);
    await request(app).patch(`/api/integration/api-keys/${key.id}/scopes`).set('Authorization', `Bearer ${admin}`)
      .send({ scopes: ['sales.metrics.read', 'inventory.read'] }).expect(200);
    const after = (await call(app, key.secret, 'cogentia_get_capabilities').expect(200)).body.result.structuredContent;
    expect(after.meta.mcpContract.catalogFingerprint).not.toBe(before.meta.mcpContract.catalogFingerprint);
    expect(after.data.mcp.reportingProfile.inventoryTools).toContain('cogentia_get_factory_inventory');
    for (const name of ['cogentia_list_inventory_warehouses', 'cogentia_list_inventory_factories', 'cogentia_get_factory_inventory']) {
      const result = await call(app, key.secret, name).expect(200);
      expect(result.body.result.isError).not.toBe(true);
      expect(result.body.result.structuredContent.meta.mcpContract).toEqual(after.meta.mcpContract);
    }
    const history = await call(app, key.secret, 'cogentia_get_inventory_snapshot_history', { dateFrom: '2026-09-01', dateTo: '2026-09-05' }).expect(200);
    expect(history.body.result.isError).not.toBe(true);
  });

  it('invalidates related MCP reads when a factory or factory snapshot changes', async () => {
    const { app, db, key } = await setup(['inventory.read']);
    const initial = (await call(app, key.secret, 'cogentia_list_inventory_factories').expect(200)).body.result.structuredContent;
    await db.database.prepare("INSERT INTO factories (id, name, status, data_json) VALUES ('F-MCP-REV', '本地测试工厂版本', '启用', '{}')").run();
    const staleFactory = await call(app, key.secret, 'cogentia_list_inventory_factories', { dataRevision: initial.meta.dataRevision }).expect(200);
    expect(staleFactory.body.result.structuredContent.error.code).toBe('EXTERNAL_DATA_REVISION_CHANGED');
    await db.database.prepare("INSERT INTO products (product_id, product_code, product_name, status, data_json) VALUES ('P-MCP-REV', 'MCP-REV', '版本测试产品', '启用', '{}')").run();
    const beforeSnapshot = (await call(app, key.secret, 'cogentia_get_factory_inventory', { factoryId: 'F-MCP-REV' }).expect(200)).body.result.structuredContent;
    await db.database.prepare(`INSERT INTO factory_inventory_snapshots
      (id, cutoff_date, factory_id, product_id, product_code, product_name, material_type, batch_no, status, data_json)
      VALUES ('FS-MCP-REV', '2026-09-04', 'F-MCP-REV', 'P-MCP-REV', 'MCP-REV', '版本测试产品', '成品', 'TEST', 'active', '{"quantity":2}')`).run();
    const staleSnapshot = await call(app, key.secret, 'cogentia_get_factory_inventory', { dataRevision: beforeSnapshot.meta.dataRevision }).expect(200);
    expect(staleSnapshot.body.result.structuredContent.error.code).toBe('EXTERNAL_DATA_REVISION_CHANGED');
    const current = await call(app, key.secret, 'cogentia_get_factory_inventory', { factoryId: 'F-MCP-REV' }).expect(200);
    expect(current.body.result.structuredContent.data.rows).toEqual([expect.objectContaining({ quantity: 2, batchNo: 'TEST' })]);
  });
});
