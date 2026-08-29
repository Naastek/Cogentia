import type { Response } from 'express';

export interface ApiMeta {
  page?: number;
  pageSize?: number;
  total?: number;
  totalPages?: number;
  returned?: number;
  hasMore?: boolean;
  nextPage?: number | null;
  snapshot?: string | null;
  requestId?: string;
  permissionPageMap?: Record<string, string[]>;
  deletedAliases?: number;
  referenceCounts?: Record<string, number>;
  apiContract?: { version: string; discoveryPath: string };
  dataRevision?: string;
  generatedAt?: string;
}

export interface ApiResponse<T> {
  data: T;
  meta?: ApiMeta;
}

export interface ApiErrorEnvelope {
  error: {
    code: string;
    message: string;
    requestId?: string;
    details?: unknown;
  };
}

export function sendData<T>(response: Response, data: T, meta?: ApiMeta) {
  response.json({
    data,
    meta: {
      requestId: response.locals.requestId,
      ...meta
    }
  } satisfies ApiResponse<T>);
}

export function sendError(response: Response, status: number, code: string, message: string, details?: unknown) {
  response.status(status).json({
    error: {
      code,
      message,
      requestId: response.locals.requestId,
      ...(details === undefined ? {} : { details })
    }
  } satisfies ApiErrorEnvelope);
}
