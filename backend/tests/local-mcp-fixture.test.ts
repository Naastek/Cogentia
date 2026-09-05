import { describe, expect, it } from 'vitest';
import { assertLocalMcpFixtureTarget, assertLocalMcpHealth } from '../scripts/seed-local-mcp-fixture.js';

const localTarget = {
  CONFIRM_LOCAL_MCP_FIXTURE: 'YES', COMPOSE_PROJECT_NAME: 'cogentia-local',
  NODE_ENV: 'development', PGHOST: '127.0.0.1', PGDATABASE: 'cogentia-local', API_BASE_URL: 'http://127.0.0.1:50502'
};

describe('MCP local acceptance fixture boundary', () => {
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
