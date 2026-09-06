import type { Express, Request, RequestHandler, Response } from 'express';
import type { BackendConfig } from './config.js';
import type { PostgresExecutor, StagingDatabase } from './db/connection.js';

const LOCAL_DATABASE_NAME = /^cogentia(?:-[a-z0-9]+)*-local$/;
const LOCAL_HOST = /^(?:127\.0\.0\.1|\[::1\])(?::(\d{1,5}))?$/;

type LocalPreviewConfig = Pick<BackendConfig, 'environment' | 'databaseUrl'>;
type LocalPreviewDatabase = Pick<StagingDatabase, 'databaseUrl'> & PostgresExecutor;

function loopbackHostHeader(host: string | undefined) {
  if (!host) return false;
  const match = LOCAL_HOST.exec(host);
  if (!match) return false;
  const port = match[1];
  return port === undefined || (Number(port) >= 1 && Number(port) <= 65_535);
}

function loopbackRemoteAddress(remoteAddress: string | undefined) {
  return remoteAddress === '127.0.0.1' || remoteAddress === '::1' || remoteAddress === '::ffff:127.0.0.1';
}

function databaseTarget(databaseUrl: string) {
  const schemeEnd = databaseUrl.indexOf('://');
  const pathStart = databaseUrl.indexOf('/', schemeEnd + 3);
  if (schemeEnd < 0 || pathStart < 0) return undefined;
  const authority = databaseUrl.slice(schemeEnd + 3, pathStart);
  const host = authority.slice(authority.lastIndexOf('@') + 1);
  const literalHost = LOCAL_HOST.exec(host);
  if (!literalHost || (literalHost[1] !== undefined && (
    Number(literalHost[1]) < 1 || Number(literalHost[1]) > 65_535
  ))) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(databaseUrl);
  } catch {
    return undefined;
  }
  if (
    !['postgres:', 'postgresql:'].includes(parsed.protocol) ||
    (parsed.hostname !== '127.0.0.1' && parsed.hostname !== '[::1]') ||
    !parsed.pathname.startsWith('/') ||
    parsed.pathname.slice(1).includes('/')
  ) {
    return undefined;
  }
  let databaseName: string;
  try {
    databaseName = decodeURIComponent(parsed.pathname.slice(1));
  } catch {
    return undefined;
  }
  return LOCAL_DATABASE_NAME.test(databaseName) ? databaseName : undefined;
}

function hideEndpoint(response: Response) {
  response.setHeader('Cache-Control', 'no-store, max-age=0');
  response.status(404).end();
}

export function createLocalPreviewHealthHandler(
  config: LocalPreviewConfig,
  database: LocalPreviewDatabase | undefined,
  environment: NodeJS.ProcessEnv = process.env
): RequestHandler {
  return async (request: Request, response: Response) => {
    const configDatabaseName = databaseTarget(config.databaseUrl);
    const connectedDatabaseName = database ? databaseTarget(database.databaseUrl) : undefined;
    if (
      config.environment !== 'development' ||
      environment.COMPOSE_PROJECT_NAME !== 'cogentia-local' ||
      !configDatabaseName ||
      !connectedDatabaseName ||
      configDatabaseName !== connectedDatabaseName ||
      !loopbackRemoteAddress(request.socket.remoteAddress) ||
      !loopbackHostHeader(typeof request.headers.host === 'string' ? request.headers.host : undefined) ||
      !database
    ) {
      hideEndpoint(response);
      return;
    }

    try {
      const result = await database.query<{ name: string }>('SELECT current_database() AS name');
      const actualDatabaseName = result.rows[0]?.name;
      if (actualDatabaseName !== configDatabaseName) {
        hideEndpoint(response);
        return;
      }
      response.setHeader('Cache-Control', 'no-store, max-age=0');
      response.json({ data: { eligible: true, databaseName: actualDatabaseName } });
    } catch {
      hideEndpoint(response);
    }
  };
}

export function registerLocalPreviewHealth(
  app: Pick<Express, 'get'>,
  config: LocalPreviewConfig,
  database: LocalPreviewDatabase | undefined,
  environment: NodeJS.ProcessEnv = process.env
) {
  app.get('/health/local-preview', createLocalPreviewHealthHandler(config, database, environment));
}
