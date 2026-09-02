import { describe, expect, it } from 'vitest';
import { assertLocalContentObjectClassificationFixtureTarget } from './seed-local-content-object-classification-fixture.js';

const safeEnvironment = {
  CONFIRM_LOCAL_CONTENT_OBJECT_CLASSIFICATION_FIXTURE: 'YES',
  NODE_ENV: 'development',
  PGHOST: '127.0.0.1',
  PGDATABASE: 'cogentia_content_local'
};

describe('content object-classification local acceptance fixture guard', () => {
  it('accepts only an explicitly confirmed loopback local database', () => {
    expect(() => assertLocalContentObjectClassificationFixtureTarget(safeEnvironment)).not.toThrow();
    expect(() => assertLocalContentObjectClassificationFixtureTarget({ ...safeEnvironment, PGHOST: '::1' })).not.toThrow();
  });

  it('rejects production, non-Cogentia local databases, broad names, remote hosts, and DATABASE_URL', () => {
    expect(() => assertLocalContentObjectClassificationFixtureTarget({ ...safeEnvironment, NODE_ENV: 'production' })).toThrow(/production/);
    expect(() => assertLocalContentObjectClassificationFixtureTarget({ ...safeEnvironment, PGDATABASE: 'other_project_local' })).toThrow(/Cogentia-owned/);
    expect(() => assertLocalContentObjectClassificationFixtureTarget({ ...safeEnvironment, PGDATABASE: 'cogentia' })).toThrow(/Cogentia-owned/);
    expect(() => assertLocalContentObjectClassificationFixtureTarget({ ...safeEnvironment, PGDATABASE: 'cogentia_local_staging' })).toThrow(/Cogentia-owned/);
    expect(() => assertLocalContentObjectClassificationFixtureTarget({ ...safeEnvironment, PGHOST: '10.0.0.8' })).toThrow(/PGHOST/);
    expect(() => assertLocalContentObjectClassificationFixtureTarget({ ...safeEnvironment, DATABASE_URL: 'postgresql://localhost/cogentia_content_local' })).toThrow(/DATABASE_URL/);
  });
});
