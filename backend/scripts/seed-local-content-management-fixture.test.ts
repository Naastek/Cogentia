import { describe, expect, it } from 'vitest';
import { assertLocalFixtureTarget } from './seed-local-content-management-fixture.js';

const safeEnvironment = {
  CONFIRM_LOCAL_CONTENT_MANAGEMENT_FIXTURE: 'YES',
  NODE_ENV: 'development',
  PGHOST: '127.0.0.1',
  PGDATABASE: 'cogentia_content_local'
};

describe('content-management local acceptance fixture guard', () => {
  it('accepts only an explicitly confirmed loopback local database', () => {
    expect(() => assertLocalFixtureTarget(safeEnvironment)).not.toThrow();
    expect(() => assertLocalFixtureTarget({ ...safeEnvironment, PGHOST: '::1' })).not.toThrow();
  });

  it('rejects production, non-Cogentia local databases, broad names, remote hosts, and DATABASE_URL', () => {
    expect(() => assertLocalFixtureTarget({ ...safeEnvironment, NODE_ENV: 'production' })).toThrow(/production/);
    expect(() => assertLocalFixtureTarget({ ...safeEnvironment, PGDATABASE: 'other_project_local' })).toThrow(/Cogentia-owned/);
    expect(() => assertLocalFixtureTarget({ ...safeEnvironment, PGDATABASE: 'cogentia' })).toThrow(/Cogentia-owned/);
    expect(() => assertLocalFixtureTarget({ ...safeEnvironment, PGDATABASE: 'cogentia_local_staging' })).toThrow(/Cogentia-owned/);
    expect(() => assertLocalFixtureTarget({ ...safeEnvironment, PGHOST: '10.0.0.8' })).toThrow(/PGHOST/);
    expect(() => assertLocalFixtureTarget({ ...safeEnvironment, DATABASE_URL: 'postgresql://localhost/cogentia_content_local' })).toThrow(/DATABASE_URL/);
  });
});
