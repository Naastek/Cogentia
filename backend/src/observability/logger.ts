import pino from 'pino';

/**
 * Keep the logger's default safety net intentionally broader than the fields
 * emitted by request logging. New call sites must still emit allow-listed
 * fields rather than relying on redaction after sensitive data is assembled.
 */
const redactedPaths = [
  'authorization',
  'cookie',
  'cookies',
  'token',
  'tokens',
  'credential',
  'credentials',
  'password',
  'secret',
  'apiKey',
  'request.headers.authorization',
  'request.headers.cookie',
  'request.body',
  'response.body',
  '*.authorization',
  '*.cookie',
  '*.cookies',
  '*.token',
  '*.tokens',
  '*.credential',
  '*.credentials',
  '*.password',
  '*.secret',
  '*.apiKey'
] as const;

export interface StructuredLogger {
  info(object: Record<string, unknown>): void;
  warn(object: Record<string, unknown>): void;
  error(object: Record<string, unknown>): void;
}

export function safeErrorMetadata(error: unknown) {
  const name = error instanceof Error && /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(error.name)
    ? error.name
    : 'UnknownError';
  const candidateCode = error && typeof error === 'object' && 'code' in error
    ? String(error.code)
    : '';
  const code = /^[A-Z0-9_.-]{1,48}$/.test(candidateCode) ? candidateCode : undefined;
  return { name, ...(code ? { code } : {}) };
}

export function createBackendLogger(): StructuredLogger {
  return pino({
    level: process.env.LOG_LEVEL ?? 'info',
    base: undefined,
    redact: {
      paths: [...redactedPaths],
      remove: true
    }
  });
}

export const backendLogger = createBackendLogger();
