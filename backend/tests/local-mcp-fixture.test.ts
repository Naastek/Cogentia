import { afterEach, describe, expect, it, vi } from 'vitest';
import { assertLocalMcpFixtureTarget, assertLocalMcpHealth, ensureOutboundWarehouse, structured } from '../scripts/seed-local-mcp-fixture.js';

const localTarget = {
  CONFIRM_LOCAL_MCP_FIXTURE: 'YES', COMPOSE_PROJECT_NAME: 'cogentia-local',
  NODE_ENV: 'development', PGHOST: '127.0.0.1', PGDATABASE: 'cogentia-local', API_BASE_URL: 'http://127.0.0.1:50502'
};

describe('MCP local acceptance fixture boundary', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('fails acceptance on MCP tool errors or missing success envelopes, including text-only results', () => {
    const failure = { error: { code: 'MISSING_SCOPE', message: 'Missing required scope.' } };
    const success = { data: { rows: [] }, meta: { apiContract: { version: '2026-09-07.1' } } };
    for (const result of [
      { isError: true, structuredContent: failure },
      { isError: true, structuredContent: success },
      { structuredContent: failure },
      { content: [{ type: 'text', text: JSON.stringify(failure) }] },
      { structuredContent: { data: [] } },
      { content: [] }
    ]) expect(() => structured(result)).toThrow(/MCP tool/);
    expect(structured({ structuredContent: success })).toEqual(success);
    expect(structured({ content: [{ type: 'text', text: JSON.stringify(success) }] })).toEqual(success);
  });

  const storedFixture = () => ({
    version: 1 as const, generatedAt: '', apiBaseUrl: localTarget.API_BASE_URL,
    accounts: {}, keys: {}, ids: { warehouseId: 'WH-AH-CZ' }
  });

  it('creates a dedicated warehouse instead of replacing snapshots in an existing ordinary warehouse', async () => {
    const ordinary = [
      { id: 'WH-AH-CZ', name: '安徽滁州润佳仓', status: '启用' },
      { id: 'WH-OTHER', name: '润佳其他仓', status: '启用' }
    ];
    const dedicated = { id: 'WH-LOCAL-MCP-RUNJIA', code: 'LOCAL-MCP-RUNJIA', name: '本地验收 MCP 润佳仓', status: '启用' };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: ordinary })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ data: dedicated }), { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);
    const stored = storedFixture();
    expect(await ensureOutboundWarehouse(localTarget.API_BASE_URL, 'local-test-token', stored)).toBe(dedicated.id);
    expect(stored.ids.warehouseId).toBe(dedicated.id);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const creation = fetchMock.mock.calls[1][1] as RequestInit;
    expect(creation.method).toBe('POST');
    expect(JSON.parse(String(creation.body))).toMatchObject({ code: dedicated.code, name: dedicated.name });
  });

  it('reuses only its dedicated warehouse and refuses a conflicting fixture code without writing', async () => {
    for (const name of ['本地验收 MCP 润佳仓', '普通仓库']) {
      const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: [
        { id: 'WH-LOCAL-MCP-RUNJIA', code: 'LOCAL-MCP-RUNJIA', name, status: '启用' }
      ] })));
      vi.stubGlobal('fetch', fetchMock);
      const result = ensureOutboundWarehouse(localTarget.API_BASE_URL, 'local-test-token', storedFixture());
      if (name === '普通仓库') await expect(result).rejects.toThrow(/Refusing/);
      else await expect(result).resolves.toBe('WH-LOCAL-MCP-RUNJIA');
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  });

  it('rejects unhealthy or non-development APIs even behind a loopback port forward', () => {
    expect(() => assertLocalMcpHealth(200, { data: { environment: 'development' } })).not.toThrow();
    for (const environment of ['production', 'staging', undefined]) {
      expect(() => assertLocalMcpHealth(200, { data: { environment } })).toThrow(/Refusing/);
    }
    expect(() => assertLocalMcpHealth(503, { data: { environment: 'development' } })).toThrow(/Refusing/);
  });
  it('requires explicit opt-in and rejects production, remote and ambiguous targets before any writes', () => {
    expect(() => assertLocalMcpFixtureTarget(localTarget)).not.toThrow();
    for (const overrides of [
      { CONFIRM_LOCAL_MCP_FIXTURE: undefined }, { NODE_ENV: 'production' },
      { COMPOSE_PROJECT_NAME: 'cogentia-staging' }, { PGHOST: 'example.com' },
      { PGDATABASE: 'cogentia' }, { PGDATABASE: 'cogentia-staging-local' },
      { DATABASE_URL: 'postgresql://127.0.0.1/cogentia-local' },
      { API_BASE_URL: 'https://example.com' }, { API_BASE_URL: 'http://example.com' },
      { API_BASE_URL: 'http://user:password@127.0.0.1:50502' }
    ]) expect(() => assertLocalMcpFixtureTarget({ ...localTarget, ...overrides })).toThrow(/Refusing/);
  });
});
