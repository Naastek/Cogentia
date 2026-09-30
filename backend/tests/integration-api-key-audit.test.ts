import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import type { StagingDatabase } from '../src/db/connection.js';
import {
  EXTERNAL_API_CONTRACT_VERSION,
  createIntegrationApiKey,
  listIntegrationApiAccessLogPage,
  listIntegrationApiKeys,
  recordIntegrationApiAccess
} from '../src/workflows/integrations/apiKeys.js';
import { testDatabaseUrl } from './helpers/postgresTestDatabase.js';
import { externalApiRevisionTables, readExternalApiDataRevisionToken } from '../src/db/externalApiDataRevision.js';
import { runMigrations } from '../src/db/migrate.js';

describe('integration API key access audit', () => {
  const apps: Array<Awaited<ReturnType<typeof createApp>>> = [];
  const dirs: string[] = [];

  afterEach(async () => {
    for (const app of apps.splice(0)) await app.locals.stagingDatabase?.close();
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  async function setup() {
    const dir = mkdtempSync(join(tmpdir(), 'cogentia-integration-api-audit-'));
    dirs.push(dir);
    const app = await createApp({ databaseUrl: await testDatabaseUrl(join(dir, 'integration-api-audit.sqlite')) });
    apps.push(app);
    const db = app.locals.stagingDatabase as StagingDatabase;
    const created = await createIntegrationApiKey(
      db,
      { name: '审计回归密钥', purpose: 'external_api', expiresInDays: 30, scopes: ['sales.metrics.read'] },
      { id: 'U-AUDIT', name: '审计回归管理员' },
      Buffer.alloc(32, 7),
      ['sales.metrics.read']
    );
    return { db, created };
  }

  it('persists only allowlisted, validated query metadata and never persists credentials', async () => {
    const { db, created } = await setup();

    await recordIntegrationApiAccess(db, created, {
      method: 'GET',
      path: '/api/external/v1/sales-metrics',
      statusCode: 200,
      requestId: created.secret,
      userAgent: `Authorization: Bearer ${created.secret}`,
      query: {
        dateFrom: '2026-08-01',
        dateTo: '2026-08-31',
        granularity: 'month',
        page: '2',
        pageSize: '50',
        Authorization: `Bearer ${created.secret}`,
        apiKey: created.secret,
        unexpected: 'must-not-be-persisted',
        goodsId: created.secret
      },
      clientContractVersion: EXTERNAL_API_CONTRACT_VERSION
    });

    const stored = await db.database.prepare(`SELECT request_query_json, client_contract_version, request_id, user_agent
      FROM integration_api_access_logs WHERE api_key_id = ?`).get(created.id) as {
        request_query_json: string;
        client_contract_version: string | null;
        request_id: string | null;
        user_agent: string | null;
      };
    expect(JSON.parse(stored.request_query_json)).toEqual({
      dateFrom: '2026-08-01',
      dateTo: '2026-08-31',
      granularity: 'month',
      page: 2,
      pageSize: 50
    });
    expect(stored.client_contract_version).toBe(EXTERNAL_API_CONTRACT_VERSION);
    expect(stored.request_id).toBeNull();
    expect(stored.user_agent).toBeNull();
    expect(JSON.stringify(stored)).not.toContain(created.secret);
    expect(JSON.stringify(stored)).not.toContain('Authorization');
    expect(JSON.stringify(stored)).not.toContain('unexpected');
  });

  it('returns stable, bounded access-log pages with public audit metadata', async () => {
    const { db, created } = await setup();
    for (let index = 1; index <= 3; index += 1) {
      await recordIntegrationApiAccess(db, created, {
        method: 'GET',
        path: index === 1 ? '/api/external/v1/capabilities' : '/api/external/v1/sales-metrics',
        statusCode: 200,
        requestId: `REQ-PAGE-${index}`,
        query: { page: index, pageSize: 2 },
        clientContractVersion: EXTERNAL_API_CONTRACT_VERSION
      });
    }

    const firstPage = await listIntegrationApiAccessLogPage(db, {
      page: 1,
      pageSize: 2,
      purposes: ['external_api']
    });
    expect(firstPage.pagination).toEqual({
      total: 3,
      page: 1,
      pageSize: 2,
      totalPages: 2,
      returned: 2,
      hasMore: true,
      nextPage: 2,
      snapshot: expect.any(String)
    });
    expect(firstPage.rows).toHaveLength(2);
    expect(firstPage.rows[0]).toEqual(expect.objectContaining({
      clientContractVersion: EXTERNAL_API_CONTRACT_VERSION,
      requestQuery: expect.any(Object)
    }));

    await recordIntegrationApiAccess(db, created, {
      method: 'GET', path: '/api/external/v1/capabilities', statusCode: 200, requestId: 'REQ-NEW-AFTER-SNAPSHOT'
    });
    const secondPage = await listIntegrationApiAccessLogPage(db, {
      page: 2,
      pageSize: 2,
      snapshot: firstPage.pagination.snapshot ?? undefined
    });
    expect(secondPage.pagination).toMatchObject({ total: 3, page: 2, returned: 1, hasMore: false, nextPage: null });
    expect(new Set([...firstPage.rows, ...secondPage.rows].map((row) => row.id)).size).toBe(3);
    expect([...firstPage.rows, ...secondPage.rows].some((row) => row.requestId === 'REQ-NEW-AFTER-SNAPSHOT')).toBe(false);
  });

  it('adds a monotonic sequence to legacy access logs without losing existing audit rows', async () => {
    const { db, created } = await setup();
    await recordIntegrationApiAccess(db, created, {
      method: 'GET', path: '/api/external/v1/capabilities', statusCode: 200, requestId: 'REQ-LEGACY-ROW'
    });
    await db.database.prepare('ALTER TABLE integration_api_access_logs DROP COLUMN sequence_no').run();

    await runMigrations(db);

    const existing = await db.database.prepare(`SELECT COUNT(*) AS total, COUNT(sequence_no) AS sequenced
      FROM integration_api_access_logs`).get() as { total: number; sequenced: number };
    expect(existing).toEqual({ total: 1, sequenced: 1 });
    await recordIntegrationApiAccess(db, created, {
      method: 'GET', path: '/api/external/v1/sales-metrics', statusCode: 200, requestId: 'REQ-AFTER-MIGRATION'
    });
    const rows = await db.database.prepare(`SELECT request_id, sequence_no
      FROM integration_api_access_logs ORDER BY sequence_no`).all() as Array<{ request_id: string; sequence_no: string }>;
    expect(rows.map((row) => row.request_id)).toEqual(['REQ-LEGACY-ROW', 'REQ-AFTER-MIGRATION']);
    expect(BigInt(rows[1]!.sequence_no)).toBeGreaterThan(BigInt(rows[0]!.sequence_no));
  });

  it('uses transactional database triggers for a monotonic external business revision', async () => {
    const { db, created } = await setup();
    const triggerRows = await db.database.prepare(`SELECT tgrelid::regclass::text AS table_name
      FROM pg_trigger
      WHERE tgname LIKE 'external_api_revision_%' AND NOT tgisinternal`).all() as Array<{ table_name: string }>;
    expect(new Set(triggerRows.map((row) => row.table_name))).toEqual(new Set(externalApiRevisionTables));

    const beforeAudit = await readExternalApiDataRevisionToken(db);
    await recordIntegrationApiAccess(db, created, {
      method: 'GET', path: '/api/external/v1/capabilities', statusCode: 200, requestId: 'REQ-REVISION-EXCLUDED'
    });
    expect(await readExternalApiDataRevisionToken(db)).toBe(beforeAudit);

    const revisionNumber = async () => Number((await db.database.prepare(`SELECT revision::text AS revision
      FROM external_api_data_revisions WHERE scope = 'business'`).get() as { revision: string }).revision);
    const beforeTransaction = await revisionNumber();
    await db.transaction(async () => {
      await db.database.prepare("INSERT INTO warehouses (id, name, status, data_json) VALUES ('WH-REV-A', '版本仓 A', 'active', '{}')").run();
      await db.database.prepare("INSERT INTO products (product_id, product_code, product_name, status, data_json) VALUES ('P-REV-A', 'P-REV-A', '版本产品 A', 'active', '{}')").run();
    });
    expect(await revisionNumber()).toBe(beforeTransaction + 1);

    const beforeReplacement = await readExternalApiDataRevisionToken(db);
    await db.transaction(async () => {
      await db.database.prepare("DELETE FROM warehouses WHERE id = 'WH-REV-A'").run();
      await db.database.prepare("INSERT INTO warehouses (id, name, status, data_json) VALUES ('WH-REV-B', '版本仓 B', 'active', '{}')").run();
    });
    expect(await readExternalApiDataRevisionToken(db)).not.toBe(beforeReplacement);

    const beforeRollback = await readExternalApiDataRevisionToken(db);
    await expect(db.transaction(async () => {
      await db.database.prepare("UPDATE products SET product_name = '不应提交' WHERE product_id = 'P-REV-A'").run();
      throw new Error('rollback revision');
    })).rejects.toThrow('rollback revision');
    expect(await readExternalApiDataRevisionToken(db)).toBe(beforeRollback);
  });

  it('derives connection status and the latest discovery and business calls without storing secrets', async () => {
    const { db, created } = await setup();
    const unverified = await createIntegrationApiKey(
      db,
      { name: '尚未连接', purpose: 'external_api', expiresInDays: 30, scopes: ['sales.metrics.read'] },
      { id: 'U-OTHER', name: '另一个管理员' },
      Buffer.alloc(32, 7),
      ['sales.metrics.read']
    );
    await recordIntegrationApiAccess(db, created, {
      method: 'POST', path: '/api/external/v1/mcp', query: { mcpMethod: 'tools/call', mcpTool: 'cogentia_get_sales_metrics' }, statusCode: 200, requestId: 'REQ-BUSINESS'
    });

    const beforeHandshake = await listIntegrationApiKeys(db, ['external_api']);
    expect(beforeHandshake.find((key) => key.id === created.id)).toEqual(expect.objectContaining({
      connectionStatus: 'unverified',
      lastCapabilitiesAt: null,
      lastBusinessCallAt: expect.any(String)
    }));
    await recordIntegrationApiAccess(db, created, {
      method: 'POST', path: '/api/external/v1/mcp', query: { mcpMethod: 'tools/call', mcpTool: 'cogentia_get_capabilities' }, statusCode: 200, requestId: 'REQ-CAPABILITIES',
      clientContractVersion: EXTERNAL_API_CONTRACT_VERSION
    });

    const keys = await listIntegrationApiKeys(db, ['external_api']);
    expect(keys.find((key) => key.id === created.id)).toEqual(expect.objectContaining({
      connectionStatus: 'unverified',
      lastCapabilitiesAt: expect.any(String),
      lastBusinessCallAt: expect.any(String)
    }));
    expect(keys.find((key) => key.id === unverified.id)).toEqual(expect.objectContaining({
      connectionStatus: 'unverified',
      lastCapabilitiesAt: null,
      lastBusinessCallAt: null
    }));
    await recordIntegrationApiAccess(db, created, {
      method: 'POST', path: '/api/external/v1/mcp', query: { mcpMethod: 'tools/call', mcpTool: 'cogentia_get_sales_metrics' }, statusCode: 200,
      requestId: 'REQ-CURRENT-CLIENT', clientContractVersion: EXTERNAL_API_CONTRACT_VERSION
    });
    expect((await listIntegrationApiKeys(db, ['external_api'])).find((key) => key.id === created.id))
      .toEqual(expect.objectContaining({ connectionStatus: 'connected' }));
    await recordIntegrationApiAccess(db, created, {
      method: 'POST', path: '/api/external/v1/mcp', query: { mcpMethod: 'tools/call', mcpTool: 'cogentia_get_sales_metrics' }, statusCode: 200,
      requestId: 'REQ-UNVERSIONED-LATEST-BUSINESS'
    });
    await db.database.prepare(`UPDATE integration_api_access_logs
      SET at = '2026-08-29T00:00:00Z',
          id = CASE request_id
            WHEN 'REQ-CURRENT-CLIENT' THEN 'APIL-ZZZ-SAME-TIME'
            WHEN 'REQ-UNVERSIONED-LATEST-BUSINESS' THEN 'APIL-AAA-SAME-TIME'
            ELSE id END
      WHERE request_id IN ('REQ-CURRENT-CLIENT', 'REQ-UNVERSIONED-LATEST-BUSINESS')`).run();
    expect((await listIntegrationApiKeys(db, ['external_api'])).find((key) => key.id === created.id))
      .toEqual(expect.objectContaining({ connectionStatus: 'unverified' }));
    await recordIntegrationApiAccess(db, created, {
      method: 'POST', path: '/api/external/v1/mcp', query: { mcpMethod: 'tools/call', mcpTool: 'cogentia_get_sales_metrics' }, statusCode: 200,
      requestId: 'REQ-CURRENT-CLIENT-RESTORED', clientContractVersion: EXTERNAL_API_CONTRACT_VERSION
    });
    expect((await listIntegrationApiKeys(db, ['external_api'])).find((key) => key.id === created.id))
      .toEqual(expect.objectContaining({ connectionStatus: 'connected' }));
    await recordIntegrationApiAccess(db, created, {
      method: 'POST', path: '/api/external/v1/mcp', query: { mcpMethod: 'tools/call', mcpTool: 'cogentia_get_capabilities' }, statusCode: 200,
      requestId: 'REQ-STALE-CAPABILITIES', clientContractVersion: '2026-08-28.1'
    });
    await db.database.prepare(`UPDATE integration_api_access_logs
      SET at = '2026-08-29T00:01:00Z',
          id = CASE request_id
            WHEN 'REQ-CAPABILITIES' THEN 'APIL-ZZZ-CAP-TIME'
            WHEN 'REQ-STALE-CAPABILITIES' THEN 'APIL-AAA-CAP-TIME'
            ELSE id END
      WHERE request_id IN ('REQ-CAPABILITIES', 'REQ-STALE-CAPABILITIES')`).run();
    expect((await listIntegrationApiKeys(db, ['external_api'])).find((key) => key.id === created.id))
      .toEqual(expect.objectContaining({ connectionStatus: 'stale' }));
    await recordIntegrationApiAccess(db, created, {
      method: 'POST', path: '/api/external/v1/mcp', query: { mcpMethod: 'tools/call', mcpTool: 'cogentia_get_capabilities' }, statusCode: 200,
      requestId: 'REQ-CURRENT-CAPABILITIES-RESTORED', clientContractVersion: EXTERNAL_API_CONTRACT_VERSION
    });
    await recordIntegrationApiAccess(db, created, {
      method: 'POST', path: '/api/external/v1/mcp', query: { mcpMethod: 'tools/call', mcpTool: 'cogentia_get_sales_metrics' }, statusCode: 200,
      requestId: 'REQ-STALE-CLIENT', clientContractVersion: '2026-08-28.1'
    });
    expect((await listIntegrationApiKeys(db, ['external_api'])).find((key) => key.id === created.id))
      .toEqual(expect.objectContaining({ connectionStatus: 'stale' }));
    expect(JSON.stringify(keys)).not.toContain(created.secret);
    expect(JSON.stringify(keys)).not.toContain(unverified.secret);
  });
});
