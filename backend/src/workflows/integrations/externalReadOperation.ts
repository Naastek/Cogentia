import type { StagingDatabase } from '../../db/connection.js';

/** The same registered operation is executed by both HTTP and MCP. */
export type ExternalReadOperation = {
  path: string;
  scope?: string;
  scopeMessage: string;
  loader: (database: StagingDatabase, query: Record<string, unknown>, scopes: readonly string[]) => Promise<unknown>;
  isValidationError: (error: unknown) => error is { code: string; publicMessage: string };
  requireSettledOutbound?: boolean;
};
