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
    it('rejects the deploy-template PostgreSQL password in a production DATABASE_URL', () => {
        process.env.NODE_ENV = 'production';
        process.env.AUTH_SECRET = 'a-production-secret-that-is-longer-than-32-characters';
        process.env.DATABASE_URL = 'postgresql://custom:replace-with-strong-postgres-password@postgres:5432/custom';
        expect(() => loadConfig()).toThrow(/DATABASE_URL must be a non-placeholder PostgreSQL connection string/);
    });
    it.each([
        'postgresql://cogentia:change-me@db:5432/cogentia',
        'postgresql://cogentia:change%2Dme@db:5432/cogentia',
        'postgres://custom:changeme@db:5432/custom',
        'postgresql://custom:replace%2Dwith%2Dstrong%2Dpostgres%2Dpassword@db:5432/custom',
        'postgresql://custom:prefix-replace-with-strong-postgres-password-suffix@db:5432/custom'
    ])('rejects placeholder passwords embedded in production DATABASE_URL variants: %s', (databaseUrl) => {
        process.env.NODE_ENV = 'production';
        process.env.AUTH_SECRET = 'a-production-secret-that-is-longer-than-32-characters';
        process.env.DATABASE_URL = databaseUrl;
        expect(() => loadConfig()).toThrow(/DATABASE_URL must be a non-placeholder PostgreSQL connection string/);
    });
    it.each([
        'postgresql://user:%E0%A4%A@db:5432/database',
        'postgresql://user:strong-password@db:not-a-port/database',
        'postgresql://user:strong-password@:5432/database'
    ])('rejects malformed production DATABASE_URL: %s', (databaseUrl) => {
        process.env.NODE_ENV = 'production';
        process.env.AUTH_SECRET = 'a-production-secret-that-is-longer-than-32-characters';
        process.env.DATABASE_URL = databaseUrl;
        expect(() => loadConfig()).toThrow(/DATABASE_URL must be a valid PostgreSQL connection string/);
    });
    it('accepts a valid production DATABASE_URL with an encoded strong password', () => {
        process.env.NODE_ENV = 'production';
        process.env.AUTH_SECRET = 'a-production-secret-that-is-longer-than-32-characters';
        process.env.DATABASE_URL = 'postgresql://custom:strong%2Fpass%23word%3F100%25@db:5432/custom';
        expect(loadConfig().databaseUrl).toBe(process.env.DATABASE_URL);
    });
    it('builds an encoded PostgreSQL URL from discrete parameters containing reserved password characters', () => {
        process.env.NODE_ENV = 'production';
        process.env.AUTH_SECRET = 'a-production-secret-that-is-longer-than-32-characters';
        delete process.env.DATABASE_URL;
        process.env.PGHOST = 'postgres';
        process.env.PGPORT = '5432';
        process.env.PGUSER = 'special_user';
        process.env.PGPASSWORD = 'strong/pass#word?100%';
        process.env.PGDATABASE = 'special_database';
        const databaseUrl = loadConfig().databaseUrl;
        expect(databaseUrl).toContain('strong%2Fpass%23word%3F100%25');
        const parsed = new URL(databaseUrl);
        expect(decodeURIComponent(parsed.password)).toBe('strong/pass#word?100%');
        expect(parsed.hostname).toBe('postgres');
        expect(parsed.pathname).toBe('/special_database');
    });
    it('falls back to safe defaults when PORT or token TTL are non-numeric', () => {
        process.env.NODE_ENV = 'test';
        process.env.PORT = 'not-a-number';
        process.env.AUTH_TOKEN_TTL_SECONDS = 'abc';
        const config = loadConfig();
        expect(config.port).toBe(8787);
        expect(config.authTokenTtlSeconds).toBe(90 * 60);
        expect(Number.isFinite(config.authTokenTtlSeconds)).toBe(true);
    });
});
