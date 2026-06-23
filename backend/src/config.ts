import { resolve } from 'node:path';

export interface BackendConfig {
  port: number;
  corsOrigin: string;
  environment: string;
  dbPath: string;
  authSecret: string;
  authTokenTtlSeconds: number;
}

function defaultDbPath() {
  const cwd = process.cwd();
  return resolve(cwd, cwd.endsWith('backend') ? 'data/staging.sqlite' : 'backend/data/staging.sqlite');
}

/**
 * Parse a positive-integer environment variable, falling back to a safe default
 * when it is missing or non-numeric. Without this guard an invalid PORT or
 * AUTH_TOKEN_TTL_SECONDS becomes NaN, which silently produces tokens whose `exp`
 * serializes to null — making every freshly issued token instantly invalid and
 * locking all users out with no obvious cause.
 */
function positiveIntEnv(value: string | undefined, fallback: number) {
  if (value === undefined || value.trim() === '') {
    return fallback;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

let didWarnDevSecret = false;
const placeholderAuthSecrets = new Set([
  'replace-with-staging-only-random-string',
  'dev-only-staging-auth-secret-change-before-production',
  'change-me',
  'change-me-in-production',
  'changeme',
  'TODO-set-strong-random-secret-before-use'
]);

function resolveAuthSecret(environment: string) {
  const secret = process.env.AUTH_SECRET;
  if (secret) {
    if (environment === 'production' && (placeholderAuthSecrets.has(secret) || secret.length < 32)) {
      throw new Error('AUTH_SECRET must be a non-placeholder production secret with at least 32 characters.');
    }
    return secret;
  }

  if (environment === 'production') {
    throw new Error('AUTH_SECRET is required in production.');
  }

  if (environment !== 'test' && !didWarnDevSecret) {
    didWarnDevSecret = true;
    console.warn('[auth] AUTH_SECRET 未配置，当前仅使用开发环境临时签名密钥。请勿用于生产环境。');
  }

  return 'dev-only-staging-auth-secret-change-before-production';
}

export function loadConfig(): BackendConfig {
  const environment = process.env.NODE_ENV ?? 'development';
  return {
    port: positiveIntEnv(process.env.PORT, 8787),
    corsOrigin: process.env.CORS_ORIGIN ?? 'http://127.0.0.1:5173',
    environment,
    dbPath: process.env.DB_PATH ?? defaultDbPath(),
    authSecret: resolveAuthSecret(environment),
    authTokenTtlSeconds: positiveIntEnv(process.env.AUTH_TOKEN_TTL_SECONDS, 60 * 60 * 8)
  };
}
