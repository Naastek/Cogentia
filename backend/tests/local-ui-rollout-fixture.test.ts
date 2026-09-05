import { describe, expect, it } from 'vitest';
import { assertLocalUiRolloutFixtureTarget, assertLocalUiRolloutHealth } from '../scripts/seed-local-ui-rollout-fixture.js';

const safeEnvironment = {
  CONFIRM_LOCAL_UI_ROLLOUT_FIXTURE: 'YES',
  NODE_ENV: 'development',
  COMPOSE_PROJECT_NAME: 'cogentia-local',
  PGHOST: '127.0.0.1',
  PGDATABASE: 'cogentia-reconciliation-local',
  API_BASE_URL: 'http://127.0.0.1:18787'
};

describe('local UI rollout fixture guard', () => {
  it('accepts only an explicitly confirmed local API target', () => {
    expect(() => assertLocalUiRolloutFixtureTarget(safeEnvironment)).not.toThrow();
    expect(() => assertLocalUiRolloutHealth(200, { data: { status: 'ready', environment: 'development' } })).not.toThrow();
  });

  it('rejects missing confirmation, non-local compose targets, remote APIs, production, and unavailable health', () => {
    expect(() => assertLocalUiRolloutFixtureTarget({ ...safeEnvironment, CONFIRM_LOCAL_UI_ROLLOUT_FIXTURE: undefined })).toThrow(/CONFIRM/);
    expect(() => assertLocalUiRolloutFixtureTarget({ ...safeEnvironment, COMPOSE_PROJECT_NAME: 'cogentia-staging' })).toThrow(/COMPOSE/);
    expect(() => assertLocalUiRolloutFixtureTarget({ ...safeEnvironment, API_BASE_URL: 'https://staging.example.test' })).toThrow(/loopback/);
    expect(() => assertLocalUiRolloutFixtureTarget({ ...safeEnvironment, NODE_ENV: 'production' })).toThrow(/production/);
    expect(() => assertLocalUiRolloutHealth(503, { error: { code: 'DATABASE_UNAVAILABLE' } })).toThrow(/ready development/);
  });
});
