import { describe, expect, it } from 'vitest';
import { assertLocalRolesFixtureTarget } from '../scripts/seed-local-roles-fixture.js';

const safeEnvironment = {
  CONFIRM_LOCAL_ROLES_FIXTURE: 'YES',
  NODE_ENV: 'development',
  COMPOSE_PROJECT_NAME: 'cogentia-local',
  PGHOST: '127.0.0.1',
  PGDATABASE: 'cogentia-roles-local',
  API_BASE_URL: 'http://127.0.0.1:3001'
};

describe('local roles acceptance fixture guard', () => {
  it('accepts only an explicitly confirmed, isolated loopback target', () => {
    expect(() => assertLocalRolesFixtureTarget(safeEnvironment)).not.toThrow();
    expect(() => assertLocalRolesFixtureTarget({ ...safeEnvironment, PGHOST: '::1', API_BASE_URL: 'http://[::1]:3001' })).not.toThrow();
  });

  it('rejects the default-off, production, non-local, non-isolated, and remote API targets', () => {
    expect(() => assertLocalRolesFixtureTarget({ ...safeEnvironment, CONFIRM_LOCAL_ROLES_FIXTURE: undefined })).toThrow(/CONFIRM_LOCAL_ROLES_FIXTURE/);
    expect(() => assertLocalRolesFixtureTarget({ ...safeEnvironment, COMPOSE_PROJECT_NAME: 'cogentia' })).toThrow(/COMPOSE_PROJECT_NAME/);
    expect(() => assertLocalRolesFixtureTarget({ ...safeEnvironment, PGDATABASE: 'cogentia-local' })).toThrow(/PGDATABASE/);
    expect(() => assertLocalRolesFixtureTarget({ ...safeEnvironment, PGHOST: '10.0.0.8' })).toThrow(/PGHOST/);
    expect(() => assertLocalRolesFixtureTarget({ ...safeEnvironment, NODE_ENV: 'production' })).toThrow(/production/);
    expect(() => assertLocalRolesFixtureTarget({ ...safeEnvironment, API_BASE_URL: 'https://staging.example.test' })).toThrow(/API_BASE_URL/);
    expect(() => assertLocalRolesFixtureTarget({ ...safeEnvironment, DATABASE_URL: 'postgresql://127.0.0.1/cogentia-roles-local' })).toThrow(/DATABASE_URL/);
  });
});
