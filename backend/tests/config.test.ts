import { describe, expect, it, afterEach } from 'vitest';
import { loadConfig } from '../src/config.js';

describe('backend config safety', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it.each([
    'replace-with-staging-only-random-string',
    'TODO-set-strong-random-secret-before-use'
  ])('rejects placeholder auth secret %s in production', (placeholderSecret) => {
    process.env.NODE_ENV = 'production';
    process.env.AUTH_SECRET = placeholderSecret;

    expect(() => loadConfig()).toThrow(/AUTH_SECRET must be a non-placeholder production secret/);
  });

  it('rejects short auth secrets in production', () => {
    process.env.NODE_ENV = 'production';
    process.env.AUTH_SECRET = 'short-secret';

    expect(() => loadConfig()).toThrow(/AUTH_SECRET must be a non-placeholder production secret/);
  });

  it('falls back to safe defaults when PORT or token TTL are non-numeric', () => {
    process.env.NODE_ENV = 'development';
    process.env.PORT = 'not-a-number';
    process.env.AUTH_TOKEN_TTL_SECONDS = 'abc';

    const config = loadConfig();

    expect(config.port).toBe(8787);
    expect(config.authTokenTtlSeconds).toBe(60 * 60 * 8);
    expect(Number.isFinite(config.authTokenTtlSeconds)).toBe(true);
  });
});
