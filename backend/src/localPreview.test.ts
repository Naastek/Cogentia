import type { Request, Response } from 'express';
import type { QueryResult } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { createLocalPreviewHealthHandler } from './localPreview.js';

const localDatabaseUrl = 'postgresql://cogentia:local-password@127.0.0.1:15432/cogentia-reconciliation-local';

function database(databaseUrl = localDatabaseUrl, actualName = 'cogentia-reconciliation-local') {
  return {
    databaseUrl,
    query: vi.fn().mockResolvedValue({ rows: [{ name: actualName }] } as QueryResult<{ name: string }>)
  };
}

async function invoke(options: {
  environment?: string;
  configDatabaseUrl?: string;
  database?: ReturnType<typeof database>;
  composeProject?: string;
  remoteAddress?: string;
  host?: string;
} = {}) {
  const handler = createLocalPreviewHealthHandler(
    {
      environment: options.environment ?? 'development',
      databaseUrl: options.configDatabaseUrl ?? localDatabaseUrl
    },
    options.database === undefined && Object.prototype.hasOwnProperty.call(options, 'database')
      ? undefined
      : (options.database ?? database()),
    { COMPOSE_PROJECT_NAME: options.composeProject ?? 'cogentia-local' }
  );
  const request = {
    socket: { remoteAddress: options.remoteAddress ?? '127.0.0.1' },
    headers: { host: options.host ?? '127.0.0.1:18947' }
  } as Request;
  const headers = new Map<string, string>();
  let body: unknown;
  let statusCode = 200;
  const response = {
    setHeader(name: string, value: string | number | readonly string[]) {
      headers.set(name.toLocaleLowerCase(), String(value));
      return this;
    },
    status(status: number) {
      statusCode = status;
      return this;
    },
    json(value: unknown) {
      body = value;
      return this;
    },
    end() { return this; }
  } as unknown as Response;
  await handler(request, response, vi.fn());
  return { status: statusCode, body, headers };
}

describe('local preview health endpoint', () => {
  it('returns the actual eligible local database identity', async () => {
    const connected = database();
    const result = await invoke({ database: connected });

    expect(result.status).toBe(200);
    expect(result.body).toEqual({ data: {
      eligible: true,
      databaseName: 'cogentia-reconciliation-local'
    } });
    expect(connected.query).toHaveBeenCalledWith('SELECT current_database() AS name');
    expect(result.headers.get('cache-control')).toContain('no-store');
  });

  it('stays hidden in production and for a non-local configured database', async () => {
    expect((await invoke({ environment: 'production' })).status).toBe(404);
    expect((await invoke({
      configDatabaseUrl: 'postgresql://user:password@database.example/cogentia-reconciliation-local'
    })).status).toBe(404);
    expect((await invoke({
      configDatabaseUrl: 'postgresql://user:password@2130706433/cogentia-reconciliation-local'
    })).status).toBe(404);
    expect((await invoke({ configDatabaseUrl: 'postgresql://user:password@127.0.0.1/cogentia' })).status).toBe(404);
    expect((await invoke({ composeProject: 'cogentia-staging' })).status).toBe(404);
  });

  it('stays hidden when the database object points elsewhere or reports a different database', async () => {
    expect((await invoke({ database: database(
      'postgresql://user:password@database.example/cogentia-reconciliation-local'
    ) })).status).toBe(404);
    expect((await invoke({ database: database(localDatabaseUrl, 'cogentia-other-local') })).status).toBe(404);
    expect((await invoke({ database: undefined })).status).toBe(404);
  });

  it('uses the direct socket and literal Host header instead of forwarded request identity', async () => {
    expect((await invoke({ remoteAddress: '192.0.2.10' })).status).toBe(404);
    expect((await invoke({ host: 'local-preview.example:18947' })).status).toBe(404);
    expect((await invoke({ host: '127.0.0.1:99999' })).status).toBe(404);
  });
});
