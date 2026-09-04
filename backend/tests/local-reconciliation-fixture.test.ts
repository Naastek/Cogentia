import { describe, expect, it } from 'vitest';
import { assertLocalReconciliationFixtureTarget } from '../scripts/seed-local-reconciliation-fixture.js';

const safeEnvironment = {
  CONFIRM_LOCAL_RECONCILIATION_FIXTURE: 'YES',
  NODE_ENV: 'development',
  COMPOSE_PROJECT_NAME: 'cogentia-local',
  PGHOST: '127.0.0.1',
  PGDATABASE: 'cogentia-reconciliation-local'
};

describe('local reconciliation acceptance fixture guard', () => {
  it('accepts only an explicitly confirmed Cogentia local target', () => {
    expect(() => assertLocalReconciliationFixtureTarget(safeEnvironment)).not.toThrow();
    expect(() => assertLocalReconciliationFixtureTarget({ ...safeEnvironment, PGHOST: '::1' })).not.toThrow();
  });

  it('rejects unconfirmed, remote, staging, production, non-isolated, and DATABASE_URL targets', () => {
    expect(() => assertLocalReconciliationFixtureTarget({ ...safeEnvironment, CONFIRM_LOCAL_RECONCILIATION_FIXTURE: 'NO' })).toThrow(/CONFIRM/);
    expect(() => assertLocalReconciliationFixtureTarget({ ...safeEnvironment, COMPOSE_PROJECT_NAME: 'cogentia' })).toThrow(/COMPOSE/);
    expect(() => assertLocalReconciliationFixtureTarget({ ...safeEnvironment, PGDATABASE: 'cogentia-local' })).toThrow(/PGDATABASE/);
    expect(() => assertLocalReconciliationFixtureTarget({ ...safeEnvironment, PGHOST: '10.0.0.8' })).toThrow(/PGHOST/);
    expect(() => assertLocalReconciliationFixtureTarget({ ...safeEnvironment, NODE_ENV: 'production' })).toThrow(/production/);
    expect(() => assertLocalReconciliationFixtureTarget({ ...safeEnvironment, DATABASE_URL: 'postgresql://127.0.0.1/cogentia-reconciliation-local' })).toThrow(/DATABASE_URL/);
  });
});
