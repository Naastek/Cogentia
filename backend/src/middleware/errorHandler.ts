import type { NextFunction, Request, Response } from 'express';
import { sendError } from '../types.js';

export function notFound(_request: Request, response: Response) {
  sendError(response, 404, 'NOT_FOUND', 'Route not found');
}

/**
 * Domain validation errors are thrown by the repositories/workflows as
 * `new Error('<STABLE_CODE>')`. They represent client input problems (HTTP 4xx),
 * not server faults, so we translate the known codes into clean 400 envelopes
 * with stable Chinese messages instead of leaking them through the generic
 * 500 path. Any error message not listed here is treated as an unexpected
 * server fault and the raw message is NEVER returned to the client.
 */
const domainValidationErrors: Record<string, { status: number; message: string }> = {
  INVALID_NUMERIC_VALUE: { status: 400, message: '数值字段必须是有效的非负数字；空字段不会按 0 保存。' },
  INVALID_QUOTE_PAYLOAD: { status: 400, message: '报价金额和底价必须是有效的正数。' },
  INVALID_EXPENSE_PAYLOAD: { status: 400, message: '费用金额必须是有效的正数。' },
  PRODUCT_CODE_REQUIRED: { status: 400, message: '产品编码为必填项。' },
  INVALID_PRODUCT_CODE: { status: 400, message: '产品编码只能包含大写字母、数字和连字符，且不能以连字符开头或结尾。' },
  DUPLICATE_PRODUCT_CODE: { status: 409, message: '产品编码已存在，请更换后再保存。' },
  INVALID_SALES_UNIT_PRODUCT: { status: 400, message: '关联产品不存在；如暂不关联产品，请留空。' },
  DUPLICATE_SALES_UNIT_CODE: { status: 409, message: 'SKU 编码已存在，请更换后再保存。' }
};

export function errorHandler(error: unknown, _request: Request, response: Response, _next: NextFunction) {
  void _next;

  const code = error instanceof Error ? error.message : '';
  const known = domainValidationErrors[code];
  if (known) {
    sendError(response, known.status, code, known.message);
    return;
  }

  // Unexpected server fault: log full detail server-side for diagnosis, but
  // never expose the internal message (it can leak SQL, paths, schema, etc.).
  if (process.env.NODE_ENV !== 'test') {
    console.error('[errorHandler] unexpected error', error);
  }
  sendError(response, 500, 'INTERNAL_ERROR', '服务器内部错误，请稍后再试或联系管理员。');
}
