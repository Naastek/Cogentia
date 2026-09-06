import { describe, expect, it } from 'vitest';
import { assertLocalPreviewDatabaseIdentity, assertLocalPreviewFixtureTarget, localPreviewRequestSafety, localPreviewRequestTimeoutMs, previewApiBaseUrl } from './prepare-local-preview-accounts.js';

const safeEnvironment = {
  CONFIRM_LOCAL_PREVIEW_FIXTURE: 'YES',
  NODE_ENV: 'development',
  PGHOST: '127.0.0.1',
  PGDATABASE: 'cogentia-reconciliation-local',
  COMPOSE_PROJECT_NAME: 'cogentia-local',
  API_BASE_URL: 'http://127.0.0.1:18948'
};

describe('local preview account fixture guard', () => {
  it('accepts the explicitly enabled reconciliation-local target only', () => {
    expect(() => assertLocalPreviewFixtureTarget(safeEnvironment)).not.toThrow();
    expect(previewApiBaseUrl(safeEnvironment)).toBe('http://127.0.0.1:18948');
  });

  it('rejects an unconfirmed, non-development, non-local, or unexpected API target', () => {
    expect(() => assertLocalPreviewFixtureTarget({ ...safeEnvironment, CONFIRM_LOCAL_PREVIEW_FIXTURE: undefined })).toThrow(/CONFIRM_LOCAL_PREVIEW_FIXTURE/);
    expect(() => assertLocalPreviewFixtureTarget({ ...safeEnvironment, NODE_ENV: 'production' })).toThrow(/development/);
    expect(() => assertLocalPreviewFixtureTarget({ ...safeEnvironment, PGHOST: 'localhost' })).toThrow(/PGHOST/);
    expect(() => assertLocalPreviewFixtureTarget({ ...safeEnvironment, PGHOST: '10.0.0.8' })).toThrow(/PGHOST/);
    expect(() => assertLocalPreviewFixtureTarget({ ...safeEnvironment, PGDATABASE: 'cogentia-local' })).toThrow(/PGDATABASE/);
    expect(() => assertLocalPreviewFixtureTarget({ ...safeEnvironment, COMPOSE_PROJECT_NAME: 'other' })).toThrow(/COMPOSE_PROJECT_NAME/);
    expect(() => assertLocalPreviewFixtureTarget({ ...safeEnvironment, API_BASE_URL: 'http://localhost:18948' })).toThrow(/API_BASE_URL/);
    expect(() => assertLocalPreviewFixtureTarget({ ...safeEnvironment, API_BASE_URL: 'http://127.0.0.1' })).toThrow(/API_BASE_URL/);
    expect(() => assertLocalPreviewFixtureTarget({ ...safeEnvironment, API_BASE_URL: 'https://127.0.0.1:18948' })).toThrow(/API_BASE_URL/);
    expect(() => assertLocalPreviewFixtureTarget({ ...safeEnvironment, DATABASE_URL: 'postgresql://127.0.0.1/cogentia-reconciliation-local' })).toThrow(/DATABASE_URL/);
  });

  it('requires the backend to prove its active database identity before credentials are used', () => {
    expect(() => assertLocalPreviewDatabaseIdentity({ data: { eligible: true, databaseName: 'cogentia-reconciliation-local' } })).not.toThrow();
    expect(() => assertLocalPreviewDatabaseIdentity({ data: { eligible: false, databaseName: 'cogentia-reconciliation-local' } })).toThrow(/database identity/);
    expect(() => assertLocalPreviewDatabaseIdentity({ data: { eligible: true, databaseName: 'cogentia-local' } })).toThrow(/database identity/);
  });

  it('refuses redirects and bounds every local API request', () => {
    const safety = localPreviewRequestSafety();
    expect(safety.redirect).toBe('error');
    expect(safety.signal).toBeInstanceOf(AbortSignal);
    expect(localPreviewRequestTimeoutMs).toBe(10_000);
  });
});
