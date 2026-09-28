import { startAssessmentScheduler } from './workflows/assessment/scheduler.js';
import { startSupplyChainScheduler } from './workflows/supplyChain/scheduler.js';
import type { StagingDatabase } from './db/connection.js';
import { pathToFileURL } from 'node:url';
import type { Server } from 'node:http';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { backendLogger, safeErrorMetadata } from './observability/logger.js';

type BackendApplication = Awaited<ReturnType<typeof createApp>>;

export interface StartServerOptions {
  port?: number;
  createApplication?: () => Promise<BackendApplication>;
}

export class BackendStartupError extends Error {
  readonly code: 'BACKEND_INITIALIZATION_FAILED' | 'BACKEND_LISTEN_FAILED';

  constructor(code: BackendStartupError['code']) {
    super(code === 'BACKEND_INITIALIZATION_FAILED'
      ? 'Backend application initialization failed.'
      : 'Backend server failed to listen.');
    this.name = 'BackendStartupError';
    this.code = code;
  }
}

async function closeApplicationDatabase(app: BackendApplication) {
  const database = app.locals.stagingDatabase as { close?: unknown } | undefined;
  if (typeof database?.close !== 'function') return;
  await Promise.resolve(database.close()).catch(() => undefined);
}

function waitForListening(server: Server) {
  return new Promise<Server>((resolve, reject) => {
    const onListening = () => {
      server.off('error', onError);
      resolve(server);
    };
    const onError = () => {
      server.off('listening', onListening);
      reject(new BackendStartupError('BACKEND_LISTEN_FAILED'));
    };
    server.once('listening', onListening);
    server.once('error', onError);
  });
}

export async function startServer(options: StartServerOptions = {}) {
  let app: BackendApplication;
  let port: number;
  try {
    port = options.port ?? loadConfig().port;
    app = await (options.createApplication ?? createApp)();
  } catch {
    throw new BackendStartupError('BACKEND_INITIALIZATION_FAILED');
  }

  try {
    const server = app.listen(port);
    await waitForListening(server);
    const config = loadConfig();
    const db = app.locals.stagingDatabase as StagingDatabase | undefined;
    if (db && config.integrationWritesEnabled) {
      const stop = startAssessmentScheduler(db, config.integrationCredentialsKey);
      server.once('close', stop);
      const stopSupplyChain = startSupplyChainScheduler(db, config.integrationCredentialsKey);
      server.once('close', stopSupplyChain);
    }
    backendLogger.info({ event: 'backend_listening', port });
    return server;
  } catch {
    await closeApplicationDatabase(app);
    throw new BackendStartupError('BACKEND_LISTEN_FAILED');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void startServer().catch((error) => {
    backendLogger.error({
      event: 'backend_start_failed',
      error: safeErrorMetadata(error)
    });
    process.exitCode = 1;
  });
}
