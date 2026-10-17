import http from 'node:http';
import type { ListenOptions } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import request from './request.js';

function listen(server: http.Server, options: ListenOptions) {
  return new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options, () => {
      server.off('error', reject);
      resolve();
    });
  });
}

function close(server: http.Server) {
  return new Promise<void>((resolve, reject) => {
    server.close((error?: Error) => {
      if (error && (error as NodeJS.ErrnoException).code !== 'ERR_SERVER_NOT_RUNNING') {
        reject(error);
        return;
      }
      resolve();
    });
  });
}

function closeIfListening(server: http.Server) {
  return server.listening ? close(server) : Promise.resolve();
}

function errorCode(error: unknown) {
  return error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
}

describe.each(['::1', '::'])('HTTP test request helper (%s)', host => {
  it('sends requests to the tracked IPv6 server despite an IPv4 decoy', async ({ skip }) => {
    const expectedApp: http.RequestListener = (_incoming, response) => {
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({ source: 'expected-app' }));
    };
    const ipv6Server = http.createServer(expectedApp);
    const ipv4Decoy = http.createServer((_incoming, response) => {
      response.statusCode = 501;
      response.end();
    });
    try {
      try {
        await listen(ipv6Server, { port: 0, host, ipv6Only: host === '::1' });
      } catch (error) {
        if (['EAFNOSUPPORT', 'EADDRNOTAVAIL', 'EPROTONOSUPPORT', 'EINVAL'].includes(errorCode(error))) {
          skip('IPv6 loopback is unavailable on this host.');
          return;
        }
        throw error;
      }
      const address = ipv6Server.address();
      if (!address || typeof address === 'string') {
        throw new Error('Expected an IPv6 TCP server address.');
      }
      try {
        await listen(ipv4Decoy, { port: address.port, host: '127.0.0.1' });
      } catch (error) {
        if (errorCode(error) === 'EADDRINUSE') {
          skip('This host does not allow isolated IPv4 and IPv6 listeners on the same port.');
          return;
        }
        throw error;
      }

      const createServer = vi.spyOn(http, 'createServer').mockReturnValue(ipv6Server);
      const relisten = vi.spyOn(ipv6Server, 'listen').mockReturnValue(ipv6Server);
      try {
        const response = await request(expectedApp).get('/same-family').expect(200);
        expect(response.body).toEqual({ source: 'expected-app' });
      } finally {
        relisten.mockRestore();
        createServer.mockRestore();
      }
    } finally {
      await Promise.all([closeIfListening(ipv6Server), closeIfListening(ipv4Decoy)]);
    }
  });
});
