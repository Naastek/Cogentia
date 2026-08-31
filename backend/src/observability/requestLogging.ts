import type { NextFunction, Request, Response } from 'express';
import { backendLogger, type StructuredLogger } from './logger.js';
import { loggableRequestId } from './requestId.js';

const safeMethods = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
const safeRoutePattern = /^\/[A-Za-z0-9_./:-]*$/;

export interface RequestLoggingOptions {
  logger?: Pick<StructuredLogger, 'info'>;
  now?: () => number;
}

function safeMethod(value: string) {
  return safeMethods.has(value) ? value : 'OTHER';
}

/**
 * A route template is developer-authored. Never fall back to request.path:
 * unmatched paths can contain identifiers or other user-provided data.
 */
function normalizedRoute(request: Request) {
  const routePath = request.route?.path;
  if (typeof routePath !== 'string') return 'unmatched';
  const route = `${request.baseUrl}${routePath}`;
  return safeRoutePattern.test(route) ? route : 'unmatched';
}

function safeErrorMetadata(statusCode: number) {
  return statusCode >= 500 ? { kind: 'server_error' } : undefined;
}

export function requestLogging(options: RequestLoggingOptions = {}) {
  const logger = options.logger ?? backendLogger;
  const now = options.now ?? Date.now;
  const enabled = options.logger !== undefined || process.env.NODE_ENV !== 'test';

  return (request: Request, response: Response, next: NextFunction) => {
    if (!enabled) {
      next();
      return;
    }
    const startedAt = now();
    response.once('finish', () => {
      const statusCode = response.statusCode;
      const error = safeErrorMetadata(statusCode);
      logger.info({
        event: 'http_request_completed',
        requestId: loggableRequestId(response.locals.requestId),
        method: safeMethod(request.method),
        route: normalizedRoute(request),
        statusCode,
        durationMs: Math.max(0, now() - startedAt),
        ...(error ? { error } : {})
      });
    });
    next();
  };
}
