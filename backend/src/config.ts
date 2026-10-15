import { createHash } from 'node:crypto';

export interface BackendConfig {
  port: number;
  corsOrigin: string;
  environment: string;
  databaseUrl: string;
  authSecret: string;
  authTokenTtlSeconds: number;
  integrationWritesEnabled: boolean;
  outboundSourceReferencesEnabled: boolean;
  integrationCredentialsKey: Buffer;
  aiAnalysis: AiAnalysisConfig;
}

export interface AiAnalysisConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
  timeoutMs: number;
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

const placeholderDatabaseUrls = new Set([
  'postgresql://user:password@localhost:5432/database',
  'postgresql://cogentia:change-me@postgres:5432/cogentia',
  'replace-with-production-database-url'
]);

function isPlaceholderDatabaseUrl(databaseUrl: string) {
  return placeholderDatabaseUrls.has(databaseUrl);
}

const placeholderDatabasePasswords = new Set(['change-me', 'changeme', 'replace-with-strong-postgres-password']);

function isPlaceholderDatabasePassword(password: string) {
  return placeholderDatabasePasswords.has(password) || password.includes('replace-with-strong-postgres-password');
}

function resolveDiscreteDatabaseUrl(environment: string) {
  const production = environment === 'production';
  const host = process.env.PGHOST?.trim() || (production ? '' : '127.0.0.1');
  const port = process.env.PGPORT?.trim() || '5432';
  const user = process.env.PGUSER?.trim() || (production ? '' : 'cogentia');
  const password = process.env.PGPASSWORD ?? (production ? '' : 'cogentia');
  const database = process.env.PGDATABASE?.trim() || (production ? '' : 'cogentia');
  if (!host || !user || !password || !database) {
    throw new Error('PGHOST, PGUSER, PGPASSWORD, and PGDATABASE are required when DATABASE_URL is not set in production.');
  }
  if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    throw new Error('PGPORT must be a valid PostgreSQL port.');
  }
  if (production && isPlaceholderDatabasePassword(password)) {
    throw new Error('PGPASSWORD must be a non-placeholder PostgreSQL password in production.');
  }
  const encodedHost = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
  return `postgresql://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${encodedHost}:${port}/${encodeURIComponent(database)}`;
}

function resolveDatabaseUrl(environment: string) {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (databaseUrl) {
    if (!databaseUrl.startsWith('postgres://') && !databaseUrl.startsWith('postgresql://')) {
      throw new Error('DATABASE_URL must use the postgres:// or postgresql:// scheme.');
    }
    let parsed: URL;
    try {
      parsed = new URL(databaseUrl);
      if (!parsed.hostname || !parsed.username || !parsed.pathname || parsed.pathname === '/') {
        throw new Error('incomplete PostgreSQL URL');
      }
    }
    catch {
      throw new Error('DATABASE_URL must be a valid PostgreSQL connection string.');
    }
    if (environment === 'production') {
      let password: string;
      try {
        password = decodeURIComponent(parsed.password);
      }
      catch {
        throw new Error('DATABASE_URL must be a valid PostgreSQL connection string.');
      }
      if (!password || isPlaceholderDatabaseUrl(databaseUrl) || isPlaceholderDatabasePassword(password)) {
        throw new Error('DATABASE_URL must be a non-placeholder PostgreSQL connection string in production.');
      }
    }
    return databaseUrl;
  }
  return resolveDiscreteDatabaseUrl(environment);
}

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

function resolveIntegrationCredentialsKey(environment: string, authSecret: string, integrationWritesEnabled: boolean) {
  const configured = process.env.INTEGRATION_CREDENTIALS_KEY?.trim();
  if (configured) {
    const isHex = /^[a-f0-9]{64}$/i.test(configured);
    const isBase64Url = /^[A-Za-z0-9_-]{43}$/.test(configured);
    const decoded = isHex
      ? Buffer.from(configured, 'hex')
      : isBase64Url
        ? Buffer.from(configured, 'base64url')
        : Buffer.alloc(0);
    if (decoded.length !== 32 || new Set(decoded).size < 4) {
      throw new Error('INTEGRATION_CREDENTIALS_KEY must be a non-repeating random 32-byte hex or base64url value.');
    }
    return decoded;
  }
  if (environment === 'production' && integrationWritesEnabled) {
    throw new Error('INTEGRATION_CREDENTIALS_KEY is required when integration writes are enabled in production.');
  }
  return createHash('sha256').update(`cogentia-integration-credentials-dev:${authSecret}`).digest();
}

function resolveAiAnalysisConfig(environment: string): AiAnalysisConfig {
  const apiKey = (process.env.AI_API_KEY ?? process.env.OPENAI_API_KEY ?? '').trim();
  const configuredBaseUrl = (process.env.AI_API_BASE_URL ?? process.env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1').trim();
  let baseUrl: URL;
  try {
    baseUrl = new URL(configuredBaseUrl);
  }
  catch {
    throw new Error('AI_API_BASE_URL must be a valid HTTP(S) URL.');
  }
  if (!['http:', 'https:'].includes(baseUrl.protocol) || baseUrl.username || baseUrl.password || baseUrl.search || baseUrl.hash) {
    throw new Error('AI_API_BASE_URL must be an HTTP(S) origin/path without credentials, query, or hash.');
  }
  if (environment === 'production' && apiKey && baseUrl.protocol !== 'https:') {
    throw new Error('AI_API_BASE_URL must use HTTPS when AI_API_KEY is configured in production.');
  }
  return {
    apiKey,
    baseUrl: baseUrl.toString().replace(/\/$/, ''),
    model: (process.env.AI_MODEL ?? process.env.OPENAI_MODEL ?? 'gpt-6-astra').trim() || 'gpt-6-astra',
    timeoutMs: positiveIntEnv(process.env.AI_TIMEOUT_MS, 30_000)
  };
}

export function loadConfig(): BackendConfig {
  const environment = process.env.NODE_ENV ?? 'development';
  const authSecret = resolveAuthSecret(environment);
  const integrationWritesEnabled = process.env.ENABLE_INTEGRATION_WRITES === 'true';
  return {
    port: positiveIntEnv(process.env.PORT, 8787),
    corsOrigin: process.env.CORS_ORIGIN ?? 'http://127.0.0.1:5173',
    environment,
    databaseUrl: resolveDatabaseUrl(environment),
    authSecret,
    authTokenTtlSeconds: positiveIntEnv(process.env.AUTH_TOKEN_TTL_SECONDS, 90 * 60),
    integrationWritesEnabled,
    outboundSourceReferencesEnabled: process.env.ENABLE_OUTBOUND_SOURCE_REFERENCES === 'true',
    integrationCredentialsKey: resolveIntegrationCredentialsKey(environment, authSecret, integrationWritesEnabled),
    aiAnalysis: resolveAiAnalysisConfig(environment)
  };
}
