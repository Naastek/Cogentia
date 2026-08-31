import http from 'node:http';
import express from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startServer } from '../src/server.js';

function listen(server: http.Server, port: number) {
  return new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, () => {
      server.off('error', reject);
      resolve();
    });
  });
}

function close(server: http.Server) {
  return new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
}

describe('backend server startup', () => {
  const servers: http.Server[] = [];

  afterEach(async () => {
    await Promise.all(servers.splice(0).map(close));
  });

  it('waits for the actual listen error, closes the app database, and does not expose EADDRINUSE details', async () => {
    const occupied = http.createServer();
    servers.push(occupied);
    await listen(occupied, 0);
    const address = occupied.address();
    if (!address || typeof address === 'string') throw new Error('Expected a TCP test listener.');

    const app = express();
    const closeDatabase = vi.fn().mockResolvedValue(undefined);
    app.locals.stagingDatabase = { close: closeDatabase };

    await expect(startServer({
      port: address.port,
      createApplication: async () => app
    })).rejects.toMatchObject({
      code: 'BACKEND_LISTEN_FAILED',
      message: 'Backend server failed to listen.'
    });
    expect(closeDatabase).toHaveBeenCalledTimes(1);
  });

  it('returns a sanitized startup failure when application initialization rejects', async () => {
    const sensitiveMessage = 'postgresql://operator:secret-password@db.internal:5432/cogentia';

    await expect(startServer({
      port: 0,
      createApplication: async () => {
        throw new Error(sensitiveMessage);
      }
    })).rejects.toMatchObject({
      code: 'BACKEND_INITIALIZATION_FAILED',
      message: 'Backend application initialization failed.'
    });
  });
});
