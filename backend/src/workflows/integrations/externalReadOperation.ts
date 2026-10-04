import type { StagingDatabase } from '../../db/connection.js';

/** Shared read boundary. A path is a REST route or an internal mcp: operation key. */
export type ExternalReadOperation = {
  path: string;
  scope?: string;
  scopeMessage: string;
  loader: (database: StagingDatabase, query: Record<string, unknown>, scopes: readonly string[]) => Promise<unknown>;
  isValidationError: (error: unknown) => error is { code: string; publicMessage: string };
  requireSettledOutbound?: boolean;
  allowWarehouseIsolation?: boolean;
};
