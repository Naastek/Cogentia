import { describe, expect, it } from 'vitest';
import { assertLocalExternalContentApiFixtureTarget } from '../scripts/seed-local-external-content-api-fixture.js';

describe('local external content API acceptance fixture guard', () => {
  const valid = {
    CONFIRM_LOCAL_EXTERNAL_CONTENT_API_FIXTURE: 'YES',
    NODE_ENV: 'development',
    PGHOST: '127.0.0.1',
    PGDATABASE: 'cogentia-external-content-local'
  } as NodeJS.ProcessEnv;

  it('accepts only an explicitly confirmed loopback Cogentia local database', () => {
    expect(() => assertLocalExternalContentApiFixtureTarget(valid)).not.toThrow();
    expect(() => assertLocalExternalContentApiFixtureTarget({ ...valid, CONFIRM_LOCAL_EXTERNAL_CONTENT_API_FIXTURE: undefined })).toThrow(/CONFIRM_LOCAL_EXTERNAL_CONTENT_API_FIXTURE/);
    expect(() => assertLocalExternalContentApiFixtureTarget({ ...valid, NODE_ENV: 'production' })).toThrow(/NODE_ENV=production/);
    expect(() => assertLocalExternalContentApiFixtureTarget({ ...valid, PGHOST: 'db.example.test' })).toThrow(/PGHOST/);
    expect(() => assertLocalExternalContentApiFixtureTarget({ ...valid, PGDATABASE: 'cogentia-staging' })).toThrow(/PGDATABASE/);
    expect(() => assertLocalExternalContentApiFixtureTarget({ ...valid, DATABASE_URL: 'postgres://example.invalid/not-allowed' })).toThrow(/DATABASE_URL/);
  });
});
