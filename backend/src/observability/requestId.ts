import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

const uuidPattern = '[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const safeRequestIdPattern = new RegExp(
  `^(?:req-${uuidPattern}|${uuidPattern})$`,
  'i'
);

/** Accept only known correlation-ID shapes so client-controlled tokens or PII cannot become log fields. */
export function isSafeRequestId(value: unknown): value is string {
  return typeof value === 'string' && safeRequestIdPattern.test(value);
}

export function loggableRequestId(value: unknown) {
  return isSafeRequestId(value) ? value : 'unavailable';
}

export function requestIdContext(request: Request, response: Response, next: NextFunction) {
  const incoming = request.header('x-request-id');
  response.locals.requestId = isSafeRequestId(incoming) ? incoming : `req-${randomUUID()}`;
  next();
}
